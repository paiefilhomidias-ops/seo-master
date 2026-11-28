"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type {
  AgentConversationDTO,
  AgentListingDTO,
  AttachmentDTO,
  HireDetailDTO,
  HireSettingsDTO,
  HireSummaryDTO,
  MarketplaceOverviewDTO,
} from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);

export const agentsApi = {
  overview: () => apiRequest<MarketplaceOverviewDTO>("/agents/overview"),
  catalog: () => apiRequest<AgentListingDTO[]>("/agents/catalog"),
  listing: (slug: string) => apiRequest<AgentListingDTO>(`/agents/catalog/${slug}`),
  hire: (slug: string) => apiRequest<HireSummaryDTO>(`/agents/catalog/${slug}/hire`, { method: "POST" }),
  hires: () => apiRequest<HireSummaryDTO[]>("/agents/hires"),
  detail: (id: string) => apiRequest<HireDetailDTO>(`/agents/hires/${id}`),
  setStatus: (id: string, status: "active" | "inactive") => apiRequest<HireDetailDTO>(`/agents/hires/${id}`, { method: "PATCH", body: json({ status }) }),
  settings: (id: string, s: HireSettingsDTO) => apiRequest<HireDetailDTO>(`/agents/hires/${id}/settings`, { method: "PUT", body: json(s) }),
  addToProject: (id: string, projectId: string) => apiRequest<HireDetailDTO>(`/agents/hires/${id}/projects`, { method: "POST", body: json({ projectId }) }),
  removeFromProject: (id: string, projectId: string) => apiRequest<HireDetailDTO>(`/agents/hires/${id}/projects/${projectId}`, { method: "DELETE" }),
  chat: (id: string, text: string, attachmentIds: string[], conversationId?: string) =>
    apiRequest<AgentConversationDTO>(`/agents/hires/${id}/chat`, { method: "POST", body: json({ text, attachmentIds, conversationId }) }),
  conversation: (id: string) => apiRequest<AgentConversationDTO>(`/agents/conversations/${id}`),
  retry: (id: string) => apiRequest<AgentConversationDTO>(`/agents/conversations/${id}/retry`, { method: "POST" }),
  upload: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<AttachmentDTO>("/files", { method: "POST", body: form });
  },
};

export const agentKeys = {
  overview: ["agents", "overview"] as const,
  catalog: ["agents", "catalog"] as const,
  listing: (slug: string) => ["agents", "catalog", slug] as const,
  hires: ["agents", "hires"] as const,
  detail: (id: string) => ["agents", "hires", id] as const,
  conversation: (id: string) => ["agents", "conversation", id] as const,
};

export const useOverview = () => useQuery({ queryKey: agentKeys.overview, queryFn: agentsApi.overview });
export const useCatalog = () => useQuery({ queryKey: agentKeys.catalog, queryFn: agentsApi.catalog });
export const useListing = (slug: string) => useQuery({ queryKey: agentKeys.listing(slug), queryFn: () => agentsApi.listing(slug) });
export const useHires = () => useQuery({ queryKey: agentKeys.hires, queryFn: agentsApi.hires });
export const useHireDetail = (id: string) => useQuery({ queryKey: agentKeys.detail(id), queryFn: () => agentsApi.detail(id) });
export const useConversation = (id?: string) => useQuery({ queryKey: agentKeys.conversation(id ?? ""), queryFn: () => agentsApi.conversation(id!), enabled: Boolean(id) });

/** Mutações do marketplace invalidam tudo que depende de contratação, créditos e projetos. */
export function useAgentsMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["agents"] });
      void qc.invalidateQueries({ queryKey: ["sigma"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
  });
}
