"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Card, EmptyState, ErrorState, LoadingState, Spinner, cn } from "@seo-master/ui";
import { AlertTriangle, Bell, Bot, Clock, FolderKanban, ListChecks, MessageSquare, Users, Wallet, Folder } from "@seo-master/ui/icons";
import { findModule, visibleModules } from "@/lib/modules";
import { navApi, useActivities, usePreferences, useSession } from "@/lib/nav";

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
const fmtWhen = (iso: string) => {
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  if (diff < 60_000) return "agora";
  if (diff < 3_600_000) return `há ${Math.floor(diff / 60_000)} min`;
  if (diff < 86_400_000) return `há ${Math.floor(diff / 3_600_000)} h`;
  return fmtDate(iso);
};

function Tile({ href, icon: Icon, label, value, tone }: { href: string; icon: typeof Bot; label: string; value: number; tone?: "brand" | "warning" }) {
  return (
    <Link href={href} className="group flex items-center gap-3 rounded-lg border border-line bg-ink-900 p-4 hover:border-line-strong hover:bg-ink-800 focus-visible:focus-ring" data-testid="dashboard-tile">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-md border border-line text-fg-muted", tone === "brand" && "border-brand-line text-brand", tone === "warning" && "text-warning")}>
        <Icon size={17} aria-hidden />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-xl font-semibold tabular-nums text-fg">{value.toLocaleString("pt-BR")}</span>
        <span className="truncate text-xs text-fg-subtle">{label}</span>
      </span>
    </Link>
  );
}

function Panel({ title, href, linkLabel, children }: { title: string; href?: string; linkLabel?: string; children: React.ReactNode }) {
  return (
    <Card padding="none" className="flex flex-col">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-sm font-medium text-fg">{title}</h2>
        {href && <Link href={href} className="rounded-sm text-xs text-fg-subtle hover:text-fg focus-visible:focus-ring">{linkLabel ?? "Ver tudo"}</Link>}
      </div>
      <div className="flex flex-col p-2">{children}</div>
    </Card>
  );
}

const Row = ({ href, title, meta, right }: { href: string; title: string; meta?: React.ReactNode; right?: React.ReactNode }) => (
  <Link href={href} className="flex items-center justify-between gap-3 rounded-md px-2.5 py-2 hover:bg-ink-800 focus-visible:focus-ring">
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-sm text-fg">{title}</span>
      {meta && <span className="truncate text-xs text-fg-subtle">{meta}</span>}
    </span>
    {right && <span className="shrink-0 text-xs text-fg-subtle">{right}</span>}
  </Link>
);

/** Dashboard (Bloco 31): visão geral com dados reais do usuário — nada é estimado ou inventado. */
export function HomeDashboard() {
  const session = useSession();
  const dash = useQuery({ queryKey: ["nav", "dashboard"], queryFn: navApi.dashboard, refetchOnWindowFocus: true });
  const act = useActivities();
  const prefs = usePreferences();
  const mods = visibleModules(!!session.data?.platformAdmin, session.data?.platform?.disabledModules ?? []);
  const shortcuts = [...(prefs.data?.favorites ?? []), ...(prefs.data?.recentModules ?? [])]
    .filter((s, i, a) => a.indexOf(s) === i && s !== "painel")
    .map(findModule)
    .filter((m): m is NonNullable<typeof m> => Boolean(m && mods.includes(m)))
    .slice(0, 6);

  if (dash.isPending) return <LoadingState label="Carregando o painel…" />;
  if (dash.isError) return <ErrorState description="Não foi possível carregar o painel agora." onRetry={() => dash.refetch()} />;
  const d = dash.data;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 lg:py-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">{d.greeting}</h1>
          <p className="mt-1 font-display text-lg italic text-fg-muted">Cresça o seu Império.</p>
        </div>
        {d.credits && (
          <Link href="/planos" className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm text-fg-muted hover:bg-ink-800 hover:text-fg focus-visible:focus-ring">
            <Wallet size={15} aria-hidden /> {d.credits.unlimited ? "Acesso ilimitado" : `${d.credits.balance.toLocaleString("pt-BR")} créditos`}
          </Link>
        )}
      </header>

      <section aria-label="Resumo" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile href="/projetos" icon={FolderKanban} label="Projetos" value={d.counts.projects} />
        <Tile href="/workspace?view=tarefas" icon={ListChecks} label="Tarefas abertas" value={d.counts.openTasks} />
        <Tile href="/workspace?view=tarefas" icon={AlertTriangle} label="Tarefas atrasadas" value={d.counts.overdueTasks} tone={d.counts.overdueTasks ? "warning" : undefined} />
        <Tile href="/agentes" icon={Bot} label="Agentes" value={d.counts.agents} />
        <Tile href="/equipes" icon={Users} label="Equipes" value={d.counts.teams} />
        <Tile href="/arquivos" icon={Folder} label="Arquivos" value={d.counts.files} />
      </section>

      {(act.data?.items.length ?? 0) > 0 && (
        <Panel title={`Em andamento (${act.data!.total})`}>
          {act.data!.items.slice(0, 6).map((a) => (
            <Row key={`${a.kind}-${a.id}`} href={a.href} title={a.title} meta={a.detail} right={a.status === "awaiting_approval" ? <span className="text-warning">Aguardando aprovação</span> : <span className="inline-flex items-center gap-1.5"><Spinner size={12} /> {a.status === "queued" ? "Na fila" : "Em execução"}</span>} />
          ))}
        </Panel>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Projetos recentes" href="/projetos">
          {d.recentProjects.length ? (
            d.recentProjects.map((p) => <Row key={p.id} href={`/projetos/${p.id}`} title={p.name} meta={`${p.openTasks} tarefa(s) aberta(s)`} right={fmtWhen(p.updatedAt)} />)
          ) : (
            <EmptyState icon={<FolderKanban size={18} />} title="Nenhum projeto" description="Crie um projeto para reunir conversas, agentes, arquivos e tarefas." action={<Link className="text-sm text-brand hover:underline" href="/projetos">Criar projeto</Link>} className="py-8" />
          )}
        </Panel>
        <Panel title="Conversas recentes" href="/projetos">
          {d.recentConversations.length ? (
            d.recentConversations.map((c) => (
              <Row key={c.id} href={c.project ? `/projetos/${c.project.id}?tab=chats&c=${c.id}` : `/chat/${c.id}`} title={c.title} meta={[c.agentName, c.project?.name].filter(Boolean).join(" · ")} right={fmtWhen(c.updatedAt)} />
            ))
          ) : (
            <EmptyState icon={<MessageSquare size={18} />} title="Nenhuma conversa" description="Comece um chat com o Sigma ou com um agente." action={<Link className="text-sm text-brand hover:underline" href="/">Novo chat</Link>} className="py-8" />
          )}
        </Panel>
        <Panel title="Prazos próximos" href="/workspace?view=agenda" linkLabel="Agenda">
          {d.dueSoon.length ? (
            d.dueSoon.map((t) => (
              <Row key={t.id} href={`/workspace?view=tarefas&tarefa=${t.id}`} title={t.title} meta={t.project?.name ?? "Sem projeto"} right={<span className={cn(t.overdue && "text-brand")}>{t.overdue ? "Atrasada · " : ""}{fmtDate(t.dueDate)}</span>} />
            ))
          ) : (
            <EmptyState icon={<Clock size={18} />} title="Sem prazos próximos" description="Tarefas com prazo nos próximos 7 dias aparecem aqui." className="py-8" />
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Panel title="Atalhos">
            {shortcuts.length ? (
              <div className="grid gap-2 p-1 sm:grid-cols-2">
                {shortcuts.map((m) => (
                  <Link key={m.slug} href={m.href} className="flex items-center gap-3 rounded-md border border-line px-3 py-2.5 hover:bg-ink-800 focus-visible:focus-ring">
                    <span aria-hidden className="shrink-0 text-fg-muted"><m.icon size={16} /></span>
                    <span className="min-w-0"><span className="block truncate text-sm text-fg">{m.label}</span><span className="block truncate text-xs text-fg-subtle">{m.description}</span></span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="px-2.5 py-3 text-sm text-fg-subtle">Seus módulos favoritos e mais usados aparecem aqui. Marque um favorito com a estrela no cabeçalho de qualquer módulo.</p>
            )}
          </Panel>
        </div>
        <Panel title="Notificações" href="/workspace?view=notificacoes">
          <Row href="/workspace?view=notificacoes" title={d.counts.unreadNotifications ? `${d.counts.unreadNotifications} não lida(s)` : "Tudo em dia"} meta="Tarefas, aprovações, arquivos, integrações e relatórios" right={<Bell size={15} aria-hidden />} />
        </Panel>
      </div>
    </div>
  );
}
