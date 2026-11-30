"use client";
import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { Assembly, ScriptSourceDTO, Segmentation, TakeDTO, VoiceConfig, VoiceJobDTO, VoiceProjectDTO, VoiceReviewDTO, VoiceStatusDTO } from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const V = "/voice";
export type VoiceItem = { id: string; name: string; category: string; labels: Record<string, string>; description: string | null; previewUrl: string | null };
export type ModelItem = { id: string; name: string; languages: { id: string; name: string }[]; canUseStyle: boolean; canUseSpeakerBoost: boolean; maxChars: number; languageEnforcement: boolean };

export const voiceApi = {
  status: () => apiRequest<VoiceStatusDTO>(`${V}/status`),
  voices: () => apiRequest<VoiceItem[]>(`${V}/voices`),
  models: () => apiRequest<ModelItem[]>(`${V}/models`),
  list: () => apiRequest<{ id: string; name: string; voiceName: string; segments: number; withAudio: number; updatedAt: string }[]>(`${V}/projects`),
  create: (p: { name: string; script: string; source: string; sourceRef: string | null; projectId: string | null; channelId: string | null }) => apiRequest<VoiceProjectDTO>(`${V}/projects`, { method: "POST", body: json(p) }),
  get: (id: string) => apiRequest<VoiceProjectDTO>(`${V}/projects/${id}`),
  update: (id: string, p: { name?: string; settings?: VoiceConfig; segmentation?: Segmentation; assembly?: Assembly; projectId?: string | null; archived?: boolean }) => apiRequest<VoiceProjectDTO>(`${V}/projects/${id}`, { method: "PATCH", body: json(p) }),
  split: (id: string, p: { script: string; segmentation?: Segmentation; source?: string; sourceRef?: string | null }) => apiRequest<VoiceProjectDTO>(`${V}/projects/${id}/split`, { method: "POST", body: json(p) }),
  insert: (id: string, p: { afterId: string | null; text: string }) => apiRequest<VoiceProjectDTO>(`${V}/projects/${id}/segments`, { method: "POST", body: json(p) }),
  merge: (id: string, ids: string[]) => apiRequest<VoiceProjectDTO>(`${V}/projects/${id}/merge`, { method: "POST", body: json({ ids }) }),
  reorder: (id: string, ids: string[]) => apiRequest<VoiceProjectDTO>(`${V}/projects/${id}/order`, { method: "PUT", body: json({ ids }) }),
  generate: (id: string, p: { segmentIds?: string[]; force?: boolean }) => apiRequest<VoiceJobDTO[]>(`${V}/projects/${id}/generate`, { method: "POST", body: json(p) }),
  assemble: (id: string, allowOutdated: boolean) => apiRequest<VoiceJobDTO>(`${V}/projects/${id}/assemble`, { method: "POST", body: json({ allowOutdated }) }),
  transcribe: (id: string, segmentIds?: string[]) => apiRequest<VoiceJobDTO>(`${V}/projects/${id}/transcribe`, { method: "POST", body: json({ segmentIds }) }),
  review: (id: string) => apiRequest<VoiceReviewDTO>(`${V}/projects/${id}/review`),
  jobs: (id: string) => apiRequest<VoiceJobDTO[]>(`${V}/projects/${id}/jobs`),
  patchSegment: (sid: string, p: { text?: string; pauseAfterMs?: number | null; override?: VoiceConfig | null }) => apiRequest<VoiceProjectDTO>(`${V}/segments/${sid}`, { method: "PATCH", body: json(p) }),
  splitSegment: (sid: string, at: number) => apiRequest<VoiceProjectDTO>(`${V}/segments/${sid}/split`, { method: "POST", body: json({ at }) }),
  removeSegment: (sid: string) => apiRequest<VoiceProjectDTO>(`${V}/segments/${sid}`, { method: "DELETE" }),
  takes: (sid: string) => apiRequest<TakeDTO[]>(`${V}/segments/${sid}/takes`),
  approve: (takeId: string) => apiRequest<VoiceProjectDTO>(`${V}/takes/${takeId}/approve`, { method: "POST" }),
  discard: (takeId: string) => apiRequest<VoiceProjectDTO>(`${V}/takes/${takeId}/discard`, { method: "POST" }),
  cancelJob: (id: string) => apiRequest<VoiceJobDTO>(`${V}/jobs/${id}/cancel`, { method: "POST" }),
  retryJob: (id: string) => apiRequest<VoiceJobDTO>(`${V}/jobs/${id}/retry`, { method: "POST" }),
  sources: () => apiRequest<ScriptSourceDTO[]>(`${V}/sources`),
  importSource: (ref: string) => apiRequest<{ text: string; source: string; sourceRef: string }>(`${V}/sources/import`, { method: "POST", body: json({ ref }) }),
  importDocument: (file: File) => {
    const f = new FormData();
    f.append("file", file);
    return apiRequest<{ text: string; name: string }>(`${V}/import/document`, { method: "POST", body: f });
  },
  toProject: (fileId: string, projectId: string) => apiRequest<void>(`${V}/files/${fileId}/project`, { method: "POST", body: json({ projectId }) }),
  toVideo: (fileId: string, videoId: string) => apiRequest<void>(`${V}/files/${fileId}/video`, { method: "POST", body: json({ videoId }) }),
  toShort: (fileId: string, shortId: string) => apiRequest<void>(`${V}/files/${fileId}/short`, { method: "POST", body: json({ shortId }) }),
  fileUrl: (fileId: string, download = false) => `/api${V}/files/${fileId}${download ? "?download=1" : ""}`,
  projects: () => apiRequest<{ id: string; name: string }[]>("/workspace/projects"),
  videos: () => apiRequest<{ id: string; name: string }[]>("/visual/videos"),
  shorts: () => apiRequest<{ id: string; name: string }[]>("/shorts"),
};

export const useVoiceStatus = () => useQuery({ queryKey: ["voice", "status"], queryFn: voiceApi.status, staleTime: 60_000 });
export const useVoices = (enabled: boolean) => useQuery({ queryKey: ["voice", "voices"], queryFn: voiceApi.voices, enabled, staleTime: 300_000 });
export const useModels = (enabled: boolean) => useQuery({ queryKey: ["voice", "models"], queryFn: voiceApi.models, enabled, staleTime: 300_000 });
export const useVoiceList = () => useQuery({ queryKey: ["voice", "list"], queryFn: voiceApi.list });
export const useVoiceProject = (id: string) => useQuery({ queryKey: ["voice", "project", id], queryFn: () => voiceApi.get(id), refetchOnWindowFocus: false });
export const useReview = (id: string, enabled: boolean) => useQuery({ queryKey: ["voice", "review", id], queryFn: () => voiceApi.review(id), enabled });
export const useTakes = (sid: string | null) => useQuery({ queryKey: ["voice", "takes", sid ?? ""], queryFn: () => voiceApi.takes(sid!), enabled: Boolean(sid) });
export const useRefs = () => ({
  projects: useQuery({ queryKey: ["voice", "ref-projects"], queryFn: voiceApi.projects }),
  videos: useQuery({ queryKey: ["voice", "ref-videos"], queryFn: voiceApi.videos }),
  shorts: useQuery({ queryKey: ["voice", "ref-shorts"], queryFn: voiceApi.shorts }),
});

/** Trabalhos da narração: atualiza a cada 1,5 s enquanto houver fila; ao terminar algum, recarrega a narração. */
export function useVoiceJobs(id: string) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["voice", "jobs", id], queryFn: () => voiceApi.jobs(id), refetchInterval: (x) => (x.state.data?.some((j) => ["queued", "running"].includes(j.status)) ? 1_500 : false) });
  const active = (q.data ?? []).filter((j) => ["queued", "running"].includes(j.status)).length;
  const prev = useRef(active);
  useEffect(() => {
    if (active !== prev.current) {
      void qc.invalidateQueries({ queryKey: ["voice", "project", id] });
      void qc.invalidateQueries({ queryKey: ["voice", "review", id] });
      void qc.invalidateQueries({ queryKey: ["voice", "takes"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    }
    prev.current = active;
  }, [active, id, qc]);
  return q;
}

export function useVoiceMutation<Vv, R>(fn: (v: Vv) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      const d = data as unknown as VoiceProjectDTO | undefined;
      if (d && typeof d === "object" && "segments" in d) qc.setQueryData(["voice", "project", d.id], d);
      void qc.invalidateQueries({ queryKey: ["voice"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
  });
}
