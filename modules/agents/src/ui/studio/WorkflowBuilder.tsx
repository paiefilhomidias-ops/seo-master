"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Badge, Button, Card, EmptyState, ErrorState, InlineAlert, Input, LoadingState, Markdown, Select, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Bot, Check, Flag, GitBranch, Play, Plus, Trash2, Workflow } from "@seo-master/ui/icons";
import type { AgentInfoDTO, NodeRunState, WorkflowGraph, WorkflowNode, WorkflowRunDTO } from "@seo-master/contracts";
import { apiRequest } from "@seo-master/ui";
import { useQuery } from "@tanstack/react-query";
import { AgentsNav, type LinkComp } from "../shared";
import { studioApi, studioKeys, useRun, useRuns, useWorkflow, useWorkflows } from "./api";

/* =====================================================================
 * Lista de workflows
 * ===================================================================== */

export function WorkflowsPage({ Link, onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const qc = useQueryClient();
  const list = useWorkflows();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <AgentsNav current="studio" Link={Link} />
      <header className="mt-8 flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Workflows</h1>
        <p className="max-w-2xl text-fg-muted">Fluxos executáveis: conecte etapas com agentes, condições e ramificações. Cada execução consome créditos e respeita a autonomia de cada agente.</p>
      </header>
      <form
        className="mt-6 flex max-w-xl gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try {
            const wf = await studioApi.createWorkflow(name.trim());
            await qc.invalidateQueries({ queryKey: studioKeys.workflows });
            onNavigate(`/agentes/studio/workflows/${wf.id}`);
          } catch (err) {
            setError(errorMessage(err));
          }
        }}
      >
        <Input aria-label="Nome do novo workflow" placeholder="Nome do novo workflow" value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="primary" disabled={name.trim().length < 2} leftIcon={<Plus size={16} />}>Criar</Button>
      </form>
      {error && <InlineAlert className="mt-3">{error}</InlineAlert>}
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <ErrorState description={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : !list.data!.length ? (
        <EmptyState icon={<Workflow size={20} />} title="Nenhum workflow" description="Crie o primeiro para encadear agentes." />
      ) : (
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.data!.map((w) => (
            <Card key={w.id} variant="interactive" padding="md" role="link" tabIndex={0} onClick={() => onNavigate(`/agentes/studio/workflows/${w.id}`)} onKeyDown={(e) => e.key === "Enter" && onNavigate(`/agentes/studio/workflows/${w.id}`)} className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{w.name}</span>
                <Badge tone={w.problems.length ? "warning" : "success"}>{w.problems.length ? "Incompleto" : "Pronto"}</Badge>
              </div>
              <span className="text-xs text-fg-subtle">{w.graph.nodes.length} etapas · v{w.version}</span>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

/* =====================================================================
 * Construtor visual
 * ===================================================================== */

type NodeData = { node: WorkflowNode; run?: NodeRunState; agentName?: string };

const RUN_STYLE: Record<NodeRunState["status"], string> = {
  pending: "border-line-strong",
  running: "border-fg animate-pulse",
  awaiting_approval: "border-warning",
  done: "border-success",
  skipped: "border-line opacity-50",
  failed: "border-brand",
};
const RUN_LABEL: Record<NodeRunState["status"], string> = { pending: "Aguardando", running: "Executando", awaiting_approval: "Aguarda aprovação", done: "Concluída", skipped: "Pulada", failed: "Falhou" };

function FlowNode({ data, selected }: NodeProps<Node<NodeData>>) {
  const n = data.node;
  const icon = { input: <Play size={14} />, agent: <Bot size={14} />, condition: <GitBranch size={14} />, output: <Flag size={14} /> }[n.type];
  const kind = { input: "Entrada", agent: "Agente", condition: "Condição", output: "Saída" }[n.type];
  return (
    <div className={cn("w-56 rounded-lg border-2 bg-ink-850 px-3 py-2.5 text-left shadow-md", data.run ? RUN_STYLE[data.run.status] : selected ? "border-brand-line" : "border-line-strong")}>
      {n.type !== "input" && <Handle type="target" position={Position.Left} className="!size-2.5 !border-0 !bg-fg-subtle" />}
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-fg-subtle">{icon} {kind}</div>
      <div className="mt-1 truncate text-sm font-medium text-fg">{n.data.label}</div>
      {n.type === "agent" && <div className="truncate text-xs text-fg-subtle">{data.agentName ?? n.data.agentSlug}</div>}
      {data.run && <div className="mt-1 text-[11px] text-fg-muted">{RUN_LABEL[data.run.status]}{data.run.decision ? ` · ${data.run.decision === "yes" ? "sim" : "não"}` : ""}</div>}
      {n.type === "condition" ? (
        <>
          <Handle id="yes" type="source" position={Position.Right} style={{ top: "35%" }} className="!size-2.5 !border-0 !bg-success" />
          <Handle id="no" type="source" position={Position.Right} style={{ top: "70%" }} className="!size-2.5 !border-0 !bg-brand" />
          <div className="pointer-events-none absolute -right-7 top-[27%] text-[10px] text-success">sim</div>
          <div className="pointer-events-none absolute -right-7 top-[62%] text-[10px] text-brand">não</div>
        </>
      ) : (
        n.type !== "output" && <Handle type="source" position={Position.Right} className="!size-2.5 !border-0 !bg-fg-subtle" />
      )}
    </div>
  );
}
const nodeTypes = { step: FlowNode };

const toFlow = (g: WorkflowGraph, run: WorkflowRunDTO | undefined, agents: AgentInfoDTO[]) => ({
  nodes: g.nodes.map<Node<NodeData>>((n) => ({ id: n.id, type: "step", position: n.position, data: { node: n, run: run?.nodes[n.id], agentName: n.type === "agent" ? agents.find((a) => a.slug === n.data.agentSlug)?.name : undefined } })),
  edges: g.edges.map<Edge>((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.branch ?? undefined,
    label: e.branch ? (e.branch === "yes" ? "sim" : "não") : undefined,
    markerEnd: { type: MarkerType.ArrowClosed },
    style: { stroke: e.branch === "no" ? "#d71920" : e.branch === "yes" ? "#2fa36b" : "#8f8f8f" },
    labelStyle: { fill: "#b5b5b5", fontSize: 11 },
    labelBgStyle: { fill: "#161616" },
  })),
});

const fromFlow = (nodes: Node<NodeData>[], edges: Edge[]): WorkflowGraph => ({
  nodes: nodes.map((n) => ({ ...n.data.node, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) } })),
  edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, branch: (e.sourceHandle as "yes" | "no" | null) ?? null })),
});

let uid = 0;
const newId = (p: string) => `${p}-${Date.now().toString(36)}${(uid++).toString(36)}`;

function NodeConfig({ node, agents, onChange, onDelete }: { node: WorkflowNode; agents: AgentInfoDTO[]; onChange: (n: WorkflowNode) => void; onDelete: () => void }) {
  const label = (
    <label className="block">
      <span className="mb-1 block text-xs uppercase tracking-wide text-fg-subtle">Nome da etapa</span>
      <Input value={node.data.label} onChange={(e) => onChange({ ...node, data: { ...node.data, label: e.target.value } } as WorkflowNode)} />
    </label>
  );
  return (
    <div className="flex flex-col gap-4">
      {label}
      {node.type === "input" && (
        <label className="block">
          <span className="mb-1 block text-xs uppercase tracking-wide text-fg-subtle">Campos de entrada (chave: rótulo, um por linha)</span>
          <Textarea
            rows={4}
            defaultValue={node.data.fields.map((f) => `${f.key}: ${f.label}`).join("\n")}
            onChange={(e) => {
              const fields = e.target.value.split("\n").map((l) => l.split(":")).filter((p) => p[0]?.trim()).map(([k, ...rest]) => ({ key: k!.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_"), label: rest.join(":").trim() || k!.trim() }));
              if (fields.length) onChange({ ...node, data: { ...node.data, fields } });
            }}
            className="min-h-0"
          />
          <span className="mt-1 block text-xs text-fg-subtle">Use nas tarefas como {"{{entrada.chave}}"}.</span>
        </label>
      )}
      {node.type === "agent" && (
        <>
          <div>
            <span className="mb-1 block text-xs uppercase tracking-wide text-fg-subtle">Agente</span>
            <Select label="Agente" placement="bottom" value={node.data.agentSlug} onChange={(v) => onChange({ ...node, data: { ...node.data, agentSlug: v } })} options={agents.map((a) => ({ value: a.slug, label: a.name, description: a.role }))} triggerClassName="w-full justify-between border border-line" className="w-full" />
          </div>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-wide text-fg-subtle">Tarefa da etapa</span>
            <Textarea rows={5} value={node.data.task} onChange={(e) => onChange({ ...node, data: { ...node.data, task: e.target.value } })} className="min-h-0" />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-wide text-fg-subtle">Saída esperada</span>
            <Input value={node.data.expectedOutput} onChange={(e) => onChange({ ...node, data: { ...node.data, expectedOutput: e.target.value } })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-wide text-fg-subtle">Critérios de qualidade (um por linha)</span>
            <Textarea rows={3} defaultValue={node.data.qualityCriteria.join("\n")} onChange={(e) => onChange({ ...node, data: { ...node.data, qualityCriteria: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) } })} className="min-h-0" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-brand" checked={node.data.requiresApproval} onChange={(e) => onChange({ ...node, data: { ...node.data, requiresApproval: e.target.checked } })} />
            Exigir aprovação antes de executar
          </label>
        </>
      )}
      {node.type === "condition" && (
        <label className="block">
          <span className="mb-1 block text-xs uppercase tracking-wide text-fg-subtle">Pergunta sim/não sobre o resultado anterior</span>
          <Textarea rows={3} value={node.data.question} onChange={(e) => onChange({ ...node, data: { ...node.data, question: e.target.value } })} className="min-h-0" />
          <span className="mt-1 block text-xs text-fg-subtle">Conecte a saída verde (sim) e a vermelha (não).</span>
        </label>
      )}
      {node.type === "output" && (
        <label className="block">
          <span className="mb-1 block text-xs uppercase tracking-wide text-fg-subtle">Critérios de conclusão (um por linha)</span>
          <Textarea rows={4} defaultValue={node.data.completionCriteria.join("\n")} onChange={(e) => onChange({ ...node, data: { ...node.data, completionCriteria: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) } })} className="min-h-0" />
        </label>
      )}
      {node.type !== "input" && <Button variant="danger" size="sm" className="self-start" leftIcon={<Trash2 size={14} />} onClick={onDelete}>Remover etapa</Button>}
    </div>
  );
}

export function WorkflowBuilder({ workflowId, Link }: { workflowId: string; Link: LinkComp }) {
  const qc = useQueryClient();
  const wf = useWorkflow(workflowId);
  const runs = useRuns(workflowId);
  const agentsQ = useQuery({ queryKey: ["agents", "hires-for-workflows"], queryFn: () => apiRequest<{ status: string; agent: AgentInfoDTO }[]>("/agents/hires") });
  const agents = (agentsQ.data ?? []).filter((h) => h.status === "active" && h.agent.available).map((h) => h.agent);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<NodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [runId, setRunId] = useState<string | undefined>();
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const run = useRun(runId);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (wf.data && !dirty) {
      const f = toFlow(wf.data.graph, run.data, agents);
      setNodes(f.nodes);
      setEdges(f.edges);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wf.data?.version, run.data, agentsQ.data]);

  useEffect(() => {
    if (!runId && runs.data?.[0]) setRunId(runs.data[0].id);
  }, [runs.data, runId]);

  const onConnect = useCallback((c: Connection) => {
    setEdges((e) =>
      addEdge(
        { ...c, id: newId("e"), label: c.sourceHandle ? (c.sourceHandle === "yes" ? "sim" : "não") : undefined, markerEnd: { type: MarkerType.ArrowClosed }, style: { stroke: c.sourceHandle === "no" ? "#d71920" : c.sourceHandle === "yes" ? "#2fa36b" : "#8f8f8f" } },
        e.filter((x) => !(x.source === c.source && x.sourceHandle === c.sourceHandle && c.sourceHandle)),
      ),
    );
    setDirty(true);
  }, [setEdges]);

  const add = (type: "agent" | "condition" | "output") => {
    const id = newId(type);
    const position = { x: 200 + nodes.length * 40, y: 260 + (nodes.length % 3) * 60 };
    const node: WorkflowNode =
      type === "agent"
        ? { id, type, position, data: { label: "Nova etapa", agentSlug: agents[0]?.slug ?? "", task: "Descreva a tarefa desta etapa. Use {{entrada.tema}}.", expectedOutput: "", qualityCriteria: [], requiresApproval: false } }
        : type === "condition"
          ? { id, type, position, data: { label: "Condição", question: "O resultado anterior atende ao objetivo?" } }
          : { id, type, position, data: { label: "Resultado", completionCriteria: [] } };
    setNodes((n) => [...n, { id, type: "step", position, data: { node } }]);
    setSelected(id);
    setDirty(true);
  };

  const graph = useMemo(() => fromFlow(nodes, edges), [nodes, edges]);
  const sel = nodes.find((n) => n.id === selected)?.data.node;

  const save = async () => {
    if (!wf.data) return;
    setSaving(true);
    setMsg(null);
    try {
      const updated = await studioApi.updateWorkflow(workflowId, { graph, baseVersion: wf.data.version });
      qc.setQueryData(studioKeys.workflow(workflowId), updated);
      setDirty(false);
      setMsg(updated.problems.length ? { tone: "danger", text: `Salvo, mas ainda não executável: ${updated.problems.join(" ")}` } : { tone: "success", text: "Workflow salvo e pronto para executar." });
    } catch (e) {
      setMsg({ tone: "danger", text: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  if (wf.isLoading) return <LoadingState label="Abrindo workflow…" />;
  if (wf.isError || !wf.data) return <ErrorState title="Workflow não encontrado" description={wf.error ? errorMessage(wf.error) : undefined} />;
  const inputNode = wf.data.graph.nodes.find((n) => n.type === "input");
  const r = run.data;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-4 pt-4 sm:px-8">
        <AgentsNav current="studio" Link={Link} />
        <div className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{wf.data.name}</h1>
            <p className="text-xs text-fg-subtle">v{wf.data.version} · {dirty ? "alterações não salvas" : "salvo"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" leftIcon={<Bot size={14} />} disabled={!agents.length} onClick={() => add("agent")}>Agente</Button>
            <Button variant="secondary" size="sm" leftIcon={<GitBranch size={14} />} onClick={() => add("condition")}>Condição</Button>
            <Button variant="secondary" size="sm" leftIcon={<Flag size={14} />} onClick={() => add("output")}>Saída</Button>
            <Button variant="primary" size="sm" disabled={!dirty} loading={saving} onClick={() => void save()}>Salvar</Button>
          </div>
        </div>
        {!agents.length && <InlineAlert tone="warning" className="mb-3">Nenhum agente ativo. Contrate no Marketplace ou ative um agente do Studio para usá-lo em workflows.</InlineAlert>}
        {msg && <InlineAlert tone={msg.tone} className="mb-3">{msg.text}</InlineAlert>}
        {!dirty && wf.data.problems.length > 0 && !msg && <InlineAlert tone="warning" className="mb-3">Para executar: {wf.data.problems.join(" ")}</InlineAlert>}
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(360px,1fr)_auto] gap-0 border-t border-line lg:grid-cols-[1fr_340px] lg:grid-rows-1">
        <div className="min-h-[360px]" aria-label="Editor visual do workflow">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeDragStop={() => setDirty(true)}
            onNodesDelete={() => setDirty(true)}
            onEdgesDelete={() => setDirty(true)}
            onNodeClick={(_, n) => setSelected(n.id)}
            onPaneClick={() => setSelected(null)}
            fitView
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#2e2e2e" gap={20} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <aside className="flex min-h-0 flex-col gap-5 overflow-y-auto border-t border-line bg-ink-900 p-5 lg:border-l lg:border-t-0">
          {sel ? (
            <>
              <div className="text-xs uppercase tracking-wide text-fg-subtle">Configurar etapa</div>
              <NodeConfig
                node={sel}
                agents={agents}
                onChange={(n) => {
                  setNodes((all) => all.map((x) => (x.id === n.id ? { ...x, data: { ...x.data, node: n, agentName: n.type === "agent" ? agents.find((a) => a.slug === n.data.agentSlug)?.name : undefined } } : x)));
                  setDirty(true);
                }}
                onDelete={() => {
                  setNodes((all) => all.filter((x) => x.id !== sel.id));
                  setEdges((all) => all.filter((e) => e.source !== sel.id && e.target !== sel.id));
                  setSelected(null);
                  setDirty(true);
                }}
              />
            </>
          ) : (
            <>
              <div className="text-xs uppercase tracking-wide text-fg-subtle">Executar</div>
              {inputNode?.type === "input" &&
                inputNode.data.fields.map((f) => (
                  <label key={f.key} className="block">
                    <span className="mb-1 block text-xs text-fg-subtle">{f.label}</span>
                    <Textarea rows={2} value={inputs[f.key] ?? ""} onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })} className="min-h-0" />
                  </label>
                ))}
              <Button
                variant="primary"
                leftIcon={<Play size={16} />}
                disabled={dirty || wf.data.problems.length > 0}
                title={dirty ? "Salve antes de executar" : undefined}
                onClick={async () => {
                  setMsg(null);
                  try {
                    const started = await studioApi.startRun(workflowId, inputs);
                    setRunId(started.id);
                    void qc.invalidateQueries({ queryKey: studioKeys.runs(workflowId) });
                  } catch (e) {
                    setMsg({ tone: "danger", text: errorMessage(e) });
                  }
                }}
              >
                Executar workflow
              </Button>
              {r && (
                <Card padding="sm" className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-fg-subtle">Execução · {r.credits} crédito(s)</span>
                    <Badge tone={r.status === "completed" ? "success" : r.status === "failed" ? "brand" : r.status === "awaiting_approval" ? "warning" : "neutral"}>
                      {{ running: "Executando", awaiting_approval: "Aguarda aprovação", completed: "Concluída", failed: "Falhou", cancelled: "Cancelada" }[r.status]}
                    </Badge>
                  </div>
                  {Object.entries(r.nodes)
                    .filter(([, s]) => s.status === "awaiting_approval")
                    .map(([id, s]) => (
                      <div key={id} className="flex flex-col gap-1 rounded-md border border-warning/40 p-2 text-xs">
                        <span>{wf.data!.graph.nodes.find((n) => n.id === id)?.data.label}: {s.note}</span>
                        <Button size="sm" variant="primary" leftIcon={<Check size={14} />} onClick={() => void studioApi.approve(r.id, id).then(() => run.refetch())}>Aprovar etapa</Button>
                      </div>
                    ))}
                  {Object.entries(r.nodes)
                    .filter(([, s]) => s.status === "failed")
                    .map(([id, s]) => <InlineAlert key={id}>{s.note}</InlineAlert>)}
                  {r.result && (
                    <>
                      <div className={cn("text-xs", r.result.passed ? "text-success" : "text-warning")}>{r.result.passed ? "Critérios de conclusão atendidos" : "Critérios de conclusão não atendidos"}</div>
                      <ul className="text-xs">{r.result.checks.map((c, i) => <li key={i} className={c.met ? "text-fg-muted" : "text-brand"}>{c.met ? "✓" : "✗"} {c.criterion}</li>)}</ul>
                      <details className="rounded-md border border-line bg-ink-950">
                        <summary className="cursor-pointer px-2 py-1.5 text-xs text-fg-subtle">Resultado final</summary>
                        <Markdown className="px-2 pb-2">{r.result.output}</Markdown>
                      </details>
                    </>
                  )}
                  {(r.status === "running" || r.status === "awaiting_approval") && (
                    <Button size="sm" variant="ghost" onClick={() => void studioApi.cancel(r.id).then(() => run.refetch())}>Cancelar execução</Button>
                  )}
                </Card>
              )}
              <p className="text-xs text-fg-subtle">Clique numa etapa para configurá-la. Arraste das bolinhas à direita para conectar.</p>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
