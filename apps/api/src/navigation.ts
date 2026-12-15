import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { ZodError } from "zod";
import {
  GLOBAL_SEARCH_CATEGORIES, GlobalSearchQuery, UserPreferencesDTO, UserPreferencesPatch, VisitModuleInput,
  type HomeDashboardDTO, type OnboardingDTO, type GlobalSearchCategory, type GlobalSearchDTO, type GlobalSearchHitDTO, type PlatformAdminDTO, type RunningActivityDTO, type RunningActivitiesDTO,
} from "@seo-master/contracts";
import {
  agentConversations, agentHires, agentTasks, autoExecutions, channels, files, telegramLinks, kbJobs, kbLibraries, shortsJobs, shortsProjects, spyChannels, spyJobs, spyVideos, userPreferences, visualJobs, visualVideos, voiceJobs, voiceProjects,
  withUser, ytaConnections, ytaJobs, ytaVideos, type Database,
} from "@seo-master/db";
import type { WorkspaceService } from "@seo-master/module-workspace";
import type { MarketplaceService, StudioService } from "@seo-master/module-agents";
import type { TeamService } from "@seo-master/module-teams";
import type { FileService } from "@seo-master/module-files";
import type { KnowledgeService } from "@seo-master/module-knowledge";
import type { ChannelService } from "@seo-master/module-channels";
import type { SpyService } from "@seo-master/module-spyseo";
import type { Session } from "./auth";

type Actor = { userId: string; workspaceId: string };

/**
 * Navegação global (Bloco 31): pesquisa unificada, preferências de interface,
 * atividades em andamento e painel inicial.
 *
 * Tudo é montado sobre os serviços dos módulos (mesmas regras de acesso e RLS
 * de cada um): a pesquisa nunca devolve o que o usuário não poderia abrir.
 */
export type NavigationDeps = {
  db: Database;
  workspace: WorkspaceService;
  marketplace: MarketplaceService;
  studio: StudioService;
  teams: TeamService;
  files: FileService;
  knowledge: KnowledgeService;
  channels: ChannelService;
  spy: SpyService;
  admin: (userId: string) => Promise<PlatformAdminDTO>;
  isOwner: (userId: string) => Promise<boolean>;
  credits: (a: Actor) => Promise<{ balance: number }>;
  /** Módulos desligados pela administração (slug da rota). */
  disabledModules: () => string[];
  agentName: (slug: string) => string;
  /** Integrações configuradas no servidor (o passo aparece como indisponível quando não estão). */
  configured?: { analytics: boolean; telegram: boolean };
  log?: { error: (o: unknown, m?: string) => void };
};

/* ---------------- Pontuação de relevância ---------------- */

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Todos os termos precisam aparecer em algum campo; o título pesa mais que o restante. */
export function relevance(q: string, title: string, rest: (string | null | undefined)[] = [], updatedAt?: string | null): number {
  const terms = norm(q).split(/\s+/).filter(Boolean);
  const t = norm(title);
  const others = norm(rest.filter(Boolean).join(" \n "));
  if (!terms.every((x) => t.includes(x) || others.includes(x))) return 0;
  const phrase = norm(q.trim());
  let s = 0;
  if (t === phrase) s = 100;
  else if (t.startsWith(phrase)) s = 85;
  else if (new RegExp(`(^|[^\\p{L}\\p{N}])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(t)) s = 70;
  else if (t.includes(phrase)) s = 55;
  else if (terms.every((x) => t.includes(x))) s = 45;
  else s = 20 + 10 * (terms.filter((x) => t.includes(x)).length / terms.length);
  if (updatedAt) {
    const days = (Date.now() - new Date(updatedAt).getTime()) / 86_400_000;
    if (days >= 0) s += Math.max(0, 8 - days / 4);
  }
  return Math.round(s * 10) / 10;
}

const snippetOf = (text: string | null | undefined, q: string) => {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  const i = norm(flat).indexOf(norm(q.trim().split(/\s+/)[0] ?? ""));
  if (i < 0) return flat.slice(0, 140) || null;
  const s = Math.max(0, i - 50);
  return `${s ? "…" : ""}${flat.slice(s, i + 110)}${i + 110 < flat.length ? "…" : ""}`;
};
const like = (q: string) => `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;

/* ---------------- Páginas de configuração pesquisáveis ---------------- */

type SettingsPage = { id: string; title: string; subtitle: string; href: string; keywords: string; admin?: string };
const SETTINGS: SettingsPage[] = [
  { id: "conta-perfil", title: "Minha conta — Perfil", subtitle: "Nome, e-mail e espaços de trabalho", href: "/conta?aba=perfil", keywords: "perfil nome email conta usuario" },
  { id: "conta-seguranca", title: "Minha conta — Segurança", subtitle: "Senha e sessões ativas", href: "/conta?aba=seguranca", keywords: "senha sessoes login dispositivos seguranca" },
  { id: "conta-atividade", title: "Minha conta — Atividade", subtitle: "Histórico de acessos e ações da conta", href: "/conta?aba=atividade", keywords: "atividade historico acessos" },
  { id: "conta-integracoes", title: "Minha conta — Integrações", subtitle: "Conexões externas da conta", href: "/conta?aba=integracoes", keywords: "integracoes conexoes google youtube telegram" },
  { id: "conta-privacidade", title: "Minha conta — Dados e privacidade", subtitle: "Exportar dados e excluir a conta", href: "/conta?aba=privacidade", keywords: "privacidade dados exportar excluir lgpd" },
  { id: "conta-preferencias", title: "Preferências da interface", subtitle: "Barra lateral, favoritos, notificações e visualização", href: "/conta?aba=preferencias", keywords: "preferencias interface notificacoes favoritos tema densidade animacao" },
  { id: "notificacoes", title: "Notificações", subtitle: "Histórico e preferências de avisos", href: "/workspace?view=notificacoes", keywords: "notificacoes avisos alertas historico" },
  { id: "workspace-ajustes", title: "Ajustes do workspace", subtitle: "Fuso horário, início da semana e status das tarefas", href: "/workspace?view=ajustes", keywords: "fuso horario semana status tarefas ajustes workspace" },
  { id: "planos", title: "Planos e créditos", subtitle: "Plano atual, pacotes de créditos e consumo", href: "/planos", keywords: "plano creditos assinatura pacotes consumo pagamento" },
  { id: "cobranca", title: "Cobrança", subtitle: "Faturas e assinatura", href: "/cobranca", keywords: "cobranca faturas pagamento assinatura stripe" },
  { id: "telegram", title: "Telegram", subtitle: "Vincular conta e preferências de avisos no Telegram", href: "/telegram", keywords: "telegram bot avisos vincular" },
  { id: "admin-geral", title: "Painel administrativo", subtitle: "Visão geral da plataforma", href: "/admin", keywords: "admin administracao plataforma", admin: "*" },
  { id: "admin-usuarios", title: "Administração — Usuários", subtitle: "Contas, níveis e suspensões", href: "/admin?aba=usuarios", keywords: "usuarios contas suspender", admin: "users" },
  { id: "admin-planos", title: "Administração — Planos e assinaturas", subtitle: "Planos, pacotes e regras", href: "/admin?aba=planos", keywords: "planos pacotes regras assinaturas", admin: "billing" },
  { id: "admin-integracoes", title: "Administração — Integrações", subtitle: "Provedores de IA e serviços externos", href: "/admin?aba=integracoes", keywords: "integracoes provedores modelos ia", admin: "integrations" },
  { id: "admin-config", title: "Administração — Configurações", subtitle: "Configurações versionadas da plataforma", href: "/admin?aba=configuracoes", keywords: "configuracoes manutencao modulos plataforma", admin: "settings" },
];

/* ---------------- Serviço ---------------- */

export class NavigationService {
  constructor(private readonly d: NavigationDeps) {}

  private tx<T>(a: Actor, fn: Parameters<typeof withUser<T>>[2]) {
    return withUser(this.d.db, a.userId, fn);
  }

  /* ---------- Pesquisa global ---------- */

  async search(a: Actor, input: GlobalSearchQuery): Promise<GlobalSearchDTO> {
    const q = input.q;
    const want = (c: GlobalSearchCategory) => input.category === "all" || input.category === c;
    const unavailable: GlobalSearchDTO["unavailable"] = [];
    const all: GlobalSearchHitDTO[] = [];
    const hit = (category: GlobalSearchCategory, h: Omit<GlobalSearchHitDTO, "category" | "score">, rest: (string | null | undefined)[] = [], base?: number) => {
      const score = base ?? relevance(q, h.title, rest, h.updatedAt);
      if (score > 0) all.push({ ...h, category, score });
    };
    const run = async (category: GlobalSearchCategory, fn: () => Promise<void>) => {
      if (!want(category)) return;
      try {
        await fn();
      } catch (e) {
        this.d.log?.error({ err: e, category }, "pesquisa global: categoria indisponível");
        unavailable.push({ category, reason: "Não foi possível consultar esta categoria agora." });
      }
    };
    const ws = this.d.workspace;

    await Promise.all([
      // Projetos e conversas (títulos e conteúdo das mensagens): mesma busca do AI Workspace.
      run("projects", async () => {
        const r = await ws.search.search(a, { q, type: "projects" });
        for (const p of r.projects) hit("projects", { id: p.id, title: p.name, subtitle: [p.category, p.channel?.name, p.archived ? "arquivado" : null].filter(Boolean).join(" · ") || "Projeto", snippet: snippetOf(p.description, q), href: `/projetos/${p.id}`, updatedAt: p.updatedAt }, [p.description, p.tags.join(" "), p.category]);
      }),
      run("conversations", async () => {
        const r = await ws.search.search(a, { q, type: "conversations" });
        for (const c of r.conversations) {
          const s = relevance(q, c.title, [c.snippet], c.updatedAt);
          hit("conversations", { id: c.id, title: c.title, subtitle: [c.agentName, c.project?.name].filter(Boolean).join(" · "), snippet: c.snippet || null, href: c.project ? `/projetos/${c.project.id}?tab=chats&c=${c.id}` : `/chat/${c.id}`, updatedAt: c.updatedAt }, [], s || 30);
        }
      }),
      // Agentes contratados e agentes próprios (AI Agent Studio).
      run("agents", async () => {
        const [hires, custom] = await Promise.all([this.d.marketplace.hires(a), this.d.studio.list(a)]);
        for (const h of hires) hit("agents", { id: h.hireId, title: h.agent.name, subtitle: `${h.agent.role}${h.status === "inactive" ? " · inativo" : ""}`, snippet: null, href: `/agentes/meus/${h.hireId}`, updatedAt: h.hiredAt }, [h.agent.role, h.agent.description, h.agent.capabilities.join(" ")]);
        for (const c of custom) if (!c.hireId) hit("agents", { id: c.id, title: c.name, subtitle: `${c.role} · agente próprio (${c.status === "draft" ? "rascunho" : c.status === "active" ? "ativo" : "inativo"})`, snippet: null, href: `/agentes/studio/${c.id}`, updatedAt: c.updatedAt }, [c.role, c.category]);
      }),
      run("teams", async () => {
        for (const t of await this.d.teams.list(a)) hit("teams", { id: t.id, title: t.name, subtitle: [t.projectName, `${t.members.length} agente(s)`].filter(Boolean).join(" · "), snippet: snippetOf(t.objective || t.description, q), href: `/equipes/${t.id}`, updatedAt: null }, [t.description, t.objective, t.members.map((m) => m.name).join(" ")]);
      }),
      run("tasks", async () => {
        const rows = await ws.tasks.page(a, { q, status: "all", includeSubtasks: "1", sort: "updated", limit: 40, offset: 0 });
        for (const t of rows.items) hit("tasks", { id: t.id, title: t.title, subtitle: [t.statusInfo.label, t.project?.name, t.dueDate ? `prazo ${t.dueDate.split("-").reverse().join("/")}` : null].filter(Boolean).join(" · "), snippet: snippetOf(t.description, q), href: `/workspace?tarefa=${t.id}`, updatedAt: t.updatedAt }, [t.description], undefined);
      }),
      // Arquivos: o serviço de arquivos aplica as permissões (próprios, de projeto e compartilhados).
      run("files", async () => {
        const [mine, shared] = await Promise.all([
          this.d.files.list(a, { q, view: "all", sort: "updated", dir: "desc", limit: 30, offset: 0 } as never),
          this.d.files.list(a, { q, view: "shared_with_me", sort: "updated", dir: "desc", limit: 15, offset: 0 } as never),
        ]);
        const seen = new Set<string>();
        for (const f of [...mine.files, ...shared.files]) {
          if (seen.has(f.id)) continue;
          seen.add(f.id);
          const s = relevance(q, f.name, [f.description, f.tags.join(" ")], f.updatedAt);
          hit("files", { id: f.id, title: f.name, subtitle: [f.extension.toUpperCase() || "Arquivo", f.folderPath, f.shared ? "compartilhado com você" : null].filter(Boolean).join(" · "), snippet: snippetOf(f.description, q), href: `/arquivos?f=${f.id}`, updatedAt: f.updatedAt }, [], s || 25);
        }
      }),
      run("knowledge", async () => {
        for (const l of await this.d.knowledge.list(a, { q })) hit("knowledge", { id: l.id, title: l.name, subtitle: `Biblioteca · ${l.sources} fonte(s)`, snippet: snippetOf(l.description, q), href: `/conhecimento/${l.id}`, updatedAt: l.updatedAt }, [l.description, l.category], undefined);
        // Fontes indexadas também contam (nome da biblioteca pode não conter o termo).
        const libs = await this.tx(a, (tx) => tx.select({ id: kbLibraries.id, name: kbLibraries.name, updatedAt: kbLibraries.updatedAt }).from(kbLibraries).where(and(eq(kbLibraries.workspaceId, a.workspaceId), isNull(kbLibraries.archivedAt), sql`exists (select 1 from kb_sources s where s.library_id = ${kbLibraries.id} and s.removed_at is null and s.title ilike ${like(q)})`)).limit(10));
        for (const l of libs) if (!all.some((h) => h.category === "knowledge" && h.id === l.id)) hit("knowledge", { id: l.id, title: l.name, subtitle: "Biblioteca · contém uma fonte com este termo", snippet: null, href: `/conhecimento/${l.id}`, updatedAt: new Date(l.updatedAt).toISOString() }, [], 30);
      }),
      run("channels", async () => {
        for (const c of await this.d.channels.list(a)) hit("channels", { id: c.id, title: c.name, subtitle: ["Channel Architect", c.handle, c.niche].filter(Boolean).join(" · "), snippet: snippetOf(c.description, q), href: `/canais/${c.id}`, updatedAt: c.updatedAt }, [c.description, c.niche, c.handle]);
        for (const c of await this.d.spy.list(a)) hit("channels", { id: c.id, title: c.title, subtitle: ["SpySEO", c.role === "protagonist" ? "seu canal" : "concorrente", c.handle].filter(Boolean).join(" · "), snippet: snippetOf(c.description, q), href: `/spyseo/${c.id}`, updatedAt: c.lastSyncedAt }, [c.description, c.niche, c.handle, c.tags.join(" ")]);
        const conns = await this.tx(a, (tx) => tx.select({ id: ytaConnections.id, title: ytaConnections.title, handle: ytaConnections.handle, status: ytaConnections.status }).from(ytaConnections).where(eq(ytaConnections.workspaceId, a.workspaceId)));
        for (const c of conns) hit("channels", { id: c.id, title: c.title, subtitle: ["YouTube Analytics", c.handle, c.status !== "active" ? "reconexão necessária" : null].filter(Boolean).join(" · "), snippet: null, href: `/metricas/${c.id}`, updatedAt: null }, [c.handle]);
      }),
      run("videos", async () => {
        const L = like(q);
        const [own, spied, visual, shorts, voice] = await this.tx(a, async (tx) => [
          await tx.select({ id: ytaVideos.id, title: ytaVideos.title, conn: ytaVideos.connectionId, at: ytaVideos.publishedAt, channel: ytaConnections.title }).from(ytaVideos).innerJoin(ytaConnections, eq(ytaConnections.id, ytaVideos.connectionId)).where(and(eq(ytaVideos.workspaceId, a.workspaceId), ilike(ytaVideos.title, L))).orderBy(desc(ytaVideos.publishedAt)).limit(15),
          await tx.select({ id: spyVideos.id, title: spyVideos.title, ch: spyVideos.spyChannelId, at: spyVideos.publishedAt, channel: spyChannels.title }).from(spyVideos).innerJoin(spyChannels, eq(spyChannels.id, spyVideos.spyChannelId)).where(and(eq(spyVideos.workspaceId, a.workspaceId), isNull(spyChannels.archivedAt), or(ilike(spyVideos.title, L), ilike(spyVideos.description, L)))).orderBy(desc(spyVideos.publishedAt)).limit(15),
          await tx.select({ id: visualVideos.id, title: visualVideos.name, at: visualVideos.updatedAt }).from(visualVideos).where(and(eq(visualVideos.workspaceId, a.workspaceId), isNull(visualVideos.archivedAt), ilike(visualVideos.name, L))).limit(10),
          await tx.select({ id: shortsProjects.id, title: shortsProjects.name, at: shortsProjects.updatedAt }).from(shortsProjects).where(and(eq(shortsProjects.workspaceId, a.workspaceId), isNull(shortsProjects.deletedAt), ilike(shortsProjects.name, L))).limit(10),
          await tx.select({ id: voiceProjects.id, title: voiceProjects.name, at: voiceProjects.updatedAt }).from(voiceProjects).where(and(eq(voiceProjects.workspaceId, a.workspaceId), isNull(voiceProjects.archivedAt), ilike(voiceProjects.name, L))).limit(10),
        ] as const);
        const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
        for (const v of own) hit("videos", { id: v.id, title: v.title, subtitle: `Seu canal · ${v.channel}`, snippet: null, href: `/metricas/${v.conn}/videos/${v.id}`, updatedAt: iso(v.at) });
        for (const v of spied) hit("videos", { id: v.id, title: v.title, subtitle: `SpySEO · ${v.channel}`, snippet: null, href: `/spyseo/${v.ch}?aba=videos`, updatedAt: iso(v.at) }, [], relevance(q, v.title, [], iso(v.at)) || 25);
        for (const v of visual) hit("videos", { id: v.id, title: v.title, subtitle: "Visual Production Studio · vídeo", snippet: null, href: `/visual/videos/${v.id}`, updatedAt: iso(v.at) });
        for (const v of shorts) hit("videos", { id: v.id, title: v.title, subtitle: "Shorts", snippet: null, href: `/shorts/${v.id}`, updatedAt: iso(v.at) });
        for (const v of voice) hit("videos", { id: v.id, title: v.title, subtitle: "Voiceover Studio · narração", snippet: null, href: `/narracao/${v.id}`, updatedAt: iso(v.at) });
      }),
      run("settings", async () => {
        const admin = await this.d.admin(a.userId);
        for (const s of SETTINGS) {
          if (s.admin && (!admin || (s.admin !== "*" && !admin.permissions[s.admin as keyof typeof admin.permissions]))) continue;
          hit("settings", { id: s.id, title: s.title, subtitle: s.subtitle, snippet: null, href: s.href, updatedAt: null }, [s.subtitle, s.keywords]);
        }
      }),
    ]);

    // Módulos desligados pela administração não aparecem na pesquisa.
    const disabled = new Set(this.d.disabledModules());
    const visible = all.filter((h) => !disabled.has(h.href.split(/[/?#]/)[1] ?? ""));
    const counts: Record<string, number> = Object.fromEntries(GLOBAL_SEARCH_CATEGORIES.map((c) => [c, 0]));
    for (const h of visible) counts[h.category] = (counts[h.category] ?? 0) + 1;
    const sorted = visible.sort((x, y) => (input.sort === "date" ? (y.updatedAt ?? "").localeCompare(x.updatedAt ?? "") || y.score - x.score : y.score - x.score || (y.updatedAt ?? "").localeCompare(x.updatedAt ?? "")));
    // "Tudo": no máximo `limit` por categoria, para que uma categoria não esconda as outras.
    const per = new Map<string, number>();
    const items = sorted.filter((h) => {
      const n = per.get(h.category) ?? 0;
      per.set(h.category, n + 1);
      return n < input.limit;
    });
    return { q, items, counts, unavailable };
  }

  /* ---------- Preferências ---------- */

  async preferences(a: Actor): Promise<UserPreferencesDTO> {
    const [row] = await this.tx(a, (tx) => tx.select({ data: userPreferences.data }).from(userPreferences).where(eq(userPreferences.userId, a.userId)));
    const parsed = UserPreferencesDTO.safeParse(row?.data ?? {});
    return parsed.success ? parsed.data : UserPreferencesDTO.parse({});
  }

  async savePreferences(a: Actor, patch: UserPreferencesPatch): Promise<UserPreferencesDTO> {
    const cur = await this.preferences(a);
    const next = UserPreferencesDTO.parse({ ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)), view: { ...cur.view, ...(patch.view ?? {}) } });
    next.favorites = [...new Set(next.favorites)];
    next.recentModules = [...new Set(next.recentModules)];
    await this.tx(a, (tx) =>
      tx.insert(userPreferences).values({ userId: a.userId, workspaceId: a.workspaceId, data: next, updatedAt: new Date() }).onConflictDoUpdate({ target: userPreferences.userId, set: { data: next, workspaceId: a.workspaceId, updatedAt: new Date() } }),
    );
    return next;
  }

  async visit(a: Actor, slug: string) {
    const cur = await this.preferences(a);
    if (cur.recentModules[0] === slug) return cur;
    return this.savePreferences(a, { recentModules: [slug, ...cur.recentModules.filter((s) => s !== slug)].slice(0, 8) });
  }

  /* ---------- Atividades em andamento (do próprio usuário) ---------- */

  async activities(a: Actor): Promise<RunningActivitiesDTO> {
    const active = ["queued", "running"] as const;
    const iso = (d: Date | string) => new Date(d).toISOString();
    const rows = await this.tx(a, async (tx) => {
      const out: RunningActivityDTO[] = [];
      const tasks = await tx.select({ id: agentTasks.id, title: agentTasks.title, status: agentTasks.status, slug: agentTasks.agentSlug, at: agentTasks.createdAt }).from(agentTasks).where(and(eq(agentTasks.workspaceId, a.workspaceId), eq(agentTasks.createdBy, a.userId), inArray(agentTasks.status, ["queued", "running", "awaiting_approval"]))).orderBy(desc(agentTasks.createdAt)).limit(20);
      for (const t of tasks) out.push({ id: t.id, kind: "agent", title: t.title, detail: this.d.agentName(t.slug), status: t.status as RunningActivityDTO["status"], href: "/agentes/core?tab=tasks", startedAt: iso(t.at) });
      const autos = await tx.select({ id: autoExecutions.id, title: autoExecutions.title, status: autoExecutions.status, slug: autoExecutions.agentSlug, at: autoExecutions.createdAt }).from(autoExecutions).where(and(eq(autoExecutions.userId, a.userId), inArray(autoExecutions.status, ["queued", "running", "awaiting_approval"]))).orderBy(desc(autoExecutions.createdAt)).limit(10);
      for (const t of autos) out.push({ id: t.id, kind: "automation", title: t.title, detail: `Automação · ${this.d.agentName(t.slug)}`, status: t.status as RunningActivityDTO["status"], href: t.status === "awaiting_approval" ? "/automacao?aba=aprovacoes" : "/automacao", startedAt: iso(t.at) });
      const fs = await tx.select({ id: files.id, name: files.name, status: files.status, at: files.createdAt }).from(files).where(and(eq(files.workspaceId, a.workspaceId), eq(files.uploadedBy, a.userId), inArray(files.status, ["pending", "processing"]), isNull(files.purgedAt))).limit(10);
      for (const f of fs) out.push({ id: f.id, kind: "file", title: f.name, detail: "Processando arquivo", status: f.status === "pending" ? "queued" : "running", href: `/arquivos?f=${f.id}`, startedAt: iso(f.at) });
      const kb = await tx.select({ id: kbJobs.id, lib: kbJobs.libraryId, status: kbJobs.status, at: kbJobs.createdAt, name: kbLibraries.name }).from(kbJobs).innerJoin(kbLibraries, eq(kbLibraries.id, kbJobs.libraryId)).where(and(eq(kbJobs.workspaceId, a.workspaceId), eq(kbJobs.createdBy, a.userId), inArray(kbJobs.status, active))).limit(10);
      for (const j of kb) out.push({ id: j.id, kind: "knowledge", title: j.name, detail: "Indexando fonte", status: j.status as "queued" | "running", href: `/conhecimento/${j.lib}`, startedAt: iso(j.at) });
      const vis = await tx.select({ id: visualJobs.id, kind: visualJobs.kind, status: visualJobs.status, at: visualJobs.createdAt, videoId: visualJobs.videoId, compositionId: visualJobs.compositionId }).from(visualJobs).where(and(eq(visualJobs.workspaceId, a.workspaceId), eq(visualJobs.createdBy, a.userId), inArray(visualJobs.status, active))).limit(10);
      const VK: Record<string, string> = { generate: "Gerando imagem", edit: "Editando imagem", render: "Renderizando composição", parallax: "Gerando parallax", video: "Renderizando vídeo" };
      for (const j of vis) out.push({ id: j.id, kind: "visual", title: VK[j.kind] ?? "Produção visual", detail: "Visual Production Studio", status: j.status as "queued" | "running", href: j.videoId ? `/visual/videos/${j.videoId}` : j.compositionId ? `/visual/composicoes/${j.compositionId}` : "/visual", startedAt: iso(j.at) });
      const vo = await tx.select({ id: voiceJobs.id, kind: voiceJobs.kind, pid: voiceJobs.voiceProjectId, status: voiceJobs.status, at: voiceJobs.createdAt, name: voiceProjects.name }).from(voiceJobs).innerJoin(voiceProjects, eq(voiceProjects.id, voiceJobs.voiceProjectId)).where(and(eq(voiceJobs.workspaceId, a.workspaceId), eq(voiceJobs.createdBy, a.userId), inArray(voiceJobs.status, active))).limit(10);
      for (const j of vo) out.push({ id: j.id, kind: "voice", title: j.name, detail: j.kind === "generate" ? "Gerando narração" : j.kind === "assemble" ? "Montando áudio" : j.kind === "transcribe" ? "Transcrevendo" : "Gerando narração completa", status: j.status as "queued" | "running", href: `/narracao/${j.pid}`, startedAt: iso(j.at) });
      const sh = await tx.select({ id: shortsJobs.id, sid: shortsJobs.shortId, step: shortsJobs.step, status: shortsJobs.status, at: shortsJobs.createdAt, name: shortsProjects.name }).from(shortsJobs).innerJoin(shortsProjects, eq(shortsProjects.id, shortsJobs.shortId)).where(and(eq(shortsJobs.workspaceId, a.workspaceId), eq(shortsJobs.createdBy, a.userId), inArray(shortsJobs.status, active))).limit(10);
      for (const j of sh) out.push({ id: j.id, kind: "shorts", title: j.name, detail: j.step || "Processando Short", status: j.status as "queued" | "running", href: `/shorts/${j.sid}`, startedAt: iso(j.at) });
      const sp = await tx.select({ id: spyJobs.id, ch: spyJobs.spyChannelId, status: spyJobs.status, at: spyJobs.createdAt, name: spyChannels.title }).from(spyJobs).innerJoin(spyChannels, eq(spyChannels.id, spyJobs.spyChannelId)).where(and(eq(spyJobs.workspaceId, a.workspaceId), eq(spyJobs.createdBy, a.userId), inArray(spyJobs.status, active))).limit(10);
      for (const j of sp) out.push({ id: j.id, kind: "spyseo", title: j.name, detail: "Coletando dados públicos", status: j.status as "queued" | "running", href: `/spyseo/${j.ch}`, startedAt: iso(j.at) });
      const yt = await tx.select({ id: ytaJobs.id, conn: ytaJobs.connectionId, status: ytaJobs.status, step: ytaJobs.step, at: ytaJobs.createdAt, name: ytaConnections.title }).from(ytaJobs).innerJoin(ytaConnections, eq(ytaConnections.id, ytaJobs.connectionId)).where(and(eq(ytaJobs.workspaceId, a.workspaceId), eq(ytaJobs.createdBy, a.userId), inArray(ytaJobs.status, active))).limit(10);
      for (const j of yt) out.push({ id: j.id, kind: "analytics", title: j.name, detail: j.step ? `Sincronizando: ${j.step}` : "Sincronizando métricas", status: j.status as "queued" | "running", href: `/metricas/${j.conn}`, startedAt: iso(j.at) });
      return out;
    });
    rows.sort((x, y) => (x.status === "awaiting_approval" ? -1 : 0) - (y.status === "awaiting_approval" ? -1 : 0) || y.startedAt.localeCompare(x.startedAt));
    return { items: rows.slice(0, 30), total: rows.length, awaitingApproval: rows.filter((r) => r.status === "awaiting_approval").length };
  }

  /* ---------- Painel inicial ---------- */

  async dashboard(a: Actor & { name: string }): Promise<HomeDashboardDTO> {
    const ws = this.d.workspace;
    const [home, ov, hires, teams, fileList, credits, owner] = await Promise.all([
      ws.home(a),
      ws.tasks.overview(a),
      this.d.marketplace.hires(a).catch(() => []),
      this.d.teams.list(a).catch(() => []),
      this.d.files.list(a, { view: "all", sort: "updated", dir: "desc", limit: 1, offset: 0 } as never).catch(() => ({ total: 0 })),
      this.d.credits(a).catch(() => null),
      this.d.isOwner(a.userId).catch(() => false),
    ]);
    const projectCount = await ws.projects.count(a);
    const h = Number(new Intl.DateTimeFormat("pt-BR", { hour: "numeric", hour12: false, timeZone: "America/Sao_Paulo" }).format(new Date()));
    const first = a.name.trim().split(/\s+/)[0] ?? "";
    return {
      greeting: `${h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite"}${first ? `, ${first}` : ""}`,
      counts: {
        projects: projectCount, openTasks: ov.counts.pending + ov.counts.inProgress, overdueTasks: ov.counts.overdue, agents: hires.filter((x) => x.status === "active").length,
        teams: teams.length, files: fileList.total, unreadNotifications: home.unreadNotifications,
      },
      recentProjects: home.recentProjects.map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, openTasks: p.counts.openTasks })),
      recentConversations: home.activeConversations.slice(0, 6).map((c) => ({ id: c.id, title: c.title, agentName: c.agent.name, project: c.project, updatedAt: c.updatedAt })),
      dueSoon: [...ov.overdue.map((t) => ({ t, overdue: true })), ...ov.upcoming.map((t) => ({ t, overdue: false }))].slice(0, 8).map(({ t, overdue }) => ({ id: t.id, title: t.title, dueDate: t.dueDate!, project: t.project, overdue })),
      credits: credits ? { balance: credits.balance, unlimited: owner } : null,
    };
  }

  /* ---------------- Primeiros passos ---------------- */

  async onboarding(a: Actor): Promise<OnboardingDTO> {
    const d = this.d;
    // Cada passo é concluído por um dado real da conta (sob RLS), nunca por um clique de "marcar feito".
    const exists = (q: (tx: Parameters<Parameters<typeof withUser>[2]>[0]) => Promise<unknown[]>) =>
      withUser(d.db, a.userId, async (tx) => (await q(tx)).length > 0).catch((e) => {
        d.log?.error({ err: (e as Error).message }, "onboarding: consulta falhou");
        return false;
      });
    const ws = a.workspaceId;
    const [channel, project, agent, conversation, analytics, knowledge, telegram] = await Promise.all([
      exists((tx) => tx.select({ id: channels.id }).from(channels).where(eq(channels.workspaceId, ws)).limit(1)),
      d.workspace.projects.count(a).then((n) => n > 0).catch(() => false),
      exists((tx) => tx.select({ id: agentHires.id }).from(agentHires).where(and(eq(agentHires.workspaceId, ws), eq(agentHires.status, "active"))).limit(1)),
      exists((tx) => tx.select({ id: agentConversations.id }).from(agentConversations).where(eq(agentConversations.workspaceId, ws)).limit(1)),
      exists((tx) => tx.select({ id: ytaConnections.id }).from(ytaConnections).where(and(eq(ytaConnections.workspaceId, ws), eq(ytaConnections.status, "active"))).limit(1)),
      exists((tx) => tx.select({ id: kbLibraries.id }).from(kbLibraries).where(eq(kbLibraries.workspaceId, ws)).limit(1)),
      exists((tx) => tx.select({ id: telegramLinks.id }).from(telegramLinks).where(and(eq(telegramLinks.userId, a.userId), isNull(telegramLinks.revokedAt))).limit(1)),
    ]);
    const cfg = d.configured ?? { analytics: false, telegram: false };
    const steps: OnboardingDTO["steps"] = [
      { id: "channel", done: channel, optional: false, available: true },
      { id: "project", done: project, optional: false, available: true },
      { id: "agent", done: agent, optional: false, available: true },
      { id: "conversation", done: conversation, optional: false, available: true },
      { id: "analytics", done: analytics, optional: true, available: cfg.analytics },
      { id: "knowledge", done: knowledge, optional: true, available: true },
      { id: "telegram", done: telegram, optional: true, available: cfg.telegram },
    ];
    const required = steps.filter((x) => !x.optional);
    return { steps, completed: required.filter((x) => x.done).length, required: required.length };
  }
}

/* ---------------- Rotas ---------------- */

export function registerNavigationRoutes(app: FastifyInstance, deps: { service: NavigationService; getSession: (req: FastifyRequest) => Session }) {
  const s = deps.service;
  const handle =
    <T>(fn: (req: FastifyRequest, a: Session) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        return await fn(req, deps.getSession(req));
      } catch (e) {
        if (e instanceof ZodError) return reply.code(400).send({ error: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos.", issues: e.issues });
        throw e;
      }
    };
  app.get("/nav/search", handle((r, a) => s.search(a, GlobalSearchQuery.parse(r.query ?? {}))));
  app.get("/nav/activities", handle((_r, a) => s.activities(a)));
  app.get("/nav/dashboard", handle((_r, a) => s.dashboard(a)));
  app.get("/nav/onboarding", handle((_r, a) => s.onboarding(a)));
  app.get("/preferences", handle((_r, a) => s.preferences(a)));
  app.put("/preferences", handle((r, a) => s.savePreferences(a, UserPreferencesPatch.parse(r.body ?? {}))));
  app.post("/preferences/visit", handle((r, a) => s.visit(a, VisitModuleInput.parse(r.body ?? {}).slug)));
}
