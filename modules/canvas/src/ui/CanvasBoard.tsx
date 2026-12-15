"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Background, Controls, MarkerType, MiniMap, ReactFlow, type Edge, type Node, type NodeChangeset } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ActionMenu, Badge, Button, ConfirmDialog, Dialog, ErrorState, InlineAlert, Input, LoadingState, Select, Textarea, cn, errorMessage, ApiRequestError } from "@seo-master/ui";
import { ArrowRight, Group, History, LayoutGrid, ListChecks, LayoutTemplate, Monitor, Pause, Pencil, Play, Save, Sigma, Ungroup, Workflow } from "@seo-master/ui/icons";
import { PROJECT_STATUS } from "@seo-master/module-sigma/ui";
import type { CanvasGroup, CanvasStateDTO, ExecutionPlan, PlanTask, TemplateCheckDTO } from "@seo-master/contracts";
import { canvasApi, canvasKeys, useCanvasLive, useCanvasState, useTemplates, type LiveStatus } from "./api";
import { AgentPanel, SigmaPanel, TaskPanel, type Selection } from "./DetailPanel";
import { EditorToolbar, FitOnResize, FlowGraphEditor, TaskEditor, edgeStyle, type AgentOption } from "./FlowEditor";
import { HistoryPanel } from "./HistoryPanel";
import { WorkTasksPanel } from "./WorkTasksPanel";
import { AutomationsPanel } from "./AutomationsPanel";
import { GROUP_COLOR, autoFlowPositions, autoTeamPositions, describeChanges, groupBounds, nodeTypes } from "./nodes";
import type { LinkComp } from "./CanvasHome";

type Pos = Record<string, { x: number; y: number }>;
type View = "flow" | "team";

function LiveIndicator({ status }: { status: LiveStatus }) {
  const map = {
    live: { dot: "bg-success", text: "Ao vivo", title: "Conectado: o Canvas recebe as mudanças em tempo real." },
    connecting: { dot: "bg-warning", text: "Conectando…", title: "Tentando conectar às atualizações em tempo real." },
    offline: { dot: "bg-fg-subtle", text: "Atualização periódica", title: "Sem conexão em tempo real; a tela é atualizada periodicamente." },
  }[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-fg-muted" title={map.title} data-testid="live-indicator" data-status={status}>
      <span className={cn("size-2 rounded-full", map.dot)} aria-hidden />
      {map.text}
    </span>
  );
}

const ViewToggle = ({ value, onChange }: { value: View; onChange: (v: View) => void }) => (
  <div role="radiogroup" aria-label="Visão do Canvas" className="inline-flex rounded-md border border-line bg-ink-850 p-0.5">
    {(
      [
        ["flow", "Fluxo de tarefas"],
        ["team", "Equipe"],
      ] as const
    ).map(([v, l]) => (
      <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={cn("rounded px-2.5 py-1 text-xs font-medium transition-colors", value === v ? "bg-ink-700 text-fg" : "text-fg-subtle hover:text-fg")}>
        {l}
      </button>
    ))}
  </div>
);

let gid = 0;
const newGroupId = () => `g${Date.now().toString(36)}${(gid++).toString(36)}`;

export function CanvasBoard({ projectId, Link, onNavigate }: { projectId: string; Link: LinkComp; onNavigate: (href: string) => void }) {
  const qc = useQueryClient();
  const live = useCanvasLive(projectId);
  const q = useCanvasState(projectId, live);
  const s = q.data;

  const [view, setView] = useState<View>("flow");
  const [selection, setSelection] = useState<Selection>(null);
  const [groupSel, setGroupSel] = useState<string | null>(null);
  const [side, setSide] = useState<"detail" | "history" | "work" | "automation" | null>(null);
  const [positions, setPositions] = useState<Pos>({});
  const [groups, setGroups] = useState<CanvasGroup[]>([]);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // Tamanhos medidos pelo React Flow (nós controlados): evitam remedições e enquadram os grupos com precisão.
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"group" | "saveTemplate" | "applyTemplate" | "confirmFlow" | "reset" | null>(null);

  // Edição do fluxo real
  const [draft, setDraft] = useState<ExecutionPlan | null>(null);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [flowError, setFlowError] = useState<string[] | null>(null);

  useEffect(() => {
    if (s && !dirty) {
      setPositions(s.layout.data.positions);
      setGroups(s.layout.data.groups);
      setLayoutVersion(s.layout.version);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.layout.version]);

  useEffect(() => {
    if (s && !s.tasks.length && !s.plan) setView("team");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(s)]);

  const agentMap = useMemo(() => new Map((s?.agents ?? []).map((a) => [a.slug, a])), [s?.agents]);
  const agentName = useCallback((slug: string) => agentMap.get(slug)?.name ?? slug, [agentMap]);
  const authorizedAgents: AgentOption[] = useMemo(() => (s?.agents ?? []).filter((a) => a.authorized).map((a) => ({ slug: a.slug, name: a.name, icon: a.icon, role: a.specialty })), [s?.agents]);

  // Tarefas exibidas: as reais do plano aprovado; sem elas, prévia do plano em rascunho.
  const preview = Boolean(s && !s.tasks.length && s.plan);
  const flowTasks = useMemo(() => {
    if (!s) return [];
    if (s.tasks.length) return s.tasks;
    return (s.plan?.data.tasks ?? []).map((t) => ({ ...t, status: undefined, attempts: 0, issue: null, conditionResult: null, startedAt: null, finishedAt: null }));
  }, [s]);
  const stageName = useMemo(() => new Map((s?.stages ?? s?.plan?.data.stages ?? []).map((x) => [x.key, x.name])), [s]);
  const liveTasks = useMemo(() => new Map((s?.tasks ?? []).map((t) => [t.key, t])), [s?.tasks]);
  const teamAgents = useMemo(() => (s?.agents ?? []).filter((a) => a.inTeam || a.authorized), [s?.agents]);

  const auto = useMemo<Pos>(() => (view === "flow" ? autoFlowPositions(flowTasks) : autoTeamPositions(teamAgents, s?.tasks ?? [])), [view, flowTasks, teamAgents, s?.tasks]);
  const posOf = useCallback((id: string) => positions[id] ?? auto[id] ?? { x: 0, y: 0 }, [positions, auto]);

  const baseNodes = useMemo<Node[]>(() => {
    if (!s) return [];
    if (view === "flow")
      return flowTasks.map((t) => ({
        id: `task:${t.key}`,
        type: "task",
        position: posOf(`task:${t.key}`),
        selected: selectedIds.includes(`task:${t.key}`),
        data: { task: t, agentName: agentName(t.agentSlug), agentIcon: agentMap.get(t.agentSlug)?.icon ?? "Bot", stageName: stageName.get(t.stageKey) ?? t.stageKey },
      }));
    return [
      { id: "sigma", type: "sigma", position: posOf("sigma"), selected: selectedIds.includes("sigma"), data: { sigma: s.sigma, projectStatus: s.project.status } },
      ...teamAgents.map((a) => ({ id: `agent:${a.slug}`, type: "agent", position: posOf(`agent:${a.slug}`), selected: selectedIds.includes(`agent:${a.slug}`), data: { agent: a, dim: !a.inTeam, leaderOf: s.teams.filter((t) => t.leaderSlug === a.slug).map((t) => t.name) } })),
    ];
  }, [s, view, flowTasks, teamAgents, posOf, selectedIds, agentName, agentMap, stageName]);

  const measuredNodes = useMemo(() => baseNodes.map((n) => (measured[n.id] ? { ...n, measured: measured[n.id] } : n)), [baseNodes, measured]);
  const visibleIds = useMemo(() => new Set(baseNodes.map((n) => n.id)), [baseNodes]);
  const allPos = useMemo(() => Object.fromEntries(baseNodes.map((n) => [n.id, n.position])), [baseNodes]);
  const groupNodes = useMemo<Node[]>(
    () =>
      groups.flatMap((g) => {
        const b = groupBounds({ ...g, members: g.members.filter((m) => visibleIds.has(m)) }, allPos, measured);
        return b ? [{ id: `group:${g.id}`, type: "canvasGroup", position: { x: b.x, y: b.y }, zIndex: -1, selected: groupSel === g.id, data: { group: g, width: b.w, height: b.h }, style: { zIndex: -1 } }] : [];
      }),
    [groups, visibleIds, allPos, groupSel, measured],
  );
  // Equipes reais (AI Teams) na visão de equipe: moldura calculada, não arrastável.
  const teamFrames = useMemo<Node[]>(
    () =>
      view !== "team" || !s
        ? []
        : s.teams.flatMap((t) => {
            const b = groupBounds({ id: t.id, name: t.name, color: t.color, members: t.members.map((m) => `agent:${m}`).filter((m) => visibleIds.has(m)) }, allPos, measured);
            return b ? [{ id: `team:${t.id}`, type: "canvasGroup", position: { x: b.x - 10, y: b.y - 12 }, zIndex: -2, draggable: false, selectable: false, data: { group: { id: t.id, name: t.name, color: t.color, members: [] }, width: b.w + 20, height: b.h + 22, team: true, paused: t.status === "paused" }, style: { zIndex: -2 } }] : [];
          }),
    [view, s, visibleIds, allPos, measured],
  );
  const nodes = useMemo(() => [...teamFrames, ...groupNodes, ...measuredNodes], [teamFrames, groupNodes, measuredNodes]);

  const edges = useMemo<Edge[]>(() => {
    if (!s) return [];
    if (view === "flow") return flowTasks.flatMap((t) => t.dependsOn.map((d) => ({ id: `${d}->${t.key}`, source: `task:${d}`, target: `task:${t.key}`, ...edgeStyle(t, { source: liveTasks.get(d), target: liveTasks.get(t.key) }) })));
    const out: Edge[] = teamAgents
      .filter((a) => a.inTeam)
      .map((a) => ({ id: `sigma->${a.slug}`, source: "sigma", target: `agent:${a.slug}`, animated: a.state === "running", style: { stroke: "#3a3a3a" } }));
    // Dependências entre agentes, derivadas das dependências entre as tarefas.
    const pairs = new Map<string, string[]>();
    for (const t of s.tasks)
      for (const d of t.dependsOn) {
        const from = liveTasks.get(d)?.agentSlug;
        if (!from || from === t.agentSlug) continue;
        const k = `${from}|${t.agentSlug}`;
        pairs.set(k, [...(pairs.get(k) ?? []), `${d}→${t.key}`]);
      }
    for (const [k, labels] of pairs) {
      const [from, to] = k.split("|");
      out.push({ id: `dep:${k}`, source: `agent:${from}`, target: `agent:${to}`, label: labels.join(", "), markerEnd: { type: MarkerType.ArrowClosed, color: "#8f8f8f" }, style: { stroke: "#8f8f8f", strokeDasharray: "5 4" }, labelStyle: { fill: "#b5b5b5", fontSize: 10 }, labelBgStyle: { fill: "#161616" } });
    }
    return out;
  }, [s, view, flowTasks, teamAgents, liveTasks]);

  const onNodesChange = useCallback(
    (changes: NodeChangeset<Node>) => {
      for (const c of changes.toArray()) {
        if (c.id.startsWith("team:")) continue;
        if (c.type === "position" && c.position) {
          if (c.id.startsWith("group:")) {
            // Mover o grupo move seus membros (só organização visual).
            const g = groups.find((x) => `group:${x.id}` === c.id);
            const current = groupNodes.find((n) => n.id === c.id)?.position;
            if (!g || !current) continue;
            const dx = c.position.x - current.x;
            const dy = c.position.y - current.y;
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
            setPositions((p) => {
              const next = { ...p };
              for (const m of g.members) if (visibleIds.has(m)) next[m] = { x: posOf(m).x + dx, y: posOf(m).y + dy };
              return next;
            });
            setDirty(true);
          } else {
            // Clique sem arrasto também emite posição: só marca alteração se o nó realmente se moveu.
            const cur = posOf(c.id);
            if (Math.abs(cur.x - c.position.x) < 1 && Math.abs(cur.y - c.position.y) < 1) continue;
            setPositions((p) => ({ ...p, [c.id]: c.position! }));
            setDirty(true);
          }
        }
        if (c.type === "dimensions" && c.dimensions && !c.id.startsWith("group:")) {
          const d = c.dimensions;
          setMeasured((m) => (m[c.id]?.width === d.width && m[c.id]?.height === d.height ? m : { ...m, [c.id]: d }));
        }
        if (c.type === "select" && !c.id.startsWith("group:")) setSelectedIds((ids) => (c.selected ? [...new Set([...ids, c.id])] : ids.filter((x) => x !== c.id)));
      }
    },
    [groups, groupNodes, visibleIds, posOf],
  );

  const onNodeClick = (_: unknown, n: Node) => {
    if (n.id.startsWith("team:")) return;
    if (n.id.startsWith("group:")) {
      setGroupSel(n.id.slice(6));
      setSelection(null);
      setSide("detail");
      return;
    }
    setGroupSel(null);
    setSelection(n.id === "sigma" ? { kind: "sigma" } : n.id.startsWith("agent:") ? { kind: "agent", slug: n.id.slice(6) } : { kind: "task", key: n.id.slice(5) });
    setSide("detail");
  };

  const run = async (label: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(label);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg({ tone: "success", text: ok });
      await qc.invalidateQueries({ queryKey: canvasKeys.all(projectId) });
      return true;
    } catch (e) {
      setMsg({ tone: "danger", text: errorMessage(e) });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const saveLayout = () =>
    run(
      "layout",
      async () => {
        // Só posições de nós existentes; grupos sem membros são descartados.
        const keep = Object.fromEntries(Object.entries(positions).map(([k, v]) => [k, { x: Math.round(v.x), y: Math.round(v.y) }]));
        const r = await canvasApi.saveLayout(projectId, { positions: keep, groups: groups.filter((g) => g.members.length) }, layoutVersion);
        setLayoutVersion(r.version);
        setDirty(false);
      },
      "Layout salvo. A execução não foi alterada.",
    );

  if (q.isLoading) return <LoadingState className="h-full" label="Carregando o Canvas…" />;
  if (q.isError || !s) return <ErrorState className="m-8" description={errorMessage(q.error)} onRetry={() => void q.refetch()} />;

  const st = PROJECT_STATUS[s.project.status];
  const editing = Boolean(draft);
  const plan = s.plan;
  const changed = draft && plan ? describeChanges(plan.data, draft, agentName) : [];
  const changedKeys = new Set(draft && plan ? draft.tasks.filter((t) => JSON.stringify(t) !== JSON.stringify(plan.data.tasks.find((x) => x.key === t.key))).map((t) => t.key) : []);
  const group = groupSel ? groups.find((g) => g.id === groupSel) : null;

  const startEdit = () => {
    if (!plan) return;
    setDraft(structuredClone(plan.data));
    setView("flow");
    setSide(null);
    setFlowError(null);
    setEditKey(null);
  };
  const cleanDraft = (d: ExecutionPlan): ExecutionPlan => ({ ...d, tasks: d.tasks.map((t) => ({ ...t, title: t.title.trim(), qualityCriteria: t.qualityCriteria.map((c) => c.trim()).filter(Boolean) })) });

  const sideContent =
    side === "history" ? (
      <HistoryPanel projectId={projectId} onClose={() => setSide(null)} />
    ) : side === "work" ? (
      <WorkTasksPanel projectId={projectId} onClose={() => setSide(null)} />
    ) : side === "automation" ? (
      <AutomationsPanel projectId={projectId} onClose={() => setSide(null)} />
    ) : side === "detail" && group ? (
      <GroupPanel
        group={group}
        onChange={(g) => {
          setGroups((gs) => gs.map((x) => (x.id === g.id ? g : x)));
          setDirty(true);
        }}
        onRemove={() => {
          setGroups((gs) => gs.filter((x) => x.id !== group.id));
          setGroupSel(null);
          setSide(null);
          setDirty(true);
        }}
        onClose={() => setSide(null)}
        memberName={(id) => (id === "sigma" ? "Sigma Agent" : id.startsWith("agent:") ? agentName(id.slice(6)) : id.slice(5))}
      />
    ) : side === "detail" && selection?.kind === "task" ? (
      <TaskPanel projectId={projectId} taskKey={selection.key} state={s} onClose={() => setSide(null)} onOpenChat={(h) => onNavigate(`/agentes/meus/${h}`)} onCreateShort={(k) => onNavigate(`/shorts?projectId=${projectId}&taskKey=${encodeURIComponent(k)}`)} />
    ) : side === "detail" && selection?.kind === "agent" ? (
      <AgentPanel projectId={projectId} slug={selection.slug} onClose={() => setSide(null)} onOpenChat={(h) => onNavigate(`/agentes/meus/${h}`)} onSelectTask={(key) => { setView("flow"); setSelection({ kind: "task", key }); }} />
    ) : side === "detail" && selection?.kind === "sigma" ? (
      <SigmaPanel projectId={projectId} state={s} onClose={() => setSide(null)} onOpenSigma={() => onNavigate(`/sigma/${projectId}`)} onSelectTask={(key) => { setView("flow"); setSelection({ kind: "task", key }); }} />
    ) : null;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="canvas-board">
      {/* Cabeçalho */}
      <header className="flex flex-col gap-2 border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Link href="/canvas" className="text-xs text-fg-subtle hover:text-fg">Agent Canvas</Link>
          <span className="text-fg-subtle" aria-hidden>/</span>
          <h1 className="min-w-0 truncate text-base font-semibold">{s.project.name}</h1>
          <Badge tone={st.tone}>{st.label}</Badge>
          <LiveIndicator status={live} />
          <span className="text-xs text-fg-subtle">{s.project.progress.done}/{s.project.progress.total} tarefas · {s.usage.credits} créditos</span>
        </div>
        {editing ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="edit-bar">
            <span className="text-sm font-medium">Editando o fluxo (base: plano v{plan?.version})</span>
            <EditorToolbar value={draft!} agents={authorizedAgents} onChange={(v) => setDraft({ ...draft!, ...v })} onSelect={setEditKey} />
            <span className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => { setDraft(null); setFlowError(null); }}>Descartar</Button>
            <Button size="sm" variant="primary" disabled={!changed.length} onClick={() => { setFlowError(null); setDialog("confirmFlow"); }}>Revisar e enviar ao Sigma</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <ViewToggle value={view} onChange={(v) => { setView(v); setSelectedIds([]); }} />
            <Button size="sm" variant="ghost" leftIcon={<Sigma size={14} />} onClick={() => { setSelection({ kind: "sigma" }); setGroupSel(null); setSide("detail"); }}>
              Sigma{s.pending.length ? ` · ${s.pending.length} pendente(s)` : ""}
            </Button>
            {s.project.status === "running" && <Button size="sm" variant="ghost" leftIcon={<Pause size={14} />} loading={busy === "pause"} onClick={() => void run("pause", () => canvasApi.projectAction(projectId, "pause"), "Execução pausada.")}>Pausar</Button>}
            {(s.project.status === "paused" || s.project.status === "needs_attention") && <Button size="sm" variant="ghost" leftIcon={<Play size={14} />} loading={busy === "resume"} onClick={() => void run("resume", () => canvasApi.projectAction(projectId, "resume"), "Execução retomada.")}>Retomar</Button>}
            <span className="flex-1" />
            <Button size="sm" variant="ghost" className="hidden sm:inline-flex" leftIcon={<Group size={14} />} disabled={selectedIds.length < 2} title="Selecione 2 ou mais elementos (Ctrl/⌘ + clique ou Shift + arrastar)" onClick={() => setDialog("group")}>Agrupar</Button>
            <Button size="sm" variant={dirty ? "primary" : "ghost"} className="hidden sm:inline-flex" leftIcon={<Save size={14} />} disabled={!dirty} loading={busy === "layout"} onClick={() => void saveLayout()}>Salvar layout</Button>
            <Button size="sm" variant="ghost" className="hidden sm:inline-flex" leftIcon={<LayoutGrid size={14} />} onClick={() => setDialog("reset")}>Organizar automaticamente</Button>
            <Button size="sm" variant="ghost" className="hidden sm:inline-flex" leftIcon={<Pencil size={14} />} disabled={!plan} title={plan ? "Editar dependências, condições, agentes e tarefas" : "Ainda não há plano"} onClick={startEdit}>Editar fluxo</Button>
            <ActionMenu
              label="Modelos de fluxo"
              trigger={<><LayoutTemplate size={14} /> Modelos</>}
              items={[
                { label: "Salvar este fluxo como modelo", icon: <Save size={14} />, onSelect: () => setDialog("saveTemplate"), disabled: !plan },
                { label: "Aplicar um modelo neste projeto", icon: <LayoutTemplate size={14} />, onSelect: () => setDialog("applyTemplate") },
                { label: "Gerenciar modelos", icon: <ArrowRight size={14} />, onSelect: () => onNavigate("/canvas/modelos") },
              ]}
            />
            <Button size="sm" variant={side === "history" ? "secondary" : "ghost"} leftIcon={<History size={14} />} onClick={() => setSide(side === "history" ? null : "history")}>Histórico</Button>
            <Button size="sm" variant={side === "work" ? "secondary" : "ghost"} leftIcon={<ListChecks size={14} />} onClick={() => setSide(side === "work" ? null : "work")}>Tarefas do Workspace</Button>
            <Button size="sm" variant={side === "automation" ? "secondary" : "ghost"} leftIcon={<Monitor size={14} />} onClick={() => setSide(side === "automation" ? null : "automation")}>Automações</Button>
          </div>
        )}
        {msg && <InlineAlert tone={msg.tone === "success" ? "success" : undefined}>{msg.text}</InlineAlert>}
        {editing && s.project.status === "running" && (
          <InlineAlert tone="warning">
            A execução está em andamento. Pause antes de enviar o fluxo editado.{" "}
            <Button size="sm" variant="ghost" loading={busy === "pause"} onClick={() => void run("pause", () => canvasApi.projectAction(projectId, "pause"))}>Pausar agora</Button>
          </InlineAlert>
        )}
        {flowError && (
          <InlineAlert>
            <span className="block font-medium">O Sigma recusou o fluxo:</span>
            <ul className="mt-1 list-disc pl-4">{flowError.map((p, i) => <li key={i}>{p}</li>)}</ul>
          </InlineAlert>
        )}
        {!editing && preview && <p className="text-xs text-warning">Prévia do plano v{plan?.version} — nada é executado antes da aprovação.</p>}
        {!editing && !!s.issues.length && <p className="text-xs text-brand" data-testid="canvas-issues">{s.issues.length} problema(s): {s.issues[0]}</p>}
      </header>

      {/* Área do Canvas */}
      <div className="relative flex min-h-0 flex-1">
        <div className="min-w-0 flex-1" aria-label="Canvas de agentes e tarefas" role="region">
          {editing ? (
            <FlowGraphEditor value={draft!} onChange={(v) => setDraft({ ...draft!, ...v })} agents={authorizedAgents.length ? authorizedAgents : [...agentMap.values()].map((a) => ({ slug: a.slug, name: a.name, icon: a.icon }))} live={liveTasks} changedKeys={changedKeys} positions={positions} selected={editKey} onSelect={setEditKey} />
          ) : !nodes.length ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
              <Workflow size={28} className="text-fg-subtle" />
              <p className="text-sm text-fg-muted">{view === "flow" ? "Ainda não há plano. Converse com o Sigma para planejar o projeto." : "Nenhum agente autorizado neste projeto."}</p>
              <Button size="sm" onClick={() => onNavigate(`/sigma/${projectId}`)}>Abrir o Sigma</Button>
            </div>
          ) : (
            <ReactFlow
              key={view}
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onNodeClick={onNodeClick}
              onPaneClick={() => setGroupSel(null)}
              nodesConnectable={false}
              fitView
              fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
              forceColorMode="dark"
              selectionKeyCode="Shift"
              multiSelectionKeyCode={["Meta", "Control"]}
              selectNodesOnDrag={false}
              deleteKeyCode={null}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={24} color="#ffffff14" />
              <Controls showInteractive={false} />
              <FitOnResize dep={Boolean(sideContent)} />
              {!sideContent && <MiniMap pannable zoomable maskColor="#10101099" nodeColor="#2e2e2e" className="!hidden md:!block" />}
            </ReactFlow>
          )}
        </div>
        {editing && editKey && draft!.tasks.find((t) => t.key === editKey) && (
          <aside className="absolute inset-y-0 right-0 z-10 w-full overflow-y-auto border-l border-line bg-ink-900 p-4 sm:static sm:w-[380px]">
            <TaskEditor
              task={draft!.tasks.find((t) => t.key === editKey)!}
              value={draft!}
              agents={authorizedAgents}
              onChange={(t: PlanTask) => setDraft({ ...draft!, tasks: draft!.tasks.map((x) => (x.key === t.key ? t : x)) })}
              onDelete={() => {
                setDraft({ ...draft!, tasks: draft!.tasks.filter((x) => x.key !== editKey).map((x) => ({ ...x, dependsOn: x.dependsOn.filter((d) => d !== editKey) })) });
                setEditKey(null);
              }}
              onClose={() => setEditKey(null)}
            />
          </aside>
        )}
        {!editing && sideContent && <div className="absolute inset-y-0 right-0 z-10 flex w-full sm:static sm:w-auto">{sideContent}</div>}
      </div>

      {/* Diálogos */}
      <GroupDialog
        open={dialog === "group"}
        onClose={() => setDialog(null)}
        count={selectedIds.length}
        onCreate={(name, color) => {
          setGroups((gs) => [...gs.map((g) => ({ ...g, members: g.members.filter((m) => !selectedIds.includes(m)) })).filter((g) => g.members.length), { id: newGroupId(), name, color, members: selectedIds }]);
          setDirty(true);
          setDialog(null);
          setMsg({ tone: "success", text: "Grupo criado. Clique em “Salvar layout” para manter." });
        }}
      />
      <ConfirmDialog
        open={dialog === "reset"}
        onClose={() => setDialog(null)}
        title="Organizar automaticamente?"
        description="As posições e grupos salvos deste projeto serão descartados. A execução não é alterada."
        confirmLabel="Organizar"
        tone="primary"
        loading={busy === "reset"}
        onConfirm={() =>
          void run("reset", async () => {
            await canvasApi.resetLayout(projectId);
            setPositions({});
            setGroups([]);
            setDirty(false);
            setDialog(null);
          })
        }
      />
      <ConfirmDialog
        open={dialog === "confirmFlow"}
        onClose={() => setDialog(null)}
        title="Enviar o fluxo editado ao Sigma?"
        tone="primary"
        confirmLabel="Validar e enviar"
        loading={busy === "flow"}
        description={
          <span className="flex flex-col gap-2">
            <span>O Sigma valida o fluxo (agentes autorizados, dependências sem ciclos, condições). Se estiver correto, vira o plano v{(plan?.version ?? 0) + 1}, que precisa ser aprovado para mudar a execução. Tarefas concluídas e idênticas são reaproveitadas.</span>
            <span className="block max-h-48 overflow-y-auto rounded-md border border-line p-2 text-xs">
              {changed.map((c, i) => (
                <span key={i} className="block">• {c}</span>
              ))}
            </span>
          </span>
        }
        onConfirm={async () => {
          setBusy("flow");
          try {
            await canvasApi.proposeFlow(projectId, cleanDraft(draft!), plan!.version);
            setDraft(null);
            setDialog(null);
            setMsg({ tone: "success", text: `Fluxo validado pelo Sigma. Aprove o novo plano para aplicar à execução.` });
            setSelection({ kind: "sigma" });
            setSide("detail");
            await qc.invalidateQueries({ queryKey: canvasKeys.all(projectId) });
          } catch (e) {
            setDialog(null);
            const d = e instanceof ApiRequestError && Array.isArray(e.details) ? (e.details as string[]) : [errorMessage(e)];
            setFlowError(d);
          } finally {
            setBusy(null);
          }
        }}
      />
      <SaveTemplateDialog open={dialog === "saveTemplate"} onClose={() => setDialog(null)} projectId={projectId} defaultName={s.project.name} onSaved={() => { setDialog(null); setMsg({ tone: "success", text: "Modelo salvo. Ele pode ser aplicado em qualquer projeto." }); }} />
      <ApplyTemplateDialog
        open={dialog === "applyTemplate"}
        onClose={() => setDialog(null)}
        state={s}
        onApplied={async () => {
          setDialog(null);
          setMsg({ tone: "success", text: "Modelo aplicado como nova versão do plano. Aprove para executar." });
          setSelection({ kind: "sigma" });
          setSide("detail");
          await qc.invalidateQueries({ queryKey: canvasKeys.all(projectId) });
        }}
      />
    </div>
  );
}

/* ---------------- Grupos ---------------- */

function GroupDialog({ open, onClose, count, onCreate }: { open: boolean; onClose: () => void; count: number; onCreate: (name: string, color: CanvasGroup["color"]) => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<CanvasGroup["color"]>("neutral");
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Novo grupo"
      description={`${count} elemento(s) selecionado(s). Grupos organizam o Canvas visualmente; não mudam quem executa as tarefas.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={name.trim().length < 1} onClick={() => { onCreate(name.trim(), color); setName(""); }}>Criar grupo</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Input aria-label="Nome do grupo" placeholder="Ex.: Equipe de roteiro" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        <Select label="Cor" placement="bottom" value={color} onChange={(v) => setColor(v as CanvasGroup["color"])} options={Object.entries(GROUP_COLOR).map(([v, c]) => ({ value: v, label: c.name }))} triggerClassName="w-full justify-between border border-line" className="w-full" />
      </div>
    </Dialog>
  );
}

function GroupPanel({ group, onChange, onRemove, onClose, memberName }: { group: CanvasGroup; onChange: (g: CanvasGroup) => void; onRemove: () => void; onClose: () => void; memberName: (id: string) => string }) {
  return (
    <aside className="flex h-full w-full flex-col gap-4 overflow-y-auto border-l border-line bg-ink-900 p-4 sm:w-[360px]" aria-label="Grupo">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Grupo</h2>
        <Button variant="ghost" size="sm" onClick={onClose}>Fechar</Button>
      </div>
      <Input aria-label="Nome do grupo" value={group.name} maxLength={60} onChange={(e) => onChange({ ...group, name: e.target.value || " " })} />
      <Select label="Cor" placement="bottom" value={group.color} onChange={(v) => onChange({ ...group, color: v as CanvasGroup["color"] })} options={Object.entries(GROUP_COLOR).map(([v, c]) => ({ value: v, label: c.name }))} triggerClassName="w-full justify-between border border-line" className="w-full" />
      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Membros</h3>
        <ul className="flex flex-col gap-1 text-sm text-fg-muted">
          {group.members.map((m) => (
            <li key={m} className="flex items-center justify-between gap-2">
              <span>{memberName(m)}</span>
              <Button variant="ghost" size="sm" onClick={() => onChange({ ...group, members: group.members.filter((x) => x !== m) })}>Remover</Button>
            </li>
          ))}
        </ul>
      </div>
      <Button variant="danger" size="sm" className="self-start" leftIcon={<Ungroup size={14} />} onClick={onRemove}>Desfazer grupo</Button>
      <p className="text-xs text-fg-subtle">Arraste o grupo para mover todos os membros. Lembre-se de salvar o layout.</p>
    </aside>
  );
}

/* ---------------- Modelos ---------------- */

function SaveTemplateDialog({ open, onClose, projectId, defaultName, onSaved }: { open: boolean; onClose: () => void; projectId: string; defaultName: string; onSaved: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bloco 33 (QA-010): reinicia o nome na renderização em que o diálogo abre, sem um quadro com o valor anterior.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setName(`Fluxo — ${defaultName}`.slice(0, 80));
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Salvar fluxo como modelo"
      description="O modelo guarda etapas, tarefas, dependências, condições e a equipe. O objetivo e os prazos do projeto não são copiados."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={name.trim().length < 2}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await canvasApi.createTemplate({ name: name.trim(), description: description.trim(), projectId });
                await qc.invalidateQueries({ queryKey: canvasKeys.templates });
                onSaved();
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Salvar modelo
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Input aria-label="Nome do modelo" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <Textarea aria-label="Descrição do modelo" rows={3} placeholder="Quando usar este fluxo (opcional)" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        {error && <InlineAlert>{error}</InlineAlert>}
      </div>
    </Dialog>
  );
}

const CHECK_LABEL: Record<TemplateCheckDTO["agents"][number]["status"], string> = {
  ready: "Pronto",
  not_hired: "Não contratado",
  inactive: "Desativado",
  not_authorized: "Não autorizado no projeto",
  unavailable: "Indisponível",
  unknown: "Não existe mais",
};

function ApplyTemplateDialog({ open, onClose, state, onApplied }: { open: boolean; onClose: () => void; state: CanvasStateDTO; onApplied: () => void }) {
  const list = useTemplates();
  const [templateId, setTemplateId] = useState("");
  const [check, setCheck] = useState<TemplateCheckDTO | null>(null);
  const [repl, setRepl] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const authorized = state.agents.filter((a) => a.authorized);
  useEffect(() => {
    setCheck(null);
    setRepl({});
    setError(null);
    if (!templateId || !open) return;
    canvasApi.checkTemplate(templateId, state.project.id).then(setCheck, (e) => setError(errorMessage(e)));
  }, [templateId, open, state.project.id]);
  const unresolved = check ? check.agents.filter((a) => a.status !== "ready" && !repl[a.slug]) : [];
  const otherProblems = check ? check.problems.filter((p) => !check.agents.some((a) => a.status !== "ready" && p.startsWith(`${a.name}:`))) : [];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Aplicar modelo de fluxo"
      description="O modelo vira uma nova versão do plano, validada pelo Sigma. A execução só muda depois que você aprovar."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!check || unresolved.length > 0 || otherProblems.length > 0}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await canvasApi.applyTemplate(state.project.id, templateId, repl);
                onApplied();
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Aplicar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {list.isLoading ? (
          <LoadingState />
        ) : !list.data?.length ? (
          <p className="text-sm text-fg-muted">Nenhum modelo salvo ainda. Use “Salvar este fluxo como modelo” em um projeto com plano.</p>
        ) : (
          <Select label="Modelo" placement="bottom" value={templateId} onChange={setTemplateId} options={[{ value: "", label: "Escolha um modelo" }, ...list.data.map((t) => ({ value: t.id, label: t.name, description: `${t.data.tasks.length} tarefas` }))]} triggerClassName="w-full justify-between border border-line" className="w-full" />
        )}
        {check && (
          <ul className="flex flex-col gap-2" data-testid="template-check">
            {check.agents.map((a) => (
              <li key={a.slug} className="flex flex-col gap-1 rounded-md border border-line p-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span>{a.name}</span>
                  <Badge tone={a.status === "ready" ? "success" : "warning"}>{CHECK_LABEL[a.status]}</Badge>
                </div>
                {a.plannedTools.length > 0 && <span className="text-xs text-fg-subtle">Ferramentas ainda não disponíveis: {a.plannedTools.join(", ")}</span>}
                {a.status !== "ready" && (
                  <Select
                    label={`Substituir ${a.name}`}
                    placement="bottom"
                    value={repl[a.slug] ?? ""}
                    onChange={(v) => setRepl((r) => ({ ...r, [a.slug]: v }))}
                    options={[{ value: "", label: "Escolha um agente autorizado" }, ...authorized.map((x) => ({ value: x.slug, label: x.name, description: x.specialty }))]}
                    triggerClassName="w-full justify-between border border-line"
                    className="w-full"
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {otherProblems.map((p, i) => <InlineAlert key={i}>{p}</InlineAlert>)}
        {error && <InlineAlert>{error}</InlineAlert>}
      </div>
    </Dialog>
  );
}
