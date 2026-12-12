import type { Readable } from "node:stream";
import { and, eq } from "drizzle-orm";
import type { AgentCoreService } from "@seo-master/agent-core";
import type { AgentDirectory, MarketplaceService } from "@seo-master/module-agents";
import type { SigmaService } from "@seo-master/module-sigma";
import type { TeamService } from "@seo-master/module-teams";
import type { FileCore } from "@seo-master/files";
import { projectActivity, projects, withUser, type Database, type Tx } from "@seo-master/db";
import { WorkspaceError } from "./errors";

export type Actor = { userId: string; workspaceId: string };

/** Armazenamento de arquivos (local em desenvolvimento; nuvem em produção, mesma interface). */
export interface WorkspaceStorage {
  read(key: string): Promise<Buffer>;
  writeStream(key: string, stream: Readable): Promise<void>;
  localPath(key: string): string;
}

export type WorkspaceDeps = {
  db: Database;
  core: AgentCoreService;
  sigma: SigmaService;
  marketplace: MarketplaceService;
  teams: TeamService;
  directory: AgentDirectory;
  storage: WorkspaceStorage;
  /** Núcleo de arquivos (validação de tipo real, segurança, cota, versões). */
  fileCore: FileCore;
  log?: { error: (obj: unknown, msg?: string) => void };
};

export type ProjectRow = typeof projects.$inferSelect;

export const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
export const today = () => new Date().toISOString().slice(0, 10);

/** Base comum: transações com RLS do usuário, carga de projeto e registro de atividade. */
export class WorkspaceBase {
  constructor(protected readonly d: WorkspaceDeps) {}

  protected tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, actor.userId, fn);
  }

  protected async loadProject(tx: Tx, actor: Actor, projectId: string, opts: { writable?: boolean } = {}): Promise<ProjectRow> {
    const [p] = await tx.select().from(projects).where(and(eq(projects.id, projectId), eq(projects.workspaceId, actor.workspaceId)));
    if (!p) throw new WorkspaceError("not_found", "Projeto não encontrado.");
    if (opts.writable && p.archivedAt) throw new WorkspaceError("conflict", "O projeto está arquivado. Restaure-o para fazer alterações.");
    return p;
  }

  protected async record(tx: Tx, actor: Actor, projectId: string, type: string, summary: string, data: Record<string, unknown> = {}) {
    await tx.insert(projectActivity).values({ projectId, workspaceId: actor.workspaceId, type, actor: "user", summary, data: { ...data, userId: actor.userId } });
    await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, projectId));
  }
}
