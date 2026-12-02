"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { AnalyticsReportDTO, Availability, ConnectionDTO, ContentFilter, DashboardDTO, DashboardQuery, IntegrationStatus, MetricUnit, PeriodInput, Range } from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const P = "/analytics";
export type VideoRow = {
  id: string; title: string; publishedAt: string | null; durationSec: number | null; thumbnailUrl: string | null; privacyStatus: string | null; contentType: string | null; typeLabel: string;
  period: { views: number; engagedViews: number; minutes: number; averageViewDuration: number | null; averageViewPercentage: number | null; subscribersGained: number; likes: number; comments: number; shares: number; revenue: number | null; impressions: number | null; ctr: number | null };
  lifetime: { views: number | null; likes: number | null; comments: number | null; statsAt: string | null };
};
export type VideosDTO = { period: Range; dataThrough: string | null; reach: Availability; revenue: Availability; truncated: boolean; videos: VideoRow[] };
export type VideoPageDTO = {
  video: { id: string; title: string; publishedAt: string | null; durationSec: number | null; thumbnailUrl: string | null; privacyStatus: string | null; contentType: string | null; typeLabel: string; views: number | null; likes: number | null; comments: number | null; statsAt: string | null };
  dashboard: DashboardDTO;
  lifetime: { range: Range; views: number | null; engagedViews: number | null; minutes: number | null; averageViewDuration: number | null; averageViewPercentage: number | null; subscribersGained: number | null; revenue: number | null } | null;
  retention: { at: number; watchRatio: number; relative: number }[] | null; retentionNote: string;
};
export type ShortsDTO = { dashboard: DashboardDTO; shorts: (VideoRow & { engagementPct: number | null })[]; reach: Availability; frequency: { week: string; published: number; views: number; engagedViews: number; subscribersGained: number }[]; frequencyNote: string; medianViews: number | null };
export type CompareRow = { label: string; unit: string; a: number | null; b: number | null; deltaAbs: number | null; deltaPct: number | null };
export type HistoryDTO = {
  range: Range | null; months: { month: string; views: number; minutes: number; gained: number; lost: number }[]; typeMonthly: { type: string; label: string; months: { month: string; value: number }[] }[];
  subscriberCurve: { day: string; value: number }[]; publications: { month: string; long: number; shorts: number; other: number }[];
  oldVsRecent: { period: Range; recentViews: number; olderViews: number; recentCount: number } | null; bestMonth: { month: string; value: number } | null; topVideo: { id: string; title: string; views: number | null } | null;
  snapshots: { takenAt: string; subscribers: number | null; views: number | null; videoCount: number | null }[]; milestones: { day: string; text: string; source: string }[]; notes: string[];
};
export type Filters = { period: PeriodInput; content: ContentFilter; publishedFrom?: string; publishedTo?: string; videoId?: string };

export const ytaApi = {
  status: () => apiRequest<IntegrationStatus>(`${P}/status`),
  connections: () => apiRequest<ConnectionDTO[]>(`${P}/connections`),
  connection: (id: string) => apiRequest<ConnectionDTO>(`${P}/connections/${id}`),
  update: (id: string, p: Record<string, unknown>) => apiRequest<ConnectionDTO>(`${P}/connections/${id}`, { method: "PATCH", body: json(p) }),
  sync: (id: string) => apiRequest<ConnectionDTO>(`${P}/connections/${id}/sync`, { method: "POST" }),
  disconnect: (id: string, deleteData: boolean) => apiRequest<void>(`${P}/connections/${id}/disconnect`, { method: "POST", body: json({ deleteData }) }),
  events: (id: string) => apiRequest<{ id: string; kind: string; detail: string; createdAt: string }[]>(`${P}/connections/${id}/events`),
  dashboard: (id: string, q: DashboardQuery) => apiRequest<DashboardDTO>(`${P}/connections/${id}/dashboard`, { method: "POST", body: json(q) }),
  videos: (id: string, q: Filters & { search?: string }) => apiRequest<VideosDTO>(`${P}/connections/${id}/videos`, { method: "POST", body: json(q) }),
  video: (id: string, videoId: string, period: PeriodInput) => apiRequest<VideoPageDTO>(`${P}/connections/${id}/video`, { method: "POST", body: json({ videoId, period }) }),
  shorts: (id: string, period: PeriodInput) => apiRequest<ShortsDTO>(`${P}/connections/${id}/shorts`, { method: "POST", body: json({ period }) }),
  comparePeriods: (id: string, p: { content: ContentFilter; a: Range; b: Range }) => apiRequest<{ rows: CompareRow[]; reach: { a: Availability; b: Availability }; notes: string[] }>(`${P}/connections/${id}/compare/periods`, { method: "POST", body: json(p) }),
  compareVideos: (id: string, p: { videoIds: string[]; window: string; period: PeriodInput }) => apiRequest<{ videos: { id: string; title: string; typeLabel: string; range: Range | null; note: string | null; views: number | null; engagedViews: number | null; minutes: number | null; averageViewDuration: number | null; averageViewPercentage: number | null; subscribersGained: number | null; likes: number | null; impressions: number | null; ctr: number | null }[]; best: { views: string | null; retention: string | null }; notes: string[] }>(`${P}/connections/${id}/compare/videos`, { method: "POST", body: json(p) }),
  compareChannels: (p: { connectionIds: string[]; period: PeriodInput; content: ContentFilter }) => apiRequest<{ period: Range; channels: { id: string; title: string; pending: boolean; subscribers?: number | null; views?: number | null; engagedViews?: number | null; minutes?: number | null; averageViewDuration?: number | null; averageViewPercentage?: number | null; netSubscribers?: number; impressions?: number | null; ctr?: number | null; revenue?: number | null; currency?: string }[]; notes: string[] }>(`${P}/compare/channels`, { method: "POST", body: json(p) }),
  history: (id: string) => apiRequest<HistoryDTO>(`${P}/connections/${id}/history`),
  reports: (connectionId?: string) => apiRequest<AnalyticsReportDTO[]>(`${P}/reports${connectionId ? `?connectionId=${connectionId}` : ""}`),
  createReport: (p: { connectionIds: string[]; period: PeriodInput; content: ContentFilter; focus: string }) => apiRequest<AnalyticsReportDTO>(`${P}/reports`, { method: "POST", body: json(p) }),
  deleteReport: (id: string) => apiRequest<void>(`${P}/reports/${id}`, { method: "DELETE" }),
  reportCsvUrl: (id: string) => `/api${P}/reports/${id}/csv`,
  reportPdfUrl: (id: string) => `/api${P}/reports/${id}/pdf`,
  dashboardCsvUrl: (id: string, f: Filters) => `/api${P}/connections/${id}/export.csv?${new URLSearchParams({ preset: f.period.preset, ...(f.period.from ? { from: f.period.from } : {}), ...(f.period.to ? { to: f.period.to } : {}), content: f.content })}`,
  connectUrl: (revenue: boolean) => `/api${P}/oauth/start?revenue=${revenue ? 1 : 0}`,
  platformChannels: () => apiRequest<{ id: string; name: string }[]>("/channels"),
};

export const useStatus = () => useQuery({ queryKey: ["yta", "status"], queryFn: ytaApi.status });
export const useConnections = () => useQuery({ queryKey: ["yta", "connections"], queryFn: ytaApi.connections, refetchInterval: (q) => (q.state.data?.some((c) => c.syncing) ? 2_000 : false) });
export function useConnection(id: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["yta", "connection", id],
    queryFn: async () => {
      const prev = qc.getQueryData<ConnectionDTO>(["yta", "connection", id]);
      const c = await ytaApi.connection(id);
      if (prev?.syncing && !c.syncing) void qc.invalidateQueries({ queryKey: ["yta"], predicate: (q) => q.queryKey[1] !== "connection" });
      return c;
    },
    refetchInterval: (q) => (q.state.data?.syncing ? 2_000 : false),
  });
}
export const useDashboard = (id: string, q: DashboardQuery, enabled = true) => useQuery({ queryKey: ["yta", "dashboard", id, q], queryFn: () => ytaApi.dashboard(id, q), enabled });
export function useYtaMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      const d = data as unknown as ConnectionDTO | undefined;
      if (d && typeof d === "object" && "youtubeChannelId" in d) qc.setQueryData(["yta", "connection", d.id], d);
      void qc.invalidateQueries({ queryKey: ["yta"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
  });
}

/* ---------------- Formatação ---------------- */
export const nf = (n: number | null | undefined, digits = 0) => (n === null || n === undefined ? "—" : n.toLocaleString("pt-BR", { maximumFractionDigits: digits }));
export const compact = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(n));
export const dt = (s: string | null | undefined, time = false) => (s ? new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleString("pt-BR", time ? { dateStyle: "short", timeStyle: "short" } : { dateStyle: "short" }) : "—");
export const duration = (sec: number | null | undefined) => (sec === null || sec === undefined ? "—" : `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`);
export function fmtUnit(v: number | null | undefined, unit: MetricUnit | string, currency = "BRL") {
  if (v === null || v === undefined) return "—";
  if (unit === "percent") return `${nf(v, 1)}%`;
  if (unit === "seconds") return duration(v);
  if (unit === "minutes") return `${nf(v / 60, v < 600 ? 1 : 0)} h`;
  if (unit === "currency") return v.toLocaleString("pt-BR", { style: "currency", currency });
  return nf(v);
}
export const pctText = (p: number | null) => (p === null ? "sem base" : `${p >= 0 ? "+" : ""}${nf(p, 1)}%`);
