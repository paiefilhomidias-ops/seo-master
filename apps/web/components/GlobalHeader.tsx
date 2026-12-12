"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { RunningActivityDTO, UserPreferencesDTO } from "@seo-master/contracts";
import { Avatar, Breadcrumbs, Kbd, Popover, Spinner, cn, useCurrentPageMeta } from "@seo-master/ui";
import { Activity, LogOut, Search, Settings, ShieldQuestion, Star, User, Wallet } from "@seo-master/ui/icons";
import { NotificationsBell, type LinkComp } from "@seo-master/module-workspace/ui";
import { CommandPalette } from "./CommandPalette";
import { PREFS_KEY, navApi, useActivities, usePreferences, useSavePreferences, useSession } from "@/lib/nav";
import { chatModule, moduleForPath } from "@/lib/modules";

const KIND_LABEL: Record<RunningActivityDTO["kind"], string> = {
  agent: "Agente", file: "Arquivo", knowledge: "Conhecimento", visual: "Visual", voice: "Narração", shorts: "Shorts", spyseo: "SpySEO", analytics: "Analytics", automation: "Automação",
};
const STATUS_LABEL: Record<RunningActivityDTO["status"], string> = { queued: "Na fila", running: "Em execução", awaiting_approval: "Aguardando aprovação" };

/**
 * Cabeçalho global (Bloco 31): página atual (título ou trilha), pesquisa global
 * (Ctrl+K), atividades em andamento, notificações, favorito da página, perfil e
 * configurações. Discreto: uma linha, sem cores além do destaque necessário.
 */
export function GlobalHeader() {
  const pathname = usePathname();
  const meta = useCurrentPageMeta();
  const mod = moduleForPath(pathname);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const title = meta?.title ?? (pathname === "/" ? chatModule.label : mod?.label ?? "SEO Master");
  const prefs = usePreferences();
  const save = useSavePreferences();
  const qc = useQueryClient();

  // Ctrl+K / ⌘K abre a pesquisa em qualquer tela.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Título da aba do navegador acompanha a página.
  useEffect(() => {
    document.title = title === "SEO Master" ? "SEO Master" : `${title} — SEO Master`;
  }, [title]);

  // Módulos recentes (salvos por usuário no servidor).
  const lastVisit = useRef<string | null>(null);
  useEffect(() => {
    if (!mod || lastVisit.current === mod.slug) return;
    lastVisit.current = mod.slug;
    if (prefs.data?.recentModules[0] === mod.slug) return;
    navApi.visit(mod.slug).then((p) => qc.setQueryData<UserPreferencesDTO>(PREFS_KEY, p)).catch(() => undefined);
  }, [mod, prefs.data, qc]);

  const fav = mod ? prefs.data?.favorites.includes(mod.slug) : false;
  const toggleFav = () => {
    if (!mod || !prefs.data) return;
    const list = prefs.data.favorites;
    save.mutate({ favorites: fav ? list.filter((s) => s !== mod.slug) : [...list, mod.slug].slice(0, 20) });
  };

  return (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {meta?.breadcrumbs?.length ? (
          <Breadcrumbs items={meta.breadcrumbs} as={Link} />
        ) : (
          <span className="truncate text-sm font-medium text-fg" data-testid="page-title">{title}</span>
        )}
        {mod && prefs.data && (
          <button
            type="button"
            onClick={toggleFav}
            aria-pressed={Boolean(fav)}
            aria-label={fav ? `Remover ${mod.label} dos favoritos` : `Adicionar ${mod.label} aos favoritos`}
            title={fav ? "Remover dos favoritos" : "Adicionar aos favoritos"}
            className="hidden size-7 shrink-0 place-items-center rounded-md text-fg-subtle hover:bg-ink-800 hover:text-fg focus-visible:focus-ring sm:grid"
            data-testid="favorite-toggle"
          >
            <Star size={15} className={cn(fav && "fill-current text-fg")} />
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        aria-label="Pesquisar (Ctrl+K)"
        aria-keyshortcuts="Control+K Meta+K"
        data-testid="global-search"
        className="flex h-9 shrink-0 items-center gap-2 rounded-md border border-line bg-ink-900 px-2.5 text-sm text-fg-subtle transition-colors hover:border-line-strong hover:text-fg focus-visible:focus-ring max-sm:w-9 max-sm:justify-center max-sm:px-0 sm:w-56 lg:w-72"
      >
        <Search size={16} />
        <span className="hidden flex-1 text-left sm:inline">Pesquisar…</span>
        <span className="hidden items-center gap-0.5 lg:inline-flex"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
      </button>
      <ActivityIndicator />
      <NotificationsBell Link={Link as unknown as LinkComp} />
      <Link href="/conta?aba=preferencias" aria-label="Configurações" title="Configurações" className="hidden size-9 shrink-0 place-items-center rounded-md text-fg-muted hover:bg-ink-800 hover:text-fg focus-visible:focus-ring md:grid">
        <Settings size={18} />
      </Link>
      <ProfileMenu />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </>
  );
}

/** Tarefas em andamento do usuário (agentes, arquivos, renderizações, sincronizações), com links diretos. */
function ActivityIndicator() {
  const q = useActivities();
  const total = q.data?.total ?? 0;
  const waiting = q.data?.awaitingApproval ?? 0;
  return (
    <Popover
      label="Atividades em andamento"
      trigger={(t) => (
        <button
          type="button"
          {...t}
          aria-label={total ? `Atividades em andamento: ${total}${waiting ? `, ${waiting} aguardando aprovação` : ""}` : "Atividades em andamento: nenhuma"}
          data-testid="activity-button"
          className="relative grid size-9 shrink-0 place-items-center rounded-md text-fg-muted hover:bg-ink-800 hover:text-fg focus-visible:focus-ring"
        >
          {total ? <Spinner size={16} /> : <Activity size={18} />}
          {total > 0 && <span aria-hidden className={cn("absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-semibold leading-[18px]", waiting ? "bg-warning text-black" : "bg-ink-600 text-fg")}>{total}</span>}
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="border-b border-line px-3 py-2">
            <h2 className="text-sm font-medium">Em andamento</h2>
            <p className="text-xs text-fg-subtle">Execuções iniciadas por você. Atualiza sozinho.</p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {q.isLoading ? (
              <div className="flex justify-center py-6"><Spinner size={16} label="Carregando" /></div>
            ) : q.isError ? (
              <p className="px-3 py-6 text-center text-sm text-fg-subtle">Não foi possível carregar as atividades agora.</p>
            ) : !total ? (
              <p className="px-3 py-8 text-center text-sm text-fg-subtle">Nada em execução no momento.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line" data-testid="activity-list">
                {q.data!.items.map((a) => (
                  <li key={`${a.kind}:${a.id}`}>
                    <Link href={a.href} onClick={close} className="flex items-start gap-2.5 px-3 py-2.5 hover:bg-ink-850 focus-visible:focus-ring">
                      <span className="mt-0.5 shrink-0">{a.status === "awaiting_approval" ? <ShieldQuestion size={15} className="text-warning" /> : a.status === "running" ? <Spinner size={14} /> : <span className="mt-1 block size-2 rounded-full border border-fg-subtle" aria-hidden />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-fg">{a.title}</span>
                        <span className="block truncate text-xs text-fg-subtle">{KIND_LABEL[a.kind]} · {a.detail}</span>
                      </span>
                      <span className={cn("shrink-0 text-[11px]", a.status === "awaiting_approval" ? "text-warning" : "text-fg-subtle")}>{STATUS_LABEL[a.status]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="border-t border-line px-3 py-2 text-right text-xs"><Link href="/agentes/core?tab=tasks" onClick={close} className="text-fg-muted hover:text-fg">Monitor de execuções</Link></div>
        </>
      )}
    </Popover>
  );
}

function ProfileMenu() {
  const session = useSession();
  const s = session.data;
  const name = s?.user.name ?? "Conectando…";
  const devMode = s?.account?.mode === "dev";
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => undefined);
    window.location.assign("/entrar");
  };
  /** Somente desenvolvimento: alterna entre dois usuários fictícios para testar o isolamento. */
  const switchUser = (key: "demo-a" | "demo-b") => {
    document.cookie = `sm_dev_user=${key}; path=/; SameSite=Lax`;
    window.location.assign("/");
  };
  const item = "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm text-fg-muted hover:bg-ink-800 hover:text-fg focus-visible:focus-ring";
  return (
    <Popover
      label="Perfil"
      className="w-64"
      trigger={(t) => (
        <button type="button" {...t} aria-label={`Perfil de ${name}`} data-testid="profile-button" className="grid size-9 shrink-0 place-items-center rounded-full focus-visible:focus-ring">
          <Avatar name={name} size={28} />
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col p-1.5">
          <div className="px-2.5 py-2">
            <div className="truncate text-sm font-medium text-fg">{name}</div>
            <div className="truncate text-xs text-fg-subtle">{s?.workspace.name}</div>
            {s && (
              <div className="mt-1 text-xs text-fg-subtle">
                {s.account?.owner ? "Proprietário · acesso ilimitado" : `${s.credits.balance.toLocaleString("pt-BR")} créditos · ${s.credits.plan}`}
              </div>
            )}
          </div>
          <div className="my-1 h-px bg-line" />
          <Link href="/conta" onClick={close} className={item}><User size={15} /> Minha conta</Link>
          <Link href="/conta?aba=preferencias" onClick={close} className={item}><Settings size={15} /> Preferências</Link>
          <Link href="/planos" onClick={close} className={item}><Wallet size={15} /> Planos e créditos</Link>
          <div className="my-1 h-px bg-line" />
          {devMode ? (
            <>
              <button type="button" className={item} onClick={() => switchUser("demo-a")}>Entrar como Usuário Demo A</button>
              <button type="button" className={item} onClick={() => switchUser("demo-b")}>Entrar como Usuário Demo B</button>
            </>
          ) : (
            <button type="button" className={item} onClick={() => void logout()}><LogOut size={15} /> Sair</button>
          )}
        </div>
      )}
    </Popover>
  );
}
