"use client";
import { useEffect, useState } from "react";
import { Badge, Tabs } from "@seo-master/ui";
import { autoApi, useAuto } from "./api";
import { ApprovalsTab, AppsTab, AutomationsTab, HistoryTab, OverviewTab, PermissionsTab, RunningTab, SettingsTab } from "./Tabs";

const TABS = [
  { id: "visao-geral", label: "Visão geral" },
  { id: "automacoes", label: "Automações" },
  { id: "execucoes", label: "Execuções em andamento" },
  { id: "aprovacoes", label: "Central de aprovações" },
  { id: "aplicacoes", label: "Aplicações conectadas" },
  { id: "permissoes", label: "Permissões" },
  { id: "historico", label: "Histórico" },
  { id: "configuracoes", label: "Configurações" },
] as const;

/** Desktop Automation: o aplicativo desktop e a extensão executam; aqui se pede, aprova, configura e acompanha. */
export function AutomationHome({ initialTab, task, execution }: { initialTab?: string; task?: string | null; execution?: string | null }) {
  const [tab, setTab] = useState<string>(initialTab && TABS.some((t) => t.id === initialTab) ? initialTab : "visao-geral");
  useEffect(() => {
    const u = new URL(window.location.href);
    if (u.searchParams.get("aba") !== tab) {
      u.searchParams.set("aba", tab);
      window.history.replaceState(null, "", u);
    }
  }, [tab]);
  const pending = useAuto(["approvals", "pending"], () => autoApi.approvals("pending"), { poll: 10_000 });
  const running = useAuto(["executions", "active"], () => autoApi.executions({ active: true }), { poll: 10_000 });
  const items = TABS.map((t) =>
    t.id === "aprovacoes" && pending.data?.length ? { ...t, badge: <Badge tone="warning">{pending.data.length}</Badge> } : t.id === "execucoes" && running.data?.length ? { ...t, badge: <Badge tone="outline">{running.data.length}</Badge> } : t,
  );
  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-line px-4 pt-4 md:px-6">
        <h1 className="text-lg font-semibold">Automação</h1>
        <p className="pb-3 text-sm text-fg-muted">Agentes operando no seu computador e no seu navegador, só com as permissões que você der e com aprovação nas ações importantes.</p>
      </div>
      <Tabs items={items} value={tab} onChange={setTab} />
      <div className="flex-1 p-4 md:p-6">
        {tab === "visao-geral" && <OverviewTab go={setTab} initialTask={task} />}
        {tab === "automacoes" && <AutomationsTab />}
        {tab === "execucoes" && <RunningTab initialOpen={execution} />}
        {tab === "aprovacoes" && <ApprovalsTab />}
        {tab === "aplicacoes" && <AppsTab />}
        {tab === "permissoes" && <PermissionsTab />}
        {tab === "historico" && <HistoryTab initialOpen={execution} />}
        {tab === "configuracoes" && <SettingsTab />}
      </div>
    </div>
  );
}
