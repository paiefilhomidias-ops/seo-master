"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type AnchorHTMLAttributes,
  type ComponentType,
  type ReactNode,
} from "react";
import { Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "./Button";
import { Logo } from "../brand/Logo";

/* ---------------- Estado da sidebar ---------------- */

type SidebarState = {
  collapsed: boolean;
  toggleCollapsed: () => void;
  mobileOpen: boolean;
  setMobileOpen: (v: boolean) => void;
};

const SidebarContext = createContext<SidebarState | null>(null);

export function useSidebar() {
  const ctx = useContext(SidebarContext);
  if (!ctx) throw new Error("useSidebar deve ser usado dentro de <AppShell>");
  return ctx;
}

const STORAGE_KEY = "sm.sidebar.collapsed";

function readCollapsed() {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/* ---------------- Shell ---------------- */

export type AppShellProps = {
  sidebar: ReactNode;
  children: ReactNode;
  /** Barra superior exibida apenas no mobile (além do botão de menu). */
  mobileTitle?: ReactNode;
  /** Cabeçalho global (todas as larguras). No mobile, o botão de menu fica à esquerda dele. */
  header?: ReactNode;
};

/**
 * Estrutura base de todas as telas autenticadas:
 * sidebar recolhível no desktop, gaveta no mobile, área principal fluida.
 */
export function AppShell({ sidebar, children, mobileTitle, header }: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => setCollapsed(readCollapsed()), []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(STORAGE_KEY, c ? "0" : "1");
      } catch {}
      return !c;
    });
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const value = useMemo(
    () => ({ collapsed, toggleCollapsed, mobileOpen, setMobileOpen }),
    [collapsed, toggleCollapsed, mobileOpen],
  );

  return (
    <SidebarContext.Provider value={value}>
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-md focus:bg-ink-800 focus:px-3 focus:py-2 focus:text-sm focus:text-fg focus:shadow-focus">
        Pular para o conteúdo
      </a>
      <div className="flex h-dvh overflow-hidden bg-ink-950">
        {/* Desktop */}
        <aside
          className={cn(
            "hidden shrink-0 border-r border-line bg-ink-900 transition-[width] duration-300 ease-standard md:flex md:flex-col",
            collapsed ? "w-16" : "w-64",
          )}
        >
          {sidebar}
        </aside>

        {/* Mobile */}
        {mobileOpen && (
          <div className="fixed inset-0 z-40 md:hidden">
            <div className="absolute inset-0 bg-black/70 animate-fade-in" onClick={() => setMobileOpen(false)} aria-hidden />
            <aside
              aria-label="Navegação"
              className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-line bg-ink-900 shadow-lg animate-[sm-rise-in_240ms_var(--ease-standard)_both]"
            >
              {sidebar}
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {header ? (
            <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-ink-950 px-3 md:px-4">
              <span className="md:hidden">
                <IconButton label="Abrir menu" icon={<Menu size={18} />} onClick={() => setMobileOpen(true)} />
              </span>
              <div className="flex min-w-0 flex-1 items-center gap-2">{header}</div>
            </header>
          ) : (
            <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-3 md:hidden">
              <IconButton label="Abrir menu" icon={<Menu size={18} />} onClick={() => setMobileOpen(true)} />
              {mobileTitle ?? <Logo size="sm" />}
            </header>
          )}
          <main id="conteudo" tabIndex={-1} className="relative min-h-0 flex-1 overflow-y-auto focus:outline-none">{children}</main>
        </div>
      </div>
    </SidebarContext.Provider>
  );
}

/* ---------------- Partes da sidebar ---------------- */

/** Cabeçalho com logo e botão de recolher (desktop) / fechar (mobile). */
export function SidebarHeader({ children }: { children?: ReactNode }) {
  const { collapsed, toggleCollapsed, mobileOpen, setMobileOpen } = useSidebar();
  const compact = collapsed && !mobileOpen;
  return (
    <div className={cn("flex h-14 shrink-0 items-center gap-2 px-3", compact ? "justify-center" : "justify-between")}>
      {!compact && (children ?? <Logo size="md" />)}
      {mobileOpen ? (
        <IconButton label="Fechar menu" icon={<X size={18} />} onClick={() => setMobileOpen(false)} />
      ) : (
        <IconButton
          label={collapsed ? "Expandir barra lateral" : "Recolher barra lateral"}
          icon={collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          onClick={toggleCollapsed}
        />
      )}
    </div>
  );
}

export function SidebarBody({ children, className }: { children: ReactNode; className?: string }) {
  return <nav className={cn("flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-2 py-2", className)}>{children}</nav>;
}

export function SidebarFooter({ children }: { children: ReactNode }) {
  return <div className="shrink-0 border-t border-line p-2">{children}</div>;
}

export function SidebarSection({ title, children }: { title?: string; children: ReactNode }) {
  const { collapsed, mobileOpen } = useSidebar();
  const compact = collapsed && !mobileOpen;
  return (
    <div className="flex flex-col gap-0.5">
      {title &&
        (compact ? (
          <div className="mx-auto my-1 h-px w-6 bg-line" aria-hidden />
        ) : (
          <div className="px-2.5 pb-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">{title}</div>
        ))}
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </div>
  );
}

export type SidebarItemProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  icon: ComponentType<{ size?: number }>;
  label: string;
  active?: boolean;
  badge?: ReactNode;
  /** Componente de link do framework (ex.: next/link). Padrão: <a>. */
  as?: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
  href: string;
};

export function SidebarItem({ icon: Icon, label, active, badge, as: LinkComp, className, onClick, ...props }: SidebarItemProps) {
  const { collapsed, mobileOpen, setMobileOpen } = useSidebar();
  const compact = collapsed && !mobileOpen;
  const Comp = (LinkComp ?? "a") as ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
  return (
    <li>
      <Comp
        aria-current={active ? "page" : undefined}
        aria-label={compact ? label : undefined}
        title={compact ? label : undefined}
        onClick={(e) => {
          onClick?.(e);
          setMobileOpen(false);
        }}
        className={cn(
          "group relative flex h-9 items-center gap-3 rounded-md px-2.5 text-sm transition-colors duration-150",
          "text-fg-muted hover:bg-ink-800 hover:text-fg focus-visible:focus-ring",
          active && "bg-ink-800 text-fg",
          compact && "justify-center px-0",
          className,
        )}
        {...props}
      >
        {active && <span aria-hidden className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-brand" />}
        <Icon size={18} />
        {!compact && <span className="flex-1 truncate">{label}</span>}
        {!compact && badge}
      </Comp>
    </li>
  );
}
