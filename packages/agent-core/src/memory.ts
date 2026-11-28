import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { agentTeamMembers, agentTeams, memoryEntries, projectTeams, projects, withUser, type Database, type Tx } from "@seo-master/db";
import type { CoreMemoryDTO } from "@seo-master/contracts";
import { CoreError } from "./errors";
import type { CoreActor } from "./execute";

type Row = typeof memoryEntries.$inferSelect;
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/**
 * Memória do Agent Core. Escopos e quem os recebe no contexto:
 * - project: tarefas daquele projeto (objetivo, decisões, preferências, restrições);
 * - agent: só o próprio agente (no projeto, se `projectId`; em todos, se global);
 * - team: só membros da equipe, nos projetos em que a equipe atua;
 * - shared: todos os agentes do workspace.
 * O usuário consulta, cria, edita e remove; o RLS isola por workspace.
 */
export class MemoryService {
  constructor(private readonly db: Database, private readonly names: (slug: string) => string = (s) => s) {}

  private tx<T>(actor: CoreActor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.db, actor.userId, fn);
  }

  private visibleTo(r: Row) {
    if (r.scope === "shared") return "Todos os agentes do workspace";
    if (r.scope === "team") return "Membros da equipe";
    if (r.scope === "agent") return `Somente ${this.names(r.agentSlug ?? "")}${r.projectId ? " neste projeto" : " (em todos os projetos)"}`;
    return "Agentes nas tarefas deste projeto";
  }

  async list(actor: CoreActor, f: { scope?: string; agentSlug?: string; projectId?: string; teamId?: string } = {}): Promise<CoreMemoryDTO[]> {
    return this.tx(actor, async (tx) => {
      const conds = [eq(memoryEntries.workspaceId, actor.workspaceId)];
      if (f.scope) conds.push(eq(memoryEntries.scope, f.scope as Row["scope"]));
      if (f.agentSlug) conds.push(eq(memoryEntries.agentSlug, f.agentSlug));
      if (f.projectId) conds.push(eq(memoryEntries.projectId, f.projectId));
      if (f.teamId) conds.push(eq(memoryEntries.teamId, f.teamId));
      const rows = await tx.select({ m: memoryEntries, p: projects.name }).from(memoryEntries).leftJoin(projects, eq(projects.id, memoryEntries.projectId)).where(and(...conds)).orderBy(desc(memoryEntries.createdAt)).limit(500);
      return rows.map(({ m, p }) => ({
        id: m.id,
        scope: m.scope,
        kind: m.kind,
        agentSlug: m.agentSlug,
        agentName: m.agentSlug ? this.names(m.agentSlug) : null,
        projectId: m.projectId,
        projectName: p ?? null,
        teamId: m.teamId,
        content: m.content,
        source: m.source,
        createdAt: iso(m.createdAt)!,
        updatedAt: iso(m.updatedAt),
        visibleTo: this.visibleTo(m),
      }));
    });
  }

  async create(actor: CoreActor, input: { scope: "project" | "agent" | "shared" | "team"; kind: string; content: string; agentSlug: string | null; projectId: string | null; teamId: string | null }, knownAgent: (slug: string) => boolean) {
    if (input.scope === "project" && !input.projectId) throw new CoreError("validation_error", "Memória de projeto precisa de um projeto.");
    if (input.scope === "agent" && (!input.agentSlug || !knownAgent(input.agentSlug))) throw new CoreError("validation_error", "Memória individual precisa de um agente deste workspace.");
    if (input.scope === "team" && !input.teamId) throw new CoreError("validation_error", "Memória de equipe precisa de uma equipe.");
    return this.tx(actor, async (tx) => {
      if (input.projectId) {
        const [p] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, actor.workspaceId)));
        if (!p) throw new CoreError("not_found", "Projeto não encontrado.");
      }
      if (input.teamId) {
        const [t] = await tx.select({ id: agentTeams.id }).from(agentTeams).where(and(eq(agentTeams.id, input.teamId), eq(agentTeams.workspaceId, actor.workspaceId)));
        if (!t) throw new CoreError("not_found", "Equipe não encontrada.");
      }
      const [r] = await tx
        .insert(memoryEntries)
        .values({
          workspaceId: actor.workspaceId,
          scope: input.scope,
          kind: input.kind,
          content: input.content,
          agentSlug: input.scope === "agent" ? input.agentSlug : null,
          projectId: input.scope === "shared" || input.scope === "team" ? null : input.projectId,
          teamId: input.scope === "team" ? input.teamId : null,
          source: "adicionada pelo usuário",
          createdBy: actor.userId,
        })
        .returning();
      return r!.id;
    });
  }

  async update(actor: CoreActor, id: string, content: string) {
    await this.tx(actor, async (tx) => {
      const [r] = await tx.update(memoryEntries).set({ content, updatedAt: new Date() }).where(and(eq(memoryEntries.id, id), eq(memoryEntries.workspaceId, actor.workspaceId))).returning({ id: memoryEntries.id });
      if (!r) throw new CoreError("not_found", "Memória não encontrada.");
    });
  }

  async remove(actor: CoreActor, id: string) {
    await this.tx(actor, async (tx) => {
      const [r] = await tx.delete(memoryEntries).where(and(eq(memoryEntries.id, id), eq(memoryEntries.workspaceId, actor.workspaceId))).returning({ id: memoryEntries.id });
      if (!r) throw new CoreError("not_found", "Memória não encontrada.");
    });
  }

  /**
   * O que um agente pode receber: aplica as regras de visibilidade e as
   * permissões de contexto do próprio agente (escopos habilitados).
   */
  async forAgent(tx: Tx, workspaceId: string, q: { agentSlug: string; projectId: string | null; scopes: { agentMemory: boolean; shared: boolean; project: boolean } }) {
    const teamIds = q.projectId
      ? (
          await tx
            .select({ id: projectTeams.teamId })
            .from(projectTeams)
            .innerJoin(agentTeamMembers, and(eq(agentTeamMembers.teamId, projectTeams.teamId), eq(agentTeamMembers.agentSlug, q.agentSlug)))
            .where(and(eq(projectTeams.projectId, q.projectId), eq(projectTeams.status, "active")))
        ).map((r) => r.id)
      : (await tx.select({ id: agentTeamMembers.teamId }).from(agentTeamMembers).where(and(eq(agentTeamMembers.workspaceId, workspaceId), eq(agentTeamMembers.agentSlug, q.agentSlug)))).map((r) => r.id);
    const rows = await tx
      .select()
      .from(memoryEntries)
      .where(
        and(
          eq(memoryEntries.workspaceId, workspaceId),
          or(
            q.projectId ? and(eq(memoryEntries.scope, "project"), eq(memoryEntries.projectId, q.projectId)) : undefined,
            and(eq(memoryEntries.scope, "agent"), eq(memoryEntries.agentSlug, q.agentSlug), q.projectId ? or(isNull(memoryEntries.projectId), eq(memoryEntries.projectId, q.projectId)) : isNull(memoryEntries.projectId)),
            eq(memoryEntries.scope, "shared"),
            teamIds.length ? and(eq(memoryEntries.scope, "team"), inArray(memoryEntries.teamId, teamIds)) : undefined,
          ),
        ),
      )
      .orderBy(memoryEntries.createdAt);
    return {
      directives: q.scopes.project ? rows.filter((r) => r.scope === "project" && ["objective", "decision", "preference", "constraint", "change"].includes(r.kind)).map((r) => ({ kind: r.kind, content: r.content })) : [],
      agentMemory: q.scopes.agentMemory ? rows.filter((r) => r.scope === "agent").map((r) => r.content) : [],
      shared: q.scopes.shared ? rows.filter((r) => r.scope === "shared").map((r) => r.content) : [],
      team: rows.filter((r) => r.scope === "team").map((r) => r.content),
    };
  }
}
