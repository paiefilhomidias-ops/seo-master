"use client";
import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { CitationDTO, KbMessageDTO, LibraryDTO, NoteDTO, SourceDTO } from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const K = "/knowledge";
export type LibrarySummary = { id: string; name: string; description: string; category: string; sources: number; ready: number; failed: number; agents: number; updatedAt: string };
export type Conversation = { id: string; libraryId: string; title: string; messages: KbMessageDTO[] };
export type AgentOption = { slug: string; name: string; kind: "system" | "marketplace" | "custom" };
export type ChunkContext = { source: SourceDTO; chunkId: string; around: { id: string; ordinal: number; text: string; page: number | null; section: string | null }[] };
export type History = { events: { id: string; kind: string; detail: string; agentSlug: string | null; createdAt: string }[]; queries: { id: string; origin: "chat" | "studio" | "agent"; agentSlug: string | null; query: string; chunks: number; createdAt: string }[] };

const upload = (path: string, file: File) => {
  const f = new FormData();
  f.append("file", file);
  return apiRequest<SourceDTO>(path, { method: "POST", body: f });
};

export const kbApi = {
  libraries: (q?: string) => apiRequest<LibrarySummary[]>(`${K}/libraries${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  create: (p: { name: string; description: string; objective: string; category: string; projectId: string | null; channelId: string | null }) => apiRequest<LibraryDTO>(`${K}/libraries`, { method: "POST", body: json(p) }),
  library: (id: string) => apiRequest<LibraryDTO>(`${K}/libraries/${id}`),
  update: (id: string, p: Record<string, unknown>) => apiRequest<LibraryDTO>(`${K}/libraries/${id}`, { method: "PATCH", body: json(p) }),
  remove: (id: string) => apiRequest<void>(`${K}/libraries/${id}`, { method: "DELETE" }),
  agents: () => apiRequest<AgentOption[]>(`${K}/agents`),
  setAccess: (id: string, p: { kind: "agent" | "project" | "channel"; ref: string; mode: "read" | "write"; sourceIds: string[] | null }) => apiRequest<LibraryDTO>(`${K}/libraries/${id}/access`, { method: "POST", body: json(p) }),
  removeAccess: (id: string, accessId: string) => apiRequest<LibraryDTO>(`${K}/libraries/${id}/access/${accessId}`, { method: "DELETE" }),
  uploadSource: (id: string, file: File, category: string) => upload(`${K}/libraries/${id}/sources/upload?category=${encodeURIComponent(category)}`, file),
  addUrl: (id: string, p: { url: string; title?: string; category: string }) => apiRequest<SourceDTO>(`${K}/libraries/${id}/sources/url`, { method: "POST", body: json(p) }),
  addText: (id: string, p: { title: string; text: string; kind: "text" | "transcript"; category: string }) => apiRequest<SourceDTO>(`${K}/libraries/${id}/sources/text`, { method: "POST", body: json(p) }),
  addFile: (id: string, fileId: string, category: string) => apiRequest<SourceDTO>(`${K}/libraries/${id}/sources/file`, { method: "POST", body: json({ fileId, category }) }),
  addManual: (id: string, channelId: string) => apiRequest<SourceDTO>(`${K}/libraries/${id}/sources/channel-manual`, { method: "POST", body: json({ channelId }) }),
  addTranscript: (id: string, mediaId: string) => apiRequest<SourceDTO>(`${K}/libraries/${id}/sources/transcript`, { method: "POST", body: json({ mediaId }) }),
  projectFiles: (id: string) => apiRequest<{ fileId: string; name: string; mimeType: string; size: number; project: string }[]>(`${K}/libraries/${id}/project-files`),
  transcripts: () => apiRequest<{ mediaId: string; name: string; segments: number; createdAt: string }[]>(`${K}/transcripts`),
  updateSource: (sid: string, p: { title?: string; category?: string }) => apiRequest<SourceDTO>(`${K}/sources/${sid}`, { method: "PATCH", body: json(p) }),
  replaceSource: (sid: string, p: { text?: string; url?: string; note: string }) => apiRequest<SourceDTO>(`${K}/sources/${sid}/replace`, { method: "POST", body: json(p) }),
  replaceFile: (sid: string, file: File, note: string) => upload(`${K}/sources/${sid}/replace-file?note=${encodeURIComponent(note)}`, file),
  reprocess: (sid: string) => apiRequest<SourceDTO>(`${K}/sources/${sid}/reprocess`, { method: "POST" }),
  removeSource: (sid: string) => apiRequest<void>(`${K}/sources/${sid}`, { method: "DELETE" }),
  versions: (sid: string) => apiRequest<{ version: number; note: string; chars: number; url: string | null; fileId: string | null; createdAt: string }[]>(`${K}/sources/${sid}/versions`),
  sourceText: (sid: string) => apiRequest<{ source: SourceDTO; chunks: { id: string; ordinal: number; text: string; page: number | null; section: string | null }[] }>(`${K}/sources/${sid}/text`),
  search: (id: string, q: string) => apiRequest<CitationDTO[]>(`${K}/libraries/${id}/search?q=${encodeURIComponent(q)}`),
  context: (chunkId: string) => apiRequest<ChunkContext>(`${K}/chunks/${chunkId}/context`),
  conversations: (id: string) => apiRequest<{ id: string; title: string; updatedAt: string }[]>(`${K}/libraries/${id}/conversations`),
  conversation: (cid: string) => apiRequest<Conversation>(`${K}/conversations/${cid}`),
  deleteConversation: (cid: string) => apiRequest<void>(`${K}/conversations/${cid}`, { method: "DELETE" }),
  ask: (id: string, p: { conversationId: string | null; message: string; sourceIds: string[] | null }) => apiRequest<Conversation>(`${K}/libraries/${id}/ask`, { method: "POST", body: json(p) }),
  studio: (id: string, p: { kind: string; sourceIds: string[]; instructions: string }) => apiRequest<NoteDTO>(`${K}/libraries/${id}/studio`, { method: "POST", body: json(p) }),
  notes: (id: string) => apiRequest<NoteDTO[]>(`${K}/libraries/${id}/notes`),
  deleteNote: (nid: string) => apiRequest<void>(`${K}/notes/${nid}`, { method: "DELETE" }),
  history: (id: string) => apiRequest<History>(`${K}/libraries/${id}/history`),
  fileUrl: (fileId: string) => `/api${K}/files/${fileId}`,
  projects: () => apiRequest<{ id: string; name: string }[]>("/workspace/projects"),
  channels: () => apiRequest<{ id: string; name: string }[]>("/channels"),
};

export const useLibraries = (q: string) => useQuery({ queryKey: ["kb", "libraries", q], queryFn: () => kbApi.libraries(q || undefined) });
/** Biblioteca: atualiza a cada 2 s enquanto houver fonte na fila ou em processamento. */
export function useLibrary(id: string) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["kb", "library", id], queryFn: () => kbApi.library(id), refetchInterval: (x) => (x.state.data?.sources.some((s) => s.status === "pending" || s.status === "processing") ? 2_000 : false) });
  const busy = (q.data?.sources ?? []).filter((s) => s.status === "pending" || s.status === "processing").length;
  const prev = useRef(busy);
  useEffect(() => {
    if (busy < prev.current) void qc.invalidateQueries({ queryKey: ["kb", "history", id] });
    prev.current = busy;
  }, [busy, id, qc]);
  return q;
}
export const useAgentOptions = () => useQuery({ queryKey: ["kb", "agents"], queryFn: kbApi.agents });
export const useConversations = (id: string) => useQuery({ queryKey: ["kb", "conversations", id], queryFn: () => kbApi.conversations(id) });
export const useConversation = (cid: string | null) => useQuery({ queryKey: ["kb", "conversation", cid ?? ""], queryFn: () => kbApi.conversation(cid!), enabled: Boolean(cid) });
export const useNotes = (id: string) => useQuery({ queryKey: ["kb", "notes", id], queryFn: () => kbApi.notes(id) });
export const useHistory = (id: string, enabled: boolean) => useQuery({ queryKey: ["kb", "history", id], queryFn: () => kbApi.history(id), enabled });
export const useRefs = () => ({
  projects: useQuery({ queryKey: ["kb", "ref-projects"], queryFn: kbApi.projects }),
  channels: useQuery({ queryKey: ["kb", "ref-channels"], queryFn: kbApi.channels }),
});

export function useKbMutation<Vv, R>(fn: (v: Vv) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      const d = data as unknown as LibraryDTO | undefined;
      if (d && typeof d === "object" && "sources" in d && "access" in d) qc.setQueryData(["kb", "library", d.id], d);
      void qc.invalidateQueries({ queryKey: ["kb"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
  });
}
