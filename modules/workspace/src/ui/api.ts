"use client";
import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type {
  AttachmentDTO, CalendarItemDTO, ChannelDTO, ConversationAgentDTO, ConversationDTO, ConversationSummaryDTO, FileVersionDTO, ModelInfoDTO,
  NotificationDTO, ProjectDetailDTO, ProjectFileDTO, ProjectInput, ProjectPreferences, ProjectSummaryDTO, SearchResultsDTO, SigmaProjectAnalysisDTO,
  ProjectDraftOutput, WorkTaskDTO, WorkspaceActivityDTO, WorkspaceHomeDTO,
} from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
export const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return p.length ? `?${new URLSearchParams(p.map(([k, v]) => [k, String(v)])).toString()}` : "";
};
const W = "/workspace";

export type ProjectFilters = { q?: string; channelId?: string; category?: string; tag?: string; agentSlug?: string; archived?: "only" | "include" | "exclude"; sort?: "updated" | "recent" | "name" | "due" };
export type ConversationFilters = { q?: string; projectId?: string; scope?: "all" | "none" | "project"; archived?: "only" | "include" | "exclude" };
export type NewConversation = { text: string; attachmentIds: string[]; agentSlug: string; model: string | null; participants: string[]; projectId: string | null };
export type TaskInput = { projectId: string | null; title: string; description: string; priority: "high" | "medium" | "low"; dueDate: string | null; dueTime: string | null; agentSlug: string | null; conversationId: string | null; fileIds: string[] };
export type ProjectPatch = Partial<ProjectInput> & { preferences?: ProjectPreferences };

export const wsApi = {
  home: () => apiRequest<WorkspaceHomeDTO>(`${W}/home`),
  models: () => apiRequest<ModelInfoDTO[]>("/studio/models"),
  agents: (projectId?: string | null) => apiRequest<ConversationAgentDTO[]>(`${W}/agents${qs({ projectId })}`),
  // Projetos
  projects: (f: ProjectFilters) => apiRequest<ProjectSummaryDTO[]>(`${W}/projects${qs(f)}`),
  project: (id: string, open = false) => apiRequest<ProjectDetailDTO>(`${W}/projects/${id}${open ? "?open=1" : ""}`),
  createProject: (p: ProjectInput) => apiRequest<ProjectDetailDTO>(`${W}/projects`, { method: "POST", body: json(p) }),
  updateProject: (id: string, p: ProjectPatch) => apiRequest<ProjectDetailDTO>(`${W}/projects/${id}`, { method: "PATCH", body: json(p) }),
  duplicate: (id: string) => apiRequest<ProjectDetailDTO>(`${W}/projects/${id}/duplicate`, { method: "POST" }),
  archive: (id: string, archived: boolean) => apiRequest<ProjectDetailDTO>(`${W}/projects/${id}/archive`, { method: "POST", body: json({ archived }) }),
  removeProject: (id: string, confirmName: string) => apiRequest<void>(`${W}/projects/${id}/delete`, { method: "POST", body: json({ confirmName }) }),
  history: (id: string | null, before?: number) => apiRequest<(WorkspaceActivityDTO & { seq: number })[]>(id ? `${W}/projects/${id}/history${qs({ before })}` : `${W}/activity${qs({ before })}`),
  authorize: (id: string, hireId: string) => apiRequest<ProjectDetailDTO>(`${W}/projects/${id}/agents`, { method: "POST", body: json({ hireId }) }),
  deauthorize: (id: string, hireId: string) => apiRequest<ProjectDetailDTO>(`${W}/projects/${id}/agents/${hireId}`, { method: "DELETE" }),
  attachTeam: (id: string, teamId: string) => apiRequest<ProjectDetailDTO>(`${W}/projects/${id}/teams`, { method: "POST", body: json({ teamId }) }),
  detachTeam: (id: string, teamId: string) => apiRequest<ProjectDetailDTO>(`${W}/projects/${id}/teams/${teamId}`, { method: "DELETE" }),
  analysis: (id: string) => apiRequest<SigmaProjectAnalysisDTO | null>(`${W}/projects/${id}/analysis`),
  analyze: (id: string) => apiRequest<SigmaProjectAnalysisDTO>(`${W}/projects/${id}/analysis`, { method: "POST" }),
  // Canais
  channels: () => apiRequest<ChannelDTO[]>(`${W}/channels`),
  createChannel: (c: { name: string; handle: string | null }) => apiRequest<ChannelDTO[]>(`${W}/channels`, { method: "POST", body: json(c) }),
  removeChannel: (id: string) => apiRequest<ChannelDTO[]>(`${W}/channels/${id}`, { method: "DELETE" }),
  // Arquivos
  files: (id: string, f: { q?: string; category?: string }) => apiRequest<ProjectFileDTO[]>(`${W}/projects/${id}/files${qs(f)}`),
  upload: (id: string, file: File, opts: { category?: string; shared?: boolean }) => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<ProjectFileDTO>(`${W}/projects/${id}/files${qs({ category: opts.category, shared: opts.shared === undefined ? undefined : opts.shared ? "1" : "0" })}`, { method: "POST", body: form });
  },
  newVersion: (id: string, linkId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<ProjectFileDTO>(`${W}/projects/${id}/files/${linkId}/versions`, { method: "POST", body: form });
  },
  versions: (id: string, linkId: string) => apiRequest<FileVersionDTO[]>(`${W}/projects/${id}/files/${linkId}/versions`),
  updateFile: (id: string, linkId: string, p: { name?: string; category?: string; sharedWithAgents?: boolean }) => apiRequest<ProjectFileDTO>(`${W}/projects/${id}/files/${linkId}`, { method: "PATCH", body: json(p) }),
  removeFile: (id: string, linkId: string) => apiRequest<void>(`${W}/projects/${id}/files/${linkId}`, { method: "DELETE" }),
  fileUrl: (fileId: string, download = false) => `/api${W}/files/${fileId}/content${download ? "?download=1" : ""}`,
  uploadAttachment: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<AttachmentDTO>("/files", { method: "POST", body: form });
  },
  // Conversas
  conversations: (f: ConversationFilters) => apiRequest<ConversationSummaryDTO[]>(`${W}/conversations${qs(f)}`),
  conversation: (id: string, before?: number) => apiRequest<ConversationDTO>(`${W}/conversations/${id}${qs({ before })}`),
  createConversation: (c: NewConversation) => apiRequest<ConversationDTO>(`${W}/conversations`, { method: "POST", body: json(c) }),
  send: (id: string, m: { text: string; attachmentIds: string[]; respondAs?: string }) => apiRequest<ConversationDTO>(`${W}/conversations/${id}/messages`, { method: "POST", body: json(m) }),
  stop: (id: string) => apiRequest<ConversationDTO>(`${W}/conversations/${id}/stop`, { method: "POST" }),
  continueReply: (id: string) => apiRequest<ConversationDTO>(`${W}/conversations/${id}/continue`, { method: "POST" }),
  retry: (id: string, messageId: string) => apiRequest<ConversationDTO>(`${W}/conversations/${id}/messages/${messageId}/retry`, { method: "POST" }),
  updateConversation: (id: string, p: { title?: string; archived?: boolean; model?: string | null; agentSlug?: string }) => apiRequest<ConversationDTO>(`${W}/conversations/${id}`, { method: "PATCH", body: json(p) }),
  addParticipant: (id: string, p: { agentSlug?: string; teamId?: string }) => apiRequest<ConversationDTO>(`${W}/conversations/${id}/participants`, { method: "POST", body: json(p) }),
  removeParticipant: (id: string, slug: string) => apiRequest<ConversationDTO>(`${W}/conversations/${id}/participants/${slug}`, { method: "DELETE" }),
  link: (id: string, p: { projectId: string; authorizeAgents: boolean; summarize: boolean }) => apiRequest<{ conversation: ConversationDTO; summary: string | null; summaryError: string | null }>(`${W}/conversations/${id}/link`, { method: "POST", body: json(p) }),
  unlink: (id: string) => apiRequest<ConversationDTO>(`${W}/conversations/${id}/unlink`, { method: "POST" }),
  draftProject: (id: string) => apiRequest<ProjectDraftOutput>(`${W}/conversations/${id}/draft-project`, { method: "POST" }),
  convert: (id: string, p: ProjectInput & { summarize: boolean }) => apiRequest<{ projectId: string; conversation: ConversationDTO; summary: string | null; summaryError: string | null }>(`${W}/conversations/${id}/convert`, { method: "POST", body: json(p) }),
  // Tarefas e agenda
  tasks: (f: { projectId?: string; status?: "open" | "done" | "all" }) => apiRequest<WorkTaskDTO[]>(`${W}/tasks${qs(f)}`),
  createTask: (t: TaskInput) => apiRequest<WorkTaskDTO>(`${W}/tasks`, { method: "POST", body: json(t) }),
  updateTask: (id: string, p: Partial<Omit<TaskInput, "projectId">> & { status?: WorkTaskDTO["status"]; progress?: number }) => apiRequest<WorkTaskDTO>(`${W}/tasks/${id}`, { method: "PATCH", body: json(p) }),
  removeTask: (id: string) => apiRequest<void>(`${W}/tasks/${id}`, { method: "DELETE" }),
  delegate: (id: string) => apiRequest<WorkTaskDTO>(`${W}/tasks/${id}/delegate`, { method: "POST" }),
  approveCoreTask: (coreTaskId: string) => apiRequest<unknown>(`/core/tasks/${coreTaskId}/approve`, { method: "POST" }),
  calendar: (from: string, to: string, projectId?: string) => apiRequest<CalendarItemDTO[]>(`${W}/calendar${qs({ from, to, projectId })}`),
  // Notificações e busca
  notifications: (q: { unread?: "1"; category?: string; limit?: number } = {}) => apiRequest<NotificationDTO[]>(`${W}/notifications${qs(q)}`),
  unread: () => apiRequest<{ unread: number }>(`${W}/notifications/count`),
  markRead: (p: { ids?: string[]; all?: boolean }) => apiRequest<void>(`${W}/notifications/read`, { method: "POST", body: json(p) }),
  search: (p: { q: string; type?: string; channelId?: string; agentSlug?: string; category?: string; from?: string; to?: string }) => apiRequest<SearchResultsDTO>(`${W}/search${qs(p)}`),
  teams: () => apiRequest<{ id: string; name: string; status: string; members: { agentSlug: string }[] }[]>("/teams"),
};

export const wsKeys = {
  all: ["workspace"] as const,
  conversation: (id: string) => ["workspace", "conversation", id] as const,
  project: (id: string) => ["workspace", "project", id] as const,
};

export const useHome = () => useQuery({ queryKey: ["workspace", "home"], queryFn: wsApi.home });
export const useModels = () => useQuery({ queryKey: ["workspace", "models"], queryFn: wsApi.models, staleTime: 300_000 });
export const useAgentOptions = (projectId?: string | null) => useQuery({ queryKey: ["workspace", "agents", projectId ?? ""], queryFn: () => wsApi.agents(projectId) });
export const useProjects = (f: ProjectFilters) => useQuery({ queryKey: ["workspace", "projects", f], queryFn: () => wsApi.projects(f), placeholderData: keepPreviousData });
export const useProject = (id: string) => useQuery({ queryKey: wsKeys.project(id), queryFn: () => wsApi.project(id, true), enabled: Boolean(id) });
export const useChannels = () => useQuery({ queryKey: ["workspace", "channels"], queryFn: wsApi.channels });
export const useConversations = (f: ConversationFilters) => useQuery({ queryKey: ["workspace", "conversations", f], queryFn: () => wsApi.conversations(f), placeholderData: keepPreviousData });
/** Enquanto houver geração em andamento, atualiza a cada segundo (estado real do servidor). */
export const useConversation = (id?: string | null) =>
  useQuery({ queryKey: wsKeys.conversation(id ?? ""), queryFn: () => wsApi.conversation(id!), enabled: Boolean(id), refetchInterval: (q) => (q.state.data?.messages.some((m) => m.status === "generating") ? 1_000 : false) });
export const useFiles = (id: string, f: { q?: string; category?: string }) => useQuery({ queryKey: ["workspace", "files", id, f], queryFn: () => wsApi.files(id, f), placeholderData: keepPreviousData });
export const useTasks = (f: { projectId?: string; status?: "open" | "done" | "all" }) =>
  useQuery({ queryKey: ["workspace", "tasks", f], queryFn: () => wsApi.tasks(f), refetchInterval: (q) => (q.state.data?.some((t) => t.coreTask && ["queued", "running", "waiting"].includes(t.coreTask.status)) ? 2_000 : false) });
export const useCalendar = (from: string, to: string, projectId?: string) => useQuery({ queryKey: ["workspace", "calendar", from, to, projectId ?? ""], queryFn: () => wsApi.calendar(from, to, projectId), placeholderData: keepPreviousData });
export const useHistory = (id: string | null) => useQuery({ queryKey: ["workspace", "history", id ?? ""], queryFn: () => wsApi.history(id) });
export const useAnalysis = (id: string) => useQuery({ queryKey: ["workspace", "analysis", id], queryFn: () => wsApi.analysis(id) });
export const useNotifications = (enabled: boolean) => useQuery({ queryKey: ["workspace", "notifications"], queryFn: () => wsApi.notifications(), enabled });
export const useUnread = () => useQuery({ queryKey: ["workspace", "unread"], queryFn: wsApi.unread, refetchInterval: 20_000, refetchOnWindowFocus: true });
export const useTeamsList = () => useQuery({ queryKey: ["workspace", "teams"], queryFn: wsApi.teams });

/** Mutações do workspace invalidam projetos, conversas, tarefas e o painel (estado sempre do servidor). */
export function useWsMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["workspace"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
      void qc.invalidateQueries({ queryKey: ["sigma"] });
    },
  });
}
