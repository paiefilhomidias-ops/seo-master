"use client";
import { useQuery } from "@tanstack/react-query";
import { ApiRequestError, apiRequest } from "@seo-master/ui";
import type { CaptionStyle, ResearchOutput, ShortBrief, ShortDetailDTO, ShortDoc, ShortSeo, ShortSummaryDTO, Timeline, TimelineClip } from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const S = (id: string) => `/shorts/${id}`;

export type ResearchDTO = { id: string; brief: ShortBrief; result: ResearchOutput & { sources: { url: string; title: string }[]; agent: string }; createdAt: string };
export type StyleDTO = { id: string; name: string; style: CaptionStyle; createdAt: string };
export type VersionDTO = { number: number; label: string; source: string; createdAt: string; doc: ShortDoc };

export const shortsApi = {
  list: () => apiRequest<ShortSummaryDTO[]>("/shorts"),
  get: (id: string) => apiRequest<ShortDetailDTO>(S(id)),
  create: (body: { name: string; brief?: Partial<ShortBrief>; projectId?: string | null; idea?: { title: string; angle: string; hooks: string[] } | null; fromTask?: { projectId: string; taskKey: string } | null }) =>
    apiRequest<ShortDetailDTO>("/shorts", { method: "POST", body: json(body) }),
  save: (id: string, body: { name: string; brief: ShortBrief; doc: ShortDoc; baseVersion: number; projectId: string | null }) => apiRequest<ShortDetailDTO>(S(id), { method: "PUT", body: json(body) }),
  remove: (id: string) => apiRequest<void>(S(id), { method: "DELETE" }),
  script: (id: string, body: { instructions?: string; targetSeconds?: number }) => apiRequest<ShortDetailDTO>(`${S(id)}/script`, { method: "POST", body: json(body) }),
  seo: (id: string, instructions = "") => apiRequest<ShortDetailDTO>(`${S(id)}/seo`, { method: "POST", body: json({ instructions }) }),
  checkSeo: (doc: ShortDoc) => apiRequest<ShortSeo>("/shorts/seo/check", { method: "POST", body: json({ doc }) }),
  correction: (id: string, target: "script" | "seo", notes: string) => apiRequest<ShortDetailDTO>(`${S(id)}/correction`, { method: "POST", body: json({ target, notes }) }),
  captions: (id: string, source: "script" | "transcript") => apiRequest<ShortDetailDTO>(`${S(id)}/captions`, { method: "POST", body: json({ source }) }),
  render: (id: string) => apiRequest<ShortDetailDTO>(`${S(id)}/render`, { method: "POST" }),
  submit: (id: string) => apiRequest<ShortDetailDTO>(`${S(id)}/submit`, { method: "POST" }),
  review: (id: string, decision: "approved" | "rejected", notes: string) => apiRequest<ShortDetailDTO>(`${S(id)}/review`, { method: "POST", body: json({ decision, notes }) }),
  saveVersion: (id: string, label: string) => apiRequest<ShortDetailDTO>(`${S(id)}/versions`, { method: "POST", body: json({ label }) }),
  version: (id: string, n: number) => apiRequest<VersionDTO>(`${S(id)}/versions/${n}`),
  restore: (id: string, n: number) => apiRequest<ShortDetailDTO>(`${S(id)}/versions/${n}/restore`, { method: "POST" }),
  projectFiles: (id: string) => apiRequest<{ id: string; name: string; mimeType: string; size: number }[]>(`${S(id)}/project-files`),
  addProjectFile: (id: string, fileId: string, role: string, rights: string) => apiRequest<ShortDetailDTO>(`${S(id)}/project-files`, { method: "POST", body: json({ fileId, role, rights }) }),
  transcript: (mediaId: string, name: string, text: string) => apiRequest<ShortDetailDTO>(`/shorts/media/${mediaId}/transcript`, { method: "POST", body: json({ name, text }) }),
  analyze: (mediaId: string) => apiRequest<ShortDetailDTO>(`/shorts/media/${mediaId}/analyze`, { method: "POST" }),
  removeMedia: (mediaId: string) => apiRequest<ShortDetailDTO>(`/shorts/media/${mediaId}`, { method: "DELETE" }),
  cancelJob: (jobId: string) => apiRequest<ShortDetailDTO>(`/shorts/jobs/${jobId}/cancel`, { method: "POST" }),
  retryJob: (jobId: string) => apiRequest<ShortDetailDTO>(`/shorts/jobs/${jobId}/retry`, { method: "POST" }),
  research: (brief: ShortBrief, focus: string) => apiRequest<ResearchDTO>("/shorts/research", { method: "POST", body: json({ brief, focus }) }),
  researchHistory: () => apiRequest<ResearchDTO[]>("/shorts/research"),
  styles: () => apiRequest<StyleDTO[]>("/shorts/caption-styles"),
  createStyle: (name: string, style: CaptionStyle) => apiRequest<StyleDTO>("/shorts/caption-styles", { method: "POST", body: json({ name, style }) }),
  deleteStyle: (id: string) => apiRequest<void>(`/shorts/caption-styles/${id}`, { method: "DELETE" }),
  /** Upload com progresso real (XHR); campos antes do arquivo. */
  upload: (id: string, file: File, role: string, rights: string, onProgress: (pct: number) => void) =>
    new Promise<ShortDetailDTO>((resolve, reject) => {
      const form = new FormData();
      form.append("role", role);
      form.append("rights", rights);
      form.append("file", file);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api${S(id)}/media`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
      xhr.onload = () => {
        const body = (() => {
          try {
            return JSON.parse(xhr.responseText);
          } catch {
            return null;
          }
        })();
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(new ApiRequestError(xhr.status, body?.error?.code ?? "upload_error", body?.error?.message ?? (xhr.status === 413 ? "Arquivo acima do limite permitido." : "Falha no envio."), body?.error?.details));
      };
      xhr.onerror = () => reject(new ApiRequestError(0, "network_error", "Sem conexão com o servidor."));
      xhr.send(form);
    }),
};

export const shortsKeys = { list: ["shorts"] as const, detail: (id: string) => ["shorts", id] as const, styles: ["shorts", "styles"] as const, research: ["shorts", "research"] as const };

export const useShorts = () => useQuery({ queryKey: shortsKeys.list, queryFn: shortsApi.list });
/** Acompanha tarefas em andamento (render/análise) consultando o estado real. */
export const useShort = (id: string) =>
  useQuery({
    queryKey: shortsKeys.detail(id),
    queryFn: () => shortsApi.get(id),
    refetchInterval: (q) => (q.state.data?.jobs.some((j) => j.status === "queued" || j.status === "running") ? 1_500 : false),
  });
export const useStyles = () => useQuery({ queryKey: shortsKeys.styles, queryFn: shortsApi.styles });
export const useResearchHistory = () => useQuery({ queryKey: shortsKeys.research, queryFn: shortsApi.researchHistory });

/* ---------------- Utilidades de linha do tempo (cliente) ---------------- */

export const clipSeconds = (c: TimelineClip) => (c.kind === "video" ? Math.max(0, c.out - c.in) : c.duration);
export const totalSeconds = (t: Timeline) => t.clips.reduce((n, c) => n + clipSeconds(c), 0);
export function starts(t: Timeline) {
  let at = 0;
  return t.clips.map((clip) => {
    const start = at;
    at += clipSeconds(clip);
    return { clip, start, end: at };
  });
}
let seq = 0;
export const uid = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
export const fmtMB = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;
