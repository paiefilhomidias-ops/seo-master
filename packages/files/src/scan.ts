import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { connect } from "node:net";
import { promisify } from "node:util";
import { extOf } from "@seo-master/contracts";
import { fileContains, IntakeError, type Identified } from "./detect";
import type { ZipEntry } from "./zip";

const run = promisify(execFile);

/**
 * Verificação de segurança do conteúdo enviado (tratado SEMPRE como não confiável).
 *  - Estrutural (sempre): executáveis disfarçados, macros do Office, PDF com JavaScript/anexos/ações
 *    de execução, SVG ativo, ZIP com bomba de compressão/caminhos perigosos/executáveis/criptografia,
 *    e a assinatura de teste EICAR.
 *  - Antivírus (opcional): ClamAV pelo protocolo do clamd (`CLAMAV_HOST`), quando configurado.
 * Não é uma garantia absoluta: é uma barreira em camadas, e o conteúdo nunca é executado.
 */
export type ScanResult = { verdict: "clean" | "blocked"; engine: string; findings: string[]; at: string };
export type ClamdConfig = { host: string; port: number; timeoutMs?: number };

const EICAR = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!");
const DANGEROUS_EXT = new Set(["exe", "dll", "com", "scr", "bat", "cmd", "msi", "msp", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "jar", "apk", "app", "lnk", "reg", "sh", "cpl", "pif", "dmg", "pkg", "deb", "rpm", "iso", "docm", "xlsm", "pptm", "dotm", "xltm", "potm"]);
const NESTED_ARCHIVES = new Set(["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "cab"]);
export const ZIP_RULES = { maxEntries: 10_000, maxTotalBytes: 4 * 1024 ** 3, maxRatio: 200, ratioMinBytes: 20 * 1024 ** 2 };

export function zipFindings(entries: ZipEntry[], office: boolean): string[] {
  const out: string[] = [];
  if (entries.length > ZIP_RULES.maxEntries) out.push(`Arquivos demais dentro do ZIP (${entries.length}).`);
  const total = entries.reduce((s, e) => s + e.uncompressed, 0);
  if (total > ZIP_RULES.maxTotalBytes) out.push("Conteúdo descompactado grande demais (possível bomba de compressão).");
  for (const e of entries) {
    const n = e.name.replace(/\\/g, "/");
    if (n.startsWith("/") || /^[A-Za-z]:/.test(n) || n.split("/").includes("..")) { out.push(`Caminho perigoso dentro do ZIP: ${e.name.slice(0, 80)}`); break; }
  }
  if (entries.some((e) => e.uncompressed > ZIP_RULES.ratioMinBytes && e.compressed > 0 && e.uncompressed / e.compressed > ZIP_RULES.maxRatio)) out.push("Taxa de compressão suspeita (possível bomba de compressão).");
  if (entries.some((e) => e.encrypted)) out.push("Conteúdo protegido por senha: não é possível verificar.");
  if (office) {
    if (entries.some((e) => /(^|\/)vbaProject\.bin$/i.test(e.name))) out.push("Documento com macros (VBA).");
    if (entries.some((e) => /(^|\/)activeX\//i.test(e.name))) out.push("Documento com controles ActiveX.");
    if (entries.some((e) => /embeddings\/.*\.(exe|dll|bat|cmd|scr|js|vbs|ps1|bin)$/i.test(e.name) && !/vbaProject/i.test(e.name))) out.push("Documento com executável incorporado.");
  } else {
    const bad = entries.filter((e) => DANGEROUS_EXT.has(extOf(e.name)));
    if (bad.length) out.push(`Executáveis ou scripts dentro do ZIP: ${bad.slice(0, 3).map((e) => e.name.split("/").pop()).join(", ")}.`);
    const nested = entries.filter((e) => NESTED_ARCHIVES.has(extOf(e.name)));
    if (nested.length) out.push(`Arquivo compactado dentro do ZIP (${nested[0]!.name.split("/").pop()}): não é inspecionado.`);
  }
  return out;
}

/** SVG só é aceito sem conteúdo ativo (scripts, eventos, objetos externos, entidades XML). */
export function svgFindings(text: string): string[] {
  const out: string[] = [];
  if (/<script[\s>]/i.test(text)) out.push("SVG com script.");
  if (/\son[a-z]+\s*=/i.test(text)) out.push("SVG com atributos de evento (on…).");
  if (/javascript:|vbscript:|data:text\/html/i.test(text)) out.push("SVG com link executável.");
  if (/<(foreignObject|iframe|embed|object|audio|video)[\s>/]/i.test(text)) out.push("SVG com conteúdo incorporado.");
  if (/<!ENTITY|<!DOCTYPE/i.test(text)) out.push("SVG com DOCTYPE/entidades XML.");
  if (/(xlink:)?href\s*=\s*["']\s*(https?:|\/\/|file:)/i.test(text)) out.push("SVG com referência externa.");
  return out;
}

async function pdfFindings(path: string): Promise<string[]> {
  const out: string[] = [];
  // pdfinfo -js imprime o JavaScript do documento (inclusive em fluxos comprimidos).
  try {
    const { stdout } = await run("pdfinfo", ["-js", path], { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
    const js = stdout.split(/\n/).findIndex((l) => /^(Name Dictionary|Field Activation|Page \d+ Open|Document (Open|Close|Will))/i.test(l));
    if (js >= 0) out.push("PDF com JavaScript.");
  } catch (e) {
    const msg = (e as { stderr?: string }).stderr ?? "";
    if (/Incorrect password|encrypted/i.test(msg)) out.push("PDF protegido por senha: não é possível verificar.");
    else throw new IntakeError("Não foi possível ler o PDF (arquivo corrompido).");
  }
  try {
    const { stdout } = await run("pdfdetach", ["-list", path], { timeout: 60_000 });
    const n = Number(stdout.match(/(\d+)\s+embedded files?/i)?.[1] ?? 0);
    if (n > 0) out.push(`PDF com ${n} arquivo(s) anexado(s).`);
  } catch {
    /* sem pdfdetach: a busca abaixo cobre o caso sem compressão */
  }
  const hit = await fileContains(path, [Buffer.from("/Launch"), Buffer.from("/EmbeddedFile"), Buffer.from("/RichMedia")]);
  if (hit) out.push(`PDF com ação ou conteúdo incorporado (${hit.toString().slice(1)}).`);
  return [...new Set(out)];
}

async function oleMacros(path: string) {
  // Projetos VBA ficam no fluxo "_VBA_PROJECT" (nomes do diretório OLE em UTF-16).
  return (await fileContains(path, [Buffer.from("_VBA_PROJECT", "utf16le")])) ? ["Documento com macros (VBA)."] : [];
}

/** Protocolo zINSTREAM do clamd: o arquivo é enviado em blocos; a resposta diz OK ou FOUND. */
export async function clamdScan(path: string, cfg: ClamdConfig): Promise<{ infected: boolean; signature: string | null }> {
  return new Promise((resolve, reject) => {
    const sock = connect({ host: cfg.host, port: cfg.port });
    const timer = setTimeout(() => { sock.destroy(); reject(new Error("Tempo esgotado no antivírus.")); }, cfg.timeoutMs ?? 120_000);
    let reply = "";
    sock.on("error", (e) => { clearTimeout(timer); reject(e); });
    sock.on("data", (d) => { reply += d.toString(); });
    sock.on("end", () => {
      clearTimeout(timer);
      const r = reply.replace(/\0/g, "").trim();
      if (/:\s*OK$/.test(r)) resolve({ infected: false, signature: null });
      else if (/FOUND$/.test(r)) resolve({ infected: true, signature: r.replace(/^stream:\s*/, "").replace(/\s*FOUND$/, "") });
      else reject(new Error(`Resposta inesperada do antivírus: ${r.slice(0, 120)}`));
    });
    sock.on("connect", () => {
      sock.write("zINSTREAM\0");
      const rs = createReadStream(path, { highWaterMark: 64 * 1024 });
      rs.on("data", (chunk) => {
        const b = chunk as Buffer;
        const len = Buffer.alloc(4);
        len.writeUInt32BE(b.length);
        if (!sock.write(Buffer.concat([len, b]))) rs.pause();
      });
      sock.on("drain", () => rs.resume());
      rs.on("end", () => sock.end(Buffer.alloc(4)));
      rs.on("error", (e) => { sock.destroy(); reject(e); });
    });
  });
}

export async function scanFile(path: string, id: Identified, opts: { clamd?: ClamdConfig | null } = {}): Promise<ScanResult> {
  const findings: string[] = [];
  const { size } = await stat(path);
  if (await fileContains(path, [EICAR], size <= 64 * 1024 * 1024 ? size : 1024 * 1024)) findings.push("Assinatura de teste antivírus (EICAR).");
  if (id.ext === "pdf") findings.push(...(await pdfFindings(path)));
  if (id.zip) findings.push(...zipFindings(id.zip, id.ext !== "zip"));
  if (id.ext === "doc" || id.ext === "xls" || id.ext === "ppt") findings.push(...(await oleMacros(path)));
  if (id.ext === "svg") findings.push(...svgFindings((await readFile(path)).toString("utf8")));
  let engine = "Verificação estrutural do SEO Master";
  if (opts.clamd) {
    let r: { infected: boolean; signature: string | null };
    try {
      r = await clamdScan(path, opts.clamd);
    } catch (e) {
      // Falha fechada: com antivírus configurado, nada entra sem a verificação.
      throw new IntakeError(`Antivírus indisponível no momento (${e instanceof Error ? e.message : "erro"}). Tente novamente em instantes.`, "unavailable");
    }
    engine += " + ClamAV";
    if (r.infected) findings.push(`Ameaça detectada pelo antivírus: ${r.signature}.`);
  }
  return { verdict: findings.length ? "blocked" : "clean", engine, findings, at: new Date().toISOString() };
}
