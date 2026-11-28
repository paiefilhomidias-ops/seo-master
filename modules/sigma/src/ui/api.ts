"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type {
  HireSummaryDTO,
  AgentInfoDTO,
  AttachmentDTO,
  ExecutionPlan,
  ProjectSettings,
  SigmaProjectDetailDTO,
  SigmaProjectSummaryDTO,
} from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const P = (id: string) => `/sigma/projects/${id}`;

export const sigmaApi = {
  agents: () => apiRequest<AgentInfoDTO[]>("/sigma/agents"),
  list: () => apiRequest<SigmaProjectSummaryDTO[]>("/sigma/projects"),
  get: (id: string) => apiRequest<SigmaProjectDetailDTO>(P(id)),
  create: () => apiRequest<SigmaProjectDetailDTO>("/sigma/projects", { method: "POST", body: json({}) }),
  send: (id: string, text: string, attachmentIds: string[]) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/messages`, { method: "POST", body: json({ text, attachmentIds }) }),
  retry: (id: string) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/retry`, { method: "POST" }),
  plan: (id: string, instructions?: string) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/plan`, { method: "POST", body: json({ instructions }) }),
  updatePlan: (id: string, data: ExecutionPlan, baseVersion: number) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/plan`, { method: "PUT", body: json({ data, baseVersion }) }),
  approvePlan: (id: string) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/plan/approve`, { method: "POST" }),
  settings: (id: string, patch: Partial<ProjectSettings>) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/settings`, { method: "PATCH", body: json(patch) }),
  pause: (id: string) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/pause`, { method: "POST" }),
  resume: (id: string) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/resume`, { method: "POST" }),
  acceptDelivery: (id: string) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/delivery/accept`, { method: "POST" }),
  addShared: (id: string, content: string) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/memory/shared`, { method: "POST", body: json({ content }) }),
  task: (id: string, key: string, action: "approve" | "rerun" | "accept" | "cancel", body?: { feedback?: string; agentSlug?: string }) =>
    apiRequest<SigmaProjectDetailDTO>(`${P(id)}/tasks/${encodeURIComponent(key)}/${action}`, { method: "POST", body: json(body ?? {}) }),
  /* Marketplace: agentes contratados e autorização no projeto */
  hires: () => apiRequest<HireSummaryDTO[]>("/agents/hires"),
  authorize: (hireId: string, projectId: string) => apiRequest(`/agents/hires/${hireId}/projects`, { method: "POST", body: json({ projectId }) }),
  unauthorize: (hireId: string, projectId: string) => apiRequest(`/agents/hires/${hireId}/projects/${projectId}`, { method: "DELETE" }),
  hireAndAuthorize: async (slug: string, projectId: string) => {
    const h = await apiRequest<HireSummaryDTO>(`/agents/catalog/${slug}/hire`, { method: "POST" });
    await apiRequest(`/agents/hires/${h.hireId}/projects`, { method: "POST", body: json({ projectId }) });
  },
  upload: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<AttachmentDTO>("/files", { method: "POST", body: form });
  },
};

export const sigmaKeys = { list: ["sigma"] as const, agents: ["sigma", "agents"] as const, detail: (id: string) => ["sigma", id] as const };

/** Estados em que o Sigma trabalha em segundo plano: a tela acompanha em tempo quase real. */
const LIVE = new Set(["running", "consolidating", "planning", "awaiting_sigma"]);

export const useSigmaProjects = () => useQuery({ queryKey: sigmaKeys.list, queryFn: sigmaApi.list, refetchInterval: 5_000 });
export const useAgents = () => useQuery({ queryKey: sigmaKeys.agents, queryFn: sigmaApi.agents, staleTime: 60_000 });
export const useHires = () => useQuery({ queryKey: ["agents", "hires"], queryFn: sigmaApi.hires });
export const useSigmaProject = (id?: string) =>
  useQuery({
    queryKey: sigmaKeys.detail(id ?? ""),
    queryFn: () => sigmaApi.get(id!),
    enabled: Boolean(id),
    refetchInterval: (q) => (q.state.data && LIVE.has(q.state.data.status) ? 1_500 : false),
  });

export function useProjectMutation<V>(fn: (vars: V) => Promise<SigmaProjectDetailDTO>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (p) => {
      qc.setQueryData(sigmaKeys.detail(p.id), p);
      void qc.invalidateQueries({ queryKey: sigmaKeys.list, exact: true });
    },
  });
}
