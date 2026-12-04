import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, stat, unlink } from "node:fs/promises";
import type { Readable } from "node:stream";
import { and, desc, eq, ilike, inArray, isNull, ne, or } from "drizzle-orm";
import { categoryOfMime, type FileVersionDTO, type ProjectFileDTO } from "@seo-master/contracts";
import { agentConversations, files, projectFiles, users, workTasks, type Tx } from "@seo-master/db";
import { WorkspaceBase, iso, type Actor, type WorkspaceDeps } from "./deps";
import { WorkspaceError } from "./errors";

/** Tipos aceitos nos arquivos dos projetos: documentos, PDFs, imagens, vídeos, áudios e planilhas. */
export const PROJECT_FILE_TYPES: Record<string, string> = {
  "text/plain": "txt", "text/markdown": "md", "text/csv": "csv", "application/json": "json", "application/pdf": "pdf",
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "m4a", "audio/ogg": "ogg",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};
const EXT: Record<string, string> = { md: "text/markdown", markdown: "text/markdown", txt: "text/plain", csv: "text/csv", json: "application/json", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", mov: "video/quicktime", m4a: "audio/mp4", ogg: "audio/ogg", oga: "audio/ogg", mp3: "audio/mpeg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
export const TEXT_TYPES = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);
export const MAX_PROJECT_FILE_MB = 500;

export function detectFileType(name: string, declared: string) {
  if (declared && declared !== "application/octet-stream" && PROJECT_FILE_TYPES[declared]) return declared;
  return EXT[name.split(".").pop()?.toLowerCase() ?? ""] ?? declared;
}

/** Assinaturas: não confia só no tipo declarado. */
export function headMatches(type: string, h: Buffer) {
  const starts = (...b: number[]) => b.every((x, i) => h[i] === x);
  const ascii = (a: number, b: number) => h.subarray(a, b).toString("latin1");
  if (type === "application/pdf") return ascii(0, 5) === "%PDF-";
  if (type === "image/png") return starts(0x89, 0x50, 0x4e, 0x47);
  if (type === "image/jpeg") return starts(0xff, 0xd8, 0xff);
  if (type === "image/gif") return ascii(0, 4) === "GIF8";
  if (type === "image/webp") return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
  if (type.includes("openxmlformats")) return starts(0x50, 0x4b, 0x03, 0x04);
  if (type === "video/mp4" || type === "video/quicktime" || type === "audio/mp4") return ascii(4, 8) === "ftyp" || ["moov", "mdat", "wide", "free"].includes(ascii(4, 8));
  if (type === "video/webm") return starts(0x1a, 0x45, 0xdf, 0xa3);
  if (type === "audio/mpeg") return ascii(0, 3) === "ID3" || (h[0] === 0xff && (h[1]! & 0xe0) === 0xe0);
  if (type === "audio/ogg") return ascii(0, 4) === "OggS";
  if (type === "audio/wav" || type === "audio/x-wav") return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE";
  if (TEXT_TYPES.has(type)) return !h.includes(0);
  return false;
}

export function previewOf(mime: string): ProjectFileDTO["preview"] {
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (TEXT_TYPES.has(mime)) return "text";
  return "none";
}

export type Upload = { stream: Readable; name: string; mimeType: string; truncated: () => boolean };

/** Arquivos dos projetos: referências a arquivos do workspace, com categoria, compartilhamento e versões. */
export class ProjectFileService extends WorkspaceBase {
  constructor(d: WorkspaceDeps) {
    super(d);
  }

  async list(actor: Actor, projectId: string, f: { q?: string; category?: string } = {}): Promise<ProjectFileDTO[]> {
    return this.tx(actor, async (tx) => {
      await this.loadProject(tx, actor, projectId);
      const conds = [eq(projectFiles.projectId, projectId), isNull(files.deletedAt)];
      if (f.category) conds.push(eq(projectFiles.category, f.category));
      if (f.q) {
        const like = `%${f.q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
        conds.push(or(ilike(files.name, like), ilike(files.textExcerpt, like))!);
      }
      const rows = await tx
        .select({ link: projectFiles, file: files, conv: { id: agentConversations.id, title: agentConversations.title }, who: users.name })
        .from(projectFiles)
        .innerJoin(files, eq(files.id, projectFiles.fileId))
        .leftJoin(agentConversations, eq(agentConversations.id, projectFiles.conversationId))
        .leftJoin(users, eq(users.id, files.uploadedBy))
        .where(and(...conds))
        .orderBy(desc(projectFiles.addedAt));
      return rows.map((r) => this.dto(r.link, r.file, r.conv?.id ? { id: r.conv.id, title: r.conv.title } : null, r.who ?? "Usuário"));
    });
  }

  private dto(l: typeof projectFiles.$inferSelect, f: typeof files.$inferSelect, conv: { id: string; title: string } | null, who: string): ProjectFileDTO {
    return {
      id: l.id, fileId: f.id, name: f.name, mimeType: f.mimeType, size: f.size, category: l.category, sharedWithAgents: l.sharedWithAgents, source: l.source,
      conversation: conv, version: f.version, preview: previewOf(f.mimeType), hasText: Boolean(f.textExcerpt), uploadedBy: who, addedAt: iso(l.addedAt)!,
    };
  }

  private async loadLink(tx: Tx, actor: Actor, projectId: string, linkId: string) {
    const [r] = await tx
      .select({ link: projectFiles, file: files })
      .from(projectFiles)
      .innerJoin(files, eq(files.id, projectFiles.fileId))
      .where(and(eq(projectFiles.id, linkId), eq(projectFiles.projectId, projectId), eq(projectFiles.workspaceId, actor.workspaceId)));
    if (!r || r.file.deletedAt) throw new WorkspaceError("not_found", "Arquivo não encontrado.");
    return r;
  }

  /** Grava em streaming no armazenamento (sem carregar na memória), confere a assinatura e mede. */
  private async store(actor: Actor, up: Upload) {
    const name = up.name.replace(/[\\/\0]/g, "_").slice(0, 200) || "arquivo";
    const mimeType = detectFileType(name, up.mimeType);
    if (!PROJECT_FILE_TYPES[mimeType]) throw new WorkspaceError("validation_error", "Tipo de arquivo não suportado. Envie documentos (TXT, MD, DOCX, PDF), planilhas (CSV, XLSX), imagens, vídeos ou áudios.");
    const id = randomUUID();
    const key = `${actor.workspaceId}/${id}`;
    await this.d.storage.writeStream(key, up.stream);
    const path = this.d.storage.localPath(key);
    const drop = async (msg: string) => {
      await unlink(path).catch(() => {});
      throw new WorkspaceError("validation_error", msg);
    };
    if (up.truncated()) await drop(`Arquivo acima do limite de ${MAX_PROJECT_FILE_MB} MB.`);
    const size = (await stat(path)).size;
    if (!size) await drop("Arquivo vazio.");
    const fh = await open(path, "r");
    const head = Buffer.alloc(Math.min(size, 8_000));
    await fh.read(head, 0, head.length, 0);
    await fh.close();
    if (!headMatches(mimeType, head)) await drop("O conteúdo não corresponde ao tipo do arquivo.");
    const sha256 = await new Promise<string>((res, rej) => {
      const h = createHash("sha256");
      createReadStream(path).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej);
    });
    const textExcerpt = TEXT_TYPES.has(mimeType) ? (await this.d.storage.read(key)).subarray(0, 100_000).toString("utf8") : null;
    return { id, key, name, mimeType, size, sha256, textExcerpt };
  }

  /** Arquivo do workspace sem projeto (ex.: recebido pelo Telegram), com as mesmas validações de tipo, conteúdo e tamanho. */
  async storeLoose(actor: Actor, up: Upload) {
    const f = await this.store(actor, up);
    await this.tx(actor, (tx) => tx.insert(files).values({ id: f.id, workspaceId: actor.workspaceId, uploadedBy: actor.userId, name: f.name, mimeType: f.mimeType, size: f.size, storageKey: f.key, sha256: f.sha256, textExcerpt: f.textExcerpt }));
    return { id: f.id, name: f.name, mimeType: f.mimeType, size: f.size };
  }

  async upload(actor: Actor, projectId: string, up: Upload, opts: { category?: string; shared?: boolean } = {}) {
    await this.tx(actor, (tx) => this.loadProject(tx, actor, projectId, { writable: true }));
    const f = await this.store(actor, up);
    const linkId = await this.tx(actor, async (tx) => {
      await tx.insert(files).values({ id: f.id, workspaceId: actor.workspaceId, uploadedBy: actor.userId, name: f.name, mimeType: f.mimeType, size: f.size, storageKey: f.key, sha256: f.sha256, textExcerpt: f.textExcerpt });
      const [l] = await tx
        .insert(projectFiles)
        .values({ workspaceId: actor.workspaceId, projectId, fileId: f.id, category: opts.category?.trim() || categoryOfMime(f.mimeType), sharedWithAgents: opts.shared ?? true, source: "upload", addedBy: actor.userId })
        .returning();
      await this.record(tx, actor, projectId, "file_added", `Arquivo enviado: ${f.name}.`, { fileId: f.id });
      return l!.id;
    });
    return (await this.list(actor, projectId)).find((x) => x.id === linkId)!;
  }

  /** Nova versão do mesmo documento: o vínculo passa a apontar para ela; as anteriores continuam consultáveis. */
  async newVersion(actor: Actor, projectId: string, linkId: string, up: Upload) {
    const cur = await this.tx(actor, async (tx) => {
      await this.loadProject(tx, actor, projectId, { writable: true });
      return this.loadLink(tx, actor, projectId, linkId);
    });
    const f = await this.store(actor, up);
    if (f.mimeType !== cur.file.mimeType) {
      await unlink(this.d.storage.localPath(f.key)).catch(() => {});
      throw new WorkspaceError("validation_error", "A nova versão deve ser do mesmo tipo do arquivo atual.");
    }
    await this.tx(actor, async (tx) => {
      await tx.insert(files).values({ id: f.id, workspaceId: actor.workspaceId, uploadedBy: actor.userId, name: cur.file.name, mimeType: f.mimeType, size: f.size, storageKey: f.key, sha256: f.sha256, textExcerpt: f.textExcerpt, previousVersionId: cur.file.id, version: cur.file.version + 1 });
      await tx.update(projectFiles).set({ fileId: f.id }).where(eq(projectFiles.id, linkId));
      await this.record(tx, actor, projectId, "file_version", `Nova versão (v${cur.file.version + 1}) de ${cur.file.name}.`, { fileId: f.id });
    });
    return (await this.list(actor, projectId)).find((x) => x.id === linkId)!;
  }

  async versions(actor: Actor, projectId: string, linkId: string): Promise<FileVersionDTO[]> {
    return this.tx(actor, async (tx) => {
      const { file } = await this.loadLink(tx, actor, projectId, linkId);
      const out: FileVersionDTO[] = [];
      let f: typeof files.$inferSelect | undefined = file;
      while (f && out.length < 100) {
        out.push({ fileId: f.id, version: f.version, name: f.name, size: f.size, createdAt: iso(f.createdAt)!, current: f.id === file.id });
        if (!f.previousVersionId) break;
        [f] = await tx.select().from(files).where(and(eq(files.id, f.previousVersionId), eq(files.workspaceId, actor.workspaceId)));
      }
      return out;
    });
  }

  /** Vincula arquivos já existentes no workspace (ex.: anexos de conversas). */
  async attach(actor: Actor, projectId: string, fileIds: string[], category?: string) {
    await this.tx(actor, async (tx) => {
      await this.loadProject(tx, actor, projectId, { writable: true });
      const rows = await tx.select().from(files).where(and(inArray(files.id, fileIds), eq(files.workspaceId, actor.workspaceId), isNull(files.deletedAt)));
      if (rows.length !== new Set(fileIds).size) throw new WorkspaceError("validation_error", "Arquivo inválido.");
      for (const f of rows) await tx.insert(projectFiles).values({ workspaceId: actor.workspaceId, projectId, fileId: f.id, category: category || categoryOfMime(f.mimeType), source: "upload", addedBy: actor.userId }).onConflictDoNothing();
      await this.record(tx, actor, projectId, "file_added", `${rows.length} arquivo(s) adicionado(s) ao projeto.`);
    });
    return this.list(actor, projectId);
  }

  async update(actor: Actor, projectId: string, linkId: string, input: { name?: string; category?: string; sharedWithAgents?: boolean }) {
    await this.tx(actor, async (tx) => {
      await this.loadProject(tx, actor, projectId, { writable: true });
      const { link, file } = await this.loadLink(tx, actor, projectId, linkId);
      const notes: string[] = [];
      if (input.name && input.name !== file.name) {
        await tx.update(files).set({ name: input.name.replace(/[\\/\0]/g, "_") }).where(eq(files.id, file.id));
        notes.push(`renomeado de ${file.name} para ${input.name}`);
      }
      const set: Partial<typeof projectFiles.$inferInsert> = {};
      if (input.category && input.category !== link.category) {
        set.category = input.category;
        notes.push(`categoria ${input.category}`);
      }
      if (input.sharedWithAgents !== undefined && input.sharedWithAgents !== link.sharedWithAgents) {
        set.sharedWithAgents = input.sharedWithAgents;
        notes.push(input.sharedWithAgents ? "compartilhado com os agentes autorizados" : "não compartilhado com agentes");
      }
      if (Object.keys(set).length) await tx.update(projectFiles).set(set).where(eq(projectFiles.id, linkId));
      if (notes.length) await this.record(tx, actor, projectId, "file_updated", `Arquivo ${input.name ?? file.name}: ${notes.join("; ")}.`, { fileId: file.id });
    });
    return (await this.list(actor, projectId)).find((x) => x.id === linkId)!;
  }

  /** Remove do projeto; o conteúdo é excluído quando o arquivo não é usado em outro projeto. */
  async remove(actor: Actor, projectId: string, linkId: string) {
    await this.tx(actor, async (tx) => {
      await this.loadProject(tx, actor, projectId, { writable: true });
      const { file } = await this.loadLink(tx, actor, projectId, linkId);
      await tx.delete(projectFiles).where(eq(projectFiles.id, linkId));
      const other = await tx.select({ id: projectFiles.id }).from(projectFiles).where(and(eq(projectFiles.fileId, file.id), ne(projectFiles.projectId, projectId))).limit(1);
      if (!other.length) {
        let f: typeof files.$inferSelect | undefined = file;
        while (f) {
          await tx.update(files).set({ deletedAt: new Date() }).where(eq(files.id, f.id));
          if (!f.previousVersionId) break;
          [f] = await tx.select().from(files).where(eq(files.id, f.previousVersionId));
        }
      }
      // Tarefas deixam de referenciar o arquivo removido.
      const tasks = await tx.select({ id: workTasks.id, fileIds: workTasks.fileIds }).from(workTasks).where(eq(workTasks.projectId, projectId));
      for (const t of tasks) if (t.fileIds.includes(file.id)) await tx.update(workTasks).set({ fileIds: t.fileIds.filter((x) => x !== file.id) }).where(eq(workTasks.id, t.id));
      await this.record(tx, actor, projectId, "file_removed", `Arquivo removido: ${file.name}.`, { fileId: file.id });
    });
  }

  /** Arquivo para visualização/baixa (RLS: só do workspace do usuário). */
  async content(actor: Actor, fileId: string) {
    const f = await this.tx(actor, async (tx) => {
      const [r] = await tx.select().from(files).where(and(eq(files.id, fileId), eq(files.workspaceId, actor.workspaceId)));
      return r;
    });
    if (!f || f.deletedAt) throw new WorkspaceError("not_found", "Arquivo não encontrado.");
    return { name: f.name, mimeType: f.mimeType, size: f.size, path: this.d.storage.localPath(f.storageKey), preview: previewOf(f.mimeType) };
  }
}
