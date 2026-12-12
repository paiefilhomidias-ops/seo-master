import type { Readable } from "node:stream";
import { and, desc, eq, ilike, inArray, isNull, ne, or } from "drizzle-orm";
import { categoryOfMime, type FileVersionDTO, type ProjectFileDTO } from "@seo-master/contracts";
import { agentConversations, files, projectFiles, users, workTasks, type Tx } from "@seo-master/db";
import { WorkspaceBase, iso, type Actor, type WorkspaceDeps } from "./deps";
import { WorkspaceError } from "./errors";
import { IntakeError } from "@seo-master/files";

export const TEXT_TYPES = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);
export const MAX_PROJECT_FILE_MB = 500;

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

  /** Todo envio passa pelo núcleo de arquivos: tipo real, segurança, cota e deduplicação. */
  private async store(actor: Actor, up: Upload, opts: { origin?: string; replace?: typeof files.$inferSelect } = {}) {
    try {
      if (opts.replace) {
        const path = await this.d.fileCore.receive(actor, up);
        return await this.d.fileCore.ingestPath(actor, path, up.name, { replace: opts.replace });
      }
      return await this.d.fileCore.ingest(actor, up, { origin: opts.origin ?? "upload" });
    } catch (e) {
      if (e instanceof IntakeError) throw new WorkspaceError("validation_error", e.message);
      throw e;
    }
  }

  /** Arquivo do workspace sem projeto (ex.: recebido pelo Telegram), com as mesmas validações de tipo, conteúdo, segurança e cota. */
  async storeLoose(actor: Actor, up: Upload, origin = "telegram") {
    const f = await this.store(actor, up, { origin });
    return { id: f.id, name: f.name, mimeType: f.mimeType, size: f.size };
  }

  async upload(actor: Actor, projectId: string, up: Upload, opts: { category?: string; shared?: boolean } = {}) {
    await this.tx(actor, (tx) => this.loadProject(tx, actor, projectId, { writable: true }));
    const f = await this.store(actor, up);
    const linkId = await this.tx(actor, async (tx) => {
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
    // O núcleo cria a nova versão, preserva o histórico e move os vínculos (projetos, tarefas, links).
    const f = await this.store(actor, up, { replace: cur.file });
    await this.tx(actor, (tx) => this.record(tx, actor, projectId, "file_version", `Nova versão (v${f.version}) de ${cur.file.name}.`, { fileId: f.id }));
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

  /** Remove do projeto (o vínculo). O arquivo continua em Arquivos; a exclusão é feita lá (lixeira e exclusão definitiva). */
  async remove(actor: Actor, projectId: string, linkId: string) {
    await this.tx(actor, async (tx) => {
      await this.loadProject(tx, actor, projectId, { writable: true });
      const { file } = await this.loadLink(tx, actor, projectId, linkId);
      await tx.delete(projectFiles).where(eq(projectFiles.id, linkId));
      // Tarefas do projeto deixam de referenciar o arquivo removido.
      const tasks = await tx.select({ id: workTasks.id, fileIds: workTasks.fileIds }).from(workTasks).where(eq(workTasks.projectId, projectId));
      for (const t of tasks) if (t.fileIds.includes(file.id)) await tx.update(workTasks).set({ fileIds: t.fileIds.filter((x) => x !== file.id) }).where(eq(workTasks.id, t.id));
      await this.record(tx, actor, projectId, "file_removed", `Arquivo removido do projeto: ${file.name} (continua em Arquivos).`, { fileId: file.id });
    });
  }

  /** Arquivo para visualização/baixa (RLS: só do workspace do usuário). */
  async content(actor: Actor, fileId: string) {
    const f = await this.tx(actor, async (tx) => {
      const [r] = await tx.select().from(files).where(and(eq(files.id, fileId), eq(files.workspaceId, actor.workspaceId)));
      return r;
    });
    if (!f || f.deletedAt || f.purgedAt) throw new WorkspaceError("not_found", "Arquivo não encontrado.");
    if ((f.scan as { verdict?: string }).verdict === "blocked" || f.status === "blocked") throw new WorkspaceError("forbidden", "Arquivo bloqueado pela verificação de segurança.");
    return { name: f.name, mimeType: f.mimeType, size: f.size, path: this.d.storage.localPath(f.storageKey), preview: previewOf(f.mimeType) };
  }
}
