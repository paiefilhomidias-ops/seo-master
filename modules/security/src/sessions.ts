import { and, desc, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { asSystem, authSessions, type Database } from "@seo-master/db";
import type { SessionInfoDTO } from "@seo-master/contracts";
import { deviceLabel, randomToken, sha256 } from "./crypto";

export const SESSION_COOKIE = "sm_session";
export const SESSION_ABSOLUTE_DAYS = 30;
export const SESSION_IDLE_DAYS = 7;
export const REAUTH_MINUTES = 10;

export type ActiveSession = { id: string; userId: string; reauthAt: Date | null; createdAt: Date };

/**
 * Sessões no servidor. O cookie (HttpOnly, SameSite=Lax, Secure em produção) tem só um segredo
 * aleatório; o banco guarda o SHA-256. Expiram em 30 dias ou após 7 dias sem uso, e podem ser
 * revogadas uma a uma, todas menos a atual, ou todas (troca/redefinição de senha, exclusão da conta).
 */
export class SessionStore {
  /** Cache curto por processo (evita uma consulta por requisição); revogações limpam o cache. */
  private cache = new Map<string, { s: ActiveSession; at: number }>();
  private touched = new Map<string, number>();
  constructor(private readonly db: Database) {}

  async create(userId: string, meta: { userAgent?: string; ipHash?: string | null }) {
    const token = randomToken();
    const [row] = await asSystem(this.db, (tx) =>
      tx.insert(authSessions).values({
        userId, tokenHash: sha256(token), csrfToken: randomToken(), userAgent: (meta.userAgent ?? "").slice(0, 300), ipHash: meta.ipHash ?? null,
        expiresAt: new Date(Date.now() + SESSION_ABSOLUTE_DAYS * 86_400_000),
        // Quem acabou de digitar a senha está "reautenticado" pelos próximos minutos.
        reauthAt: new Date(),
      }).returning(),
    );
    return { token, session: row! };
  }

  /** Sessão válida para o segredo do cookie, ou null (expirada, revogada, inativa ou inexistente). */
  async resolve(token: string | undefined): Promise<ActiveSession | null> {
    if (!token || token.length < 20 || token.length > 200) return null;
    const hash = sha256(token);
    const hit = this.cache.get(hash);
    if (hit && Date.now() - hit.at < 30_000) return hit.s;
    const [row] = await asSystem(this.db, (tx) =>
      tx.select().from(authSessions).where(and(eq(authSessions.tokenHash, hash), isNull(authSessions.revokedAt), gt(authSessions.expiresAt, new Date()))),
    );
    if (!row) return null;
    if (Date.now() - row.lastUsedAt.getTime() > SESSION_IDLE_DAYS * 86_400_000) {
      await this.revoke(row.id, "inatividade");
      return null;
    }
    const s = { id: row.id, userId: row.userId, reauthAt: row.reauthAt, createdAt: row.createdAt };
    this.cache.set(hash, { s, at: Date.now() });
    this.touch(row.id);
    return s;
  }

  /** Último uso: no máximo uma gravação por minuto por sessão. */
  private touch(id: string) {
    const t = this.touched.get(id) ?? 0;
    if (Date.now() - t < 60_000) return;
    this.touched.set(id, Date.now());
    void asSystem(this.db, (tx) => tx.update(authSessions).set({ lastUsedAt: new Date() }).where(eq(authSessions.id, id))).catch(() => undefined);
  }

  async list(userId: string, currentId: string | null): Promise<SessionInfoDTO[]> {
    const rows = await asSystem(this.db, (tx) =>
      tx.select().from(authSessions).where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt), gt(authSessions.expiresAt, new Date()))).orderBy(desc(authSessions.lastUsedAt)),
    );
    return rows
      .filter((r) => Date.now() - r.lastUsedAt.getTime() <= SESSION_IDLE_DAYS * 86_400_000)
      .map((r) => ({ id: r.id, current: r.id === currentId, userAgent: r.userAgent, device: deviceLabel(r.userAgent), createdAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt.toISOString(), expiresAt: r.expiresAt.toISOString() }));
  }

  async revoke(id: string, reason: string, userId?: string) {
    const rows = await asSystem(this.db, (tx) =>
      tx.update(authSessions).set({ revokedAt: new Date(), revokedReason: reason }).where(and(eq(authSessions.id, id), isNull(authSessions.revokedAt), userId ? eq(authSessions.userId, userId) : sql`true`)).returning({ id: authSessions.id }),
    );
    this.cache.clear();
    return rows.length > 0;
  }

  /** Revoga todas as sessões do usuário (menos `keepId`, se informado). */
  async revokeAll(userId: string, reason: string, keepId?: string) {
    const rows = await asSystem(this.db, (tx) =>
      tx.update(authSessions).set({ revokedAt: new Date(), revokedReason: reason })
        .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt), keepId ? ne(authSessions.id, keepId) : sql`true`))
        .returning({ id: authSessions.id }),
    );
    this.cache.clear();
    return rows.length;
  }

  async markReauth(id: string) {
    await asSystem(this.db, (tx) => tx.update(authSessions).set({ reauthAt: new Date() }).where(eq(authSessions.id, id)));
    this.cache.clear();
  }

  recentlyAuthenticated(s: ActiveSession, minutes = REAUTH_MINUTES) {
    return Boolean(s.reauthAt && Date.now() - s.reauthAt.getTime() <= minutes * 60_000);
  }

  /** Retenção: sessões expiradas ou revogadas há mais de 30 dias são apagadas. */
  async purge() {
    await asSystem(this.db, (tx) =>
      tx.delete(authSessions).where(or(lt(authSessions.expiresAt, sql`now() - interval '30 days'`), lt(authSessions.revokedAt, sql`now() - interval '30 days'`))),
    );
  }

  clearCache() {
    this.cache.clear();
  }
}
