"use client";
import { useState } from "react";
import { Badge, Button, Dialog, InlineAlert, Markdown, ProgressBar, Select, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Ban, Check, ChevronDown, Play, RotateCw } from "@seo-master/ui/icons";
import type { AgentInfoDTO, SigmaProjectDetailDTO, TaskDTO } from "@seo-master/contracts";
import { TASK_STATUS } from "./labels";

type TaskAction = (key: string, action: "approve" | "rerun" | "accept" | "cancel", body?: { feedback?: string; agentSlug?: string }) => Promise<unknown>;

function TaskRow({ task, agents, project, onAction }: { task: TaskDTO; agents: AgentInfoDTO[]; project: SigmaProjectDetailDTO; onAction: TaskAction }) {
  const [open, setOpen] = useState(false);
  const [rerun, setRerun] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [agent, setAgent] = useState(task.agentSlug);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const st = TASK_STATUS[task.status];
  const last = task.results.at(-1);
  const name = agents.find((a) => a.slug === task.agentSlug)?.name ?? task.agentSlug;
  const allowed = project.settings.selectionMode === "manual" ? agents.filter((a) => project.settings.manualAgents.includes(a.slug)) : agents;
  const live = task.status === "running" || task.status === "reviewing";

  const act = async (action: Parameters<TaskAction>[1], body?: Parameters<TaskAction>[2]) => {
    setBusy(true);
    setError(null);
    try {
      await onAction(task.key, action, body);
      setRerun(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={cn("rounded-md border bg-ink-850", task.status === "needs_user" || task.status === "failed" ? "border-brand-line" : "border-line")}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left focus-visible:focus-ring">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", task.status === "done" ? "bg-success" : live ? "bg-fg animate-dot" : task.status === "needs_user" || task.status === "failed" || task.status === "blocked" ? "bg-brand" : "bg-ink-600")} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-xs text-fg-subtle">{task.key}</span>
            <span className="truncate text-sm text-fg">{task.title}</span>
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-fg-subtle">
            {name}
            <Badge tone={st.tone}>{st.label}</Badge>
            {task.attempts > 1 && <span>{task.attempts} tentativas</span>}
          </span>
        </span>
        <ChevronDown size={16} className={cn("mt-1 text-fg-subtle transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="flex flex-col gap-3 border-t border-line px-3 py-3 text-sm">
          <p className="text-fg-muted">{task.description}</p>
          {task.lastError && <InlineAlert tone="warning">{task.lastError}</InlineAlert>}
          {last && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-fg-subtle">
                Resultado · tentativa {last.attempt}
                <Badge tone={last.status === "rejected" ? "brand" : last.status === "submitted" ? "outline" : "success"}>
                  {{ submitted: "Em avaliação", accepted: "Aprovado pelo Sigma", rejected: "Revisão pedida", accepted_by_user: "Aceito por você" }[last.status]}
                </Badge>
              </div>
              <p className="text-fg">{last.output.summary}</p>
              {last.review && (
                <div className="rounded-md border border-line bg-ink-900 p-2.5 text-xs">
                  <div className="mb-1 font-medium text-fg">Avaliação do Sigma</div>
                  <ul className="flex flex-col gap-0.5">
                    {last.review.checks.map((c, i) => (
                      <li key={i} className={c.met ? "text-fg-muted" : "text-brand"}>
                        {c.met ? "✓" : "✗"} {c.criterion}{c.note ? ` — ${c.note}` : ""}
                      </li>
                    ))}
                  </ul>
                  {last.review.contradictions.length > 0 && <p className="mt-1 text-warning">Contradições: {last.review.contradictions.join("; ")}</p>}
                  <p className="mt-1 text-fg-subtle">{last.review.feedback}</p>
                </div>
              )}
              <details className="rounded-md border border-line bg-ink-900">
                <summary className="cursor-pointer px-2.5 py-2 text-xs text-fg-subtle">Ver entrega completa</summary>
                <Markdown className="px-3 pb-3">{last.output.deliverable}</Markdown>
              </details>
              {last.output.openQuestions.length > 0 && <p className="text-xs text-fg-subtle">Dúvidas do agente: {last.output.openQuestions.join("; ")}</p>}
            </div>
          )}
          {error && <InlineAlert>{error}</InlineAlert>}
          <div className="flex flex-wrap gap-2">
            {task.status === "awaiting_approval" && <Button size="sm" variant="primary" loading={busy} leftIcon={<Play size={14} />} onClick={() => act("approve")}>Autorizar execução</Button>}
            {task.status === "needs_user" && <Button size="sm" variant="secondary" loading={busy} leftIcon={<Check size={14} />} onClick={() => act("accept")}>Aceitar como está</Button>}
            {!live && task.status !== "cancelled" && (
              <Button size="sm" variant="secondary" leftIcon={<RotateCw size={14} />} onClick={() => setRerun(true)}>Refazer</Button>
            )}
            {!["done", "cancelled"].includes(task.status) && (
              <Button size="sm" variant="ghost" loading={busy} leftIcon={<Ban size={14} />} onClick={() => act("cancel")}>Cancelar tarefa</Button>
            )}
          </div>
        </div>
      )}

      <Dialog
        open={rerun}
        onClose={() => setRerun(false)}
        title={`Refazer ${task.key}`}
        description="O agente refaz a tarefa com suas instruções; tarefas que dependem dela também serão refeitas."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRerun(false)}>Cancelar</Button>
            <Button variant="primary" loading={busy} onClick={() => act("rerun", { feedback: feedback.trim() || undefined, agentSlug: agent !== task.agentSlug ? agent : undefined })}>Refazer</Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Textarea aria-label="O que deve mudar" placeholder="O que deve mudar nesta entrega?" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
          <Select label="Agente" placement="bottom" value={agent} onChange={setAgent} options={allowed.map((a) => ({ value: a.slug, label: a.name, description: a.role }))} triggerClassName="border border-line" />
        </div>
      </Dialog>
    </li>
  );
}

export function ExecutionPanel({ project, agents, onAction }: { project: SigmaProjectDetailDTO; agents: AgentInfoDTO[]; onAction: TaskAction }) {
  const stages = project.plan?.data.stages ?? [];
  if (!project.tasks.length) {
    return <div className="p-5 text-sm text-fg-subtle">A execução começa quando o plano for aprovado.</div>;
  }
  const active = [...new Set(project.tasks.filter((t) => t.status === "running" || t.status === "reviewing").map((t) => agents.find((a) => a.slug === t.agentSlug)?.name ?? t.agentSlug))];
  return (
    <div className="h-full overflow-y-auto px-5 py-5">
      <div className="flex items-baseline justify-between">
        <div className="text-xl font-semibold tracking-tight">{project.progress.done} de {project.progress.total} tarefas</div>
        <div className="text-xs text-fg-subtle">{active.length ? `Trabalhando: ${active.join(", ")}` : "Nenhum agente ativo"}</div>
      </div>
      <ProgressBar className="mt-3" value={project.progress.done} max={project.progress.total} label="Progresso do projeto" />

      <div className="mt-6 flex flex-col gap-5">
        {stages.map((s) => (
          <section key={s.key}>
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">{s.name}</div>
            <ul className="flex flex-col gap-2">
              {project.tasks.filter((t) => t.stageKey === s.key).map((t) => <TaskRow key={t.id} task={t} agents={agents} project={project} onAction={onAction} />)}
            </ul>
          </section>
        ))}
      </div>

      <section className="mt-8">
        <div className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Registro de atividades</div>
        <ol className="flex flex-col gap-2 border-l border-line pl-3">
          {project.activity.slice(0, 40).map((a) => (
            <li key={a.id} className="text-xs">
              <span className="text-fg-subtle">{new Date(a.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · </span>
              <span className="text-fg-muted">{a.summary}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
