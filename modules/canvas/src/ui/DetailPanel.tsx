"use client";
import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge, Button, ConfirmDialog, Dialog, ErrorState, InlineAlert, LoadingState, Markdown, Select, Tabs, Textarea, errorMessage } from "@seo-master/ui";
import { Check, ExternalLink, MessageSquare, Pause, Play, RotateCw, Send, Sigma, X } from "@seo-master/ui/icons";
import { AgentIcon } from "@seo-master/module-agents/ui";
import { TASK_STATUS, fmtTokens } from "@seo-master/module-sigma/ui";
import type { ActivityDTO, CanvasStateDTO, DetailSections, NextAction, UsageSummary } from "@seo-master/contracts";
import { canvasApi, canvasKeys, useAgentDetail, useTaskDetail } from "./api";
import { AGENT_STATE } from "./nodes";

export type Selection = { kind: "task"; key: string } | { kind: "agent"; slug: string } | { kind: "sigma" } | null;

const fmtTime = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function UsageLine({ usage, label = "Consumo" }: { usage: UsageSummary; label?: string }) {
  return (
    <p className="text-xs text-fg-subtle">
      {label}: <span className="text-fg-muted">{usage.credits} créditos</span> · {usage.calls} chamada(s) de IA · {fmtTokens(usage.inputTokens)} tokens de entrada · {fmtTokens(usage.outputTokens)} de saída
    </p>
  );
}

function Section({ title, items, empty }: { title: string; items: string[]; empty?: string }) {
  if (!items.length && !empty) return null;
  return (
    <section>
      <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">{title}</h4>
      {items.length ? (
        <ul className="flex flex-col gap-1 text-sm text-fg-muted">
          {items.map((x, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-2 size-1 shrink-0 rounded-full bg-fg-subtle" aria-hidden />
              <span className="min-w-0 break-words">{x}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-fg-subtle">{empty}</p>
      )}
    </section>
  );
}

export function ActivityList({ items }: { items: ActivityDTO[] }) {
  if (!items.length) return <p className="text-sm text-fg-subtle">Nenhuma atividade registrada.</p>;
  return (
    <ol className="flex flex-col gap-2">
      {items.map((a) => (
        <li key={a.id} className="border-l-2 border-line pl-3 text-sm">
          <div className="text-fg-muted">{a.summary}</div>
          <div className="text-[11px] text-fg-subtle">{fmtTime(a.createdAt)} · {a.actor}</div>
        </li>
      ))}
    </ol>
  );
}

function Overview({ d, actions }: { d: DetailSections; actions: ReactNode }) {
  return (
    <div className="flex flex-col gap-5">
      <section>
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Objetivo</h4>
        <p className="text-sm text-fg">{d.objective}</p>
      </section>
      <Section title="Instruções recebidas" items={d.instructions} empty="Nenhuma instrução registrada." />
      <Section title="Etapas concluídas" items={d.completedSteps} empty="Nenhuma ainda." />
      <Section title="Etapas pendentes" items={d.pendingSteps} empty="Nenhuma." />
      <Section title="Decisões" items={d.decisions} empty="Nenhuma decisão registrada." />
      <Section title="Problemas" items={d.problems} empty="Nenhum problema." />
      <section>
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Próximas ações</h4>
        {actions}
      </section>
    </div>
  );
}

function Results({ items }: { items: DetailSections["results"] }) {
  if (!items.length) return <p className="text-sm text-fg-subtle">Ainda não há resultados.</p>;
  return (
    <div className="flex flex-col gap-4">
      {items.map((r, i) => (
        <article key={i} className="rounded-lg border border-line p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">{r.title}</span>
            <Badge tone={r.status.startsWith("Aceita") ? "success" : r.status.startsWith("Correções") ? "warning" : "outline"}>{r.status}</Badge>
          </div>
          <p className="mt-1 text-sm text-fg-muted">{r.summary}</p>
          {r.deliverable && (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-fg-subtle hover:text-fg">Ver entrega completa</summary>
              <Markdown className="mt-2 text-sm">{r.deliverable}</Markdown>
            </details>
          )}
        </article>
      ))}
    </div>
  );
}

/* ---------------- Ações ---------------- */

type Act = (fn: () => Promise<unknown>) => Promise<void>;

function useAct(projectId: string): { run: Act; busy: boolean; error: string | null; clear: () => void } {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    clear: () => setError(null),
    run: async (fn) => {
      setBusy(true);
      setError(null);
      try {
        await fn();
        await qc.invalidateQueries({ queryKey: canvasKeys.all(projectId) });
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setBusy(false);
      }
    },
  };
}

function TaskActions({ projectId, taskKey, actions, agents, hireId, onOpenChat }: { projectId: string; taskKey: string; actions: NextAction[]; agents: CanvasStateDTO["agents"]; hireId: string | null; onOpenChat: (hireId: string) => void }) {
  const act = useAct(projectId);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [rerun, setRerun] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [agentSlug, setAgentSlug] = useState("");
  const button = (a: NextAction, i: number) => {
    switch (a.action) {
      case "approve_task":
        return <Button key={i} size="sm" variant="primary" leftIcon={<Check size={14} />} loading={act.busy} onClick={() => void act.run(() => canvasApi.taskAction(projectId, taskKey, "approve"))}>{a.label}</Button>;
      case "accept_result":
        return <Button key={i} size="sm" leftIcon={<Check size={14} />} loading={act.busy} onClick={() => void act.run(() => canvasApi.taskAction(projectId, taskKey, "accept"))}>{a.label}</Button>;
      case "rerun_task":
        return <Button key={i} size="sm" leftIcon={<RotateCw size={14} />} onClick={() => setRerun(true)}>{a.label}</Button>;
      case "cancel_task":
        return <Button key={i} size="sm" variant="danger" leftIcon={<X size={14} />} onClick={() => setConfirmCancel(true)}>{a.label}</Button>;
      case "resume":
        return <Button key={i} size="sm" leftIcon={<Play size={14} />} loading={act.busy} onClick={() => void act.run(() => canvasApi.projectAction(projectId, "resume"))}>{a.label}</Button>;
      default:
        return <p key={i} className="text-sm text-fg-muted">{a.label}</p>;
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">{actions.map(button)}</div>
      {hireId && <Button size="sm" variant="ghost" className="self-start" leftIcon={<MessageSquare size={14} />} onClick={() => onOpenChat(hireId)}>Abrir conversa com o agente</Button>}
      {act.error && <InlineAlert>{act.error}</InlineAlert>}
      <ConfirmDialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title={`Cancelar a tarefa ${taskKey}?`}
        description="Tarefas que dependem dela ficarão bloqueadas. O histórico é preservado."
        confirmLabel="Cancelar tarefa"
        loading={act.busy}
        onConfirm={() => void act.run(() => canvasApi.taskAction(projectId, taskKey, "cancel")).then(() => setConfirmCancel(false))}
      />
      <Dialog
        open={rerun}
        onClose={() => setRerun(false)}
        title={`Refazer ${taskKey}`}
        description="O agente recebe sua orientação junto com as instruções da tarefa. Você pode trocar o agente responsável."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRerun(false)}>Voltar</Button>
            <Button variant="primary" loading={act.busy} onClick={() => void act.run(() => canvasApi.taskAction(projectId, taskKey, "rerun", { feedback: feedback.trim() || undefined, agentSlug: agentSlug || undefined })).then(() => setRerun(false))}>Refazer</Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Textarea rows={4} aria-label="Orientação para refazer" placeholder="O que deve mudar? (opcional)" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
          <Select
            label="Agente"
            placement="bottom"
            value={agentSlug}
            onChange={setAgentSlug}
            options={[{ value: "", label: "Manter o agente atual" }, ...agents.filter((a) => a.authorized).map((a) => ({ value: a.slug, label: a.name, description: a.specialty }))]}
            triggerClassName="w-full justify-between border border-line"
            className="w-full"
          />
        </div>
      </Dialog>
    </div>
  );
}

/* ---------------- Painéis ---------------- */

function Shell({ title, subtitle, icon, onClose, children }: { title: string; subtitle?: ReactNode; icon: ReactNode; onClose: () => void; children: ReactNode }) {
  return (
    <aside className="flex h-full w-full flex-col border-l border-line bg-ink-900 sm:w-[420px]" aria-label="Painel de detalhes" data-testid="canvas-detail">
      <header className="flex items-start gap-3 border-b border-line p-4">
        {icon}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{title}</h2>
          {subtitle && <div className="mt-0.5 text-xs text-fg-subtle">{subtitle}</div>}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Fechar painel" onClick={onClose}><X size={16} /></Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </aside>
  );
}

export function TaskPanel({ projectId, taskKey, state, onClose, onOpenChat, onCreateShort }: { projectId: string; taskKey: string; state: CanvasStateDTO; onClose: () => void; onOpenChat: (hireId: string) => void; onCreateShort?: (taskKey: string) => void }) {
  const q = useTaskDetail(projectId, taskKey);
  const [tab, setTab] = useState("overview");
  const d = q.data;
  return (
    <Shell
      title={d ? `${d.task.key} — ${d.task.title}` : taskKey}
      subtitle={d && <span className="flex flex-wrap items-center gap-1.5"><Badge tone={TASK_STATUS[d.task.status].tone}>{TASK_STATUS[d.task.status].label}</Badge><span>{d.agent.name}</span></span>}
      icon={<AgentIcon name={d?.agent.icon ?? "Bot"} size={40} />}
      onClose={onClose}
    >
      {q.isLoading ? (
        <LoadingState />
      ) : q.isError ? (
        <ErrorState description={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        d && (
          <div className="flex flex-col gap-4">
            <Tabs items={[{ id: "overview", label: "Visão geral" }, { id: "results", label: "Resultados", badge: d.results.length ? <Badge tone="outline">{d.results.length}</Badge> : undefined }, { id: "activity", label: "Histórico" }]} value={tab} onChange={setTab} />
            {onCreateShort && d.task.status === "done" && ["shorts-architect", "script-agent"].includes(d.task.agentSlug) && (
              <Button size="sm" variant="secondary" className="self-start" onClick={() => onCreateShort(taskKey)}>Produzir no Shorts Architect</Button>
            )}
            {tab === "overview" && <Overview d={d} actions={<TaskActions projectId={projectId} taskKey={taskKey} actions={d.nextActions} agents={state.agents} hireId={d.agent.hireId} onOpenChat={onOpenChat} />} />}
            {tab === "results" && <Results items={d.results} />}
            {tab === "activity" && (
              <div className="flex flex-col gap-3">
                <UsageLine usage={d.usage} label="Consumo desta tarefa" />
                <ActivityList items={d.activity} />
              </div>
            )}
          </div>
        )
      )}
    </Shell>
  );
}

export function AgentPanel({ projectId, slug, onClose, onOpenChat, onSelectTask }: { projectId: string; slug: string; onClose: () => void; onOpenChat: (hireId: string) => void; onSelectTask: (key: string) => void }) {
  const q = useAgentDetail(projectId, slug);
  const [tab, setTab] = useState("overview");
  const d = q.data;
  return (
    <Shell
      title={d?.agent.name ?? slug}
      subtitle={d && <span className="flex flex-wrap items-center gap-1.5"><Badge tone={AGENT_STATE[d.agent.state].tone}>{AGENT_STATE[d.agent.state].label}</Badge><span>{d.agent.specialty}</span></span>}
      icon={<AgentIcon name={d?.agent.icon ?? "Bot"} size={40} active={d?.agent.authorized ?? true} />}
      onClose={onClose}
    >
      {q.isLoading ? (
        <LoadingState />
      ) : q.isError ? (
        <ErrorState description={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        d && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-fg-muted">{d.agent.stateDetail}</p>
            {d.agent.hireId && (
              <Button size="sm" variant="secondary" className="self-start" leftIcon={<MessageSquare size={14} />} onClick={() => onOpenChat(d.agent.hireId!)}>Abrir conversa individual</Button>
            )}
            <Tabs items={[{ id: "overview", label: "Visão geral" }, { id: "tasks", label: "Tarefas", badge: d.tasks.length ? <Badge tone="outline">{d.tasks.length}</Badge> : undefined }, { id: "results", label: "Resultados" }, { id: "more", label: "Mais" }]} value={tab} onChange={setTab} />
            {tab === "overview" && (
              <Overview
                d={d}
                actions={d.nextActions.filter((a) => a.action !== "open_chat").length ? <ul className="flex flex-col gap-1 text-sm text-fg-muted">{d.nextActions.filter((a) => a.action !== "open_chat").map((a, i) => <li key={i}>{a.label}</li>)}</ul> : <p className="text-sm text-fg-subtle">Nenhuma ação pendente.</p>}
              />
            )}
            {tab === "tasks" &&
              (d.tasks.length ? (
                <ul className="flex flex-col gap-1.5">
                  {d.tasks.map((t) => (
                    <li key={t.key}>
                      <button type="button" className="flex w-full items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-left text-sm hover:bg-ink-800" onClick={() => onSelectTask(t.key)}>
                        <span className="truncate">{t.key} — {t.title}</span>
                        <Badge tone={TASK_STATUS[t.status].tone}>{TASK_STATUS[t.status].label}</Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-fg-subtle">Sem tarefas no plano atual.</p>
              ))}
            {tab === "results" && <Results items={d.results} />}
            {tab === "more" && (
              <div className="flex flex-col gap-4">
                <UsageLine usage={d.agent.usage} label="Consumo neste projeto" />
                <section>
                  <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Ferramentas</h4>
                  {d.tools.length ? (
                    <ul className="flex flex-col gap-1.5 text-sm">
                      {d.tools.map((t) => (
                        <li key={t.name} className="flex items-start justify-between gap-2">
                          <span><span className="text-fg">{t.name}</span><span className="block text-xs text-fg-subtle">{t.description}</span></span>
                          <Badge tone={t.status === "available" ? "success" : "outline"}>{t.status === "available" ? "Disponível" : "Em breve"}</Badge>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-fg-subtle">Sem ferramentas além da geração de texto.</p>
                  )}
                </section>
                <Section title="Capacidades" items={d.capabilities} />
                <Section title="Limitações" items={d.limitations} />
                <section>
                  <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Atividade</h4>
                  <ActivityList items={d.activity} />
                </section>
              </div>
            )}
          </div>
        )
      )}
    </Shell>
  );
}

/** Painel do Sigma: estado, pendências, comandos e controle da execução. */
export function SigmaPanel({ projectId, state, onClose, onOpenSigma, onSelectTask }: { projectId: string; state: CanvasStateDTO; onClose: () => void; onOpenSigma: () => void; onSelectTask: (key: string) => void }) {
  const act = useAct(projectId);
  const [text, setText] = useState("");
  const [reply, setReply] = useState<string | null>(null);
  const status = state.project.status;
  return (
    <Shell
      title="Sigma Agent"
      subtitle={<Badge tone={AGENT_STATE[state.sigma.state].tone}>{AGENT_STATE[state.sigma.state].label}</Badge>}
      icon={<span className="flex size-10 items-center justify-center rounded-full bg-ink-800 text-fg"><Sigma size={20} /></span>}
      onClose={onClose}
    >
      <div className="flex flex-col gap-5">
        <p className="text-sm text-fg-muted">{state.sigma.stateDetail}</p>
        <section>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Aguardando você</h4>
          {state.pending.length ? (
            <ul className="flex flex-col gap-2">
              {state.pending.map((p, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">{p.label}</span>
                  {p.type === "plan" && <Button size="sm" variant="primary" loading={act.busy} onClick={() => void act.run(() => canvasApi.projectAction(projectId, "plan/approve"))}>Aprovar plano</Button>}
                  {p.type === "delivery" && <Button size="sm" variant="primary" loading={act.busy} onClick={() => void act.run(() => canvasApi.projectAction(projectId, "delivery/accept"))}>Aprovar entrega</Button>}
                  {p.taskKey && <Button size="sm" onClick={() => onSelectTask(p.taskKey!)}>Ver tarefa</Button>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-fg-subtle">Nada pendente.</p>
          )}
        </section>
        <section className="flex flex-wrap gap-2">
          {status === "running" && <Button size="sm" leftIcon={<Pause size={14} />} loading={act.busy} onClick={() => void act.run(() => canvasApi.projectAction(projectId, "pause"))}>Pausar execução</Button>}
          {(status === "paused" || status === "needs_attention") && <Button size="sm" leftIcon={<Play size={14} />} loading={act.busy} onClick={() => void act.run(() => canvasApi.projectAction(projectId, "resume"))}>Retomar execução</Button>}
          <Button size="sm" variant="ghost" leftIcon={<ExternalLink size={14} />} onClick={onOpenSigma}>Abrir conversa com o Sigma</Button>
        </section>
        <section>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Comando ao Sigma</h4>
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const t = text.trim();
              if (!t) return;
              void act.run(async () => {
                const r = await canvasApi.command(projectId, t);
                setReply(r.reply);
                setText("");
              });
            }}
          >
            <Textarea rows={3} aria-label="Comando ao Sigma" placeholder="Ex.: adicione o Thumbnail Architect ao projeto; replaneje a etapa de SEO…" value={text} onChange={(e) => setText(e.target.value)} />
            <Button type="submit" size="sm" variant="primary" className="self-end" loading={act.busy} disabled={!text.trim()} leftIcon={<Send size={14} />}>Enviar</Button>
          </form>
          {reply && (
            <div className="mt-3 rounded-lg border border-line bg-ink-850 p-3" data-testid="sigma-reply">
              <Markdown className="text-sm">{reply}</Markdown>
            </div>
          )}
        </section>
        {act.error && <InlineAlert>{act.error}</InlineAlert>}
        <UsageLine usage={state.sigma.usage} label="Consumo do Sigma (planejamento, revisões e consolidação)" />
        <section>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Atividade recente</h4>
          <ActivityList items={state.recentActivity} />
        </section>
      </div>
    </Shell>
  );
}
