"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { NewTeamPage, TeamDetailPage, TeamsHome, type LinkComp } from "@seo-master/module-teams/ui";

const L = Link as unknown as LinkComp;

function useNav() {
  const router = useRouter();
  return (href: string) => router.push(href);
}

export const TeamsHomeRoute = () => <TeamsHome Link={L} onNavigate={useNav()} />;
export const NewTeamRoute = () => <NewTeamPage Link={L} onNavigate={useNav()} />;
export function TeamDetailRoute() {
  const { id } = useParams<{ id: string }>();
  return <TeamDetailPage teamId={id} Link={L} onNavigate={useNav()} />;
}
