import { eq, lt, sql } from "drizzle-orm";
import { asSystem, authRateLimits, type Database } from "@seo-master/db";

export type LimitRule = { limit: number; windowSec: number; lockSec: number };
export type LimitResult = { allowed: boolean; retryAfterSec: number; remaining: number };

/**
 * Limite de tentativas persistente (sobrevive a reinícios): login, recuperação, cadastro e
 * confirmação de senha. Ao estourar, bloqueia TEMPORARIAMENTE a chave (nunca de forma permanente).
 */
export class AttemptLimiter {
  constructor(private readonly db: Database) {}

  /** Consulta sem contar. */
  async check(key: string): Promise<LimitResult> {
    const [row] = await asSystem(this.db, (tx) => tx.select().from(authRateLimits).where(eq(authRateLimits.key, key)));
    const now = Date.now();
    if (row?.lockedUntil && row.lockedUntil.getTime() > now) return { allowed: false, retryAfterSec: Math.ceil((row.lockedUntil.getTime() - now) / 1000), remaining: 0 };
    return { allowed: true, retryAfterSec: 0, remaining: Number.POSITIVE_INFINITY };
  }

  /** Conta uma tentativa (falha) e devolve se a chave ficou bloqueada. */
  async hit(key: string, rule: LimitRule): Promise<LimitResult> {
    return asSystem(this.db, async (tx) => {
      const now = new Date();
      const [row] = await tx.select().from(authRateLimits).where(eq(authRateLimits.key, key)).for("update");
      const expired = !row || now.getTime() - row.windowStart.getTime() > rule.windowSec * 1000;
      const count = expired ? 1 : row!.count + 1;
      const lockedUntil = count >= rule.limit ? new Date(now.getTime() + rule.lockSec * 1000) : expired ? null : row!.lockedUntil;
      await tx
        .insert(authRateLimits)
        .values({ key, windowStart: expired ? now : row!.windowStart, count, lockedUntil, updatedAt: now })
        .onConflictDoUpdate({ target: authRateLimits.key, set: { windowStart: expired ? now : row!.windowStart, count, lockedUntil, updatedAt: now } });
      const locked = lockedUntil && lockedUntil.getTime() > now.getTime();
      return { allowed: !locked, retryAfterSec: locked ? Math.ceil((lockedUntil!.getTime() - now.getTime()) / 1000) : 0, remaining: Math.max(0, rule.limit - count) };
    });
  }

  async reset(key: string) {
    await asSystem(this.db, (tx) => tx.delete(authRateLimits).where(eq(authRateLimits.key, key)));
  }

  async purge(olderThanSec = 86_400) {
    await asSystem(this.db, (tx) => tx.delete(authRateLimits).where(lt(authRateLimits.updatedAt, sql`now() - make_interval(secs => ${olderThanSec})`)));
  }
}

/**
 * Limite de requisições por chave em memória (janela deslizante simples): contém abuso de API e
 * execuções em rajada. Por processo — com vários servidores, usar Redis (pendência documentada).
 */
export class RequestLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly limit: number, private readonly windowMs: number) {}
  take(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return { allowed: false, retryAfterSec: Math.ceil((this.windowMs - (now - list[0]!)) / 1000) };
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (!v.length || now - v[v.length - 1]! > this.windowMs) this.hits.delete(k);
    return { allowed: true, retryAfterSec: 0 };
  }
}
