"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Badge, EmptyState, LoadingState, Tabs } from "@seo-master/ui";
import { Lock, Megaphone } from "@seo-master/ui/icons";
import { mktApi, useMkt, useSession } from "./api";
import { Analyses } from "./Analyses";
import { Campaigns } from "./Campaigns";
import { MarketingChat } from "./Chat";
import { Competitors } from "./Competitors";
import { Decisions } from "./Decisions";
import { Overview } from "./Overview";
import { Reports } from "./Reports";
import { SettingsTab } from "./Settings";

const TABS = [
  { id: "visao-geral", label: "Visão geral" },
  { id: "chat", label: "Marketing AI Chat" },
  { id: "analises", label: "Análises" },
  { id: "campanhas", label: "Campanhas" },
  { id: "concorrentes", label: "Concorrentes" },
  { id: "relatorios", label: "Relatórios" },
  { id: "recomendacoes", label: "Recomendações" },
  { id: "configuracoes", label: "Configurações" },
] as const;

/** Bloqueio para quem não é administrador. A proteção real está no backend (403 em toda rota). */
export function AdminGate({ children }: { children: (admin: NonNullable<ReturnType<typeof useSession>["data"]>["platformAdmin"] & object) => ReactNode }) {
  const s = useSession();
  if (s.isLoading) return <LoadingState />;
  const admin = s.data?.platformAdmin;
  if (!admin)
    return (
      <div className="mx-auto max-w-xl p-8" data-testid="admin-only">
        <EmptyState icon={<Lock size={22} />} title="Área exclusiva do administrador da plataforma" description="Esta área mostra dados do negócio do SEO Master e só está disponível para administradores autorizados." />
      </div>
    );
  return <>{children(admin)}</>;
}

export function MarketingHome({ initialTab }: { initialTab?: string }) {
  const [tab, setTab] = useState<string>(initialTab && TABS.some((t) => t.id === initialTab) ? initialTab : "visao-geral");
  useEffect(() => {
    const u = new URL(window.location.href);
    if (u.searchParams.get("aba") !== tab) {
      u.searchParams.set("aba", tab);
      window.history.replaceState(null, "", u);
    }
  }, [tab]);
  return (
    <AdminGate>
      {(admin) => <Home admin={admin} tab={tab} setTab={setTab} />}
    </AdminGate>
  );
}

function Home({ admin, tab, setTab }: { admin: { role: "owner" | "admin" | "operator" | "analyst"; permissions: Record<string, boolean> }; tab: string; setTab: (t: string) => void }) {
  const pending = useMkt(["actions", "pending"], () => mktApi.actions("pending"));
  const n = pending.data?.length ?? 0;
  const items = TABS.map((t) => (t.id === "recomendacoes" && n ? { ...t, badge: <Badge tone="warning">{n}</Badge> } : t));
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-soft text-brand"><Megaphone size={20} /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold">Marketing AI</h1>
          <p className="text-sm text-fg-muted">Consultor do negócio SEO Master: indicadores reais, comportamento agregado, campanhas, concorrentes e relatórios. Mudanças comerciais só com sua aprovação.</p>
        </div>
        <Badge tone={admin.role === "owner" ? "brand" : "outline"}>{({ owner: "Proprietário", admin: "Administrador", operator: "Operador", analyst: "Analista" } as const)[admin.role]}</Badge>
      </header>
      <Tabs items={items} value={tab} onChange={setTab} />
      <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
        {tab === "visao-geral" && <Overview />}
        {tab === "chat" && <MarketingChat onOpen={setTab} />}
        {tab === "analises" && <Analyses financial={!!admin.permissions.financial} />}
        {tab === "campanhas" && <Campaigns canEdit={!!admin.permissions.campaigns} />}
        {tab === "concorrentes" && <Competitors canEdit={!!admin.permissions.competitors} />}
        {tab === "relatorios" && <Reports />}
        {tab === "recomendacoes" && <Decisions canDecide={!!admin.permissions.decisions} />}
        {tab === "configuracoes" && <SettingsTab admin={admin as never} />}
      </div>
    </div>
  );
}
