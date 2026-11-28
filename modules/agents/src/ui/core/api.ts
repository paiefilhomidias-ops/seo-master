"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { AgentCommDTO, AgentIdentityDTO, AgentRunDTO, CoreMemoryDTO, CoreStatsDTO, CoreTaskDTO, ProviderStatusDTO } from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const qs = (o: Record<string, string | number | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== "");
  return p.length ? `?${new URLSearchParams(p.map(([k, v]) => [k, String(v)])).toString()}` : "";
};

export type RunFilter = { agentSlug?: string; module?: string; status?: string };
export type NewMemory = { scope: "project" | "agent" | "shared" | "team"; kind: string; content: string; agentSlug: string | null; projectId: string | null; teamId: string | null };
export type NewTask = { agentSlug: string; title: string; objective: string; instructions: string; expectedOutput: string; priority: "high" | "medium" | "low"; dependsOn: string[]; fallbackAgents: string[]; projectId: string | null };

export const coreApi = {
  providers: () => apiRequest<ProviderStatusDTO[]>("/core/providers"),
  agents: () => apiRequest<AgentIdentityDTO[]>("/core/agents"),
  runs: (f: RunFilter) => apiRequest<AgentRunDTO[]>(`/core/runs${qs({ ...f, limit: 200 })}`),
  stats: (days: number) => apiRequest<CoreStatsDTO>(`/core/stats${qs({ days })}`),
  memory: () => apiRequest<CoreMemoryDTO[]>("/core/memory"),
  createMemory: (m: NewMemory) => apiRequest<CoreMemoryDTO>("/core/memory", { method: "POST", body: json(m) }),
  updateMemory: (id: string, content: string) => apiRequest<CoreMemoryDTO>(`/core/memory/${id}`, { method: "PUT", body: json({ content }) }),
  removeMemory: (id: string) => apiRequest<void>(`/core/memory/${id}`, { method: "DELETE" }),
  comms: () => apiRequest<AgentCommDTO[]>("/core/comms"),
  instruct: (toSlug: string, body: string) => apiRequest<{ id: string }>("/core/comms/instruction", { method: "POST", body: json({ toSlug, body }) }),
  resolveComm: (id: string) => apiRequest<void>(`/core/comms/${id}/resolve`, { method: "POST" }),
  tasks: () => apiRequest<CoreTaskDTO[]>("/core/tasks"),
  createTask: (t: NewTask) => apiRequest<CoreTaskDTO>("/core/tasks", { method: "POST", body: json(t) }),
  taskAction: (id: string, action: "approve" | "pause" | "resume" | "cancel") => apiRequest<CoreTaskDTO>(`/core/tasks/${id}/${action}`, { method: "POST" }),
  requestChanges: (id: string, feedback: string) => apiRequest<CoreTaskDTO>(`/core/tasks/${id}/request-changes`, { method: "POST", body: json({ feedback }) }),
  setModel: (hireId: string, model: { primary: string | null; fallback: string | null } | null) =>
    apiRequest<unknown>(`/agents/hires/${hireId}/settings`, { method: "PUT", body: json({ model }) }),
};

const live = (active: boolean) => (active ? 2_000 : false);

export const useProviders = () => useQuery({ queryKey: ["core", "providers"], queryFn: coreApi.providers, refetchInterval: 30_000 });
export const useIdentities = () => useQuery({ queryKey: ["core", "agents"], queryFn: coreApi.agents });
export const useCoreRuns = (f: RunFilter) => useQuery({ queryKey: ["core", "runs", f], queryFn: () => coreApi.runs(f), refetchInterval: (q) => live(Boolean(q.state.data?.some((r) => r.status === "running"))) });
export const useStats = (days: number) => useQuery({ queryKey: ["core", "stats", days], queryFn: () => coreApi.stats(days) });
export const useMemory = () => useQuery({ queryKey: ["core", "memory"], queryFn: coreApi.memory });
export const useComms = () => useQuery({ queryKey: ["core", "comms"], queryFn: coreApi.comms });
export const useCoreTasks = () =>
  useQuery({ queryKey: ["core", "tasks"], queryFn: coreApi.tasks, refetchInterval: (q) => live(Boolean(q.state.data?.some((t) => ["queued", "running"].includes(t.status)))) });

export function useCoreMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["core"] });
      void qc.invalidateQueries({ queryKey: ["agents"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
  });
}
