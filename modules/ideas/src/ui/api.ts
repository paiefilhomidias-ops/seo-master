"use client";
import { apiRequest } from "@seo-master/ui";
import type { AttachmentDTO, Briefing, IdeaDetailDTO, IdeaSummaryDTO, SessionDTO } from "@seo-master/contracts";

export { ApiRequestError } from "@seo-master/ui";
const request = apiRequest;

const json = (data: unknown) => JSON.stringify(data);

export const ideasApi = {
  session: () => request<SessionDTO>("/session"),
  list: () => request<IdeaSummaryDTO[]>("/ideas"),
  get: (id: string) => request<IdeaDetailDTO>(`/ideas/${id}`),
  create: (text: string, attachmentIds: string[]) => request<IdeaDetailDTO>("/ideas", { method: "POST", body: json({ text, attachmentIds }) }),
  createEmpty: () => request<IdeaDetailDTO>("/ideas", { method: "POST", body: json({}) }),
  send: (id: string, text: string, attachmentIds: string[]) =>
    request<IdeaDetailDTO>(`/ideas/${id}/messages`, { method: "POST", body: json({ text, attachmentIds }) }),
  retry: (id: string) => request<IdeaDetailDTO>(`/ideas/${id}/retry`, { method: "POST" }),
  generateBriefing: (id: string) => request<IdeaDetailDTO>(`/ideas/${id}/briefing`, { method: "POST" }),
  updateBriefing: (id: string, data: Briefing, baseVersion: number) =>
    request<IdeaDetailDTO>(`/ideas/${id}/briefing`, { method: "PUT", body: json({ data, baseVersion }) }),
  confirm: (id: string) => request<IdeaDetailDTO>(`/ideas/${id}/briefing/confirm`, { method: "POST" }),
  sendToSigma: (id: string) => request<{ projectId: string; idea: IdeaDetailDTO }>(`/ideas/${id}/sigma`, { method: "POST" }),
  duplicate: (id: string) => request<IdeaDetailDTO>(`/ideas/${id}/duplicate`, { method: "POST" }),
  remove: (id: string) => request<void>(`/ideas/${id}`, { method: "DELETE" }),
  upload: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<AttachmentDTO>("/files", { method: "POST", body: form });
  },
};
