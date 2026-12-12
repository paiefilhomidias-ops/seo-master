"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo, LogoMark, SidebarBody, SidebarFooter, SidebarHeader, SidebarItem, SidebarSection, cn, useSidebar } from "@seo-master/ui";
import { ChevronDown, FolderKanban, Palette, Plus, Star } from "@seo-master/ui/icons";
import { RecentChats, useProjects, useUnread, type LinkComp } from "@seo-master/module-workspace/ui";
import { chatModule, findModule, moduleForPath, navGroups, visibleModules, type PlatformModule } from "@/lib/modules";
import { useActivities, usePreferences, useSavePreferences, useSession } from "@/lib/nav";

const Count = ({ n, tone = "neutral", label }: { n: number; tone?: "brand" | "neutral" | "warning"; label: string }) =>
  n > 0 ? (
    <span aria-label={label} className={cn("grid min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-semibold leading-5", tone === "brand" ? "bg-brand text-white" : tone === "warning" ? "bg-warning text-black" : "bg-ink-700 text-fg-muted")}>
      {n > 99 ? "99+" : n}
    </span>
  ) : null;

/**
 * Barra lateral (Bloco 31): novo chat, favoritos, projetos e chats recentes e os
 * módulos por categoria (recolhíveis, salvos por usuário). Módulos de
 * administração só aparecem para administradores — e o backend também bloqueia.
 */
export function PlatformSidebar() {
  const pathname = usePathname();
  const { collapsed, mobileOpen } = useSidebar();
  const compact = collapsed && !mobileOpen;
  const session = useSession();
  const prefs = usePreferences();
  const save = useSavePreferences();
  const unread = useUnread();
  const act = useActivities();
  const projects = useProjects({ sort: "recent" });
  const isAdmin = !!session.data?.platformAdmin;
  const mods = visibleModules(isAdmin, session.data?.platform?.disabledModules ?? []);
  const current = moduleForPath(pathname);
  const favorites = (prefs.data?.favorites ?? []).map(findModule).filter((m): m is PlatformModule => Boolean(m && mods.includes(m)));
  const collapsedGroups = new Set(prefs.data?.sidebar.collapsedGroups ?? []);
  const toggleGroup = (id: string) => {
    const next = collapsedGroups.has(id) ? [...collapsedGroups].filter((g) => g !== id) : [...collapsedGroups, id];
    save.mutate({ sidebar: { collapsedGroups: next } });
  };
  const byKind = (k: string) => act.data?.items.filter((a) => a.kind === k).length ?? 0;
  /** Avisos relevantes por módulo (dados reais: notificações não lidas e execuções em andamento). */
  const badge = (m: PlatformModule) => {
    if (m.slug === "workspace") return <Count n={unread.data?.unread ?? 0} tone="brand" label={`${unread.data?.unread} notificação(ões) não lida(s)`} />;
    if (m.slug === "automacao") return <Count n={act.data?.items.filter((a) => a.kind === "automation" && a.status === "awaiting_approval").length ?? 0} tone="warning" label="aguardando aprovação" />;
    if (m.slug === "agentes") return <Count n={byKind("agent")} label="execuções em andamento" />;
    if (m.slug === "arquivos") return <Count n={byKind("file")} label="arquivos em processamento" />;
    if (m.slug === "conhecimento") return <Count n={byKind("knowledge")} label="fontes em indexação" />;
    return null;
  };
  const item = (m: PlatformModule, key = m.slug) => <SidebarItem key={key} as={Link} href={m.href} icon={m.icon} label={m.label} active={current?.slug === m.slug} badge={badge(m)} />;
  const recentProjects = (projects.data ?? []).slice(0, 4);
  const activeProject = pathname.startsWith("/projetos/") ? pathname.split("/")[2] : undefined;

  return (
    <>
      <SidebarHeader>
        {/* Nome definido nas Configurações do Admin Panel; padrão "SEO Master". */}
        {session.data?.platform && session.data.platform.name !== "SEO Master" ? (
          <Link href="/painel" className="inline-flex min-w-0 items-center gap-2.5 rounded-md focus-visible:focus-ring" title={session.data.platform.tagline || undefined}>
            <LogoMark size={26} decorative />
            <span className="truncate text-base font-semibold tracking-tight text-fg">{session.data.platform.name}</span>
          </Link>
        ) : (
          <Link href="/painel" aria-label="SEO Master — Dashboard" className="rounded-md focus-visible:focus-ring"><Logo size="md" /></Link>
        )}
      </SidebarHeader>
      <SidebarBody>
        <SidebarSection>
          <SidebarItem as={Link} href="/" icon={Plus} label={chatModule.label} active={pathname === "/"} />
        </SidebarSection>
        {favorites.length > 0 && (
          <SidebarSection title="Favoritos">
            {favorites.map((m) => item(m, `fav-${m.slug}`))}
          </SidebarSection>
        )}
        {!compact && recentProjects.length > 0 && (
          <SidebarSection title="Projetos recentes">
            {recentProjects.map((p) => (
              <SidebarItem key={p.id} as={Link} href={`/projetos/${p.id}`} icon={FolderKanban} label={p.name} active={activeProject === p.id} badge={p.counts.openTasks ? <Count n={p.counts.openTasks} label={`${p.counts.openTasks} tarefa(s) aberta(s)`} /> : null} />
            ))}
          </SidebarSection>
        )}
        {!compact && (
          <SidebarSection title="Chats recentes">
            <RecentChats Link={Link as unknown as LinkComp} activeId={pathname.startsWith("/chat/") ? pathname.split("/")[2] : undefined} />
          </SidebarSection>
        )}
        {navGroups.map((g) => {
          const list = mods.filter((m) => m.group === g.id);
          if (!list.length) return null;
          const closed = collapsedGroups.has(g.id) && !compact && !list.some((m) => m.slug === current?.slug);
          return (
            <div key={g.id} className="flex flex-col gap-0.5" data-testid={`nav-group-${g.id}`}>
              {compact ? (
                <div className="mx-auto my-1 h-px w-6 bg-line" aria-hidden />
              ) : (
                <button
                  type="button"
                  onClick={() => toggleGroup(g.id)}
                  aria-expanded={!closed}
                  className="flex items-center justify-between rounded-sm px-2.5 pb-1 text-left text-xs font-medium uppercase tracking-wide text-fg-subtle hover:text-fg-muted focus-visible:focus-ring"
                >
                  {g.label}
                  <ChevronDown size={13} aria-hidden className={cn("transition-transform motion-reduce:transition-none", closed && "-rotate-90")} />
                </button>
              )}
              {!closed && <ul className="flex flex-col gap-0.5">{list.map((m) => item(m))}</ul>}
            </div>
          );
        })}
        {isAdmin && (
          <SidebarSection title="Sistema">
            <SidebarItem as={Link} href="/design-system" icon={Palette} label="Design System" active={pathname.startsWith("/design-system")} />
          </SidebarSection>
        )}
      </SidebarBody>
      <SidebarFooter>
        {compact ? (
          <Link href="/conta?aba=preferencias#favoritos" aria-label="Gerenciar favoritos" title="Gerenciar favoritos" className="mx-auto grid size-9 place-items-center rounded-md text-fg-subtle hover:bg-ink-800 hover:text-fg focus-visible:focus-ring">
            <Star size={16} />
          </Link>
        ) : (
          <Link href="/planos" className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-fg-subtle hover:bg-ink-800 hover:text-fg focus-visible:focus-ring">
            <span className="truncate">{session.data?.workspace.name ?? "Conectando…"}</span>
            {session.data && <span className="shrink-0">{session.data.account?.owner ? "Ilimitado" : `${session.data.credits.balance.toLocaleString("pt-BR")} créditos`}</span>}
          </Link>
        )}
      </SidebarFooter>
    </>
  );
}
