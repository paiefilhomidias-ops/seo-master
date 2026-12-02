"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { ChannelMetrics, OwnerMetrics, SnapshotDTO, SpyChannelDTO, SpyReportDTO, SpyVideoDTO } from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const P = "/spyseo";
export type Monitor = "none" | "daily" | "weekly" | "monthly";
export type SpyEvent = { id: string; kind: string; detail: string; createdAt: string; channel: string; channelId: string };
export type Quota = { day: string; used: number; limit: number; configured: boolean };
export type Suggestion = { youtubeChannelId: string; title: string; handle: string | null; description: string; thumbnailUrl: string | null; subscribers: number | null; videoCount: number | null; views: number | null };
export type TitleStats = { count: number; avgChars: number | null; avgWords: number | null; over70Chars: number; withNumbers: number; questions: number; brackets: number; allCapsWord: number; emoji: number; topWords: { term: string; count: number }[]; topBigrams: { term: string; count: number }[]; mostViewedPerDay: { title: string; views: number | null; viewsPerDay: number | null }[]; avgCharsTop: number | null; avgCharsBottom: number | null };
export type CompareRow = { id: string; title: string; role: "competitor" | "protagonist"; collectedAt: string | null; metrics: ChannelMetrics; titles: TitleStats; ownerMetrics: OwnerMetrics | null };
export type Period = { days: number; current: { uploads: number; medianViews: number | null }; previous: { uploads: number; medianViews: number | null }; growth: { subscribers: number | null; views: number | null; videos: number | null; from: string | null; to: string | null }; note: string | null };
export type Job = { id: string; status: string; error: string | null; units: number; trigger: string; createdAt: string; channel: string };

export const spyApi = {
  quota: () => apiRequest<Quota>(`${P}/quota`),
  channels: (archived = false) => apiRequest<SpyChannelDTO[]>(`${P}/channels${archived ? "?archived=1" : ""}`),
  channel: (id: string) => apiRequest<SpyChannelDTO>(`${P}/channels/${id}`),
  add: (p: { ref: string; role: "competitor" | "protagonist"; niche: string; category: string; tags: string[]; monitor: Monitor; channelId: string | null; projectId: string | null }) => apiRequest<SpyChannelDTO>(`${P}/channels`, { method: "POST", body: json(p) }),
  update: (id: string, p: Record<string, unknown>) => apiRequest<SpyChannelDTO>(`${P}/channels/${id}`, { method: "PATCH", body: json(p) }),
  remove: (id: string) => apiRequest<void>(`${P}/channels/${id}`, { method: "DELETE" }),
  sync: (id: string) => apiRequest<SpyChannelDTO>(`${P}/channels/${id}/sync`, { method: "POST" }),
  topVideos: (id: string) => apiRequest<SpyVideoDTO[]>(`${P}/channels/${id}/top-videos`, { method: "POST" }),
  ownerMetrics: (id: string, p: Omit<OwnerMetrics, "informedAt">) => apiRequest<SpyChannelDTO>(`${P}/channels/${id}/owner-metrics`, { method: "POST", body: json(p) }),
  importOwnerMetrics: (id: string) => apiRequest<SpyChannelDTO>(`${P}/channels/${id}/owner-metrics/import`, { method: "POST" }),
  videos: (id: string, sort: string) => apiRequest<SpyVideoDTO[]>(`${P}/channels/${id}/videos?sort=${sort}`),
  snapshots: (id: string) => apiRequest<SnapshotDTO[]>(`${P}/channels/${id}/snapshots`),
  events: (id?: string) => apiRequest<SpyEvent[]>(id ? `${P}/channels/${id}/events` : `${P}/events`),
  periods: (id: string, days: number) => apiRequest<Period>(`${P}/channels/${id}/periods?days=${days}`),
  videoHistory: (vid: string) => apiRequest<{ takenAt: string; views: number | null; likes: number | null; comments: number | null }[]>(`${P}/videos/${vid}/history`),
  jobs: () => apiRequest<Job[]>(`${P}/jobs`),
  suggest: (p: { niche: string; subniche: string; audience: string; topics: string; formats: string }) => apiRequest<{ query: string; units: number; channels: Suggestion[] }>(`${P}/suggest`, { method: "POST", body: json(p) }),
  criteria: (channelId: string) => apiRequest<{ niche: string; subniche: string; audience: string; topics: string; formats: string }>(`${P}/criteria/${channelId}`),
  compare: (channelIds: string[]) => apiRequest<{ channels: CompareRow[]; limitations: string[] }>(`${P}/compare`, { method: "POST", body: json({ channelIds }) }),
  reports: (channelId?: string) => apiRequest<SpyReportDTO[]>(`${P}/reports${channelId ? `?channelId=${channelId}` : ""}`),
  report: (id: string) => apiRequest<SpyReportDTO>(`${P}/reports/${id}`),
  createReport: (p: { kind: string; channelIds: string[]; instructions: string; projectId: string | null }) => apiRequest<SpyReportDTO>(`${P}/reports`, { method: "POST", body: json(p) }),
  deleteReport: (id: string) => apiRequest<void>(`${P}/reports/${id}`, { method: "DELETE" }),
  markdownUrl: (id: string) => `/api${P}/reports/${id}/markdown`,
  toProject: (id: string, projectId: string) => apiRequest<{ fileId: string }>(`${P}/reports/${id}/project`, { method: "POST", body: json({ projectId }) }),
  toKnowledge: (id: string, libraryId: string) => apiRequest<{ ok: true }>(`${P}/reports/${id}/knowledge`, { method: "POST", body: json({ libraryId }) }),
  sigma: (channelIds: string[], request: string) => apiRequest<{ id: string }>(`${P}/sigma`, { method: "POST", body: json({ channelIds, request }) }),
  projects: () => apiRequest<{ id: string; name: string }[]>("/workspace/projects"),
  platformChannels: () => apiRequest<{ id: string; name: string }[]>("/channels"),
  libraries: () => apiRequest<{ id: string; name: string }[]>("/knowledge/libraries"),
};

/** Lista de canais: atualiza a cada 2 s enquanto houver coleta em andamento. */
export const useChannels = (archived = false) =>
  useQuery({ queryKey: ["spy", "channels", archived], queryFn: () => spyApi.channels(archived), refetchInterval: (q) => (q.state.data?.some((c) => c.syncing) ? 2_000 : false) });
export function useChannel(id: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["spy", "channel", id],
    queryFn: async () => {
      const prev = qc.getQueryData<SpyChannelDTO>(["spy", "channel", id]);
      const c = await spyApi.channel(id);
      // Coleta terminou: atualiza vídeos, evolução, histórico e cota.
      if (prev?.syncing && !c.syncing) void qc.invalidateQueries({ queryKey: ["spy"], predicate: (q) => q.queryKey[1] !== "channel" });
      return c;
    },
    refetchInterval: (q) => (q.state.data?.syncing ? 2_000 : false),
  });
}
export const useQuota = () => useQuery({ queryKey: ["spy", "quota"], queryFn: spyApi.quota });
export const useEvents = (id?: string) => useQuery({ queryKey: ["spy", "events", id ?? ""], queryFn: () => spyApi.events(id) });
export const useReports = (channelId?: string) => useQuery({ queryKey: ["spy", "reports", channelId ?? ""], queryFn: () => spyApi.reports(channelId) });
export const useRefs = () => ({
  projects: useQuery({ queryKey: ["spy", "ref-projects"], queryFn: spyApi.projects }),
  channels: useQuery({ queryKey: ["spy", "ref-channels"], queryFn: spyApi.platformChannels }),
});

export function useSpyMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      const d = data as unknown as SpyChannelDTO | undefined;
      if (d && typeof d === "object" && "youtubeChannelId" in d) qc.setQueryData(["spy", "channel", d.id], d);
      void qc.invalidateQueries({ queryKey: ["spy"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
  });
}

export const nf = (n: number | null | undefined, digits = 0) => (n === null || n === undefined ? "—" : n.toLocaleString("pt-BR", { maximumFractionDigits: digits }));
export const compact = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(n));
export const dt = (s: string | null | undefined, time = false) => (s ? new Date(s).toLocaleString("pt-BR", time ? { dateStyle: "short", timeStyle: "short" } : { dateStyle: "short" }) : "—");
export const MONITOR_LABEL: Record<Monitor, string> = { none: "Sem monitoramento", daily: "Diário", weekly: "Semanal", monthly: "Mensal" };
export const EVENT_LABEL: Record<string, string> = { added: "Cadastro", new_videos: "Vídeos novos", stats_changed: "Números públicos", stats_hidden: "Inscritos ocultos", cadence_up: "Ritmo maior", cadence_down: "Ritmo menor", sync_failed: "Falha na coleta", monitor_changed: "Monitoramento", top_videos: "Mais vistos" };
