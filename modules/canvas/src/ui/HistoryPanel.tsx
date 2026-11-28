"use client";
import { useState } from "react";
import { Badge, Button, EmptyState, ErrorState, LoadingState, errorMessage } from "@seo-master/ui";
import { History, X } from "@seo-master/ui/icons";
import type { ExecutionRunDTO } from "@seo-master/contracts";
import { useHistory } from "./api";
import { ActivityList, UsageLine } from "./DetailPanel";

const RUN_STATUS: Record<ExecutionRunDTO["status"], { label: string; tone: "neutral" | "brand" | "success" | "warning" | "outline" }> = {
  in_progress: { label: "Em andamento", tone: "neutral" },
  delivered: { label: "Entregue", tone: "success" },
  awaiting_delivery: { label: "Entrega aguardando aprovação", tone: "warning" },
  replaced: { label: "Substituída por nova versão", tone: "outline" },
  cancelled: { label: "Cancelada", tone: "outline" },
  needs_attention: { label: "Requer atenção", tone: "brand" },
  paused: { label: "Pausada", tone: "outline" },
};

export function fmtDuration(ms: number | null) {
  if (ms === null) return "em andamento";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} dias`;
}
const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** Histórico visual de execuções: uma por versão aprovada do plano. */
export function HistoryPanel({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const q = useHistory(projectId, true);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <aside className="flex h-full w-full flex-col border-l border-line bg-ink-900 sm:w-[420px]" aria-label="Histórico de execuções" data-testid="canvas-history">
      <header className="flex items-center gap-3 border-b border-line p-4">
        <History size={18} />
        <h2 className="flex-1 text-base font-semibold">Histórico de execuções</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Fechar histórico" onClick={onClose}><X size={16} /></Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {q.isLoading ? (
          <LoadingState />
        ) : q.isError ? (
          <ErrorState description={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        ) : !q.data!.length ? (
          <EmptyState icon={<History size={20} />} title="Nenhuma execução ainda" description="Cada plano aprovado vira uma execução registrada aqui." />
        ) : (
          <ol className="flex flex-col gap-3">
            {q.data!.map((r) => {
              const st = RUN_STATUS[r.status];
              const expanded = open === r.planVersion;
              return (
                <li key={r.planVersion} className="rounded-lg border border-line bg-ink-850 p-3" data-testid={`run-${r.planVersion}`}>
                  <button type="button" className="flex w-full flex-col gap-1.5 text-left" onClick={() => setOpen(expanded ? null : r.planVersion)} aria-expanded={expanded}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">Plano v{r.planVersion}</span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <span className="text-xs text-fg-subtle">Início {fmt(r.startedAt)} · duração {fmtDuration(r.durationMs)}</span>
                    {/* Barra de composição das tarefas (dados reais). */}
                    <div className="flex h-1.5 overflow-hidden rounded-full bg-ink-600" aria-hidden>
                      {r.tasks.total > 0 && (
                        <>
                          <span className="bg-success" style={{ width: `${(r.tasks.done / r.tasks.total) * 100}%` }} />
                          <span className="bg-brand" style={{ width: `${((r.tasks.failed + r.tasks.blocked) / r.tasks.total) * 100}%` }} />
                          <span className="bg-fg-subtle" style={{ width: `${((r.tasks.skipped + r.tasks.cancelled) / r.tasks.total) * 100}%` }} />
                        </>
                      )}
                    </div>
                    <span className="text-xs text-fg-muted">
                      {r.tasks.done}/{r.tasks.total} concluídas
                      {r.tasks.failed + r.tasks.blocked ? ` · ${r.tasks.failed + r.tasks.blocked} com problema` : ""}
                      {r.tasks.skipped ? ` · ${r.tasks.skipped} pulada(s)` : ""}
                      {r.tasks.cancelled ? ` · ${r.tasks.cancelled} cancelada(s)` : ""} · {r.usage.credits} créditos
                    </span>
                  </button>
                  {expanded && (
                    <div className="mt-3 flex flex-col gap-4 border-t border-line pt-3">
                      <div>
                        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Agentes</h4>
                        <div className="flex flex-wrap gap-1">{r.agents.map((a) => <Badge key={a.slug} tone="outline">{a.name} · {a.tasks}</Badge>)}</div>
                      </div>
                      {r.result && (
                        <div>
                          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Resultado</h4>
                          <p className="text-sm text-fg-muted">{r.result}</p>
                        </div>
                      )}
                      <div>
                        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Problemas</h4>
                        {r.problems.length ? <ul className="flex list-disc flex-col gap-1 pl-4 text-sm text-fg-muted">{r.problems.map((p, i) => <li key={i}>{p}</li>)}</ul> : <p className="text-sm text-fg-subtle">Nenhum.</p>}
                      </div>
                      <UsageLine usage={r.usage} />
                      <div>
                        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Linha do tempo</h4>
                        <ActivityList items={r.timeline} />
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </aside>
  );
}
