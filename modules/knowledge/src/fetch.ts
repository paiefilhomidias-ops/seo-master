import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

/*
 * Leitura de páginas públicas com proteção contra SSRF: só http/https, portas
 * 80/443, nada de endereços privados, locais ou de metadados (inclusive após
 * redirecionamentos), tempo e tamanho limitados. O conteúdo é tratado como dado
 * não confiável pelo restante do sistema.
 */

export class FetchError extends Error {}
export type Lookup = (host: string) => Promise<{ address: string }[]>;
export type SafeFetchDeps = { fetch?: typeof fetch; lookup?: Lookup; maxBytes?: number; timeoutMs?: number };

function privateV4(ip: string) {
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
export function isPrivateAddress(ip: string) {
  if (isIP(ip) === 4) return privateV4(ip);
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isIP(v.slice(7)) === 4 ? privateV4(v.slice(7)) : true;
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff");
}

async function checkUrl(raw: string, lookup: Lookup) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new FetchError("Endereço inválido.");
  }
  if (!["http:", "https:"].includes(u.protocol)) throw new FetchError("Só links http ou https.");
  if (u.port && !["80", "443"].includes(u.port)) throw new FetchError("Porta não permitida.");
  if (u.username || u.password) throw new FetchError("Links com usuário e senha não são aceitos.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) throw new FetchError("Endereço local não permitido.");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host).catch(() => {
    throw new FetchError("Não foi possível encontrar o site.");
  });
  if (!addrs.length || addrs.some((x) => isPrivateAddress(x.address))) throw new FetchError("Endereço privado ou interno não permitido.");
  return u;
}

export async function safeFetch(raw: string, deps: SafeFetchDeps = {}) {
  const lookup: Lookup = deps.lookup ?? ((h) => dnsLookup(h, { all: true }));
  const max = deps.maxBytes ?? 5 * 1024 * 1024;
  let url = raw;
  for (let hop = 0; hop < 4; hop++) {
    const u = await checkUrl(url, lookup);
    let res: Response;
    try {
      res = await (deps.fetch ?? fetch)(u.toString(), { redirect: "manual", headers: { "user-agent": "SEO-Master-Knowledge/1.0 (+leitura de fonte autorizada pelo usuário)", accept: "text/html,text/plain,application/pdf;q=0.9,*/*;q=0.5" }, signal: AbortSignal.timeout(deps.timeoutMs ?? 20_000) });
    } catch {
      throw new FetchError("Não foi possível acessar a página (tempo esgotado ou recusada).");
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, u).toString();
      continue;
    }
    if (!res.ok) throw new FetchError(`A página respondeu com erro ${res.status}.`);
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > max) throw new FetchError("Página grande demais para importar.");
    const reader = res.body?.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > max) throw new FetchError("Página grande demais para importar.");
        parts.push(value);
      }
    }
    return { url: u.toString(), contentType: (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase(), body: Buffer.concat(parts) };
  }
  throw new FetchError("Redirecionamentos demais.");
}
