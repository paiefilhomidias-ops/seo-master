"use client";
import { useEffect, useMemo, useState } from "react";
import { AUTO_AUTONOMY_LABEL, AUTO_CATEGORY_LABEL, AUTO_STATUSES, AUTO_STATUS_LABEL, AUTO_TARGET_LABEL, type AutoCatalogDTO, type AutoRules, type Autonomy, type OpRule } from "@seo-master/contracts";
import { Badge, Button, EmptyState, ErrorState, InlineAlert, Input, LoadingState, Textarea } from "@seo-master/ui";
import { Ban, Bot, Check, Globe, Monitor, Play, Plug, ShieldCheck, Trash2, Unlink, X } from "@seo-master/ui/icons";
import { autoApi, dtt, newKey, useAuto, useAutoMutation, type ExecFilters } from "./api";
import { ExecutionDialog, ExecutionRow, ParamsText, Section, Sel, Stat, TargetIcon } from "./parts";

/* ---------------- 1. Visão geral (com o pedido de nova automação) ---------------- */

export function OverviewTab({ go, initialTask }: { go: (tab: string) => void; initialTask?: string | null }) {
  const ov = useAuto(["overview"], autoApi.overview, { poll: true });
  const [open, setOpen] = useState<string | null>(null);
  if (ov.isLoading) return <LoadingState />;
  if (ov.error || !ov.data) return <ErrorState description={ov.error?.message} />;
  const o = ov.data;
  const none = o.devices.desktop + o.devices.browser === 0;
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Aplicativos desktop" value={o.devices.desktop} />
        <Stat label="Extensões do navegador" value={o.devices.browser} />
        <Stat label="Conectados agora" value={o.devices.online} hint="falaram com o servidor no último minuto" />
        <Stat label="Em andamento" value={o.active} />
        <Stat label="Aguardando aprovação" value={o.awaitingApproval} />
        <Stat label="Últimos 7 dias" value={`${o.completed7d} ok · ${o.failed7d} falhas`} />
      </div>
      {none && (
        <InlineAlert tone="warning">
          Nenhum aplicativo conectado. Os agentes só operam no seu computador e no seu navegador depois que você instalar e parear o aplicativo desktop ou a extensão.{" "}
          <button type="button" className="underline" onClick={() => go("aplicacoes")}>Conectar agora</button>
        </InlineAlert>
      )}
      <NewRequest initialTask={initialTask} />
      <Section title="Execuções recentes" actions={<Button size="sm" variant="ghost" onClick={() => go("historico")}>Ver histórico</Button>}>
        {o.recent.length ? <ul className="divide-y divide-line rounded-lg border border-line">{o.recent.map((e) => <ExecutionRow key={e.id} e={e} onOpen={setOpen} />)}</ul> : <p className="text-sm text-fg-muted">Nenhuma execução ainda.</p>}
      </Section>
      <ExecutionDialog id={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function NewRequest({ initialTask }: { initialTask?: string | null }) {
  const cat = useAuto(["catalog"], autoApi.catalog);
  const devs = useAuto(["devices"], autoApi.devices);
  const projects = useAuto(["projects"], autoApi.projects);
  const [agent, setAgent] = useState("sigma");
  const [request, setRequest] = useState("");
  const [projectId, setProjectId] = useState("");
  const tasks = useAuto(["tasks", projectId], () => autoApi.tasks(projectId || undefined));
  const [taskId, setTaskId] = useState(initialTask ?? "");
  const [completeTask, setCompleteTask] = useState(false);
  const [desktop, setDesktop] = useState("");
  const [browser, setBrowser] = useState("");
  const [key, setKey] = useState(newKey);
  const [created, setCreated] = useState<string | null>(null);
  const m = useAutoMutation(
    () => autoApi.create({ agentSlug: agent, request, projectId: projectId || null, taskId: taskId || null, completeTask, desktopDeviceId: desktop || null, browserDeviceId: browser || null, idempotencyKey: key }),
    (r) => { setCreated(r.id); setRequest(""); setKey(newKey()); },
  );
  useEffect(() => { if (initialTask) setTaskId(initialTask); }, [initialTask]);
  const active = (devs.data ?? []).filter((d) => !d.revokedAt);
  const a = cat.data?.agents.find((x) => x.slug === agent);
  return (
    <Section title="Pedir uma automação" description="O agente monta um plano com operações do catálogo; o servidor valida tudo contra suas permissões antes de qualquer etapa rodar.">
      <form className="grid gap-3 rounded-lg border border-line bg-ink-900 p-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); m.mutate(undefined); }} data-testid="new-request">
        <label className="text-xs text-fg-muted">Agente
          <Sel className="mt-1" value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agente">
            {(cat.data?.agents ?? []).map((x) => <option key={x.slug} value={x.slug} disabled={!x.available || !x.enabled}>{x.name}{!x.available ? ` — ${x.reason}` : !x.enabled ? " — desativado nas permissões" : ""}</option>)}
          </Sel>
          {a && <span className="mt-1 block text-[11px] text-fg-subtle">Ferramentas: {a.tools.length} operações ({[...new Set(a.tools.map((t) => cat.data!.ops.find((o) => o.key === t)?.target))].map((t) => AUTO_TARGET_LABEL[t!]).join(", ")})</span>}
        </label>
        <label className="text-xs text-fg-muted">Projeto (para salvar resultados)
          <Sel className="mt-1" value={projectId} onChange={(e) => { setProjectId(e.target.value); setTaskId(""); }} aria-label="Projeto">
            <option value="">Nenhum</option>
            {(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Sel>
        </label>
        <label className="text-xs text-fg-muted md:col-span-2">O que o agente deve fazer
          <Textarea className="mt-1" rows={3} value={request} onChange={(e) => setRequest(e.target.value)} placeholder="Ex.: Leia os roteiros da pasta Roteiros, crie uma pasta Revisados e salve um resumo no projeto." aria-label="Pedido" />
        </label>
        <label className="text-xs text-fg-muted">Tarefa do Workspace (opcional)
          <Sel className="mt-1" value={taskId} onChange={(e) => setTaskId(e.target.value)} aria-label="Tarefa">
            <option value="">Nenhuma</option>
            {(tasks.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            {taskId && !(tasks.data ?? []).some((t) => t.id === taskId) && <option value={taskId}>Tarefa selecionada</option>}
          </Sel>
          {taskId && <span className="mt-1 flex items-center gap-2"><input type="checkbox" checked={completeTask} onChange={(e) => setCompleteTask(e.target.checked)} id="complete-task" /><label htmlFor="complete-task">Concluir a tarefa quando terminar</label></span>}
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-fg-muted">Computador
            <Sel className="mt-1" value={desktop} onChange={(e) => setDesktop(e.target.value)} aria-label="Computador">
              <option value="">{active.some((d) => d.kind === "desktop") ? "O mais recente" : "Nenhum conectado"}</option>
              {active.filter((d) => d.kind === "desktop").map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Sel>
          </label>
          <label className="text-xs text-fg-muted">Navegador
            <Sel className="mt-1" value={browser} onChange={(e) => setBrowser(e.target.value)} aria-label="Navegador">
              <option value="">{active.some((d) => d.kind === "browser") ? "O mais recente" : "Nenhum conectado"}</option>
              {active.filter((d) => d.kind === "browser").map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Sel>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3 md:col-span-2">
          <Button type="submit" variant="primary" loading={m.isPending} disabled={request.trim().length < 3 || !a?.available}>Enviar ao agente</Button>
          {!cat.data?.aiConfigured && cat.data && <span className="text-xs text-warning">A IA não está configurada neste servidor; o agente não consegue planejar.</span>}
          {created && !m.isPending && <span className="text-xs text-success" role="status">Pedido enviado. Acompanhe em Execuções em andamento.</span>}
        </div>
        {m.error && <InlineAlert className="md:col-span-2">{m.error.message}</InlineAlert>}
      </form>
    </Section>
  );
}

/* ---------------- 2. Automações salvas ---------------- */

export function AutomationsTab() {
  const list = useAuto(["automations"], autoApi.automations);
  const projects = useAuto(["projects"], autoApi.projects);
  const [project, setProject] = useState<Record<string, string>>({});
  const run = useAutoMutation((id: string) => autoApi.run(id, { projectId: project[id] === undefined ? undefined : project[id] || null, taskId: null, completeTask: false, desktopDeviceId: null, browserDeviceId: null, idempotencyKey: newKey() }));
  const del = useAutoMutation((id: string) => autoApi.removeAutomation(id));
  if (list.isLoading) return <LoadingState />;
  return (
    <Section title="Automações" description="Sequências salvas a partir de execuções concluídas. Cada nova execução é validada de novo com as permissões atuais e não usa IA para planejar.">
      {run.error && <InlineAlert>{run.error.message}</InlineAlert>}
      {run.isSuccess && <InlineAlert tone="success">Execução criada. Acompanhe em Execuções em andamento.</InlineAlert>}
      {!list.data?.length ? (
        <EmptyState icon={<Bot size={22} />} title="Nenhuma automação salva" description="Abra uma execução concluída (Histórico) e use “Salvar como automação”." />
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {list.data.map((a) => (
            <li key={a.id} className="flex flex-col gap-2 p-3" data-testid="automation">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{a.name}</p>
                  <p className="text-xs text-fg-muted">{a.agentName} · {a.steps.length} etapas · última execução {dtt(a.lastRunAt)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Sel aria-label={`Projeto para ${a.name}`} className="w-48" value={project[a.id] ?? a.projectId ?? ""} onChange={(e) => setProject({ ...project, [a.id]: e.target.value })}>
                    <option value="">Sem projeto</option>
                    {(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Sel>
                  <Button size="sm" variant="primary" leftIcon={<Play size={14} />} loading={run.isPending && run.variables === a.id} onClick={() => run.mutate(a.id)}>Executar</Button>
                  <Button size="sm" variant="danger" leftIcon={<Trash2 size={14} />} onClick={() => del.mutate(a.id)}>Remover</Button>
                </div>
              </div>
              <ol className="list-inside list-decimal text-xs text-fg-muted">{a.steps.map((s, i) => <li key={i}><span className="text-fg">{s.op}</span> · <ParamsText op={s.op} params={s.params} /></li>)}</ol>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/* ---------------- 3. Execuções em andamento ---------------- */

export function RunningTab({ initialOpen }: { initialOpen?: string | null }) {
  const list = useAuto(["executions", "active"], () => autoApi.executions({ active: true }), { poll: 2_000 });
  const [open, setOpen] = useState<string | null>(initialOpen ?? null);
  if (list.isLoading) return <LoadingState />;
  return (
    <Section title="Execuções em andamento" description="Situação real informada pelo servidor e pelos dispositivos. Pausar impede novas etapas; a etapa já iniciada termina.">
      {!list.data?.length ? <EmptyState icon={<Play size={22} />} title="Nada em andamento" description="Peça uma automação na Visão geral ou execute uma automação salva." /> : <ul className="divide-y divide-line rounded-lg border border-line">{list.data.map((e) => <ExecutionRow key={e.id} e={e} onOpen={setOpen} />)}</ul>}
      <ExecutionDialog id={open} onClose={() => setOpen(null)} />
    </Section>
  );
}

/* ---------------- 4. Central de aprovações ---------------- */

export function ApprovalsTab() {
  const pending = useAuto(["approvals", "pending"], () => autoApi.approvals("pending"), { poll: 5_000 });
  const all = useAuto(["approvals", "all"], () => autoApi.approvals());
  const [note, setNote] = useState<Record<string, string>>({});
  const m = useAutoMutation((v: { id: string; decision: "approve" | "reject" | "cancel" }) => autoApi.decide(v.id, { decision: v.decision, note: note[v.id] ?? "" }));
  if (pending.isLoading) return <LoadingState />;
  const decided = (all.data ?? []).filter((a) => a.status !== "pending").slice(0, 20);
  return (
    <div className="flex flex-col gap-6">
      <Section title="Central de aprovações" description="Exclusões, sobrescritas, movimentações, envios ao projeto e preenchimento de formulários só acontecem depois da sua decisão (conforme o nível de autonomia).">
        {m.error && <InlineAlert>{m.error.message}</InlineAlert>}
        {!pending.data?.length ? (
          <EmptyState icon={<ShieldCheck size={22} />} title="Nada aguardando aprovação" />
        ) : (
          <ul className="flex flex-col gap-3">
            {pending.data.map((a) => (
              <li key={a.id} className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-ink-900 p-4" data-testid="approval">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="warning">Aguardando você</Badge>
                  <span className="font-medium">{a.agentName}</span>
                  <span className="text-fg-muted">· {a.executionTitle}</span>
                  <span className="text-xs text-fg-subtle">· {dtt(a.createdAt)}</span>
                </div>
                <div>
                  <p className="text-xs font-medium uppercase text-fg-subtle">O que será feito</p>
                  <ol className="flex flex-col gap-1 text-sm">{a.steps.map((s) => <li key={s.id} className="flex flex-wrap items-center gap-2"><span className="tabular-nums text-fg-subtle">{s.idx + 1}.</span><TargetIcon t={s.target} /><span>{s.opLabel}</span><Badge tone={s.category === "destructive" ? "brand" : "outline"}>{AUTO_CATEGORY_LABEL[s.category]}</Badge><ParamsText op={s.op} params={s.params} />{s.why && <span className="text-xs text-fg-subtle">({s.why})</span>}</li>)}</ol>
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  <div><p className="text-xs font-medium uppercase text-fg-subtle">Aplicação</p><p className="text-sm">{[...new Set(a.steps.map((s) => AUTO_TARGET_LABEL[s.target]))].join(", ")}</p></div>
                  <div><p className="text-xs font-medium uppercase text-fg-subtle">Arquivos e páginas afetados</p><ul className="text-sm">{a.affected.map((x) => <li key={x} className="break-all">{x}</li>)}</ul></div>
                  <div><p className="text-xs font-medium uppercase text-fg-subtle">Consequências esperadas</p><ul className="text-sm text-fg-muted">{a.consequences.map((x) => <li key={x}>{x}</li>)}</ul></div>
                </div>
                <Input placeholder="Observação (opcional)" aria-label="Observação" value={note[a.id] ?? ""} onChange={(e) => setNote({ ...note, [a.id]: e.target.value })} />
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" leftIcon={<Check size={14} />} loading={m.isPending && m.variables?.id === a.id && m.variables.decision === "approve"} onClick={() => m.mutate({ id: a.id, decision: "approve" })}>Aprovar</Button>
                  <Button leftIcon={<X size={14} />} loading={m.isPending && m.variables?.id === a.id && m.variables.decision === "reject"} onClick={() => m.mutate({ id: a.id, decision: "reject" })}>Recusar estas etapas</Button>
                  <Button variant="danger" leftIcon={<Ban size={14} />} loading={m.isPending && m.variables?.id === a.id && m.variables.decision === "cancel"} onClick={() => m.mutate({ id: a.id, decision: "cancel" })}>Cancelar execução</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {decided.length > 0 && (
        <Section title="Decisões recentes">
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            {decided.map((a) => <li key={a.id} className="flex flex-wrap justify-between gap-2 p-3"><span>{a.agentName} · {a.executionTitle} · {a.steps.map((s) => s.opLabel).join(", ")}</span><span className="text-fg-muted">{a.status === "approved" ? "Aprovada" : a.status === "rejected" ? "Recusada" : "Cancelada"} · {dtt(a.decidedAt)}</span></li>)}
          </ul>
        </Section>
      )}
    </div>
  );
}

/* ---------------- 5. Aplicações conectadas ---------------- */

export function AppsTab() {
  const devs = useAuto(["devices"], autoApi.devices, { poll: 10_000 });
  const [code, setCode] = useState<{ kind: string; code: string; expiresAt: string } | null>(null);
  const gen = useAutoMutation((k: "desktop" | "browser") => autoApi.pairCode(k), (r) => setCode({ ...r, kind: gen.variables! }));
  const rev = useAutoMutation((id: string) => autoApi.revoke(id));
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);
  const active = (devs.data ?? []).filter((d) => !d.revokedAt);
  const old = (devs.data ?? []).filter((d) => d.revokedAt).slice(0, 10);
  const left = code ? Math.max(0, Math.round((new Date(code.expiresAt).getTime() - now) / 60_000)) : 0;
  return (
    <div className="flex flex-col gap-6">
      <Section title="Conectar um aplicativo" description="O código vale 10 minutos e só pode ser usado uma vez. O dispositivo recebe um token próprio; o servidor guarda apenas o hash.">
        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-ink-900 p-4">
            <p className="flex items-center gap-2 font-medium"><Monitor size={16} /> Aplicativo desktop (Windows, macOS, Linux)</p>
            <p className="text-sm text-fg-muted">Opera só nas pastas que você escolher no próprio aplicativo. Não executa programas nem altera configurações do sistema.</p>
            <Button size="sm" onClick={() => gen.mutate("desktop")} loading={gen.isPending && gen.variables === "desktop"}>Gerar código para o desktop</Button>
          </div>
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-ink-900 p-4">
            <p className="flex items-center gap-2 font-medium"><Globe size={16} /> Extensão do navegador (Chrome, Edge)</p>
            <p className="text-sm text-fg-muted">Lê páginas públicas e preenche formulários dos domínios permitidos, mostrando um aviso na aba. Nunca envia formulários.</p>
            <Button size="sm" onClick={() => gen.mutate("browser")} loading={gen.isPending && gen.variables === "browser"}>Gerar código para a extensão</Button>
          </div>
        </div>
        {gen.error && <InlineAlert>{gen.error.message}</InlineAlert>}
        {code && (
          <div className="rounded-lg border border-brand-line bg-ink-900 p-4" role="status" data-testid="pair-code">
            <p className="text-sm text-fg-muted">Digite no {code.kind === "desktop" ? "aplicativo desktop" : "popup da extensão"} (expira em {left} min):</p>
            <p className="font-mono text-2xl tracking-widest">{code.code}</p>
            <p className="text-xs text-fg-subtle">Endereço do servidor: {typeof window !== "undefined" ? window.location.origin : ""}{code.kind === "desktop" ? " · na linha de comando: seo-master-automation pair <servidor> <código>" : ""}</p>
          </div>
        )}
      </Section>
      <Section title="Aplicações conectadas">
        {!active.length ? (
          <EmptyState icon={<Plug size={22} />} title="Nenhum dispositivo conectado" />
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {active.map((d) => (
              <li key={d.id} className="flex flex-col gap-2 p-3" data-testid="device" data-kind={d.kind}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {d.kind === "desktop" ? <Monitor size={16} /> : <Globe size={16} />}
                    <span className="font-medium">{d.name}</span>
                    <Badge tone={d.online ? "success" : "outline"}>{d.online ? "Conectado" : "Desconectado agora"}</Badge>
                    {d.paused && <Badge tone="warning">Pausado no dispositivo</Badge>}
                  </div>
                  <Button size="sm" variant="danger" leftIcon={<Unlink size={14} />} loading={rev.isPending && rev.variables === d.id} onClick={() => rev.mutate(d.id)}>Desconectar</Button>
                </div>
                <p className="text-xs text-fg-muted">{d.platform || "—"} · versão {d.appVersion || "—"} · token {d.tokenPrefix}… · pareado {dtt(d.createdAt)} · último contato {dtt(d.lastSeenAt)}</p>
                {d.kind === "desktop" && <p className="text-xs">Pastas: {d.roots.length ? d.roots.map((r) => `${r.label} (${r.access === "readwrite" ? "leitura e escrita" : "somente leitura"})`).join(", ") : "nenhuma autorizada ainda"}</p>}
                <p className="text-xs text-fg-subtle">Operações ligadas no dispositivo: {d.capabilities.join(", ") || "nenhuma"}</p>
              </li>
            ))}
          </ul>
        )}
        {old.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-fg-muted">Desconectados ({old.length})</summary><ul className="mt-2 text-fg-muted">{old.map((d) => <li key={d.id}>{d.name} · {dtt(d.revokedAt)} · {d.revokedReason}</li>)}</ul></details>}
      </Section>
    </div>
  );
}

/* ---------------- 6. Permissões ---------------- */

function usePolicyEditor() {
  const pol = useAuto(["policy"], autoApi.policy);
  const save = useAutoMutation((p: { autonomy?: Autonomy; rules?: Partial<AutoRules> }) => autoApi.updatePolicy(p as never));
  return { pol, save };
}

export function PermissionsTab() {
  const { pol, save } = usePolicyEditor();
  const cat = useAuto(["catalog"], autoApi.catalog);
  const [domain, setDomain] = useState("");
  const [pattern, setPattern] = useState("");
  if (pol.isLoading || cat.isLoading || !pol.data || !cat.data) return <LoadingState />;
  const r = pol.data.rules;
  const c: AutoCatalogDTO = cat.data;
  const setRules = (p: Partial<AutoRules>) => save.mutate({ rules: p });
  return (
    <div className="flex flex-col gap-6">
      {save.error && <InlineAlert>{save.error.message}</InlineAlert>}
      <Section title="Agentes" description="Cada agente só pede as ferramentas da própria função. Você pode desligar um agente ou tirar operações dele; nunca é possível dar mais do que a função prevê.">
        <ul className="divide-y divide-line rounded-lg border border-line">
          {c.agents.map((a) => {
            const cfg = r.agents[a.slug];
            const enabled = cfg?.enabled !== false;
            const ops = cfg?.ops ?? a.tools;
            const apps = cfg?.apps ?? ["desktop", "browser"];
            const upd = (p: Partial<{ enabled: boolean; ops: string[]; apps: ("desktop" | "browser")[] }>) => setRules({ agents: { ...r.agents, [a.slug]: { enabled, ops, apps, ...p } } });
            return (
              <li key={a.slug} className="flex flex-col gap-2 p-3" data-testid="agent-perm" data-slug={a.slug}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={enabled} onChange={(e) => upd({ enabled: e.target.checked })} aria-label={`Permitir ${a.name}`} />{a.name}</label>
                  <span className="text-xs text-fg-subtle">{a.available ? "Disponível" : a.reason}</span>
                </div>
                {enabled && (
                  <>
                    <div className="flex flex-wrap gap-3 text-xs">
                      {(["desktop", "browser"] as const).map((app) => <label key={app} className="flex items-center gap-1"><input type="checkbox" checked={apps.includes(app)} onChange={(e) => upd({ apps: e.target.checked ? [...apps, app] : apps.filter((x) => x !== app) })} />{AUTO_TARGET_LABEL[app]}</label>)}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      {a.tools.map((t) => <label key={t} className="flex items-center gap-1"><input type="checkbox" checked={ops.includes(t)} onChange={(e) => upd({ ops: e.target.checked ? [...ops, t] : ops.filter((x) => x !== t) })} />{c.ops.find((o) => o.key === t)?.label ?? t}</label>)}
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </Section>
      <Section title="Operações" description="Padrão segue o nível de autonomia. “Pedir aprovação” e “Bloquear” sempre valem; “Automática” só tem efeito na Autonomia limitada. Operações destrutivas sempre pedem aprovação.">
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-fg-muted"><tr><th className="p-2">Operação</th><th className="p-2">Onde</th><th className="p-2">Tipo</th><th className="p-2">Regra</th></tr></thead>
            <tbody>
              {c.ops.map((o) => (
                <tr key={o.key} className="border-t border-line">
                  <td className="p-2">{o.label}<div className="text-[11px] text-fg-subtle">{o.key}</div></td>
                  <td className="p-2"><span className="flex items-center gap-1"><TargetIcon t={o.target} />{AUTO_TARGET_LABEL[o.target]}</span></td>
                  <td className="p-2">{AUTO_CATEGORY_LABEL[o.category]}</td>
                  <td className="p-2">
                    <Sel aria-label={`Regra para ${o.label}`} value={r.ops[o.key] ?? "default"} onChange={(e) => setRules({ ops: { ...r.ops, [o.key]: e.target.value as OpRule } })} className="w-44">
                      <option value="default">Padrão</option>
                      <option value="auto" disabled={o.category === "destructive"}>Automática</option>
                      <option value="approval">Pedir aprovação</option>
                      <option value="block">Bloquear</option>
                    </Sel>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="rounded-lg border border-line bg-ink-900 p-3">
          <p className="mb-1 text-sm font-medium">Sempre bloqueado (não existe como operação)</p>
          <ul className="flex flex-col gap-1 text-sm">{c.blocked.map((b) => <li key={b.key}><Ban size={13} className="mr-1 inline text-brand" />{b.label}: <span className="text-fg-muted">{b.reason}</span></li>)}</ul>
        </div>
      </Section>
      <Section title="Domínios permitidos para a extensão" description="A extensão só abre e lê páginas destes domínios (e subdomínios), sempre em HTTPS. O navegador também pede a sua confirmação para cada domínio.">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (domain.trim()) { setRules({ domains: [...new Set([...r.domains, domain.trim().toLowerCase()])] }); setDomain(""); } }}>
          <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="exemplo.com" aria-label="Novo domínio" />
          <Button type="submit">Adicionar</Button>
        </form>
        <ul className="flex flex-wrap gap-2">{r.domains.map((d) => <li key={d}><Badge tone="outline">{d} <button type="button" aria-label={`Remover ${d}`} onClick={() => setRules({ domains: r.domains.filter((x) => x !== d) })}><X size={12} /></button></Badge></li>)}{!r.domains.length && <li className="text-sm text-fg-muted">Nenhum domínio: a extensão não opera em nenhuma página.</li>}</ul>
      </Section>
      <Section title="Arquivos e pastas bloqueados" description="Pastas são escolhidas no próprio aplicativo desktop. Além disso, estes padrões nunca são lidos nem alterados, mesmo dentro das pastas autorizadas.">
        <p className="text-xs text-fg-muted">Fixos: {c.defaultBlockedPatterns.join("  ")}</p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (pattern.trim()) { setRules({ blockedPatterns: [...new Set([...r.blockedPatterns, pattern.trim()])] }); setPattern(""); } }}>
          <Input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="Ex.: *.psd ou Financeiro/**" aria-label="Novo padrão bloqueado" />
          <Button type="submit">Bloquear</Button>
        </form>
        <ul className="flex flex-wrap gap-2">{r.blockedPatterns.map((p) => <li key={p}><Badge tone="outline">{p} <button type="button" aria-label={`Desbloquear ${p}`} onClick={() => setRules({ blockedPatterns: r.blockedPatterns.filter((x) => x !== p) })}><X size={12} /></button></Badge></li>)}</ul>
      </Section>
    </div>
  );
}

/* ---------------- 7. Histórico ---------------- */

export function HistoryTab({ initialOpen }: { initialOpen?: string | null }) {
  const cat = useAuto(["catalog"], autoApi.catalog);
  const projects = useAuto(["projects"], autoApi.projects);
  const [f, setF] = useState<ExecFilters>({});
  const execs = useAuto(["executions", f], () => autoApi.executions(f), { poll: true });
  const audit = useAuto(["audit", f], () => autoApi.audit(f));
  const [open, setOpen] = useState<string | null>(initialOpen ?? null);
  const set = (p: Partial<ExecFilters>) => setF({ ...f, ...p });
  const agents = useMemo(() => cat.data?.agents ?? [], [cat.data]);
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-ink-900 p-3 md:grid-cols-6" data-testid="filters">
        <label className="text-xs text-fg-muted">Agente<Sel className="mt-1" aria-label="Filtrar por agente" value={f.agent ?? ""} onChange={(e) => set({ agent: e.target.value || undefined })}><option value="">Todos</option>{agents.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</Sel></label>
        <label className="text-xs text-fg-muted">Projeto<Sel className="mt-1" aria-label="Filtrar por projeto" value={f.projectId ?? ""} onChange={(e) => set({ projectId: e.target.value || undefined })}><option value="">Todos</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></label>
        <label className="text-xs text-fg-muted">Aplicação<Sel className="mt-1" aria-label="Filtrar por aplicação" value={f.app ?? ""} onChange={(e) => set({ app: e.target.value || undefined })}><option value="">Todas</option>{(["desktop", "browser", "server"] as const).map((a) => <option key={a} value={a}>{AUTO_TARGET_LABEL[a]}</option>)}</Sel></label>
        <label className="text-xs text-fg-muted">Situação<Sel className="mt-1" aria-label="Filtrar por situação" value={f.status ?? ""} onChange={(e) => set({ status: e.target.value || undefined })}><option value="">Todas</option>{AUTO_STATUSES.map((s) => <option key={s} value={s}>{AUTO_STATUS_LABEL[s]}</option>)}</Sel></label>
        <label className="text-xs text-fg-muted">De<Input type="date" className="mt-1 h-9" aria-label="Data inicial" value={f.from ?? ""} onChange={(e) => set({ from: e.target.value || undefined })} /></label>
        <label className="text-xs text-fg-muted">Até<Input type="date" className="mt-1 h-9" aria-label="Data final" value={f.to ?? ""} onChange={(e) => set({ to: e.target.value || undefined })} /></label>
      </div>
      <Section title="Execuções">
        {execs.isLoading ? <LoadingState /> : execs.data?.length ? <ul className="divide-y divide-line rounded-lg border border-line">{execs.data.map((e) => <ExecutionRow key={e.id} e={e} onOpen={setOpen} />)}</ul> : <p className="text-sm text-fg-muted">Nenhuma execução com estes filtros.</p>}
      </Section>
      <Section title="Registro de auditoria" description="Pedidos, planos, aprovações, etapas, resultados, erros, cancelamentos, pareamentos e mudanças de permissão.">
        {audit.data?.length ? (
          <ul className="divide-y divide-line rounded-lg border border-line text-sm" data-testid="audit">
            {audit.data.map((a) => <li key={a.id} className="flex flex-wrap justify-between gap-2 p-2"><span><Badge tone="outline">{a.actor === "user" ? "Você" : a.actor === "agent" ? "Agente" : a.actor === "device" ? "Dispositivo" : "Sistema"}</Badge> <span className="text-fg-subtle">{a.action}</span> {a.detail}</span><span className="text-xs text-fg-muted">{dtt(a.createdAt)}</span></li>)}
          </ul>
        ) : <p className="text-sm text-fg-muted">Sem registros.</p>}
      </Section>
      <ExecutionDialog id={open} onClose={() => setOpen(null)} />
    </div>
  );
}

/* ---------------- 8. Configurações ---------------- */

export function SettingsTab() {
  const { pol, save } = usePolicyEditor();
  const [limits, setLimits] = useState<{ maxSteps: number; maxExecutionsPerHour: number } | null>(null);
  useEffect(() => { if (pol.data) setLimits({ maxSteps: pol.data.rules.maxSteps, maxExecutionsPerHour: pol.data.rules.maxExecutionsPerHour }); }, [pol.data]);
  if (!pol.data || !limits) return <LoadingState />;
  const p = pol.data;
  return (
    <div className="flex flex-col gap-6">
      {save.error && <InlineAlert>{save.error.message}</InlineAlert>}
      <Section title="Nível de autonomia" description="A autonomia nunca ultrapassa as permissões: operações bloqueadas continuam bloqueadas e operações destrutivas sempre pedem aprovação.">
        <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Nível de autonomia">
          {(Object.keys(AUTO_AUTONOMY_LABEL) as Autonomy[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={p.autonomy === k} onClick={() => save.mutate({ autonomy: k })} className={`rounded-lg border p-4 text-left ${p.autonomy === k ? "border-brand-line bg-brand-soft" : "border-line bg-ink-900 hover:border-line-strong"}`}>
              <p className="font-medium">{AUTO_AUTONOMY_LABEL[k].label}</p>
              <p className="text-sm text-fg-muted">{AUTO_AUTONOMY_LABEL[k].description}</p>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Limites de execução">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate({ rules: limits }); }}>
          <label className="text-xs text-fg-muted">Etapas por execução (1–30)<Input type="number" min={1} max={30} className="mt-1 w-40" value={limits.maxSteps} onChange={(e) => setLimits({ ...limits, maxSteps: Number(e.target.value) })} /></label>
          <label className="text-xs text-fg-muted">Execuções por hora (1–60)<Input type="number" min={1} max={60} className="mt-1 w-40" value={limits.maxExecutionsPerHour} onChange={(e) => setLimits({ ...limits, maxExecutionsPerHour: Number(e.target.value) })} /></label>
          <Button type="submit" loading={save.isPending}>Salvar limites</Button>
        </form>
      </Section>
      <Section title="Aprovações fora do SEO Master">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.rules.allowDesktopApprovals} onChange={(e) => save.mutate({ rules: { allowDesktopApprovals: e.target.checked } })} />Permitir aprovar pelo aplicativo desktop</label>
        <p className="text-xs text-fg-muted">A extensão do navegador nunca aprova nada: ela só executa etapas já liberadas.</p>
      </Section>
      <Section title="Limites do aplicativo desktop">
        <ul className="list-inside list-disc text-sm text-fg-muted">
          <li>Só acessa as pastas que você escolher no próprio aplicativo, com acesso somente leitura ou leitura e escrita por pasta.</li>
          <li>Não segue links simbólicos para fora das pastas e nunca lê arquivos sensíveis (chaves, senhas, .env, .ssh, .git).</li>
          <li>Não executa programas, scripts ou comandos, não altera configurações do sistema e não controla outros aplicativos.</li>
          <li>Não sobrescreve arquivos ao criar, copiar ou mover; sobrescrever guarda cópia de segurança e excluir move para a lixeira do aplicativo.</li>
          <li>Lê arquivos de texto de até 1 MB e envia ao projeto arquivos de até 50 MB, uma etapa por vez.</li>
          <li>“Pausar tudo” no aplicativo interrompe a busca de etapas na hora; desconectar apaga o token do computador.</li>
        </ul>
      </Section>
    </div>
  );
}
