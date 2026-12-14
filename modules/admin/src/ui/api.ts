"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError, apiRequest } from "@seo-master/ui";
import type {
  AdminAgentsDTO, AdminAuditDTO, AdminFinanceDTO, AdminOverviewDTO, AdminRole, AdminRunDTO, AdminUserDetailDTO, AdminUserRowDTO, BackupDTO, IncidentDTO,
  IntegrationDTO, MktAdminDTO, MktPermission, PlatformSettings, RecoveryDTO, RecoveryRunDTO, SecurityEventDTO, SessionDTO,
} from "@seo-master/contracts";

const j = (b: unknown) => ({ body: JSON.stringify(b) });
const qs = (o: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== "") as [string, string][]).toString();

export type Levels = {
  me: { role: AdminRole; principal: boolean; permissions: Record<MktPermission, boolean> };
  levels: { role: AdminRole; label: string; rank: number; description: string; defaults: MktPermission[] }[];
  permissions: Record<MktPermission, { label: string; description: string }>;
};
export type UsersPage = { total: number; page: number; pageSize: number; items: AdminUserRowDTO[] };
export type Subscriptions = {
  paymentsConfigured: boolean;
  subscriptions: { id: string; status: string; provider: string; plan: string; workspace: string; owner: string; periodStart: string | null; periodEnd: string | null; cancelAtPeriodEnd: boolean; createdAt: string | null }[];
  payments: { id: string; kind: string; status: string; amountCents: number; currency: string; description: string; createdAt: string | null; paidAt: string | null; invoiceNumber: string | null; failureReason: string | null; user: string | null }[];
};
export type SettingsView = { settings: PlatformSettings; version: number; modules: { slug: string; label: string }[]; agents: { slug: string; name: string }[] };
export type SettingsVersion = { version: number; at: string; by: string; reason: string; restoredFrom: number | null; data: PlatformSettings };
export type CheckResult = { state: string; detail: string; error: string | null; latencyMs: number | null };

export const adminApi = {
  levels: () => apiRequest<Levels>("/admin/levels"),
  overview: (days = 30) => apiRequest<AdminOverviewDTO>(`/admin/overview?days=${days}`),
  users: (q: { q?: string; status?: string; plan?: string; page?: number }) => apiRequest<UsersPage>(`/admin/users?${qs(q)}`),
  user: (id: string) => apiRequest<AdminUserDetailDTO>(`/admin/users/${id}`),
  suspend: (id: string, reason: string) => apiRequest<{ ok: true }>(`/admin/users/${id}/suspend`, { method: "POST", ...j({ reason, confirm: true }) }),
  reactivate: (id: string, reason: string) => apiRequest<{ ok: true }>(`/admin/users/${id}/reactivate`, { method: "POST", ...j({ reason, confirm: true }) }),
  admins: () => apiRequest<MktAdminDTO[]>("/admin/admins"),
  updateAccess: (userId: string, role: Exclude<AdminRole, "owner">, permissions: Partial<Record<MktPermission, boolean>>, reason: string) =>
    apiRequest<unknown>(`/admin/admins/${userId}`, { method: "PUT", ...j({ role, permissions, reason, confirm: true }) }),
  revokeAdmin: (userId: string) => apiRequest<void>(`/admin/admins/${userId}`, { method: "DELETE" }),
  subscriptions: () => apiRequest<Subscriptions>("/admin/subscriptions"),
  finance: (r: { from?: string; to?: string }) => apiRequest<AdminFinanceDTO>(`/admin/finance?${qs(r)}`),
  agents: () => apiRequest<AdminAgentsDTO>("/admin/agents"),
  runs: (q: { agent?: string; status?: string }) => apiRequest<AdminRunDTO[]>(`/admin/agents/runs?${qs(q)}`),
  agentStatus: (slug: string, enabled: boolean, reason: string, confirm: boolean) => apiRequest<{ enabled: boolean }>(`/admin/agents/${encodeURIComponent(slug)}/status`, { method: "POST", ...j({ enabled, reason, confirm }) }),
  integrations: () => apiRequest<IntegrationDTO[]>("/admin/integrations"),
  integrationStatus: (id: string, enabled: boolean, reason: string, confirm: boolean) => apiRequest<{ enabled: boolean }>(`/admin/integrations/${encodeURIComponent(id)}/status`, { method: "POST", ...j({ enabled, reason, confirm }) }),
  check: (id: string) => apiRequest<CheckResult>(`/admin/integrations/${id}/check`, { method: "POST" }),
  audit: (f: { from?: string; to?: string; action?: string; source?: string }) => apiRequest<AdminAuditDTO[]>(`/admin/logs/audit?${qs(f)}`),
  verify: () => apiRequest<{ ok: boolean; checked: number; brokenAtSeq: number | null; reason: string | null }>("/admin/logs/audit/verify"),
  security: (kind?: string) => apiRequest<SecurityEventDTO[]>(`/admin/logs/security?${qs({ kind })}`),
  incidents: (status: "open" | "resolved" | "all") => apiRequest<IncidentDTO[]>(`/admin/incidents?status=${status}`),
  resolve: (id: string, resolution: string) => apiRequest<{ ok: true }>(`/admin/incidents/${id}/resolve`, { method: "POST", ...j({ resolution }) }),
  settings: () => apiRequest<SettingsView>("/admin/settings"),
  saveSettings: (settings: PlatformSettings, reason: string, confirm: boolean) => apiRequest<{ version: number }>("/admin/settings", { method: "PUT", ...j({ settings, reason, confirm }) }),
  versions: () => apiRequest<SettingsVersion[]>("/admin/settings/versions"),
  restore: (version: number, reason: string, confirm: boolean) => apiRequest<{ version: number }>(`/admin/settings/versions/${version}/restore`, { method: "POST", ...j({ reason, confirm }) }),
  recovery: () => apiRequest<RecoveryDTO>("/admin/recovery"),
  runRecovery: () => apiRequest<RecoveryRunDTO>("/admin/recovery/run", { method: "POST" }),
  backup: () => apiRequest<BackupDTO>("/admin/backups", { method: "POST" }),
  backupUrl: (id: string) => `/api/admin/backups/${id}/download`,
  performance: () => apiRequest<PerformanceDTO>("/admin/performance"),
  resetPerformance: () => apiRequest<{ ok: true }>("/admin/performance/reset", { method: "POST", ...j({}) }),
};

type RouteStat = { route: string; count: number; errors: number; clientErrors: number; avgMs: number; p50Ms: number; p95Ms: number; p99Ms: number; maxMs: number };
type QueryStat = { sql: string; count: number; totalMs: number; maxMs: number; slow: number };
export type QueueStateKey = "waiting" | "queued" | "running" | "done" | "failed" | "cancelled";
/** Admin → Desempenho: tudo medido no servidor (processo, rotas, banco, filas, disco, custos registrados). */
export type PerformanceDTO = {
  at: string;
  startedAt: string;
  process: { uptimeSec: number; memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number; externalMb: number; arrayBuffersMb: number }; cpuPercent: number; eventLoop: { meanMs: number; p50Ms: number; p99Ms: number; maxMs: number }; inFlight: number; node: string };
  requests: { total: number; errors: number; errorRate: number; slowest: RouteStat[]; busiest: RouteStat[]; failing: RouteStat[]; perMinute: { at: string; count: number; errors: number; avgMs: number }[]; recentSlow: { method: string; route: string; status: number; ms: number; at: string }[]; slowRequestMs: number };
  database: { thresholdMs: number; since: string; total: number; totalMs: number; slow: number; errors: number; buckets: { le: number; count: number }[]; recentSlow: { sql: string; ms: number; rows: number | null; at: string }[]; topByTotal: QueryStat[]; topByMax: QueryStat[]; pool: { total: number; idle: number; waiting: number; max: number } | null };
  queues: { slowAfterSec: number; queues: { key: string; label: string; counts: Record<QueueStateKey, number>; oldestActiveSec: number; slow: number }[]; outbox: { pending: number; oldestSec: number } };
  storage: { dataDir: { disk: { totalGb: number; freeGb: number; usedPercent: number } | null }; database: { kind: string; sizeMb: number; largestTables: { name: string; sizeMb: number }[] }; files: { count: number; sizeMb: number; inTrash: number; inTrashMb: number } };
  costs: { byProvider: { provider: string; usd24h: number; usd30d: number; ownerUsd30d: number; calls24h: number; calls30d: number }[]; agentRuns: { running: number; last24h: number; failed24h: number; p95Ms24h: number }; failures24h: { provider: string; code: string; count: number }[] };
  integrations: { id: string; name: string; state: IntegrationDTO["state"]; lastCheckAt: string | null; latencyMs: number | null; recentErrors: number; lastError: string | null; circuit: { state: string; consecutiveFailures: number } | null }[];
};

/** Mudança crítica recusada pelo servidor até ser confirmada: lista do que vai mudar. */
export const confirmationNeeded = (e: unknown): string[] | null =>
  e instanceof ApiRequestError && e.code === "confirmation_required" ? (((e.details as { changes?: string[] } | undefined)?.changes ?? ["Esta ação precisa de confirmação."])) : null;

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

export const useAdmin = <T,>(key: unknown[], fn: () => Promise<T>, opts: { enabled?: boolean; refetchMs?: number } = {}) =>
  useQuery({ queryKey: ["admin", ...key], queryFn: fn, enabled: opts.enabled ?? true, refetchInterval: opts.refetchMs ?? false });

export function useAdminMutation<A, R>(fn: (a: A) => Promise<R>, onDone?: (r: R) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["admin"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
      onDone?.(r);
    },
  });
}

/* ---------------- formatação ---------------- */
export const nf = (n: number | null | undefined, max = 1) => (n === null || n === undefined ? "—" : n.toLocaleString("pt-BR", { maximumFractionDigits: max }));
export const usd = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `US$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: n > 0 && n < 1 ? 4 : 2 })}`);
export const money = (cents: number | null | undefined, currency: string) => (cents === null || cents === undefined ? "—" : (cents / 100).toLocaleString("pt-BR", { style: "currency", currency }));
export const amount = (n: number, currency: string) => n.toLocaleString("pt-BR", { style: "currency", currency });
export const dtt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
export const dt = (s: string | null | undefined) => (s ? new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString("pt-BR") : "—");
export const uptime = (s: number) => (s < 3600 ? `${Math.floor(s / 60)} min` : s < 86_400 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h`);
export const bytes = (b: number) => (b < 1_048_576 ? `${nf(b / 1024)} KB` : `${nf(b / 1_048_576)} MB`);
