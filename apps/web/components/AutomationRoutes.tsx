"use client";
import { useSearchParams } from "next/navigation";
import { AutomationHome } from "@seo-master/module-automation/ui";

export function AutomationRoute() {
  const q = useSearchParams();
  return <AutomationHome initialTab={q.get("aba") ?? undefined} task={q.get("tarefa")} execution={q.get("execucao")} />;
}
