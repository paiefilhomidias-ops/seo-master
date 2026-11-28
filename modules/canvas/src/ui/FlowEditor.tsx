"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Background, Controls, MarkerType, MiniMap, ReactFlow, useNodesState, useReactFlow, type Connection, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Button, Input, Select, Textarea } from "@seo-master/ui";
import { Plus, Trash2, X } from "@seo-master/ui/icons";
import type { CanvasTaskDTO, PlanTask } from "@seo-master/contracts";
import type { z } from "zod";
import type { PlanStage as PlanStageSchema } from "@seo-master/contracts";

type PlanStage = z.infer<typeof PlanStageSchema>;
import { autoFlowPositions, nodeTypes, type TaskNodeData } from "./nodes";

export type FlowValue = { stages: PlanStage[]; tasks: PlanTask[] };
export type AgentOption = { slug: string; name: string; icon: string; role?: string };

const Label = ({ children }: { children: React.ReactNode }) => <span className="mb-1 block text-xs uppercase tracking-wide text-fg-subtle">{children}</span>;

/** Reenquadra o Canvas quando um painel lateral abre ou fecha (a área visível muda). */
export function FitOnResize({ dep }: { dep: boolean }) {
  const rf = useReactFlow();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void rf.fitView({ padding: 0.2, maxZoom: 1, duration: 200 }), 250);
    return () => clearTimeout(t);
  }, [dep, rf]);
  return null;
}

export function edgeStyle(target: { condition: PlanTask["condition"] }, live?: { source?: CanvasTaskDTO; target?: CanvasTaskDTO }): Partial<Edge> {
  const cond = target.condition;
  const color = cond ? (cond.when === "yes" ? "#2fa36b" : "#d71920") : "#8f8f8f";
  // Animação somente quando a dependência foi cumprida e a tarefa destino está realmente em execução.
  const animated = Boolean(live?.source?.status === "done" && live?.target && (live.target.status === "running" || live.target.status === "reviewing"));
  const skipped = live?.target?.status === "skipped";
  return {
    markerEnd: { type: MarkerType.ArrowClosed, color },
    style: { stroke: color, strokeDasharray: skipped ? "4 4" : undefined, opacity: skipped ? 0.5 : 1 },
    animated,
    label: cond ? `se ${cond.when === "yes" ? "sim" : "não"}` : undefined,
    labelStyle: { fill: "#b5b5b5", fontSize: 11 },
    labelBgStyle: { fill: "#161616" },
  };
}

/** Editor de uma tarefa do fluxo (instruções, agente, condição, prazo). */
export function TaskEditor({ task, value, agents, onChange, onDelete, onClose }: { task: PlanTask; value: FlowValue; agents: AgentOption[]; onChange: (t: PlanTask) => void; onDelete: () => void; onClose: () => void }) {
  const set = <K extends keyof PlanTask>(k: K, v: PlanTask[K]) => onChange({ ...task, [k]: v });
  const agentOptions = agents.some((a) => a.slug === task.agentSlug) ? agents : [...agents, { slug: task.agentSlug, name: `${task.agentSlug} (não autorizado)`, icon: "Bot" }];
  return (
    <div className="flex flex-col gap-4" data-testid="task-editor">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Editar {task.key}</h3>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Fechar editor"><X size={16} /></Button>
      </div>
      <label className="block">
        <Label>Título</Label>
        <Input value={task.title} onChange={(e) => set("title", e.target.value)} />
      </label>
      <div>
        <Label>Agente responsável</Label>
        <Select label="Agente responsável" placement="bottom" value={task.agentSlug} onChange={(v) => set("agentSlug", v)} options={agentOptions.map((a) => ({ value: a.slug, label: a.name, description: a.role }))} triggerClassName="w-full justify-between border border-line" className="w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label>Etapa</Label>
          <Select label="Etapa" placement="bottom" value={task.stageKey} onChange={(v) => set("stageKey", v)} options={value.stages.map((s) => ({ value: s.key, label: s.name }))} triggerClassName="w-full justify-between border border-line" className="w-full" />
        </div>
        <div>
          <Label>Prioridade</Label>
          <Select label="Prioridade" placement="bottom" value={task.priority} onChange={(v) => set("priority", v as PlanTask["priority"])} options={[{ value: "high", label: "Alta" }, { value: "medium", label: "Média" }, { value: "low", label: "Baixa" }]} triggerClassName="w-full justify-between border border-line" className="w-full" />
        </div>
      </div>
      <label className="block">
        <Label>Instruções para o agente</Label>
        <Textarea rows={5} value={task.description} onChange={(e) => set("description", e.target.value)} className="min-h-0" />
      </label>
      <label className="block">
        <Label>Entrega esperada</Label>
        <Input value={task.expectedOutput} onChange={(e) => set("expectedOutput", e.target.value)} />
      </label>
      <label className="block">
        <Label>Critérios de qualidade (um por linha)</Label>
        <Textarea rows={3} value={task.qualityCriteria.join("\n")} onChange={(e) => set("qualityCriteria", e.target.value.split("\n").map((x) => x.trimStart()).filter((x, i, arr) => x || i === arr.length - 1))} className="min-h-0" />
      </label>
      <div className="rounded-md border border-line p-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-brand" checked={Boolean(task.condition)} onChange={(e) => set("condition", e.target.checked ? { question: "", when: "yes" } : null)} />
          Caminho condicional (sim/não)
        </label>
        {task.condition && (
          <div className="mt-3 flex flex-col gap-3">
            <label className="block">
              <Label>Pergunta avaliada pelo Sigma sobre os resultados das dependências</Label>
              <Textarea rows={2} value={task.condition.question} onChange={(e) => set("condition", { ...task.condition!, question: e.target.value })} className="min-h-0" />
            </label>
            <div>
              <Label>Executar quando a resposta for</Label>
              <Select label="Executar quando" placement="bottom" value={task.condition.when} onChange={(v) => set("condition", { ...task.condition!, when: v as "yes" | "no" })} options={[{ value: "yes", label: "Sim" }, { value: "no", label: "Não" }]} triggerClassName="w-full justify-between border border-line" className="w-full" />
            </div>
            {!task.dependsOn.length && <p className="text-xs text-warning">Conecte uma tarefa anterior: a condição é avaliada sobre o resultado dela.</p>}
          </div>
        )}
      </div>
      <label className="block">
        <Label>Prazo (opcional)</Label>
        <Input type="date" value={task.dueDate ?? ""} onChange={(e) => set("dueDate", e.target.value || null)} />
      </label>
      <p className="text-xs text-fg-subtle">Dependências: {task.dependsOn.length ? task.dependsOn.join(", ") : "nenhuma"} — arraste da saída de uma tarefa até a entrada de outra para conectar; selecione uma conexão e tecle Delete para removê-la.</p>
      <Button variant="danger" size="sm" className="self-start" leftIcon={<Trash2 size={14} />} onClick={onDelete}>Remover tarefa</Button>
    </div>
  );
}

export function nextTaskKey(tasks: PlanTask[]) {
  let n = tasks.length + 1;
  while (tasks.some((t) => t.key === `t${n}`)) n++;
  return `t${n}`;
}

export function newTask(value: FlowValue, agents: AgentOption[]): PlanTask {
  return {
    key: nextTaskKey(value.tasks),
    stageKey: value.stages[0]?.key ?? "s1",
    title: "Nova tarefa",
    description: "Descreva o que o agente deve fazer.",
    agentSlug: agents[0]?.slug ?? "",
    dependsOn: [],
    priority: "medium",
    expectedOutput: "Entrega completa",
    qualityCriteria: ["Atende ao objetivo da tarefa"],
    condition: null,
    dueDate: null,
  };
}

/**
 * Grafo editável de tarefas: conectar = criar dependência, remover conexão =
 * remover dependência. Usado na edição do fluxo real e nos modelos de fluxo.
 */
export function FlowGraphEditor({
  value,
  onChange,
  agents,
  live,
  changedKeys,
  positions: initialPositions,
  selected,
  onSelect,
}: {
  value: FlowValue;
  onChange: (v: FlowValue) => void;
  agents: AgentOption[];
  live?: Map<string, CanvasTaskDTO>;
  changedKeys?: Set<string>;
  positions?: Record<string, { x: number; y: number }>;
  selected: string | null;
  onSelect: (key: string | null) => void;
}) {
  const agentMap = useMemo(() => new Map(agents.map((a) => [a.slug, a])), [agents]);
  const stageName = useMemo(() => new Map(value.stages.map((s) => [s.key, s.name])), [value.stages]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<TaskNodeData>>([]);

  useEffect(() => {
    const auto = autoFlowPositions(value.tasks);
    setNodes((prev) => {
      const pos = new Map(prev.map((n) => [n.id, n.position]));
      return value.tasks.map((t) => {
        const id = `task:${t.key}`;
        const l = live?.get(t.key);
        return {
          id,
          type: "task",
          position: pos.get(id) ?? initialPositions?.[id] ?? auto[id]!,
          selected: selected === t.key,
          data: {
            task: { ...t, status: l?.status, attempts: l?.attempts, issue: l?.issue ?? null, conditionResult: l?.conditionResult ?? null },
            agentName: agentMap.get(t.agentSlug)?.name ?? t.agentSlug,
            agentIcon: agentMap.get(t.agentSlug)?.icon ?? "Bot",
            stageName: stageName.get(t.stageKey) ?? t.stageKey,
            editing: true,
            changed: changedKeys?.has(t.key),
          },
        };
      });
    });
  }, [value, live, agentMap, stageName, changedKeys, initialPositions, selected, setNodes]);

  const edges = useMemo<Edge[]>(
    () => value.tasks.flatMap((t) => t.dependsOn.map((d) => ({ id: `${d}->${t.key}`, source: `task:${d}`, target: `task:${t.key}`, ...edgeStyle(t, { source: live?.get(d), target: live?.get(t.key) }) }))),
    [value.tasks, live],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      const from = c.source?.replace("task:", "");
      const to = c.target?.replace("task:", "");
      if (!from || !to || from === to) return;
      onChange({ ...value, tasks: value.tasks.map((t) => (t.key === to && !t.dependsOn.includes(from) ? { ...t, dependsOn: [...t.dependsOn, from] } : t)) });
    },
    [value, onChange],
  );

  const onEdgesDelete = useCallback(
    (removed: Edge[]) => {
      const drop = new Set(removed.map((e) => e.id));
      onChange({ ...value, tasks: value.tasks.map((t) => ({ ...t, dependsOn: t.dependsOn.filter((d) => !drop.has(`${d}->${t.key}`)) })) });
    },
    [value, onChange],
  );

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onConnect={onConnect}
      onEdgesDelete={onEdgesDelete}
      onNodesDelete={(ns) => {
        const keys = new Set(ns.map((n) => n.id.replace("task:", "")));
        onChange({ ...value, tasks: value.tasks.filter((t) => !keys.has(t.key)).map((t) => ({ ...t, dependsOn: t.dependsOn.filter((d) => !keys.has(d)) })) });
        onSelect(null);
      }}
      onNodeClick={(_, n) => onSelect(n.id.replace("task:", ""))}
      onPaneClick={() => onSelect(null)}
      fitView
      fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
      forceColorMode="dark"
      deleteKeyCode={["Delete", "Backspace"]}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={24} color="#ffffff14" />
      <Controls showInteractive={false} />
      <FitOnResize dep={Boolean(selected)} />
      {!selected && <MiniMap pannable zoomable maskColor="#10101099" nodeColor="#2e2e2e" className="!hidden md:!block" />}
    </ReactFlow>
  );
}

/** Barra para adicionar tarefa/etapa no editor. */
export function EditorToolbar({ value, agents, onChange, onSelect }: { value: FlowValue; agents: AgentOption[]; onChange: (v: FlowValue) => void; onSelect: (k: string) => void }) {
  const [stage, setStage] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="secondary"
        leftIcon={<Plus size={14} />}
        onClick={() => {
          const t = newTask(value, agents);
          onChange({ ...value, tasks: [...value.tasks, t] });
          onSelect(t.key);
        }}
      >
        Nova tarefa
      </Button>
      <form
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (stage.trim().length < 2) return;
          let n = value.stages.length + 1;
          while (value.stages.some((s) => s.key === `s${n}`)) n++;
          onChange({ ...value, stages: [...value.stages, { key: `s${n}`, name: stage.trim(), description: "" }] });
          setStage("");
        }}
      >
        <Input aria-label="Nome da nova etapa" placeholder="Nova etapa" value={stage} onChange={(e) => setStage(e.target.value)} className="h-8 w-36 text-sm" />
        <Button size="sm" variant="ghost" type="submit" disabled={stage.trim().length < 2}>Adicionar etapa</Button>
      </form>
    </div>
  );
}
