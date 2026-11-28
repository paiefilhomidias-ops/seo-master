"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AgentDetailPage, AgentsHome, HireWorkspace, MarketplacePage, MyAgentsPage, StudioPage, type LinkComp } from "@seo-master/module-agents/ui";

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
export const StudioRoute = () => <StudioPage Link={L} />;
