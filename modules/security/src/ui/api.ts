"use client";
import { apiRequest } from "@seo-master/ui";
import type { AccountActivityDTO, AccountDTO, ApprovalDTO, ConnectedIntegrationDTO, DataExportDTO, SessionInfoDTO } from "@seo-master/contracts";

const j = (b: unknown) => ({ method: "POST", body: JSON.stringify(b) });

export const securityApi = {
  config: () => apiRequest<{ mode: "password" | "dev"; emailAvailable: boolean }>("/auth/config"),
  register: (b: { name: string; email: string; password: string; acceptTerms: boolean }) => apiRequest<{ ok: true; emailVerificationSent: boolean }>("/auth/register", j(b)),
  login: (b: { email: string; password: string }) => apiRequest<{ ok: true }>("/auth/login", j(b)),
  logout: () => apiRequest<{ ok: true }>("/auth/logout", j({})),
  forgot: (email: string) => apiRequest<{ ok: true }>("/auth/forgot", j({ email })),
  reset: (token: string, password: string) => apiRequest<{ ok: true }>("/auth/reset", j({ token, password })),
  verify: (token: string) => apiRequest<{ ok: true }>("/auth/verify", j({ token })),

  account: () => apiRequest<AccountDTO>("/account"),
  updateProfile: (name: string) => apiRequest<{ ok: true }>("/account", { method: "PATCH", body: JSON.stringify({ name }) }),
  resendVerification: () => apiRequest<{ alreadyVerified: boolean }>("/account/resend-verification", j({})),
  changePassword: (current: string, next: string) => apiRequest<{ revokedSessions: number }>("/account/password", j({ current, next })),
  sessions: () => apiRequest<SessionInfoDTO[]>("/account/sessions"),
  revokeSession: (id: string) => apiRequest<{ ok: true }>(`/account/sessions/${id}`, { method: "DELETE" }),
  revokeOthers: () => apiRequest<{ revoked: number }>("/account/sessions/revoke-others", j({})),
  activity: () => apiRequest<AccountActivityDTO[]>("/account/activity"),
  integrations: () => apiRequest<ConnectedIntegrationDTO[]>("/account/integrations"),
  approvals: () => apiRequest<ApprovalDTO[]>("/security/approvals"),
  confirmApproval: (id: string, password?: string) => apiRequest<ApprovalDTO>(`/security/approvals/${id}/confirm`, j(password ? { password } : {})),
  rejectApproval: (id: string) => apiRequest<ApprovalDTO>(`/security/approvals/${id}/reject`, j({})),
  exports: () => apiRequest<DataExportDTO[]>("/privacy/exports"),
  requestExport: () => apiRequest<DataExportDTO>("/privacy/exports", j({})),
  deleteAccount: (password: string, confirmation: string) => apiRequest<{ deletedWorkspaces: number }>("/privacy/delete-account", j({ password, confirmation })),
};

/** Destino seguro depois do login: só caminhos internos (evita redirecionamento aberto). */
export function safeNext(v: string | null | undefined) {
  if (!v || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return "/";
  if (/^\/(entrar|cadastro|recuperar-senha|redefinir-senha)/.test(v)) return "/";
  return v;
}

/**
 * Para onde vai quem está sem sessão (Bloco 34): na raiz, a apresentação pública; nas demais
 * rotas, o login com retorno. Única regra para todos os pontos que tratam 401 (sessão e
 * interceptador de aprovações) — antes, o primeiro 401 a chegar decidia o destino.
 */
export function signedOutDestination(pathname: string, search: string, loginPath = "/entrar") {
  if (pathname === "/" && !search) return "/bem-vindo";
  return `${loginPath}?next=${encodeURIComponent(pathname + search)}`;
}
