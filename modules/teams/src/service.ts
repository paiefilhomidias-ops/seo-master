import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  COORDINATION_AUTONOMY,
  TeamSuggestionOutput,
  type AgentInfoDTO,
  type SigmaProjectDetailDTO,
  type TaskDTO,
  type TeamDetailDTO,
  type TeamInput,
  type TeamMemberDTO,
  type TeamSuggestionDTO,
  type TeamSummaryDTO,
  type TeamTaskDTO,
  type UsageSummary,
} from "@seo-master/contracts";
import type { AIProvider } from "@seo-master/ai";
import { AgentCore, CoreError } from "@seo-master/agent-core";
import type { CreditGate } from "@seo-master/billing";
import { agentHires, agentTeamEvents, agentTeamMembers, agentTeams, projectTeams, usageEvents, withUser, type Database, type Tx } from "@seo-master/db";
import { SigmaError, type Actor, type AgentDirectoryPort, type SigmaService } from "@seo-master/module-sigma";
import { agentState, sumUsage, EMPTY_USAGE } from "@seo-master/module-canvas";

export type TeamDeps = { db: Database; ai: AIProvider; credits: CreditGate; sigma: SigmaService; directory: AgentDirectoryPort; agentCore?: AgentCore };

type TeamRow = typeof agentTeams.$inferSelect;
type MemberRow = typeof agentTeamMembers.$inferSelect;
type Hire = { hireId: string; slug: string; status: "active" | "inactive" };

const iso = (d: Date | string) => new Date(d).toISOString();
const UNFINISHED = new Set<TaskDTO["status"]>(["pending", "queued", "awaiting_approval", "running", "reviewing", "needs_user", "failed"]);
const AUTONOMY_RANK = { assisted: 0, semi: 1, autonomous: 2 } as const;
const COORD_LABEL = { automatic: "coordenação automática", approve_plan: "aprovação do plano", approve_each: "aprovação de cada tarefa" } as const;

/**
 * AI Teams: equipes de agentes reutilizáveis ou exclusivas de um projeto.
 * Não executa nada por conta própria — associa a equipe ao projeto (agentes
 * autorizados no Marketplace, seleção manual e autonomia no Sigma) e lê o
 * estado real da execução coordenada pelo Sigma.
 */
export class TeamService {
  private readonly core: AgentCore;
  constructor(private readonly deps: TeamDeps) {
    this.core = deps.agentCore ?? new AgentCore({ db: deps.db, ai: deps.ai, credits: deps.credits });
  }

  private tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.deps.db, actor.userId, fn);
  }

  private async event(tx: Tx, actor: Actor, teamId: string, type: string, summary: string, projectId: string | null = null) {
    await tx.insert(agentTeamEvents).values({ workspaceId: actor.workspaceId, teamId, type, summary, projectId, actorId: actor.userId });
  }

  private async load(tx: Tx, actor: Actor, id: string) {
    const [t] = await tx.select().from(agentTeams).where(and(eq(agentTeams.id, id), eq(agentTeams.workspaceId, actor.workspaceId)));
    if (!t) throw new SigmaError("not_found", "Equipe não encontrada.");
    return t;
  }

  private async membersOf(tx: Tx, teamIds: string[]) {
    if (!teamIds.length) return [] as MemberRow[];
    return tx.select().from(agentTeamMembers).where(inArray(agentTeamMembers.teamId, teamIds)).orderBy(asc(agentTeamMembers.position));
  }

  private async hires(tx: Tx, actor: Actor): Promise<Hire[]> {
    return (await tx.select().from(agentHires).where(eq(agentHires.workspaceId, actor.workspaceId))).map((h) => ({ hireId: h.id, slug: h.agentSlug ?? `custom-${h.customAgentId}`, status: h.status }));
  }

  private async links(tx: Tx, teamIds: string[], onlyActive = true) {
    if (!teamIds.length) return [] as (typeof projectTeams.$inferSelect)[];
    return tx
      .select()
      .from(projectTeams)
      .where(onlyActive ? and(inArray(projectTeams.teamId, teamIds), eq(projectTeams.status, "active")) : inArray(projectTeams.teamId, teamIds));
  }

  /* ---------------- Validação ---------------- */

  /** Membros precisam existir e estar contratados no workspace (Marketplace ou AI Agent Studio). */
  private async validateMembers(actor: Actor, members: { agentSlug: string }[], leaderSlug: string | null) {
    const agents = await this.deps.sigma.agents(actor);
    const hires = await this.tx(actor, (tx) => this.hires(tx, actor));
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const m of members) {
      if (seen.has(m.agentSlug)) problems.push(`Agente repetido: ${m.agentSlug}`);
      seen.add(m.agentSlug);
      const info = agents.find((a) => a.slug === m.agentSlug);
      if (!info) problems.push(`Agente desconhecido: ${m.agentSlug}`);
      else if (!hires.some((h) => h.slug === m.agentSlug)) problems.push(`${info.name} não está contratado. Contrate-o no Marketplace (ou ative-o no AI Agent Studio) antes de adicioná-lo.`);
    }
    if (leaderSlug && !seen.has(leaderSlug)) problems.push("O líder precisa ser membro da equipe.");
    if (problems.length) throw new SigmaError("validation_error", problems.join(" "), problems);
    return { agents, hires };
  }

  /* ---------------- Sincronização com o Sigma ---------------- */

  /**
   * Aplica as equipes associadas ao projeto: autoriza os membros (Marketplace),
   * define a seleção manual com os membros e a autonomia mais restritiva entre
   * as equipes. Sem equipes, volta à seleção automática.
   */
  private async syncProject(actor: Actor, projectId: string) {
    const { teams, members } = await this.tx(actor, async (tx) => {
      const links = await tx.select().from(projectTeams).where(and(eq(projectTeams.projectId, projectId), eq(projectTeams.status, "active")));
      const teams = links.length ? await tx.select().from(agentTeams).where(inArray(agentTeams.id, links.map((l) => l.teamId))) : [];
      const live = teams.filter((t) => t.status !== "archived");
      const members = await this.membersOf(tx, live.map((t) => t.id));
      const usable: string[] = [];
      for (const slug of [...new Set(members.map((m) => m.agentSlug))]) {
        if ((await this.deps.directory.authorize(tx, actor, projectId, slug)) === "authorized") usable.push(slug);
      }
      return { teams: live, members: usable };
    });
    const authorized = new Set((await this.deps.sigma.get(actor, projectId)).authorizedAgents.map((a) => a.slug));
    if (!teams.length) {
      await this.deps.sigma.updateSettings(actor, projectId, { selectionMode: "auto", manualAgents: [] });
      return;
    }
    const autonomy = teams.map((t) => COORDINATION_AUTONOMY[t.coordination]).sort((a, b) => AUTONOMY_RANK[a] - AUTONOMY_RANK[b])[0]!;
    await this.deps.sigma.updateSettings(actor, projectId, { selectionMode: "manual", manualAgents: members.filter((s) => authorized.has(s)), autonomyLevel: autonomy });
  }

  private async assertNoUnfinishedWork(actor: Actor, projectIds: string[], slugs: string[], what: string) {
    for (const pid of projectIds) {
      const d = await this.deps.sigma.get(actor, pid);
      const busy = d.tasks.filter((t) => slugs.includes(t.agentSlug) && UNFINISHED.has(t.status));
      if (busy.length) throw new SigmaError("conflict", `${what}: há tarefas não concluídas no projeto “${d.name}” (${busy.map((t) => t.key).join(", ")}). Substitua o agente para redistribuí-las ou conclua/cancele as tarefas.`);
    }
  }

  /* ---------------- CRUD ---------------- */

  async create(actor: Actor, input: TeamInput) {
    if (input.scope === "exclusive" && !input.projectId) throw new SigmaError("validation_error", "Equipes exclusivas precisam de um projeto.");
    if (input.projectId) await this.deps.sigma.get(actor, input.projectId);
    await this.validateMembers(actor, input.members, input.leaderSlug);
    const team = await this.tx(actor, async (tx) => {
      const [t] = await tx
        .insert(agentTeams)
        .values({
          workspaceId: actor.workspaceId,
          name: input.name,
          description: input.description,
          objective: input.objective,
          norms: input.norms,
          color: input.color,
          icon: input.icon,
          scope: input.scope,
          projectId: input.scope === "exclusive" ? input.projectId : null,
          leaderSlug: input.leaderSlug,
          coordination: input.coordination,
          createdBy: actor.userId,
        })
        .returning();
      const hires = await this.hires(tx, actor);
      for (const [i, m] of input.members.entries()) {
        await tx.insert(agentTeamMembers).values({ workspaceId: actor.workspaceId, teamId: t!.id, agentSlug: m.agentSlug, hireId: hires.find((h) => h.slug === m.agentSlug)?.hireId ?? null, responsibility: m.responsibility, position: i });
      }
      await this.event(tx, actor, t!.id, "created", `Equipe criada com ${input.members.length} agente(s) (${input.scope === "exclusive" ? "exclusiva" : "compartilhada"}).`);
      return t!;
    });
    if (input.projectId) await this.attach(actor, team.id, input.projectId);
    return this.get(actor, team.id);
  }

  async update(actor: Actor, id: string, input: Omit<TeamInput, "members"> & { baseVersion: number }) {
    const before = await this.tx(actor, (tx) => this.load(tx, actor, id));
    if (before.version !== input.baseVersion) throw new SigmaError("conflict", "A equipe foi alterada em outra janela. Recarregue para continuar.");
    if (input.scope === "exclusive" && !input.projectId) throw new SigmaError("validation_error", "Equipes exclusivas precisam de um projeto.");
    if (input.projectId) await this.deps.sigma.get(actor, input.projectId);
    const { links, members } = await this.tx(actor, async (tx) => ({ links: await this.links(tx, [id]), members: await this.membersOf(tx, [id]) }));
    if (input.leaderSlug && !members.some((m) => m.agentSlug === input.leaderSlug)) throw new SigmaError("validation_error", "O líder precisa ser membro da equipe.");
    if (input.scope === "exclusive" && links.some((l) => l.projectId !== input.projectId)) {
      throw new SigmaError("conflict", "A equipe está associada a outros projetos. Desassocie-os antes de torná-la exclusiva.");
    }
    await this.tx(actor, async (tx) => {
      const [up] = await tx
        .update(agentTeams)
        .set({
          name: input.name,
          description: input.description,
          objective: input.objective,
          norms: input.norms,
          color: input.color,
          icon: input.icon,
          scope: input.scope,
          projectId: input.scope === "exclusive" ? input.projectId : null,
          leaderSlug: input.leaderSlug,
          coordination: input.coordination,
          version: before.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(agentTeams.id, id), eq(agentTeams.version, input.baseVersion)))
        .returning();
      if (!up) throw new SigmaError("conflict", "A equipe foi alterada em outra janela. Recarregue para continuar.");
      const changes = [
        before.coordination !== input.coordination && COORD_LABEL[input.coordination],
        before.leaderSlug !== input.leaderSlug && (input.leaderSlug ? `novo líder: ${input.leaderSlug}` : "sem líder"),
        before.scope !== input.scope && (input.scope === "exclusive" ? "exclusiva" : "compartilhada"),
      ].filter(Boolean);
      await this.event(tx, actor, id, "updated", `Configurações atualizadas${changes.length ? `: ${changes.join("; ")}` : ""}.`);
    });
    if (input.scope === "exclusive" && input.projectId && !links.some((l) => l.projectId === input.projectId)) await this.attach(actor, id, input.projectId);
    if (before.coordination !== input.coordination) for (const l of links) await this.syncProject(actor, l.projectId);
    return this.get(actor, id);
  }

  /**
   * Define os membros. Agentes que saem com tarefas não concluídas exigem um
   * substituto (as tarefas são redistribuídas pelo Sigma).
   */
  async setMembers(actor: Actor, id: string, input: { members: { agentSlug: string; responsibility: string }[]; replacements: Record<string, string>; baseVersion: number }) {
    const team = await this.tx(actor, (tx) => this.load(tx, actor, id));
    if (team.version !== input.baseVersion) throw new SigmaError("conflict", "A equipe foi alterada em outra janela. Recarregue para continuar.");
    if (team.status === "archived") throw new SigmaError("conflict", "Reative a equipe antes de alterá-la.");
    const current = await this.tx(actor, (tx) => this.membersOf(tx, [id]));
    const next = new Set(input.members.map((m) => m.agentSlug));
    const removed = current.filter((m) => !next.has(m.agentSlug)).map((m) => m.agentSlug);
    const added = input.members.filter((m) => !current.some((c) => c.agentSlug === m.agentSlug)).map((m) => m.agentSlug);
    for (const [from, to] of Object.entries(input.replacements)) {
      if (!removed.includes(from)) throw new SigmaError("validation_error", `${from} não está saindo da equipe.`);
      if (!next.has(to)) throw new SigmaError("validation_error", `O substituto ${to} precisa estar entre os membros.`);
    }
    const leader = team.leaderSlug && removed.includes(team.leaderSlug) ? (input.replacements[team.leaderSlug] ?? null) : team.leaderSlug;
    await this.validateMembers(actor, input.members, leader);
    const links = await this.tx(actor, (tx) => this.links(tx, [id]));
    const unreplaced = removed.filter((s) => !input.replacements[s]);
    if (unreplaced.length) await this.assertNoUnfinishedWork(actor, links.map((l) => l.projectId), unreplaced, "Não é possível remover o agente");

    await this.tx(actor, async (tx) => {
      const hires = await this.hires(tx, actor);
      if (removed.length) await tx.delete(agentTeamMembers).where(and(eq(agentTeamMembers.teamId, id), inArray(agentTeamMembers.agentSlug, removed)));
      for (const [i, m] of input.members.entries()) {
        const existing = current.find((c) => c.agentSlug === m.agentSlug);
        if (existing) await tx.update(agentTeamMembers).set({ responsibility: m.responsibility, position: i }).where(eq(agentTeamMembers.id, existing.id));
        else await tx.insert(agentTeamMembers).values({ workspaceId: actor.workspaceId, teamId: id, agentSlug: m.agentSlug, hireId: hires.find((h) => h.slug === m.agentSlug)?.hireId ?? null, responsibility: m.responsibility, position: i });
      }
      await tx.update(agentTeams).set({ leaderSlug: leader, version: team.version + 1, updatedAt: new Date() }).where(eq(agentTeams.id, id));
      const parts = [
        added.length && `entraram: ${added.join(", ")}`,
        removed.length && `saíram: ${removed.map((s) => (input.replacements[s] ? `${s} (substituído por ${input.replacements[s]})` : s)).join(", ")}`,
      ].filter(Boolean);
      await this.event(tx, actor, id, "members_changed", parts.length ? `Membros alterados — ${parts.join("; ")}.` : "Responsabilidades e ordem dos membros atualizadas.");
    });

    // Propaga para os projetos: autoriza novos membros, atualiza a equipe do Sigma e redistribui tarefas.
    for (const l of links) {
      await this.syncProject(actor, l.projectId);
      for (const [from, to] of Object.entries(input.replacements)) {
        await this.deps.sigma.reassignAgent(actor, l.projectId, from, to);
        await this.tx(actor, (tx) => this.event(tx, actor, id, "tasks_reassigned", `Tarefas de ${from} redistribuídas para ${to}.`, l.projectId));
      }
    }
    return this.get(actor, id);
  }

  /* ---------------- Associação a projetos ---------------- */

  async attach(actor: Actor, id: string, projectId: string) {
    const project = await this.deps.sigma.get(actor, projectId);
    await this.tx(actor, async (tx) => {
      const team = await this.load(tx, actor, id);
      if (team.status !== "active") throw new SigmaError("conflict", team.status === "paused" ? "A equipe está pausada. Reative-a para associar a projetos." : "A equipe está arquivada.");
      if (team.scope === "exclusive" && team.projectId && team.projectId !== projectId) throw new SigmaError("conflict", "Esta equipe é exclusiva de outro projeto.");
      const [link] = await tx.select().from(projectTeams).where(and(eq(projectTeams.projectId, projectId), eq(projectTeams.teamId, id)));
      if (link?.status === "active") throw new SigmaError("conflict", "A equipe já está associada a este projeto.");
      if (link) await tx.update(projectTeams).set({ status: "active", removedAt: null, pausedByTeam: false }).where(eq(projectTeams.id, link.id));
      else await tx.insert(projectTeams).values({ workspaceId: actor.workspaceId, projectId, teamId: id, addedBy: actor.userId });
      await this.event(tx, actor, id, "attached", `Associada ao projeto “${project.name}”.`, projectId);
    });
    const team = await this.tx(actor, (tx) => this.load(tx, actor, id));
    await this.syncProject(actor, projectId);
    await this.deps.sigma.note(actor, projectId, {
      type: "team_attached",
      summary: `Equipe “${team.name}” associada ao projeto (${COORD_LABEL[team.coordination]}).`,
      memory: `A equipe “${team.name}” trabalha neste projeto${team.objective ? ` com o objetivo: ${team.objective}` : ""}.`,
    });
    return this.get(actor, id);
  }

  async detach(actor: Actor, id: string, projectId: string) {
    const project = await this.deps.sigma.get(actor, projectId);
    const team = await this.tx(actor, async (tx) => {
      const team = await this.load(tx, actor, id);
      const [link] = await tx.select().from(projectTeams).where(and(eq(projectTeams.projectId, projectId), eq(projectTeams.teamId, id), eq(projectTeams.status, "active")));
      if (!link) throw new SigmaError("not_found", "A equipe não está associada a este projeto.");
      if (project.status === "running") throw new SigmaError("conflict", "Pause a execução do projeto antes de desassociar a equipe.");
      await tx.update(projectTeams).set({ status: "removed", removedAt: new Date(), pausedByTeam: false }).where(eq(projectTeams.id, link.id));
      await this.event(tx, actor, id, "detached", `Desassociada do projeto “${project.name}”.`, projectId);
      return team;
    });
    await this.syncProject(actor, projectId);
    await this.deps.sigma.note(actor, projectId, { type: "team_detached", summary: `Equipe “${team.name}” desassociada do projeto. Os agentes continuam autorizados e o histórico é preservado.` });
    return this.get(actor, id);
  }

  /* ---------------- Estado da equipe ---------------- */

  /** Pausa a equipe e, com segurança, a execução dos projetos em andamento (tarefas em curso terminam). */
  async pause(actor: Actor, id: string) {
    const links = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (t.status !== "active") throw new SigmaError("conflict", "Só equipes ativas podem ser pausadas.");
      await tx.update(agentTeams).set({ status: "paused", version: t.version + 1, updatedAt: new Date() }).where(eq(agentTeams.id, id));
      return this.links(tx, [id]);
    });
    const paused: string[] = [];
    for (const l of links) {
      const d = await this.deps.sigma.get(actor, l.projectId);
      if (d.status !== "running") continue;
      await this.deps.sigma.pause(actor, l.projectId);
      paused.push(d.name);
      await this.tx(actor, (tx) => tx.update(projectTeams).set({ pausedByTeam: true }).where(eq(projectTeams.id, l.id)));
    }
    await this.tx(actor, (tx) => this.event(tx, actor, id, "paused", `Equipe pausada${paused.length ? `; execução pausada em: ${paused.join(", ")}` : ""}.`));
    return this.get(actor, id);
  }

  /** Reativa a equipe e retoma os projetos que a própria pausa interrompeu. */
  async activate(actor: Actor, id: string) {
    const { links, wasArchived } = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (t.status === "active") throw new SigmaError("conflict", "A equipe já está ativa.");
      await tx.update(agentTeams).set({ status: "active", version: t.version + 1, updatedAt: new Date() }).where(eq(agentTeams.id, id));
      await this.event(tx, actor, id, "activated", t.status === "archived" ? "Equipe restaurada do arquivo." : "Equipe reativada.");
      return { links: await this.links(tx, [id]), wasArchived: t.status === "archived" };
    });
    if (wasArchived) return this.get(actor, id);
    for (const l of links.filter((x) => x.pausedByTeam)) {
      await this.tx(actor, (tx) => tx.update(projectTeams).set({ pausedByTeam: false }).where(eq(projectTeams.id, l.id)));
      const d = await this.deps.sigma.get(actor, l.projectId);
      if (d.status === "paused") {
        try {
          await this.deps.sigma.resume(actor, l.projectId);
          await this.tx(actor, (tx) => this.event(tx, actor, id, "project_resumed", `Execução retomada em “${d.name}”.`, l.projectId));
        } catch (e) {
          await this.tx(actor, (tx) => this.event(tx, actor, id, "project_resume_failed", `Não foi possível retomar “${d.name}”: ${(e as Error).message}`, l.projectId));
        }
      }
    }
    return this.get(actor, id);
  }

  /** Arquiva: desassocia dos projetos (histórico preservado). Exige que nenhum esteja em execução. */
  async archive(actor: Actor, id: string) {
    const links = await this.tx(actor, (tx) => this.links(tx, [id]));
    for (const l of links) {
      const d = await this.deps.sigma.get(actor, l.projectId);
      if (d.status === "running") throw new SigmaError("conflict", `O projeto “${d.name}” está em execução. Pause a equipe ou o projeto antes de arquivar.`);
    }
    await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (t.status === "archived") throw new SigmaError("conflict", "A equipe já está arquivada.");
      await tx.update(agentTeams).set({ status: "archived", version: t.version + 1, updatedAt: new Date() }).where(eq(agentTeams.id, id));
      for (const l of links) await tx.update(projectTeams).set({ status: "removed", removedAt: new Date(), pausedByTeam: false }).where(eq(projectTeams.id, l.id));
      await this.event(tx, actor, id, "archived", `Equipe arquivada${links.length ? ` e desassociada de ${links.length} projeto(s)` : ""}.`);
    });
    for (const l of links) await this.syncProject(actor, l.projectId);
    return this.get(actor, id);
  }

  /** Duplica como equipe compartilhada (reutilizável), sem associações. */
  async duplicate(actor: Actor, id: string) {
    const copyId = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      const members = await this.membersOf(tx, [id]);
      const [c] = await tx
        .insert(agentTeams)
        .values({ workspaceId: actor.workspaceId, name: `${t.name} (cópia)`.slice(0, 80), description: t.description, objective: t.objective, norms: t.norms, color: t.color, icon: t.icon, scope: "shared", leaderSlug: t.leaderSlug, coordination: t.coordination, createdBy: actor.userId })
        .returning();
      for (const m of members) await tx.insert(agentTeamMembers).values({ workspaceId: actor.workspaceId, teamId: c!.id, agentSlug: m.agentSlug, hireId: m.hireId, responsibility: m.responsibility, position: m.position });
      await this.event(tx, actor, c!.id, "created", `Duplicada de “${t.name}”.`);
      await this.event(tx, actor, id, "duplicated", `Duplicada como “${c!.name}”.`);
      return c!.id;
    });
    return this.get(actor, copyId);
  }

  /* ---------------- Sigma: montagem da equipe ---------------- */

  /** O Sigma analisa o objetivo e propõe membros, responsabilidades e líder (só agentes reais). */
  async suggest(actor: Actor, input: { objective: string; name?: string }): Promise<TeamSuggestionDTO> {
    if (!this.deps.ai.available) throw new SigmaError("ai_unavailable", "A IA ainda não está configurada neste ambiente (chave da API ausente).");
    const agents = await this.deps.sigma.agents(actor);
    const hires = await this.tx(actor, (tx) => this.hires(tx, actor));
    const hired = agents.filter((a) => hires.some((h) => h.slug === a.slug && h.status === "active") && a.available);
    const notHired = agents.filter((a) => a.origin === "marketplace" && !hires.some((h) => h.slug === a.slug));
    const line = (a: AgentInfoDTO) => `- ${a.slug}: ${a.name} — ${a.role}. Capacidades: ${a.capabilities.join(", ")}`;
    // O Sigma (agente de sistema) monta a equipe pelo Agent Core.
    const res = await this.core
      .execute(actor, {
        agent: { kind: "system", slug: "sigma" },
        module: "teams",
        purpose: "teams.suggest",
        system:
          "Você é o Sigma Agent, coordenador do SEO Master. Monte a menor equipe de agentes capaz de cumprir o objetivo. Use SOMENTE agentes da lista de contratados em members. Defina uma responsabilidade clara e sem sobreposição para cada um. Escolha um líder entre os membros apenas se houver integração a fazer. Agentes não contratados só podem aparecer em recommendedHires.",
        messages: [{ role: "user", content: `<objetivo>${input.objective}</objetivo>${input.name ? `\n<nome_da_equipe>${input.name}</nome_da_equipe>` : ""}\n\n<agentes_contratados>\n${hired.map(line).join("\n") || "(nenhum)"}\n</agentes_contratados>\n\n<catalogo_nao_contratado>\n${notHired.map(line).join("\n") || "(nenhum)"}\n</catalogo_nao_contratado>` }],
        schema: TeamSuggestionOutput,
        effort: "low",
        maxTokens: 3_000,
      })
      .catch((e) => {
        if (!(e instanceof CoreError)) throw e;
        throw new SigmaError(e.code === "insufficient_credits" ? "insufficient_credits" : e.code === "ai_refused" ? "ai_refused" : "ai_unavailable", e.message);
      });
    // O código garante: só agentes contratados como membros; recomendações só do catálogo real.
    const members = res.data.members.filter((m, i, arr) => hired.some((a) => a.slug === m.agentSlug) && arr.findIndex((x) => x.agentSlug === m.agentSlug) === i);
    const name = (s: string) => agents.find((a) => a.slug === s)?.name ?? s;
    return {
      members: members.map((m) => ({ agentSlug: m.agentSlug, name: name(m.agentSlug), responsibility: m.responsibility })),
      leaderSlug: res.data.leaderSlug && members.some((m) => m.agentSlug === res.data.leaderSlug) ? res.data.leaderSlug : null,
      recommendedHires: res.data.recommendedHires.filter((r) => notHired.some((a) => a.slug === r.agentSlug)).map((r) => ({ ...r, name: name(r.agentSlug) })),
      rationale: res.data.rationale,
    };
  }

  /* ---------------- Leitura ---------------- */

  private async usageByAgent(tx: Tx, projectIds: string[]) {
    if (!projectIds.length) return [];
    return tx
      .select({ agentSlug: usageEvents.agentSlug, taskKey: usageEvents.taskKey, credits: usageEvents.credits, inputTokens: usageEvents.inputTokens, outputTokens: usageEvents.outputTokens })
      .from(usageEvents)
      .where(and(eq(usageEvents.refType, "project"), inArray(usageEvents.refId, projectIds)));
  }

  async list(actor: Actor): Promise<TeamSummaryDTO[]> {
    const agents = await this.deps.sigma.agents(actor);
    const projects = await this.deps.sigma.list(actor);
    const { teams, members, links } = await this.tx(actor, async (tx) => {
      const teams = await tx.select().from(agentTeams).where(eq(agentTeams.workspaceId, actor.workspaceId)).orderBy(desc(agentTeams.updatedAt));
      return { teams, members: await this.membersOf(tx, teams.map((t) => t.id)), links: await this.links(tx, teams.map((t) => t.id)) };
    });
    // Estado real dos projetos associados (uma leitura por projeto).
    const details = new Map<string, SigmaProjectDetailDTO>();
    for (const pid of new Set(links.map((l) => l.projectId))) details.set(pid, await this.deps.sigma.get(actor, pid));
    return teams.map((t) => {
      const ms = members.filter((m) => m.teamId === t.id);
      const slugs = new Set(ms.map((m) => m.agentSlug));
      const tasks = links.filter((l) => l.teamId === t.id).flatMap((l) => details.get(l.projectId)?.tasks.filter((x) => slugs.has(x.agentSlug)) ?? []);
      return {
        ...this.summaryBase(t, projects.find((p) => p.id === t.projectId)?.name ?? null),
        members: ms.map((m) => ({ agentSlug: m.agentSlug, name: agents.find((a) => a.slug === m.agentSlug)?.name ?? m.agentSlug, icon: agents.find((a) => a.slug === m.agentSlug)?.icon ?? "Bot" })),
        projects: links.filter((l) => l.teamId === t.id).length,
        progress: { done: tasks.filter((x) => x.status === "done").length, total: tasks.filter((x) => x.status !== "cancelled" && x.status !== "skipped").length },
        attention: tasks.filter((x) => ["failed", "needs_user", "blocked", "awaiting_approval"].includes(x.status)).length,
      };
    });
  }

  private summaryBase(t: TeamRow, projectName: string | null) {
    return {
      id: t.id,
      name: t.name,
      description: t.description,
      objective: t.objective,
      color: t.color as TeamSummaryDTO["color"],
      icon: t.icon as TeamSummaryDTO["icon"],
      scope: t.scope,
      projectId: t.projectId,
      projectName,
      status: t.status,
      coordination: t.coordination,
      leaderSlug: t.leaderSlug,
      updatedAt: iso(t.updatedAt),
    };
  }

  async get(actor: Actor, id: string): Promise<TeamDetailDTO> {
    const agents = await this.deps.sigma.agents(actor);
    const { team, members, links, allLinks, events, hires } = await this.tx(actor, async (tx) => {
      const team = await this.load(tx, actor, id);
      return {
        team,
        members: await this.membersOf(tx, [id]),
        links: await this.links(tx, [id]),
        allLinks: await this.links(tx, [id], false),
        events: await tx.select().from(agentTeamEvents).where(eq(agentTeamEvents.teamId, id)).orderBy(desc(agentTeamEvents.seq)).limit(100),
        hires: await this.hires(tx, actor),
      };
    });
    const details = new Map<string, SigmaProjectDetailDTO>();
    for (const l of allLinks) details.set(l.projectId, await this.deps.sigma.get(actor, l.projectId));
    const usage = await this.tx(actor, (tx) => this.usageByAgent(tx, allLinks.map((l) => l.projectId)));
    const slugs = new Set(members.map((m) => m.agentSlug));
    const info = new Map(agents.map((a) => [a.slug, a]));
    const name = (s: string) => info.get(s)?.name ?? s;
    const active = links.map((l) => details.get(l.projectId)!).filter(Boolean);

    const memberDTOs: TeamMemberDTO[] = members.map((m) => {
      const a = info.get(m.agentSlug);
      const hire = hires.find((h) => h.slug === m.agentSlug);
      const mine = active.flatMap((d) => d.tasks.filter((t) => t.agentSlug === m.agentSlug));
      const projectStatus = active.some((d) => d.status === "running") ? "running" : (active[0]?.status ?? "draft");
      const st = agentState(mine, projectStatus);
      return {
        agentSlug: m.agentSlug,
        name: a?.name ?? m.agentSlug,
        role: a?.role ?? "",
        specialty: a?.specialty ?? "",
        icon: a?.icon ?? "Bot",
        origin: a?.origin ?? (m.agentSlug.startsWith("custom-") ? "custom" : "marketplace"),
        responsibility: m.responsibility,
        isLeader: team.leaderSlug === m.agentSlug,
        hireId: hire?.hireId ?? null,
        availability: !a ? "unknown" : !hire ? "not_hired" : hire.status !== "active" ? "inactive" : !a.available ? "unavailable" : "ready",
        state: team.status === "paused" && st.state !== "done" && st.state !== "error" ? "paused" : st.state,
        stateDetail: team.status === "paused" ? `Equipe pausada · ${st.detail}` : st.detail,
        progress: { done: mine.filter((t) => t.status === "done").length, total: mine.filter((t) => t.status !== "cancelled" && t.status !== "skipped").length },
        usage: sumUsage(usage.filter((u) => u.agentSlug === m.agentSlug)),
      };
    });

    const tasks: TeamTaskDTO[] = active.flatMap((d) => {
      const byKey = new Map(d.tasks.map((t) => [t.key, t]));
      return d.tasks
        .filter((t) => slugs.has(t.agentSlug) && t.status !== "cancelled")
        .map((t) => ({
          projectId: d.id,
          projectName: d.name,
          key: t.key,
          title: t.title,
          agentSlug: t.agentSlug,
          agentName: name(t.agentSlug),
          status: t.status,
          dependsOn: t.dependsOn.map((k) => ({ key: k, title: byKey.get(k)?.title ?? k, status: byKey.get(k)?.status ?? "pending" })),
          issue: ["failed", "needs_user", "blocked"].includes(t.status) ? t.lastError : null,
          startedAt: t.startedAt,
          finishedAt: t.finishedAt,
        }));
    });

    const attentionItems: TeamDetailDTO["attentionItems"] = [];
    for (const m of memberDTOs) {
      if (m.availability === "not_hired") attentionItems.push({ label: `${m.name} não está contratado: contrate-o no Marketplace.`, projectId: null, taskKey: null });
      if (m.availability === "inactive") attentionItems.push({ label: `${m.name} está desativado em Meus Agentes.`, projectId: null, taskKey: null });
      if (m.availability === "unavailable") attentionItems.push({ label: `${m.name} está indisponível (modelo não configurado).`, projectId: null, taskKey: null });
      if (m.availability === "unknown") attentionItems.push({ label: `O agente ${m.agentSlug} não existe mais: substitua-o.`, projectId: null, taskKey: null });
    }
    for (const d of active) {
      for (const p of d.pending) {
        const t = p.taskKey ? d.tasks.find((x) => x.key === p.taskKey) : null;
        if (p.type === "plan" || p.type === "delivery" || (t && slugs.has(t.agentSlug))) attentionItems.push({ label: `${d.name}: ${p.label}`, projectId: d.id, taskKey: p.taskKey });
      }
    }
    if (team.scope === "exclusive" && !team.projectId) attentionItems.push({ label: "O projeto desta equipe exclusiva foi excluído: escolha outro ou torne-a compartilhada.", projectId: null, taskKey: null });

    const contributions: TeamDetailDTO["contributions"] = [...details.values()]
      .flatMap((d) =>
        d.tasks.flatMap((t) => {
          if (!slugs.has(t.agentSlug)) return [];
          const r = [...t.results].reverse().find((x) => x.status === "accepted" || x.status === "accepted_by_user");
          return r ? [{ agentSlug: r.agentSlug, agentName: name(r.agentSlug), projectId: d.id, projectName: d.name, taskKey: t.key, title: t.title, summary: r.output.summary, acceptedAt: t.finishedAt ?? r.createdAt }] : [];
        }),
      )
      .sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt));

    const memberUsage = usage.filter((u) => u.agentSlug && slugs.has(u.agentSlug));
    return {
      ...this.summaryBase(team, team.projectId ? (details.get(team.projectId)?.name ?? (await this.projectName(actor, team.projectId))) : null),
      norms: team.norms,
      version: team.version,
      createdAt: iso(team.createdAt),
      members: memberDTOs,
      projects: links.length,
      progress: { done: tasks.filter((t) => t.status === "done").length, total: tasks.filter((t) => t.status !== "skipped").length },
      attention: attentionItems.length,
      linkedProjects: links.map((l) => {
        const d = details.get(l.projectId)!;
        return { projectId: d.id, name: d.name, status: d.status, progress: d.progress, attachedAt: iso(l.createdAt), pausedByTeam: l.pausedByTeam };
      }),
      tasks,
      attentionItems,
      contributions,
      events: events.map((e) => ({ id: e.id, type: e.type, summary: e.summary, projectId: e.projectId, createdAt: iso(e.createdAt) })),
      usage: memberUsage.length ? sumUsage(memberUsage) : ({ ...EMPTY_USAGE } satisfies UsageSummary),
    };
  }

  private async projectName(actor: Actor, projectId: string) {
    try {
      return (await this.deps.sigma.get(actor, projectId)).name;
    } catch {
      return null;
    }
  }
}
