import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const OPT = { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 };

export type Block = { text: string; page?: number | null };
export class ExtractError extends Error {}
export type Extracted = { blocks: Block[]; meta: Record<string, unknown> };

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");

export function kindOf(name: string, mime: string | null) {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (ext === "docx" || mime?.includes("wordprocessingml")) return "docx";
  if (ext === "pptx" || mime?.includes("presentationml")) return "pptx";
  if (ext === "ppt" || mime === "application/vnd.ms-powerpoint") return "office-slides";
  if (["doc", "odt", "rtf"].includes(ext) || mime === "application/msword" || mime === "application/rtf" || mime?.includes("opendocument.text")) return "office";
  if (ext === "xlsx" || mime?.includes("spreadsheetml")) return "xlsx";
  if (["xls", "ods"].includes(ext) || mime === "application/vnd.ms-excel" || mime?.includes("opendocument.spreadsheet")) return "office-sheet";
  if (ext === "csv" || mime === "text/csv") return "csv";
  if (["srt", "vtt"].includes(ext)) return "subtitle";
  if (["html", "htm"].includes(ext) || mime === "text/html") return "html";
  if (["txt", "md", "markdown"].includes(ext) || mime?.startsWith("text/")) return "text";
  return null;
}
export const SUPPORTED = "PDF, DOC, DOCX, ODT, RTF, PPT, PPTX, XLSX, XLS, ODS, CSV, TXT, Markdown, HTML, SRT e VTT";

/** PDF com texto (pdftotext): um bloco por página. PDFs só de imagem não têm texto (OCR não disponível). */
async function pdf(path: string): Promise<Extracted> {
  let out: string;
  try {
    out = (await run("pdftotext", ["-layout", "-enc", "UTF-8", path, "-"], OPT)).stdout;
  } catch {
    throw new ExtractError("Não foi possível ler o PDF (arquivo protegido ou corrompido).");
  }
  const pages = out.split("\f");
  if (pages.at(-1)?.trim() === "") pages.pop();
  const blocks = pages.map((t, i) => ({ text: t.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n"), page: i + 1 }));
  return { blocks, meta: { pages: pages.length } };
}

/** DOCX: parágrafos, títulos (estilos Heading/Título) e tabelas. */
async function docx(path: string): Promise<Extracted> {
  let xml: string;
  try {
    xml = (await run("unzip", ["-p", path, "word/document.xml"], OPT)).stdout;
  } catch {
    throw new ExtractError("Não foi possível ler o DOCX.");
  }
  const paras = xml.split(/<\/w:p>/).map((p) => {
    const style = p.match(/<w:pStyle w:val="([^"]+)"/)?.[1] ?? "";
    const text = decode(p.replace(/<w:tab\/>/g, " ").replace(/<w:br\/>/g, "\n").replace(/<\/w:tc>/g, " | ").replace(/<[^>]+>/g, "")).trim();
    return /^(heading|ttulo|titulo|title)/i.test(style) && text ? `# ${text}` : text;
  });
  return { blocks: [{ text: paras.filter(Boolean).join("\n\n") }], meta: {} };
}

/** DOC/ODT/RTF (e XLS/ODS) convertidos pelo LibreOffice no servidor. */
async function office(path: string, target: "txt:Text" | "csv"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sm-kb-office-"));
  try {
    await run("soffice", ["--headless", "--norestore", `-env:UserInstallation=file://${dir}/profile`, "--convert-to", target, "--outdir", dir, path], { ...OPT, timeout: 180_000 });
    const f = (await readdir(dir)).find((x) => x.endsWith(target === "csv" ? ".csv" : ".txt"));
    if (!f) throw new Error("sem saída");
    return (await readFile(join(dir, f))).toString("utf8");
  } catch {
    throw new ExtractError("Não foi possível converter o documento (LibreOffice).");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Converte um documento do Office (DOC/DOCX/RTF/PPT/PPTX/XLS…) para PDF com o LibreOffice. */
export async function convertToPdf(path: string, outDir: string): Promise<string> {
  try {
    await run("soffice", ["--headless", "--norestore", `-env:UserInstallation=file://${outDir}/profile`, "--convert-to", "pdf", "--outdir", outDir, path], { ...OPT, timeout: 240_000 });
  } catch {
    throw new ExtractError("Não foi possível converter o documento (LibreOffice).");
  }
  const f = (await readdir(outDir)).find((x) => x.endsWith(".pdf"));
  if (!f) throw new ExtractError("A conversão do documento não gerou páginas.");
  return join(outDir, f);
}

/** Linhas de planilha como texto "coluna: valor | …", com o cabeçalho como chaves. */
function tableText(rows: string[][], title: string) {
  const [head, ...rest] = rows.filter((r) => r.some((c) => c.trim()));
  if (!head) return "";
  const keys = head.map((h, i) => h.trim() || `coluna ${i + 1}`);
  const lines = rest.map((r, i) => `Linha ${i + 2}: ${r.map((c, j) => (c.trim() ? `${keys[j] ?? `coluna ${j + 1}`}: ${c.trim()}` : "")).filter(Boolean).join(" | ")}`);
  const groups: string[] = [];
  for (let i = 0; i < lines.length; i += 25) groups.push(lines.slice(i, i + 25).join("\n"));
  return [`# ${title}`, `Colunas: ${keys.join(", ")}`, ...groups].join("\n\n");
}

export function parseCsv(s: string): string[][] {
  const sep = (s.split("\n")[0]?.match(/;/g)?.length ?? 0) > (s.split("\n")[0]?.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** XLSX: todas as planilhas (strings compartilhadas, células inline e números). */
/** XLSX: linhas de todas as planilhas (strings compartilhadas, células inline e números). */
export async function readXlsxSheets(path: string): Promise<{ name: string; rows: string[][] }[]> {
  const unz = async (entry: string) => (await run("unzip", ["-p", path, entry], OPT).catch(() => ({ stdout: "" }))).stdout;
  const wb = await unz("xl/workbook.xml");
  if (!wb) throw new ExtractError("Não foi possível ler a planilha.");
  const shared = [...(await unz("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => decode(m[1]!.replace(/<[^>]+>/g, "")));
  const sheets = [...wb.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*\/>/g)].map((m) => decode(m[1]!));
  const out: { name: string; rows: string[][] }[] = [];
  for (const [i, name] of sheets.entries()) {
    const xml = await unz(`xl/worksheets/sheet${i + 1}.xml`);
    const rows = [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
      const cells: string[] = [];
      for (const c of r[1]!.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = c[1]!.match(/r="([A-Z]+)\d+"/)?.[1] ?? "";
        const col = [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const t = c[1]!.match(/t="([^"]+)"/)?.[1];
        const v = c[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? c[2]?.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? "";
        cells[col >= 0 ? col : cells.length] = t === "s" ? shared[Number(v)] ?? "" : decode(v);
      }
      return Array.from(cells, (x) => x ?? "");
    });
    out.push({ name, rows });
  }
  return out;
}

async function xlsx(path: string): Promise<Extracted> {
  const sheets = await readXlsxSheets(path);
  const blocks: Block[] = [];
  for (const sh of sheets) {
    const text = tableText(sh.rows, `Planilha: ${sh.name}`);
    if (text) blocks.push({ text });
  }
  return { blocks, meta: { sheets: sheets.map((s) => s.name) } };
}

/** XLS/ODS → CSV (primeira planilha) pelo LibreOffice. */
export async function officeSheetCsv(path: string) {
  return parseCsv(await office(path, "csv"));
}

/** PPTX: texto de cada slide (caixas de texto e tabelas), um bloco por slide. */
async function pptx(path: string): Promise<Extracted> {
  const list = (await run("unzip", ["-Z1", path], OPT).catch(() => ({ stdout: "" }))).stdout.split("\n");
  const slides = list.map((n) => n.match(/^ppt\/slides\/slide(\d+)\.xml$/)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
  if (!slides.length) throw new ExtractError("Não foi possível ler a apresentação.");
  const blocks: Block[] = [];
  for (const n of slides) {
    const xml = (await run("unzip", ["-p", path, `ppt/slides/slide${n}.xml`], OPT).catch(() => ({ stdout: "" }))).stdout;
    const paras = xml.split(/<\/a:p>/).map((p) => decode([...p.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => m[1]).join(""))).map((t) => t.trim()).filter(Boolean);
    blocks.push({ text: `# Slide ${n}\n\n${paras.join("\n")}`, page: n });
  }
  return { blocks, meta: { slides: slides.length } };
}

/** HTML → texto: remove scripts/estilos/navegação, preserva títulos e parágrafos. */
export function htmlToText(html: string) {
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? "");
  const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html)
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, (_, t) => `\n\n# ${t.replace(/<[^>]+>/g, "").trim()}\n\n`)
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/section|\/article|\/blockquote|\/h\d)[^>]*>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, " ");
  const text = decode(body).replace(/[ \t]+/g, " ").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { title, text };
}

export function subtitleText(s: string) {
  return s
    .replace(/^WEBVTT.*$/m, "")
    .split(/\n\s*\n/)
    .map((b) => b.split("\n").filter((l) => l.trim() && !/^\d+$/.test(l.trim()) && !/-->/.test(l)).join(" "))
    .filter(Boolean)
    .join("\n");
}

/** Extrai o texto de um arquivo; lança ExtractError quando não há leitura possível (nunca “finge” sucesso). */
export async function extractFile(path: string, name: string, mime: string | null): Promise<Extracted> {
  const k = kindOf(name, mime);
  if (!k) throw new ExtractError(`Formato não suportado. Use ${SUPPORTED}.`);
  if (k === "pdf") return pdf(path);
  if (k === "docx") return docx(path);
  if (k === "xlsx") return xlsx(path);
  if (k === "pptx") return pptx(path);
  if (k === "office-slides") {
    const dir = await mkdtemp(join(tmpdir(), "sm-ppt-"));
    try {
      const r = await pdf(await convertToPdf(path, dir));
      return { blocks: r.blocks.map((b) => ({ ...b, text: `# Slide ${b.page}\n\n${b.text}` })), meta: { slides: r.meta.pages, converted: "LibreOffice" } };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  if (k === "office") return { blocks: [{ text: await office(path, "txt:Text") }], meta: { converted: "LibreOffice" } };
  if (k === "office-sheet") return { blocks: [{ text: tableText(parseCsv(await office(path, "csv")), "Planilha") }], meta: { converted: "LibreOffice", note: "Somente a primeira planilha" } };
  const raw = (await readFile(path)).toString("utf8");
  if (/\u0000/.test(raw.slice(0, 4_000))) throw new ExtractError("O arquivo não é texto legível.");
  if (k === "csv") return { blocks: [{ text: tableText(parseCsv(raw), "Planilha") }], meta: {} };
  if (k === "subtitle") return { blocks: [{ text: subtitleText(raw) }], meta: { transcript: true } };
  if (k === "html") {
    const h = htmlToText(raw);
    return { blocks: [{ text: h.text }], meta: { title: h.title } };
  }
  return { blocks: [{ text: raw }], meta: {} };
}
