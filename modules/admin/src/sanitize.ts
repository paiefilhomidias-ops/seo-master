import { createHash } from "node:crypto";

/** Chaves cujo valor nunca é gravado em logs/auditoria. */
const SECRET_KEY = /(pass(word)?|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key|signature)/i;
/** Valores com formato de segredo (chaves de API, tokens Bearer, JWT, segredos de webhook). */
const SECRET_VALUE = [
  /\bsk-[A-Za-z0-9_-]{8,}/g, // Anthropic/OpenAI
  /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}/g, // Stripe
  /\bwhsec_[A-Za-z0-9]{8,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g, // Google
  /\b\d{6,12}:[A-Za-z0-9_-]{30,}/g, // Telegram bot token
  /\bsmd_[A-Za-z0-9_-]{16,}/g, // tokens de dispositivo
  /Bearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
];

export function redactText(s: string) {
  let out = s;
  for (const re of SECRET_VALUE) out = out.replace(re, "[removido]");
  return out;
}

/** Cópia higienizada (sem segredos) para gravar em auditoria, incidentes e logs. */
export function sanitize(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (depth > 6) return "[…]";
  if (typeof value === "string") return redactText(value).slice(0, 4_000);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => sanitize(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SECRET_KEY.test(k) ? "[removido]" : sanitize(v, depth + 1);
    return out;
  }
  return String(value);
}

/** JSON canônico (chaves ordenadas): base do encadeamento por hash. */
export function canonical(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** Identificador de IP não reversível (sem guardar o endereço). */
export const ipHash = (ip: string | undefined | null, salt: string) => (ip ? sha256(`${salt}:${ip}`).slice(0, 16) : null);
/** Credencial mascarada: só os 4 últimos caracteres. */
export const mask = (secret: string | null | undefined) => (secret ? `••••${secret.slice(-4)}` : null);
