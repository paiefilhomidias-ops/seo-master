import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, arrayContains, asc, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import {
  extOf, FILE_FAMILY_LABEL, FILE_FORMATS, FILE_LIMITS, familyOfExt, isFileExt,
  type AssociateFileInput, type FileDetailDTO, type FileDiffDTO, type FileFolderDTO, type FileListDTO, type FileListQuery, type FileLinkCreatedDTO,
  type FilePreviewDTO, type FileScanDTO, type SharedLinkViewDTO, type StartUploadInput, type StorageUsageDTO, type StoredFileDTO, type UpdateFileInput, type UploadSessionDTO,
} from "@seo-master/contracts";
import {
  agentConversations, agentHires, agentMessages, asSystem, fileEvents, fileFolders, fileGrants, fileLinks, files, fileUploads, kbLibraries, kbSources, projectFiles, projects, users, withUser, workTasks,
  type Database, type Tx,
} from "@seo-master/db";
import { IntakeError, lineDiff, type Actor, type BlobStore, type FileCore, type FileRow, type PreviewMeta, type Upload } from "@seo-master/files";

export type FilesErrorCode = "not_found" | "forbidden" | "conflict" | "validation_error" | "quota_exceeded" | "unavailable" | "gone";
export class FilesError extends Error {
  constructor(readonly code: FilesErrorCode, message: string) {
    super(message);
  }
}
export const FILES_HTTP: Record<FilesErrorCode, number> = { not_found: 404, forbidden: 403, conflict: 409, validation_error: 400, quota_exceeded: 413, unavailable: 503, gone: 410 };

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const MB = 1024 * 1024;
type Access = "owner" | "view" | "download" | "edit";
type FolderRow = typeof fileFolders.$inferSelect;
const RANK: Record<Access, number> = { view: 1, download: 2, edit: 3, owner: 4 };

export type FilesDeps = {
  db: Database;
  core: FileCore;
  storage: BlobStore;
  /** Endereço público do app (links de compartilhamento). */
  appUrl?: string | null;
  integrations?: {
    toProject?: (a: Actor, projectId: string, fileId: string) => Promise<unknown>;
    toKnowledge?: (a: Actor, libraryId: string, fileId: string) => Promise<unknown>;
  };
};

/** Converte erros do núcleo (validação de entrada) para o vocabulário do módulo. */
function intake(e: unknown): never {
  if (e instanceof IntakeError) {
    if (e.reason === "quota") throw new FilesError("quota_exceeded", e.message);
    if (e.reason === "unavailable") throw new FilesError("unavailable", e.message);
    throw new FilesError("validation_error", e.message);
  }
  throw e;
}

/**
 * Gerenciador de arquivos do SEO Master (Bloco 30): navegação, pastas, metadados, versões,
 * lixeira, compartilhamento controlado, links temporários, envios em partes e uso do espaço.
 * Toda gravação de conteúdo passa pelo FileCore (tipo real, segurança, cota, deduplicação).
 */
export class FileService {
  constructor(private readonly d: FilesDeps) {}

  private tx<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, a.userId, fn);
  }

  /* ---------------- Acesso ---------------- */

  /**
   * Carrega o arquivo com o nível de acesso do usuário: membro do workspace (RLS) é dono;
   * fora dele, só com compartilhamento ativo (arquivo ou pasta) para a própria conta.
   */
  async access(a: Actor, fileId: string, need: Access = "view"): Promise<{ f: FileRow; access: Access }> {
    const own = await this.tx(a, async (tx) => (await tx.select().from(files).where(eq(files.id, fileId)))[0]);
    let f = own;
    let access: Access | null = own ? "owner" : null;
    if (!own) {
      const r = await asSystem(this.d.db, async (tx) => {
        const [row] = await tx.select().from(files).where(eq(files.id, fileId));
        if (!row) return null;
        const lvl = await this.grantLevel(tx, a.userId, row);
        return lvl ? { row, lvl } : null;
      });
      if (r) {
        f = r.row;
        access = r.lvl;
      }
    }
    if (!f || !access || f.purgedAt) throw new FilesError("not_found", "Arquivo não encontrado.");
    if (access !== "owner" && (f.deletedAt || f.supersededAt)) throw new FilesError("not_found", "Arquivo não encontrado.");
    if (RANK[access] < RANK[need]) throw new FilesError("forbidden", need === "download" ? "O compartilhamento deste arquivo não permite baixar." : "Você não tem permissão para modificar este arquivo.");
    return { f, access };
  }

  /** Nível concedido por compartilhamento ativo (o maior entre o do arquivo e o das pastas acima dele). */
  private async grantLevel(tx: Tx, userId: string, f: FileRow): Promise<Access | null> {
    const folders = f.folderId ? await this.ancestors(tx, f.workspaceId, f.folderId) : [];
    const now = new Date();
    const g = await tx
      .select({ permission: fileGrants.permission })
      .from(fileGrants)
      .where(and(eq(fileGrants.granteeUserId, userId), isNull(fileGrants.revokedAt), or(isNull(fileGrants.expiresAt), gt(fileGrants.expiresAt, now)), or(eq(fileGrants.fileId, f.id), folders.length ? inArray(fileGrants.folderId, folders.map((x) => x.id)) : sql`false`)));
    if (!g.length) return null;
    return g.map((x) => x.permission as Access).sort((x, y) => RANK[y] - RANK[x])[0]!;
  }

  private async ancestors(tx: Tx, workspaceId: string, folderId: string) {
    const out: FolderRow[] = [];
    let id: string | null = folderId;
    while (id && out.length < 50) {
      const [f]: FolderRow[] = await tx.select().from(fileFolders).where(and(eq(fileFolders.id, id), eq(fileFolders.workspaceId, workspaceId)));
      if (!f) break;
      out.push(f);
      id = f.parentId;
    }
    return out;
  }

  /** Conteúdo pronto para baixar/ver: nunca de arquivo bloqueado ou com verificação pendente. */
  private assertServable(f: FileRow) {
    const scan = f.scan as { verdict?: string };
    if (f.status === "blocked" || scan.verdict === "blocked") throw new FilesError("forbidden", "Arquivo bloqueado pela verificação de segurança.");
    if (scan.verdict !== "clean") throw new FilesError("conflict", "O arquivo ainda não passou pela verificação de segurança.");
  }

  /* ---------------- DTOs ---------------- */

  private previewDTO(f: FileRow): FilePreviewDTO {
    const p = (f.preview ?? {}) as PreviewMeta;
    const ok = f.status === "ready";
    return {
      kind: ok ? (p.kind ?? "none") : "none",
      pages: p.pages ?? null,
      pagesRendered: ok ? (p.pageKeys?.length ?? p.pagesRendered ?? null) : null,
      width: p.width ?? null,
      height: p.height ?? null,
      durationSec: p.durationSec ?? null,
      codec: p.codec ?? null,
      sheets: p.sheets ?? null,
      entries: p.entries ?? null,
      hasText: Boolean(f.textExcerpt),
      hasThumb: ok && Boolean(p.thumbKey),
      note:
        f.status === "pending" || f.status === "processing"
          ? "Processando a pré-visualização…"
          : f.status === "failed"
            ? (f.processingError ?? p.note ?? "Não foi possível gerar a pré-visualização. Baixe o arquivo para abrir.")
            : (p.note ?? null),
    };
  }

  private scanDTO(f: FileRow): FileScanDTO {
    const s = (f.scan ?? {}) as { verdict?: "clean" | "blocked"; engine?: string; findings?: string[]; at?: string };
    return { verdict: s.verdict ?? "pending", engine: s.engine ?? "", findings: s.findings ?? [], at: s.at ?? null };
  }

  private async dtos(tx: Tx, rows: FileRow[], access: (f: FileRow) => Access, sharedIds: Set<string>): Promise<StoredFileDTO[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const ws = [...new Set(rows.map((r) => r.workspaceId))];
    const projs = await tx.select({ fileId: projectFiles.fileId, id: projects.id, name: projects.name }).from(projectFiles).innerJoin(projects, eq(projects.id, projectFiles.projectId)).where(inArray(projectFiles.fileId, ids));
    const who = await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...new Set(rows.map((r) => r.uploadedBy))]));
    const folders = await tx.select().from(fileFolders).where(inArray(fileFolders.workspaceId, ws));
    const fmap = new Map(folders.map((f) => [f.id, f]));
    const path = (id: string | null) => {
      const parts: string[] = [];
      for (let cur = id ? fmap.get(id) : undefined; cur && parts.length < 20; cur = cur.parentId ? fmap.get(cur.parentId) : undefined) parts.unshift(cur.name);
      return parts.join(" / ");
    };
    return rows.map((f) => {
      const ext = f.extension || extOf(f.name);
      const acc = access(f);
      const scan = this.scanDTO(f);
      return {
        id: f.id, name: f.name, extension: ext, family: familyOfExt(ext), mimeType: f.mimeType, size: f.size, status: f.status, processingError: f.processingError,
        version: f.version, folderId: f.folderId, folderPath: path(f.folderId), origin: f.origin, description: f.description, tags: f.tags, starred: f.starred,
        aiAccess: f.aiAccess, agentSlugs: f.agentSlugs,
        projects: projs.filter((p) => p.fileId === f.id).map((p) => ({ id: p.id, name: p.name })),
        uploadedBy: { id: f.uploadedBy, name: who.find((u) => u.id === f.uploadedBy)?.name ?? "Usuário" },
        createdAt: iso(f.createdAt)!, updatedAt: iso(f.updatedAt)!, deletedAt: iso(f.deletedAt),
        purgeAt: f.deletedAt ? iso(new Date(new Date(f.deletedAt).getTime() + FILE_LIMITS.trashDays * 86_400_000)) : null,
        preview: this.previewDTO(f), scan, access: acc,
        canDownload: RANK[acc] >= RANK.download && scan.verdict === "clean" && f.status !== "blocked",
        shared: sharedIds.has(f.id),
      };
    });
  }

  private async sharedSet(tx: Tx, ids: string[]) {
    if (!ids.length) return new Set<string>();
    const now = new Date();
    const g = await tx.select({ id: fileGrants.fileId }).from(fileGrants).where(and(inArray(fileGrants.fileId, ids), isNull(fileGrants.revokedAt), or(isNull(fileGrants.expiresAt), gt(fileGrants.expiresAt, now))));
    const l = await tx.select({ id: fileLinks.fileId }).from(fileLinks).where(and(inArray(fileLinks.fileId, ids), isNull(fileLinks.revokedAt), gt(fileLinks.expiresAt, now)));
    return new Set([...g, ...l].map((x) => x.id!).filter(Boolean));
  }

  /* ---------------- Listagem ---------------- */

  async list(a: Actor, q: FileListQuery): Promise<FileListDTO> {
    if (q.view === "shared_with_me") return this.sharedWithMe(a, q);
    return this.tx(a, async (tx) => {
      const conds: SQL[] = [eq(files.workspaceId, a.workspaceId), isNull(files.purgedAt), isNull(files.supersededAt)];
      conds.push(q.view === "trash" ? isNotNull(files.deletedAt) : isNull(files.deletedAt));
      const browsing = q.view === "all" && !q.q && !q.family && !q.ext && !q.tag && !q.starred && !q.projectId && !q.origin && !q.from && !q.to;
      if (q.folderId === "root" || (browsing && !q.folderId)) conds.push(isNull(files.folderId));
      else if (q.folderId) conds.push(eq(files.folderId, q.folderId));
      if (q.q) {
        const like = `%${q.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
        conds.push(or(ilike(files.name, like), ilike(files.description, like), ilike(files.textExcerpt, like), sql`exists (select 1 from unnest(${files.tags}) as t(tag) where t.tag ilike ${like})`)!);
      }
      if (q.family) {
        const exts = Object.entries(FILE_FORMATS).filter(([, v]) => v.family === q.family).map(([k]) => k);
        conds.push(inArray(files.extension, exts));
      }
      if (q.ext) conds.push(eq(files.extension, q.ext.toLowerCase()));
      if (q.tag) conds.push(arrayContains(files.tags, [q.tag]));
      if (q.starred) conds.push(eq(files.starred, true));
      if (q.origin) conds.push(eq(files.origin, q.origin));
      if (q.from) conds.push(gte(files.createdAt, new Date(`${q.from}T00:00:00Z`)));
      if (q.to) conds.push(lte(files.createdAt, new Date(`${q.to}T23:59:59Z`)));
      if (q.projectId) conds.push(inArray(files.id, tx.select({ id: projectFiles.fileId }).from(projectFiles).where(eq(projectFiles.projectId, q.projectId))));
      const col = { name: files.name, size: files.size, created: files.createdAt, updated: files.updatedAt }[q.view === "recent" ? "updated" : q.sort];
      const dir = q.view === "recent" ? desc : q.dir === "asc" ? asc : desc;
      const where = and(...conds);
      const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(files).where(where)) as [{ n: number }];
      const rows = await tx.select().from(files).where(where).orderBy(dir(col), desc(files.id)).limit(q.view === "recent" ? Math.min(q.limit, 30) : q.limit).offset(q.offset);
      const shared = await this.sharedSet(tx, rows.map((r) => r.id));
      const out = await this.dtos(tx, rows, () => "owner", shared);
      const folderId = q.folderId && q.folderId !== "root" ? q.folderId : null;
      const folders = q.view === "all" && (browsing || q.folderId) ? await this.folderDTOs(tx, a, folderId) : q.view === "trash" ? await this.trashedFolders(tx, a) : [];
      const breadcrumb = folderId ? (await this.ancestors(tx, a.workspaceId, folderId)).reverse().map((f) => ({ id: f.id, name: f.name })) : [];
      return { files: out, total: n, folders, breadcrumb };
    });
  }

  private async sharedWithMe(a: Actor, q: FileListQuery): Promise<FileListDTO> {
    return asSystem(this.d.db, async (tx) => {
      const now = new Date();
      const grants = await tx.select().from(fileGrants).where(and(eq(fileGrants.granteeUserId, a.userId), isNull(fileGrants.revokedAt), or(isNull(fileGrants.expiresAt), gt(fileGrants.expiresAt, now))));
      const level = new Map<string, Access>();
      const bump = (id: string, p: Access) => {
        const cur = level.get(id);
        if (!cur || RANK[p] > RANK[cur]) level.set(id, p);
      };
      for (const g of grants.filter((x) => x.fileId)) bump(g.fileId!, g.permission as Access);
      // Pastas compartilhadas: todos os arquivos dentro delas (inclusive subpastas).
      for (const g of grants.filter((x) => x.folderId)) {
        const all = await tx.select().from(fileFolders).where(and(eq(fileFolders.workspaceId, g.workspaceId), isNull(fileFolders.deletedAt)));
        const ids = new Set([g.folderId!]);
        for (let grew = true; grew; ) {
          grew = false;
          for (const f of all) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) (ids.add(f.id), (grew = true));
        }
        const inside = await tx.select({ id: files.id }).from(files).where(and(inArray(files.folderId, [...ids]), isNull(files.deletedAt), isNull(files.supersededAt), isNull(files.purgedAt)));
        for (const f of inside) bump(f.id, g.permission as Access);
      }
      const ids = [...level.keys()];
      if (!ids.length) return { files: [], total: 0, folders: [], breadcrumb: [] };
      const conds: SQL[] = [inArray(files.id, ids), isNull(files.deletedAt), isNull(files.supersededAt), isNull(files.purgedAt)];
      if (q.q) conds.push(ilike(files.name, `%${q.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`));
      const rows = await tx.select().from(files).where(and(...conds)).orderBy(desc(files.updatedAt)).limit(q.limit);
      return { files: await this.dtos(tx, rows, (f) => level.get(f.id) ?? "view", new Set()), total: rows.length, folders: [], breadcrumb: [] };
    });
  }

  /* ---------------- Pastas ---------------- */

  private async folderDTOs(tx: Tx, a: Actor, parentId: string | null): Promise<FileFolderDTO[]> {
    const rows = await tx.select().from(fileFolders).where(and(eq(fileFolders.workspaceId, a.workspaceId), isNull(fileFolders.deletedAt), parentId ? eq(fileFolders.parentId, parentId) : isNull(fileFolders.parentId))).orderBy(asc(fileFolders.name));
    return this.folderRows(tx, rows);
  }

  private async trashedFolders(tx: Tx, a: Actor) {
    const rows = await tx.select().from(fileFolders).where(and(eq(fileFolders.workspaceId, a.workspaceId), isNotNull(fileFolders.deletedAt))).orderBy(desc(fileFolders.deletedAt));
    // Só as pastas "raiz" da exclusão (a pasta-mãe não está na lixeira).
    const ids = new Set(rows.map((r) => r.id));
    return this.folderRows(tx, rows.filter((r) => !r.parentId || !ids.has(r.parentId)));
  }

  private async folderRows(tx: Tx, rows: FolderRow[]): Promise<FileFolderDTO[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const counts = await tx.select({ id: files.folderId, n: sql<number>`count(*)::int`, b: sql<number>`coalesce(sum(${files.size}),0)::float8` }).from(files).where(and(inArray(files.folderId, ids), isNull(files.supersededAt), isNull(files.purgedAt))).groupBy(files.folderId);
    const projs = await tx.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, rows.map((r) => r.projectId).filter((x): x is string => Boolean(x))));
    const now = new Date();
    const shared = await tx.select({ id: fileGrants.folderId }).from(fileGrants).where(and(inArray(fileGrants.folderId, ids), isNull(fileGrants.revokedAt), or(isNull(fileGrants.expiresAt), gt(fileGrants.expiresAt, now))));
    return rows.map((r) => {
      const c = counts.find((x) => x.id === r.id);
      const p = projs.find((x) => x.id === r.projectId);
      return { id: r.id, parentId: r.parentId, name: r.name, kind: r.kind, project: p ? { id: p.id, name: p.name } : null, files: c?.n ?? 0, bytes: Number(c?.b ?? 0), createdAt: iso(r.createdAt)!, shared: shared.some((s) => s.id === r.id) };
    });
  }

  async folders(a: Actor) {
    return this.tx(a, async (tx) => {
      const rows = await tx.select().from(fileFolders).where(and(eq(fileFolders.workspaceId, a.workspaceId), isNull(fileFolders.deletedAt))).orderBy(asc(fileFolders.name));
      return this.folderRows(tx, rows);
    });
  }

  private async loadFolder(tx: Tx, a: Actor, id: string) {
    const [f] = await tx.select().from(fileFolders).where(and(eq(fileFolders.id, id), eq(fileFolders.workspaceId, a.workspaceId), isNull(fileFolders.deletedAt)));
    if (!f) throw new FilesError("not_found", "Pasta não encontrada.");
    return f;
  }

  async createFolder(a: Actor, input: { name: string; parentId: string | null; kind: "personal" | "project" | "shared"; projectId: string | null }) {
    const id = await this.tx(a, async (tx) => {
      let kind = input.kind;
      let projectId = input.projectId;
      if (input.parentId) {
        const parent = await this.loadFolder(tx, a, input.parentId);
        const depth = (await this.ancestors(tx, a.workspaceId, parent.id)).length;
        if (depth >= FILE_LIMITS.folderDepth) throw new FilesError("validation_error", `Limite de ${FILE_LIMITS.folderDepth} níveis de pastas.`);
        kind = parent.kind;
        projectId = parent.projectId;
      }
      if (kind === "project") {
        if (!projectId) throw new FilesError("validation_error", "Escolha o projeto da pasta.");
        const [p] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.workspaceId, a.workspaceId)));
        if (!p) throw new FilesError("not_found", "Projeto não encontrado.");
      } else projectId = null;
      const dup = await tx.select({ id: fileFolders.id }).from(fileFolders).where(and(eq(fileFolders.workspaceId, a.workspaceId), isNull(fileFolders.deletedAt), input.parentId ? eq(fileFolders.parentId, input.parentId) : isNull(fileFolders.parentId), sql`lower(${fileFolders.name}) = lower(${input.name})`));
      if (dup.length) throw new FilesError("conflict", "Já existe uma pasta com esse nome aqui.");
      const [f] = await tx.insert(fileFolders).values({ workspaceId: a.workspaceId, parentId: input.parentId, name: input.name, kind, projectId, createdBy: a.userId }).returning();
      await this.d.core.event(tx, { workspaceId: a.workspaceId, folderId: f!.id, userId: a.userId, action: "folder_created", detail: `Pasta criada: ${input.name}.` });
      return f!.id;
    });
    return (await this.folders(a)).find((f) => f.id === id)!;
  }

  async updateFolder(a: Actor, id: string, input: { name?: string; parentId?: string | null }) {
    await this.tx(a, async (tx) => {
      const f = await this.loadFolder(tx, a, id);
      const set: Partial<typeof fileFolders.$inferInsert> = { updatedAt: new Date() };
      if (input.name) set.name = input.name;
      if (input.parentId !== undefined) {
        if (input.parentId) {
          const target = await this.loadFolder(tx, a, input.parentId);
          const chain = await this.ancestors(tx, a.workspaceId, target.id);
          if (chain.some((c) => c.id === id)) throw new FilesError("validation_error", "Uma pasta não pode ser movida para dentro dela mesma.");
          if (chain.length >= FILE_LIMITS.folderDepth) throw new FilesError("validation_error", `Limite de ${FILE_LIMITS.folderDepth} níveis de pastas.`);
        }
        set.parentId = input.parentId;
      }
      await tx.update(fileFolders).set(set).where(eq(fileFolders.id, id));
      await this.d.core.event(tx, { workspaceId: a.workspaceId, folderId: id, userId: a.userId, action: "folder_updated", detail: `Pasta ${f.name}${input.name && input.name !== f.name ? ` renomeada para ${input.name}` : ""}${input.parentId !== undefined ? " movida" : ""}.` });
    });
    return (await this.folders(a)).find((f) => f.id === id)!;
  }

  private async subtree(tx: Tx, a: Actor, id: string, deleted: boolean) {
    const all = await tx.select().from(fileFolders).where(and(eq(fileFolders.workspaceId, a.workspaceId), deleted ? isNotNull(fileFolders.deletedAt) : isNull(fileFolders.deletedAt)));
    const ids = new Set([id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const f of all) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) (ids.add(f.id), (grew = true));
    }
    return [...ids];
  }

  /** Pasta para a lixeira com tudo o que está dentro (recuperável por 30 dias). */
  async trashFolder(a: Actor, id: string) {
    const fileIds = await this.tx(a, async (tx) => {
      const f = await this.loadFolder(tx, a, id);
      const ids = await this.subtree(tx, a, id, false);
      await tx.update(fileFolders).set({ deletedAt: new Date() }).where(inArray(fileFolders.id, ids));
      await this.d.core.event(tx, { workspaceId: a.workspaceId, folderId: id, userId: a.userId, action: "folder_trash", detail: `Pasta ${f.name} foi para a lixeira com o conteúdo.` });
      return (await tx.select({ id: files.id }).from(files).where(and(inArray(files.folderId, ids), isNull(files.deletedAt), isNull(files.supersededAt)))).map((r) => r.id);
    });
    for (const fid of fileIds) await this.d.core.trash(a, fid);
  }

  async restoreFolder(a: Actor, id: string) {
    const fileIds = await this.tx(a, async (tx) => {
      const [f] = await tx.select().from(fileFolders).where(and(eq(fileFolders.id, id), eq(fileFolders.workspaceId, a.workspaceId), isNotNull(fileFolders.deletedAt)));
      if (!f) throw new FilesError("not_found", "Pasta não encontrada na lixeira.");
      if (f.parentId) {
        const [p] = await tx.select({ d: fileFolders.deletedAt }).from(fileFolders).where(eq(fileFolders.id, f.parentId));
        if (p?.d) await tx.update(fileFolders).set({ parentId: null }).where(eq(fileFolders.id, id));
      }
      const ids = await this.subtree(tx, a, id, true);
      await tx.update(fileFolders).set({ deletedAt: null }).where(inArray(fileFolders.id, ids));
      await this.d.core.event(tx, { workspaceId: a.workspaceId, folderId: id, userId: a.userId, action: "folder_restore", detail: `Pasta ${f.name} restaurada da lixeira.` });
      return (await tx.select({ id: files.id }).from(files).where(and(inArray(files.folderId, ids), isNotNull(files.deletedAt), isNull(files.purgedAt), isNull(files.supersededAt)))).map((r) => r.id);
    });
    for (const fid of fileIds) await this.d.core.restore(a, fid);
  }

  /* ---------------- Detalhes e metadados ---------------- */

  async get(a: Actor, id: string): Promise<FileDetailDTO> {
    const { f, access } = await this.access(a, id);
    if (access !== "owner") {
      const [dto] = await asSystem(this.d.db, (tx) => this.dtos(tx, [f], () => access, new Set()));
      return { ...dto!, versions: [], usage: [], events: [], links: [], grants: [], duplicates: [] };
    }
    const detail = await this.tx(a, async (tx) => {
      const chain = await this.d.core.chain(tx, a, id);
      const cur = chain[0]!;
      const shared = await this.sharedSet(tx, [cur.id]);
      const [dto] = await this.dtos(tx, [cur], () => "owner", shared);
      const allIds = chain.map((c) => c.id);
      const who = await tx.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, [...new Set(chain.map((c) => c.uploadedBy))]));
      const evs = await tx.select({ e: fileEvents, name: users.name }).from(fileEvents).leftJoin(users, eq(users.id, fileEvents.userId)).where(inArray(fileEvents.fileId, allIds)).orderBy(desc(fileEvents.createdAt)).limit(50);
      const usage: FileDetailDTO["usage"] = [];
      const pr = await tx.select({ id: projects.id, name: projects.name }).from(projectFiles).innerJoin(projects, eq(projects.id, projectFiles.projectId)).where(eq(projectFiles.fileId, cur.id));
      for (const p of pr) usage.push({ kind: "project", id: p.id, label: p.name, href: `/projetos/${p.id}` });
      const tk = await tx.select({ id: workTasks.id, title: workTasks.title }).from(workTasks).where(and(eq(workTasks.workspaceId, a.workspaceId), sql`${workTasks.fileIds} && ${`{${allIds.join(",")}}`}::uuid[]`)).limit(20);
      for (const t of tk) usage.push({ kind: "task", id: t.id, label: t.title, href: `/workspace?tarefa=${t.id}` });
      const cv = await tx.selectDistinct({ id: agentConversations.id, title: agentConversations.title }).from(agentMessages).innerJoin(agentConversations, eq(agentConversations.id, agentMessages.conversationId)).where(and(eq(agentMessages.workspaceId, a.workspaceId), sql`${agentMessages.attachmentIds} && ${`{${allIds.join(",")}}`}::uuid[]`)).limit(20);
      for (const c of cv) usage.push({ kind: "conversation", id: c.id, label: c.title || "Conversa", href: `/chat/${c.id}` });
      const kb = await tx.select({ id: kbSources.id, title: kbSources.title, lib: kbLibraries.name, libId: kbLibraries.id }).from(kbSources).innerJoin(kbLibraries, eq(kbLibraries.id, kbSources.libraryId)).where(and(inArray(kbSources.fileId, allIds), isNull(kbSources.removedAt)));
      for (const k of kb) usage.push({ kind: "knowledge", id: k.id, label: `${k.lib} — ${k.title}`, href: `/conhecimento/${k.libId}` });
      const now = new Date();
      const links = await tx.select().from(fileLinks).where(eq(fileLinks.fileId, cur.id)).orderBy(desc(fileLinks.createdAt));
      const folderIds = cur.folderId ? (await this.ancestors(tx, a.workspaceId, cur.folderId)).map((x) => x.id) : [];
      const dups = await tx.select({ id: files.id, name: files.name }).from(files).where(and(eq(files.workspaceId, a.workspaceId), eq(files.sha256, cur.sha256), ne(files.id, cur.id), isNull(files.deletedAt), isNull(files.supersededAt), isNull(files.purgedAt))).limit(10);
      return {
        ...dto!,
        versions: chain.map((v) => ({ id: v.id, version: v.version, name: v.name, size: v.size, createdAt: iso(v.createdAt)!, by: who.find((u) => u.id === v.uploadedBy)?.name ?? "Usuário", current: v.id === cur.id, note: v.purgedAt ? "Conteúdo excluído" : "", hasText: Boolean(v.textExcerpt) })),
        usage,
        events: evs.map((r) => ({ id: r.e.id, action: r.e.action, detail: r.e.detail, by: r.name ?? "Sistema", at: iso(r.e.createdAt)! })),
        links: links.map((l) => ({ id: l.id, permission: l.permission, expiresAt: iso(l.expiresAt)!, revokedAt: iso(l.revokedAt), accessCount: l.accessCount, createdAt: iso(l.createdAt)! })),
        grants: [] as FileDetailDTO["grants"],
        duplicates: dups,
        folderIds,
      };
    });
    // Nomes de outras contas: lidos pelo sistema, fora da transação do usuário (o dono já foi autorizado acima).
    const { folderIds, ...out } = detail;
    const now = new Date();
    const grants = await asSystem(this.d.db, (stx) =>
      stx
        .select({ g: fileGrants, email: users.email, name: users.name })
        .from(fileGrants)
        .innerJoin(users, eq(users.id, fileGrants.granteeUserId))
        .where(and(eq(fileGrants.workspaceId, a.workspaceId), isNull(fileGrants.revokedAt), or(isNull(fileGrants.expiresAt), gt(fileGrants.expiresAt, now)), or(eq(fileGrants.fileId, out.id), folderIds.length ? inArray(fileGrants.folderId, folderIds) : sql`false`))),
    );
    return { ...out, grants: grants.map((r) => ({ id: r.g.id, email: r.email, name: r.name, permission: r.g.permission, expiresAt: iso(r.g.expiresAt), via: r.g.fileId ? "file" : "folder" })) };
  }

  async update(a: Actor, id: string, input: UpdateFileInput) {
    const { f, access } = await this.access(a, id, "edit");
    if (f.supersededAt || f.deletedAt) throw new FilesError("conflict", "Só a versão atual (fora da lixeira) pode ser alterada.");
    const ext = f.extension || extOf(f.name);
    let name = input.name;
    // O tipo real não muda ao renomear: a extensão é mantida.
    if (name && ext && extOf(name) !== ext) name = `${name.replace(/\.[A-Za-z0-9]{1,10}$/, "")}.${ext}`;
    const owner = access === "owner";
    const set: Partial<typeof files.$inferInsert> = { updatedAt: new Date(), updatedBy: a.userId };
    if (name) set.name = name;
    if (input.description !== undefined) set.description = input.description;
    if (input.tags) set.tags = [...new Set(input.tags)];
    if (owner) {
      if (input.starred !== undefined) set.starred = input.starred;
      if (input.aiAccess !== undefined) set.aiAccess = input.aiAccess;
      if (input.agentSlugs) set.agentSlugs = [...new Set(input.agentSlugs)];
    } else if (input.starred !== undefined || input.aiAccess !== undefined || input.agentSlugs || input.folderId !== undefined) throw new FilesError("forbidden", "Só a conta dona do arquivo altera pasta, favoritos e acesso dos agentes.");
    const notes: string[] = [];
    if (name && name !== f.name) notes.push(`renomeado de ${f.name} para ${name}`);
    if (input.aiAccess !== undefined && input.aiAccess !== f.aiAccess) notes.push(input.aiAccess ? "acesso da IA liberado" : "acesso da IA bloqueado");
    if (input.agentSlugs) notes.push(input.agentSlugs.length ? `restrito aos agentes: ${input.agentSlugs.join(", ")}` : "liberado para todos os agentes autorizados");
    if (input.tags) notes.push(`etiquetas: ${input.tags.join(", ") || "nenhuma"}`);
    const run = async (tx: Tx) => {
      if (owner && input.folderId !== undefined) {
        if (input.folderId) await this.loadFolder(tx, a, input.folderId);
        set.folderId = input.folderId;
        notes.push(input.folderId ? "movido de pasta" : "movido para a raiz");
      }
      await tx.update(files).set(set).where(eq(files.id, f.id));
      // Acesso dos agentes vale para o documento todo (versões anteriores também).
      if (owner && (input.aiAccess !== undefined || input.agentSlugs)) {
        const chain = await this.d.core.chain(tx, a, f.id);
        await tx.update(files).set({ aiAccess: set.aiAccess ?? f.aiAccess, agentSlugs: set.agentSlugs ?? f.agentSlugs }).where(inArray(files.id, chain.map((c) => c.id)));
      }
      if (notes.length) await this.d.core.event(tx, { workspaceId: f.workspaceId, fileId: f.id, userId: a.userId, action: "updated", detail: `${name ?? f.name}: ${notes.join("; ")}.` });
    };
    if (owner) await this.tx(a, run);
    else await asSystem(this.d.db, run);
    return this.get(a, id);
  }

  /* ---------------- Envio ---------------- */

  /** Envio direto (até 16 MB por requisição); arquivos maiores usam o envio em partes. */
  async upload(a: Actor, up: Upload, opts: { folderId: string | null; projectId: string | null }) {
    if (opts.folderId) await this.tx(a, (tx) => this.loadFolder(tx, a, opts.folderId!));
    const row = await this.d.core.ingest(a, up, { folderId: opts.folderId }).catch(intake);
    if (opts.projectId) await this.associate(a, row.id, { kind: "project", id: opts.projectId });
    return this.get(a, row.id);
  }

  async newVersion(a: Actor, id: string, up: Upload) {
    const { f } = await this.access(a, id, "owner");
    if (f.supersededAt || f.deletedAt) throw new FilesError("conflict", "Envie a nova versão sobre a versão atual (fora da lixeira).");
    const path = await this.d.core.receive(a, up).catch(intake);
    const row = await this.d.core.ingestPath(a, path, up.name, { replace: f }).catch(intake);
    return this.get(a, row.id);
  }

  async restoreVersion(a: Actor, id: string, versionId: string) {
    await this.access(a, id, "owner");
    const row = await this.d.core.restoreVersion(a, id, versionId).catch(intake);
    return this.get(a, row.id);
  }

  async diff(a: Actor, id: string, fromId: string, toId: string): Promise<FileDiffDTO> {
    await this.access(a, id, "owner");
    return this.tx(a, async (tx) => {
      const chain = await this.d.core.chain(tx, a, id);
      const from = chain.find((c) => c.id === fromId);
      const to = chain.find((c) => c.id === toId);
      if (!from || !to) throw new FilesError("not_found", "Versão não encontrada.");
      if (!from.textExcerpt || !to.textExcerpt) throw new FilesError("conflict", "Comparação disponível só para versões com texto extraído (documentos, planilhas e textos processados).");
      return { from: from.version, to: to.version, ...lineDiff(from.textExcerpt, to.textExcerpt) };
    });
  }

  /* ---------------- Envio em partes ---------------- */

  private uploadDTO(u: typeof fileUploads.$inferSelect, dup: { id: string; name: string } | null = null): UploadSessionDTO {
    return {
      id: u.id, name: u.name, size: u.size, partSize: u.partSize, received: u.received, nextPart: u.nextPart, totalParts: Math.ceil(u.size / u.partSize),
      status: u.status, error: u.error, fileId: u.fileId, expiresAt: iso(u.expiresAt)!, duplicateOf: dup,
    };
  }
  private incomingKey(u: { workspaceId: string; id: string }) {
    return `${u.workspaceId}/incoming/upload-${u.id}`;
  }

  async startUpload(a: Actor, input: StartUploadInput): Promise<UploadSessionDTO> {
    const ext = extOf(input.name);
    if (!isFileExt(ext)) throw new FilesError("validation_error", `Formato não suportado${ext ? ` (.${ext})` : ""}.`);
    await this.d.core.assertCapacity(a, input.size).catch(intake);
    return this.tx(a, async (tx) => {
      if (input.folderId) await this.loadFolder(tx, a, input.folderId);
      if (input.replaceFileId) {
        const [f] = await tx.select().from(files).where(and(eq(files.id, input.replaceFileId), eq(files.workspaceId, a.workspaceId), isNull(files.deletedAt), isNull(files.supersededAt)));
        if (!f) throw new FilesError("not_found", "Arquivo não encontrado.");
      }
      if (input.projectId) {
        const [p] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, a.workspaceId)));
        if (!p) throw new FilesError("not_found", "Projeto não encontrado.");
      }
      const [dup] = input.sha256 ? await tx.select({ id: files.id, name: files.name }).from(files).where(and(eq(files.workspaceId, a.workspaceId), eq(files.sha256, input.sha256), isNull(files.deletedAt), isNull(files.supersededAt), isNull(files.purgedAt))).limit(1) : [];
      const [u] = await tx
        .insert(fileUploads)
        .values({
          workspaceId: a.workspaceId, userId: a.userId, name: input.name, declaredType: input.type, size: input.size, partSize: FILE_LIMITS.partMB * MB,
          folderId: input.folderId, projectId: input.projectId, replaceFileId: input.replaceFileId, expiresAt: new Date(Date.now() + FILE_LIMITS.uploadTtlHours * 3_600_000),
        })
        .returning();
      return this.uploadDTO(u!, dup ?? null);
    });
  }

  private async loadUpload(tx: Tx, a: Actor, id: string) {
    const [u] = await tx.select().from(fileUploads).where(and(eq(fileUploads.id, id), eq(fileUploads.workspaceId, a.workspaceId), eq(fileUploads.userId, a.userId)));
    if (!u) throw new FilesError("not_found", "Envio não encontrado.");
    if (u.status === "open" && u.expiresAt < new Date()) {
      await tx.update(fileUploads).set({ status: "expired", updatedAt: new Date() }).where(eq(fileUploads.id, id));
      throw new FilesError("gone", "O envio expirou. Comece de novo.");
    }
    return u;
  }

  async uploadStatus(a: Actor, id: string) {
    return this.tx(a, async (tx) => this.uploadDTO(await this.loadUpload(tx, a, id)));
  }

  /**
   * Recebe a parte `n`. Repetir uma parte já recebida é seguro (retorna o estado atual);
   * pular partes é recusado. O arquivo final é montado em ordem no armazenamento.
   */
  async putPart(a: Actor, id: string, n: number, body: Readable) {
    const u = await this.tx(a, (tx) => this.loadUpload(tx, a, id));
    if (u.status !== "open") throw new FilesError("conflict", "Este envio não está mais aberto.");
    if (n < u.nextPart) {
      body.resume();
      return this.uploadDTO(u);
    }
    if (n > u.nextPart) throw new FilesError("conflict", `Parte fora de ordem: esperada a parte ${u.nextPart}.`);
    const partKey = `${this.incomingKey(u)}.p${n}`;
    // Corta a parte que passar do tamanho combinado (não deixa encher o disco).
    let seen = 0;
    const limited = body.pipe(
      new Transform({
        transform(chunk: Buffer, _enc, cb) {
          seen += chunk.length;
          cb(seen > u.partSize ? new FilesError("validation_error", "Parte maior que o tamanho combinado.") : null, chunk);
        },
      }),
    );
    body.on("error", (e) => limited.destroy(e));
    await this.d.storage.writeStream(partKey, limited);
    const partPath = this.d.storage.localPath(partKey);
    try {
      const { size } = await stat(partPath);
      const last = n === Math.ceil(u.size / u.partSize) - 1;
      if (!size || size > u.partSize || (!last && size !== u.partSize) || u.received + size > u.size) throw new FilesError("validation_error", "Tamanho da parte não confere com o envio iniciado.");
      const main = this.d.storage.localPath(this.incomingKey(u));
      await mkdir(dirname(main), { recursive: true });
      await pipeline(createReadStream(partPath), createWriteStream(main, { flags: n === 0 ? "w" : "a" }));
      const next = await this.tx(a, async (tx) => {
        const [r] = await tx.update(fileUploads).set({ received: u.received + size, nextPart: n + 1, updatedAt: new Date() }).where(and(eq(fileUploads.id, id), eq(fileUploads.nextPart, n))).returning();
        if (!r) throw new FilesError("conflict", "A parte já foi recebida.");
        return r;
      });
      return this.uploadDTO(next);
    } finally {
      await rm(partPath, { force: true });
    }
  }

  async completeUpload(a: Actor, id: string) {
    const u = await this.tx(a, (tx) => this.loadUpload(tx, a, id));
    if (u.status === "completed" && u.fileId) return { session: this.uploadDTO(u), file: await this.get(a, u.fileId) };
    if (u.status !== "open") throw new FilesError("conflict", "Este envio não está mais aberto.");
    if (u.received !== u.size) throw new FilesError("validation_error", `Faltam partes: recebidos ${u.received} de ${u.size} bytes.`);
    const path = this.d.storage.localPath(this.incomingKey(u));
    try {
      let replace: FileRow | undefined;
      if (u.replaceFileId) replace = (await this.access(a, u.replaceFileId, "owner")).f;
      const row = await this.d.core.ingestPath(a, path, u.name, { folderId: u.folderId, replace });
      const done = await this.tx(a, async (tx) => (await tx.update(fileUploads).set({ status: "completed", fileId: row.id, updatedAt: new Date() }).where(eq(fileUploads.id, id)).returning())[0]!);
      if (u.projectId) await this.associate(a, row.id, { kind: "project", id: u.projectId }).catch(() => undefined);
      return { session: this.uploadDTO(done), file: await this.get(a, row.id) };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha ao concluir o envio.";
      await this.tx(a, (tx) => tx.update(fileUploads).set({ status: "failed", error: msg.slice(0, 500), updatedAt: new Date() }).where(eq(fileUploads.id, id)));
      return intake(e);
    }
  }

  async cancelUpload(a: Actor, id: string) {
    const u = await this.tx(a, (tx) => this.loadUpload(tx, a, id));
    if (u.status === "open") await this.tx(a, (tx) => tx.update(fileUploads).set({ status: "cancelled", updatedAt: new Date() }).where(eq(fileUploads.id, id)));
    await this.d.storage.remove(this.incomingKey(u)).catch(() => undefined);
  }

  /** Manutenção: envios abandonados expiram e o conteúdo parcial é apagado. */
  async expireUploads() {
    const old = await asSystem(this.d.db, (tx) => tx.update(fileUploads).set({ status: "expired", updatedAt: new Date() }).where(and(eq(fileUploads.status, "open"), lt(fileUploads.expiresAt, new Date()))).returning());
    for (const u of old) await this.d.storage.remove(this.incomingKey(u)).catch(() => undefined);
    return old.length;
  }

  /* ---------------- Lixeira e exclusão ---------------- */

  async trash(a: Actor, id: string) {
    await this.access(a, id, "owner");
    await this.d.core.trash(a, id);
  }
  async restore(a: Actor, id: string) {
    await this.access(a, id, "owner");
    await this.d.core.restore(a, id);
    return this.get(a, id);
  }
  /** Exclusão definitiva (operação irreversível: a rota pede aprovação). */
  async purge(a: Actor, id: string) {
    await this.access(a, id, "owner");
    await this.d.core.purge(a, id);
  }
  async emptyTrash(a: Actor) {
    const ids = await this.tx(a, async (tx) => (await tx.select({ id: files.id }).from(files).where(and(eq(files.workspaceId, a.workspaceId), isNotNull(files.deletedAt), isNull(files.purgedAt), isNull(files.supersededAt)))).map((r) => r.id));
    for (const id of ids) await this.d.core.purge(a, id);
    await this.tx(a, (tx) => tx.delete(fileFolders).where(and(eq(fileFolders.workspaceId, a.workspaceId), isNotNull(fileFolders.deletedAt))));
    return ids.length;
  }

  /* ---------------- Conteúdo ---------------- */

  /** Caminho do conteúdo para a rota servir (a chave interna nunca sai do servidor). */
  async content(a: Actor, id: string, mode: "view" | "download") {
    const { f } = await this.access(a, id, mode === "download" ? "download" : "view");
    this.assertServable(f);
    if (mode === "download") await this.tx(a, (tx) => this.d.core.event(tx, { workspaceId: f.workspaceId, fileId: f.id, userId: a.userId, action: "download", detail: `${f.name} baixado.` })).catch(() => undefined);
    return { path: this.d.storage.localPath(f.storageKey), name: f.name, mimeType: f.mimeType, size: f.size, ext: f.extension || extOf(f.name) };
  }

  /** Derivados da pré-visualização (miniatura, páginas, dados da planilha/arquivo compactado). */
  async derived(a: Actor, id: string, what: { kind: "thumb" } | { kind: "page"; n: number } | { kind: "data" }) {
    const { f } = await this.access(a, id, "view");
    return this.derivedOf(f, what);
  }

  private derivedOf(f: FileRow, what: { kind: "thumb" } | { kind: "page"; n: number } | { kind: "data" }) {
    this.assertServable(f);
    if (f.status !== "ready") throw new FilesError("conflict", "A pré-visualização não está disponível.");
    const p = f.preview as PreviewMeta;
    const key = what.kind === "thumb" ? p.thumbKey : what.kind === "data" ? p.dataKey : p.pageKeys?.[what.n - 1];
    if (!key) throw new FilesError("not_found", "Pré-visualização não encontrada.");
    return { path: this.d.storage.localPath(key), mimeType: what.kind === "data" ? "application/json" : key.endsWith(".png") ? "image/png" : "image/jpeg" };
  }

  /** Texto extraído (pré-visualização de documentos sem páginas renderizadas). Só o que foi realmente extraído. */
  async previewText(a: Actor, id: string) {
    const { f } = await this.access(a, id, "view");
    return this.textOf(f);
  }
  private textOf(f: FileRow) {
    this.assertServable(f);
    if (f.status !== "ready" || !f.textExcerpt) throw new FilesError("not_found", "Nenhum texto extraído deste arquivo.");
    return f.textExcerpt;
  }

  /* ---------------- Associações ---------------- */

  async associate(a: Actor, id: string, input: AssociateFileInput) {
    const { f } = await this.access(a, id, "owner");
    if (f.deletedAt || f.supersededAt) throw new FilesError("conflict", "Associe a versão atual do arquivo.");
    if (input.kind === "project") {
      if (!this.d.integrations?.toProject) throw new FilesError("unavailable", "Projetos indisponíveis.");
      await this.d.integrations.toProject(a, input.id, f.id);
    } else if (input.kind === "knowledge") {
      if (!this.d.integrations?.toKnowledge) throw new FilesError("unavailable", "Knowledge Studio indisponível.");
      await this.d.integrations.toKnowledge(a, input.id, f.id);
    } else {
      await this.tx(a, async (tx) => {
        const [t] = await tx.select().from(workTasks).where(and(eq(workTasks.id, input.id), eq(workTasks.workspaceId, a.workspaceId)));
        if (!t) throw new FilesError("not_found", "Tarefa não encontrada.");
        // Referência, sem cópia do conteúdo.
        if (!t.fileIds.includes(f.id)) await tx.update(workTasks).set({ fileIds: [...t.fileIds, f.id] }).where(eq(workTasks.id, t.id));
      });
    }
    await this.tx(a, (tx) => this.d.core.event(tx, { workspaceId: a.workspaceId, fileId: f.id, userId: a.userId, action: "associated", detail: `${f.name} associado a ${input.kind === "project" ? "um projeto" : input.kind === "task" ? "uma tarefa" : "uma biblioteca do Knowledge Studio"}.` }));
    return this.get(a, id);
  }

  /* ---------------- Compartilhamento ---------------- */

  async grant(a: Actor, targetId: string, input: { email: string; permission: "view" | "download" | "edit"; days: number | null; target: "file" | "folder" }) {
    const target = input.target === "file" ? (await this.access(a, targetId, "owner")).f : null;
    const folder = input.target === "folder" ? await this.tx(a, (tx) => this.loadFolder(tx, a, targetId)) : null;
    const [grantee] = await asSystem(this.d.db, (tx) => tx.select({ id: users.id, name: users.name }).from(users).where(sql`lower(${users.email}) = lower(${input.email})`));
    // Mesma mensagem para conta inexistente: não revela quem está cadastrado além do necessário.
    if (!grantee) throw new FilesError("not_found", "Não há conta do SEO Master com esse e-mail.");
    if (grantee.id === a.userId) throw new FilesError("validation_error", "O arquivo já é seu.");
    await this.tx(a, async (tx) => {
      // Um compartilhamento ativo por pessoa e alvo: o novo substitui o anterior.
      await tx.update(fileGrants).set({ revokedAt: new Date() }).where(and(eq(fileGrants.granteeUserId, grantee.id), isNull(fileGrants.revokedAt), target ? eq(fileGrants.fileId, target.id) : eq(fileGrants.folderId, folder!.id)));
      await tx.insert(fileGrants).values({ workspaceId: a.workspaceId, fileId: target?.id ?? null, folderId: folder?.id ?? null, granteeUserId: grantee.id, permission: input.permission, expiresAt: input.days ? new Date(Date.now() + input.days * 86_400_000) : null, createdBy: a.userId });
      const label = { view: "ver", download: "ver e baixar", edit: "ver, baixar e modificar" }[input.permission];
      await this.d.core.event(tx, { workspaceId: a.workspaceId, fileId: target?.id ?? null, folderId: folder?.id ?? null, userId: a.userId, action: "shared", detail: `${target?.name ?? `Pasta ${folder!.name}`} compartilhado com ${grantee.name} (${label}${input.days ? `, por ${input.days} dias` : ""}).` });
    });
    return target ? this.get(a, target.id) : null;
  }

  async revokeGrant(a: Actor, grantId: string) {
    await this.tx(a, async (tx) => {
      const [g] = await tx.select().from(fileGrants).where(and(eq(fileGrants.id, grantId), eq(fileGrants.workspaceId, a.workspaceId)));
      if (!g) throw new FilesError("not_found", "Compartilhamento não encontrado.");
      await tx.update(fileGrants).set({ revokedAt: new Date() }).where(eq(fileGrants.id, grantId));
      await this.d.core.event(tx, { workspaceId: a.workspaceId, fileId: g.fileId, folderId: g.folderId, userId: a.userId, action: "unshared", detail: "Compartilhamento revogado." });
    });
  }

  /** Link com validade obrigatória; só o hash do token é guardado. */
  async createLink(a: Actor, id: string, input: { permission: "view" | "download"; days: number }): Promise<FileLinkCreatedDTO> {
    const { f } = await this.access(a, id, "owner");
    if (f.deletedAt || f.supersededAt) throw new FilesError("conflict", "Compartilhe a versão atual do arquivo.");
    this.assertServable(f);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + input.days * 86_400_000);
    const row = await this.tx(a, async (tx) => {
      const [l] = await tx.insert(fileLinks).values({ workspaceId: a.workspaceId, fileId: f.id, tokenHash: createHash("sha256").update(token).digest("hex"), permission: input.permission, expiresAt, createdBy: a.userId }).returning();
      await this.d.core.event(tx, { workspaceId: a.workspaceId, fileId: f.id, userId: a.userId, action: "link_created", detail: `Link de compartilhamento criado (${input.permission === "view" ? "só visualizar" : "visualizar e baixar"}, válido por ${input.days} dias).` });
      return l!;
    });
    const base = (this.d.appUrl ?? "").replace(/\/$/, "");
    return { id: row.id, url: `${base}/compartilhado/${token}`, permission: input.permission, expiresAt: expiresAt.toISOString() };
  }

  async revokeLink(a: Actor, linkId: string) {
    await this.tx(a, async (tx) => {
      const [l] = await tx.select().from(fileLinks).where(and(eq(fileLinks.id, linkId), eq(fileLinks.workspaceId, a.workspaceId)));
      if (!l) throw new FilesError("not_found", "Link não encontrado.");
      await tx.update(fileLinks).set({ revokedAt: new Date() }).where(eq(fileLinks.id, linkId));
      await this.d.core.event(tx, { workspaceId: a.workspaceId, fileId: l.fileId, userId: a.userId, action: "link_revoked", detail: "Link de compartilhamento revogado." });
    });
  }

  /** Acesso público por link (sem conta): validade, revogação e verificação de segurança conferidas a cada acesso. */
  private async byToken(token: string) {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new FilesError("not_found", "Link inválido ou expirado.");
    const hash = createHash("sha256").update(token).digest("hex");
    return asSystem(this.d.db, async (tx) => {
      const [r] = await tx.select({ l: fileLinks, f: files }).from(fileLinks).innerJoin(files, eq(files.id, fileLinks.fileId)).where(eq(fileLinks.tokenHash, hash));
      if (!r || r.l.revokedAt || r.l.expiresAt < new Date() || r.f.deletedAt || r.f.purgedAt) throw new FilesError("not_found", "Link inválido ou expirado.");
      return r;
    });
  }

  async linkView(token: string): Promise<SharedLinkViewDTO> {
    const { l, f } = await this.byToken(token);
    return { name: f.name, extension: f.extension || extOf(f.name), size: f.size, permission: l.permission, expiresAt: iso(l.expiresAt)!, preview: this.previewDTO(f) };
  }

  async linkContent(token: string, what: { kind: "file"; download: boolean } | { kind: "thumb" } | { kind: "page"; n: number } | { kind: "data" }) {
    const { l, f } = await this.byToken(token);
    this.assertServable(f);
    if (what.kind === "file") {
      if (what.download && l.permission !== "download") throw new FilesError("forbidden", "Este link permite só visualizar.");
      await asSystem(this.d.db, async (tx) => {
        await tx.update(fileLinks).set({ accessCount: sql`${fileLinks.accessCount} + 1`, lastAccessAt: new Date() }).where(eq(fileLinks.id, l.id));
        if (what.download) await this.d.core.event(tx, { workspaceId: f.workspaceId, fileId: f.id, action: "link_download", detail: `${f.name} baixado por link compartilhado.` });
      });
      return { path: this.d.storage.localPath(f.storageKey), name: f.name, mimeType: f.mimeType, size: f.size, ext: f.extension || extOf(f.name) };
    }
    const d = this.derivedOf(f, what);
    return { ...d, name: f.name, size: null, ext: "" };
  }

  async linkText(token: string) {
    const { f } = await this.byToken(token);
    return this.textOf(f);
  }

  /* ---------------- Espaço ---------------- */

  async usage(a: Actor, quota?: { limitBytes: number | null; exempt: boolean; planName: string }): Promise<StorageUsageDTO> {
    const q = quota ?? { limitBytes: null, exempt: false, planName: "" };
    const serverFree = await this.d.core.serverFreeBytes();
    return this.tx(a, async (tx) => {
      const live = and(eq(files.workspaceId, a.workspaceId), isNull(files.purgedAt));
      const stored = await this.d.core.storedBytes(tx, a.workspaceId);
      const [tot] = await tx.select({ b: sql<number>`coalesce(sum(${files.size}),0)::float8`, n: sql<number>`count(*) filter (where ${files.deletedAt} is null and ${files.supersededAt} is null)::int`, t: sql<number>`coalesce(sum(${files.size}) filter (where ${files.deletedAt} is not null),0)::float8` }).from(files).where(live);
      const fam = await tx.select({ ext: files.extension, n: sql<number>`count(*)::int`, b: sql<number>`coalesce(sum(${files.size}),0)::float8` }).from(files).where(and(live, isNull(files.deletedAt), isNull(files.supersededAt))).groupBy(files.extension);
      const byFamily = new Map<string, { files: number; bytes: number }>();
      for (const r of fam) {
        const k = familyOfExt(r.ext) ?? "other";
        const cur = byFamily.get(k) ?? { files: 0, bytes: 0 };
        byFamily.set(k, { files: cur.files + r.n, bytes: cur.bytes + Number(r.b) });
      }
      const largest = await tx.select({ id: files.id, name: files.name, size: files.size, extension: files.extension }).from(files).where(and(live, isNull(files.deletedAt), isNull(files.supersededAt))).orderBy(desc(files.size)).limit(10);
      const since = new Date(Date.now() - 30 * 86_400_000);
      const hist = await tx.select({ day: sql<string>`to_char(${files.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`, b: sql<number>`coalesce(sum(${files.size}),0)::float8`, n: sql<number>`count(*)::int` }).from(files).where(and(live, gte(files.createdAt, since))).groupBy(sql`1`).orderBy(sql`1`);
      return {
        usedBytes: Number(tot?.b ?? 0), trashBytes: Number(tot?.t ?? 0), storedBytes: stored, files: tot?.n ?? 0,
        limitBytes: q.exempt ? null : q.limitBytes, exempt: q.exempt, planName: q.planName,
        byFamily: [...byFamily.entries()].map(([family, v]) => ({ family, label: FILE_FAMILY_LABEL[family as keyof typeof FILE_FAMILY_LABEL] ?? "Outros", ...v })).sort((x, y) => y.bytes - x.bytes),
        largest: largest.map((l) => ({ ...l, extension: l.extension || extOf(l.name) })),
        history: hist.map((h) => ({ day: h.day, bytes: Number(h.b), files: h.n })),
        serverFreeBytes: serverFree,
      };
    });
  }

  /** Opções para associar (projetos, tarefas, bibliotecas do workspace). */
  async targets(a: Actor) {
    return this.tx(a, async (tx) => ({
      projects: await tx.select({ id: projects.id, name: projects.name }).from(projects).where(and(eq(projects.workspaceId, a.workspaceId), isNull(projects.archivedAt))).orderBy(asc(projects.name)).limit(200),
      tasks: await tx.select({ id: workTasks.id, name: workTasks.title }).from(workTasks).where(eq(workTasks.workspaceId, a.workspaceId)).orderBy(desc(workTasks.createdAt)).limit(100),
      libraries: await tx.select({ id: kbLibraries.id, name: kbLibraries.name }).from(kbLibraries).where(eq(kbLibraries.workspaceId, a.workspaceId)).orderBy(asc(kbLibraries.name)).limit(200),
      /** Agentes contratados ativos: usados para restringir quais agentes leem um arquivo. */
      agents: (await tx.select({ slug: agentHires.agentSlug }).from(agentHires).where(and(eq(agentHires.workspaceId, a.workspaceId), eq(agentHires.status, "active"), isNotNull(agentHires.agentSlug))).orderBy(asc(agentHires.agentSlug)))
        .map((r) => r.slug!),
    }));
  }
}
