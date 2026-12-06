import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

const scrypt = (pw: string, salt: Buffer, len: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(pw, salt, len, opts, (err, key) => (err ? reject(err) : resolve(key))));

/**
 * Hash de senha com scrypt (memória alta; recomendado pelo OWASP). Formato autodescritivo
 * `scrypt$N$r$p$sal$hash` para permitir subir os parâmetros sem quebrar senhas antigas.
 */
const PARAMS = { N: 2 ** 16, r: 8, p: 1 } as const;
const KEYLEN = 64;
const maxmem = (N: number, r: number) => 128 * N * r * 2;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, KEYLEN, { ...PARAMS, maxmem: maxmem(PARAMS.N, PARAMS.r) });
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, saltB64, hashB64] = stored.split("$");
  if (alg !== "scrypt" || !n || !r || !p || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64url");
  const N = Number(n), R = Number(r), P = Number(p);
  const key = await scrypt(password.normalize("NFKC"), Buffer.from(saltB64, "base64url"), expected.length, { N, r: R, p: P, maxmem: maxmem(N, R) });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export const needsRehash = (stored: string) => !stored.startsWith(`scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$`);

/** Hash usado quando o e-mail não existe: o tempo de resposta do login fica igual (sem enumeração por tempo). */
let dummy: string | null = null;
export async function dummyVerify(password: string) {
  dummy ??= await hashPassword(randomBytes(12).toString("hex"));
  await verifyPassword(password, dummy);
}

/** Segredo aleatório para cookies e links (256 bits). O banco guarda só o SHA-256. */
export const randomToken = () => randomBytes(32).toString("base64url");
export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
export const keyHash = (v: string, salt: string) => createHash("sha256").update(`${salt}:${v}`).digest("hex").slice(0, 40);

/** Senhas muito comuns (amostra das listas públicas de vazamentos) — recusadas no cadastro e na troca. */
const COMMON = new Set([
  "1234567890", "12345678910", "123456789a", "qwertyuiop", "1q2w3e4r5t", "password123", "password1!", "senha12345", "senha123456",
  "abcdefghij", "0123456789", "1111111111", "aaaaaaaaaa", "qwerty1234", "iloveyou12", "brasil1234", "mudar12345", "admin12345",
  "seomaster1", "seomaster123", "youtube123", "1234567890a", "a123456789", "minhasenha", "minhasenha1", "senhasenha", "passw0rd123",
]);

/** Valida a senha além do tamanho: lista de senhas comuns, repetições e partes do e-mail/nome. */
export function passwordProblem(password: string, ctx: { email?: string; name?: string } = {}): string | null {
  const p = password.toLowerCase();
  if (COMMON.has(p)) return "Esta senha é muito comum. Escolha outra.";
  if (/^(.)\1+$/.test(p)) return "A senha não pode repetir um único caractere.";
  const local = ctx.email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4 && p.includes(local)) return "A senha não pode conter o seu e-mail.";
  if (ctx.name && ctx.name.trim().length >= 4 && p === ctx.name.trim().toLowerCase().replace(/\s+/g, "")) return "A senha não pode ser o seu nome.";
  return null;
}

/** Descrição curta do dispositivo a partir do User-Agent (exibição nas sessões ativas). */
export function deviceLabel(ua: string): string {
  if (!ua) return "Dispositivo desconhecido";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /node|undici|curl|python/i.test(ua) ? "Cliente de API" : "Navegador";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} · ${os}` : browser;
}
