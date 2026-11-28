"use client";
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, InlineAlert, LoadingState, Select, Tabs, cn, errorMessage } from "@seo-master/ui";
import { AlertTriangle, Archive, ArchiveRestore, ArrowRight, Copy, Crown, ExternalLink, Link2, MessageSquare, Pause, Play, Plus, Unlink, Users, Workflow } from "@seo-master/ui/icons";
import { AgentIcon } from "@seo-master/module-agents/ui";
import { PROJECT_STATUS, TASK_STATUS, fmtTokens, useSigmaProjects } from "@seo-master/module-sigma/ui";
import { AGENT_STATE } from "@seo-master/module-canvas/ui";
import type { TeamDetailDTO, TeamSummaryDTO, TeamTaskDTO } from "@seo-master/contracts";
import { teamKeys, teamsApi, useTeam, useTeamLive, useTeams, type MemberDraft, type TeamSettings } from "./api";
import { COORDINATION, MembersEditor, SettingsFields, TeamBadge } from "./TeamForm";

export type LinkComp = ComponentType<{ href: string; className?: string; children: ReactNode; "aria-current"?: "page" }>;

const STATUS: Record<TeamSummaryDTO["status"], { label: string; tone: "success" | "outline" | "warning" }> = {
  active: { label: "Ativa", tone: "success" },
  paused: { label: "Pausada", tone: "warning" },
  archived: { label: "Arquivada", tone: "outline" },
};
const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div>
      <div className="flex justify-between text-xs text-fg-subtle">
        <span>{label}</span>
        <span>{done}/{total}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-ink-600" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-success" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/* =====================================================================
 * Lista de equipes
 * ===================================================================== */

export function TeamsHome({ onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const q = useTeams();
  const [filter, setFilter] = useState<"active" | "paused" | "archived">("active");
  const list = (q.data ?? []).filter((t) => t.status === filter);
  const count = (s: string) => (q.data ?? []).filter((t) => t.status === s).length;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Equipes</h1>
          <p className="max-w-2xl text-fg-muted">Reúna agentes do Marketplace e do AI Agent Studio em equipes com líder e responsabilidades. O Sigma coordena o trabalho em cada projeto associado.</p>
        </div>
        <Button variant="primary" leftIcon={<Plus size={16} />} onClick={() => onNavigate("/equipes/nova")}>Nova equipe</Button>
      </header>
      <Tabs
        className="mt-6 px-0"
        items={[
          { id: "active", label: "Ativas", badge: count("active") ? <Badge tone="outline">{count("active")}</Badge> : undefined },
          { id: "paused", label: "Pausadas", badge: count("paused") ? <Badge tone="outline">{count("paused")}</Badge> : undefined },
          { id: "archived", label: "Arquivadas" },
        ]}
        value={filter}
        onChange={(v) => setFilter(v as typeof filter)}
      />
      <div className="mt-6">
        {q.isLoading ? (
          <LoadingState />
        ) : q.isError ? (
          <ErrorState description={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        ) : !list.length ? (
          <EmptyState
            icon={<Users size={20} />}
            title={filter === "active" ? "Nenhuma equipe ativa" : filter === "paused" ? "Nenhuma equipe pausada" : "Nenhuma equipe arquivada"}
            description={filter === "active" ? "Crie uma equipe e associe-a a um projeto do Sigma." : undefined}
            action={filter === "active" ? <Button onClick={() => onNavigate("/equipes/nova")}>Criar equipe</Button> : undefined}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((t) => (
              <Card key={t.id} variant="interactive" padding="md" role="link" tabIndex={0} onClick={() => onNavigate(`/equipes/${t.id}`)} onKeyDown={(e) => e.key === "Enter" && onNavigate(`/equipes/${t.id}`)} className="flex flex-col gap-3" data-testid={`team-card-${t.id}`}>
                <div className="flex items-start gap-3">
                  <TeamBadge icon={t.icon} color={t.color} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{t.name}</div>
                    <div className="flex flex-wrap gap-1 pt-1">
                      <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>
                      <Badge tone="outline">{t.scope === "exclusive" ? `Exclusiva${t.projectName ? ` · ${t.projectName}` : ""}` : "Compartilhada"}</Badge>
                    </div>
                  </div>
                </div>
                {t.objective && <p className="line-clamp-2 text-sm text-fg-muted">{t.objective}</p>}
                <div className="flex items-center gap-1">
                  {t.members.slice(0, 6).map((m) => (
                    <span key={m.agentSlug} title={m.name + (t.leaderSlug === m.agentSlug ? " (líder)" : "")} className={cn("rounded-full", t.leaderSlug === m.agentSlug && "ring-2 ring-brand-line")}>
                      <AgentIcon name={m.icon} size={28} />
                    </span>
                  ))}
                  {t.members.length > 6 && <span className="text-xs text-fg-subtle">+{t.members.length - 6}</span>}
                  <span className="ml-auto text-xs text-fg-subtle">{t.projects} projeto(s)</span>
                </div>
                {t.progress.total > 0 && <Progress done={t.progress.done} total={t.progress.total} label="Tarefas da equipe" />}
                {t.attention > 0 && (
                  <span className="flex items-center gap-1 text-xs text-warning"><AlertTriangle size={12} /> {t.attention} item(ns) aguardando você</span>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* =====================================================================
 * Nova equipe
 * ===================================================================== */

const EMPTY: TeamSettings = { name: "", description: "", objective: "", norms: "", color: "neutral", icon: "Users", scope: "shared", projectId: null, leaderSlug: null, coordination: "approve_plan" };

export function NewTeamPage({ Link, onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const qc = useQueryClient();
  const [settings, setSettings] = useState<TeamSettings>(EMPTY);
  const [members, setMembers] = useState<MemberDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const invalid = settings.name.trim().length < 2 || (settings.scope === "exclusive" && !settings.projectId);
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-8 sm:py-8">
      <Link href="/equipes" className="text-xs text-fg-subtle hover:text-fg">← Equipes</Link>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">Nova equipe</h1>
      <section className="mt-6 rounded-xl border border-line bg-ink-900 p-5">
        <SettingsFields value={settings} onChange={setSettings} />
      </section>
      <section className="mt-6 rounded-xl border border-line bg-ink-900 p-5">
        <h2 className="mb-4 text-lg font-semibold">Agentes</h2>
        <MembersEditor members={members} leaderSlug={settings.leaderSlug} objective={settings.objective} teamName={settings.name} onChange={(m, l) => { setMembers(m); setSettings((s) => ({ ...s, leaderSlug: l })); }} />
      </section>
      {error && <InlineAlert className="mt-4">{error}</InlineAlert>}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onNavigate("/equipes")}>Cancelar</Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={invalid}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const t = await teamsApi.create({ ...settings, name: settings.name.trim(), members });
              await qc.invalidateQueries({ queryKey: teamKeys.list });
              onNavigate(`/equipes/${t.id}`);
            } catch (e) {
              setError(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Criar equipe
        </Button>
      </div>
    </div>
  );
}

/* =====================================================================
 * Detalhe da equipe
 * ===================================================================== */

const TASK_GROUPS: { id: string; label: string; match: (t: TeamTaskDTO) => boolean }[] = [
  { id: "attention", label: "Precisam de você", match: (t) => ["needs_user", "failed", "blocked", "awaiting_approval"].includes(t.status) },
  { id: "running", label: "Em execução", match: (t) => t.status === "running" || t.status === "reviewing" },
  { id: "waiting", label: "Aguardando", match: (t) => t.status === "pending" || t.status === "queued" },
  { id: "done", label: "Concluídas", match: (t) => t.status === "done" || t.status === "skipped" },
];

export function TeamDetailPage({ teamId, Link, onNavigate }: { teamId: string; Link: LinkComp; onNavigate: (href: string) => void }) {
  const qc = useQueryClient();
  const q = useTeam(teamId);
  const [tab, setTab] = useState("overview");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<"archive" | "pause" | null>(null);
  const t = q.data;
  useTeamLive(teamId, t?.linkedProjects.map((p) => p.projectId) ?? []);

  const run = async (label: string, fn: () => Promise<TeamDetailDTO>, ok?: string) => {
    setBusy(label);
    setMsg(null);
    try {
      const r = await fn();
      qc.setQueryData(teamKeys.detail(r.id), r);
      await qc.invalidateQueries({ queryKey: teamKeys.list, exact: true });
      if (ok) setMsg({ tone: "success", text: ok });
      return r;
    } catch (e) {
      setMsg({ tone: "danger", text: errorMessage(e) });
      return null;
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading) return <LoadingState className="h-full" />;
  if (q.isError || !t) return <ErrorState className="m-8" description={errorMessage(q.error)} onRetry={() => void q.refetch()} />;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8" data-testid="team-detail">
      <Link href="/equipes" className="text-xs text-fg-subtle hover:text-fg">← Equipes</Link>
      <header className="mt-2 flex flex-col gap-4 md:flex-row md:items-start">
        <TeamBadge icon={t.icon} color={t.color} size={56} />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>
            <Badge tone="outline">{t.scope === "exclusive" ? `Exclusiva${t.projectName ? ` · ${t.projectName}` : ""}` : "Compartilhada"}</Badge>
            <Badge tone="outline">Coordenação: {COORDINATION[t.coordination].label}</Badge>
          </div>
          {t.objective && <p className="mt-2 max-w-3xl text-sm text-fg-muted">{t.objective}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {t.status === "active" && <Button size="sm" variant="secondary" leftIcon={<Pause size={14} />} onClick={() => setConfirm("pause")}>Pausar</Button>}
          {t.status === "paused" && <Button size="sm" variant="primary" leftIcon={<Play size={14} />} loading={busy === "activate"} onClick={() => void run("activate", () => teamsApi.action(t.id, "activate"), "Equipe reativada. Projetos pausados pela equipe foram retomados.")}>Reativar</Button>}
          {t.status === "archived" ? (
            <Button size="sm" variant="secondary" leftIcon={<ArchiveRestore size={14} />} loading={busy === "activate"} onClick={() => void run("activate", () => teamsApi.action(t.id, "activate"), "Equipe restaurada.")}>Restaurar</Button>
          ) : (
            <Button size="sm" variant="ghost" leftIcon={<Archive size={14} />} onClick={() => setConfirm("archive")}>Arquivar</Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            leftIcon={<Copy size={14} />}
            loading={busy === "duplicate"}
            onClick={async () => {
              const r = await run("duplicate", () => teamsApi.action(t.id, "duplicate"));
              if (r) onNavigate(`/equipes/${r.id}`);
            }}
          >
            Duplicar
          </Button>
        </div>
      </header>
      {msg && <InlineAlert className="mt-4" tone={msg.tone === "success" ? "success" : "danger"}>{msg.text}</InlineAlert>}

      {/* Indicadores reais */}
      <div className="mt-6 grid gap-3 sm:grid-cols-4">
        <Stat label="Agentes" value={String(t.members.length)} />
        <Stat label="Projetos" value={String(t.linkedProjects.length)} />
        <Stat label="Tarefas concluídas" value={`${t.progress.done}/${t.progress.total}`} />
        <Stat label="Consumo" value={`${t.usage.credits} créditos`} hint={`${t.usage.calls} chamadas · ${fmtTokens(t.usage.inputTokens + t.usage.outputTokens)} tokens`} />
      </div>

      <Tabs
        className="mt-6 px-0"
        items={[
          { id: "overview", label: "Visão geral", badge: t.attentionItems.length ? <Badge tone="warning">{t.attentionItems.length}</Badge> : undefined },
          { id: "tasks", label: "Tarefas", badge: t.tasks.length ? <Badge tone="outline">{t.tasks.length}</Badge> : undefined },
          { id: "projects", label: "Projetos" },
          { id: "members", label: "Membros" },
          { id: "history", label: "Resultados e histórico" },
          { id: "settings", label: "Configurações" },
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="mt-6">
        {tab === "overview" && <Overview t={t} onNavigate={onNavigate} onTab={setTab} />}
        {tab === "tasks" && <TasksTab t={t} onNavigate={onNavigate} />}
        {tab === "projects" && <ProjectsTab t={t} run={run} busy={busy} onNavigate={onNavigate} />}
        {tab === "members" && <MembersTab t={t} run={run} busy={busy} />}
        {tab === "history" && <HistoryTab t={t} />}
        {tab === "settings" && <SettingsTab t={t} run={run} busy={busy} />}
      </div>

      <ConfirmDialog
        open={confirm === "pause"}
        onClose={() => setConfirm(null)}
        title="Pausar a equipe?"
        description="Projetos em execução com esta equipe são pausados com segurança: tarefas em andamento terminam e nada novo começa. Ao reativar, eles são retomados."
        confirmLabel="Pausar equipe"
        tone="primary"
        loading={busy === "pause"}
        onConfirm={() => void run("pause", () => teamsApi.action(t.id, "pause"), "Equipe pausada.").then(() => setConfirm(null))}
      />
      <ConfirmDialog
        open={confirm === "archive"}
        onClose={() => setConfirm(null)}
        title="Arquivar a equipe?"
        description="A equipe é desassociada dos projetos (o Sigma volta à seleção automática). Resultados e histórico são preservados e você pode restaurá-la depois."
        confirmLabel="Arquivar"
        loading={busy === "archive"}
        onConfirm={() => void run("archive", () => teamsApi.action(t.id, "archive"), "Equipe arquivada.").then(() => setConfirm(null))}
      />
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-ink-900 px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-fg-subtle">{label}</div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
      {hint && <div className="text-xs text-fg-subtle">{hint}</div>}
    </div>
  );
}

type Run = (label: string, fn: () => Promise<TeamDetailDTO>, ok?: string) => Promise<TeamDetailDTO | null>;

function Overview({ t, onNavigate, onTab }: { t: TeamDetailDTO; onNavigate: (h: string) => void; onTab: (id: string) => void }) {
  return (
    <div className="flex flex-col gap-6">
      <section>
        <h2 className="mb-2 text-sm font-semibold">Precisa da sua atenção</h2>
        {t.attentionItems.length ? (
          <ul className="flex flex-col gap-2" data-testid="team-attention">
            {t.attentionItems.map((a, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm">
                <span className="flex items-center gap-2"><AlertTriangle size={14} className="text-warning" /> {a.label}</span>
                {a.projectId && <Button size="sm" variant="ghost" rightIcon={<ArrowRight size={14} />} onClick={() => onNavigate(`/canvas/${a.projectId}`)}>Resolver no Canvas</Button>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-subtle">Nada pendente.</p>
        )}
      </section>
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Agentes e responsabilidades</h2>
          <Button size="sm" variant="ghost" onClick={() => onTab("members")}>Editar membros</Button>
        </div>
        {t.members.length ? (
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {t.members.map((m) => {
              const st = AGENT_STATE[m.state];
              return (
                <Card key={m.agentSlug} padding="md" className="flex flex-col gap-2.5" data-testid={`team-member-${m.agentSlug}`}>
                  <div className="flex items-center gap-2.5">
                    <AgentIcon name={m.icon} size={40} active={m.availability === "ready"} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 truncate text-sm font-medium">{m.name}{m.isLeader && <Badge tone="brand"><Crown size={11} /> Líder</Badge>}</div>
                      <div className="truncate text-xs text-fg-subtle">{m.specialty || m.role}</div>
                    </div>
                  </div>
                  <p className="text-sm text-fg-muted">{m.responsibility || <span className="text-fg-subtle">Sem responsabilidade definida.</span>}</p>
                  <div className="flex items-start gap-1.5 text-xs">
                    <span className={cn("mt-1 size-1.5 shrink-0 rounded-full", st.dot)} aria-hidden />
                    <span><span className="font-medium text-fg">{st.label}</span> <span className="text-fg-subtle">· {m.stateDetail}</span></span>
                  </div>
                  {m.availability !== "ready" && <Badge tone="warning" className="self-start">{{ not_hired: "Não contratado", inactive: "Desativado", unavailable: "Indisponível", unknown: "Excluído" }[m.availability]}</Badge>}
                  {m.progress.total > 0 && <Progress done={m.progress.done} total={m.progress.total} label="Progresso" />}
                  <div className="flex items-center justify-between text-xs text-fg-subtle">
                    <span>{m.usage.credits} créditos</span>
                    {m.hireId && <Button size="sm" variant="ghost" leftIcon={<MessageSquare size={13} />} onClick={() => onNavigate(`/agentes/meus/${m.hireId}`)}>Conversa</Button>}
                  </div>
                </Card>
              );
            })}
          </div>
        ) : (
          <EmptyState icon={<Users size={20} />} title="Equipe sem agentes" description="Adicione agentes na aba Membros." />
        )}
      </section>
      {t.norms && (
        <section>
          <h2 className="mb-1 text-sm font-semibold">Acordos de trabalho</h2>
          <p className="text-sm text-fg-muted">{t.norms}</p>
        </section>
      )}
    </div>
  );
}

function TasksTab({ t, onNavigate }: { t: TeamDetailDTO; onNavigate: (h: string) => void }) {
  if (!t.tasks.length)
    return <EmptyState icon={<Workflow size={20} />} title="Sem tarefas" description={t.linkedProjects.length ? "Os projetos associados ainda não têm plano aprovado." : "Associe a equipe a um projeto para o Sigma distribuir tarefas."} />;
  return (
    <div className="flex flex-col gap-6" data-testid="team-tasks">
      {TASK_GROUPS.map((g) => {
        const items = t.tasks.filter(g.match);
        if (!items.length) return null;
        return (
          <section key={g.id}>
            <h2 className="mb-2 text-sm font-semibold">{g.label} <span className="text-fg-subtle">· {items.length}</span></h2>
            <ul className="flex flex-col gap-2">
              {items.map((x) => (
                <li key={`${x.projectId}:${x.key}`} className="flex flex-col gap-1.5 rounded-lg border border-line bg-ink-900 px-3 py-2.5 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{x.key} — {x.title}</div>
                    <div className="truncate text-xs text-fg-subtle">{x.agentName} · {x.projectName}</div>
                    {x.dependsOn.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1 text-[11px] text-fg-subtle">
                        Depende de:
                        {x.dependsOn.map((d) => (
                          <span key={d.key} className={d.status === "done" ? "text-success" : "text-fg-muted"}>{d.key} ({TASK_STATUS[d.status].label.toLowerCase()})</span>
                        ))}
                      </div>
                    )}
                    {x.issue && <div className="mt-1 text-xs text-brand">{x.issue}</div>}
                  </div>
                  <Badge tone={TASK_STATUS[x.status].tone}>{TASK_STATUS[x.status].label}</Badge>
                  <Button size="sm" variant="ghost" onClick={() => onNavigate(`/canvas/${x.projectId}`)}>Canvas</Button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function ProjectsTab({ t, run, busy, onNavigate }: { t: TeamDetailDTO; run: Run; busy: string | null; onNavigate: (h: string) => void }) {
  const projects = useSigmaProjects();
  const [pick, setPick] = useState("");
  const [detach, setDetach] = useState<string | null>(null);
  const linked = new Set(t.linkedProjects.map((p) => p.projectId));
  const options = (projects.data ?? []).filter((p) => !linked.has(p.id) && (t.scope === "shared" || !t.projectId || p.id === t.projectId));
  return (
    <div className="flex flex-col gap-6">
      {t.status === "active" && (
        <section className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="sm:w-80">
            <Select label="Associar a um projeto" placement="bottom" value={pick} onChange={setPick} options={[{ value: "", label: options.length ? "Escolha um projeto do Sigma" : "Nenhum projeto disponível" }, ...options.map((p) => ({ value: p.id, label: p.name }))]} triggerClassName="w-full justify-between border border-line" className="w-full" />
          </div>
          <Button variant="primary" size="sm" leftIcon={<Link2 size={14} />} disabled={!pick} loading={busy === "attach"} onClick={() => void run("attach", () => teamsApi.attach(t.id, pick), "Equipe associada. Os agentes foram autorizados no projeto e o Sigma passa a usar esta equipe.").then(() => setPick(""))}>Associar</Button>
        </section>
      )}
      <p className="text-sm text-fg-subtle">Ao associar, os membros são autorizados no projeto (respeitando contratação e ativação), o Sigma passa a usar somente a equipe e a coordenação segue a configuração dela. A equipe recebe apenas os arquivos e o contexto do próprio projeto.</p>
      {t.linkedProjects.length ? (
        <ul className="flex flex-col gap-2" data-testid="team-projects">
          {t.linkedProjects.map((p) => {
            const st = PROJECT_STATUS[p.status];
            return (
              <li key={p.projectId} className="flex flex-col gap-2 rounded-lg border border-line bg-ink-900 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{p.name}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-fg-subtle">
                    <Badge tone={st.tone}>{st.label}</Badge>
                    {p.pausedByTeam && <Badge tone="warning">Pausado pela equipe</Badge>}
                    <span>{p.progress.done}/{p.progress.total} tarefas · desde {fmt(p.attachedAt)}</span>
                  </div>
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" leftIcon={<Workflow size={14} />} onClick={() => onNavigate(`/canvas/${p.projectId}`)}>Canvas</Button>
                  <Button size="sm" variant="ghost" leftIcon={<ExternalLink size={14} />} onClick={() => onNavigate(`/sigma/${p.projectId}`)}>Sigma</Button>
                  <Button size="sm" variant="ghost" leftIcon={<Unlink size={14} />} onClick={() => setDetach(p.projectId)}>Desassociar</Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState icon={<Link2 size={20} />} title="Nenhum projeto associado" description="Associe a equipe a um projeto para que o Sigma distribua tarefas aos membros." />
      )}
      <ConfirmDialog
        open={Boolean(detach)}
        onClose={() => setDetach(null)}
        title="Desassociar a equipe do projeto?"
        description="O Sigma volta à seleção automática neste projeto. Agentes continuam autorizados e o histórico é preservado. Pause a execução antes, se estiver em andamento."
        confirmLabel="Desassociar"
        loading={busy === "detach"}
        onConfirm={() => void run("detach", () => teamsApi.detach(t.id, detach!), "Equipe desassociada.").then(() => setDetach(null))}
      />
    </div>
  );
}

function MembersTab({ t, run, busy }: { t: TeamDetailDTO; run: Run; busy: string | null }) {
  const initial = useMemo(() => t.members.map((m) => ({ agentSlug: m.agentSlug, responsibility: m.responsibility })), [t.members]);
  const [members, setMembers] = useState<MemberDraft[]>(initial);
  const [leader, setLeader] = useState<string | null>(t.leaderSlug);
  const [repl, setRepl] = useState<Record<string, string>>({});
  useEffect(() => {
    setMembers(initial);
    setLeader(t.leaderSlug);
    setRepl({});
  }, [t.version, initial, t.leaderSlug]);
  const removed = t.members.filter((m) => !members.some((x) => x.agentSlug === m.agentSlug));
  const dirty = JSON.stringify(members) !== JSON.stringify(initial) || leader !== t.leaderSlug;
  const leaderChanged = leader !== t.leaderSlug;
  if (t.status === "archived") return <p className="text-sm text-fg-subtle">Restaure a equipe para alterar os membros.</p>;
  return (
    <div className="flex flex-col gap-4">
      <MembersEditor
        members={members}
        leaderSlug={leader}
        onChange={(m, l) => { setMembers(m); setLeader(l); }}
        removedWithReplacement={
          removed.length > 0 && (
            <div className="rounded-lg border border-warning/40 bg-warning-soft p-3">
              <p className="text-sm text-fg">Agentes saindo da equipe. Escolha um substituto para redistribuir as tarefas não concluídas (opcional se não houver trabalho pendente):</p>
              <ul className="mt-2 flex flex-col gap-2">
                {removed.map((m) => (
                  <li key={m.agentSlug} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                    <span className="text-sm sm:w-48">{m.name}</span>
                    <div className="sm:w-72">
                      <Select label={`Substituto de ${m.name}`} placement="bottom" value={repl[m.agentSlug] ?? ""} onChange={(v) => setRepl((r) => ({ ...r, [m.agentSlug]: v }))} options={[{ value: "", label: "Sem substituto" }, ...members.map((x) => ({ value: x.agentSlug, label: t.members.find((y) => y.agentSlug === x.agentSlug)?.name ?? x.agentSlug }))]} triggerClassName="w-full justify-between border border-line" className="w-full" />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )
        }
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={!dirty} onClick={() => { setMembers(initial); setLeader(t.leaderSlug); setRepl({}); }}>Descartar</Button>
        <Button
          variant="primary"
          disabled={!dirty}
          loading={busy === "members"}
          onClick={async () => {
            const replacements = Object.fromEntries(Object.entries(repl).filter(([k, v]) => v && removed.some((m) => m.agentSlug === k)));
            const r = await run("members", () => teamsApi.setMembers(t.id, { members, replacements, baseVersion: t.version }), "Membros salvos. Projetos associados foram atualizados.");
            // O líder é configuração da equipe: aplicado depois dos membros (pode ser um membro novo).
            if (r && leaderChanged && r.leaderSlug !== leader) {
              await run("members", () => teamsApi.update(t.id, { ...settingsOf(r), leaderSlug: leader, baseVersion: r.version }), "Membros e líder salvos.");
            }
          }}
        >
          Salvar membros
        </Button>
      </div>
    </div>
  );
}

const settingsOf = (t: TeamDetailDTO): TeamSettings => ({ name: t.name, description: t.description, objective: t.objective, norms: t.norms, color: t.color, icon: t.icon, scope: t.scope, projectId: t.projectId, leaderSlug: t.leaderSlug, coordination: t.coordination });

function SettingsTab({ t, run, busy }: { t: TeamDetailDTO; run: Run; busy: string | null }) {
  const [v, setV] = useState<TeamSettings>(settingsOf(t));
  useEffect(() => setV(settingsOf(t)), [t]);
  const dirty = JSON.stringify(v) !== JSON.stringify(settingsOf(t));
  return (
    <div className="flex flex-col gap-4" data-testid="team-settings">
      <SettingsFields value={v} onChange={setV} />
      <p className="text-xs text-fg-subtle">Mudar a coordenação atualiza a autonomia do Sigma em todos os projetos associados.</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={!dirty} onClick={() => setV(settingsOf(t))}>Descartar</Button>
        <Button variant="primary" disabled={!dirty || v.name.trim().length < 2 || (v.scope === "exclusive" && !v.projectId)} loading={busy === "settings"} onClick={() => void run("settings", () => teamsApi.update(t.id, { ...v, baseVersion: t.version }), "Configurações salvas.")}>
          Salvar configurações
        </Button>
      </div>
    </div>
  );
}

function HistoryTab({ t }: { t: TeamDetailDTO }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section>
        <h2 className="mb-2 text-sm font-semibold">Contribuições aceitas</h2>
        {t.contributions.length ? (
          <ul className="flex flex-col gap-2" data-testid="team-contributions">
            {t.contributions.map((c) => (
              <li key={`${c.projectId}:${c.taskKey}`} className="rounded-lg border border-line bg-ink-900 px-3 py-2.5">
                <div className="text-sm font-medium">{c.taskKey} — {c.title}</div>
                <div className="text-xs text-fg-subtle">{c.agentName} · {c.projectName} · {fmt(c.acceptedAt)}</div>
                <p className="mt-1 text-sm text-fg-muted">{c.summary}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-subtle">Nenhum resultado aceito ainda.</p>
        )}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-semibold">Histórico da equipe</h2>
        <ol className="flex flex-col gap-2" data-testid="team-events">
          {t.events.map((e) => (
            <li key={e.id} className="border-l-2 border-line pl-3 text-sm">
              <div className="text-fg-muted">{e.summary}</div>
              <div className="text-[11px] text-fg-subtle">{fmt(e.createdAt)}</div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
