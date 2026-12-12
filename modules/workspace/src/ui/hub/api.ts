"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { CalendarItemDTO, EditorialItemDTO, NotificationDTO, Recurrence, WorkEventDTO, WorkStatusDTO, WorkTaskDetailDTO, WorkTaskDTO } from "@seo-master/contracts";
import { qs } from "../api";

const W = "/workspace";
const json = (d: unknown) => JSON.stringify(d);
export type TaskFilters = Partial<{ statusIds: string; priority: string; projectId: string; channelId: string; assigneeId: string; agentSlug: string; teamId: string; kind: string; due: string; from: string; to: string; createdFrom: string; createdTo: string; q: string; sort: string; status: string; includeSubtasks: "0" | "1" }>;
export type TaskWrite = Partial<{ projectId: string | null; title: string; description: string; priority: "high" | "medium" | "low"; startDate: string | null; dueDate: string | null; dueTime: string | null; agentSlug: string | null; conversationId: string | null; fileIds: string[]; statusId: string | null; kind: string; channelId: string | null; assigneeId: string | null; teamId: string | null; parentId: string | null; contentId: string | null; recurrence: Recurrence | null; reminderMinutes: number | null; status: string; progress: number; position: number }>;
export type Dashboard = {
  today: string; timezone: string; counts: { pending: number; inProgress: number; done: number; overdue: number; awaitingApproval: number };
  upcoming: WorkTaskDTO[]; overdue: WorkTaskDTO[]; activeProjects: { id: string; name: string; status: string; dueDate: string | null; tasks: { total: number; done: number } }[];
  production: { count: number; items: EditorialItemDTO[] }; publications: { items: EditorialItemDTO[]; confirmedScheduled: number };
  agentActivity: { id: string; agent: string; title: string; status: string; statusLabel: string; error: string | null; at: string; href: string }[];
  events: CalendarItemDTO[]; notifications: { id: string; kind: string; title: string; body: string; href: string | null; createdAt: string }[];
};
export type Settings = { timezone: string; weekStart: number; notificationChannels: { inApp: boolean; telegram: { configured: boolean; reason: string }; email: { configured: boolean; reason: string } } };
export type Ref = { id: string; name: string };

export const hubApi = {
  dashboard: () => apiRequest<Dashboard>(`${W}/hub`),
  tasks: (f: TaskFilters & { limit?: number; offset?: number }) => apiRequest<{ items: WorkTaskDTO[]; total: number; limit: number; offset: number }>(`${W}/tasks-page${qs(f)}`),
  task: (id: string) => apiRequest<WorkTaskDetailDTO>(`${W}/tasks/${id}`),
  create: (p: TaskWrite) => apiRequest<WorkTaskDetailDTO>(`${W}/tasks`, { method: "POST", body: json(p) }),
  update: (id: string, p: TaskWrite) => apiRequest<WorkTaskDetailDTO>(`${W}/tasks/${id}`, { method: "PATCH", body: json(p) }),
  remove: (id: string) => apiRequest<void>(`${W}/tasks/${id}`, { method: "DELETE" }),
  duplicate: (id: string) => apiRequest<WorkTaskDetailDTO>(`${W}/tasks/${id}/duplicate`, { method: "POST" }),
  delegate: (id: string) => apiRequest<WorkTaskDetailDTO>(`${W}/tasks/${id}/delegate`, { method: "POST" }),
  comment: (id: string, body: string) => apiRequest<WorkTaskDetailDTO>(`${W}/tasks/${id}/comments`, { method: "POST", body: json({ body }) }),
  editComment: (cid: string, body: string) => apiRequest<WorkTaskDetailDTO>(`${W}/task-comments/${cid}`, { method: "PATCH", body: json({ body }) }),
  deleteComment: (cid: string) => apiRequest<WorkTaskDetailDTO>(`${W}/task-comments/${cid}`, { method: "DELETE" }),
  statuses: () => apiRequest<WorkStatusDTO[]>(`${W}/statuses`),
  createStatus: (p: { label: string; category: string; color: string }) => apiRequest<WorkStatusDTO[]>(`${W}/statuses`, { method: "POST", body: json(p) }),
  updateStatus: (id: string, p: { label?: string; color?: string; category?: string }) => apiRequest<WorkStatusDTO[]>(`${W}/statuses/${id}`, { method: "PATCH", body: json(p) }),
  orderStatuses: (ids: string[]) => apiRequest<WorkStatusDTO[]>(`${W}/statuses/order`, { method: "POST", body: json({ ids }) }),
  removeStatus: (id: string, moveTo: string) => apiRequest<WorkStatusDTO[]>(`${W}/statuses/${id}/remove`, { method: "POST", body: json({ moveTo }) }),
  settings: () => apiRequest<Settings>(`${W}/settings`),
  updateSettings: (p: { timezone?: string; weekStart?: number }) => apiRequest<Settings>(`${W}/settings`, { method: "PATCH", body: json(p) }),
  calendar: (q: { from: string; to: string; projectId?: string; channelId?: string; kinds?: string }) => apiRequest<CalendarItemDTO[]>(`${W}/calendar${qs(q)}`),
  event: (id: string) => apiRequest<WorkEventDTO>(`${W}/events/${id}`),
  createEvent: (p: Record<string, unknown>) => apiRequest<WorkEventDTO>(`${W}/events`, { method: "POST", body: json(p) }),
  updateEvent: (id: string, p: Record<string, unknown>) => apiRequest<WorkEventDTO>(`${W}/events/${id}`, { method: "PATCH", body: json(p) }),
  removeEvent: (id: string, occurrence?: string) => apiRequest<void>(`${W}/events/${id}${qs({ occurrence })}`, { method: "DELETE" }),
  editorial: (q: { channelId?: string; q?: string }) => apiRequest<EditorialItemDTO[]>(`${W}/editorial${qs(q)}`),
  createEditorial: (p: Record<string, unknown>) => apiRequest<EditorialItemDTO>(`${W}/editorial`, { method: "POST", body: json(p) }),
  updateEditorial: (id: string, p: Record<string, unknown>) => apiRequest<EditorialItemDTO>(`${W}/editorial/${id}`, { method: "PATCH", body: json(p) }),
  removeEditorial: (id: string) => apiRequest<void>(`${W}/editorial/${id}`, { method: "DELETE" }),
  verifyEditorial: (id: string) => apiRequest<EditorialItemDTO>(`${W}/editorial/${id}/verify`, { method: "POST" }),
  notifications: (q: { unread?: "1"; kind?: string; category?: string; limit?: number; offset?: number }) => apiRequest<NotificationDTO[]>(`${W}/notifications${qs(q)}`),
  markRead: (p: { ids?: string[]; all?: boolean }) => apiRequest<void>(`${W}/notifications/read`, { method: "POST", body: json(p) }),
  search: (q: string) => apiRequest<{ tasks: { id: string; title: string; dueDate: string | null; status: string; href: string }[]; events: { id: string; title: string; startAt: string; href: string }[]; contents: { id: string; title: string; plannedDate: string | null; stage: string; href: string }[] }>(`${W}/hub/search${qs({ q })}`),
  members: () => apiRequest<{ id: string; name: string; role: string; me: boolean }[]>(`${W}/members`),
  assignable: (projectId?: string) => apiRequest<{ slug: string; name: string; role: string }[]>(`${W}/assignable${qs({ projectId })}`),
  propose: (p: { taskIds?: string[]; projectId?: string }) => apiRequest<{ notes: string; proposals: { taskId: string; title: string; agentSlug: string | null; agentName: string | null; reason: string }[] }>(`${W}/distribution/propose`, { method: "POST", body: json(p) }),
  apply: (p: { assignments: { taskId: string; agentSlug: string }[]; delegate: boolean }) => apiRequest<{ applied: number; errors: { taskId: string; message: string }[] }>(`${W}/distribution/apply`, { method: "POST", body: json(p) }),
  approveCore: (coreId: string) => apiRequest<unknown>(`/core/tasks/${coreId}/approve`, { method: "POST" }),
  changesCore: (coreId: string, feedback: string) => apiRequest<unknown>(`/core/tasks/${coreId}/request-changes`, { method: "POST", body: json({ feedback }) }),
  cancelCore: (coreId: string) => apiRequest<unknown>(`/core/tasks/${coreId}/cancel`, { method: "POST" }),
  projects: () => apiRequest<{ id: string; name: string }[]>(`${W}/projects`),
  channels: () => apiRequest<{ id: string; name: string }[]>("/channels"),
  teams: () => apiRequest<{ id: string; name: string }[]>("/teams"),
  uploadAttachment: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<{ id: string; name: string }>("/files", { method: "POST", body: form });
  },
};

export const useStatuses = () => useQuery({ queryKey: ["hub", "statuses"], queryFn: hubApi.statuses });
export const useSettings = () => useQuery({ queryKey: ["hub", "settings"], queryFn: hubApi.settings });
export const useTasks = (f: TaskFilters, limit = 200) => useQuery({ queryKey: ["hub", "tasks", f, limit], queryFn: () => hubApi.tasks({ ...f, limit }), placeholderData: keepPreviousData });
export const useTask = (id: string | null) => useQuery({ queryKey: ["hub", "task", id], queryFn: () => hubApi.task(id!), enabled: Boolean(id), refetchInterval: (q) => (q.state.data?.execution && ["running", "queued", "waiting"].includes(q.state.data.execution.status) ? 2_000 : false) });
export const useRefs = () => ({
  projects: useQuery({ queryKey: ["hub", "ref", "projects"], queryFn: hubApi.projects }),
  channels: useQuery({ queryKey: ["hub", "ref", "channels"], queryFn: hubApi.channels }),
  members: useQuery({ queryKey: ["hub", "ref", "members"], queryFn: hubApi.members }),
  teams: useQuery({ queryKey: ["hub", "ref", "teams"], queryFn: hubApi.teams }),
  agents: useQuery({ queryKey: ["hub", "ref", "agents"], queryFn: () => hubApi.assignable() }),
});
/** Qualquer escrita invalida a central e as telas do Bloco 20 (mesmos dados em todas as visualizações). */
export function useHubMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      const d = data as unknown as WorkTaskDetailDTO | undefined;
      if (d && typeof d === "object" && "subtaskList" in d) qc.setQueryData(["hub", "task", d.id], d);
      void qc.invalidateQueries({ queryKey: ["hub"] });
      void qc.invalidateQueries({ queryKey: ["ws"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
  });
}

/* ---------------- Datas ---------------- */
export const dmy = (d: string | null | undefined) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const monthGrid = (month: string, weekStart = 1) => {
  const first = `${month}-01`;
  const start = addDays(first, -((weekdayOf(first) - weekStart + 7) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
};
export const fmtTimeIn = (iso: string, tz: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
/** Data/hora locais (no fuso do workspace) → ISO com deslocamento. */
export function localToIso(day: string, time: string, tz: string) {
  const guess = Date.parse(`${day}T${time}:00Z`);
  const off = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour === "24" ? "00" : p.hour}:${p.minute}:00Z`) - Math.floor(t / 60_000) * 60_000;
  };
  let t = guess - off(guess);
  t = guess - off(t);
  return new Date(t).toISOString();
}
export const PRIORITY_LABEL = { high: "Alta", medium: "Média", low: "Baixa" } as const;
export const PRIORITY_COLOR = { high: "#d71920", medium: "#d9a23a", low: "#8f8f8f" } as const;
