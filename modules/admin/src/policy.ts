import { isNull } from "drizzle-orm";
import { asSystem, mktAdmins, type Database } from "@seo-master/db";
import { TOGGLEABLE_MODULES } from "@seo-master/contracts";
import type { SecurityLog } from "./incidents";
import type { SettingsService, SuspensionCache } from "./settings";

export type PolicyDenial = { status: number; code: string; message: string };

const HIRE = /^\/agents\/catalog\/([^/]+)\/hire\/?$/;

/**
 * Política aplicada pelo servidor a TODA requisição autenticada (nunca só pela interface):
 * conta suspensa, modo de manutenção, módulos e agentes desativados e limite de envio.
 * Administradores continuam com acesso durante a manutenção e aos módulos desativados.
 */
export class PlatformPolicy {
  private admins = new Set<string>();
  constructor(private readonly d: { db: Database; settings: SettingsService; suspensions: SuspensionCache; security: SecurityLog; ownerUserId: string | null }) {}

  async reloadAdmins() {
    const rows = await asSystem(this.d.db, (tx) => tx.select({ id: mktAdmins.userId }).from(mktAdmins).where(isNull(mktAdmins.revokedAt)));
    this.admins = new Set(rows.map((r) => r.id));
  }
  isAdmin(userId: string) {
    return this.admins.has(userId) || userId === this.d.ownerUserId;
  }

  /** `path` sem o prefixo /api e sem query string. */
  check(r: { userId: string; method: string; path: string; contentType?: string; contentLength?: number; ipHash?: string | null }): PolicyDenial | null {
    if (this.d.suspensions.has(r.userId)) {
      void this.d.security.record({ kind: "suspended_access", severity: "warning", userId: r.userId, method: r.method, path: r.path, status: 403, ipHash: r.ipHash });
      return { status: 403, code: "account_suspended", message: "Sua conta está suspensa. Entre em contato com o suporte da plataforma." };
    }
    const s = this.d.settings.current;
    const admin = this.isAdmin(r.userId);
    if (r.path === "/session") return null;
    if (s.maintenance.enabled && !admin) return { status: 503, code: "maintenance", message: s.maintenance.message || "A plataforma está em manutenção." };
    if (!admin) {
      for (const slug of s.modules.disabled) {
        const m = TOGGLEABLE_MODULES[slug];
        if (m?.prefixes.some((p) => r.path === p || r.path.startsWith(`${p}/`))) return { status: 403, code: "module_disabled", message: `O módulo ${m.label} foi desativado pela administração da plataforma.` };
      }
    }
    const hire = r.method === "POST" ? HIRE.exec(r.path) : null;
    if (hire && s.agents.disabled.includes(decodeURIComponent(hire[1]!)) && r.userId !== this.d.ownerUserId)
      return { status: 403, code: "agent_disabled", message: "Este agente foi desativado pela administração da plataforma." };
    if (r.contentType?.startsWith("multipart/") && r.contentLength && r.contentLength > s.usage.maxUploadMb * 1_048_576 + 64 * 1024)
      return { status: 413, code: "file_too_large", message: `O envio passa do limite de ${s.usage.maxUploadMb} MB definido pela administração.` };
    return null;
  }

  /** Para o Agent Core: agente oficial desativado (o proprietário nunca é bloqueado). */
  agentBlocked(userId: string, slug: string, kind: "marketplace" | "custom" | "system"): string | null {
    if (kind === "custom" || userId === this.d.ownerUserId) return null;
    return this.d.settings.current.agents.disabled.includes(slug) ? `O agente ${slug} foi desativado pela administração da plataforma.` : null;
  }
}
