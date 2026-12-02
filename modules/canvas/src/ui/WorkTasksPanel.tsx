"use client";
import { useQuery } from "@tanstack/react-query";
import { Badge, EmptyState, ErrorState, LoadingState, apiRequest, errorMessage } from "@seo-master/ui";
import { ListChecks, X } from "@seo-master/ui/icons";

export type WorkTaskOnCanvas = { id: string; title: string; agentSlug: string; agentName: string; state: string; awaitingApproval: "start" | "result" | null; dependsOn: { title: string; status: string }[]; result: string | null; error: string | null; dueDate: string | null; href: string };
const STATE: Record<string, { label: string; tone: "neutral" | "brand" | "success" | "warning" | "outline" }> = {
  not_started: { label: "Não enviada ao agente", tone: "outline" }, waiting: { label: "Aguardando dependências", tone: "outline" }, queued: { label: "Na fila", tone: "neutral" }, running: { label: "Em execução", tone: "brand" },
  awaiting_approval: { label: "Aguardando aprovação", tone: "warning" }, paused: { label: "Pausada", tone: "outline" }, done: { label: "Entregue", tone: "success" }, failed: { label: "Falhou", tone: "warning" }, cancelled: { label: "Cancelada", tone: "outline" },
};

/**
 * Tarefas do SEO Master Workspace atribuídas a agentes neste projeto: o Workspace
 * organiza; aqui se acompanha a execução (situação, dependências, entregas, impedimentos).
 */
export function WorkTasksPanel({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ["canvas", projectId, "work-tasks"], queryFn: () => apiRequest<WorkTaskOnCanvas[]>(`/canvas/projects/${projectId}/work-tasks`), refetchInterval: 4_000 });
  const byAgent = new Map<string, WorkTaskOnCanvas[]>();
  for (const t of q.data ?? []) byAgent.set(t.agentName, [...(byAgent.get(t.agentName) ?? []), t]);
  return (
    <aside className="flex h-full w-full flex-col gap-3 overflow-y-auto border-l border-line bg-ink-900 p-4 sm:w-[380px]" aria-label="Tarefas do Workspace" data-testid="canvas-work-tasks">
      <div className="flex items-center justify-between"><p className="font-medium">Tarefas do Workspace</p><button type="button" aria-label="Fechar" className="rounded p-1 text-fg-muted hover:bg-ink-700" onClick={onClose}><X size={16} /></button></div>
      <p className="text-xs text-fg-muted">Tarefas deste projeto atribuídas a agentes no SEO Master Workspace. Organize-as lá; aqui você acompanha a execução.</p>
      {q.isLoading ? <LoadingState /> : q.isError ? <ErrorState description={errorMessage(q.error)} /> : !(q.data ?? []).length ? (
        <EmptyState icon={<ListChecks size={20} />} title="Nenhuma tarefa com agente" description="Atribua tarefas do projeto a agentes no Workspace." />
      ) : (
        [...byAgent].map(([agent, list]) => (
          <section key={agent} aria-label={agent} className="rounded-lg border border-line p-3">
            <p className="text-sm font-medium">{agent} <span className="text-xs font-normal text-fg-subtle">· {list.filter((t) => t.state === "running").length} em execução</span></p>
            <ul className="mt-2 flex flex-col gap-2">
              {list.map((t) => (
                <li key={t.id} className="rounded-md bg-ink-850 p-2 text-sm" data-testid="canvas-work-task">
                  <div className="flex items-start justify-between gap-2"><a className="font-medium hover:underline" href={t.href}>{t.title}</a><Badge tone={STATE[t.state]?.tone ?? "neutral"}>{STATE[t.state]?.label ?? t.state}</Badge></div>
                  {t.awaitingApproval && <p className="mt-1 text-xs text-warning">Precisa da sua aprovação {t.awaitingApproval === "start" ? "para começar" : "do resultado"}.</p>}
                  {t.dependsOn.length > 0 && <p className="mt-1 text-xs text-fg-subtle">Depende de: {t.dependsOn.map((d) => `${d.title} (${STATE[d.status]?.label ?? d.status})`).join("; ")}</p>}
                  {t.result && <p className="mt-1 text-xs text-fg-muted">Resultado: {t.result}</p>}
                  {t.error && <p className="mt-1 text-xs text-danger">Impedimento: {t.error}</p>}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </aside>
  );
}
