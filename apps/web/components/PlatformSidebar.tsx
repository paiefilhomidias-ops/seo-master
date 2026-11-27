"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Avatar, SidebarBody, SidebarFooter, SidebarHeader, SidebarItem, SidebarSection, useSidebar } from "@seo-master/ui";
import { Palette } from "@seo-master/ui/icons";
import { chatModule, modules, sections } from "@/lib/modules";

export function PlatformSidebar() {
  const pathname = usePathname();
  const { collapsed, mobileOpen } = useSidebar();
  const compact = collapsed && !mobileOpen;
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
          <Avatar name="Meu Império" size={30} />
          {!compact && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm text-fg">Meu Império</div>
              <div className="truncate text-xs text-fg-subtle">Workspace · demonstração</div>
            </div>
          )}
        </div>
      </SidebarFooter>
    </>
  );
}
