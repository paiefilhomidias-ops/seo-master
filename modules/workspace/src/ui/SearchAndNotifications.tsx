"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, EmptyState, ErrorState, Field, IconButton, Input, LoadingState, Popover, SegmentedControl, cn, errorMessage } from "@seo-master/ui";
import { Bell, Check, CheckCheck, FileText, FolderKanban, MessageSquare, Search, X } from "@seo-master/ui/icons";
import { FILE_CATEGORIES, NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS, notificationCategory, type NotificationCategory } from "@seo-master/contracts";
import { useAgentOptions, useChannels, useConversations, useUnread, useWsMutation, wsApi } from "./api";
import { NativeSelect, Page, fmtDate, type LinkComp } from "./shared";

type SearchType = "all" | "projects" | "conversations" | "files";

/** Pesquisa global: projetos, conversas e arquivos, com filtros por canal, data, agente e categoria. */
export function SearchPage({ Link, initialQuery = "" }: { Link: LinkComp; initialQuery?: string }) {
  const [q, setQ] = useState(initialQuery);
  const [term, setTerm] = useState(initialQuery.trim());
  const [type, setType] = useState<SearchType>("all");
  const [f, setF] = useState({ channelId: "", agentSlug: "", category: "", from: "", to: "" });
  const channels = useChannels();
  const agents = useAgentOptions(null);
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const res = useQuery({
    queryKey: ["workspace", "search", term, type, f],
    queryFn: () => wsApi.search({ q: term, type, channelId: f.channelId || undefined, agentSlug: f.agentSlug || undefined, category: f.category || undefined, from: f.from || undefined, to: f.to || undefined }),
    enabled: term.length >= 2,
  });
  const d = res.data;
  const total = d ? d.projects.length + d.conversations.length + d.files.length : 0;
  return (
    <Page className="max-w-4xl">
      <h1 className="text-2xl font-semibold tracking-tight">Pesquisar</h1>
      <div className="relative mt-4">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
        <Input aria-label="Pesquisar no workspace" autoFocus placeholder="Projetos, conversas e arquivos…" value={q} onChange={(e) => setQ(e.target.value)} className="h-12 pl-9 text-base" />
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <SegmentedControl label="Tipo" value={type} onChange={setType} options={[{ value: "all", label: "Tudo" }, { value: "projects", label: "Projetos" }, { value: "conversations", label: "Conversas" }, { value: "files", label: "Arquivos" }]} />
        <NativeSelect aria-label="Canal" className="w-auto" value={f.channelId} onChange={(e) => setF({ ...f, channelId: e.target.value })}>
          <option value="">Qualquer canal</option>
          {(channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Agente" className="w-auto" value={f.agentSlug} onChange={(e) => setF({ ...f, agentSlug: e.target.value })}>
          <option value="">Qualquer agente</option>
          {(agents.data ?? []).map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Categoria" className="w-auto" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
          <option value="">Qualquer categoria</option>
          {FILE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </NativeSelect>
        <Field id="s-from" label="De" className="w-36"><Input id="s-from" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field id="s-to" label="Até" className="w-36"><Input id="s-to" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
      </div>
      <div className="mt-6">
        {term.length < 2 ? (
          <p className="text-sm text-fg-subtle">Digite pelo menos 2 caracteres.</p>
        ) : res.isLoading ? (
          <LoadingState label="Pesquisando…" />
        ) : res.isError ? (
          <ErrorState description={errorMessage(res.error)} onRetry={() => void res.refetch()} />
        ) : total === 0 ? (
          <EmptyState icon={<Search size={20} />} title="Nada encontrado" description="Tente outros termos ou remova filtros." />
        ) : (
          <div className="flex flex-col gap-6">
            {d!.projects.length > 0 && (
              <section aria-label="Projetos encontrados">
                <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Projetos</h2>
                <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
                  {d!.projects.map((p) => (
                    <li key={p.id}><Link href={`/projetos/${p.id}`} className="flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-ink-850"><FolderKanban size={15} className="text-fg-subtle" /><span className="min-w-0 flex-1 truncate">{p.name}</span>{p.archived && <Badge tone="warning">Arquivado</Badge>}<span className="text-xs text-fg-subtle">{p.channel?.name}</span></Link></li>
                  ))}
                </ul>
              </section>
            )}
            {d!.conversations.length > 0 && (
              <section aria-label="Conversas encontradas">
                <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Conversas</h2>
                <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
                  {d!.conversations.map((c) => (
                    <li key={c.id}>
                      <Link href={c.project ? `/projetos/${c.project.id}?tab=chats&c=${c.id}` : `/chat/${c.id}`} className="flex gap-3 px-3 py-2.5 text-sm hover:bg-ink-850">
                        <MessageSquare size={15} className="mt-0.5 shrink-0 text-fg-subtle" />
                        <span className="min-w-0 flex-1"><span className="block truncate">{c.title}</span><span className="block truncate text-xs text-fg-subtle">{c.snippet}</span></span>
                        <span className="shrink-0 text-xs text-fg-subtle">{c.project?.name ?? c.agentName} · {fmtDate(c.updatedAt)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {d!.files.length > 0 && (
              <section aria-label="Arquivos encontrados">
                <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Arquivos</h2>
                <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
                  {d!.files.map((x) => (
                    <li key={x.id}>
                      <Link href={`/projetos/${x.project.id}?tab=arquivos`} className="flex gap-3 px-3 py-2.5 text-sm hover:bg-ink-850">
                        <FileText size={15} className="mt-0.5 shrink-0 text-fg-subtle" />
                        <span className="min-w-0 flex-1"><span className="block truncate">{x.name}</span>{x.snippet && <span className="block truncate text-xs text-fg-subtle">{x.snippet}</span>}</span>
                        <span className="shrink-0 text-xs text-fg-subtle">{x.category} · {x.project.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </Page>
  );
}

/** Sino de notificações (sidebar): não lidas, lista e marcar como lidas. */
/**
 * Central de notificações (cabeçalho global): eventos reais do backend, filtro
 * por categoria, marcar como lida (uma ou todas), abrir o recurso relacionado,
 * histórico completo e preferências.
 */
export function NotificationsBell({ Link }: { Link: LinkComp; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [category, setCategory] = useState<NotificationCategory | "">("");
  const count = useUnread();
  const list = useQuery({ queryKey: ["workspace", "notifications", unreadOnly, category], queryFn: () => wsApi.notifications({ unread: unreadOnly ? "1" : undefined, category: category || undefined, limit: 30 }), enabled: open });
  const read = useWsMutation((p: { ids?: string[]; all?: boolean }) => wsApi.markRead(p));
  const n = count.data?.unread ?? 0;
  return (
    <Popover
      label="Notificações"
      open={open}
      onOpenChange={setOpen}
      trigger={(t) => (
        <button
          type="button"
          {...t}
          aria-label={n ? `Notificações: ${n} não lida(s)` : "Notificações"}
          data-testid="notifications-button"
          className="relative grid size-9 place-items-center rounded-md text-fg-muted hover:bg-ink-800 hover:text-fg focus-visible:focus-ring"
        >
          <Bell size={18} />
          {n > 0 && <span aria-hidden className="absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[10px] font-semibold leading-[18px] text-white">{n > 99 ? "99+" : n}</span>}
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
            <h2 className="text-sm font-medium">Notificações</h2>
            <Button variant="ghost" size="sm" leftIcon={<CheckCheck size={14} />} disabled={!n} loading={read.isPending} onClick={() => read.mutate({ all: true })}>Marcar todas como lidas</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
            <SegmentedControl label="Mostrar" value={unreadOnly ? "unread" : "all"} onChange={(v) => setUnreadOnly(v === "unread")} options={[{ value: "all", label: "Todas" }, { value: "unread", label: `Não lidas${n ? ` (${n})` : ""}` }]} />
            <label className="sr-only" htmlFor="nc-cat">Categoria</label>
            <NativeSelect id="nc-cat" value={category} onChange={(e) => setCategory(e.target.value as NotificationCategory | "")} className="h-8 min-w-0 flex-1 text-xs">
              <option value="">Todas as categorias</option>
              {NOTIFICATION_CATEGORIES.map((c) => <option key={c} value={c}>{NOTIFICATION_CATEGORY_LABELS[c].label}</option>)}
            </NativeSelect>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState description={errorMessage(list.error)} onRetry={() => void list.refetch()} /> : !list.data?.length ? (
              <p className="px-3 py-8 text-center text-sm text-fg-subtle">{unreadOnly || category ? "Nada nesta seleção." : "Nenhuma notificação por enquanto."}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line" data-testid="notifications-list">
                {list.data.map((x) => {
                  const cat = NOTIFICATION_CATEGORY_LABELS[notificationCategory(x.kind)].label;
                  const body = (
                    <span className="flex min-w-0 gap-2">
                      <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", x.read ? "bg-transparent" : "bg-brand")} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className={cn("block text-sm", x.read ? "text-fg-muted" : "text-fg")}>{x.title}{!x.read && <span className="sr-only"> (não lida)</span>}</span>
                        {x.body && <span className="block truncate text-xs text-fg-subtle">{x.body}</span>}
                        <span className="block text-xs text-fg-subtle">{cat} · {fmtDate(x.createdAt)}{x.project ? ` · ${x.project.name}` : ""}</span>
                      </span>
                    </span>
                  );
                  return (
                    <li key={x.id} className="group flex items-start gap-1 px-3 py-2.5 hover:bg-ink-850" data-testid="notification-item">
                      {x.href ? (
                        <Link href={x.href} className="min-w-0 flex-1 rounded-sm focus-visible:focus-ring" onClick={() => { if (!x.read) read.mutate({ ids: [x.id] }); close(); }}>{body}</Link>
                      ) : <div className="min-w-0 flex-1">{body}</div>}
                      {!x.read && <IconButton size="icon-sm" label={`Marcar "${x.title}" como lida`} icon={<Check size={14} />} onClick={() => read.mutate({ ids: [x.id] })} />}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="flex items-center justify-between border-t border-line px-3 py-2 text-xs">
            <Link href="/conta?aba=preferencias#notificacoes" className="text-fg-muted hover:text-fg" onClick={close}>Preferências</Link>
            <Link href="/workspace?view=notificacoes" className="text-fg-muted hover:text-fg" onClick={close}>Ver histórico completo</Link>
          </div>
        </>
      )}
    </Popover>
  );
}

/** Acesso rápido aos chats recentes (sidebar). */
export function RecentChats({ Link, activeId }: { Link: LinkComp; activeId?: string }) {
  const list = useConversations({});
  const items = (list.data ?? []).slice(0, 6);
  if (list.isSuccess && !items.length) return <p className="px-2.5 text-xs text-fg-subtle">Nenhum chat ainda.</p>;
  return (
    <ul className="flex flex-col gap-px" aria-label="Chats recentes">
      {items.map((c) => (
        <li key={c.id}>
          <Link href={c.project ? `/projetos/${c.project.id}?tab=chats&c=${c.id}` : `/chat/${c.id}`} aria-current={c.id === activeId ? "page" : undefined} className={cn("flex items-center gap-2 truncate rounded-md px-2.5 py-1.5 text-sm text-fg-muted hover:bg-ink-800 hover:text-fg", c.id === activeId && "bg-ink-800 text-fg")}>
            {c.generating && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-brand" aria-label="respondendo" />}
            <span className="truncate">{c.title}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
