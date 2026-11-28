"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AgentCorePage, AgentDetailPage, AgentEditor, AgentsHome, HireWorkspace, MarketplacePage, MyAgentsPage, SimpleCreator, StudioHome, WorkflowBuilder, WorkflowsPage, type LinkComp } from "@seo-master/module-agents/ui";

const L = Link as unknown as LinkComp;

function useNav() {
  const router = useRouter();
  return (href: string) => router.push(href);
}

export const AgentsHomeRoute = () => <AgentsHome Link={L} onNavigate={useNav()} />;
export const MarketplaceRoute = () => <MarketplacePage Link={L} onNavigate={useNav()} />;
export function AgentDetailRoute() {
  const { slug } = useParams<{ slug: string }>();
  return <AgentDetailPage slug={slug} Link={L} onNavigate={useNav()} />;
}
export const MyAgentsRoute = () => <MyAgentsPage Link={L} onNavigate={useNav()} />;
export function HireRoute() {
  const { hireId } = useParams<{ hireId: string }>();
  const c = useSearchParams().get("c") ?? undefined;
  return <HireWorkspace hireId={hireId} conversationId={c} onNavigate={useNav()} />;
}
export const StudioRoute = () => <StudioHome Link={L} onNavigate={useNav()} />;
export const SimpleCreatorRoute = () => <SimpleCreator onNavigate={useNav()} />;
export function AgentEditorRoute() {
  const { agentId } = useParams<{ agentId: string }>();
  return <AgentEditor agentId={agentId} Link={L} onNavigate={useNav()} />;
}
export const WorkflowsRoute = () => <WorkflowsPage Link={L} onNavigate={useNav()} />;
export function WorkflowBuilderRoute() {
  const { id } = useParams<{ id: string }>();
  return <WorkflowBuilder workflowId={id} Link={L} />;
}

const CORE_TABS = ["overview", "runs", "providers", "agents", "memory", "comms", "tasks"] as const;
export function AgentCoreRoute() {
  const t = useSearchParams().get("tab");
  return <AgentCorePage Link={L} initialTab={CORE_TABS.find((x) => x === t) ?? "overview"} />;
}
