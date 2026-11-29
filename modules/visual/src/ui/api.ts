"use client";
import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { VideoDTO, VideoTimeline, AudioClip, CompositionDTO, EditOperation, GenerateInput, Layer, Camera, ReportDTO, VisualAssetDTO, VisualJobDTO, VisualStatusDTO, VisualVersionDTO } from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const qs = (o: Record<string, string | undefined | null>) => {
  const p = Object.entries(o).filter(([, v]) => v);
  return p.length ? `?${new URLSearchParams(p as [string, string][]).toString()}` : "";
};
const V = "/visual";
export type AssetDetail = VisualAssetDTO & { history: VisualVersionDTO[] };
export type AssetFilters = { q?: string; kind?: string; projectId?: string; channelId?: string; archived?: boolean };

export const vApi = {
  status: () => apiRequest<VisualStatusDTO>(`${V}/status`),
  assets: (f: AssetFilters) => apiRequest<VisualAssetDTO[]>(`${V}/assets${qs({ q: f.q, kind: f.kind, projectId: f.projectId, channelId: f.channelId, archived: f.archived ? "1" : undefined })}`),
  asset: (id: string) => apiRequest<AssetDetail>(`${V}/assets/${id}`),
  update: (id: string, p: Record<string, unknown>) => apiRequest<AssetDetail>(`${V}/assets/${id}`, { method: "PATCH", body: json(p) }),
  duplicate: (id: string) => apiRequest<AssetDetail>(`${V}/assets/${id}/duplicate`, { method: "POST" }),
  remove: (id: string) => apiRequest<void>(`${V}/assets/${id}`, { method: "DELETE" }),
  setVersion: (id: string, version: number) => apiRequest<AssetDetail>(`${V}/assets/${id}/version`, { method: "POST", body: json({ version }) }),
  edit: (id: string, op: EditOperation) => apiRequest<AssetDetail>(`${V}/assets/${id}/edit`, { method: "POST", body: json(op) }),
  revise: (id: string, instructions: string) => apiRequest<VisualJobDTO>(`${V}/assets/${id}/revise`, { method: "POST", body: json({ instructions }) }),
  toProject: (id: string, projectId: string) => apiRequest<AssetDetail>(`${V}/assets/${id}/project`, { method: "POST", body: json({ projectId }) }),
  exportUrl: (id: string, format: string, version?: number) => `/api${V}/assets/${id}/export?format=${format}${version ? `&version=${version}` : ""}`,
  fileUrl: (fileId: string, download = false) => `/api${V}/files/${fileId}${download ? "?download=1" : ""}`,
  upload: (file: File, kind: string, projectId?: string, channelId?: string) => {
    const f = new FormData();
    f.append("file", file);
    return apiRequest<AssetDetail>(`${V}/assets/upload${qs({ kind, projectId, channelId })}`, { method: "POST", body: f });
  },
  generate: (p: GenerateInput) => apiRequest<VisualJobDTO[]>(`${V}/generate`, { method: "POST", body: json(p) }),
  jobs: (p: { active?: boolean; compositionId?: string; videoId?: string } = {}) => apiRequest<VisualJobDTO[]>(`${V}/jobs${qs({ active: p.active ? "1" : undefined, compositionId: p.compositionId, videoId: p.videoId })}`),
  cancelJob: (id: string) => apiRequest<VisualJobDTO>(`${V}/jobs/${id}/cancel`, { method: "POST" }),
  retryJob: (id: string) => apiRequest<VisualJobDTO>(`${V}/jobs/${id}/retry`, { method: "POST" }),
  compositions: () => apiRequest<{ id: string; name: string; width: number; height: number; layers: number; revision: number; updatedAt: string }[]>(`${V}/compositions`),
  createComposition: (p: { name: string; width: number; height: number; background: string; projectId: string | null; channelId: string | null }) => apiRequest<CompositionDTO>(`${V}/compositions`, { method: "POST", body: json(p) }),
  composition: (id: string) => apiRequest<CompositionDTO>(`${V}/compositions/${id}`),
  saveComposition: (id: string, p: { revision: number; name?: string; background?: string; width?: number; height?: number; layers?: Layer[]; camera?: Camera; checkpoint?: string }) => apiRequest<CompositionDTO>(`${V}/compositions/${id}`, { method: "PUT", body: json(p) }),
  restore: (id: string, revision: number) => apiRequest<CompositionDTO>(`${V}/compositions/${id}/restore`, { method: "POST", body: json({ revision }) }),
  duplicateComposition: (id: string) => apiRequest<CompositionDTO>(`${V}/compositions/${id}/duplicate`, { method: "POST" }),
  archiveComposition: (id: string) => apiRequest<void>(`${V}/compositions/${id}/archive`, { method: "POST" }),
  render: (id: string, format: string) => apiRequest<VisualJobDTO>(`${V}/compositions/${id}/render`, { method: "POST", body: json({ format, saveToLibrary: true }) }),
  parallax: (id: string) => apiRequest<VisualJobDTO>(`${V}/compositions/${id}/parallax`, { method: "POST" }),
  plans: () => apiRequest<{ id: string; title: string; createdAt: string }[]>(`${V}/plans`),
  plan: (p: { source: string; mode: "scene" | "script"; projectId: string | null; channelId: string | null }) => apiRequest<ReportDTO>(`${V}/plans`, { method: "POST", body: json(p) }),
  report: (id: string) => apiRequest<ReportDTO>(`${V}/reports/${id}`),
  reorder: (id: string, order: number[]) => apiRequest<ReportDTO>(`${V}/plans/${id}/order`, { method: "PUT", body: json({ order }) }),
  generateScene: (id: string, n: number, p: { what: "scene" | "elements" | "both"; engine: "image" | "vector" }) => apiRequest<VisualJobDTO[]>(`${V}/plans/${id}/scenes/${n}/generate`, { method: "POST", body: json(p) }),
  compose: (id: string, n: number) => apiRequest<CompositionDTO>(`${V}/plans/${id}/scenes/${n}/compose`, { method: "POST" }),
  directions: () => apiRequest<{ id: string; title: string; createdAt: string }[]>(`${V}/directions`),
  direction: (p: { assetIds: string[]; channelId: string | null; notes: string }) => apiRequest<ReportDTO>(`${V}/directions`, { method: "POST", body: json(p) }),
  videos: () => apiRequest<{ id: string; name: string; width: number; height: number; scenes: number; durationSec: number; updatedAt: string }[]>(`${V}/videos`),
  createVideo: (p: { name: string; width: number; height: number; projectId: string | null; channelId: string | null; compositionIds: string[] }) => apiRequest<VideoDTO>(`${V}/videos`, { method: "POST", body: json(p) }),
  video: (id: string) => apiRequest<VideoDTO>(`${V}/videos/${id}`),
  saveVideo: (id: string, p: { revision: number; name?: string; timeline?: VideoTimeline; checkpoint?: string }) => apiRequest<VideoDTO>(`${V}/videos/${id}`, { method: "PUT", body: json(p) }),
  restoreVideo: (id: string, revision: number) => apiRequest<VideoDTO>(`${V}/videos/${id}/restore`, { method: "POST", body: json({ revision }) }),
  duplicateVideo: (id: string) => apiRequest<VideoDTO>(`${V}/videos/${id}/duplicate`, { method: "POST" }),
  archiveVideo: (id: string) => apiRequest<void>(`${V}/videos/${id}/archive`, { method: "POST" }),
  exportVideo: (id: string) => apiRequest<VisualJobDTO>(`${V}/videos/${id}/export`, { method: "POST" }),
  uploadAudio: (id: string, file: File, kind: AudioClip["kind"]) => {
    const f = new FormData();
    f.append("file", file);
    return apiRequest<VideoDTO>(`${V}/videos/${id}/audio${qs({ kind })}`, { method: "POST", body: f });
  },
  videoFromPlan: (planId: string) => apiRequest<VideoDTO>(`${V}/plans/${planId}/video`, { method: "POST" }),
  fileToProject: (fileId: string, projectId: string) => apiRequest<void>(`${V}/files/${fileId}/project`, { method: "POST", body: json({ projectId }) }),
  projects: () => apiRequest<{ id: string; name: string }[]>("/workspace/projects"),
  channels: () => apiRequest<{ id: string; name: string }[]>("/channels"),
};

export const useVStatus = () => useQuery({ queryKey: ["visual", "status"], queryFn: vApi.status, staleTime: 300_000 });
export const useAssets = (f: AssetFilters) => useQuery({ queryKey: ["visual", "assets", f], queryFn: () => vApi.assets(f), placeholderData: keepPreviousData });
export const useAsset = (id: string) => useQuery({ queryKey: ["visual", "asset", id], queryFn: () => vApi.asset(id) });
/** Trabalhos: atualiza a cada 1,5 s enquanto houver algum na fila ou em execução; quando um termina, recarrega biblioteca e composições. */
export function useJobs(p: { compositionId?: string; videoId?: string } = {}) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["visual", "jobs", p.compositionId ?? "", p.videoId ?? ""], queryFn: () => vApi.jobs(p), refetchInterval: (x) => (x.state.data?.some((j) => ["queued", "running"].includes(j.status)) ? 1_500 : false) });
  const active = (q.data ?? []).filter((j) => ["queued", "running"].includes(j.status)).length;
  const prev = useRef(active);
  useEffect(() => {
    if (active < prev.current) {
      for (const k of ["assets", "asset", "compositions", "composition", "videos"]) void qc.invalidateQueries({ queryKey: ["visual", k] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    }
    prev.current = active;
  }, [active, qc]);
  return q;
}
export const useVideos = () => useQuery({ queryKey: ["visual", "videos"], queryFn: vApi.videos });
export const useVideo = (id: string) => useQuery({ queryKey: ["visual", "video", id], queryFn: () => vApi.video(id), refetchOnWindowFocus: false });
export const useCompositions = () => useQuery({ queryKey: ["visual", "compositions"], queryFn: vApi.compositions });
export const useComposition = (id: string) => useQuery({ queryKey: ["visual", "composition", id], queryFn: () => vApi.composition(id), refetchOnWindowFocus: false });
export const usePlans = () => useQuery({ queryKey: ["visual", "plans"], queryFn: vApi.plans });
export const useReport = (id: string | null) => useQuery({ queryKey: ["visual", "report", id ?? ""], queryFn: () => vApi.report(id!), enabled: Boolean(id) });
export const useDirections = () => useQuery({ queryKey: ["visual", "directions"], queryFn: vApi.directions });
export const useRefs = () => ({
  projects: useQuery({ queryKey: ["visual", "ref-projects"], queryFn: vApi.projects }),
  channels: useQuery({ queryKey: ["visual", "ref-channels"], queryFn: vApi.channels }),
});

export function useVMutation<Vv, R>(fn: (v: Vv) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["visual"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
  });
}
