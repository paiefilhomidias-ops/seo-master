"use client";
import { useQuery } from "@tanstack/react-query";
import { Badge, EmptyState, ErrorState, LoadingState, apiRequest, errorMessage } from "@seo-master/ui";
import { Monitor, X } from "@seo-master/ui/icons";
import { AUTO_STATUS_LABEL, type AutoExecutionDTO, type AutoStatus } from "@seo-master/contracts";

const TONE: Record<AutoStatus, "neutral" | "brand" | "success" | "warning" | "outline"> = {
  planning: "outline", queued: "neutral", awaiting_approval: "warning", running: "brand", paused: "outline", completed: "success", failed: "warning", cancelled: "outline",
};

/**
 * Execuções de automação (aplicativo desktop e extensão) ligadas a este projeto.
 * Só mostra o estado registrado no servidor; controles e aprovações ficam em /automacao.
 */
export function AutomationsPanel({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ["canvas", projectId, "automation"], queryFn: () => apiRequest<AutoExecutionDTO[]>(`/automation/executions?projectId=${encodeURIComponent(projectId)}`), refetchInterval: 5_000 });
  return (
    <aside className="flex h-full w-full flex-col gap-3 overflow-y-auto border-l border-line bg-ink-900 p-4 sm:w-[380px]" aria-label="Automações" data-testid="canvas-automations">
      <div className="flex items-center justify-between"><p className="font-medium">Automações</p><button type="button" aria-label="Fechar" className="rounded p-1 text-fg-muted hover:bg-ink-700" onClick={onClose}><X size={16} /></button></div>
      <p className="text-xs text-fg-muted">Execuções no seu computador e navegador ligadas a este projeto. Aprove, pause ou cancele em Automação.</p>
      {q.isLoading ? <LoadingState /> : q.isError ? <ErrorState description={errorMessage(q.error)} /> : !(q.data ?? []).length ? (
        <EmptyState icon={<Monitor size={20} />} title="Nenhuma execução" description="Peça uma automação a partir de uma tarefa deste projeto." />
      ) : (
        <ul className="flex flex-col gap-2">
          {(q.data ?? []).map((e) => (
              <li key={e.id} className="rounded-md bg-ink-850 p-2 text-sm" data-testid="canvas-automation">
                <div className="flex items-start justify-between gap-2">
                  <a className="font-medium hover:underline" href={`/automacao?aba=historico&execucao=${e.id}`}>{e.title}</a>
                  <Badge tone={TONE[e.status]}>{AUTO_STATUS_LABEL[e.status]}</Badge>
                </div>
                <p className="mt-1 text-xs text-fg-subtle">{e.agentName} · {e.stepsDone} de {e.stepsTotal} passos concluídos</p>
                {e.error && <p className="mt-1 text-xs text-danger">Erro: {e.error}</p>}
              </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
