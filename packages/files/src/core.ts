import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm, stat, statfs } from "node:fs/promises";
import { dirname } from "node:path";
import type { Readable } from "node:stream";
import { and, arrayContains, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { extOf, familyOfExt, FILE_LIMITS, type FileExt } from "@seo-master/contracts";
import { asSystem, fileEvents, fileGrants, fileLinks, files, kbSources, projectFiles, withUser, workTasks, type Database, type Tx } from "@seo-master/db";
import { identify, IntakeError, type Identified } from "./detect";
import { cleanupDerived, processFile, type PreviewMeta } from "./process";
import { scanFile, type ClamdConfig, type ScanResult } from "./scan";

export type Actor = { userId: string; workspaceId: string };
export type FileRow = typeof files.$inferSelect;

/** Armazenamento de objetos (disco local em desenvolvimento; a mesma interface serve a um bucket). */
export interface BlobStore {
  localPath(key: string): string;
  read(key: string): Promise<Buffer>;
  writeStream(key: string, stream: Readable): Promise<void>;
  putFile(key: string, path: string): Promise<void>;
  remove(key: string): Promise<void>;
  removePrefix(prefix: string): Promise<void>;
}

/** Limite de armazenamento do workspace (plano) e isenção do proprietário. */
export type QuotaPort = (tx: Tx, workspaceId: string) => Promise<{ limitBytes: number | null; exempt: boolean; planName: string }>;
export type FileHook = {
  /** Nova versão: o conteúdo indexado (Knowledge Studio) passa a ser o da nova versão. */
  version?: (actor: Actor, oldId: string, newId: string) => Promise<void>;
  /** Arquivo foi para a lixeira ou foi excluído definitivamente. */
  removed?: (actor: Actor | null, fileId: string, permanent: boolean) => Promise<void>;
};

export type IngestOptions = {
  folderId?: string | null;
  origin?: string;
  /** Pula a cota do plano (conteúdo gerado pelo sistema). */
  system?: boolean;
  description?: string;
};
export type Upload = { stream: Readable; name: string; mimeType?: string; truncated?: () => boolean; /** Limite desta rota (para a mensagem de erro). */ limitMB?: number };

const sanitizeName = (n: string) => n.replace(/[\\/\0\r\n\t]/g, "_").replace(/^\.+/, "_").trim().slice(0, 200) || "arquivo";
const MB = 1024 * 1024;

async function sha256Of(path: string) {
  return new Promise<string>((res, rej) => {
    const h = createHash("sha256");
    createReadStream(path).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej);
  });
}

/** Arquivos legíveis por um agente: ativos, verificados, liberados para IA e (se restrito) para este agente. */
export function agentReadable(agentSlug: string | null) {
  return and(
    isNull(files.deletedAt),
    isNull(files.supersededAt),
    eq(files.aiAccess, true),
    inArray(files.status, ["ready", "failed"]),
    agentSlug ? or(sql`cardinality(${files.agentSlugs}) = 0`, arrayContains(files.agentSlugs, [agentSlug])) : sql`cardinality(${files.agentSlugs}) = 0`,
  )!;
}

/**
 * Núcleo de arquivos do SEO Master: TODO envio de usuário passa por aqui (gerenciador de arquivos,
 * projetos, conversas, Telegram, Knowledge Studio). Valida o tipo real, o tamanho, a cota e a
 * segurança; grava no armazenamento de objetos (conteúdo idêntico é guardado uma vez só);
 * processa em segundo plano; controla versões, lixeira e exclusão definitiva.
 */
export class FileCore {
  private readonly queue: string[] = [];
  private running = 0;
  private stopped = false;
  private readonly hooks: FileHook[] = [];
  private readonly idleWaiters: (() => void)[] = [];

  constructor(
    private readonly d: {
      db: Database;
      storage: BlobStore;
      quota?: QuotaPort;
      clamd?: ClamdConfig | null;
      /** Espaço livre mínimo no servidor de armazenamento (bytes). */
      reserveBytes?: number;
      concurrency?: number;
      log?: { error: (o: unknown, m?: string) => void; info?: (o: unknown, m?: string) => void };
      /** Desliga o processamento em segundo plano (testes que processam manualmente). */
      background?: boolean;
      /** Aviso ao usuário (central de notificações) quando o processamento em segundo plano falha. */
      notify?: (n: { workspaceId: string; userId: string; kind: string; title: string; body: string; href: string; dedupeKey: string }) => Promise<void>;
    },
  ) {}

  on(h: FileHook) {
    this.hooks.push(h);
  }

  tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, actor.userId, fn);
  }

  async event(tx: Tx, e: { workspaceId: string; fileId?: string | null; folderId?: string | null; userId?: string | null; action: string; detail: string; meta?: Record<string, unknown> }) {
    await tx.insert(fileEvents).values({ workspaceId: e.workspaceId, fileId: e.fileId ?? null, folderId: e.folderId ?? null, userId: e.userId ?? null, action: e.action, detail: e.detail.slice(0, 1000), meta: e.meta ?? {} });
  }

  /* ---------------- Espaço ---------------- */

  /** Bytes realmente ocupados pelo workspace (conteúdo idêntico conta uma vez; inclui a lixeira até a exclusão definitiva). */
  async storedBytes(tx: Tx, workspaceId: string) {
    const r = (await tx.execute(sql`select coalesce(sum(s.size), 0)::float8 as b from (select distinct on (storage_key) size from files where workspace_id = ${workspaceId}::uuid and purged_at is null) s`)) as unknown as { rows?: { b: number }[] } | { b: number }[];
    const rows = Array.isArray(r) ? r : (r.rows ?? []);
    return Number(rows[0]?.b ?? 0);
  }

  async serverFreeBytes() {
    try {
      const s = await statfs(dirname(this.d.storage.localPath("_probe")));
      return s.bavail * s.bsize;
    } catch {
      return null;
    }
  }

  /** Antes de aceitar: tamanho técnico, capacidade física do servidor e limite do plano (o proprietário não tem limite de plano). */
  async assertCapacity(actor: Actor, bytes: number, opts: { system?: boolean; dedupe?: boolean } = {}) {
    if (bytes > FILE_LIMITS.maxFileMB * MB) throw new IntakeError(`Arquivo acima do limite técnico de ${FILE_LIMITS.maxFileMB / 1024} GB.`, "size");
    const free = await this.serverFreeBytes();
    const reserve = this.d.reserveBytes ?? 512 * MB;
    if (free !== null && !opts.dedupe && free - bytes < reserve) throw new IntakeError("O servidor de armazenamento está sem espaço disponível no momento. Avise o administrador.", "unavailable");
    if (opts.system || !this.d.quota) return;
    await this.tx(actor, async (tx) => {
      const q = await this.d.quota!(tx, actor.workspaceId);
      if (q.exempt || q.limitBytes === null) return;
      const used = await this.storedBytes(tx, actor.workspaceId);
      if (!opts.dedupe && used + bytes > q.limitBytes) {
        const fmt = (b: number) => `${(b / MB).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
        throw new IntakeError(`Limite de armazenamento do plano ${q.planName} atingido: ${fmt(used)} de ${fmt(q.limitBytes)} usados; este arquivo tem ${fmt(bytes)}. Libere espaço (esvazie a lixeira) ou mude de plano.`, "quota");
      }
    });
  }

  /* ---------------- Entrada ---------------- */

  /** Grava um envio em streaming numa área temporária do armazenamento e devolve o caminho local. */
  async receive(actor: Actor, up: Upload) {
    const key = `${actor.workspaceId}/incoming/${randomUUID()}`;
    await this.d.storage.writeStream(key, up.stream);
    const path = this.d.storage.localPath(key);
    if (up.truncated?.()) {
      await rm(path, { force: true });
      throw new IntakeError(up.limitMB ? `Arquivo acima do limite de ${up.limitMB} MB deste envio.` : "Arquivo acima do limite permitido para este envio.", "size");
    }
    return path;
  }

  /** Valida e registra um envio do usuário (stream). */
  async ingest(actor: Actor, up: Upload, opts: IngestOptions = {}) {
    const path = await this.receive(actor, up);
    return this.ingestPath(actor, path, up.name, opts);
  }

  /**
   * Valida e registra um arquivo já recebido em `path` (área temporária do armazenamento).
   * O temporário é sempre consumido (movido ou apagado), com ou sem sucesso.
   */
  async ingestPath(actor: Actor, path: string, originalName: string, opts: IngestOptions & { replace?: FileRow } = {}): Promise<FileRow> {
    try {
      const name = sanitizeName(originalName);
      const { size } = await stat(path);
      const id = await identify(path, name);
      if (opts.replace) {
        const prevFam = familyOfExt(opts.replace.extension || extOf(opts.replace.name));
        if (prevFam && prevFam !== id.family) throw new IntakeError(`A nova versão precisa ser do mesmo tipo (${opts.replace.extension.toUpperCase() || "atual"}).`);
      }
      const sha = await sha256Of(path);
      const existing = await this.tx(actor, async (tx) => (await tx.select().from(files).where(and(eq(files.workspaceId, actor.workspaceId), eq(files.sha256, sha), isNull(files.purgedAt))).limit(5)));
      const twin = existing.find((f) => f.status !== "blocked");
      await this.assertCapacity(actor, size, { system: opts.system, dedupe: Boolean(twin) });
      const scan: ScanResult = twin && (twin.scan as { verdict?: string }).verdict === "clean" ? { ...(twin.scan as ScanResult), at: (twin.scan as ScanResult).at } : await scanFile(path, id, { clamd: this.d.clamd });
      if (scan.verdict === "blocked") {
        await this.tx(actor, (tx) => this.event(tx, { workspaceId: actor.workspaceId, userId: actor.userId, action: "upload_blocked", detail: `Envio recusado: ${name} — ${scan.findings.join(" ")}`, meta: { findings: scan.findings, engine: scan.engine, size } }));
        throw new IntakeError(`Arquivo recusado pela verificação de segurança: ${scan.findings.join(" ")}`, "security");
      }
      const fileId = randomUUID();
      // Conteúdo idêntico já guardado: reutiliza o mesmo objeto (sem cópia).
      const storageKey = twin ? twin.storageKey : `${actor.workspaceId}/${fileId}`;
      if (twin) await rm(path, { force: true });
      else await this.d.storage.putFile(storageKey, path);
      const reuse = twin && twin.status === "ready" && (twin.preview as PreviewMeta).sha === sha ? twin : null;
      const row = await this.tx(actor, async (tx) => {
        const base = opts.replace;
        const [r] = await tx
          .insert(files)
          .values({
            id: fileId,
            workspaceId: actor.workspaceId,
            uploadedBy: actor.userId,
            name: base ? base.name.replace(/\.[^.]+$/, "") + `.${id.ext}` : name,
            mimeType: id.mime,
            size,
            storageKey,
            sha256: sha,
            extension: id.ext,
            origin: opts.origin ?? base?.origin ?? "upload",
            folderId: base ? base.folderId : (opts.folderId ?? null),
            status: reuse ? "ready" : "pending",
            scan,
            preview: reuse ? reuse.preview : {},
            textExcerpt: reuse ? reuse.textExcerpt : null,
            description: base?.description ?? opts.description ?? "",
            tags: base?.tags ?? [],
            starred: base?.starred ?? false,
            aiAccess: base?.aiAccess ?? true,
            agentSlugs: base?.agentSlugs ?? [],
            previousVersionId: base?.id ?? null,
            version: base ? base.version + 1 : 1,
            updatedBy: actor.userId,
          })
          .returning();
        await this.event(tx, { workspaceId: actor.workspaceId, fileId, userId: actor.userId, action: base ? "version" : "upload", detail: base ? `Nova versão (v${base.version + 1}) de ${base.name}.` : `Arquivo enviado: ${name}${twin ? " (conteúdo idêntico já existia; sem cópia)" : ""}.`, meta: { size, ext: id.ext, scan: scan.engine } });
        if (base) await this.moveReferences(tx, actor, base, r!);
        return r!;
      });
      if (opts.replace) for (const h of this.hooks) await h.version?.(actor, opts.replace.id, row.id).catch((e) => this.d.log?.error({ err: e }, "arquivos: gancho de versão"));
      if (!reuse) {
        // Texto pequeno: processado na hora (os agentes já podem ler); o resto vai para a fila.
        if (["txt", "md", "csv", "json"].includes(id.ext) && size <= 2 * MB) {
          await this.processNow(row.id);
          const [fresh] = await this.tx(actor, (tx) => tx.select().from(files).where(eq(files.id, row.id)));
          return fresh ?? row;
        }
        this.enqueue(row.id);
      }
      return row;
    } catch (e) {
      await rm(path, { force: true }).catch(() => undefined);
      throw e;
    }
  }

  /** Arquivo gerado pelo sistema (já validado por quem gerou): registra sem cota e sem processamento pesado. */
  /* (Os módulos geradores continuam gravando direto; este núcleo trata os ENVIOS.) */

  /** A versão nova passa a ser a referenciada em projetos, tarefas, links e compartilhamentos. */
  private async moveReferences(tx: Tx, actor: Actor, from: FileRow, to: FileRow) {
    await tx.update(files).set({ supersededAt: new Date(), updatedAt: new Date() }).where(eq(files.id, from.id));
    await tx.update(projectFiles).set({ fileId: to.id }).where(and(eq(projectFiles.fileId, from.id), eq(projectFiles.workspaceId, actor.workspaceId)));
    const tasks = await tx.select({ id: workTasks.id, fileIds: workTasks.fileIds }).from(workTasks).where(and(eq(workTasks.workspaceId, actor.workspaceId), arrayContains(workTasks.fileIds, [from.id])));
    for (const t of tasks) await tx.update(workTasks).set({ fileIds: t.fileIds.map((x) => (x === from.id ? to.id : x)) }).where(eq(workTasks.id, t.id));
    await tx.update(fileLinks).set({ fileId: to.id }).where(and(eq(fileLinks.fileId, from.id), isNull(fileLinks.revokedAt)));
    await tx.update(fileGrants).set({ fileId: to.id }).where(and(eq(fileGrants.fileId, from.id), isNull(fileGrants.revokedAt)));
  }

  /** Restaura uma versão anterior como NOVA versão (o histórico é preservado; o conteúdo não é copiado). */
  async restoreVersion(actor: Actor, currentId: string, versionId: string) {
    const { cur, old } = await this.tx(actor, async (tx) => {
      const chain = await this.chain(tx, actor, currentId);
      const cur = chain[0]!;
      if (cur.supersededAt) throw new IntakeError("Só a versão atual pode receber restaurações.");
      const old = chain.find((f) => f.id === versionId);
      if (!old || old.id === cur.id) throw new IntakeError("Versão não encontrada.");
      if (old.purgedAt) throw new IntakeError("O conteúdo desta versão já foi excluído definitivamente.");
      return { cur, old };
    });
    const row = await this.tx(actor, async (tx) => {
      const [r] = await tx
        .insert(files)
        .values({
          workspaceId: actor.workspaceId, uploadedBy: actor.userId, name: cur.name, mimeType: old.mimeType, size: old.size, storageKey: old.storageKey, sha256: old.sha256,
          extension: old.extension, origin: cur.origin, folderId: cur.folderId, status: old.status, scan: old.scan, preview: old.preview, textExcerpt: old.textExcerpt,
          description: cur.description, tags: cur.tags, starred: cur.starred, aiAccess: cur.aiAccess, agentSlugs: cur.agentSlugs, previousVersionId: cur.id, version: cur.version + 1, updatedBy: actor.userId,
          processingError: old.processingError,
        })
        .returning();
      await this.moveReferences(tx, actor, cur, r!);
      await this.event(tx, { workspaceId: actor.workspaceId, fileId: r!.id, userId: actor.userId, action: "version_restored", detail: `Versão ${old.version} restaurada como v${cur.version + 1} de ${cur.name}.` });
      return r!;
    });
    for (const h of this.hooks) await h.version?.(actor, cur.id, row.id).catch((e) => this.d.log?.error({ err: e }, "arquivos: gancho de versão"));
    if (row.status === "pending" || row.status === "processing") this.enqueue(row.id);
    return row;
  }

  /** Histórico do documento (da versão informada até a primeira), dentro do workspace. */
  async chain(tx: Tx, actor: Actor, fileId: string) {
    const out: FileRow[] = [];
    let [f] = await tx.select().from(files).where(and(eq(files.id, fileId), eq(files.workspaceId, actor.workspaceId)));
    if (!f) throw new IntakeError("Arquivo não encontrado.");
    // Se não for a atual, começa pela atual (sobe pela cadeia de quem a substituiu).
    for (let i = 0; i < 200 && f.supersededAt; i++) {
      const [n] = await tx.select().from(files).where(and(eq(files.previousVersionId, f.id), eq(files.workspaceId, actor.workspaceId)));
      if (!n) break;
      f = n;
    }
    let cur: FileRow | undefined = f;
    while (cur && out.length < 200) {
      out.push(cur);
      if (!cur.previousVersionId) break;
      [cur] = await tx.select().from(files).where(and(eq(files.id, cur.previousVersionId), eq(files.workspaceId, actor.workspaceId)));
    }
    return out;
  }

  /* ---------------- Lixeira e exclusão ---------------- */

  async trash(actor: Actor, fileId: string) {
    const chain = await this.tx(actor, async (tx) => {
      const chain = await this.chain(tx, actor, fileId);
      if (chain[0]!.deletedAt) return chain;
      const now = new Date();
      await tx.update(files).set({ deletedAt: now, deletedBy: actor.userId, updatedAt: now }).where(inArray(files.id, chain.map((f) => f.id)));
      await tx.update(fileLinks).set({ revokedAt: now }).where(and(inArray(fileLinks.fileId, chain.map((f) => f.id)), isNull(fileLinks.revokedAt)));
      await this.event(tx, { workspaceId: actor.workspaceId, fileId: chain[0]!.id, userId: actor.userId, action: "trash", detail: `${chain[0]!.name} foi para a lixeira (exclusão definitiva em ${FILE_LIMITS.trashDays} dias). Links de compartilhamento revogados.` });
      return chain;
    });
    for (const h of this.hooks) await h.removed?.(actor, chain[0]!.id, false).catch((e) => this.d.log?.error({ err: e }, "arquivos: gancho de remoção"));
    return chain[0]!;
  }

  async restore(actor: Actor, fileId: string) {
    return this.tx(actor, async (tx) => {
      const chain = await this.chain(tx, actor, fileId);
      if (chain[0]!.purgedAt) throw new IntakeError("O arquivo já foi excluído definitivamente.");
      await tx.update(files).set({ deletedAt: null, deletedBy: null, updatedAt: new Date() }).where(and(inArray(files.id, chain.map((f) => f.id)), isNull(files.purgedAt)));
      await this.event(tx, { workspaceId: actor.workspaceId, fileId: chain[0]!.id, userId: actor.userId, action: "restore", detail: `${chain[0]!.name} restaurado da lixeira.` });
      return chain[0]!;
    });
  }

  /** Exclusão definitiva (todas as versões): conteúdo e derivados saem do armazenamento; vínculos removidos. */
  async purge(actor: Actor, fileId: string) {
    const chain = await this.tx(actor, (tx) => this.chain(tx, actor, fileId));
    await this.purgeRows(chain.map((f) => f.id), actor);
    await this.tx(actor, (tx) => this.event(tx, { workspaceId: actor.workspaceId, fileId: chain[0]!.id, userId: actor.userId, action: "purge", detail: `${chain[0]!.name} excluído definitivamente (${chain.length} versão(ões)).` }));
  }

  /** Apaga conteúdo cujo objeto não é mais usado por nenhum outro registro (contagem de referências). */
  private async purgeRows(ids: string[], actor: Actor | null) {
    if (!ids.length) return;
    const rows = await asSystem(this.d.db, async (tx) => {
      const rows = await tx.select().from(files).where(and(inArray(files.id, ids), isNull(files.purgedAt)));
      if (!rows.length) return rows;
      const now = new Date();
      await tx.update(files).set({ purgedAt: now, deletedAt: sql`coalesce(${files.deletedAt}, ${now.toISOString()}::timestamptz)`, textExcerpt: null, preview: {} }).where(inArray(files.id, rows.map((r) => r.id)));
      await tx.delete(projectFiles).where(inArray(projectFiles.fileId, rows.map((r) => r.id)));
      await tx.delete(fileLinks).where(inArray(fileLinks.fileId, rows.map((r) => r.id)));
      await tx.delete(fileGrants).where(inArray(fileGrants.fileId, rows.map((r) => r.id)));
      for (const r of rows) {
        const tasks = await tx.select({ id: workTasks.id, fileIds: workTasks.fileIds }).from(workTasks).where(and(eq(workTasks.workspaceId, r.workspaceId), arrayContains(workTasks.fileIds, [r.id])));
        for (const t of tasks) await tx.update(workTasks).set({ fileIds: t.fileIds.filter((x) => x !== r.id) }).where(eq(workTasks.id, t.id));
      }
      return rows;
    });
    for (const r of rows) {
      const still = await asSystem(this.d.db, (tx) => tx.select({ id: files.id, sha: files.sha256, key: files.storageKey }).from(files).where(and(eq(files.workspaceId, r.workspaceId), isNull(files.purgedAt), or(eq(files.storageKey, r.storageKey), eq(files.sha256, r.sha256)))));
      if (!still.some((s) => s.key === r.storageKey)) await this.d.storage.remove(r.storageKey).catch((e) => this.d.log?.error({ err: e }, "arquivos: remover conteúdo"));
      if (!still.some((s) => s.sha === r.sha256)) await this.d.storage.removePrefix(`${r.workspaceId}/derived/${r.sha256}`).catch(() => undefined);
    }
    for (const r of rows) for (const h of this.hooks) await h.removed?.(actor, r.id, true).catch((e) => this.d.log?.error({ err: e }, "arquivos: gancho de exclusão"));
  }

  /** Retenção: lixeira com mais de 30 dias e envios em partes abandonados. */
  async purgeExpired() {
    const old = await asSystem(this.d.db, (tx) =>
      tx.select({ id: files.id }).from(files).where(and(isNotNull(files.deletedAt), isNull(files.purgedAt), lt(files.deletedAt, new Date(Date.now() - FILE_LIMITS.trashDays * 86_400_000)))).limit(500),
    );
    await this.purgeRows(old.map((o) => o.id), null);
    return old.length;
  }

  /* ---------------- Processamento em segundo plano ---------------- */

  enqueue(id: string) {
    if (this.d.background === false) return;
    if (!this.queue.includes(id)) this.queue.push(id);
    this.pump();
  }

  private pump() {
    const max = this.d.concurrency ?? 2;
    while (!this.stopped && this.running < max && this.queue.length) {
      const id = this.queue.shift()!;
      this.running++;
      void this.processNow(id)
        .catch((e) => this.d.log?.error({ err: e, fileId: id }, "arquivos: processamento"))
        .finally(() => {
          this.running--;
          if (!this.running && !this.queue.length) for (const w of this.idleWaiters.splice(0)) w();
          this.pump();
        });
    }
  }

  /** Para os testes: espera a fila esvaziar. */
  idle() {
    if (!this.running && !this.queue.length) return Promise.resolve();
    return new Promise<void>((r) => this.idleWaiters.push(r));
  }

  stop() {
    this.stopped = true;
  }

  /** Retoma o que ficou pendente (reinício do servidor). */
  async resume() {
    const rows = await asSystem(this.d.db, (tx) => tx.select({ id: files.id }).from(files).where(and(inArray(files.status, ["pending", "processing"]), isNull(files.purgedAt))).limit(1000));
    for (const r of rows) this.enqueue(r.id);
    return rows.length;
  }

  async processNow(id: string) {
    const [f] = await asSystem(this.d.db, async (tx) => {
      const r = await tx.update(files).set({ status: "processing" }).where(and(eq(files.id, id), inArray(files.status, ["pending", "processing"]), isNull(files.purgedAt))).returning();
      return r;
    });
    if (!f) return;
    const path = this.d.storage.localPath(f.storageKey);
    const ext = (f.extension || extOf(f.name)) as FileExt;
    let out;
    try {
      const zip = ext === "zip" || ext === "docx" || ext === "xlsx" || ext === "pptx" ? (await identify(path, `x.${ext}`)).zip : null;
      out = await processFile({ path, name: f.name, ext, mime: f.mimeType, zip, keyPrefix: `${f.workspaceId}/derived/${f.sha256}` });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha no processamento.";
      await asSystem(this.d.db, async (tx) => {
        await tx.update(files).set({ status: "failed", processingError: msg.slice(0, 500), preview: { kind: "none", note: msg.slice(0, 300) } }).where(eq(files.id, id));
        await this.event(tx, { workspaceId: f.workspaceId, fileId: id, action: "processing_failed", detail: `Processamento de ${f.name} falhou: ${msg}` });
      });
      await this.d.notify?.({ workspaceId: f.workspaceId, userId: f.uploadedBy, kind: "file_failed", title: `Falha ao processar ${f.name}`, body: msg.slice(0, 300), href: `/arquivos?f=${id}`, dedupeKey: `file_failed:${id}` }).catch((e) => this.d.log?.error({ err: e }, "arquivos: aviso de falha"));
      return;
    }
    try {
      for (const d of out.derived) await this.d.storage.putFile(d.key, d.path);
      await asSystem(this.d.db, async (tx) => {
        const [still] = await tx.select({ purgedAt: files.purgedAt }).from(files).where(eq(files.id, id));
        if (!still || still.purgedAt) return;
        await tx.update(files).set({ status: "ready", processingError: null, preview: { ...out.preview, sha: f.sha256 }, textExcerpt: out.text }).where(eq(files.id, id));
        // Outros registros com o mesmo conteúdo aproveitam o resultado.
        await tx.update(files).set({ status: "ready", processingError: null, preview: { ...out.preview, sha: f.sha256 }, textExcerpt: out.text }).where(and(eq(files.workspaceId, f.workspaceId), eq(files.sha256, f.sha256), ne(files.id, id), inArray(files.status, ["pending", "processing"])));
        await this.event(tx, { workspaceId: f.workspaceId, fileId: id, action: "processed", detail: `${f.name} processado (${out.preview.kind}${out.text ? `, ${out.text.length.toLocaleString("pt-BR")} caracteres de texto` : ""}).` });
      });
    } finally {
      await cleanupDerived(out);
    }
  }

  /** Arquivos do Knowledge Studio que apontam para um arquivo (para os ganchos de versão/remoção). */
  async knowledgeSourcesOf(tx: Tx, fileId: string) {
    return tx.select({ id: kbSources.id, libraryId: kbSources.libraryId }).from(kbSources).where(and(eq(kbSources.fileId, fileId), isNull(kbSources.removedAt)));
  }
}

export type { Identified };
