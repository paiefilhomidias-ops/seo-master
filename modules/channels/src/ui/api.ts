"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type {
  AttachmentDTO, ChannelAssetDTO, ChannelDetailDTO, ChannelEventDTO, ChannelFacts, ChannelManual, ChannelSessionDTO, ChannelSummaryDTO, ChannelVersionDTO,
  ElementDecision, HireSummaryDTO, ManualSection, YouTubeStatusDTO,
} from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
export type AssetKind = "logo" | "profile" | "banner" | "thumbnail_template";

export const chApi = {
  status: () => apiRequest<YouTubeStatusDTO>("/channels/status"),
  list: (archived = false) => apiRequest<ChannelSummaryDTO[]>(`/channels${archived ? "?archived=1" : ""}`),
  get: (id: string) => apiRequest<ChannelDetailDTO>(`/channels/${id}`),
  start: (p: { mode: "create" | "reformulate"; channelId?: string | null; name?: string; handle?: string | null }) => apiRequest<ChannelSessionDTO>("/channels/start", { method: "POST", body: json({ channelId: null, name: "", handle: null, ...p }) }),
  update: (id: string, p: { name?: string; handle?: string | null; niche?: string | null }) => apiRequest<ChannelDetailDTO>(`/channels/${id}`, { method: "PATCH", body: json(p) }),
  archive: (id: string, archived: boolean) => apiRequest<ChannelDetailDTO>(`/channels/${id}/archive`, { method: "POST", body: json({ archived }) }),
  remove: (id: string, confirmName: string) => apiRequest<void>(`/channels/${id}/delete`, { method: "POST", body: json({ confirmName }) }),
  events: (id: string) => apiRequest<ChannelEventDTO[]>(`/channels/${id}/events`),
  version: (id: string, v: number) => apiRequest<ChannelVersionDTO>(`/channels/${id}/versions/${v}`),
  restore: (id: string, v: number) => apiRequest<ChannelDetailDTO>(`/channels/${id}/versions/${v}/restore`, { method: "POST" }),
  editDraft: (id: string, manual: ChannelManual) => apiRequest<ChannelDetailDTO>(`/channels/${id}/draft`, { method: "PUT", body: json({ manual }) }),
  discardDraft: (id: string) => apiRequest<ChannelDetailDTO>(`/channels/${id}/draft/discard`, { method: "POST" }),
  approve: (id: string) => apiRequest<ChannelDetailDTO>(`/channels/${id}/approve`, { method: "POST" }),
  manualUrl: (id: string, v?: number) => `/api/channels/${id}/manual.md${v ? `?version=${v}` : ""}`,
  manualText: async (id: string, v?: number) => {
    const r = await fetch(chApi.manualUrl(id, v), { credentials: "same-origin" });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? "Manual indisponível.");
    return r.text();
  },
  generateAsset: (id: string, p: { kind: AssetKind; instructions: string; basedOn: string | null }) => apiRequest<ChannelAssetDTO>(`/channels/${id}/assets/generate`, { method: "POST", body: json(p) }),
  addAsset: (id: string, p: { fileId: string; kind: ChannelAssetDTO["kind"]; label: string }) => apiRequest<ChannelAssetDTO>(`/channels/${id}/assets`, { method: "POST", body: json(p) }),
  assetStatus: (id: string, assetId: string, status: "approved" | "proposal" | "discarded") => apiRequest<ChannelDetailDTO>(`/channels/${id}/assets/${assetId}/status`, { method: "POST", body: json({ status }) }),
  fileUrl: (id: string, fileId: string, download = false) => `/api/channels/${id}/files/${fileId}${download ? "?download=1" : ""}`,
  pngUrl: (id: string, assetId: string) => `/api/channels/${id}/assets/${assetId}/png`,
  upload: (file: File) => {
    const f = new FormData();
    f.append("file", file);
    return apiRequest<AttachmentDTO>("/files", { method: "POST", body: f });
  },
  authorize: (id: string, hireId: string) => apiRequest<ChannelDetailDTO>(`/channels/${id}/agents`, { method: "POST", body: json({ hireId }) }),
  deauthorize: (id: string, hireId: string) => apiRequest<ChannelDetailDTO>(`/channels/${id}/agents/${hireId}`, { method: "DELETE" }),
  attachTeam: (id: string, teamId: string) => apiRequest<ChannelDetailDTO>(`/channels/${id}/teams`, { method: "POST", body: json({ teamId }) }),
  detachTeam: (id: string, teamId: string) => apiRequest<ChannelDetailDTO>(`/channels/${id}/teams/${teamId}`, { method: "DELETE" }),
  linkProject: (id: string, projectId: string, linked: boolean) => apiRequest<ChannelDetailDTO>(`/channels/${id}/projects`, { method: "POST", body: json({ projectId, linked }) }),
  // Sessão
  session: (sid: string) => apiRequest<ChannelSessionDTO>(`/channel-sessions/${sid}`),
  turn: (sid: string, p: { text: string; attachmentIds: string[] }) => apiRequest<ChannelSessionDTO>(`/channel-sessions/${sid}/messages`, { method: "POST", body: json(p) }),
  respond: (sid: string) => apiRequest<ChannelSessionDTO>(`/channel-sessions/${sid}/respond`, { method: "POST" }),
  facts: (sid: string, p: Partial<ChannelFacts>) => apiRequest<ChannelSessionDTO>(`/channel-sessions/${sid}/facts`, { method: "PATCH", body: json(p) }),
  stage: (sid: string, stage: string) => apiRequest<ChannelSessionDTO>(`/channel-sessions/${sid}/stage`, { method: "POST", body: json({ stage }) }),
  snapshot: (sid: string, p: { handle: string | null; fetchPublic: boolean; title: string; description: string; recentTitles: string[]; notes: string }) => apiRequest<ChannelSessionDTO>(`/channel-sessions/${sid}/snapshot`, { method: "POST", body: json(p) }),
  analyze: (sid: string) => apiRequest<ChannelSessionDTO>(`/channel-sessions/${sid}/analysis`, { method: "POST" }),
  decisions: (sid: string, decisions: Record<string, ElementDecision>) => apiRequest<ChannelSessionDTO>(`/channel-sessions/${sid}/decisions`, { method: "PUT", body: json({ decisions }) }),
  generate: (sid: string, section: ManualSection, feedback: string) => apiRequest<ChannelDetailDTO>(`/channel-sessions/${sid}/generate/${section}`, { method: "POST", body: json({ feedback }) }),
  cancel: (sid: string) => apiRequest<void>(`/channel-sessions/${sid}/cancel`, { method: "POST" }),
  // Outros módulos
  hires: () => apiRequest<HireSummaryDTO[]>("/agents/hires"),
  teams: () => apiRequest<{ id: string; name: string; status: string }[]>("/teams"),
  projects: () => apiRequest<{ id: string; name: string; channel: { id: string; name: string } | null }[]>("/workspace/projects?archived=exclude"),
  createProject: (p: { name: string; channelId: string; description: string }) => apiRequest<{ id: string }>("/workspace/projects", { method: "POST", body: json(p) }),
};

export const useYtStatus = () => useQuery({ queryKey: ["channels", "status"], queryFn: chApi.status, staleTime: 300_000 });
export const useChannels = (archived = false) => useQuery({ queryKey: ["channels", "list", archived], queryFn: () => chApi.list(archived) });
export const useChannel = (id: string) => useQuery({ queryKey: ["channels", "detail", id], queryFn: () => chApi.get(id), enabled: Boolean(id) });
export const useSession = (sid?: string | null) => useQuery({ queryKey: ["channels", "session", sid ?? ""], queryFn: () => chApi.session(sid!), enabled: Boolean(sid) });
export const useEvents = (id: string) => useQuery({ queryKey: ["channels", "events", id], queryFn: () => chApi.events(id) });
export const useManualText = (id: string, v?: number, enabled = true) => useQuery({ queryKey: ["channels", "manual", id, v ?? 0], queryFn: () => chApi.manualText(id, v), enabled, retry: false });

export function useChMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["channels"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
    },
  });
}
