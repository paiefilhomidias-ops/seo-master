"use client";
import { useMemo, useState } from "react";
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, InlineAlert, Input, LoadingState, Markdown, Select, cn, errorMessage } from "@seo-master/ui";
import { ArrowRight, Check, Eye, Search, Sparkles, Wand2 } from "@seo-master/ui/icons";
import type { AgentListingDTO } from "@seo-master/contracts";
import { agentsApi, useAgentsMutation, useCatalog, useHireDetail, useHires, useListing, useOverview } from "./api";
import { AgentIcon, AgentsNav, PricingNote, type LinkComp } from "./shared";

const Page = ({ children }: { children: React.ReactNode }) => <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">{children}</div>;

/* =====================================================================
 * Primeira experiência: criar ou contratar (escolha não permanente)
 * ===================================================================== */

export function AgentsHome({ Link, onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const overview = useOverview();
  if (overview.isLoading) return <LoadingState label="Carregando…" />;
  if (overview.isError) return <ErrorState description={errorMessage(overview.error)} onRetry={() => void overview.refetch()} />;
  const first = overview.data!.firstVisit;
  return (
    <Page>
      <AgentsNav current={first ? "marketplace" : "mine"} Link={Link} />
      <div className="mx-auto flex max-w-3xl flex-col items-center py-10 text-center">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{first ? "Monte sua equipe de agentes" : "Seus agentes"}</h1>
        <p className="mt-3 max-w-xl text-fg-muted">
          {first
            ? "Comece como preferir. Você pode usar os dois caminhos quando quiser."
            : `${overview.data!.activeCount} agente(s) ativo(s). Contrate mais especialistas ou crie o seu.`}
        </p>
        <div className="mt-8 grid w-full gap-4 sm:grid-cols-2">
          {[
            { href: "/agentes/studio", icon: <Wand2 size={22} />, title: "Criar meu próprio agente", text: "Defina papel, instruções e permissões no AI Agent Studio." },
            { href: "/agentes/marketplace", icon: <Sparkles size={22} />, title: "Contratar um agente pronto", text: "Especialistas oficiais, gratuitos para contratar. O uso consome créditos." },
          ].map((c) => (
            <Card
              key={c.href}
              variant="interactive"
              padding="lg"
              role="link"
              tabIndex={0}
              onClick={() => onNavigate(c.href)}
              onKeyDown={(e) => e.key === "Enter" && onNavigate(c.href)}
              className="flex flex-col items-start gap-3 text-left"
            >
              <span className="grid size-11 place-items-center rounded-lg border border-line-strong bg-graphite text-fg">{c.icon}</span>
              <span className="text-lg font-medium">{c.title}</span>
              <span className="text-sm text-fg-subtle">{c.text}</span>
              <span className="mt-2 inline-flex items-center gap-1 text-sm text-fg">Continuar <ArrowRight size={14} /></span>
            </Card>
          ))}
        </div>
        {!first && (
          <Button variant="ghost" className="mt-6" rightIcon={<ArrowRight size={14} />} onClick={() => onNavigate("/agentes/meus")}>
            Ir para Meus Agentes
          </Button>
        )}
      </div>
    </Page>
  );
}

/* =====================================================================
 * Exploração
 * ===================================================================== */

function HireButton({ agent, size = "sm" }: { agent: AgentListingDTO; size?: "sm" | "md" }) {
  const hire = useAgentsMutation((slug: string) => agentsApi.hire(slug));
  const [error, setError] = useState<string | null>(null);
  if (agent.hire?.status === "active") return <Badge tone="success" className="self-start"><Check size={12} /> Contratado</Badge>;
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        variant="primary"
        size={size}
        loading={hire.isPending}
        onClick={(e) => {
          e.stopPropagation();
          setError(null);
          hire.mutate(agent.slug, { onError: (err) => setError(errorMessage(err)) });
        }}
      >
        {agent.hire ? "Reativar" : "Contratar grátis"}
      </Button>
      {error && <span className="text-xs text-brand">{error}</span>}
    </span>
  );
}

export function MarketplacePage({ Link, onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const catalog = useCatalog();
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("all");
  const categories = useMemo(() => [...new Set((catalog.data ?? []).map((a) => a.category))], [catalog.data]);
  const list = (catalog.data ?? []).filter((a) => {
    const term = q.trim().toLowerCase();
    const matches = !term || [a.name, a.specialty, a.role, ...a.capabilities].some((x) => x.toLowerCase().includes(term));
    return matches && (category === "all" || a.category === category);
  });

  return (
    <Page>
      <AgentsNav current="marketplace" Link={Link} />
      <header className="mt-8 flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Agent Marketplace</h1>
        <p className="max-w-2xl text-fg-muted">Especialistas prontos para trabalhar nos seus projetos. Contratar é gratuito; cada uso consome créditos de IA do seu plano.</p>
      </header>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <span className="sr-only">Buscar por nome ou capacidade</span>
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome ou capacidade (ex.: legendas, títulos)" className="pl-9" />
        </label>
        <div role="group" aria-label="Categorias" className="flex flex-wrap gap-1.5">
          {["all", ...categories].map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={cn("h-8 rounded-md border px-3 text-sm transition-colors focus-visible:focus-ring", category === c ? "border-brand-line bg-ink-800 text-fg" : "border-line text-fg-subtle hover:text-fg")}
            >
              {c === "all" ? "Todas" : c}
            </button>
          ))}
        </div>
      </div>

      {catalog.isLoading ? (
        <LoadingState label="Carregando agentes…" />
      ) : catalog.isError ? (
        <ErrorState description={errorMessage(catalog.error)} onRetry={() => void catalog.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={<Search size={20} />} title="Nenhum agente encontrado" description="Tente outro termo ou categoria." />
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((a) => (
            <Card
              key={a.slug}
              variant="interactive"
              padding="md"
              role="link"
              tabIndex={0}
              aria-label={`${a.name} — ${a.specialty}`}
              onClick={() => onNavigate(`/agentes/marketplace/${a.slug}`)}
              onKeyDown={(e) => e.key === "Enter" && onNavigate(`/agentes/marketplace/${a.slug}`)}
              className="flex flex-col gap-4"
            >
              <div className="flex items-start gap-3">
                <AgentIcon name={a.icon} />
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-fg">{a.name}</div>
                  <div className="text-xs text-fg-subtle">{a.category} · {a.specialty}</div>
                </div>
              </div>
              <p className="line-clamp-3 text-sm text-fg-muted">{a.description}</p>
              <div className="flex flex-wrap gap-1.5">
                {a.capabilities.slice(0, 4).map((c) => <Badge key={c}>{c}</Badge>)}
              </div>
              <div className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-3">
                <PricingNote />
                <HireButton agent={a} />
              </div>
            </Card>
          ))}
        </div>
      )}
    </Page>
  );
}

/* =====================================================================
 * Página individual do agente
 * ===================================================================== */

export function AgentDetailPage({ slug, Link, onNavigate }: { slug: string; Link: LinkComp; onNavigate: (href: string) => void }) {
  const listing = useListing(slug);
  const hires = useHires();
  const [preview, setPreview] = useState(false);
  const [project, setProject] = useState("");
  const add = useAgentsMutation((v: { hireId: string; projectId: string }) => agentsApi.addToProject(v.hireId, v.projectId));
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  if (listing.isLoading) return <LoadingState label="Carregando agente…" />;
  if (listing.isError) return <ErrorState title="Agente não encontrado" description={errorMessage(listing.error)} onRetry={() => onNavigate("/agentes/marketplace")} retryLabel="Voltar ao Marketplace" />;
  const a = listing.data!;
  const hire = hires.data?.find((h) => h.hireId === a.hire?.id);
  const projectsQuery = hire ? hire.projects : [];

  const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section className="border-t border-line py-6">
      <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">{title}</h2>
      {children}
    </section>
  );

  return (
    <Page>
      <AgentsNav current="marketplace" Link={Link} />
      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_320px]">
        <div>
          <div className="flex items-start gap-4">
            <AgentIcon name={a.icon} size={64} />
            <div>
              <div className="text-xs text-fg-subtle">{a.category} · {a.publisher} · v{a.version}</div>
              <h1 className="mt-1 text-3xl font-semibold tracking-tight">{a.name}</h1>
              <p className="mt-1 text-fg-muted">{a.specialty}</p>
            </div>
          </div>
          <p className="mt-6 text-base leading-7 text-fg-muted">{a.description}</p>

          <Section title="Principais capacidades">
            <ul className="grid gap-2 sm:grid-cols-2">{a.capabilities.map((c) => <li key={c} className="flex items-center gap-2 text-sm"><Check size={14} className="text-success" />{c}</li>)}</ul>
          </Section>
          <Section title="Ferramentas">
            <ul className="flex flex-col gap-2">
              {a.tools.map((t) => (
                <li key={t.name} className="flex items-start gap-3 text-sm">
                  <Badge tone={t.status === "available" ? "success" : "outline"}>{t.status === "available" ? "Disponível" : "Em breve"}</Badge>
                  <span><span className="text-fg">{t.name}</span> <span className="text-fg-subtle">— {t.description}</span></span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Modelos de IA utilizados">
            <ul className="flex flex-col gap-1 text-sm">{a.models.map((m) => <li key={m.model}><span className="text-fg">{m.model}</span> <span className="text-fg-subtle">— {m.usage}</span></li>)}</ul>
          </Section>
          <Section title="Exemplos de tarefas">
            <ul className="flex flex-col gap-1.5 text-sm text-fg-muted">{a.exampleTasks.map((t) => <li key={t}>“{t}”</li>)}</ul>
          </Section>
          <Section title="Limitações">
            <ul className="list-disc pl-5 text-sm text-fg-muted">{a.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          </Section>
          <Section title="Integrações compatíveis">
            <div className="flex flex-wrap gap-1.5">{a.integrations.map((i) => <Badge key={i} tone="outline">{i}</Badge>)}</div>
          </Section>
          <Section title="Condições de utilização">
            <ul className="list-disc pl-5 text-sm text-fg-muted">{a.terms.map((t) => <li key={t}>{t}</li>)}</ul>
          </Section>
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-6 lg:self-start">
          <Card variant="highlight" padding="md" className="flex flex-col gap-4">
            <PricingNote range={a.creditsPerTask} />
            <HireButton agent={a} size="md" />
            <Button variant="secondary" leftIcon={<Eye size={16} />} onClick={() => setPreview(true)}>Visualizar como o agente trabalha</Button>
            {a.hire?.status === "active" && hire && (
              <>
                <div className="border-t border-line pt-4 text-sm text-fg-subtle">Usado em: {projectsQuery.length ? projectsQuery.map((p) => p.name).join(", ") : "nenhum projeto ainda"}</div>
                <Button variant="ghost" rightIcon={<ArrowRight size={14} />} onClick={() => onNavigate(`/agentes/meus/${hire.hireId}`)}>Abrir em Meus Agentes</Button>
              </>
            )}
          </Card>
          {a.hire?.status === "active" && hire && (
            <AddToProject
              hireId={hire.hireId}
              value={project}
              onChange={setProject}
              busy={add.isPending}
              onAdd={() => add.mutate({ hireId: hire.hireId, projectId: project }, { onSuccess: () => setMsg({ tone: "success", text: "Agente autorizado no projeto." }), onError: (e) => setMsg({ tone: "danger", text: errorMessage(e) }) })}
            />
          )}
          {msg && <InlineAlert tone={msg.tone}>{msg.text}</InlineAlert>}
        </aside>
      </div>

      <Dialog
        open={preview}
        onClose={() => setPreview(false)}
        title={`Como o ${a.name} trabalha`}
        description="Transparência antes de contratar: estas são as instruções reais do agente, o que ele pode acessar e o formato da entrega."
        className="w-[min(44rem,calc(100vw-2rem))]"
        footer={<Button variant="primary" onClick={() => setPreview(false)}>Fechar</Button>}
      >
        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto pr-1">
          <div>
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">Acesso a dados (somente em projetos autorizados)</div>
            <ul className="list-disc pl-5 text-sm text-fg-muted">{a.preview.contextAccess.map((c) => <li key={c}>{c}</li>)}{a.preview.webResearch && <li>Busca e leitura de páginas públicas na web</li>}</ul>
          </div>
          <div>
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">Formato da entrega</div>
            <p className="text-sm text-fg-muted">{a.preview.outputFormat.join(" · ")}</p>
          </div>
          <div>
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">Instruções do agente</div>
            <div className="rounded-md border border-line bg-ink-900 p-3"><Markdown>{a.preview.instructions}</Markdown></div>
          </div>
        </div>
      </Dialog>
    </Page>
  );
}

/** Seleção de projeto para autorizar o agente (projetos vêm do Sigma). */
function AddToProject({ hireId, value, onChange, onAdd, busy }: { hireId: string; value: string; onChange: (v: string) => void; onAdd: () => void; busy: boolean }) {
  const detail = useHireDetail(hireId);
  const projects = detail.isLoading ? null : (detail.data?.availableProjects ?? []);
  const options = (projects ?? []).filter((p) => !p.authorized);
  return (
    <Card padding="md" className="flex flex-col gap-3">
      <div className="text-sm font-medium">Adicionar a um projeto</div>
      {options.length === 0 ? (
        <p className="text-xs text-fg-subtle">{projects === null ? "Carregando projetos…" : "Nenhum projeto disponível. Crie um projeto no Sigma Agent."}</p>
      ) : (
        <>
          <Select label="Projeto" placement="bottom" value={value} onChange={onChange} options={options.map((p) => ({ value: p.id, label: p.name }))} triggerClassName="w-full justify-between border border-line" className="w-full" />
          <Button variant="secondary" size="sm" disabled={!value} loading={busy} onClick={onAdd}>Autorizar no projeto</Button>
        </>
      )}
    </Card>
  );
}

/* =====================================================================
 * AI Agent Studio (próximo bloco)
 * ===================================================================== */

export function StudioPage({ Link }: { Link: LinkComp }) {
  return (
    <Page>
      <AgentsNav current="studio" Link={Link} />
      <EmptyState
        className="py-20"
        icon={<Wand2 size={20} />}
        title="AI Agent Studio"
        description="Aqui você criará agentes próprios — papel, instruções, permissões de contexto e capacidades. Eles aparecerão em Meus Agentes e poderão trabalhar nos seus projetos com o Sigma. A publicação no Marketplace só acontece após revisão e autorização."
        action={<Badge tone="outline">Em construção</Badge>}
      />
    </Page>
  );
}
