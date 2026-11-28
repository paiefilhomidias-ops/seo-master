"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { ShortStudio, ShortsLibrary, ShortsResearch, type LinkComp } from "@seo-master/module-shorts/ui";

const L = Link as unknown as LinkComp;

function useNav() {
  const router = useRouter();
  return (href: string) => router.push(href);
}

export function ShortsLibraryRoute() {
  const sp = useSearchParams();
  const projectId = sp.get("projectId");
  const taskKey = sp.get("taskKey");
  const fromTask = useMemo(() => (projectId && taskKey ? { projectId, taskKey } : null), [projectId, taskKey]);
  return <ShortsLibrary Link={L} onNavigate={useNav()} fromTask={fromTask} />;
}
export const ShortsResearchRoute = () => <ShortsResearch Link={L} onNavigate={useNav()} />;
export function ShortStudioRoute() {
  const { id } = useParams<{ id: string }>();
  return <ShortStudio shortId={id} Link={L} />;
}
