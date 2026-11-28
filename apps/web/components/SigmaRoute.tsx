"use client";
import { useParams, useRouter } from "next/navigation";
import { SigmaWorkspace } from "@seo-master/module-sigma/ui";

export function SigmaRoute() {
  const params = useParams<{ id?: string }>();
  const router = useRouter();
  return <SigmaWorkspace projectId={params.id} onOpen={(id) => router.push(id ? `/sigma/${id}` : "/sigma")} onNavigate={(href) => router.push(href)} />;
}
