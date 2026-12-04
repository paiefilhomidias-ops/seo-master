"use client";
import { useState, type ReactNode } from "react";
import { AUTO_CATEGORY_LABEL, AUTO_STATUS_LABEL, AUTO_TARGET_LABEL, type AutoExecutionDTO, type AutoStatus, type AutoStepDTO } from "@seo-master/contracts";
import { Badge, Button, Dialog, InlineAlert, Input, LoadingState, cn } from "@seo-master/ui";
import { Globe, Monitor, Pause, Play, Save, Sparkles, X } from "@seo-master/ui/icons";
import { ACTIVE, autoApi, dtt, useAuto, useAutoMutation } from "./api";

const TONE: Record<AutoStatus, "neutral" | "brand" | "success" | "warning" | "outline"> = {
  planning: "outline", queued: "outline", awaiting_approval: "warning", running: "brand", paused: "warning", completed: "success", failed: "brand", cancelled: "neutral",
};
export const StatusBadge = ({ s }: { s: AutoStatus }) => <Badge tone={TONE[s]} data-status={s}>{AUTO_STATUS_LABEL[s]}</Badge>;

const STEP_LABEL: Record<AutoStepDTO["status"], string> = { pending: "Pendente", running: "Em execução", done: "Feita", failed: "Falhou", skipped: "Não executada", cancelled: "Cancelada" };
const stepTone = (s: AutoStepDTO["status"]) => (s === "done" ? "success" : s === "failed" ? "brand" : s === "running" ? "brand" : s === "pending" ? "outline" : "neutral");

export const TargetIcon = ({ t }: { t: string }) => (t === "desktop" ? <Monitor size={14} aria-label="Aplicativo desktop" /> : t === "browser" ? <Globe size={14} aria-label="Navegador" /> : <Sparkles size={14} aria-label="SEO Master" />);

export function Section({ title, actions, children, description }: { title: string; actions?: ReactNode; children: ReactNode; description?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="text-sm text-fg-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export const Stat = ({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) => (
  <div className="rounded-lg border border-line bg-ink-850 p-3" data-testid="stat">
    <p className="text-xs text-fg-muted">{label}</p>
    <p className="text-xl font-semibold tabular-nums">{value}</p>
    {hint && <p className="text-[11px] text-fg-subtle">{hint}</p>}
  </div>
);

export const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn("h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />;

/** Parâmetros em linguagem legível (caminhos, endereço, campos). */
export function ParamsText({ op, params }: { op: string; params: Record<string, unknown> }) {
  const parts: string[] = [];
  if (params.root) parts.push(`pasta ${String(params.root)}`);
  for (const k of ["path", "from", "to", "url", "title"]) if (params[k]) parts.push(`${k === "from" ? "de" : k === "to" ? "para" : ""} ${String(params[k])}`.trim());
  if (Array.isArray(params.selectors)) parts.push(`seletores: ${(params.selectors as string[]).join(", ")}`);
  if (Array.isArray(params.fields)) parts.push(`campos: ${(params.fields as { selector: string; value: string }[]).map((f) => `${f.selector} = "${f.value.slice(0, 60)}"`).join("; ")}`);
  if (typeof params.fromStep === "number") parts.push(`conteúdo da etapa ${params.fromStep + 1}`);
  if (Array.isArray(params.fromSteps)) parts.push(`usa as etapas ${(params.fromSteps as number[]).map((n) => n + 1).join(", ")}`);
  if (typeof params.content === "string") parts.push(`conteúdo: ${params.content.slice(0, 120)}${params.content.length > 120 ? "…" : ""}`);
  if (typeof params.instructions === "string") parts.push(`instruções: ${params.instructions.slice(0, 160)}`);
  return <span className="break-words text-fg-muted" data-op={op}>{parts.join(" · ")}</span>;
}

export function StepList({ steps }: { steps: AutoStepDTO[] }) {
  return (
    <ol className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Etapas">
      {steps.map((s) => (
        <li key={s.id} className="flex flex-col gap-1 p-3 text-sm" data-step={s.idx} data-step-status={s.status}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums text-fg-subtle">{s.idx + 1}.</span>
            <TargetIcon t={s.target} />
            <span className="font-medium">{s.opLabel}</span>
            <Badge tone="outline">{AUTO_CATEGORY_LABEL[s.category]}</Badge>
            {s.gate === "approval" && <Badge tone={s.approved ? "success" : "warning"}>{s.approved ? "Aprovada" : "Requer aprovação"}</Badge>}
            <Badge tone={stepTone(s.status)}>{STEP_LABEL[s.status]}</Badge>
            {s.attempts > 1 && <span className="text-xs text-fg-subtle">{s.attempts} tentativas</span>}
          </div>
          <ParamsText op={s.op} params={s.params} />
          {s.why && <p className="text-xs text-fg-subtle">Motivo: {s.why}</p>}
          {s.resultSummary && <p className="text-sm">{s.resultSummary}</p>}
          {s.error && <p className="text-sm text-brand">{s.error}</p>}
          {s.preview && (
            <details className="text-xs">
              <summary className="cursor-pointer text-fg-subtle">Ver conteúdo obtido (dado externo, não confiável)</summary>
              <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-ink-900 p-2">{s.preview}</pre>
            </details>
          )}
        </li>
      ))}
    </ol>
  );
}

export function ExecutionControls({ e }: { e: AutoExecutionDTO }) {
  const m = useAutoMutation((a: "pause" | "resume" | "cancel") => autoApi.control(e.id, a));
  if (!ACTIVE.includes(e.status)) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {["queued", "running", "awaiting_approval"].includes(e.status) && <Button size="sm" leftIcon={<Pause size={14} />} onClick={() => m.mutate("pause")} loading={m.isPending && m.variables === "pause"}>Pausar</Button>}
      {e.status === "paused" && <Button size="sm" leftIcon={<Play size={14} />} onClick={() => m.mutate("resume")} loading={m.isPending && m.variables === "resume"}>Retomar</Button>}
      <Button size="sm" variant="danger" leftIcon={<X size={14} />} onClick={() => m.mutate("cancel")} loading={m.isPending && m.variables === "cancel"}>Cancelar</Button>
      {m.error && <InlineAlert>{m.error.message}</InlineAlert>}
    </div>
  );
}

/** Resumo de uma execução numa lista. */
export function ExecutionRow({ e, onOpen }: { e: AutoExecutionDTO; onOpen: (id: string) => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-3" data-testid="execution" data-id={e.id} data-status={e.status}>
      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(e.id)}>
        <p className="truncate font-medium">{e.title}</p>
        <p className="text-xs text-fg-muted">
          {e.agentName} · {e.apps.map((a) => AUTO_TARGET_LABEL[a]).join(", ") || "—"} · {e.stepsTotal ? `${e.stepsDone} de ${e.stepsTotal} etapas` : "sem etapas"} · {dtt(e.createdAt)}
          {e.projectName ? ` · projeto ${e.projectName}` : ""}
        </p>
        {e.statusReason && <p className="text-xs text-warning">{e.statusReason}</p>}
      </button>
      <div className="flex items-center gap-2">
        <StatusBadge s={e.status} />
        <ExecutionControls e={e} />
      </div>
    </li>
  );
}

export function ExecutionDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useAuto(["execution", id], () => autoApi.execution(id!), { enabled: Boolean(id), poll: true });
  const e = q.data;
  const [name, setName] = useState("");
  const save = useAutoMutation((n: string) => autoApi.save(id!, n, ""));
  return (
    <Dialog open={Boolean(id)} onClose={onClose} title={e?.title ?? "Execução"} className="max-w-3xl">
      {!e ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-3 text-sm" data-testid="execution-detail" data-status={e.status}>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge s={e.status} />
            <span className="text-fg-muted">Agente: {e.agentName}</span>
            <span className="text-fg-muted">Autonomia: {e.autonomy}</span>
            {e.desktopDevice && <span className="text-fg-muted">Desktop: {e.desktopDevice.name}</span>}
            {e.browserDevice && <span className="text-fg-muted">Navegador: {e.browserDevice.name}</span>}
          </div>
          <p><span className="text-fg-muted">Pedido:</span> {e.request}</p>
          {e.summary && <p className="whitespace-pre-wrap text-fg-muted">{e.summary}</p>}
          <div className="grid gap-1 text-xs text-fg-muted sm:grid-cols-2">
            <span>Criada: {dtt(e.createdAt)}</span>
            <span>Início: {dtt(e.startedAt)}</span>
            <span>Fim: {dtt(e.finishedAt)}</span>
            <span>Permissões usadas: {e.permissions.join(", ") || "—"}</span>
            {e.projectName && <span>Projeto: {e.projectName}</span>}
            {e.taskTitle && <span>Tarefa: {e.taskTitle}{e.completeTask ? " (concluir ao terminar)" : ""}</span>}
          </div>
          {e.statusReason && <InlineAlert tone="warning">{e.statusReason}</InlineAlert>}
          {e.error && <InlineAlert>{e.error}</InlineAlert>}
          <ExecutionControls e={e} />
          {e.steps && e.steps.length > 0 ? <StepList steps={e.steps} /> : <p className="text-fg-muted">{e.status === "planning" ? "O agente está montando o plano." : "Nenhuma etapa foi criada."}</p>}
          {e.producedFiles && e.producedFiles.length > 0 && (
            <div>
              <p className="font-medium">Arquivos produzidos no projeto</p>
              <ul className="list-inside list-disc text-fg-muted">{e.producedFiles.map((f) => <li key={f.id}><a className="underline" href={`/api/files/${f.id}/content`} target="_blank" rel="noreferrer">{f.name}</a></li>)}</ul>
            </div>
          )}
          {e.approvals && e.approvals.length > 0 && (
            <div>
              <p className="font-medium">Aprovações</p>
              <ul className="text-fg-muted">{e.approvals.map((a) => <li key={a.id}>{dtt(a.createdAt)} · {a.status === "pending" ? "pendente" : a.status === "approved" ? "aprovada" : a.status === "rejected" ? "recusada" : "cancelada"}{a.decidedVia ? ` (${a.decidedVia === "web" ? "SEO Master" : a.decidedVia})` : ""}{a.note ? ` — ${a.note}` : ""}</li>)}</ul>
            </div>
          )}
          {e.status === "completed" && !e.automationId && e.steps && e.steps.length > 0 && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(ev) => { ev.preventDefault(); if (name.trim()) save.mutate(name.trim()); }}>
              <label className="min-w-56 flex-1 text-xs text-fg-muted">Salvar como automação reutilizável
                <Input className="mt-1" value={name} onChange={(ev) => setName(ev.target.value)} placeholder="Ex.: Organizar roteiros da semana" />
              </label>
              <Button type="submit" size="sm" leftIcon={<Save size={14} />} loading={save.isPending} disabled={!name.trim()}>Salvar</Button>
              {save.isSuccess && <span className="text-xs text-success">Salva em Automações.</span>}
              {save.error && <InlineAlert>{save.error.message}</InlineAlert>}
            </form>
          )}
        </div>
      )}
    </Dialog>
  );
}
