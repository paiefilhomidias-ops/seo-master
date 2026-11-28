"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ActionMenu, Avatar, SidebarBody, SidebarFooter, SidebarHeader, SidebarItem, SidebarSection, useSidebar } from "@seo-master/ui";
import type { SessionDTO } from "@seo-master/contracts";
import { Palette } from "@seo-master/ui/icons";
import { chatModule, modules, sections } from "@/lib/modules";

export function PlatformSidebar() {
  const pathname = usePathname();
  const { collapsed, mobileOpen } = useSidebar();
  const compact = collapsed && !mobileOpen;
  const session = useQuery({
    queryKey: ["session"],
    queryFn: async (): Promise<SessionDTO> => {
      const res = await fetch("/api/session");
      if (!res.ok) throw new Error("Sessão indisponível");
      return res.json();
    },
    staleTime: 60_000,
  });
  const user = session.data?.user.name ?? "Conectando…";
  const workspace = session.data?.workspace.name ?? "";
  /** Somente desenvolvimento: alterna entre dois usuários fictícios para testar o isolamento. */
  const switchUser = (key: "demo-a" | "demo-b") => {
    document.cookie = `sm_dev_user=${key}; path=/; SameSite=Lax`;
    window.location.assign("/ideias");
  };
  const isActive = (slug: string) => (slug ? pathname.startsWith(`/${slug}`) : pathname === "/");

  return (
    <>
      <SidebarHeader />
      <SidebarBody>
        <SidebarSection>
          <SidebarItem as={Link} href="/" icon={chatModule.icon} label={chatModule.label} active={isActive("")} />
        </SidebarSection>
        {sections.map((section) => (
          <SidebarSection key={section} title={section}>
            {modules
              .filter((m) => m.section === section)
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
                label="Trocar usuário de demonstração"
                items={[
                  { label: "Entrar como Usuário Demo A", onSelect: () => switchUser("demo-a") },
                  { label: "Entrar como Usuário Demo B", onSelect: () => switchUser("demo-b") },
                ]}
              />
            </>
          )}
        </div>
      </SidebarFooter>
    </>
  );
}
