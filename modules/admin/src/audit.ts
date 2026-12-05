import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { adminAudit, asSystem, billingAudit, mktAudit, users, type Database, type Tx } from "@seo-master/db";
import type { AdminAuditDTO } from "@seo-master/contracts";
import { canonical, sanitize, sha256 } from "./sanitize";

export type AuditEntry = {
  actorUserId: string | null;
  /** Rótulo legível; se omitido, usa nome/e-mail do usuário. */
  actorLabel?: string;
  actorRole?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  summary: string;
  before?: unknown;
  after?: unknown;
  ipHash?: string | null;
};

const GENESIS = "0".repeat(64);
const hashOf = (prev: string, r: { actorUserId: string | null; actorLabel: string; actorRole: string | null; action: string; targetType: string | null; targetId: string | null; summary: string; before: unknown; after: unknown; createdAt: string }) =>
  sha256(prev + canonical(r));

/**
 * Auditoria administrativa: somente inclusão (o banco recusa UPDATE/DELETE) e encadeada por
 * hash — qualquer alteração direta no banco quebra a cadeia e aparece na verificação.
 * Valores sensíveis são removidos antes de gravar.
 */
export class AdminAuditLog {
  constructor(private readonly db: Database) {}

  async append(e: AuditEntry, tx?: Tx) {
    const run = async (t: Tx) => {
      // Serializa a cadeia (uma inclusão por vez).
      await t.execute(sql`select pg_advisory_xact_lock(726001)`);
      let label = e.actorLabel;
      if (!label && e.actorUserId) {
        const [u] = await t.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, e.actorUserId));
        label = u ? `${u.name} <${u.email}>` : e.actorUserId;
      }
      const [last] = await t.select({ hash: adminAudit.hash }).from(adminAudit).orderBy(desc(adminAudit.seq)).limit(1);
      const createdAt = new Date();
      const row = {
        actorUserId: e.actorUserId,
        actorLabel: label ?? "sistema",
        actorRole: e.actorRole ?? null,
        action: e.action,
        targetType: e.targetType ?? null,
        targetId: e.targetId ?? null,
        summary: String(sanitize(e.summary)).slice(0, 1_000),
        before: (sanitize(e.before ?? null) ?? null) as unknown,
        after: (sanitize(e.after ?? null) ?? null) as unknown,
      };
      const prevHash = last?.hash ?? GENESIS;
      const hash = hashOf(prevHash, { ...row, createdAt: createdAt.toISOString() });
      await t.insert(adminAudit).values({ ...row, before: row.before as object, after: row.after as object, ipHash: e.ipHash ?? null, prevHash, hash, createdAt });
    };
    return tx ? run(tx) : asSystem(this.db, run);
  }

  /** Recalcula toda a cadeia: detecta linhas alteradas, removidas ou inseridas fora do servidor. */
  async verify(): Promise<{ ok: boolean; checked: number; brokenAtSeq: number | null; reason: string | null }> {
    const rows = await asSystem(this.db, (tx) => tx.select().from(adminAudit).orderBy(adminAudit.seq));
    let prev = GENESIS;
    for (const r of rows) {
      const expected = hashOf(prev, {
        actorUserId: r.actorUserId, actorLabel: r.actorLabel, actorRole: r.actorRole, action: r.action, targetType: r.targetType, targetId: r.targetId,
        summary: r.summary, before: r.before ?? null, after: r.after ?? null, createdAt: new Date(r.createdAt).toISOString(),
      });
      if (r.prevHash !== prev) return { ok: false, checked: rows.length, brokenAtSeq: r.seq, reason: "Elo anterior não corresponde (registro removido ou inserido fora do servidor)." };
      if (r.hash !== expected) return { ok: false, checked: rows.length, brokenAtSeq: r.seq, reason: "Conteúdo do registro não corresponde ao hash (alteração direta no banco)." };
      prev = r.hash;
    }
    return { ok: true, checked: rows.length, brokenAtSeq: null, reason: null };
  }

  /** Histórico unificado: Admin Panel + cobrança (Bloco 25) + Marketing AI (Bloco 23). */
  async list(f: { from?: string; to?: string; action?: string; targetId?: string; source?: "admin" | "billing" | "marketing"; limit?: number } = {}): Promise<AdminAuditDTO[]> {
    const limit = Math.min(f.limit ?? 200, 500);
    const from = f.from ? new Date(f.from) : null;
    const to = f.to ? new Date(`${f.to}T23:59:59.999Z`) : null;
    return asSystem(this.db, async (tx) => {
      const out: AdminAuditDTO[] = [];
      if (!f.source || f.source === "admin") {
        const rows = await tx.select().from(adminAudit).where(and(
          from ? gte(adminAudit.createdAt, from) : undefined, to ? lte(adminAudit.createdAt, to) : undefined,
          f.action ? sql`${adminAudit.action} ilike ${`%${f.action}%`}` : undefined, f.targetId ? eq(adminAudit.targetId, f.targetId) : undefined,
        )).orderBy(desc(adminAudit.seq)).limit(limit);
        out.push(...rows.map((r) => ({ id: r.id, seq: r.seq, source: "admin" as const, at: new Date(r.createdAt).toISOString(), actor: r.actorLabel, actorRole: r.actorRole, action: r.action, target: r.targetType ? `${r.targetType}:${r.targetId ?? ""}` : null, summary: r.summary, before: r.before, after: r.after })));
      }
      if (!f.source || f.source === "billing") {
        const rows = await tx.select({ a: billingAudit, u: users }).from(billingAudit).leftJoin(users, eq(users.id, billingAudit.actorUserId)).where(and(
          from ? gte(billingAudit.createdAt, from) : undefined, to ? lte(billingAudit.createdAt, to) : undefined,
          f.action ? sql`${billingAudit.action} ilike ${`%${f.action}%`}` : undefined, f.targetId ? eq(billingAudit.target, f.targetId) : undefined,
        )).orderBy(desc(billingAudit.createdAt)).limit(limit);
        out.push(...rows.map(({ a, u }) => ({ id: a.id, seq: 0, source: "billing" as const, at: new Date(a.createdAt).toISOString(), actor: u ? `${u.name} <${u.email}>` : "sistema", actorRole: null, action: a.action, target: a.target, summary: a.action, before: null, after: sanitize(a.detail) })));
      }
      if (!f.source || f.source === "marketing") {
        const rows = await tx.select({ a: mktAudit, u: users }).from(mktAudit).leftJoin(users, eq(users.id, mktAudit.userId)).where(and(
          from ? gte(mktAudit.createdAt, from) : undefined, to ? lte(mktAudit.createdAt, to) : undefined,
          f.action ? sql`${mktAudit.action} ilike ${`%${f.action}%`}` : undefined, f.targetId ? eq(mktAudit.targetId, f.targetId) : undefined,
        )).orderBy(desc(mktAudit.createdAt)).limit(limit);
        out.push(...rows.map(({ a, u }) => ({ id: a.id, seq: 0, source: "marketing" as const, at: new Date(a.createdAt).toISOString(), actor: u ? `${u.name} <${u.email}>` : "servidor", actorRole: null, action: a.action, target: a.targetType ? `${a.targetType}:${a.targetId ?? ""}` : null, summary: a.detail, before: null, after: null })));
      }
      return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
    });
  }
}
