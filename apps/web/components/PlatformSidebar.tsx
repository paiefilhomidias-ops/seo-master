"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ActionMenu, Avatar, Logo, LogoMark, SidebarBody, SidebarFooter, SidebarHeader, SidebarItem, SidebarSection, useSidebar } from "@seo-master/ui";
import type { SessionDTO } from "@seo-master/contracts";
import { Palette, Plus, Search } from "@seo-master/ui/icons";
import { NotificationsBell, RecentChats, type LinkComp } from "@seo-master/module-workspace/ui";
import { chatModule, modules, sections } from "@/lib/modules";

export function PlatformSidebar() {
  const pathname = usePathname();
  const { collapsed, mobileOpen } = useSidebar();
  const compact = collapsed && !mobileOpen;
  const session = useQuery({
    queryKey: ["session"],
    queryFn: async (): Promise<SessionDTO> => {
      const res = await fetch("/api/session");
      // Sem sessão (login por senha): vai para o login e volta para cá depois.
      if (res.status === 401) {
        window.location.assign(`/entrar?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        throw new Error("Faça login.");
      }
      if (!res.ok) throw new Error("Sessão indisponível");
      return res.json();
    },
    staleTime: 60_000,
  });
  const user = session.data?.user.name ?? "Conectando…";
  const workspace = session.data?.workspace.name ?? "";
  const devMode = session.data?.account?.mode === "dev";
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => undefined);
    window.location.assign("/entrar");
  };
  /** Somente desenvolvimento: alterna entre dois usuários fictícios para testar o isolamento. */
  const switchUser = (key: "demo-a" | "demo-b") => {
    document.cookie = `sm_dev_user=${key}; path=/; SameSite=Lax`;
    window.location.assign("/");
  };
  const isAdmin = !!session.data?.platformAdmin;
  /** Módulos desativados no Admin Panel somem para usuários comuns (o servidor também bloqueia). */
  const disabled = new Set(isAdmin ? [] : (session.data?.platform?.disabledModules ?? []));
  const isActive = (slug: string) => (slug ? pathname.startsWith(`/${slug}`) : pathname === "/");

  return (
    <>
      <SidebarHeader>
        {/* Nome definido nas Configurações do Admin Panel; padrão "SEO Master". */}
        {session.data?.platform && session.data.platform.name !== "SEO Master" ? (
          <span className="inline-flex min-w-0 items-center gap-2.5" title={session.data.platform.tagline || undefined}>
            <LogoMark size={26} decorative />
            <span className="truncate text-base font-semibold tracking-tight text-fg">{session.data.platform.name}</span>
          </span>
        ) : (
          <Logo size="md" />
        )}
      </SidebarHeader>
      <SidebarBody>
        <SidebarSection>
          <SidebarItem as={Link} href="/" icon={Plus} label={chatModule.label} active={isActive("")} />
          <SidebarItem as={Link} href="/busca" icon={Search} label="Pesquisar" active={isActive("busca")} />
          <NotificationsBell Link={Link as unknown as LinkComp} compact={compact} />
        </SidebarSection>
        {!compact && (
          <SidebarSection title="Chats recentes">
            <RecentChats Link={Link as unknown as LinkComp} activeId={pathname.startsWith("/chat/") ? pathname.split("/")[2] : undefined} />
          </SidebarSection>
        )}
        {sections.map((section) => (
          <SidebarSection key={section} title={section}>
            {modules
              .filter((m) => m.section === section && (!m.adminOnly || isAdmin) && !disabled.has(m.slug))
              .map((m) => (
                <SidebarItem
                  key={m.slug}
                  as={Link}
                  href={`/${m.slug}`}
                  icon={m.icon}
                  label={m.label}
                  active={isActive(m.slug)}
                />
              ))}
          </SidebarSection>
        ))}
        <SidebarSection title="Sistema">
          <SidebarItem as={Link} href="/design-system" icon={Palette} label="Design System" active={isActive("design-system")} />
        </SidebarSection>
      </SidebarBody>
      <SidebarFooter>
        <div className={compact ? "flex justify-center py-1" : "flex items-center gap-3 rounded-md px-2 py-1.5"}>
          <Avatar name={user} size={30} />
          {!compact && (
            <>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-fg">{user}</div>
                <div className="truncate text-xs text-fg-subtle">
                  {workspace}
                  {session.data && ` · ${session.data.credits.balance.toLocaleString("pt-BR")} créditos`}
                </div>
              </div>
              <ActionMenu
                label="Conta"
                items={[
                  { label: "Minha conta", onSelect: () => window.location.assign("/conta") },
                  ...(devMode
                    ? [
                        { label: "Entrar como Usuário Demo A", onSelect: () => switchUser("demo-a") },
                        { label: "Entrar como Usuário Demo B", onSelect: () => switchUser("demo-b") },
                      ]
                    : [{ label: "Sair", onSelect: () => void logout() }]),
                ]}
              />
            </>
          )}
        </div>
      </SidebarFooter>
    </>
  );
}
