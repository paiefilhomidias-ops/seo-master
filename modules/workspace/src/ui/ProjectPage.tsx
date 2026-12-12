"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ActionMenu, Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, TabPanel, Tabs, apiRequest, cn, errorMessage, usePageMeta, type Crumb } from "@seo-master/ui";
import { Archive, ArchiveRestore, Bot, Copy, History, Plus, Sigma, Sparkles, Trash2, Users } from "@seo-master/ui/icons";
import type { HireSummaryDTO, ProjectDetailDTO } from "@seo-master/contracts";
import { useAnalysis, useConversation, useConversations, useHistory, useProject, useTasks, useTeamsList, useWsMutation, wsApi } from "./api";
import { ProjectFields, toProjectInput, type ProjectForm } from "./ConversationDialogs";
import { ConversationView } from "./ConversationView";
import { FilesPanel } from "./FilesPanel";
import { CalendarView, TasksPanel } from "./TasksPanel";
import { Checkbox, NativeSelect, PRIORITY, SIGMA_STATUS, fmtDate, fmtDay, type LinkComp } from "./shared";

export type ProjectTab = "visao" | "chats" | "agentes" | "equipes" | "arquivos" | "tarefas" | "calendario" | "historico" | "configuracoes";
const TABS: { id: ProjectTab; label: string }[] = [
  { id: "visao", label: "Visão geral" },
  { id: "chats", label: "Chats" },
  { id: "agentes", label: "Agentes" },
  { id: "equipes", label: "Equipes" },
  { id: "arquivos", label: "Arquivos" },
  { id: "tarefas", label: "Tarefas" },
  { id: "calendario", label: "Calendário" },
  { id: "historico", label: "Histórico" },
  { id: "configuracoes", label: "Configurações" },
];
export const PROJECT_TABS = TABS.map((t) => t.id);

/** Espaço do projeto: todas as áreas sob o mesmo cabeçalho, sem perder o contexto ao navegar. */
export function ProjectPage({ projectId, tab, conversationId, Link, onNavigate }: { projectId: string; tab: ProjectTab; conversationId: string | null; Link: LinkComp; onNavigate: (href: string) => void }) {
  const project = useProject(projectId);
  const base = `/projetos/${projectId}`;
  const go = (t: ProjectTab, extra = "") => onNavigate(`${base}?tab=${t}${extra}`);
  // Trilha no cabeçalho global: Projetos › Projeto › Área › Conversa (agente).
  const conv = useConversation(tab === "chats" ? conversationId : null);
  const tabLabel = TABS.find((t) => t.id === tab)?.label ?? "";
  const crumbs: Crumb[] | null = project.data
    ? [
        { label: "Projetos", href: "/projetos" },
        { label: project.data.name, href: base },
        ...(tab === "visao" ? [] : [{ label: tabLabel, href: conv.data ? `${base}?tab=${tab}` : undefined }]),
        ...(conv.data ? [{ label: `${conv.data.title} · ${conv.data.agent.name}` }] : []),
      ]
    : null;
  usePageMeta(crumbs ? { title: project.data!.name, breadcrumbs: crumbs } : null);
  useEffect(() => {
    void document.getElementById(`tab-${tab}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);
  if (project.isLoading) return <LoadingState label="Carregando projeto…" />;
  if (project.isError) return <div className="p-8"><ErrorState title="Projeto não encontrado" description={errorMessage(project.error)} onRetry={() => onNavigate("/projetos")} /></div>;
  const p = project.data!;
  const chat = tab === "chats";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line px-4 pt-4 sm:px-8">
        <div className="mx-auto w-full max-w-6xl">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <Link href="/projetos" className="text-xs text-fg-subtle hover:text-fg">← Projetos</Link>
            <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight">{p.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              {p.archived && <Badge tone="warning">Arquivado</Badge>}
              {p.category && <Badge tone="outline">{p.category}</Badge>}
              {p.channel && <Badge tone="neutral">{p.channel.name}</Badge>}
              {p.tags.map((t) => <Badge key={t} tone="neutral">#{t}</Badge>)}
              {p.dueDate && <span className="text-fg-subtle">Prazo {fmtDay(p.dueDate)}</span>}
            </div>
          </div>
          <ProjectActions p={p} onNavigate={onNavigate} />
        </div>
        <Tabs className="mt-3 px-0" items={TABS.map((t) => ({ ...t, badge: t.id === "chats" && p.counts.conversations ? <Badge tone="neutral">{p.counts.conversations}</Badge> : t.id === "tarefas" && p.counts.openTasks ? <Badge tone="neutral">{p.counts.openTasks}</Badge> : undefined }))} value={tab} onChange={(id) => go(id as ProjectTab)} />
        </div>
      </header>
      {p.archived && !chat && <InlineAlert tone="warning" className="mx-4 mt-4 sm:mx-8">Projeto arquivado: consulta liberada, alterações bloqueadas. Restaure-o em Configurações ou no menu de ações.</InlineAlert>}
      <TabPanel id={tab} className={cn("min-h-0 flex-1", chat ? "flex flex-col" : "overflow-y-auto")}>
        {chat ? (
          <ConversationView projectId={projectId} conversationId={conversationId} onOpen={(id) => go("chats", id ? `&c=${id}` : "")} onOpenProject={(pid) => onNavigate(`/projetos/${pid}`)} />
        ) : (
          <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8">
            {tab === "visao" && <Overview p={p} Link={Link} go={go} />}
            {tab === "agentes" && <AgentsTab p={p} Link={Link} />}
            {tab === "equipes" && <TeamsTab p={p} Link={Link} />}
            {tab === "arquivos" && <FilesPanel projectId={projectId} Link={Link} />}
            {tab === "tarefas" && <TasksPanel projectId={projectId} Link={Link} />}
            {tab === "calendario" && <CalendarView projectId={projectId} Link={Link} />}
            {tab === "historico" && <HistoryTab projectId={projectId} />}
            {tab === "configuracoes" && <SettingsTab p={p} onNavigate={onNavigate} />}
          </div>
        )}
      </TabPanel>
    </div>
  );
}

function ProjectActions({ p, onNavigate }: { p: ProjectDetailDTO; onNavigate: (h: string) => void }) {
  const dup = useWsMutation(() => wsApi.duplicate(p.id));
  const arch = useWsMutation((a: boolean) => wsApi.archive(p.id, a));
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" leftIcon={<Sigma size={14} />} onClick={() => onNavigate(`/sigma/${p.id}`)}>Coordenar com o Sigma</Button>
        <ActionMenu
          label="Ações do projeto"
          items={[
            { label: "Duplicar", icon: <Copy size={15} />, onSelect: () => dup.mutate(undefined, { onSuccess: (r) => onNavigate(`/projetos/${r.id}`), onError: (e) => setErr(errorMessage(e)) }) },
            p.archived
              ? { label: "Restaurar", icon: <ArchiveRestore size={15} />, onSelect: () => arch.mutate(false, { onError: (e) => setErr(errorMessage(e)) }) }
              : { label: "Arquivar", icon: <Archive size={15} />, onSelect: () => arch.mutate(true, { onError: (e) => setErr(errorMessage(e)) }) },
            { label: "Excluir…", icon: <Trash2 size={15} />, danger: true, onSelect: () => onNavigate(`/projetos/${p.id}?tab=configuracoes#excluir`) },
          ]}
        />
      </div>
      {(err || dup.isPending) && <span className="text-xs text-fg-subtle">{dup.isPending ? "Duplicando…" : err}</span>}
    </div>
  );
}

/* ---------------- Visão geral ---------------- */

function Stat({ label, value, onClick }: { label: string; value: number | string; onClick?: () => void }) {
  return (
    <Card padding="md" variant={onClick ? "interactive" : undefined} onClick={onClick} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={(e) => onClick && e.key === "Enter" && onClick()} className="flex flex-col gap-1">
      <span className="text-xs text-fg-subtle">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{value}</span>
    </Card>
  );
}

function Overview({ p, Link, go }: { p: ProjectDetailDTO; Link: LinkComp; go: (t: ProjectTab, extra?: string) => void }) {
  const convs = useConversations({ projectId: p.id });
  const tasks = useTasks({ projectId: p.id, status: "open" });
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Stat label="Conversas" value={p.counts.conversations} onClick={() => go("chats")} />
        <Stat label="Arquivos" value={p.counts.files} onClick={() => go("arquivos")} />
        <Stat label="Tarefas abertas" value={p.counts.openTasks} onClick={() => go("tarefas")} />
        <Stat label="Agentes" value={p.counts.agents} onClick={() => go("agentes")} />
        <Stat label="Equipes" value={p.counts.teams} onClick={() => go("equipes")} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card padding="md">
          <h2 className="text-sm font-medium">Sobre o projeto</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm text-fg-muted">{p.description || "Sem descrição. Adicione em Configurações."}</p>
          {p.objectives.length > 0 && (
            <>
              <h3 className="mt-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">Objetivos</h3>
              <ul className="mt-1 list-disc pl-5 text-sm">{p.objectives.map((o) => <li key={o}>{o}</li>)}</ul>
            </>
          )}
          <p className="mt-3 text-xs text-fg-subtle">Coordenação pelo Sigma: {SIGMA_STATUS[p.sigmaStatus]} · criado em {fmtDate(p.createdAt)}</p>
        </Card>
        <SigmaAnalysis p={p} go={go} />
        <Card padding="md">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium">Conversas recentes</h2>
            <Button variant="ghost" size="sm" leftIcon={<Plus size={14} />} onClick={() => go("chats")}>Novo chat</Button>
          </div>
          <ul className="mt-2 flex flex-col gap-1.5 text-sm">
            {(convs.data ?? []).slice(0, 5).map((c) => (
              <li key={c.id}><Link href={`/projetos/${p.id}?tab=chats&c=${c.id}`} className="flex justify-between gap-2 hover:text-fg"><span className="truncate">{c.title}</span><span className="shrink-0 text-xs text-fg-subtle">{c.agent.name}</span></Link></li>
            ))}
            {convs.data?.length === 0 && <li className="text-fg-subtle">Nenhuma conversa ainda.</li>}
          </ul>
        </Card>
        <Card padding="md">
          <h2 className="text-sm font-medium">Próximas tarefas</h2>
          <ul className="mt-2 flex flex-col gap-1.5 text-sm">
            {(tasks.data ?? []).slice(0, 6).map((t) => (
              <li key={t.id} className="flex justify-between gap-2"><span className="truncate">{t.title}</span><span className={cn("shrink-0 text-xs", t.overdue ? "text-warning" : "text-fg-subtle")}>{t.dueDate ? fmtDay(t.dueDate) : "sem prazo"}</span></li>
            ))}
            {tasks.data?.length === 0 && <li className="text-fg-subtle">Nenhuma tarefa aberta.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}

/** O Sigma analisa o projeto e recomenda tarefas, agentes e equipes reais. */
function SigmaAnalysis({ p, go }: { p: ProjectDetailDTO; go: (t: ProjectTab) => void }) {
  const last = useAnalysis(p.id);
  const run = useWsMutation(() => wsApi.analyze(p.id));
  const addTask = useWsMutation((t: { title: string; description: string; priority: "high" | "medium" | "low"; agentSlug: string | null }) =>
    wsApi.createTask({ projectId: p.id, ...t, dueDate: null, dueTime: null, conversationId: null, fileIds: [] }),
  );
  const authorize = useWsMutation((hireId: string) => wsApi.authorize(p.id, hireId));
  const attach = useWsMutation((teamId: string) => wsApi.attachTeam(p.id, teamId));
  const [added, setAdded] = useState<Set<string>>(new Set());
  const a = run.data ?? last.data;
  const err = run.error ?? addTask.error ?? authorize.error ?? attach.error;
  return (
    <Card padding="md" className="flex flex-col gap-2" data-testid="sigma-analysis">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-medium"><Sigma size={15} /> Análise do Sigma</h2>
        <Button variant="outline" size="sm" leftIcon={<Sparkles size={14} />} loading={run.isPending} disabled={p.archived} onClick={() => run.mutate()}>{a ? "Analisar de novo" : "Analisar projeto"}</Button>
      </div>
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      {!a ? (
        <p className="text-sm text-fg-subtle">O Sigma lê os dados, tarefas e arquivos do projeto e indica as próximas tarefas e quais agentes ou equipes podem contribuir. Usa IA e consome créditos.</p>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-fg-muted">{a.summary}</p>
          {a.suggestedTasks.length > 0 && (
            <div>
              <h3 className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Tarefas sugeridas</h3>
              <ul className="mt-1 flex flex-col gap-1.5">
                {a.suggestedTasks.map((t) => (
                  <li key={t.title} className="flex items-start gap-2">
                    <span className="min-w-0 flex-1">{t.title}<span className="block text-xs text-fg-subtle">{PRIORITY[t.priority]}{t.agentName ? ` · ${t.agentName}` : ""}</span></span>
                    <Button variant="ghost" size="sm" disabled={added.has(t.title) || p.archived} onClick={() => addTask.mutate({ title: t.title, description: t.description, priority: t.priority, agentSlug: p.agents.some((x) => x.slug === t.agentSlug) ? t.agentSlug : null }, { onSuccess: () => setAdded(new Set([...added, t.title])) })}>
                      {added.has(t.title) ? "Criada" : "Criar tarefa"}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {a.recommendedAgents.length > 0 && (
            <div>
              <h3 className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Agentes recomendados</h3>
              <ul className="mt-1 flex flex-col gap-1.5">
                {a.recommendedAgents.map((r) => (
                  <li key={r.agentSlug} className="flex items-start gap-2">
                    <span className="min-w-0 flex-1">{r.name}<span className="block text-xs text-fg-subtle">{r.reason}</span></span>
                    {r.authorized ? <Badge tone="success">Autorizado</Badge> : r.hireId ? <Button variant="ghost" size="sm" disabled={p.archived} onClick={() => authorize.mutate(r.hireId!)}>Autorizar</Button> : <a href={`/agentes/marketplace/${r.agentSlug}`} className="text-xs text-fg-subtle underline-offset-2 hover:underline">Contratar</a>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {a.recommendedTeams.length > 0 && (
            <div>
              <h3 className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Equipes recomendadas</h3>
              <ul className="mt-1 flex flex-col gap-1.5">
                {a.recommendedTeams.map((t) => (
                  <li key={t.teamId} className="flex items-start gap-2">
                    <span className="min-w-0 flex-1">{t.name}<span className="block text-xs text-fg-subtle">{t.reason}</span></span>
                    {t.attached ? <Badge tone="success">Associada</Badge> : <Button variant="ghost" size="sm" disabled={p.archived} onClick={() => attach.mutate(t.teamId)}>Associar</Button>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {a.risks.length > 0 && <p className="text-xs text-fg-subtle">Riscos: {a.risks.join(" · ")}</p>}
          <p className="text-xs text-fg-subtle">Analisado em {fmtDate(a.createdAt)}. <button type="button" className="underline-offset-2 hover:underline" onClick={() => go("tarefas")}>Ver tarefas</button></p>
        </div>
      )}
    </Card>
  );
}

/* ---------------- Agentes e equipes ---------------- */

function AgentsTab({ p, Link }: { p: ProjectDetailDTO; Link: LinkComp }) {
  const hires = useQuery({ queryKey: ["agents", "hires"], queryFn: () => apiRequest<HireSummaryDTO[]>("/agents/hires") });
  const add = useWsMutation((hireId: string) => wsApi.authorize(p.id, hireId));
  const remove = useWsMutation((hireId: string) => wsApi.deauthorize(p.id, hireId));
  const authorized = new Set(p.agents.map((a) => a.hireId));
  const others = (hires.data ?? []).filter((h) => h.status === "active" && !authorized.has(h.hireId));
  const err = add.error ?? remove.error;
  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-3xl text-sm text-fg-muted">Somente agentes autorizados podem acessar o contexto deste projeto (dados, decisões, arquivos compartilhados) — nas conversas do projeto, nas tarefas e no Sigma.</p>
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      <section>
        <h2 className="mb-2 text-sm font-medium">Autorizados no projeto</h2>
        {p.agents.length === 0 ? <EmptyState icon={<Bot size={20} />} title="Nenhum agente autorizado" description="Autorize abaixo os agentes contratados que devem trabalhar neste projeto." /> : (
          <ul className="grid gap-2 sm:grid-cols-2" aria-label="Agentes autorizados">
            {p.agents.map((a) => (
              <li key={a.hireId}>
                <Card padding="md" className="flex items-center gap-3">
                  <div className="min-w-0 flex-1"><p className="font-medium">{a.name}</p><p className="truncate text-xs text-fg-subtle">{a.role}</p></div>
                  <Button variant="ghost" size="sm" disabled={p.archived} loading={remove.isPending && remove.variables === a.hireId} onClick={() => remove.mutate(a.hireId)}>Remover</Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-medium">Contratados, ainda não autorizados</h2>
        {others.length === 0 ? <p className="text-sm text-fg-subtle">Todos os agentes ativos já estão autorizados. <Link href="/agentes/marketplace" className="underline-offset-2 hover:underline">Contratar mais agentes</Link></p> : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {others.map((h) => (
              <li key={h.hireId}>
                <Card padding="md" className="flex items-center gap-3">
                  <div className="min-w-0 flex-1"><p className="font-medium">{h.agent.name}</p><p className="truncate text-xs text-fg-subtle">{h.agent.role}</p></div>
                  <Button variant="secondary" size="sm" disabled={p.archived} loading={add.isPending && add.variables === h.hireId} onClick={() => add.mutate(h.hireId)}>Autorizar</Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function TeamsTab({ p, Link }: { p: ProjectDetailDTO; Link: LinkComp }) {
  const teams = useTeamsList();
  const attach = useWsMutation((id: string) => wsApi.attachTeam(p.id, id));
  const detach = useWsMutation((id: string) => wsApi.detachTeam(p.id, id));
  const attached = new Set(p.teams.map((t) => t.id));
  const available = (teams.data ?? []).filter((t) => t.status === "active" && !attached.has(t.id));
  const err = attach.error ?? detach.error;
  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-3xl text-sm text-fg-muted">Equipes associadas trabalham no projeto coordenadas pelo Sigma; seus membros são autorizados automaticamente.</p>
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      <section>
        <h2 className="mb-2 text-sm font-medium">Equipes do projeto</h2>
        {p.teams.length === 0 ? <EmptyState icon={<Users size={20} />} title="Nenhuma equipe associada" description="Associe uma equipe abaixo ou crie uma em Equipes." /> : (
          <ul className="grid gap-2 sm:grid-cols-2" aria-label="Equipes do projeto">
            {p.teams.map((t) => (
              <li key={t.id}>
                <Card padding="md" className="flex items-center gap-3">
                  <div className="min-w-0 flex-1"><Link href={`/equipes/${t.id}`} className="font-medium hover:underline">{t.name}</Link><p className="truncate text-xs text-fg-subtle">{t.members.join(", ")}</p></div>
                  <Button variant="ghost" size="sm" disabled={p.archived} loading={detach.isPending && detach.variables === t.id} onClick={() => detach.mutate(t.id)}>Desassociar</Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-medium">Equipes disponíveis</h2>
        {available.length === 0 ? <p className="text-sm text-fg-subtle">Nenhuma outra equipe ativa. <Link href="/equipes/nova" className="underline-offset-2 hover:underline">Criar equipe</Link></p> : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {available.map((t) => (
              <li key={t.id}>
                <Card padding="md" className="flex items-center gap-3">
                  <div className="min-w-0 flex-1"><p className="font-medium">{t.name}</p><p className="truncate text-xs text-fg-subtle">{t.members.map((m) => m.agentSlug).length} membro(s)</p></div>
                  <Button variant="secondary" size="sm" disabled={p.archived} loading={attach.isPending && attach.variables === t.id} onClick={() => attach.mutate(t.id)}>Associar</Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* ---------------- Histórico ---------------- */

export function HistoryTab({ projectId }: { projectId: string | null }) {
  const hist = useHistory(projectId);
  const [older, setOlder] = useState<NonNullable<typeof hist.data>>([]);
  const [more, setMore] = useState(true);
  const load = useWsMutation((before: number) => wsApi.history(projectId, before));
  const rows = [...(hist.data ?? []), ...older];
  if (hist.isLoading) return <LoadingState />;
  if (hist.isError) return <ErrorState description={errorMessage(hist.error)} onRetry={() => void hist.refetch()} />;
  if (!rows.length) return <EmptyState icon={<History size={20} />} title="Nenhuma atividade ainda" description="Alterações, conversas vinculadas, arquivos, tarefas e o trabalho do Sigma e dos agentes aparecem aqui." />;
  return (
    <section>
      <ol className="flex flex-col gap-3 border-l border-line pl-4" aria-label="Histórico de atividades">
        {rows.map((r) => (
          <li key={r.id} className="text-sm">
            <span className="text-fg">{r.summary}</span>
            <span className="block text-xs text-fg-subtle">{r.actorName}{!projectId && r.project ? ` · ${r.project.name}` : ""} · {fmtDate(r.createdAt)}</span>
          </li>
        ))}
      </ol>
      {more && rows.length >= 50 && (
        <Button variant="ghost" size="sm" className="mt-3" loading={load.isPending} onClick={() => load.mutate(rows.at(-1)!.seq, { onSuccess: (r) => { setOlder([...older, ...r]); setMore(r.length === 50); } })}>Carregar mais</Button>
      )}
    </section>
  );
}

/* ---------------- Configurações (salvamento automático) ---------------- */

function SettingsTab({ p, onNavigate }: { p: ProjectDetailDTO; onNavigate: (h: string) => void }) {
  const initial: ProjectForm = { name: p.name, description: p.description, objectives: p.objectives.join("\n"), category: p.category ?? "", tags: p.tags.join(", "), channelId: p.channel?.id ?? "", dueDate: p.dueDate ?? "" };
  const [form, setForm] = useState<ProjectForm>(initial);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const save = useWsMutation((f: ProjectForm) => wsApi.updateProject(p.id, toProjectInput(f)));
  const prefs = useWsMutation((x: ProjectDetailDTO["preferences"]) => wsApi.updateProject(p.id, { preferences: x }));
  const models = useQuery({ queryKey: ["workspace", "models"], queryFn: wsApi.models });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (form.name.trim().length < 2 || p.archived) return;
    setState("saving");
    const t = setTimeout(() => save.mutate(form, { onSuccess: () => { setState("saved"); setErr(null); }, onError: (e) => { setState("error"); setErr(errorMessage(e)); } }), 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const remove = useWsMutation(() => wsApi.removeProject(p.id, typed));
  const arch = useWsMutation((a: boolean) => wsApi.archive(p.id, a));
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-medium">Dados do projeto</h2>
          <span className="text-xs text-fg-subtle" role="status">{state === "saving" ? "Salvando…" : state === "saved" ? "Alterações salvas" : state === "error" ? "Não foi possível salvar" : "Salvamento automático"}</span>
        </div>
        {p.archived && <InlineAlert tone="warning" className="mb-3">Restaure o projeto para editar.</InlineAlert>}
        <fieldset disabled={p.archived}><ProjectFields form={form} set={setForm} idPrefix="ps" /></fieldset>
        {err && <InlineAlert className="mt-3">{err}</InlineAlert>}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium">IA neste projeto</h2>
        <Checkbox id="pref-assistant" checked={p.preferences.aiContext.assistant} onChange={(v) => prefs.mutate({ ...p.preferences, aiContext: { ...p.preferences.aiContext, assistant: v } })} label="O Assistente pode ler o contexto do projeto nas conversas do projeto" />
        <Checkbox id="pref-sigma" checked={p.preferences.aiContext.sigma} onChange={(v) => prefs.mutate({ ...p.preferences, aiContext: { ...p.preferences.aiContext, sigma: v } })} label="O Sigma pode ler o contexto do projeto nas conversas do projeto" />
        <Field id="pref-model" label="Modelo padrão das novas conversas">
          <NativeSelect id="pref-model" value={p.preferences.defaultModel ?? ""} onChange={(e) => prefs.mutate({ ...p.preferences, defaultModel: e.target.value || null })}>
            <option value="">Padrão da plataforma</option>
            {(models.data ?? []).filter((m) => m.available).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </NativeSelect>
        </Field>
        <p className="text-xs text-fg-subtle">Agentes contratados só recebem o contexto quando estão autorizados na aba Agentes.</p>
        {prefs.isError && <InlineAlert>{errorMessage(prefs.error)}</InlineAlert>}
      </section>
      <section id="excluir" className="flex flex-col gap-3 rounded-lg border border-brand-line p-4">
        <h2 className="text-sm font-medium">Arquivar ou excluir</h2>
        <p className="text-sm text-fg-muted">Arquivar esconde o projeto das listas e bloqueia alterações, mantendo tudo. Excluir é definitivo: conversas voltam ao AI Workspace e os arquivos continuam na biblioteca do workspace; tarefas, histórico e o plano do Sigma são apagados.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={arch.isPending} onClick={() => arch.mutate(!p.archived)}>{p.archived ? "Restaurar projeto" : "Arquivar projeto"}</Button>
          <Button variant="danger" onClick={() => setConfirm(true)}>Excluir projeto…</Button>
        </div>
        {arch.isError && <InlineAlert>{errorMessage(arch.error)}</InlineAlert>}
      </section>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Excluir projeto definitivamente?"
        description={`Digite “${p.name}” para confirmar.`}
        footer={<><Button variant="ghost" onClick={() => setConfirm(false)}>Cancelar</Button><Button variant="danger" loading={remove.isPending} disabled={typed !== p.name} onClick={() => remove.mutate(undefined, { onSuccess: () => onNavigate("/projetos") })}>Excluir</Button></>}
      >
        <Field id="confirm-name" label="Nome do projeto"><Input id="confirm-name" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
        {remove.isError && <InlineAlert className="mt-3">{errorMessage(remove.error)}</InlineAlert>}
      </Dialog>
    </div>
  );
}

