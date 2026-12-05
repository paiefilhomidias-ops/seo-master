"use client";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type {
  BillingResource, BillingRules, CheckoutInput, ConfirmedCostInput, CostEventDTO, HistoryItemDTO, PackDTO, PackInput, PaymentDTO, PlanDTO, PlanInput, ProviderCostRowDTO,
  RevenueDTO, SessionDTO, SubscriptionDTO, UpdateBillingRules, UserConsumptionDTO, WalletDTO,
} from "@seo-master/contracts";

const j = (b: unknown) => ({ body: JSON.stringify(b) });
const qs = (o: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== "") as [string, string][]).toString();
const A = "/admin/billing";

export type Catalog = { payments: { configured: boolean }; currentPlanId: string; plans: PlanDTO[]; packs: PackDTO[] };
export type UsageCosts = { exempt: boolean; resources: { resource: BillingResource; label: string; rule: string; credits: number; operations: number }[]; hire: { freeAgents: string[]; feeCredits: Record<string, number> } };
export type HistoryFilter = { from?: string; to?: string; agent?: string; projectId?: string; resource?: string; kind?: string; before?: string; limit?: number };
export type Range = { from?: string; to?: string };
export type ConfirmedCost = { id: string; provider: string; service: string; periodStart: string; periodEnd: string; amount: number; currency: string; reference: string; note: string; createdAt: string };
export type AuditRow = { id: string; action: string; target: string; detail: unknown; at: string; actor: string | null };

export const plansApi = {
  catalog: () => apiRequest<Catalog>("/plans/catalog"),
  wallet: () => apiRequest<WalletDTO>("/plans/wallet"),
  history: (f: HistoryFilter) => apiRequest<HistoryItemDTO[]>(`/plans/history?${qs(f)}`),
  usageCosts: () => apiRequest<UsageCosts>("/plans/usage-costs"),
  subscription: () => apiRequest<SubscriptionDTO>("/plans/subscription"),
  payments: () => apiRequest<PaymentDTO[]>("/plans/payments"),
  payment: (id: string) => apiRequest<PaymentDTO>(`/plans/payments/${id}`),
  checkout: (i: CheckoutInput) => apiRequest<{ url: string; paymentId: string }>("/plans/checkout", { method: "POST", ...j(i) }),
  change: (planId: string, idempotencyKey: string) => apiRequest<{ action: "checkout"; url: string } | { action: "scheduled"; effectiveAt: string } | { action: "none" }>("/plans/change", { method: "POST", ...j({ planId, idempotencyKey }) }),
  cancel: () => apiRequest<SubscriptionDTO>("/plans/cancel", { method: "POST" }),
  resume: (idempotencyKey: string) => apiRequest<{ url?: string; subscription?: SubscriptionDTO }>("/plans/resume", { method: "POST", ...j({ idempotencyKey }) }),
  portal: () => apiRequest<{ url: string }>("/plans/portal", { method: "POST" }),

  adminPlans: () => apiRequest<PlanDTO[]>(`${A}/plans`),
  createPlan: (p: PlanInput) => apiRequest<PlanDTO>(`${A}/plans`, { method: "POST", ...j(p) }),
  updatePlan: (id: string, p: PlanInput) => apiRequest<PlanDTO>(`${A}/plans/${id}`, { method: "PUT", ...j(p) }),
  planStatus: (id: string, status: "active" | "inactive") => apiRequest<PlanDTO>(`${A}/plans/${id}/status`, { method: "POST", ...j({ status }) }),
  deletePlan: (id: string) => apiRequest<{ archived: boolean }>(`${A}/plans/${id}`, { method: "DELETE" }),
  adminPacks: () => apiRequest<PackDTO[]>(`${A}/packs`),
  createPack: (p: PackInput) => apiRequest<PackDTO>(`${A}/packs`, { method: "POST", ...j(p) }),
  updatePack: (id: string, p: PackInput) => apiRequest<PackDTO>(`${A}/packs/${id}`, { method: "PUT", ...j(p) }),
  packStatus: (id: string, status: "active" | "inactive") => apiRequest<PackDTO>(`${A}/packs/${id}/status`, { method: "POST", ...j({ status }) }),
  deletePack: (id: string) => apiRequest<{ archived: boolean }>(`${A}/packs/${id}`, { method: "DELETE" }),
  rules: () => apiRequest<BillingRules & { updatedAt: string | null }>(`${A}/rules`),
  updateRules: (p: UpdateBillingRules) => apiRequest<BillingRules>(`${A}/rules`, { method: "PUT", ...j(p) }),
  costs: (r: Range) => apiRequest<{ from: string; to: string; rows: ProviderCostRowDTO[]; estimatedTotalUsd: number; ownerUsd: number; note: string }>(`${A}/costs?${qs(r)}`),
  costEvents: (r: Range & { provider?: string }) => apiRequest<CostEventDTO[]>(`${A}/costs/events?${qs(r)}`),
  confirmed: () => apiRequest<ConfirmedCost[]>(`${A}/costs/confirmed`),
  addConfirmed: (c: ConfirmedCostInput) => apiRequest<{ id: string }>(`${A}/costs/confirmed`, { method: "POST", ...j(c) }),
  removeConfirmed: (id: string) => apiRequest<void>(`${A}/costs/confirmed/${id}`, { method: "DELETE" }),
  revenue: (r: Range) => apiRequest<RevenueDTO & { from: string; to: string; otherCurrencies: string[] }>(`${A}/revenue?${qs(r)}`),
  consumption: (r: Range) => apiRequest<UserConsumptionDTO[]>(`${A}/consumption?${qs(r)}`),
  adjust: (i: { workspaceId: string; amount: number; reason: string }) => apiRequest<{ balance: number }>(`${A}/adjust`, { method: "POST", ...j(i) }),
  audit: () => apiRequest<AuditRow[]>(`${A}/audit`),
  status: () => apiRequest<{ payments: boolean; stripeKey: boolean; webhookSecret: boolean; ownerConfigured: boolean }>(`${A}/status`),
};

export const usePlans = <T,>(key: unknown[], fn: () => Promise<T>, opts: { enabled?: boolean; refetchInterval?: number | false } = {}) =>
  useQuery({ queryKey: ["plans", ...key], queryFn: fn, enabled: opts.enabled ?? true, refetchInterval: opts.refetchInterval ?? false });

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

export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const money = (cents: number | null, currency = "BRL") => (cents === null ? "Preço não definido" : (cents / 100).toLocaleString("pt-BR", { style: "currency", currency }));
export const credits = (n: number) => `${n.toLocaleString("pt-BR")} créditos`;
export const date = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("pt-BR") : "—");
export const dateTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
export const usd = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 4 : 2 });
