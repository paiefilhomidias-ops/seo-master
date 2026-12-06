import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { RequestLimiter } from "./limits";

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Proteção contra CSRF para a sessão por cookie: além do SameSite=Lax, toda requisição que muda
 * estado e vem de um navegador precisa ter Origin (ou Sec-Fetch-Site) da própria aplicação.
 * Clientes sem esses cabeçalhos (curl, app desktop, webhooks) não carregam o cookie de outro site.
 */
export function originAllowed(req: Pick<FastifyRequest, "method" | "headers">, allowed: Set<string>) {
  if (!UNSAFE.has(req.method)) return true;
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin) return origin !== "null" && allowed.has(origin.replace(/\/$/, ""));
  const site = req.headers["sec-fetch-site"];
  if (typeof site === "string" && site) return site === "same-origin" || site === "same-site" || site === "none";
  return true;
}

export function normalizeOrigins(list: (string | undefined | null)[]) {
  const out = new Set<string>();
  for (const v of list) {
    for (const part of (v ?? "").split(",")) {
      const s = part.trim().replace(/\/$/, "");
      if (!s) continue;
      try {
        out.add(new URL(s).origin);
      } catch {
        /* ignora entradas inválidas */
      }
    }
  }
  return out;
}

/** Cabeçalhos de segurança de toda resposta da API (HSTS só em produção, atrás de HTTPS). */
export function registerSecurityHeaders(app: FastifyInstance, opts: { production: boolean }) {
  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Cross-Origin-Opener-Policy", "same-origin");
    if (!reply.getHeader("Cross-Origin-Resource-Policy")) reply.header("Cross-Origin-Resource-Policy", "same-origin");
    if (opts.production) reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    // Respostas de conta/sessão nunca em cache.
    if (/^\/api\/(auth|account|session|privacy|security)(\/|$|\?)/.test(req.url)) reply.header("Cache-Control", "no-store");
    return payload;
  });
}

export type AbuseEvent = { kind: string; userId: string | null; ipHash: string | null; detail: string; path: string; method: string; status: number };

/**
 * Monitor de abuso por processo: limite de requisições por sessão/IP e detecção de varredura
 * (muitas respostas 403/404 seguidas, típico de quem troca IDs na URL). Medidas proporcionais e
 * temporárias (429 por alguns minutos) + evento de segurança; nada é bloqueado permanentemente.
 */
export class AbuseMonitor {
  private readonly perKey: RequestLimiter;
  private readonly writes: RequestLimiter;
  private denials = new Map<string, number[]>();
  private cooling = new Map<string, number>();
  constructor(
    private readonly opts: { perMinute: number; writesPerMinute: number; denialThreshold: number; denialWindowMs: number; coolDownMs: number; onEvent: (e: AbuseEvent) => void },
  ) {
    this.perKey = new RequestLimiter(opts.perMinute, 60_000);
    this.writes = new RequestLimiter(opts.writesPerMinute, 60_000);
  }

  /** Antes da rota: devolve segundos de espera se a chave deve ser contida. */
  before(key: string, method: string) {
    const until = this.cooling.get(key);
    if (until && until > Date.now()) return Math.ceil((until - Date.now()) / 1000);
    if (until) this.cooling.delete(key);
    const r = this.perKey.take(key);
    if (!r.allowed) return r.retryAfterSec;
    if (UNSAFE.has(method)) {
      const w = this.writes.take(key);
      if (!w.allowed) return w.retryAfterSec;
    }
    return 0;
  }

  /** Depois da resposta: conta negações e aplica pausa temporária ao passar do limite. */
  after(key: string, ctx: Omit<AbuseEvent, "kind" | "detail">) {
    if (ctx.status !== 403 && ctx.status !== 404) return;
    const now = Date.now();
    const list = (this.denials.get(key) ?? []).filter((t) => now - t < this.opts.denialWindowMs);
    list.push(now);
    this.denials.set(key, list);
    if (list.length >= this.opts.denialThreshold && !this.cooling.has(key)) {
      this.cooling.set(key, now + this.opts.coolDownMs);
      this.denials.delete(key);
      this.opts.onEvent({ ...ctx, kind: "access_scan", detail: `${list.length} acessos negados ou inexistentes em ${Math.round(this.opts.denialWindowMs / 60_000)} min: pausa de ${Math.round(this.opts.coolDownMs / 60_000)} min.` });
    }
    if (this.denials.size > 50_000) this.denials.clear();
  }
}

export function sendRetry(reply: FastifyReply, sec: number, message = "Muitas requisições. Aguarde um pouco e tente de novo.") {
  return reply.code(429).header("Retry-After", String(Math.max(1, sec))).send({ error: { code: "rate_limited", message } });
}
