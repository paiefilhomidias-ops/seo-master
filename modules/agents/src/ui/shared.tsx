"use client";
import type { ComponentType, ReactNode } from "react";
import { AgentAvatar, Badge, cn } from "@seo-master/ui";
import { Bot, Clapperboard, Coins, FileText, Palette, Search, TrendingUp } from "@seo-master/ui/icons";
import { useOverview } from "./api";

const ICONS: Record<string, ComponentType<{ size?: number }>> = { FileText, TrendingUp, Palette, Search, Clapperboard, Bot };

export function AgentIcon({ name, size = 40, active = true }: { name: string; size?: number; active?: boolean }) {
  const Icon = ICONS[name] ?? Bot;
  return <AgentAvatar icon={<Icon size={Math.round(size * 0.45)} />} size={size} active={active} />;
}

export type LinkComp = ComponentType<{ href: string; className?: string; children: ReactNode; "aria-current"?: "page" }>;

/** Navegação da área de agentes + saldo de créditos. */
export function AgentsNav({ current, Link }: { current: "marketplace" | "mine" | "studio" | "core"; Link: LinkComp }) {
  const overview = useOverview();
  const items = [
    { id: "marketplace", label: "Marketplace", href: "/agentes/marketplace" },
    { id: "mine", label: "Meus Agentes", href: "/agentes/meus" },
    { id: "studio", label: "AI Agent Studio", href: "/agentes/studio" },
    { id: "core", label: "Agent Core", href: "/agentes/core" },
  ] as const;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line">
      <nav aria-label="Agentes" className="flex gap-1">
        {items.map((i) => (
          <Link
            key={i.id}
            href={i.href}
            aria-current={current === i.id ? "page" : undefined}
            className={cn("relative inline-flex h-11 items-center px-2.5 text-sm transition-colors focus-visible:focus-ring", current === i.id ? "text-fg" : "text-fg-subtle hover:text-fg")}
          >
            {i.label}
            {current === i.id && <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-brand" />}
          </Link>
        ))}
      </nav>
      {overview.data && (
        <span className="inline-flex items-center gap-1.5 pb-2 text-xs text-fg-subtle sm:pb-0" title="Créditos de IA do workspace">
          <Coins size={14} />
          <span className="text-fg">{overview.data.credits.balance.toLocaleString("pt-BR")}</span> créditos · plano {overview.data.credits.plan.name}
        </span>
      )}
    </div>
  );
}

export const PricingNote = ({ range }: { range?: [number, number] }) => (
  <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-fg-subtle">
    <Badge tone="success">Contratação grátis</Badge>
    <span>Uso consome créditos{range ? ` · ≈ ${range[0]}–${range[1]} por tarefa` : ""}</span>
  </span>
);

export const fmtDate = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
