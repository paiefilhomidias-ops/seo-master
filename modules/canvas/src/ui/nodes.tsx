"use client";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { AgentAvatar, Badge, cn } from "@seo-master/ui";
import { AlertTriangle, Calendar, GitBranch, Sigma } from "@seo-master/ui/icons";
import { AgentIcon } from "@seo-master/module-agents/ui";
import { PRIORITY_LABEL, TASK_STATUS } from "@seo-master/module-sigma/ui";
import type { CanvasAgentDTO, CanvasAgentState, CanvasGroup, CanvasStateDTO, CanvasTaskDTO, ExecutionPlan, TaskStatus } from "@seo-master/contracts";

/* ---------------- Rótulos ---------------- */

export const AGENT_STATE: Record<CanvasAgentState, { label: string; dot: string; tone: "neutral" | "brand" | "success" | "warning" | "outline" }> = {
  available: { label: "Disponível", dot: "bg-fg-subtle", tone: "outline" },
  waiting: { label: "Aguardando tarefa", dot: "bg-fg-muted", tone: "outline" },
  planning: { label: "Planejando", dot: "bg-fg", tone: "neutral" },
  running: { label: "Executando", dot: "bg-fg", tone: "neutral" },
  awaiting_approval: { label: "Aguardando aprovação", dot: "bg-warning", tone: "warning" },
  done: { label: "Concluído", dot: "bg-success", tone: "success" },
  error: { label: "Com erro", dot: "bg-brand", tone: "brand" },
  paused: { label: "Pausado", dot: "bg-fg-subtle", tone: "outline" },
};

/** Borda do cartão de tarefa por estado real. */
const TASK_BORDER: Record<TaskStatus, string> = {
  pending: "border-line-strong",
  awaiting_approval: "border-warning",
  queued: "border-line-strong",
  running: "border-fg",
  reviewing: "border-fg-muted",
  needs_user: "border-warning",
  done: "border-success",
  failed: "border-brand",
  blocked: "border-brand",
  cancelled: "border-line opacity-60",
  skipped: "border-line opacity-60",
};

export const GROUP_COLOR: Record<CanvasGroup["color"], { frame: string; label: string; name: string }> = {
  neutral: { frame: "border-line-strong bg-ink-800/30", label: "text-fg-muted", name: "Grafite" },
  red: { frame: "border-brand-line bg-brand-soft/40", label: "text-fg", name: "Vermelho" },
  green: { frame: "border-success/40 bg-success-soft/40", label: "text-success", name: "Verde" },
  amber: { frame: "border-warning/40 bg-warning-soft/40", label: "text-warning", name: "Âmbar" },
};

/** Animação só reflete trabalho real em andamento (e respeita "reduzir movimento"). */
const workingPulse = "motion-safe:animate-pulse";

/* ---------------- Nós ---------------- */

export type SigmaNodeData = { sigma: CanvasStateDTO["sigma"]; projectStatus: string };
export type AgentNodeData = { agent: CanvasAgentDTO; dim?: boolean; leaderOf?: string[] };
export type TaskNodeData = {
  task: Pick<CanvasTaskDTO, "key" | "title" | "agentSlug" | "priority" | "condition" | "dueDate"> & Partial<Pick<CanvasTaskDTO, "status" | "attempts" | "issue" | "conditionResult">>;
  agentName: string;
  agentIcon: string;
  stageName: string;
  editing?: boolean;
  dim?: boolean;
  changed?: boolean;
};
export type GroupNodeData = { group: CanvasGroup; width: number; height: number; team?: boolean; paused?: boolean };

function StateLine({ state, detail }: { state: CanvasAgentState; detail: string }) {
  const s = AGENT_STATE[state];
  return (
    <div className="mt-2 flex items-start gap-1.5 text-[11px] leading-tight">
      <span className={cn("mt-1 size-1.5 shrink-0 rounded-full", s.dot, (state === "running" || state === "planning") && workingPulse)} aria-hidden />
      <span>
        <span className="font-medium text-fg">{s.label}</span>
        <span className="block text-fg-subtle line-clamp-2">{detail}</span>
      </span>
    </div>
  );
}

export function SigmaNode({ data, selected }: NodeProps<Node<SigmaNodeData>>) {
  return (
    <div className={cn("w-60 rounded-xl border-2 bg-ink-850 px-3 py-3 shadow-md", selected ? "border-brand-line" : "border-line-strong")} data-testid="canvas-node-sigma">
      <div className="flex items-center gap-2.5">
        <AgentAvatar icon={<Sigma size={20} />} size={44} active />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-fg">Sigma Agent</div>
          <div className="truncate text-xs text-fg-subtle">Coordenador do projeto</div>
        </div>
      </div>
      <StateLine state={data.sigma.state} detail={data.sigma.stateDetail} />
      <Handle type="source" position={Position.Right} className="!size-2 !border-0 !bg-fg-subtle" isConnectable={false} />
    </div>
  );
}

export function AgentNode({ data, selected }: NodeProps<Node<AgentNodeData>>) {
  const a = data.agent;
  const pct = a.progress.total ? Math.round((a.progress.done / a.progress.total) * 100) : 0;
  return (
    <div className={cn("w-60 rounded-xl border-2 bg-ink-850 px-3 py-3 shadow-md transition-opacity", selected ? "border-brand-line" : "border-line-strong", data.dim && "opacity-40")} data-testid={`canvas-node-agent-${a.slug}`}>
      <Handle type="target" position={Position.Left} className="!size-2 !border-0 !bg-fg-subtle" isConnectable={false} />
      <div className="flex items-center gap-2.5">
        <AgentIcon name={a.icon} size={44} active={a.authorized} />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-fg">{a.name}</div>
          <div className="truncate text-xs text-fg-subtle">{a.specialty || a.role}</div>
        </div>
      </div>
      {!!data.leaderOf?.length && <Badge tone="brand" className="mt-2">Líder · {data.leaderOf.join(", ")}</Badge>}
      <StateLine state={a.state} detail={a.stateDetail} />
      {a.currentTask && (
        <div className="mt-2 truncate rounded-md bg-ink-800 px-2 py-1 text-[11px] text-fg-muted">
          <span className="text-fg-subtle">Tarefa atual: </span>
          {a.currentTask.key} — {a.currentTask.title}
        </div>
      )}
      {a.progress.total > 0 && (
        <div className="mt-2">
          <div className="flex justify-between text-[10px] text-fg-subtle">
            <span>Progresso</span>
            <span>{a.progress.done}/{a.progress.total}</span>
          </div>
          <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-ink-600" role="progressbar" aria-label={`Progresso de ${a.name}`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-success" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}
      <Handle type="source" position={Position.Right} className="!size-2 !border-0 !bg-fg-subtle" isConnectable={false} />
    </div>
  );
}

export function TaskNode({ data, selected }: NodeProps<Node<TaskNodeData>>) {
  const t = data.task;
  const st = t.status ? TASK_STATUS[t.status] : null;
  return (
    <div
      className={cn(
        "w-64 rounded-lg border-2 bg-ink-850 px-3 py-2.5 text-left shadow-md transition-opacity",
        t.status ? TASK_BORDER[t.status] : "border-line-strong border-dashed",
        selected && "ring-2 ring-brand-line",
        data.dim && "opacity-40",
      )}
      data-testid={`canvas-node-task-${t.key}`}
    >
      <Handle type="target" position={Position.Left} isConnectable={Boolean(data.editing)} className="!size-2.5 !border-0 !bg-fg-subtle" />
      <div className="flex items-center justify-between gap-2 text-[11px] text-fg-subtle">
        <span className="truncate uppercase tracking-wide">{t.key} · {data.stageName}</span>
        {data.changed && <span className="text-warning">alterada</span>}
      </div>
      <div className="mt-0.5 line-clamp-2 text-sm font-medium text-fg">{t.title}</div>
      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-fg-muted">
        <AgentIcon name={data.agentIcon} size={18} />
        <span className="truncate">{data.agentName}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {st ? (
          <Badge tone={st.tone} className={cn(t.status === "running" && workingPulse)}>{st.label}</Badge>
        ) : (
          <Badge tone="outline">Nova</Badge>
        )}
        <Badge tone="outline">{PRIORITY_LABEL[t.priority]}</Badge>
        {t.attempts ? <Badge tone="outline">{t.attempts}× execuções</Badge> : null}
      </div>
      {t.condition && (
        <div className="mt-1.5 flex items-start gap-1 text-[11px] text-fg-muted">
          <GitBranch size={12} className="mt-0.5 shrink-0" />
          <span className="line-clamp-2">
            Se “{t.condition.question}” = {t.condition.when === "yes" ? "sim" : "não"}
            {t.conditionResult && <span className="text-fg"> · avaliado: {t.conditionResult.decision === "yes" ? "sim" : "não"}</span>}
          </span>
        </div>
      )}
      {t.dueDate && (
        <div className="mt-1 flex items-center gap-1 text-[11px] text-fg-subtle">
          <Calendar size={12} /> Prazo {t.dueDate}
        </div>
      )}
      {t.issue && (
        <div className="mt-1.5 flex items-start gap-1 text-[11px] text-brand">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span className="line-clamp-2">{t.issue}</span>
        </div>
      )}
      <Handle type="source" position={Position.Right} isConnectable={Boolean(data.editing)} className="!size-2.5 !border-0 !bg-fg-subtle" />
    </div>
  );
}

export function GroupNode({ data, selected }: NodeProps<Node<GroupNodeData>>) {
  const c = GROUP_COLOR[data.group.color];
  return (
    <div className={cn("rounded-2xl border-2", data.team ? "border-solid" : "border-dashed", c.frame, selected && "ring-2 ring-brand-line")} style={{ width: data.width, height: data.height }} data-testid={`canvas-group-${data.group.id}`}>
      <div className={cn("px-3 pt-1.5 text-xs font-semibold uppercase tracking-wide", c.label)}>
        {data.team ? `Equipe · ${data.group.name}${data.paused ? " (pausada)" : ""}` : data.group.name}
      </div>
    </div>
  );
}

export const nodeTypes = { sigma: SigmaNode, agent: AgentNode, task: TaskNode, canvasGroup: GroupNode };

/* ---------------- Layout automático ---------------- */

/** Profundidade topológica (caminho mais longo) — colunas do fluxo. */
export function autoFlowPositions(tasks: { key: string; dependsOn: string[] }[]) {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const depth = new Map<string, number>();
  const visit = (k: string, seen: Set<string>): number => {
    if (depth.has(k)) return depth.get(k)!;
    if (seen.has(k)) return 0;
    seen.add(k);
    const deps = byKey.get(k)?.dependsOn.filter((d) => byKey.has(d)) ?? [];
    const d = deps.length ? Math.max(...deps.map((x) => visit(x, seen))) + 1 : 0;
    depth.set(k, d);
    return d;
  };
  const rows = new Map<number, number>();
  const out: Record<string, { x: number; y: number }> = {};
  for (const t of tasks) {
    const d = visit(t.key, new Set());
    const r = rows.get(d) ?? 0;
    rows.set(d, r + 1);
    out[`task:${t.key}`] = { x: d * 320, y: r * 190 };
  }
  return out;
}

/**
 * Equipe: Sigma à esquerda; agentes em colunas pela ordem de dependência das
 * suas tarefas (quem entrega primeiro fica antes), sem tarefas por último.
 */
export function autoTeamPositions(agents: { slug: string }[], tasks: { key: string; agentSlug: string; dependsOn: string[] }[] = []) {
  const flow = autoFlowPositions(tasks);
  const depth = new Map<string, number>();
  for (const t of tasks) {
    const d = Math.round((flow[`task:${t.key}`]?.x ?? 0) / 320);
    depth.set(t.agentSlug, Math.min(depth.get(t.agentSlug) ?? d, d));
  }
  const maxDepth = Math.max(-1, ...depth.values());
  const cols = new Map<number, number>();
  const out: Record<string, { x: number; y: number }> = {};
  for (const a of agents) {
    const col = depth.get(a.slug) ?? maxDepth + 1;
    const row = cols.get(col) ?? 0;
    cols.set(col, row + 1);
    out[`agent:${a.slug}`] = { x: 380 + col * 320, y: row * 230 };
  }
  const tallest = Math.max(1, ...cols.values());
  out.sigma = { x: 0, y: ((tallest - 1) * 230) / 2 + 30 };
  return out;
}

/** Tamanhos aproximados dos nós (para o enquadramento dos grupos). */
const SIZE: Record<string, { w: number; h: number }> = { sigma: { w: 240, h: 130 }, agent: { w: 240, h: 190 }, task: { w: 256, h: 150 } };
export const nodeSize = (id: string) => SIZE[id === "sigma" ? "sigma" : id.startsWith("agent:") ? "agent" : "task"]!;

export function groupBounds(group: CanvasGroup, positions: Record<string, { x: number; y: number }>, measured: Record<string, { width: number; height: number }> = {}) {
  const size = (m: string) => (measured[m] ? { w: measured[m]!.width, h: measured[m]!.height } : nodeSize(m));
  const pts = group.members.map((m) => (positions[m] ? { ...positions[m]!, ...size(m) } : null)).filter((x): x is { x: number; y: number; w: number; h: number } => Boolean(x));
  if (!pts.length) return null;
  const pad = 24;
  const x = Math.min(...pts.map((p) => p.x)) - pad;
  const y = Math.min(...pts.map((p) => p.y)) - pad - 18;
  const w = Math.max(...pts.map((p) => p.x + p.w)) + pad - x;
  const h = Math.max(...pts.map((p) => p.y + p.h)) + pad - y;
  return { x, y, w, h };
}

/** Diferenças legíveis entre o plano atual e o fluxo editado (para confirmação). */
export function describeChanges(before: ExecutionPlan, after: ExecutionPlan, agentName: (s: string) => string) {
  const out: string[] = [];
  const old = new Map(before.tasks.map((t) => [t.key, t]));
  const neu = new Map(after.tasks.map((t) => [t.key, t]));
  for (const t of after.tasks) if (!old.has(t.key)) out.push(`Nova tarefa ${t.key} — ${t.title} (${agentName(t.agentSlug)})${t.dependsOn.length ? `, depois de ${t.dependsOn.join(", ")}` : ""}`);
  for (const t of before.tasks) if (!neu.has(t.key)) out.push(`Tarefa removida ${t.key} — ${t.title}`);
  for (const t of after.tasks) {
    const o = old.get(t.key);
    if (!o) continue;
    if (o.agentSlug !== t.agentSlug) out.push(`${t.key}: redistribuída de ${agentName(o.agentSlug)} para ${agentName(t.agentSlug)}`);
    const added = t.dependsOn.filter((d) => !o.dependsOn.includes(d));
    const removed = o.dependsOn.filter((d) => !t.dependsOn.includes(d));
    if (added.length) out.push(`${t.key}: passa a depender de ${added.join(", ")}`);
    if (removed.length) out.push(`${t.key}: deixa de depender de ${removed.join(", ")}`);
    if (JSON.stringify(o.condition) !== JSON.stringify(t.condition)) out.push(t.condition ? `${t.key}: condição “${t.condition.question}” (${t.condition.when === "yes" ? "sim" : "não"})` : `${t.key}: condição removida`);
    if (o.title !== t.title || o.description !== t.description || o.expectedOutput !== t.expectedOutput || JSON.stringify(o.qualityCriteria) !== JSON.stringify(t.qualityCriteria)) out.push(`${t.key}: instruções alteradas`);
    if (o.priority !== t.priority || o.stageKey !== t.stageKey || o.dueDate !== t.dueDate) out.push(`${t.key}: prioridade, etapa ou prazo alterados`);
  }
  return out;
}
