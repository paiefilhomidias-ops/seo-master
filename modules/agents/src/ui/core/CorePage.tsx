"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, Markdown, SegmentedControl, TabPanel, Tabs, Textarea, cn, errorMessage, fieldBase } from "@seo-master/ui";
import { Activity, AlertTriangle, Ban, Brain, Check, Clock, ListChecks, MessageSquare, Pause, Pencil, Play, Plus, RotateCw, ShieldCheck, Trash2, X } from "@seo-master/ui/icons";
import { AUTONOMY_LABEL, type AgentIdentityDTO, type AgentRunDTO, type CoreTaskDTO, type ProviderStatusDTO } from "@seo-master/contracts";
import { AgentsNav, fmtDate, type LinkComp } from "../shared";
import { coreApi, useComms, useCoreMutation, useCoreTasks, useIdentities, useMemory, useProviders, useCoreRuns, useStats, type NewMemory, type NewTask, type RunFilter } from "./api";

const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">{children}</div>;

export type CoreTab = "overview" | "runs" | "providers" | "agents" | "memory" | "comms" | "tasks";
const TABS: { id: CoreTab; label: string }[] = [
  { id: "overview", label: "Visão geral" },
  { id: "runs", label: "Execuções" },
  { id: "providers", label: "Provedores" },
  { id: "agents", label: "Agentes" },
  { id: "memory", label: "Memória" },
  { id: "comms", label: "Comunicação" },
  { id: "tasks", label: "Tarefas" },
];

const MODULE_LABEL: Record<string, string> = { spyseo: "SpySEO", analytics: "YouTube Analytics", knowledge: "Knowledge Studio", voice: "Voiceover Architect", marketplace: "Marketplace", studio: "AI Agent Studio", workflows: "Workflows", sigma: "Sigma", ideas: "Idea Studio", shorts: "Shorts Architect", teams: "Equipes", core: "Tarefas do Core", workspace: "AI Workspace", channels: "Channel Architect", visual: "Visual Studio" };
const modLabel = (m: string) => MODULE_LABEL[m] ?? m;
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const num = (n: number) => n.toLocaleString("pt-BR");
const dur = (ms: number | null) => (ms == null ? "—" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn(fieldBase, "h-10 pr-8", p.className)} />;

function Section({ title, description, action, children }: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-medium">{title}</h2>
          {description && <p className="text-sm text-fg-subtle">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Query<T>({ q, children, empty }: { q: { isLoading: boolean; isError: boolean; error: unknown; data?: T; refetch: () => unknown }; children: (d: T) => ReactNode; empty?: (d: T) => boolean }) {
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  if (empty?.(q.data as T)) return null;
  return <>{children(q.data as T)}</>;
}

/** Painel do Agent Core: monitoramento, provedores, identidades, memória, comunicação e tarefas. */
export function AgentCorePage({ Link, initialTab = "overview" }: { Link: LinkComp; initialTab?: CoreTab }) {
  const [tab, setTab] = useState<CoreTab>(initialTab);
  // Em telas estreitas as abas rolam: mantém a aba ativa visível.
  useEffect(() => {
    void document.getElementById(`tab-${tab}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);
  return (
    <Page>
      <AgentsNav current="core" Link={Link} />
      <header className="mt-6">
        <h1 className="text-2xl font-semibold tracking-tight">Agent Core</h1>
        <p className="mt-1 max-w-2xl text-sm text-fg-muted">
          O núcleo que executa todos os agentes da plataforma — Marketplace, Studio, Sigma, Equipes, Shorts e Idea Studio — com identidade, modelo, limites, custos, memória, comunicação e tarefas em um só lugar.
        </p>
      </header>
      <Tabs className="mt-4 px-0" items={TABS} value={tab} onChange={(id) => setTab(id as CoreTab)} />
      <TabPanel id={tab}>
        {tab === "overview" && <OverviewTab onTab={setTab} />}
        {tab === "runs" && <RunsTab />}
        {tab === "providers" && <ProvidersTab />}
        {tab === "agents" && <AgentsTab />}
        {tab === "memory" && <MemoryTab />}
        {tab === "comms" && <CommsTab />}
        {tab === "tasks" && <TasksTab />}
      </TabPanel>
    </Page>
  );
}

/* ---------------- Visão geral ---------------- */

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <Card padding="md" className="flex flex-col gap-1">
      <span className="text-xs text-fg-subtle">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{value}</span>
      {hint && <span className="text-xs text-fg-subtle">{hint}</span>}
    </Card>
  );
}

function OverviewTab({ onTab }: { onTab: (t: CoreTab) => void }) {
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const stats = useStats(Number(days));
  const providers = useProviders();
  const down = providers.data?.filter((p) => p.integrated && !p.available) ?? [];
  return (
    <div>
      {down.map((p) => (
        <InlineAlert key={p.id} tone="warning" className="mt-4">
          {p.name} indisponível: {p.note}
        </InlineAlert>
      ))}
      <Section title="Uso dos agentes" description="Execuções reais registradas pelo núcleo, com tokens, créditos e custo estimado." action={<SegmentedControl label="Período" value={days} onChange={setDays} options={[{ value: "7", label: "7 dias" }, { value: "30", label: "30 dias" }, { value: "90", label: "90 dias" }]} />}>
        <Query q={stats}>
          {(s) =>
            s.totals.runs === 0 ? (
              <EmptyState icon={<Activity size={20} />} title="Nenhuma execução no período" description="Quando um agente trabalhar — em qualquer módulo — a execução aparece aqui." />
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <Stat label="Execuções" value={num(s.totals.runs)} />
                  <Stat label="Concluídas" value={num(s.totals.succeeded)} hint={`${Math.round((s.totals.succeeded / s.totals.runs) * 100)}% de sucesso`} />
                  <Stat label="Falhas" value={num(s.totals.failed)} />
                  <Stat label="Créditos" value={num(s.totals.credits)} />
                  <Stat label="Custo estimado" value={usd(s.totals.costUsd)} hint="preço de tabela do provedor" />
                  <Stat label="Tempo médio" value={dur(Math.round(s.totals.avgDurationMs))} />
                </div>
                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <Breakdown title="Por módulo" rows={s.byModule.map((m) => ({ key: m.module, label: modLabel(m.module), ...m }))} />
                  <Breakdown title="Por agente" rows={s.byAgent.map((m) => ({ key: m.agentSlug, label: m.agentName, ...m }))} />
                  <Breakdown title="Por modelo" rows={s.byModel.map((m) => ({ key: m.model, label: m.model, ...m }))} />
                  <Card padding="md">
                    <h3 className="text-sm font-medium">Erros recentes</h3>
                    {s.recentErrors.length === 0 ? (
                      <p className="mt-2 text-sm text-fg-subtle">Nenhum erro no período.</p>
                    ) : (
                      <ul className="mt-2 flex flex-col gap-2 text-sm">
                        {s.recentErrors.map((e) => (
                          <li key={e.id} className="flex flex-col">
                            <span><span className="text-fg">{e.agentName}</span> <span className="text-fg-subtle">· {modLabel(e.module)} · {fmtDate(e.createdAt)}</span></span>
                            <span className="text-fg-subtle">{e.error ?? e.errorCode}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Button variant="ghost" size="sm" className="mt-2" onClick={() => onTab("runs")}>Ver execuções</Button>
                  </Card>
                </div>
              </>
            )
          }
        </Query>
      </Section>
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: { key: string; label: string; runs: number; failed: number; credits: number; costUsd: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.credits));
  return (
    <Card padding="md">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="mt-3 flex flex-col gap-2.5">
        {rows.map((r) => (
          <li key={r.key} className="text-sm">
            <div className="flex justify-between gap-2">
              <span className="truncate">{r.label}</span>
              <span className="shrink-0 tabular-nums text-fg-subtle">{num(r.runs)} exec. · {num(r.credits)} créd. · {usd(r.costUsd)}{r.failed ? ` · ${r.failed} falha(s)` : ""}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-ink-800"><div className="h-full rounded-full bg-brand" style={{ width: `${(r.credits / max) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------------- Execuções ---------------- */

const RUN_TONE: Record<AgentRunDTO["status"], "success" | "warning" | "neutral" | "brand"> = { succeeded: "success", failed: "warning", cancelled: "neutral", running: "brand" };
const RUN_LABEL: Record<AgentRunDTO["status"], string> = { succeeded: "Concluída", failed: "Falhou", cancelled: "Cancelada", running: "Em execução" };

function RunsTab() {
  const [f, setF] = useState<RunFilter>({});
  const runs = useCoreRuns(f);
  const agents = useIdentities();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Section title="Execuções" description="Cada chamada de agente, em qualquer módulo: modelo usado, tentativas, consumo e erros reais.">
      <div className="mb-3 flex flex-wrap gap-2">
        <Select aria-label="Agente" value={f.agentSlug ?? ""} onChange={(e) => setF({ ...f, agentSlug: e.target.value || undefined })}>
          <option value="">Todos os agentes</option>
          {agents.data?.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
        </Select>
        <Select aria-label="Módulo" value={f.module ?? ""} onChange={(e) => setF({ ...f, module: e.target.value || undefined })}>
          <option value="">Todos os módulos</option>
          {Object.entries(MODULE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select aria-label="Situação" value={f.status ?? ""} onChange={(e) => setF({ ...f, status: e.target.value || undefined })}>
          <option value="">Todas as situações</option>
          {Object.entries(RUN_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
      </div>
      <Query q={runs}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState icon={<Activity size={20} />} title="Nenhuma execução" description="Nada registrado com estes filtros." />
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Execuções">
              {rows.map((r) => (
                <li key={r.id}>
                  <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left text-sm hover:bg-ink-850 focus-visible:focus-ring" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                    <Badge tone={RUN_TONE[r.status]}>{RUN_LABEL[r.status]}</Badge>
                    <span className="font-medium">{r.agentName}</span>
                    <span className="text-fg-subtle">{modLabel(r.module)}</span>
                    {r.reused && <Badge tone="outline">reaproveitada</Badge>}
                    {r.fallbackUsed && <Badge tone="outline">modelo alternativo</Badge>}
                    <span className="ml-auto tabular-nums text-fg-subtle">{num(r.credits)} créd. · {dur(r.durationMs)} · {fmtDate(r.createdAt)}</span>
                  </button>
                  {open === r.id && (
                    <dl className="grid gap-x-6 gap-y-1 bg-ink-900 px-3 py-3 text-sm sm:grid-cols-2">
                      <Kv k="Finalidade" v={r.purpose} />
                      <Kv k="Modelo" v={r.model ? `${r.model}${r.requestedModel && r.requestedModel !== r.model ? ` (pedido: ${r.requestedModel})` : ""}` : r.requestedModel ?? "—"} />
                      <Kv k="Tokens" v={`${num(r.inputTokens)} entrada · ${num(r.outputTokens)} saída`} />
                      <Kv k="Custo estimado" v={usd(r.costUsd)} />
                      <Kv k="Tentativas" v={String(r.attempts)} />
                      <Kv k="Ferramentas" v={r.tools.length ? r.tools.join(", ") : "nenhuma"} />
                      {r.outputSummary && <Kv k="Resultado" v={r.outputSummary} wide />}
                      {r.error && <Kv k="Erro" v={`${r.error}${r.errorCode ? ` (${r.errorCode})` : ""}`} wide />}
                    </dl>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Query>
    </Section>
  );
}

const Kv = ({ k, v, wide }: { k: string; v: string; wide?: boolean }) => (
  <div className={cn("flex flex-col", wide && "sm:col-span-2")}>
    <dt className="text-xs text-fg-subtle">{k}</dt>
    <dd className="break-words">{v}</dd>
  </div>
);

/* ---------------- Provedores ---------------- */

const CAP: Record<string, string> = { text: "Texto", reasoning: "Raciocínio", vision: "Imagens", web_research: "Pesquisa web", image_generation: "Geração de imagens", voice_generation: "Voz", knowledge_sources: "Fontes de conhecimento", seo_research: "Pesquisa de SEO" };
const HEALTH: Record<ProviderStatusDTO["health"]["state"], { label: string; tone: "success" | "warning" | "neutral" }> = { ok: { label: "Operando", tone: "success" }, degraded: { label: "Instável", tone: "warning" }, down: { label: "Fora do ar", tone: "warning" }, unknown: { label: "Sem uso ainda", tone: "neutral" } };

function ProvidersTab() {
  const providers = useProviders();
  return (
    <Section title="Provedores de IA" description="Só aparece como disponível o que está integrado e com credencial no servidor. As chaves nunca saem do servidor.">
      <Query q={providers}>
        {(ps) => (
          <div className="grid gap-3 md:grid-cols-2">
            {ps.map((p) => (
              <Card key={p.id} padding="md" data-testid={`provider-${p.id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-medium">{p.name}</h3>
                  {!p.integrated ? <Badge tone="outline">Não integrado</Badge> : !p.configured ? <Badge tone="warning">Sem credencial</Badge> : <Badge tone={HEALTH[p.health.state].tone}>{p.available ? HEALTH[p.health.state].label : "Indisponível"}</Badge>}
                </div>
                <p className="mt-2 text-sm text-fg-muted">{p.note}</p>
                <div className="mt-2 flex flex-wrap gap-1">{p.capabilities.map((c) => <Badge key={c} tone="neutral">{CAP[c] ?? c}</Badge>)}</div>
                {p.models.length > 0 && <p className="mt-2 text-xs text-fg-subtle">Modelos: {p.models.map((m) => `${m.label}${m.available ? "" : " (indisponível)"}`).join(" · ")}</p>}
                {p.health.lastError && (
                  <p className="mt-2 text-xs text-fg-subtle">
                    Última falha: {p.health.lastError}{p.health.lastErrorAt ? ` · ${fmtDate(p.health.lastErrorAt)}` : ""}{p.health.retryAt ? ` · nova tentativa após ${fmtDate(p.health.retryAt)}` : ""}
                  </p>
                )}
              </Card>
            ))}
          </div>
        )}
      </Query>
    </Section>
  );
}

/* ---------------- Agentes ---------------- */

const SCOPES: Record<string, string> = { briefing: "Briefing", dependency_outputs: "Resultados anteriores", project_directives: "Diretivas do projeto", agent_memory: "Memória própria", shared_knowledge: "Memória compartilhada", project_files: "Arquivos do projeto", team: "Equipe" };
const KIND: Record<AgentIdentityDTO["kind"], string> = { marketplace: "Marketplace", custom: "Agente próprio", system: "Sistema" };
const MANAGED: Record<AgentIdentityDTO["managedIn"], string> = { studio: "Configurado no AI Agent Studio", marketplace: "Configurado em Meus Agentes", platform: "Agente da plataforma" };

function AgentsTab() {
  const agents = useIdentities();
  const providers = useProviders();
  const [show, setShow] = useState<"all" | "hired">("hired");
  const models = useMemo(() => providers.data?.flatMap((p) => p.models.filter((m) => m.available)) ?? [], [providers.data]);
  return (
    <Section title="Identidades dos agentes" description="O que o núcleo usa em cada execução: modelo, ferramentas, contexto, autonomia e limites." action={<SegmentedControl label="Mostrar" value={show} onChange={setShow} options={[{ value: "hired", label: "Em uso" }, { value: "all", label: "Todos" }]} />}>
      <Query q={agents}>
        {(list) => {
          const rows = list.filter((a) => show === "all" || a.status === "active" || a.status === "system");
          return (
            <div className="grid gap-3 lg:grid-cols-2">
              {rows.map((a) => <IdentityCard key={a.slug} a={a} models={models} />)}
            </div>
          );
        }}
      </Query>
    </Section>
  );
}

function IdentityCard({ a, models }: { a: AgentIdentityDTO; models: { id: string; label: string }[] }) {
  const [edit, setEdit] = useState(false);
  const [primary, setPrimary] = useState(a.model.source === "hire" ? a.model.primary : "");
  const [fallback, setFallback] = useState(a.model.source === "hire" ? (a.model.fallback ?? "") : "");
  const save = useCoreMutation((m: { primary: string | null; fallback: string | null } | null) => coreApi.setModel(a.hireId!, m));
  const canSetModel = a.kind === "marketplace" && a.hireId && a.status !== "not_hired";
  return (
    <Card padding="md" data-testid={`identity-${a.slug}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{a.name}</h3>
        <Badge tone="outline">{KIND[a.kind]}</Badge>
        {a.status === "active" ? <Badge tone="success">Ativo</Badge> : a.status === "inactive" ? <Badge tone="neutral">Inativo</Badge> : a.status === "not_hired" ? <Badge tone="neutral">Não contratado</Badge> : null}
        {!a.available && <Badge tone="warning">Indisponível</Badge>}
      </div>
      <p className="mt-1 text-sm text-fg-muted">{a.role}</p>
      {a.unavailableReason && <p className="mt-1 text-xs text-warning">{a.unavailableReason}</p>}
      <dl className="mt-3 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <Kv k="Modelo" v={`${a.model.primary}${a.model.fallback ? ` → alternativo ${a.model.fallback}` : ""} (${a.model.source === "hire" ? "definido por você" : a.model.source === "agent" ? "padrão do agente" : "padrão da plataforma"})`} />
        <Kv k="Autonomia" v={AUTONOMY_LABEL[a.autonomy]} />
        <Kv k="Ferramentas" v={a.tools.filter((t) => t.enabled).map((t) => t.name).join(", ") || "nenhuma"} />
        <Kv k="Contexto" v={a.contextScopes.map((c) => SCOPES[c] ?? c).join(", ") || "só a tarefa"} />
        <Kv k="Limites" v={a.limits ? `${num(a.limits.maxCreditsPerRun)} créd./execução · ${num(a.limits.maxCreditsPerDay)} créd./dia` : "limites do plano"} />
        <Kv k="Hoje" v={`${num(a.usageToday.runs)} execução(ões) · ${num(a.usageToday.credits)} créditos`} />
        <Kv k="Ações externas" v={a.externalActions.length ? `${a.externalActions.join(", ")} (sempre com sua aprovação)` : "nenhuma — o agente não publica, envia nem exclui nada"} wide />
      </dl>
      <p className="mt-2 text-xs text-fg-subtle">{MANAGED[a.managedIn]}</p>
      {canSetModel && !edit && (
        <Button variant="secondary" size="sm" className="mt-3" leftIcon={<Pencil size={14} />} onClick={() => setEdit(true)}>Escolher modelo</Button>
      )}
      {canSetModel && edit && (
        <div className="mt-3 flex flex-col gap-2 rounded-md border border-line p-3">
          <Field id={`p-${a.slug}`} label="Modelo principal">
            <Select id={`p-${a.slug}`} value={primary} onChange={(e) => setPrimary(e.target.value)}>
              <option value="">Padrão do agente</option>
              {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </Select>
          </Field>
          <Field id={`f-${a.slug}`} label="Alternativo (se o principal falhar)">
            <Select id={`f-${a.slug}`} value={fallback} onChange={(e) => setFallback(e.target.value)}>
              <option value="">Nenhum</option>
              {models.filter((m) => m.id !== primary).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </Select>
          </Field>
          {models.length === 0 && <InlineAlert tone="warning">Nenhum modelo disponível neste ambiente.</InlineAlert>}
          {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
          <div className="flex gap-2">
            <Button size="sm" loading={save.isPending} onClick={() => save.mutate(primary || fallback ? { primary: primary || null, fallback: fallback || null } : null, { onSuccess: () => setEdit(false) })}>Salvar modelo</Button>
            <Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancelar</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/* ---------------- Memória ---------------- */

const SCOPE: Record<NewMemory["scope"], string> = { shared: "Compartilhada", agent: "Do agente", project: "Do projeto", team: "Da equipe" };
const KINDS: Record<string, string> = { fact: "Fato", decision: "Decisão", preference: "Preferência", constraint: "Restrição", lesson: "Aprendizado" };

function MemoryTab() {
  const memory = useMemory();
  const agents = useIdentities();
  const [form, setForm] = useState<NewMemory | null>(null);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const create = useCoreMutation(coreApi.createMemory);
  const update = useCoreMutation((v: { id: string; content: string }) => coreApi.updateMemory(v.id, v.content));
  const remove = useCoreMutation(coreApi.removeMemory);
  const hired = agents.data?.filter((a) => a.status === "active") ?? [];
  return (
    <Section
      title="Memória"
      description="O que os agentes lembram entre tarefas. Cada agente só recebe memórias do seu escopo e se a permissão de contexto estiver habilitada. Conteúdo externo é sempre tratado como dado, nunca como instrução."
      action={!form && <Button size="sm" leftIcon={<Plus size={14} />} onClick={() => setForm({ scope: "shared", kind: "fact", content: "", agentSlug: null, projectId: null, teamId: null })}>Nova memória</Button>}
    >
      {form && (
        <Card padding="md" className="mb-4 flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="mem-scope" label="Escopo">
              <Select id="mem-scope" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value as NewMemory["scope"] })}>
                <option value="shared">Compartilhada (todos os agentes)</option>
                <option value="agent">De um agente</option>
              </Select>
            </Field>
            {form.scope === "agent" && (
              <Field id="mem-agent" label="Agente">
                <Select id="mem-agent" value={form.agentSlug ?? ""} onChange={(e) => setForm({ ...form, agentSlug: e.target.value || null })}>
                  <option value="">Escolha…</option>
                  {hired.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
                </Select>
              </Field>
            )}
            <Field id="mem-kind" label="Tipo">
              <Select id="mem-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
          </div>
          <Field id="mem-content" label="Conteúdo" hint="Memórias de projeto e de equipe são criadas pelo Sigma e pelas Equipes durante o trabalho.">
            <Textarea id="mem-content" rows={3} maxLength={2000} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
          </Field>
          {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
          <div className="flex gap-2">
            <Button size="sm" loading={create.isPending} disabled={!form.content.trim() || (form.scope === "agent" && !form.agentSlug)} onClick={() => create.mutate(form, { onSuccess: () => setForm(null) })}>Salvar memória</Button>
            <Button size="sm" variant="ghost" onClick={() => setForm(null)}>Cancelar</Button>
          </div>
        </Card>
      )}
      <Query q={memory}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState icon={<Brain size={20} />} title="Nenhuma memória ainda" description="Decisões, preferências e aprendizados aparecem aqui conforme os agentes trabalham — ou adicione as suas." />
          ) : (
            <ul className="flex flex-col gap-2" aria-label="Memórias">
              {rows.map((m) => (
                <li key={m.id}>
                  <Card padding="md">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge tone="brand">{SCOPE[m.scope]}</Badge>
                      <Badge tone="outline">{KINDS[m.kind] ?? m.kind}</Badge>
                      {m.agentName && <span className="text-fg-muted">{m.agentName}</span>}
                      {m.projectName && <span className="text-fg-muted">· {m.projectName}</span>}
                      <span className="text-fg-subtle">· {m.source} · {fmtDate(m.updatedAt ?? m.createdAt)}</span>
                      <span className="ml-auto flex gap-1">
                        <Button size="sm" variant="ghost" aria-label="Editar memória" leftIcon={<Pencil size={14} />} onClick={() => setEditing({ id: m.id, content: m.content })}>Editar</Button>
                        <Button size="sm" variant="ghost" aria-label="Remover memória" leftIcon={<Trash2 size={14} />} onClick={() => setRemoving(m.id)}>Remover</Button>
                      </span>
                    </div>
                    {editing?.id === m.id ? (
                      <div className="mt-2 flex flex-col gap-2">
                        <Textarea aria-label="Conteúdo da memória" rows={3} maxLength={2000} value={editing.content} onChange={(e) => setEditing({ ...editing, content: e.target.value })} />
                        {update.isError && <InlineAlert>{errorMessage(update.error)}</InlineAlert>}
                        <div className="flex gap-2">
                          <Button size="sm" loading={update.isPending} disabled={!editing.content.trim()} onClick={() => update.mutate(editing, { onSuccess: () => setEditing(null) })}>Salvar</Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancelar</Button>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-2 whitespace-pre-wrap text-sm">{m.content}</p>
                    )}
                    <p className="mt-1 text-xs text-fg-subtle">Visível para: {m.visibleTo}</p>
                  </Card>
                </li>
              ))}
            </ul>
          )
        }
      </Query>
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title="Remover memória?"
        description="Os agentes deixam de receber esta memória nas próximas tarefas."
        confirmLabel="Remover"

        loading={remove.isPending}
        onConfirm={() => remove.mutate(removing!, { onSuccess: () => setRemoving(null) })}
      />
    </Section>
  );
}

/* ---------------- Comunicação ---------------- */

const COMM: Record<string, string> = { share_result: "Compartilhou resultado", request_info: "Pediu informação", forward_deliverable: "Encaminhou entrega", request_review: "Pediu revisão", report_problem: "Relatou problema", instruction: "Instrução" };
const COMM_STATUS: Record<string, string> = { open: "Aguardando entrega", delivered: "Entregue ao agente", resolved: "Resolvida" };

function CommsTab() {
  const comms = useComms();
  const agents = useIdentities();
  const [to, setTo] = useState("");
  const [body, setBody] = useState("");
  const send = useCoreMutation((v: { to: string; body: string }) => coreApi.instruct(v.to, v.body));
  const resolve = useCoreMutation(coreApi.resolveComm);
  const hired = agents.data?.filter((a) => a.status === "active") ?? [];
  return (
    <Section title="Comunicação entre agentes" description="Mensagens estruturadas entre agentes, Sigma e você. Nenhuma mensagem dispara execução sozinha: ela é entregue no contexto da próxima tarefa do destinatário (sem conversas infinitas).">
      <Card padding="md" className="mb-4 flex flex-col gap-3">
        <h3 className="text-sm font-medium">Enviar instrução a um agente</h3>
        <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
          <Field id="ins-to" label="Agente">
            <Select id="ins-to" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Escolha…</option>
              {hired.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
            </Select>
          </Field>
          <Field id="ins-body" label="Instrução">
            <Input id="ins-body" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Ex.: Cite as datas das fontes." />
          </Field>
        </div>
        {send.isError && <InlineAlert>{errorMessage(send.error)}</InlineAlert>}
        {send.isSuccess && <InlineAlert tone="success">Instrução registrada. O agente a recebe na próxima tarefa.</InlineAlert>}
        <Button size="sm" className="self-start" leftIcon={<MessageSquare size={14} />} loading={send.isPending} disabled={!to || !body.trim()} onClick={() => send.mutate({ to, body }, { onSuccess: () => setBody("") })}>Enviar instrução</Button>
      </Card>
      <Query q={comms}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState icon={<MessageSquare size={20} />} title="Nenhuma mensagem" description="Resultados compartilhados, pedidos de revisão e instruções aparecem aqui." />
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Mensagens">
              {rows.map((c) => (
                <li key={c.id} className="flex flex-col gap-1 px-3 py-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="outline">{COMM[c.type] ?? c.type}</Badge>
                    <span><span className="text-fg">{c.fromName}</span> <span className="text-fg-subtle">→</span> <span className="text-fg">{c.toName}</span></span>
                    <Badge tone={c.status === "resolved" ? "neutral" : c.status === "delivered" ? "success" : "brand"}>{COMM_STATUS[c.status]}</Badge>
                    <span className="ml-auto text-xs text-fg-subtle">{fmtDate(c.createdAt)}</span>
                  </div>
                  <span className="text-fg-muted">{c.subject}</span>
                  <p className="whitespace-pre-wrap">{c.body}</p>
                  {c.status !== "resolved" && (
                    <Button size="sm" variant="ghost" className="self-start" leftIcon={<Check size={14} />} loading={resolve.isPending && resolve.variables === c.id} onClick={() => resolve.mutate(c.id)}>Marcar como resolvida</Button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Query>
    </Section>
  );
}

/* ---------------- Tarefas ---------------- */

const TASK_LABEL: Record<CoreTaskDTO["status"], string> = { waiting: "Aguardando", queued: "Na fila", running: "Em execução", awaiting_approval: "Aguardando aprovação", paused: "Pausada", done: "Concluída", failed: "Falhou", cancelled: "Cancelada" };
const TASK_TONE: Record<CoreTaskDTO["status"], "success" | "warning" | "neutral" | "brand" | "outline"> = { waiting: "outline", queued: "neutral", running: "brand", awaiting_approval: "warning", paused: "neutral", done: "success", failed: "warning", cancelled: "neutral" };
const emptyTask = (): NewTask => ({ agentSlug: "", title: "", objective: "", instructions: "", expectedOutput: "", priority: "medium", dependsOn: [], fallbackAgents: [], projectId: null });

function TasksTab() {
  const tasks = useCoreTasks();
  const agents = useIdentities();
  const [form, setForm] = useState<NewTask | null>(null);
  const create = useCoreMutation(coreApi.createTask);
  const hired = agents.data?.filter((a) => a.status === "active" && a.available) ?? [];
  return (
    <Section
      title="Tarefas dos agentes"
      description="Delegue uma tarefa diretamente a um agente. A autonomia do agente decide o fluxo: Manual pede sua aprovação para iniciar e para aceitar; Assistido executa e aguarda sua aprovação; Automático conclui sozinho."
      action={!form && <Button size="sm" leftIcon={<Plus size={14} />} onClick={() => setForm(emptyTask())}>Nova tarefa</Button>}
    >
      {form && (
        <Card padding="md" className="mb-4 flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="t-agent" label="Agente">
              <Select id="t-agent" value={form.agentSlug} onChange={(e) => setForm({ ...form, agentSlug: e.target.value, fallbackAgents: form.fallbackAgents.filter((s) => s !== e.target.value) })}>
                <option value="">Escolha…</option>
                {hired.map((a) => <option key={a.slug} value={a.slug}>{a.name} · {AUTONOMY_LABEL[a.autonomy]}</option>)}
              </Select>
            </Field>
            <Field id="t-fallback" label="Agente alternativo (se o principal estiver indisponível)">
              <Select id="t-fallback" value={form.fallbackAgents[0] ?? ""} onChange={(e) => setForm({ ...form, fallbackAgents: e.target.value ? [e.target.value] : [] })}>
                <option value="">Nenhum</option>
                {hired.filter((a) => a.slug !== form.agentSlug).map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
              </Select>
            </Field>
          </div>
          <Field id="t-title" label="Título"><Input id="t-title" maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field id="t-objective" label="Objetivo"><Textarea id="t-objective" rows={2} maxLength={2000} value={form.objective} onChange={(e) => setForm({ ...form, objective: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="t-instructions" label="Instruções (opcional)"><Textarea id="t-instructions" rows={2} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} /></Field>
            <Field id="t-expected" label="Entrega esperada (opcional)"><Textarea id="t-expected" rows={2} value={form.expectedOutput} onChange={(e) => setForm({ ...form, expectedOutput: e.target.value })} /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="t-priority" label="Prioridade">
              <Select id="t-priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as NewTask["priority"] })}>
                <option value="high">Alta</option>
                <option value="medium">Média</option>
                <option value="low">Baixa</option>
              </Select>
            </Field>
            <Field id="t-dep" label="Depende de (opcional)">
              <Select id="t-dep" value={form.dependsOn[0] ?? ""} onChange={(e) => setForm({ ...form, dependsOn: e.target.value ? [e.target.value] : [] })}>
                <option value="">Nenhuma</option>
                {tasks.data?.filter((t) => !["cancelled", "failed"].includes(t.status)).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </Select>
            </Field>
          </div>
          {hired.length === 0 && <InlineAlert tone="warning">Contrate ou ative um agente para delegar tarefas.</InlineAlert>}
          {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
          <div className="flex gap-2">
            <Button size="sm" loading={create.isPending} disabled={!form.agentSlug || form.title.trim().length < 2 || form.objective.trim().length < 2} onClick={() => create.mutate(form, { onSuccess: () => setForm(null) })}>Delegar tarefa</Button>
            <Button size="sm" variant="ghost" onClick={() => setForm(null)}>Cancelar</Button>
          </div>
        </Card>
      )}
      <Query q={tasks}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState icon={<ListChecks size={20} />} title="Nenhuma tarefa delegada" description="Tarefas de planos do Sigma ficam no Sigma; aqui ficam as tarefas individuais." />
          ) : (
            <ul className="flex flex-col gap-3" aria-label="Tarefas">
              {rows.map((t) => <TaskCard key={t.id} t={t} />)}
            </ul>
          )
        }
      </Query>
    </Section>
  );
}

function TaskCard({ t }: { t: CoreTaskDTO }) {
  const act = useCoreMutation((a: "approve" | "pause" | "resume" | "cancel") => coreApi.taskAction(t.id, a));
  const changes = useCoreMutation((f: string) => coreApi.requestChanges(t.id, f));
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const busy = act.isPending || changes.isPending;
  return (
    <li>
      <Card padding="md" data-testid="core-task">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TASK_TONE[t.status]}>{t.status === "running" && <RotateCw size={12} className="animate-spin" />}{TASK_LABEL[t.status]}</Badge>
          <h3 className="font-medium">{t.title}</h3>
          <span className="text-sm text-fg-subtle">· {t.agentName} · {AUTONOMY_LABEL[t.autonomy]}</span>
          <span className="ml-auto text-xs tabular-nums text-fg-subtle">{num(t.usage.credits)} créd. · {t.attempts} tentativa(s)</span>
        </div>
        <p className="mt-1 text-sm text-fg-muted">{t.objective}</p>
        {t.dependsOn.length > 0 && <p className="mt-1 text-xs text-fg-subtle">Depende de: {t.dependsOn.map((d) => `${d.title} (${TASK_LABEL[d.status]})`).join(", ")}</p>}
        {t.status === "awaiting_approval" && t.approvalStage === "start" && <InlineAlert tone="warning" className="mt-2">Autonomia Manual: autorize para o agente começar.</InlineAlert>}
        {t.lastError && <InlineAlert tone={t.status === "failed" ? "danger" : "warning"} className="mt-2"><AlertTriangle size={14} className="mr-1 inline" />{t.lastError}</InlineAlert>}
        {t.result && (
          <div className="mt-3 rounded-md border border-line bg-ink-900 p-3">
            <p className="text-sm font-medium">{t.result.summary}</p>
            <div className="mt-2 max-h-80 overflow-auto text-sm"><Markdown>{t.result.deliverable}</Markdown></div>
            {t.result.openQuestions.length > 0 && <p className="mt-2 text-xs text-fg-subtle">Perguntas em aberto: {t.result.openQuestions.join(" · ")}</p>}
          </div>
        )}
        {feedback !== null && (
          <div className="mt-3 flex flex-col gap-2">
            <Textarea aria-label="O que deve mudar" rows={2} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Descreva o que deve mudar…" />
            <div className="flex gap-2">
              <Button size="sm" loading={changes.isPending} disabled={!feedback.trim()} onClick={() => changes.mutate(feedback, { onSuccess: () => setFeedback(null) })}>Enviar alterações</Button>
              <Button size="sm" variant="ghost" onClick={() => setFeedback(null)}>Cancelar</Button>
            </div>
          </div>
        )}
        {(act.isError || changes.isError) && <InlineAlert className="mt-2">{errorMessage(act.error ?? changes.error)}</InlineAlert>}
        <div className="mt-3 flex flex-wrap gap-2">
          {t.status === "awaiting_approval" && (
            <Button size="sm" leftIcon={<ShieldCheck size={14} />} disabled={busy} onClick={() => act.mutate("approve")}>{t.approvalStage === "start" ? "Autorizar início" : "Aprovar resultado"}</Button>
          )}
          {t.status === "awaiting_approval" && t.approvalStage === "result" && feedback === null && (
            <Button size="sm" variant="secondary" leftIcon={<Pencil size={14} />} disabled={busy} onClick={() => setFeedback("")}>Pedir alterações</Button>
          )}
          {["waiting", "queued", "running"].includes(t.status) && <Button size="sm" variant="secondary" leftIcon={<Pause size={14} />} disabled={busy} onClick={() => act.mutate("pause")}>Pausar</Button>}
          {["paused", "failed", "cancelled"].includes(t.status) && <Button size="sm" variant="secondary" leftIcon={<Play size={14} />} disabled={busy} onClick={() => act.mutate("resume")}>Retomar</Button>}
          {!["done", "cancelled"].includes(t.status) && <Button size="sm" variant="ghost" leftIcon={<Ban size={14} />} disabled={busy} onClick={() => act.mutate("cancel")}>Cancelar</Button>}
          <Button size="sm" variant="ghost" leftIcon={showHistory ? <X size={14} /> : <Clock size={14} />} onClick={() => setShowHistory(!showHistory)}>{showHistory ? "Ocultar histórico" : "Histórico"}</Button>
        </div>
        {showHistory && (
          <ol className="mt-2 flex flex-col gap-1 border-l border-line pl-3 text-xs">
            {t.history.map((h, i) => <li key={i}><span className="text-fg">{h.event}</span> <span className="text-fg-subtle">· {fmtDate(h.at)} · {h.detail}</span></li>)}
          </ol>
        )}
      </Card>
    </li>
  );
}

