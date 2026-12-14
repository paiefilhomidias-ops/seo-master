"use client";
import { useEffect, useMemo, useState } from "react";
import type { MktPermission } from "@seo-master/contracts";
import { Badge, EmptyState, ErrorState, LoadingState, Tabs, errorMessage } from "@seo-master/ui";
import { Lock, ShieldCheck } from "@seo-master/ui/icons";
import { adminApi, useAdmin, useSession } from "./api";
import { FinanceSection, OverviewSection, PlansSection, UsersSection } from "./SectionsA";
import { AgentsSection, IntegrationsSection, LogsSection, MarketingSection, SettingsSection } from "./SectionsB";
import { PerformanceSection } from "./SectionPerformance";

type LinkC = (p: { href: string; className?: string; children: React.ReactNode }) => React.ReactElement;

/** Seções do painel e a permissão (validada também no servidor) que cada uma exige. */
const SECTIONS: { id: string; label: string; perm: MktPermission | MktPermission[] | null }[] = [
  { id: "visao-geral", label: "Visão geral", perm: null },
  { id: "usuarios", label: "Usuários", perm: "users" },
  { id: "planos", label: "Planos e assinaturas", perm: "billing" },
  { id: "financeiro", label: "Financeiro e custos", perm: "financial" },
  { id: "agentes", label: "Agentes e equipes", perm: "agents" },
  { id: "integracoes", label: "Integrações", perm: "integrations" },
  { id: "marketing", label: "Marketing AI", perm: null },
  { id: "logs", label: "Logs e segurança", perm: ["security", "recovery"] },
  { id: "desempenho", label: "Desempenho", perm: "recovery" },
  { id: "configuracoes", label: "Configurações", perm: "settings" },
];

export function AdminHome({ Link, initialTab, onTabChange }: { Link: LinkC; initialTab?: string; onTabChange?: (id: string) => void }) {
  const session = useSession();
  const isAdmin = Boolean(session.data?.platformAdmin);
  const levels = useAdmin(["levels"], adminApi.levels, { enabled: isAdmin });
  const visible = useMemo(() => {
    const p = levels.data?.me.permissions;
    if (!p) return [];
    return SECTIONS.filter((s) => s.perm === null || (Array.isArray(s.perm) ? s.perm.some((x) => p[x]) : p[s.perm]));
  }, [levels.data]);
  const [tab, setTab] = useState(initialTab ?? "visao-geral");
  useEffect(() => {
    if (visible.length && !visible.some((s) => s.id === tab)) setTab(visible[0]!.id);
  }, [visible, tab]);
  const change = (id: string) => {
    setTab(id);
    onTabChange?.(id);
  };

  if (session.isLoading || (isAdmin && levels.isLoading)) return <LoadingState />;
  if (session.isError) return <ErrorState title="Sessão indisponível" description={errorMessage(session.error)} onRetry={() => void session.refetch()} />;
  if (!isAdmin) {
    return (
      <div className="p-6" data-testid="admin-denied">
        <EmptyState icon={<Lock size={20} />} title="Acesso restrito" description="Esta área é exclusiva dos administradores da plataforma. O acesso é concedido apenas no servidor." />
      </div>
    );
  }
  if (levels.isError || !levels.data) return <ErrorState title="Não foi possível carregar suas permissões" description={errorMessage(levels.error)} onRetry={() => void levels.refetch()} />;
  const lv = levels.data;
  const roleLabel = lv.levels.find((l) => l.role === lv.me.role)?.label ?? lv.me.role;

  return (
    <div className="flex min-h-full flex-col" data-testid="admin-home">
      <header className="flex flex-wrap items-center gap-3 px-6 pb-3 pt-6">
        <ShieldCheck size={20} className="text-brand" />
        <h1 className="text-xl font-semibold">Admin Panel</h1>
        <Badge tone="brand" data-testid="admin-role">{roleLabel}{lv.me.principal ? " (principal)" : ""}</Badge>
      </header>
      <Tabs items={visible.map((s) => ({ id: s.id, label: s.label }))} value={tab} onChange={change} />
      <main className="flex flex-col gap-6 p-6" role="tabpanel">
        {tab === "visao-geral" && <OverviewSection Link={Link} />}
        {tab === "usuarios" && <UsersSection levels={lv} />}
        {tab === "planos" && <PlansSection Link={Link} />}
        {tab === "financeiro" && <FinanceSection Link={Link} />}
        {tab === "agentes" && <AgentsSection />}
        {tab === "integracoes" && <IntegrationsSection />}
        {tab === "marketing" && <MarketingSection Link={Link} levels={lv} />}
        {tab === "logs" && <LogsSection levels={lv} />}
        {tab === "desempenho" && <PerformanceSection />}
        {tab === "configuracoes" && <SettingsSection />}
      </main>
    </div>
  );
}
