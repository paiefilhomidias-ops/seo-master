"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type {
  ApprovalDecision, AutoApprovalDTO, AutoAuditDTO, AutoAutomationDTO, AutoCatalogDTO, AutoDeviceDTO, AutoExecutionDTO, AutoOverviewDTO, AutoPolicyDTO, AutoStatus,
  CreateAutoExecution, RunAutomationInput, UpdateAutoPolicy,
} from "@seo-master/contracts";

const A = "/automation";
const j = (b: unknown) => ({ body: JSON.stringify(b) });
export const qs = (o: Record<string, string | undefined | null | boolean>) => {
  const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false).map(([k, v]) => [k, String(v)]));
  const s = p.toString();
  return s ? `?${s}` : "";
};
export type ExecFilters = { status?: string; agent?: string; projectId?: string; app?: string; from?: string; to?: string; active?: boolean; taskId?: string };

export const autoApi = {
  overview: () => apiRequest<AutoOverviewDTO>(`${A}/overview`),
  catalog: () => apiRequest<AutoCatalogDTO>(`${A}/catalog`),
  policy: () => apiRequest<AutoPolicyDTO>(`${A}/policy`),
  updatePolicy: (p: UpdateAutoPolicy) => apiRequest<AutoPolicyDTO>(`${A}/policy`, { method: "PUT", ...j(p) }),
  devices: () => apiRequest<AutoDeviceDTO[]>(`${A}/devices`),
  pairCode: (kind: "desktop" | "browser") => apiRequest<{ code: string; expiresAt: string }>(`${A}/pair-codes`, { method: "POST", ...j({ kind }) }),
  revoke: (id: string) => apiRequest<void>(`${A}/devices/${id}`, { method: "DELETE" }),
  executions: (f: ExecFilters = {}) => apiRequest<AutoExecutionDTO[]>(`${A}/executions${qs(f)}`),
  execution: (id: string) => apiRequest<AutoExecutionDTO>(`${A}/executions/${id}`),
  create: (i: CreateAutoExecution) => apiRequest<{ id: string; reused: boolean }>(`${A}/executions`, { method: "POST", ...j(i) }),
  control: (id: string, action: "pause" | "resume" | "cancel") => apiRequest<void>(`${A}/executions/${id}/${action}`, { method: "POST" }),
  save: (id: string, name: string, description: string) => apiRequest<{ id: string }>(`${A}/executions/${id}/save`, { method: "POST", ...j({ name, description }) }),
  approvals: (status?: string) => apiRequest<AutoApprovalDTO[]>(`${A}/approvals${qs({ status })}`),
  decide: (id: string, d: ApprovalDecision) => apiRequest<void>(`${A}/approvals/${id}/decision`, { method: "POST", ...j(d) }),
  automations: () => apiRequest<AutoAutomationDTO[]>(`${A}/automations`),
  run: (id: string, i: RunAutomationInput) => apiRequest<{ id: string; reused: boolean }>(`${A}/automations/${id}/run`, { method: "POST", ...j(i) }),
  removeAutomation: (id: string) => apiRequest<void>(`${A}/automations/${id}`, { method: "DELETE" }),
  audit: (f: ExecFilters & { before?: string; executionId?: string } = {}) => apiRequest<AutoAuditDTO[]>(`${A}/audit${qs(f)}`),
  projects: () => apiRequest<{ id: string; name: string }[]>("/workspace/projects"),
  tasks: (projectId?: string) => apiRequest<{ id: string; title: string; projectId?: string | null; project?: { id: string } | null }[]>(`/workspace/tasks${qs({ projectId, status: "open" })}`),
};

export const ACTIVE: AutoStatus[] = ["planning", "queued", "awaiting_approval", "running", "paused"];
const polling = (d: unknown) => {
  const list = Array.isArray(d) ? (d as { status: AutoStatus }[]) : d && typeof d === "object" && "status" in d ? [d as { status: AutoStatus }] : d && typeof d === "object" && "recent" in d ? (d as AutoOverviewDTO).recent : [];
  return list.some((x) => ["planning", "queued", "running"].includes(x.status));
};
export const useAuto = <T,>(key: unknown[], fn: () => Promise<T>, opts: { enabled?: boolean; poll?: boolean | number } = {}) =>
  useQuery({ queryKey: ["auto", ...key], queryFn: fn, enabled: opts.enabled ?? true, refetchInterval: (q) => (typeof opts.poll === "number" ? opts.poll : opts.poll && polling(q.state.data) ? 2_000 : false) });

export function useAutoMutation<A, R>(fn: (a: A) => Promise<R>, onDone?: (r: R) => void) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ["auto"] }); onDone?.(r); } });
}

export const dtt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
