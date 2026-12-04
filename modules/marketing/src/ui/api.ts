"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type {
  AdminSummaryDTO, CreateMktAnalysis, CreateMktCost, GrantAdminInput, MktActionDTO, MktAdminDTO, MktAnalysisDTO, MktAuditDTO, MktBehaviorDTO, MktCampaignContent, MktCampaignDTO,
  MktCompetitorAnalysisDTO, MktCompetitorDTO, MktConversationDTO, MktCostDTO, MktFinancialDTO, MktMessageDTO, MktOverviewDTO, MktPeriodInput, MktReportDTO, MktRecommendationDTO, MktSettings,
  MktUnit, SessionDTO, UpdateMktSettings,
} from "@seo-master/contracts";

const M = "/marketing";
const j = (b: unknown) => ({ body: JSON.stringify(b) });
const qs = (p: MktPeriodInput) => new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][]).toString();

export const mktApi = {
  summary: () => apiRequest<AdminSummaryDTO>("/admin/summary"),
  decisions: () => apiRequest<AdminSummaryDTO["decisions"]>("/admin/decisions"),
  audit: (before?: string) => apiRequest<MktAuditDTO[]>(`/admin/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`),
  admins: () => apiRequest<MktAdminDTO[]>("/admin/admins"),
  grant: (i: GrantAdminInput) => apiRequest<{ ok: boolean }>("/admin/admins", { method: "POST", ...j(i) }),
  revoke: (userId: string) => apiRequest<void>(`/admin/admins/${userId}`, { method: "DELETE" }),

  overview: (p: MktPeriodInput) => apiRequest<MktOverviewDTO>(`${M}/overview?${qs(p)}`),
  behavior: (p: MktPeriodInput) => apiRequest<MktBehaviorDTO>(`${M}/behavior?${qs(p)}`),
  financial: (p: MktPeriodInput) => apiRequest<MktFinancialDTO>(`${M}/financial?${qs(p)}`),

  settings: () => apiRequest<MktSettings>(`${M}/settings`),
  updateSettings: (p: UpdateMktSettings) => apiRequest<MktSettings>(`${M}/settings`, { method: "PATCH", ...j(p) }),
  costs: () => apiRequest<MktCostDTO[]>(`${M}/costs`),
  addCost: (c: CreateMktCost) => apiRequest<{ id: string }>(`${M}/costs`, { method: "POST", ...j(c) }),
  removeCost: (id: string) => apiRequest<void>(`${M}/costs/${id}`, { method: "DELETE" }),
  memory: () => apiRequest<{ id: string; content: string; createdAt: string }[]>(`${M}/memory`),
  forget: (id: string) => apiRequest<void>(`${M}/memory/${id}`, { method: "DELETE" }),

  conversations: () => apiRequest<MktConversationDTO[]>(`${M}/conversations`),
  createConversation: () => apiRequest<{ id: string }>(`${M}/conversations`, { method: "POST" }),
  renameConversation: (id: string, title: string) => apiRequest<void>(`${M}/conversations/${id}`, { method: "PATCH", ...j({ title }) }),
  archiveConversation: (id: string) => apiRequest<void>(`${M}/conversations/${id}`, { method: "DELETE" }),
  messages: (id: string) => apiRequest<MktMessageDTO[]>(`${M}/conversations/${id}/messages`),
  send: (id: string, content: string) => apiRequest<{ id: string }>(`${M}/conversations/${id}/messages`, { method: "POST", ...j({ content }) }),

  analyses: () => apiRequest<MktAnalysisDTO[]>(`${M}/analyses`),
  analysis: (id: string) => apiRequest<MktAnalysisDTO>(`${M}/analyses/${id}`),
  createAnalysis: (i: Partial<CreateMktAnalysis> & { kind: CreateMktAnalysis["kind"] }) => apiRequest<{ id: string }>(`${M}/analyses`, { method: "POST", ...j(i) }),
  recommendations: (status?: string) => apiRequest<MktRecommendationDTO[]>(`${M}/recommendations${status ? `?status=${status}` : ""}`),
  decideRecommendation: (id: string, status: MktRecommendationDTO["status"], note = "") => apiRequest<void>(`${M}/recommendations/${id}/decision`, { method: "POST", ...j({ status, note }) }),
  actions: (status?: string) => apiRequest<MktActionDTO[]>(`${M}/actions${status ? `?status=${status}` : ""}`),
  decideAction: (id: string, decision: "approved" | "rejected", note = "") => apiRequest<void>(`${M}/actions/${id}/decision`, { method: "POST", ...j({ decision, note }) }),
  cancelAction: (id: string) => apiRequest<void>(`${M}/actions/${id}/cancel`, { method: "POST" }),

  campaigns: () => apiRequest<MktCampaignDTO[]>(`${M}/campaigns`),
  campaign: (id: string) => apiRequest<MktCampaignDTO>(`${M}/campaigns/${id}`),
  createCampaign: (i: { name: string; objective: string; audience: string; channels: string; generate: boolean }) => apiRequest<{ id: string }>(`${M}/campaigns`, { method: "POST", ...j(i) }),
  updateCampaign: (id: string, p: { name?: string; status?: MktCampaignDTO["status"] }) => apiRequest<void>(`${M}/campaigns/${id}`, { method: "PATCH", ...j(p) }),
  saveVersion: (id: string, content: MktCampaignContent, note: string) => apiRequest<{ version: number }>(`${M}/campaigns/${id}/versions`, { method: "POST", ...j({ content, note }) }),
  restoreVersion: (id: string, version: number) => apiRequest<{ version: number }>(`${M}/campaigns/${id}/restore`, { method: "POST", ...j({ version }) }),
  reviseCampaign: (id: string, instructions: string) => apiRequest<void>(`${M}/campaigns/${id}/revise`, { method: "POST", ...j({ instructions }) }),
  addResult: (id: string, r: { date: string; metric: string; value: number; source: string; note: string }) => apiRequest<void>(`${M}/campaigns/${id}/results`, { method: "POST", ...j(r) }),
  removeResult: (id: string, resultId: string) => apiRequest<void>(`${M}/campaigns/${id}/results/${resultId}`, { method: "DELETE" }),
  launch: (id: string, kind: "send_campaign" | "publish_content", details: string) => apiRequest<{ actionId: string }>(`${M}/campaigns/${id}/launch`, { method: "POST", ...j({ kind, details }) }),

  competitors: () => apiRequest<MktCompetitorDTO[]>(`${M}/competitors`),
  addCompetitor: (i: { name: string; website: string; urls: string[]; notes: string }) => apiRequest<{ id: string }>(`${M}/competitors`, { method: "POST", ...j(i) }),
  removeCompetitor: (id: string) => apiRequest<void>(`${M}/competitors/${id}`, { method: "DELETE" }),
  research: (id: string) => apiRequest<{ id: string }>(`${M}/competitors/${id}/research`, { method: "POST" }),
  competitorHistory: (id: string) => apiRequest<MktCompetitorAnalysisDTO[]>(`${M}/competitors/${id}/history`),

  reports: () => apiRequest<MktReportDTO[]>(`${M}/reports`),
  report: (id: string) => apiRequest<MktReportDTO>(`${M}/reports/${id}`),
  createReport: (i: { kind: MktReportDTO["kind"]; from?: string; to?: string }) => apiRequest<{ id: string | null }>(`${M}/reports`, { method: "POST", ...j(i) }),
  exportUrl: (id: string, format: "md" | "csv") => `/api${M}/reports/${id}/export?format=${format}`,
};

/** Sessão (para saber se é administrador e quais permissões tem). */
export const useSession = () =>
  useQuery({
    queryKey: ["session"],
    queryFn: async (): Promise<SessionDTO> => {
      const r = await fetch("/api/session");
      if (!r.ok) throw new Error("Sessão indisponível");
      return r.json();
    },
    staleTime: 60_000,
  });

/** Campanhas têm `status` (rascunho, pronta…) e `generating`; análises e relatórios usam `status: "running"`. */
const running = (s: { status: string } | { generating: boolean } | undefined) => !!s && ("generating" in s ? s.generating : s.status === "running");
export const useMkt = <T,>(key: unknown[], fn: () => Promise<T>, opts: { enabled?: boolean; poll?: (d: T | undefined) => boolean } = {}) =>
  useQuery({ queryKey: ["mkt", ...key], queryFn: fn, enabled: opts.enabled ?? true, refetchInterval: (q) => (opts.poll?.(q.state.data as T | undefined) ? 2_000 : false) });
export const pollList = <T extends { status: string } | { generating: boolean }>(d: T[] | undefined) => !!d?.some(running);
export const pollOne = <T extends { status: string } | { generating: boolean }>(d: T | undefined) => running(d);

/** Mutação que invalida tudo do Marketing AI ao concluir. */
export function useMktMutation<A, R>(fn: (a: A) => Promise<R>, onDone?: (r: R) => void) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ["mkt"] }); onDone?.(r); } });
}

/* ---------------- Formatação ---------------- */

export const nf = (n: number, max = 1) => n.toLocaleString("pt-BR", { maximumFractionDigits: max });
export const money = (n: number | null | undefined, currency: string) => (n === null || n === undefined ? "—" : n.toLocaleString("pt-BR", { style: "currency", currency }));
export const usd = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `US$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 4 : 2 })}`);
export const fmtUnit = (v: number | null, unit: MktUnit, currency: string) =>
  v === null ? "—" : unit === "percent" ? `${nf(v)}%` : unit === "usd" ? usd(v) : unit === "money" ? money(v, currency) : nf(v, 0);
export const pct = (p: number | null) => (p === null ? "sem comparação" : `${p >= 0 ? "+" : ""}${nf(p)}%`);
export const dt = (s: string) => new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString("pt-BR");
export const dtt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
