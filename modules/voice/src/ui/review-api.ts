"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError, apiRequest } from "@seo-master/ui";
import type { CreateReviewInput, ReviewAudioSourceDTO, ReviewIssue, VoiceoverReviewDTO, VoiceoverReviewSummaryDTO } from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const R = "/voice-review";
type Opts = Omit<Extract<CreateReviewInput, { kind: "file" }>, "kind" | "fileId">;
export type TakeRef = { takeId: string; fileId: string; text?: string; durationMs?: number };
export type ReviewSync = {
  voiceProjectId: string | null; revision: number | null;
  segments: { segmentId: string; number: number; text: string; status: string; current: TakeRef | null; candidate: TakeRef | null; analyzedTakeId: string | null }[];
  full: { status: string; current: { takeId: string; fileId: string } | null; candidate: { takeId: string; fileId: string } | null } | null;
};

export const reviewApi = {
  list: (f: { projectId?: string; voiceProjectId?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]);
    return apiRequest<VoiceoverReviewSummaryDTO[]>(`${R}/reviews${qs.size ? `?${qs}` : ""}`);
  },
  sources: (projectId?: string) => apiRequest<ReviewAudioSourceDTO[]>(`${R}/sources${projectId ? `?projectId=${projectId}` : ""}`),
  create: (p: CreateReviewInput) => apiRequest<VoiceoverReviewDTO>(`${R}/reviews`, { method: "POST", body: json(p) }),
  /** Envio com progresso real (XMLHttpRequest); as opções vão antes do arquivo. */
  upload: (file: File, opts: Opts, onProgress: (pct: number) => void) =>
    new Promise<VoiceoverReviewDTO>((resolve, reject) => {
      const f = new FormData();
      f.append("options", json(opts));
      f.append("file", file);
      const x = new XMLHttpRequest();
      x.open("POST", `/api${R}/upload`);
      x.withCredentials = true;
      x.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
      x.onerror = () => reject(new ApiRequestError(0, "network_error", "Sem conexão com o servidor."));
      x.onload = () => {
        let body: { error?: { code?: string; message?: string } } | null = null;
        try {
          body = JSON.parse(x.responseText);
        } catch {
          /* resposta sem JSON */
        }
        if (x.status >= 200 && x.status < 300) resolve(body as unknown as VoiceoverReviewDTO);
        else reject(new ApiRequestError(x.status, body?.error?.code ?? "internal_error", body?.error?.message ?? "Não foi possível enviar o arquivo."));
      };
      x.send(f);
    }),
  get: (id: string) => apiRequest<VoiceoverReviewDTO>(`${R}/reviews/${id}`),
  update: (id: string, p: { name?: string; projectId?: string | null }) => apiRequest<VoiceoverReviewDTO>(`${R}/reviews/${id}`, { method: "PATCH", body: json(p) }),
  remove: (id: string) => apiRequest<void>(`${R}/reviews/${id}`, { method: "DELETE" }),
  reanalyze: (id: string) => apiRequest<VoiceoverReviewDTO>(`${R}/reviews/${id}/reanalyze`, { method: "POST" }),
  setIssue: (id: string, issueId: string, status: ReviewIssue["status"]) => apiRequest<VoiceoverReviewDTO>(`${R}/reviews/${id}/issues/${issueId}`, { method: "PATCH", body: json({ status }) }),
  regenerate: (id: string, issueId: string) => apiRequest<VoiceoverReviewDTO>(`${R}/reviews/${id}/issues/${issueId}/regenerate`, { method: "POST" }),
  applyText: (id: string, issueId: string, text?: string) => apiRequest<VoiceoverReviewDTO>(`${R}/reviews/${id}/issues/${issueId}/apply-text`, { method: "POST", body: json(text ? { text } : {}) }),
  sync: (id: string) => apiRequest<ReviewSync>(`${R}/reviews/${id}/sync`),
  decideTake: (id: string, p: { takeId: string; decision: "approve" | "discard"; full: boolean }) => apiRequest<ReviewSync>(`${R}/reviews/${id}/takes`, { method: "POST", body: json(p) }),
  toScript: (id: string, issueIds: string[]) => apiRequest<{ scriptId: string; proposalId: string | null; edits: number; notes: number; matched: number; adapted: boolean }>(`${R}/reviews/${id}/to-script`, { method: "POST", body: json({ issueIds }) }),
  saveReport: (id: string) => apiRequest<{ fileId: string; name: string; projectId: string }>(`${R}/reviews/${id}/report/save`, { method: "POST" }),
  reportUrl: (id: string) => `/api${R}/reviews/${id}/report.md`,
  audioUrl: (id: string, original = false) => `/api${R}/reviews/${id}/audio${original ? "?original=1" : ""}`,
  projects: () => apiRequest<{ id: string; name: string }[]>("/workspace/projects"),
};

const busy = (s?: string) => s === "queued" || s === "processing";
export const useReviews = (f: { projectId?: string; voiceProjectId?: string }) =>
  useQuery({ queryKey: ["voicereview", "list", f], queryFn: () => reviewApi.list(f), refetchInterval: (q) => ((q.state.data ?? []).some((r) => busy(r.status)) ? 2_000 : false) });
export const useVoiceReview = (id: string) =>
  useQuery({ queryKey: ["voicereview", "review", id], queryFn: () => reviewApi.get(id), refetchOnWindowFocus: false, refetchInterval: (q) => (busy(q.state.data?.status) ? 1_500 : false) });
export const useReviewSync = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ["voicereview", "sync", id], queryFn: () => reviewApi.sync(id), enabled, refetchInterval: (q) => ((q.state.data?.segments ?? []).some((s) => s.status === "queued" || s.status === "generating") || ["queued", "generating"].includes(q.state.data?.full?.status ?? "") ? 2_000 : false) });
export const useReviewSources = (projectId: string | undefined, enabled: boolean) => useQuery({ queryKey: ["voicereview", "sources", projectId ?? ""], queryFn: () => reviewApi.sources(projectId), enabled });
export const useReviewProjects = () => useQuery({ queryKey: ["voicereview", "projects"], queryFn: reviewApi.projects, staleTime: 60_000 });

/** Mutação que atualiza o cache da revisão quando a API a devolve. */
export function useReviewMutation<V, R>(fn: (v: V) => Promise<R>, id?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      const d = data as unknown as VoiceoverReviewDTO | undefined;
      if (d && typeof d === "object" && "issues" in d && "source" in d) qc.setQueryData(["voicereview", "review", d.id], d);
      if (d && typeof d === "object" && "segments" in d && id) qc.setQueryData(["voicereview", "sync", id], d);
      else if (id) void qc.invalidateQueries({ queryKey: ["voicereview", "sync", id] }); // nova versão pedida/texto alterado: o painel do Sentence Sync relê
      void qc.invalidateQueries({ queryKey: ["voicereview", "list"] });
    },
  });
}
