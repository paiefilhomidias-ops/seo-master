"use client";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { sigmaApi } from "./api";
import { Badge, Button, Card, IconButton, InlineAlert, Input, Select, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Check, Pencil, Plus, Trash2, X } from "@seo-master/ui/icons";
import type { AgentInfoDTO, ExecutionPlan, PlanTask, SigmaProjectDetailDTO } from "@seo-master/contracts";
import { PRIORITY_LABEL, fmtTokens } from "./labels";

const Label = ({ children }: { children: React.ReactNode }) => <div className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{children}</div>;

function TaskEditor({
  task,
  all,
  agents,
  stages,
  onChange,
  onRemove,
}: {
  task: PlanTask;
  all: PlanTask[];
  agents: AgentInfoDTO[];
  stages: ExecutionPlan["stages"];
  onChange: (t: PlanTask) => void;
  onRemove: () => void;
}) {
  const set = (patch: Partial<PlanTask>) => onChange({ ...task, ...patch });
  return (
    <Card padding="sm" className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <Badge tone="outline">{task.key}</Badge>
        <Input aria-label={`Título de ${task.key}`} value={task.title} onChange={(e) => set({ title: e.target.value })} className="h-8" />
        <IconButton size="icon-sm" label={`Remover ${task.key}`} icon={<Trash2 size={14} />} onClick={onRemove} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Select
          label={`Agente de ${task.key}`}
          placement="bottom"
          value={task.agentSlug}
          onChange={(v) => set({ agentSlug: v })}
          options={agents.map((a) => ({ value: a.slug, label: a.name, description: a.role }))}
          triggerClassName="border border-line"
        />
        <Select
          label={`Etapa de ${task.key}`}
          placement="bottom"
          value={task.stageKey}
          onChange={(v) => set({ stageKey: v })}
          options={stages.map((s) => ({ value: s.key, label: s.name }))}
          triggerClassName="border border-line"
        />
        <Select
          label={`Prioridade de ${task.key}`}
          placement="bottom"
          value={task.priority}
          onChange={(v) => set({ priority: v as PlanTask["priority"] })}
          options={(["high", "medium", "low"] as const).map((p) => ({ value: p, label: `Prioridade ${PRIORITY_LABEL[p].toLowerCase()}` }))}
          triggerClassName="border border-line"
        />
      </div>
      <Textarea aria-label={`Instruções de ${task.key}`} rows={3} value={task.description} onChange={(e) => set({ description: e.target.value })} className="min-h-0" />
      <Textarea aria-label={`Entrega esperada de ${task.key}`} rows={2} value={task.expectedOutput} onChange={(e) => set({ expectedOutput: e.target.value })} className="min-h-0" placeholder="Entrega esperada" />
      <Textarea
        aria-label={`Critérios de ${task.key} (um por linha)`}
        rows={2}
        value={task.qualityCriteria.join("\n")}
        onChange={(e) => set({ qualityCriteria: e.target.value.split("\n") })}
        className="min-h-0"
        placeholder="Critérios de qualidade (um por linha)"
      />
      {all.length > 1 && (
        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="mb-1 text-xs text-fg-subtle">Depende de</legend>
          {all
            .filter((o) => o.key !== task.key)
            .map((o) => {
              const on = task.dependsOn.includes(o.key);
              return (
                <button
                  key={o.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => set({ dependsOn: on ? task.dependsOn.filter((d) => d !== o.key) : [...task.dependsOn, o.key] })}
                  className={cn("rounded-sm border px-1.5 py-0.5 text-xs focus-visible:focus-ring", on ? "border-brand-line bg-brand-soft text-fg" : "border-line text-fg-subtle hover:text-fg")}
                >
                  {o.key}
                </button>
              );
            })}
        </fieldset>
      )}
    </Card>
  );
}

/** Agentes do Marketplace que o Sigma recomenda contratar para este projeto. */
function Recommendations({ project, recs, name }: { project: SigmaProjectDetailDTO; recs: ExecutionPlan["recommendedAgents"]; name: (s: string) => string }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const authorized = new Set(project.authorizedAgents.map((a) => a.slug));
  const pending = recs.filter((r) => !authorized.has(r.agentSlug));
  if (!pending.length) return null;
  return (
    <Card variant="highlight" padding="sm" className="mt-6 flex flex-col gap-2 px-4 py-3">
      <Label>O Sigma recomenda</Label>
      {error && <InlineAlert>{error}</InlineAlert>}
      {pending.map((r) => (
        <div key={r.agentSlug} className="flex items-start justify-between gap-3 text-sm">
          <span><span className="font-medium text-fg">{name(r.agentSlug)}</span> <span className="text-fg-subtle">— {r.reason}</span></span>
          <Button
            size="sm"
            variant="secondary"
            loading={busy === r.agentSlug}
            onClick={async () => {
              setBusy(r.agentSlug);
              setError(null);
              try {
                await sigmaApi.hireAndAuthorize(r.agentSlug, project.id);
                await Promise.all([qc.invalidateQueries({ queryKey: ["sigma"] }), qc.invalidateQueries({ queryKey: ["agents"] })]);
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(null);
              }
            }}
          >
            Contratar e adicionar
          </Button>
        </div>
      ))}
      <p className="text-xs text-fg-subtle">Contratação gratuita. Depois, peça ao Sigma para revisar o plano incluindo o novo agente.</p>
    </Card>
  );
}

export function PlanPanel({
  project,
  agents,
  onApprove,
  onSave,
  busy,
}: {
  project: SigmaProjectDetailDTO;
  agents: AgentInfoDTO[];
  onApprove: () => Promise<unknown>;
  onSave: (data: ExecutionPlan, baseVersion: number) => Promise<unknown>;
  busy: boolean;
}) {
  const plan = project.plan;
  const [editing, setEditing] = useState<ExecutionPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setEditing(null);
    setError(null);
  }, [plan?.version]);

  if (!plan) {
    return (
      <div className="p-5 text-sm text-fg-subtle">
        Ainda não há plano. Converse com o Sigma sobre o objetivo do projeto e peça para ele elaborar o plano.
      </div>
    );
  }

  const name = (slug: string) => agents.find((a) => a.slug === slug)?.name ?? slug;
  const allowed = project.settings.selectionMode === "manual" ? agents.filter((a) => project.settings.manualAgents.includes(a.slug)) : agents;
  const canEdit = project.status !== "running" && project.status !== "consolidating" && project.status !== "planning";
  const waiting = plan.status === "draft" && project.status === "awaiting_plan_approval";
  const data = editing ?? plan.data;

  const save = async () => {
    setError(null);
    try {
      const clean: ExecutionPlan = { ...editing!, tasks: editing!.tasks.map((t) => ({ ...t, qualityCriteria: t.qualityCriteria.map((c) => c.trim()).filter(Boolean) })) };
      await onSave(clean, plan.version);
      setEditing(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-fg-subtle">
          Plano v{plan.version}
          <Badge tone={plan.status === "approved" ? "success" : plan.status === "draft" ? "warning" : "outline"}>
            {plan.status === "approved" ? "Aprovado" : plan.status === "draft" ? "Aguardando aprovação" : "Substituído"}
          </Badge>
        </div>
        {editing ? (
          <Textarea aria-label="Objetivo geral" rows={2} value={editing.objective} onChange={(e) => setEditing({ ...editing, objective: e.target.value })} className="mt-3 min-h-0" />
        ) : (
          <h3 className="mt-2 text-lg font-semibold tracking-tight">{plan.data.objective}</h3>
        )}
        <p className="mt-2 text-sm text-fg-muted">{data.summary}</p>

        <div className="mt-5 grid grid-cols-3 gap-2 text-center">
          {[
            ["Tarefas", String(plan.estimate.tasks)],
            ["Tokens (estim.)", fmtTokens(plan.estimate.inputTokens + plan.estimate.outputTokens)],
            ["Créditos (estim.)", Math.ceil(plan.estimate.estimatedUsd * 100).toLocaleString("pt-BR")],
          ].map(([k, v]) => (
            <div key={k} className="rounded-md border border-line bg-ink-850 px-2 py-2">
              <div className="text-sm font-medium text-fg">{v}</div>
              <div className="text-[11px] text-fg-subtle">{k}</div>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-2">
          <Label>Equipe {project.settings.selectionMode === "manual" ? "(escolhida por você)" : "(selecionada pelo Sigma)"}</Label>
          {plan.data.team.map((m) => (
            <div key={m.agentSlug} className="text-sm">
              <span className="font-medium text-fg">{name(m.agentSlug)}</span> <span className="text-fg-subtle">— {m.justification}</span>
            </div>
          ))}
        </div>

        {plan.data.recommendedAgents.length > 0 && (
          <Recommendations project={project} recs={plan.data.recommendedAgents} name={name} />
        )}

        <div className="mt-6 flex flex-col gap-5">
          {data.stages.map((s) => (
            <section key={s.key}>
              <Label>{s.name}</Label>
              <p className="mb-2 text-xs text-fg-subtle">{s.description}</p>
              <div className="flex flex-col gap-2">
                {data.tasks
                  .filter((t) => t.stageKey === s.key)
                  .map((t) =>
                    editing ? (
                      <TaskEditor
                        key={t.key}
                        task={t}
                        all={editing.tasks}
                        agents={allowed}
                        stages={editing.stages}
                        onChange={(nt) => setEditing({ ...editing, tasks: editing.tasks.map((x) => (x.key === t.key ? nt : x)) })}
                        onRemove={() =>
                          setEditing({
                            ...editing,
                            tasks: editing.tasks.filter((x) => x.key !== t.key).map((x) => ({ ...x, dependsOn: x.dependsOn.filter((d) => d !== t.key) })),
                          })
                        }
                      />
                    ) : (
                      <div key={t.key} className="rounded-md border border-line bg-ink-850 px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <Badge tone="outline">{t.key}</Badge>
                          <span className="min-w-0 flex-1 truncate text-sm text-fg">{t.title}</span>
                          <span className="text-xs text-fg-subtle">{PRIORITY_LABEL[t.priority]}</span>
                        </div>
                        <div className="mt-1 text-xs text-fg-subtle">
                          {name(t.agentSlug)}
                          {t.dependsOn.length ? ` · depende de ${t.dependsOn.join(", ")}` : ""}
                        </div>
                        <div className="mt-1.5 text-xs text-fg-muted">Entrega: {t.expectedOutput}</div>
                      </div>
                    ),
                  )}
                {editing && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-start"
                    leftIcon={<Plus size={14} />}
                    onClick={() => {
                      let n = editing.tasks.length + 1;
                      while (editing.tasks.some((x) => x.key === `t${n}`)) n++;
                      setEditing({
                        ...editing,
                        tasks: [
                          ...editing.tasks,
                          { key: `t${n}`, stageKey: s.key, title: "Nova tarefa", description: "", agentSlug: allowed[0]?.slug ?? "", dependsOn: [], priority: "medium", expectedOutput: "", qualityCriteria: [""], condition: null, dueDate: null },
                        ],
                      });
                    }}
                  >
                    Adicionar tarefa nesta etapa
                  </Button>
                )}
              </div>
            </section>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-1.5">
          <Label>Critérios de qualidade</Label>
          <ul className="list-disc pl-5 text-sm text-fg-muted">{data.qualityCriteria.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </div>
        {data.risks.length > 0 && (
          <div className="mt-5 flex flex-col gap-1.5">
            <Label>Riscos e atenção</Label>
            <ul className="list-disc pl-5 text-sm text-fg-muted">{data.risks.map((c, i) => <li key={i}>{c}</li>)}</ul>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-line p-4">
        {error && <InlineAlert>{error}</InlineAlert>}
        {editing ? (
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" leftIcon={<X size={16} />} onClick={() => setEditing(null)}>Descartar</Button>
            <Button variant="primary" className="flex-1" loading={busy} leftIcon={<Check size={16} />} onClick={save}>Salvar nova versão</Button>
          </div>
        ) : (
          <>
            {waiting && <Button variant="primary" loading={busy} leftIcon={<Check size={16} />} onClick={() => void onApprove().catch((e) => setError(errorMessage(e)))}>Aprovar plano e iniciar</Button>}
            <Button variant="ghost" size="sm" disabled={!canEdit} leftIcon={<Pencil size={14} />} onClick={() => setEditing(structuredClone(plan.data))}>
              {canEdit ? "Editar plano" : "Pause a execução para editar o plano"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
