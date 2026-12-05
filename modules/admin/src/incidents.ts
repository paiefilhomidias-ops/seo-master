import { and, desc, eq, gte, sql } from "drizzle-orm";
import { asSystem, platformIncidents, securityEvents, users, type Database } from "@seo-master/db";
import type { IncidentDTO, SecurityEventDTO } from "@seo-master/contracts";
import { redactText, sanitize, sha256 } from "./sanitize";

export type Severity = "warning" | "error" | "critical";
export type IncidentInput = { severity: Severity; source: string; code: string; message: string; detail?: Record<string, unknown> };
export type AdminNotifier = (n: { title: string; body: string; href: string; dedupeKey: string }) => Promise<void>;

const RANK: Record<Severity, number> = { warning: 1, error: 2, critical: 3 };
/** Mesma falha = mesma assinatura (números, ids e datas variáveis não separam as ocorrências). */
const normalize = (m: string) => m.toLowerCase().replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, "<id>").replace(/\d+/g, "#").slice(0, 200);

const dto = (r: typeof platformIncidents.$inferSelect, by?: string | null): IncidentDTO => ({
  id: r.id, severity: r.severity, source: r.source, code: r.code, message: r.message, occurrences: r.occurrences,
  firstAt: new Date(r.firstAt).toISOString(), lastAt: new Date(r.lastAt).toISOString(), status: r.status,
  resolvedBy: by ?? null, resolvedAt: r.resolvedAt ? new Date(r.resolvedAt).toISOString() : null, resolution: r.resolution,
});

/**
 * Incidentes (erros do sistema, falhas de integração, falhas críticas): agrupados por
 * assinatura enquanto abertos, sem segredos, com aviso aos administradores nos críticos.
 * Gravar um incidente nunca derruba a operação que falhou.
 */
export class Incidents {
  private notifier: AdminNotifier | null = null;
  private notifyEnabled: () => boolean = () => true;
  constructor(private readonly db: Database, private readonly log?: { error: (o: unknown, m?: string) => void }) {}

  setNotifier(n: AdminNotifier, enabled: () => boolean) {
    this.notifier = n;
    this.notifyEnabled = enabled;
  }

  async record(i: IncidentInput): Promise<{ id: string; isNew: boolean } | null> {
    try {
      const message = redactText(i.message).slice(0, 1_000);
      const fingerprint = sha256(`${i.source}|${i.code}|${normalize(message)}`);
      const r = await asSystem(this.db, async (tx) => {
        const [cur] = await tx.select().from(platformIncidents).where(and(eq(platformIncidents.fingerprint, fingerprint), eq(platformIncidents.status, "open")));
        if (cur) {
          const severity = RANK[i.severity] > RANK[cur.severity] ? i.severity : cur.severity;
          await tx.update(platformIncidents).set({ occurrences: sql`${platformIncidents.occurrences} + 1`, lastAt: new Date(), severity, detail: (sanitize(i.detail ?? {}) ?? {}) as object }).where(eq(platformIncidents.id, cur.id));
          return { id: cur.id, isNew: false, escalated: severity === "critical" && cur.severity !== "critical" };
        }
        const [row] = await tx.insert(platformIncidents).values({ fingerprint, severity: i.severity, source: i.source, code: i.code, message, detail: (sanitize(i.detail ?? {}) ?? {}) as object }).returning({ id: platformIncidents.id });
        return { id: row!.id, isNew: true, escalated: i.severity === "critical" };
      });
      if (r.escalated && this.notifier && this.notifyEnabled())
        await this.notifier({ title: "Falha crítica na plataforma", body: `${i.source}: ${message.slice(0, 200)}`, href: "/admin?aba=logs", dedupeKey: `incident:${r.id}` }).catch(() => undefined);
      return { id: r.id, isNew: r.isNew };
    } catch (e) {
      this.log?.error({ err: e }, "não foi possível registrar o incidente");
      return null;
    }
  }

  async list(f: { status?: "open" | "resolved" | "all"; limit?: number } = {}): Promise<IncidentDTO[]> {
    return asSystem(this.db, async (tx) => {
      const rows = await tx.select({ i: platformIncidents, u: users }).from(platformIncidents).leftJoin(users, eq(users.id, platformIncidents.resolvedBy))
        .where(f.status && f.status !== "all" ? eq(platformIncidents.status, f.status) : undefined).orderBy(desc(platformIncidents.lastAt)).limit(Math.min(f.limit ?? 100, 500));
      return rows.map(({ i, u }) => dto(i, u ? u.name : null));
    });
  }

  async counts() {
    const [r] = await asSystem(this.db, (tx) => tx.select({
      open: sql<number>`count(*) filter (where status = 'open')::int`,
      critical: sql<number>`count(*) filter (where status = 'open' and severity = 'critical')::int`,
    }).from(platformIncidents));
    return { open: r?.open ?? 0, critical: r?.critical ?? 0 };
  }

  async resolve(id: string, userId: string, resolution: string) {
    return asSystem(this.db, async (tx) => {
      const [cur] = await tx.select().from(platformIncidents).where(eq(platformIncidents.id, id));
      if (!cur) return null;
      if (cur.status === "resolved") return { before: cur, after: cur };
      const [after] = await tx.update(platformIncidents).set({ status: "resolved", resolvedBy: userId, resolvedAt: new Date(), resolution: redactText(resolution).slice(0, 500) }).where(eq(platformIncidents.id, id)).returning();
      return { before: cur, after: after! };
    });
  }
}

/** Eventos de segurança: tentativas não autorizadas, contas suspensas, mudanças de acesso. */
export class SecurityLog {
  constructor(private readonly db: Database, private readonly incidents: Incidents, private readonly threshold: () => number) {}

  async record(e: { kind: string; severity: "info" | "warning" | "critical"; userId?: string | null; method?: string; path?: string; status?: number; ipHash?: string | null; detail?: string }) {
    try {
      await asSystem(this.db, (tx) => tx.insert(securityEvents).values({ kind: e.kind, severity: e.severity, userId: e.userId ?? null, method: e.method ?? null, path: e.path?.slice(0, 300) ?? null, status: e.status ?? null, ipHash: e.ipHash ?? null, detail: redactText(e.detail ?? "").slice(0, 500) }));
      // Muitas tentativas não autorizadas do mesmo usuário em 1 hora → incidente (e aviso aos administradores).
      if (e.kind === "unauthorized_admin_access" && e.userId) {
        const since = new Date(Date.now() - 3_600_000);
        const [c] = await asSystem(this.db, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(securityEvents).where(and(eq(securityEvents.kind, e.kind), eq(securityEvents.userId, e.userId!), gte(securityEvents.createdAt, since))));
        if ((c?.n ?? 0) >= this.threshold())
          await this.incidents.record({ severity: "critical", source: "security", code: "repeated_unauthorized", message: `Tentativas repetidas de acesso administrativo não autorizado pelo usuário ${e.userId}`, detail: { attemptsLastHour: c!.n } });
      }
    } catch {
      /* registrar segurança nunca derruba a requisição */
    }
  }

  async list(f: { kind?: string; limit?: number } = {}): Promise<SecurityEventDTO[]> {
    return asSystem(this.db, async (tx) => {
      const rows = await tx.select({ e: securityEvents, u: users }).from(securityEvents).leftJoin(users, eq(users.id, securityEvents.userId))
        .where(f.kind ? eq(securityEvents.kind, f.kind) : undefined).orderBy(desc(securityEvents.createdAt)).limit(Math.min(f.limit ?? 200, 500));
      return rows.map(({ e, u }) => ({ id: e.id, at: new Date(e.createdAt).toISOString(), kind: e.kind, severity: e.severity, user: u ? `${u.name} <${u.email}>` : e.userId, method: e.method, path: e.path, status: e.status, detail: e.detail }));
    });
  }
}
