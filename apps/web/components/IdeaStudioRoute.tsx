"use client";
import { useParams, useRouter } from "next/navigation";
import { IdeaStudio } from "@seo-master/module-ideas/ui";

export function IdeaStudioRoute() {
  const params = useParams<{ id?: string }>();
  const router = useRouter();
  return (
    <IdeaStudio
      ideaId={params.id}
      onOpen={(id) => router.push(id ? `/ideias/${id}` : "/ideias")}
      onOpenProject={(projectId) => router.push(`/sigma/${projectId}`)}
    />
  );
}
