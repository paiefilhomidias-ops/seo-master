"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { hubApi } from "./hub/api";
import { AgendaView } from "./hub/Agenda";
import { TasksArea } from "./hub/Hub";
import { TaskPanel } from "./hub/TaskPanel";
import type { LinkComp } from "./shared";

/**
 * Tarefas dentro de um projeto (ou de todos): mesmas visualizações e dados da
 * central do SEO Master Workspace — uma tarefa criada aqui aparece lá também.
 */
export function TasksPanel({ projectId, Link }: { projectId: string | null; Link: LinkComp }) {
  const [open, setOpen] = useState<string | null>(null);
  const all = useQuery({ queryKey: ["hub", "tasks", { projectId: projectId ?? "", progress: 1 }], queryFn: () => hubApi.tasks({ projectId: projectId ?? undefined, limit: 500 }), enabled: Boolean(projectId) });
  const items = (all.data?.items ?? []).filter((t) => t.status !== "cancelled");
  const done = items.filter((t) => t.status === "done").length;
  return (
    <div className="flex flex-col gap-3" data-testid="project-tasks">
      {projectId ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-ink-900 p-3" aria-label="Progresso do projeto">
          <span className="text-sm">Progresso das tarefas</span>
          <div className="h-2 min-w-40 flex-1 rounded-full bg-ink-700"><div className="h-2 rounded-full bg-success" style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} /></div>
          <span className="text-xs tabular-nums text-fg-muted">{done} de {items.length} concluídas</span>
          <Link href="/workspace?view=tarefas" className="text-xs text-fg-muted underline hover:text-fg">Abrir no Workspace</Link>
        </div>
      ) : (
        <p className="text-xs text-fg-subtle">Também disponível na <Link href="/workspace?view=tarefas" className="underline">central do SEO Master Workspace</Link>.</p>
      )}
      <TasksArea projectId={projectId ?? undefined} onOpen={setOpen} />
      {open && <TaskPanel key={open} id={open} onOpen={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Agenda (no projeto, só o que é dele). */
export function CalendarView({ projectId }: { projectId?: string; Link: LinkComp }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <AgendaView projectId={projectId} onOpenTask={setOpen} onOpenContent={(id) => (window.location.href = `/workspace?view=editorial&conteudo=${id}`)} />
      {open && <TaskPanel key={open} id={open} onOpen={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}
