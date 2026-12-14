import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import {
  ProjectPreferences,
  SigmaProjectAnalysisOutput,
  type ChannelDTO,
  type ProjectDetailDTO,
  type ProjectInput,
  type ProjectSummaryDTO,
  type SigmaProjectAnalysisDTO,
  type UpdateProjectInput,
  type WorkspaceActivityDTO,
} from "@seo-master/contracts";
import {
  agentConversations,
  agentHires,
  agentTeamMembers,
  agentTeams,
  channels,
  files,
  projectActivity,
  projectAgents,
  projectFiles,
  projectTeams,
  projects,
  users,
  workTasks,
  workspaceMembers,
  type Tx,
} from "@seo-master/db";
import { WorkspaceBase, iso, type Actor, type ProjectRow, type WorkspaceDeps } from "./deps";
import { WorkspaceError, toWorkspaceError } from "./errors";

/** Projeto com o Sigma em execução não pode ser excluído nem arquivado (pause antes). */
const BUSY = ["planning", "running", "consolidating"];
const CHANGE_LABEL: Record<string, string> = { name: "nome", description: "descrição", objectives: "objetivos", category: "categoria", tags: "etiquetas", channelId: "canal", dueDate: "prazo", preferences: "configurações" };

export class ProjectService extends WorkspaceBase {
  constructor(d: WorkspaceDeps) {
    super(d);
  }

  /* ---------------- Leitura ---------------- */

  private async summaries(tx: Tx, rows: ProjectRow[]): Promise<ProjectSummaryDTO[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const count = async (table: typeof agentConversations | typeof projectFiles | typeof workTasks | typeof projectAgents | typeof projectTeams, extra?: ReturnType<typeof eq>) => {
      const col = (table as typeof projectFiles).projectId;
      const res = await tx
        .select({ id: col, n: sql<number>`count(*)::int` })
        .from(table as typeof projectFiles)
        .where(and(inArray(col, ids), extra))
        .groupBy(col);
      return new Map(res.map((r) => [r.id as string, r.n]));
    };
    const convs = await count(agentConversations, isNull(agentConversations.archivedAt) as ReturnType<typeof eq>);
    const fls = await count(projectFiles);
    const tasks = await count(workTasks, notInArray(workTasks.status, ["done", "cancelled"]) as ReturnType<typeof eq>);
    const agents = await count(projectAgents, eq(projectAgents.status, "active"));
    const teams = await count(projectTeams, eq(projectTeams.status, "active"));
    const chIds = [...new Set(rows.map((r) => r.channelId).filter((x): x is string => Boolean(x)))];
    const chs = chIds.length ? await tx.select({ id: channels.id, name: channels.name }).from(channels).where(inArray(channels.id, chIds)) : [];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      category: r.category,
      tags: r.tags,
      channel: chs.find((c) => c.id === r.channelId) ?? null,
      sigmaStatus: r.status,
      archived: Boolean(r.archivedAt),
      dueDate: r.dueDate,
      counts: { conversations: convs.get(r.id) ?? 0, files: fls.get(r.id) ?? 0, openTasks: tasks.get(r.id) ?? 0, agents: agents.get(r.id) ?? 0, teams: teams.get(r.id) ?? 0 },
      updatedAt: iso(r.updatedAt)!,
      lastOpenedAt: iso(r.lastOpenedAt),
    }));
  }

  /** Quantidade de projetos ativos (sem carregar a lista com contagens). */
  async count(actor: Actor) {
    return this.tx(actor, async (tx) => Number((await tx.select({ n: sql<number>`count(*)::int` }).from(projects).where(and(eq(projects.workspaceId, actor.workspaceId), isNull(projects.archivedAt))))[0]?.n ?? 0));
  }

  async list(actor: Actor, f: { q?: string; channelId?: string; category?: string; tag?: string; agentSlug?: string; archived?: "only" | "include" | "exclude"; sort?: "updated" | "recent" | "name" | "due"; limit?: number } = {}) {
    return this.tx(actor, async (tx) => {
      const conds = [eq(projects.workspaceId, actor.workspaceId)];
      const arch = f.archived ?? "exclude";
      if (arch === "exclude") conds.push(isNull(projects.archivedAt));
      if (arch === "only") conds.push(isNotNull(projects.archivedAt));
      if (f.channelId) conds.push(eq(projects.channelId, f.channelId));
      if (f.category) conds.push(eq(projects.category, f.category));
      if (f.tag) conds.push(sql`${f.tag} = any(${projects.tags})`);
      if (f.q) {
        const like = `%${f.q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
        conds.push(or(ilike(projects.name, like), ilike(projects.description, like), sql`array_to_string(${projects.tags}, ' ') ilike ${like}`)!);
      }
      if (f.agentSlug) {
        const hires = await tx.select({ id: agentHires.id, slug: agentHires.agentSlug, custom: agentHires.customAgentId }).from(agentHires).where(eq(agentHires.workspaceId, actor.workspaceId));
        const h = hires.find((x) => x.slug === f.agentSlug || `custom-${x.custom}` === f.agentSlug);
        if (!h) return [];
        conds.push(sql`exists (select 1 from ${projectAgents} pa where pa.project_id = ${projects.id} and pa.hire_id = ${h.id} and pa.status = 'active')`);
      }
      const order =
        f.sort === "name" ? [asc(projects.name)] : f.sort === "recent" ? [sql`${projects.lastOpenedAt} desc nulls last`, desc(projects.updatedAt)] : f.sort === "due" ? [sql`${projects.dueDate} asc nulls last`] : [desc(projects.updatedAt)];
      const rows = await tx.select().from(projects).where(and(...conds)).orderBy(...order).limit(Math.min(f.limit ?? 200, 500));
      return this.summaries(tx, rows);
    });
  }

  async get(actor: Actor, id: string, opts: { open?: boolean } = {}): Promise<ProjectDetailDTO> {
    await this.d.core.warm(actor);
    return this.tx(actor, async (tx) => {
      let p = await this.loadProject(tx, actor, id);
      if (opts.open) [p] = await tx.update(projects).set({ lastOpenedAt: new Date() }).where(eq(projects.id, id)).returning() as [ProjectRow];
      const [summary] = await this.summaries(tx, [p]);
      const authorized = await this.d.directory.forProject(tx, actor.workspaceId, id);
      const links = await tx.select({ hireId: projectAgents.hireId }).from(projectAgents).where(and(eq(projectAgents.projectId, id), eq(projectAgents.status, "active")));
      const active = await this.d.directory.activeForWorkspace(tx, actor.workspaceId);
      const agents = active
        .filter((a) => links.some((l) => l.hireId === a.hireId))
        .map((a) => ({ hireId: a.hireId, slug: a.def.slug, name: a.def.name, role: a.def.role, kind: (a.def.origin === "custom" ? "custom" : "marketplace") as "custom" | "marketplace", icon: (a.def as { icon?: string }).icon ?? "Bot", available: authorized.some((x) => x.hireId === a.hireId) }));
      const teamRows = await tx
        .select({ id: agentTeams.id, name: agentTeams.name, status: agentTeams.status })
        .from(projectTeams)
        .innerJoin(agentTeams, eq(agentTeams.id, projectTeams.teamId))
        .where(and(eq(projectTeams.projectId, id), eq(projectTeams.status, "active")));
      const members = teamRows.length ? await tx.select().from(agentTeamMembers).where(inArray(agentTeamMembers.teamId, teamRows.map((t) => t.id))) : [];
      const [m] = await tx.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, actor.workspaceId), eq(workspaceMembers.userId, actor.userId)));
      return {
        ...summary!,
        objectives: p.objectives,
        preferences: ProjectPreferences.parse(p.preferences ?? {}),
        agents,
        teams: teamRows.map((t) => ({ ...t, members: members.filter((x) => x.teamId === t.id).map((x) => this.d.core.name(x.agentSlug)) })),
        createdAt: iso(p.createdAt)!,
        canWrite: ["owner", "admin", "editor"].includes(m?.role ?? ""),
      };
    });
  }

  /* ---------------- Escrita ---------------- */

  private async checkChannel(tx: Tx, actor: Actor, channelId: string | null | undefined) {
    if (!channelId) return;
    const [c] = await tx.select({ id: channels.id }).from(channels).where(and(eq(channels.id, channelId), eq(channels.workspaceId, actor.workspaceId)));
    if (!c) throw new WorkspaceError("validation_error", "Canal inválido.");
  }

  /** Cria pelo Sigma (mesmas configurações e autorizações padrão) e completa os dados do espaço. */
  create = async (actor: Actor, input: ProjectInput, origin = "no Projects & AI Workspace") => {
    await this.tx(actor, (tx) => this.checkChannel(tx, actor, input.channelId));
    const id = await this.d.sigma.createProject(actor, { ...input, tags: [...new Set(input.tags)], origin }).catch((e) => {
      throw toWorkspaceError(e);
    });
    return id;
  };

  async update(actor: Actor, id: string, input: UpdateProjectInput) {
    await this.tx(actor, async (tx) => {
      const p = await this.loadProject(tx, actor, id, { writable: true });
      await this.checkChannel(tx, actor, input.channelId);
      const set: Partial<typeof projects.$inferInsert> = { updatedAt: new Date() };
      const changed: string[] = [];
      for (const k of ["name", "description", "objectives", "category", "tags", "channelId", "dueDate"] as const) {
        if (input[k] === undefined) continue;
        if (JSON.stringify(input[k]) === JSON.stringify(p[k])) continue;
        (set as Record<string, unknown>)[k] = k === "tags" ? [...new Set(input.tags)] : input[k];
        changed.push(CHANGE_LABEL[k]!);
      }
      if (input.preferences && JSON.stringify(input.preferences) !== JSON.stringify(ProjectPreferences.parse(p.preferences ?? {}))) {
        set.preferences = input.preferences;
        changed.push(CHANGE_LABEL.preferences!);
      }
      if (!changed.length) return;
      await tx.update(projects).set(set).where(eq(projects.id, id));
      await this.record(tx, actor, id, "project_updated", `Projeto atualizado: ${changed.join(", ")}.`, { fields: changed });
    });
    return this.get(actor, id);
  }

  async duplicate(actor: Actor, id: string) {
    const src = await this.get(actor, id);
    const newId = await this.create(
      actor,
      { name: `${src.name} (cópia)`.slice(0, 120), description: src.description, objectives: src.objectives, category: src.category, tags: src.tags, channelId: src.channel?.id ?? null, dueDate: src.dueDate },
      `como cópia de “${src.name}”`,
    );
    await this.tx(actor, async (tx) => {
      // Mesmos agentes autorizados (a criação autoriza os contratados ativos; ajusta para espelhar o original).
      const keep = src.agents.map((a) => a.hireId);
      await tx.update(projectAgents).set({ status: "removed", removedAt: new Date() }).where(and(eq(projectAgents.projectId, newId), keep.length ? notInArray(projectAgents.hireId, keep) : sql`true`));
      for (const h of keep) await tx.insert(projectAgents).values({ workspaceId: actor.workspaceId, projectId: newId, hireId: h, addedBy: actor.userId }).onConflictDoNothing();
      await tx.update(projects).set({ preferences: src.preferences }).where(eq(projects.id, newId));
      // Arquivos: mesmas referências (sem copiar o conteúdo).
      const fls = await tx.select().from(projectFiles).where(eq(projectFiles.projectId, id));
      for (const f of fls)
        await tx.insert(projectFiles).values({ workspaceId: actor.workspaceId, projectId: newId, fileId: f.fileId, category: f.category, sharedWithAgents: f.sharedWithAgents, source: f.source, addedBy: actor.userId }).onConflictDoNothing();
      // Tarefas abertas sem execução de agente: recomeçam do zero.
      const tasks = await tx.select().from(workTasks).where(and(eq(workTasks.projectId, id), notInArray(workTasks.status, ["done", "cancelled"])));
      for (const t of tasks)
        await tx.insert(workTasks).values({ workspaceId: actor.workspaceId, projectId: newId, title: t.title, description: t.description, priority: t.priority, dueDate: t.dueDate, dueTime: t.dueTime, agentSlug: t.agentSlug, fileIds: t.fileIds, createdBy: actor.userId });
      await this.record(tx, actor, newId, "project_duplicated", `Cópia de “${src.name}”: ${keep.length} agente(s), ${fls.length} arquivo(s) e ${tasks.length} tarefa(s) aberta(s). Conversas e plano do Sigma não são copiados.`, { sourceProjectId: id });
    });
    // Equipes compartilhadas acompanham a cópia; exclusivas pertencem só ao original.
    for (const t of src.teams) {
      try {
        await this.d.teams.attach(actor, t.id, newId);
      } catch {
        /* equipe exclusiva, pausada ou arquivada: não acompanha a cópia */
      }
    }
    return this.get(actor, newId);
  }

  async setArchived(actor: Actor, id: string, archived: boolean) {
    await this.tx(actor, async (tx) => {
      const p = await this.loadProject(tx, actor, id);
      if (archived && BUSY.includes(p.status)) throw new WorkspaceError("conflict", "O Sigma está trabalhando neste projeto. Pause a execução antes de arquivar.");
      if (Boolean(p.archivedAt) === archived) return;
      await tx.update(projects).set({ archivedAt: archived ? new Date() : null }).where(eq(projects.id, id));
      await this.record(tx, actor, id, archived ? "project_archived" : "project_restored", archived ? "Projeto arquivado." : "Projeto restaurado.");
    });
    return this.get(actor, id);
  }

  /** Exclusão definitiva: confirma pelo nome; conversas voltam ao AI Workspace e arquivos ficam na biblioteca. */
  async remove(actor: Actor, id: string, confirmName: string) {
    await this.tx(actor, async (tx) => {
      const p = await this.loadProject(tx, actor, id);
      if (confirmName.trim() !== p.name) throw new WorkspaceError("validation_error", "Digite o nome exato do projeto para confirmar.");
      if (BUSY.includes(p.status)) throw new WorkspaceError("conflict", "O Sigma está trabalhando neste projeto. Pause a execução antes de excluir.");
      await tx.delete(projects).where(eq(projects.id, id));
    });
  }

  /* ---------------- Agentes e equipes ---------------- */

  async authorizeAgent(actor: Actor, id: string, hireId: string) {
    await this.tx(actor, (tx) => this.loadProject(tx, actor, id, { writable: true }));
    await this.d.marketplace.addToProject(actor, hireId, id).catch((e) => {
      throw toWorkspaceError(e);
    });
    await this.tx(actor, (tx) => this.record(tx, actor, id, "agent_authorized", "Agente autorizado no projeto.", { hireId }));
    return this.get(actor, id);
  }

  async removeAgent(actor: Actor, id: string, hireId: string) {
    await this.tx(actor, (tx) => this.loadProject(tx, actor, id, { writable: true }));
    await this.d.marketplace.removeFromProject(actor, hireId, id).catch((e) => {
      throw toWorkspaceError(e);
    });
    await this.tx(actor, (tx) => this.record(tx, actor, id, "agent_removed", "Autorização de agente removida do projeto.", { hireId }));
    return this.get(actor, id);
  }

  async attachTeam(actor: Actor, id: string, teamId: string) {
    await this.tx(actor, (tx) => this.loadProject(tx, actor, id, { writable: true }));
    await this.d.teams.attach(actor, teamId, id).catch((e) => {
      throw toWorkspaceError(e);
    });
    return this.get(actor, id);
  }

  async detachTeam(actor: Actor, id: string, teamId: string) {
    await this.tx(actor, (tx) => this.loadProject(tx, actor, id, { writable: true }));
    await this.d.teams.detach(actor, teamId, id).catch((e) => {
      throw toWorkspaceError(e);
    });
    return this.get(actor, id);
  }

  /* ---------------- Histórico ---------------- */

  async history(actor: Actor, id: string | null, page: { before?: number; limit?: number } = {}): Promise<(WorkspaceActivityDTO & { seq: number })[]> {
    await this.d.core.warm(actor);
    return this.tx(actor, async (tx) => {
      if (id) await this.loadProject(tx, actor, id);
      const conds = [eq(projectActivity.workspaceId, actor.workspaceId)];
      if (id) conds.push(eq(projectActivity.projectId, id));
      if (page.before) conds.push(lt(projectActivity.seq, page.before));
      const rows = await tx.select().from(projectActivity).where(and(...conds)).orderBy(desc(projectActivity.seq)).limit(Math.min(page.limit ?? 50, 200));
      const pIds = [...new Set(rows.map((r) => r.projectId))];
      const ps = pIds.length ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, pIds)) : [];
      const uIds = [...new Set(rows.map((r) => (r.data as { userId?: string }).userId).filter((x): x is string => Boolean(x)))];
      const us = uIds.length ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, uIds)) : [];
      return rows.map((r) => {
        const uid = (r.data as { userId?: string }).userId;
        const actorName = r.actor === "user" ? (us.find((u) => u.id === uid)?.name ?? "Usuário") : r.actor === "sigma" ? "Sigma Agent" : r.actor === "system" ? "Sistema" : this.d.core.name(r.actor);
        return { id: r.id, seq: r.seq, type: r.type, actor: r.actor, actorName, summary: r.summary, taskKey: r.taskKey, createdAt: iso(r.createdAt)!, project: ps.find((p) => p.id === r.projectId) ?? null };
      });
    });
  }

  /* ---------------- Canais ---------------- */

  async channels(actor: Actor): Promise<ChannelDTO[]> {
    return this.tx(actor, async (tx) => {
      const rows = await tx.select().from(channels).where(eq(channels.workspaceId, actor.workspaceId)).orderBy(asc(channels.name));
      const counts = await tx.select({ id: projects.channelId, n: sql<number>`count(*)::int` }).from(projects).where(and(eq(projects.workspaceId, actor.workspaceId), isNotNull(projects.channelId))).groupBy(projects.channelId);
      return rows.map((c) => ({ id: c.id, name: c.name, handle: c.youtubeChannelId, projects: counts.find((x) => x.id === c.id)?.n ?? 0 }));
    });
  }

  async createChannel(actor: Actor, input: { name: string; handle: string | null }) {
    await this.tx(actor, async (tx) => {
      const dup = await tx.select({ id: channels.id }).from(channels).where(and(eq(channels.workspaceId, actor.workspaceId), ilike(channels.name, input.name)));
      if (dup.length) throw new WorkspaceError("conflict", "Já existe um canal com este nome.");
      await tx.insert(channels).values({ workspaceId: actor.workspaceId, name: input.name, youtubeChannelId: input.handle });
    });
    return this.channels(actor);
  }

  async updateChannel(actor: Actor, channelId: string, input: { name: string; handle: string | null }) {
    await this.tx(actor, async (tx) => {
      const r = await tx.update(channels).set({ name: input.name, youtubeChannelId: input.handle }).where(and(eq(channels.id, channelId), eq(channels.workspaceId, actor.workspaceId))).returning({ id: channels.id });
      if (!r.length) throw new WorkspaceError("not_found", "Canal não encontrado.");
    });
    return this.channels(actor);
  }

  async removeChannel(actor: Actor, channelId: string) {
    await this.tx(actor, async (tx) => {
      const r = await tx.delete(channels).where(and(eq(channels.id, channelId), eq(channels.workspaceId, actor.workspaceId))).returning({ id: channels.id });
      if (!r.length) throw new WorkspaceError("not_found", "Canal não encontrado.");
    });
    return this.channels(actor);
  }

  /* ---------------- Análise do Sigma ---------------- */

  async lastAnalysis(actor: Actor, id: string): Promise<SigmaProjectAnalysisDTO | null> {
    return this.tx(actor, async (tx) => {
      await this.loadProject(tx, actor, id);
      const [r] = await tx.select().from(projectActivity).where(and(eq(projectActivity.projectId, id), eq(projectActivity.type, "sigma_analysis"))).orderBy(desc(projectActivity.seq)).limit(1);
      return r ? this.enrichAnalysis(tx, actor, id, (r.data as { analysis: SigmaProjectAnalysisDTO }).analysis) : null;
    });
  }

  /** Recalcula o que já está contratado/autorizado/associado (a análise salva pode ter ficado para trás). */
  private async enrichAnalysis(tx: Tx, actor: Actor, id: string, a: SigmaProjectAnalysisDTO): Promise<SigmaProjectAnalysisDTO> {
    const active = await this.d.directory.activeForWorkspace(tx, actor.workspaceId);
    const links = await tx.select({ hireId: projectAgents.hireId }).from(projectAgents).where(and(eq(projectAgents.projectId, id), eq(projectAgents.status, "active")));
    const teams = await tx.select({ teamId: projectTeams.teamId }).from(projectTeams).where(and(eq(projectTeams.projectId, id), eq(projectTeams.status, "active")));
    return {
      ...a,
      recommendedAgents: a.recommendedAgents.map((r) => {
        const h = active.find((x) => x.def.slug === r.agentSlug);
        return { ...r, hired: Boolean(h), hireId: h?.hireId ?? null, authorized: Boolean(h && links.some((l) => l.hireId === h.hireId)) };
      }),
      recommendedTeams: a.recommendedTeams.map((t) => ({ ...t, attached: teams.some((x) => x.teamId === t.teamId) })),
    };
  }

  /** O Sigma analisa o projeto e recomenda tarefas, agentes e equipes (somente reais). */
  async analyze(actor: Actor, id: string): Promise<SigmaProjectAnalysisDTO> {
    const detail = await this.get(actor, id);
    const ctx = await this.tx(actor, async (tx) => {
      const catalog = this.d.directory.catalog();
      const all = await this.d.directory.allForWorkspace(tx, actor.workspaceId);
      const teams = await tx.select().from(agentTeams).where(and(eq(agentTeams.workspaceId, actor.workspaceId), ne(agentTeams.status, "archived")));
      const members = teams.length ? await tx.select().from(agentTeamMembers).where(inArray(agentTeamMembers.teamId, teams.map((t) => t.id))) : [];
      const tasks = await tx.select().from(workTasks).where(eq(workTasks.projectId, id)).limit(50);
      const fls = await tx.select({ name: files.name, category: projectFiles.category }).from(projectFiles).innerJoin(files, eq(files.id, projectFiles.fileId)).where(and(eq(projectFiles.projectId, id), isNull(files.deletedAt))).limit(50);
      return { catalog, all, teams, members, tasks, fls };
    });
    const agentLine = (a: { def: { slug: string; name: string; role: string }; status: string }) => `- ${a.def.slug}: ${a.def.name} — ${a.def.role} [${a.status === "active" ? "contratado" : a.status === "inactive" ? "contratado, inativo" : "não contratado"}${detail.agents.some((x) => x.slug === a.def.slug) ? ", autorizado no projeto" : ""}]`;
    const prompt = [
      `<projeto>\nNome: ${detail.name}\nDescrição: ${detail.description || "(sem descrição)"}\nObjetivos:\n${detail.objectives.map((o) => `- ${o}`).join("\n") || "(nenhum)"}\nCategoria: ${detail.category ?? "-"}\nEtiquetas: ${detail.tags.join(", ") || "-"}\nCanal: ${detail.channel?.name ?? "-"}\nPrazo: ${detail.dueDate ?? "-"}\n</projeto>`,
      `<tarefas_existentes>\n${ctx.tasks.map((t) => `- [${t.status}] ${t.title}`).join("\n") || "(nenhuma)"}\n</tarefas_existentes>`,
      `<arquivos>\n${ctx.fls.map((f) => `- ${f.name} (${f.category})`).join("\n") || "(nenhum)"}\n</arquivos>`,
      `<agentes>\n${ctx.all.filter((a) => a.def.available !== false).map(agentLine).join("\n")}\n</agentes>`,
      `<equipes>\n${ctx.teams.map((t) => `- ${t.id}: ${t.name} (${t.status}) — membros: ${ctx.members.filter((m) => m.teamId === t.id).map((m) => m.agentSlug).join(", ")}${t.objective ? ` — ${t.objective}` : ""}`).join("\n") || "(nenhuma)"}\n</equipes>`,
    ].join("\n\n");
    const res = await this.d.core.core
      .execute(actor, {
        agent: { kind: "system", slug: "sigma" },
        module: "workspace",
        purpose: "workspace.project_analysis",
        ref: { type: "project", id },
        system:
          "Você é o Sigma Agent, coordenador do SEO Master. Analise o projeto e: (1) resuma a situação; (2) identifique as próximas tarefas que ainda não existem; (3) recomende agentes (somente slugs da lista <agentes>) e equipes (somente ids da lista <equipes>) que podem contribuir, explicando o motivo. Não invente agentes, equipes, dados ou métricas. Português do Brasil.",
        messages: [{ role: "user", content: prompt }],
        schema: SigmaProjectAnalysisOutput,
        effort: "medium",
        maxTokens: 4_000,
      })
      .catch((e) => {
        throw toWorkspaceError(e);
      });
    // O código garante: só agentes e equipes reais.
    const known = new Map(ctx.all.map((a) => [a.def.slug, a.def.name]));
    const teamName = new Map(ctx.teams.map((t) => [t.id, t.name]));
    const analysis: SigmaProjectAnalysisDTO = {
      summary: res.data.summary,
      suggestedTasks: res.data.suggestedTasks.map((t) => ({ ...t, agentSlug: t.agentSlug && known.has(t.agentSlug) ? t.agentSlug : null, agentName: t.agentSlug ? (known.get(t.agentSlug) ?? null) : null })),
      recommendedAgents: res.data.recommendedAgents
        .filter((r, i, arr) => known.has(r.agentSlug) && arr.findIndex((x) => x.agentSlug === r.agentSlug) === i)
        .map((r) => ({ agentSlug: r.agentSlug, name: known.get(r.agentSlug)!, reason: r.reason, hired: false, authorized: false, hireId: null })),
      recommendedTeams: res.data.recommendedTeams.filter((t) => teamName.has(t.teamId)).map((t) => ({ teamId: t.teamId, name: teamName.get(t.teamId)!, reason: t.reason, attached: false })),
      risks: res.data.risks,
      createdAt: new Date().toISOString(),
    };
    return this.tx(actor, async (tx) => {
      await tx.insert(projectActivity).values({ projectId: id, workspaceId: actor.workspaceId, type: "sigma_analysis", actor: "sigma", summary: `Análise do projeto: ${analysis.suggestedTasks.length} tarefa(s) sugerida(s), ${analysis.recommendedAgents.length} agente(s) e ${analysis.recommendedTeams.length} equipe(s) recomendados.`, data: { analysis } });
      return this.enrichAnalysis(tx, actor, id, analysis);
    });
  }
}
