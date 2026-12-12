import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { FileExt, PreviewKind } from "@seo-master/contracts";
import { convertToPdf, ExtractError, extractFile, officeSheetCsv, parseCsv, readXlsxSheets } from "./extract";
import type { ZipEntry } from "./zip";

const run = promisify(execFile);
const OPT = { timeout: 180_000, maxBuffer: 32 * 1024 * 1024 };

/** Metadados de pré-visualização guardados no banco (as chaves internas NUNCA vão para o cliente). */
export type PreviewMeta = {
  kind: PreviewKind;
  pages?: number | null;
  pagesRendered?: number | null;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  codec?: string | null;
  sheets?: string[] | null;
  entries?: number | null;
  hasText?: boolean;
  note?: string | null;
  /** Chaves internas no armazenamento. */
  thumbKey?: string | null;
  pageKeys?: string[];
  dataKey?: string | null;
  playable?: boolean;
  sha?: string;
};

export type ProcessOutput = { preview: PreviewMeta; text: string | null; derived: { key: string; path: string }[]; tmp: string };
export const MAX_EXCERPT = 100_000;
export const MAX_PAGES = 30;
const SHEET_ROWS = 500;
const SHEET_COLS = 50;
const ARCHIVE_ENTRIES = 2_000;
const PLAYABLE_VIDEO = new Set(["h264", "vp8", "vp9", "av1"]);
const PLAYABLE_AUDIO = new Set(["aac", "mp3", "opus", "vorbis", "flac", "pcm_s16le", "pcm_s24le", "pcm_f32le", "pcm_u8", "pcm_s32le"]);

type Probe = { streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number }[]; format?: { duration?: string } };
async function ffprobe(path: string): Promise<Probe> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", path], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  return JSON.parse(stdout) as Probe;
}

async function renderPages(pdf: string, dir: string): Promise<{ pages: number; files: string[] }> {
  const info = await run("pdfinfo", [pdf], { timeout: 60_000 }).catch(() => ({ stdout: "" }));
  const pages = Number(info.stdout.match(/^Pages:\s+(\d+)/m)?.[1] ?? 0);
  await run("pdftoppm", ["-png", "-r", "80", "-scale-to", "1100", "-f", "1", "-l", String(MAX_PAGES), pdf, join(dir, "p")], OPT);
  const files = (await readdir(dir)).filter((f) => /^p-\d+\.png$/.test(f)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  if (!files.length) throw new ExtractError("O documento não gerou páginas.");
  return { pages: pages || files.length, files: files.map((f) => join(dir, f)) };
}

async function thumbnail(src: string, out: string, seek?: number) {
  await run("ffmpeg", ["-v", "error", "-y", ...(seek ? ["-ss", String(seek)] : []), "-i", src, "-frames:v", "1", "-vf", "scale='min(480,iw)':-2", "-q:v", "4", out], { timeout: 60_000 });
}

const clip = (t: string | null) => (t ? t.slice(0, MAX_EXCERPT) : null);
const textOf = async (path: string, name: string, mime: string) => {
  const r = await extractFile(path, name, mime);
  const t = r.blocks.map((b) => b.text).join("\n\n").trim();
  return t || null;
};

/**
 * Processa um arquivo já validado: texto (para busca e agentes), páginas renderizadas, tabela,
 * miniatura, metadados de mídia. Nunca "inventa" conteúdo: o que falha fica marcado com o motivo.
 */
export async function processFile(input: { path: string; name: string; ext: FileExt; mime: string; zip: ZipEntry[] | null; keyPrefix: string }): Promise<ProcessOutput> {
  const { path, ext, name, mime, keyPrefix } = input;
  const dir = await mkdtemp(join(tmpdir(), "sm-file-"));
  const derived: { key: string; path: string }[] = [];
  const add = (key: string, p: string) => {
    derived.push({ key: `${keyPrefix}/${key}`, path: p });
    return `${keyPrefix}/${key}`;
  };
  try {
    switch (ext) {
      case "pdf": case "doc": case "docx": case "rtf": case "ppt": case "pptx": {
        let text: string | null = null;
        let textErr: string | null = null;
        try {
          text = await textOf(path, name, mime);
        } catch (e) {
          textErr = e instanceof Error ? e.message : "Falha na extração.";
        }
        let pdf = path;
        let pagesNote: string | null = null;
        let pageKeys: string[] = [];
        let pages: number | null = null;
        try {
          if (ext !== "pdf") pdf = await convertToPdf(path, dir);
          const r = await renderPages(pdf, dir);
          pages = r.pages;
          pageKeys = r.files.map((f, i) => add(`page-${i + 1}.png`, f));
          if (pages > MAX_PAGES) pagesNote = `Pré-visualização das primeiras ${MAX_PAGES} de ${pages} páginas; baixe para ver tudo.`;
        } catch (e) {
          pagesNote = e instanceof Error ? e.message : "Não foi possível renderizar as páginas.";
        }
        if (!pageKeys.length && !text) throw new ExtractError(textErr ?? pagesNote ?? "Não foi possível ler o documento.");
        const isSlides = ext === "ppt" || ext === "pptx";
        return {
          tmp: dir,
          text: clip(text),
          derived,
          preview: pageKeys.length
            ? { kind: "pages", pages, pagesRendered: pageKeys.length, pageKeys, thumbKey: pageKeys[0] ?? null, hasText: Boolean(text), note: pagesNote ?? (text ? null : "Sem texto selecionável (documento digitalizado/imagem); OCR não disponível.") }
            : { kind: "markdown", hasText: true, note: `Pré-visualização só do texto${isSlides ? " dos slides" : ""}: ${pagesNote}` },
        };
      }
      case "xlsx": case "xls": case "csv": {
        let sheets: { name: string; rows: string[][] }[];
        let note: string | null = null;
        if (ext === "xlsx") sheets = await readXlsxSheets(path);
        else if (ext === "csv") sheets = [{ name: name.replace(/\.csv$/i, ""), rows: parseCsv((await readFile(path)).toString("utf8")) }];
        else {
          sheets = [{ name: "Planilha 1", rows: await officeSheetCsv(path) }];
          note = "Formato antigo (.xls): pré-visualização da primeira planilha.";
        }
        const data = sheets.map((s) => ({ name: s.name, totalRows: s.rows.length, totalCols: Math.max(0, ...s.rows.map((r) => r.length)), rows: s.rows.slice(0, SHEET_ROWS).map((r) => r.slice(0, SHEET_COLS).map((c) => c.slice(0, 500))) }));
        if (data.some((s) => s.totalRows > SHEET_ROWS || s.totalCols > SHEET_COLS)) note = [note, `Pré-visualização limitada a ${SHEET_ROWS} linhas e ${SHEET_COLS} colunas por planilha.`].filter(Boolean).join(" ");
        const json = join(dir, "sheet.json");
        await writeFile(json, JSON.stringify(data));
        const text = await textOf(path, name, mime).catch(() => null);
        return { tmp: dir, text: clip(text), derived, preview: { kind: "sheet", sheets: data.map((s) => s.name), dataKey: add("sheet.json", json), hasText: Boolean(text), note } };
      }
      case "png": case "jpg": case "jpeg": case "webp": case "gif": {
        let p: Probe;
        try {
          p = await ffprobe(path);
        } catch {
          throw new ExtractError("A imagem está corrompida ou não pôde ser lida.");
        }
        const v = p.streams?.find((s) => s.codec_type === "video");
        if (!v?.width) throw new ExtractError("A imagem está corrompida ou não pôde ser lida.");
        const thumb = join(dir, "thumb.jpg");
        await thumbnail(path, thumb).catch(() => undefined);
        const hasThumb = (await readdir(dir)).includes("thumb.jpg");
        return { tmp: dir, text: null, derived, preview: { kind: "image", width: v.width, height: v.height ?? null, codec: v.codec_name ?? null, thumbKey: hasThumb ? add("thumb.jpg", thumb) : null } };
      }
      case "svg": {
        const t = (await readFile(path)).toString("utf8");
        const num = (a: string) => Number(t.match(new RegExp(`<svg[^>]*\\s${a}="([\\d.]+)`, "i"))?.[1] ?? NaN) || null;
        return { tmp: dir, text: null, derived, preview: { kind: "svg", width: num("width"), height: num("height") } };
      }
      case "mp3": case "wav": case "m4a": case "aac": case "ogg": {
        let p: Probe;
        try {
          p = await ffprobe(path);
        } catch {
          throw new ExtractError("O áudio está corrompido ou não pôde ser lido.");
        }
        const a = p.streams?.find((s) => s.codec_type === "audio");
        if (!a) throw new ExtractError("Nenhuma faixa de áudio encontrada.");
        const playable = PLAYABLE_AUDIO.has(a.codec_name ?? "");
        return { tmp: dir, text: null, derived, preview: { kind: playable ? "audio" : "none", codec: a.codec_name ?? null, durationSec: Number(p.format?.duration ?? 0) || null, playable, note: playable ? null : `O codec ${a.codec_name} não é reproduzido no navegador; baixe o arquivo.` } };
      }
      case "mp4": case "mov": case "webm": {
        let p: Probe;
        try {
          p = await ffprobe(path);
        } catch {
          throw new ExtractError("O vídeo está corrompido ou não pôde ser lido.");
        }
        const v = p.streams?.find((s) => s.codec_type === "video");
        const a = p.streams?.find((s) => s.codec_type === "audio");
        if (!v) throw new ExtractError("Nenhuma faixa de vídeo encontrada.");
        const duration = Number(p.format?.duration ?? 0) || null;
        const playable = PLAYABLE_VIDEO.has(v.codec_name ?? "") && (!a || PLAYABLE_AUDIO.has(a.codec_name ?? ""));
        const thumb = join(dir, "thumb.jpg");
        await thumbnail(path, thumb, duration && duration > 2 ? 1 : 0).catch(() => undefined);
        const hasThumb = (await readdir(dir)).includes("thumb.jpg");
        return {
          tmp: dir,
          text: null,
          derived,
          preview: {
            kind: playable ? "video" : "none",
            width: v.width ?? null,
            height: v.height ?? null,
            durationSec: duration,
            codec: [v.codec_name, a?.codec_name].filter(Boolean).join(" + "),
            playable,
            thumbKey: hasThumb ? add("thumb.jpg", thumb) : null,
            note: playable ? null : `O codec ${v.codec_name}${a ? `/${a.codec_name}` : ""} não é reproduzido no navegador; baixe o arquivo.`,
          },
        };
      }
      case "txt": case "md": case "json": {
        const t = (await readFile(path)).toString("utf8");
        return { tmp: dir, text: clip(t), derived, preview: { kind: ext === "md" ? "markdown" : "text", hasText: true, note: t.length > MAX_EXCERPT ? "Pré-visualização dos primeiros 100 mil caracteres." : null } };
      }
      case "zip": {
        const entries = (input.zip ?? []).filter((e) => !e.dir);
        const json = join(dir, "archive.json");
        await writeFile(json, JSON.stringify(entries.slice(0, ARCHIVE_ENTRIES).map((e) => ({ name: e.name, size: e.uncompressed }))));
        return { tmp: dir, text: null, derived, preview: { kind: "archive", entries: entries.length, dataKey: add("archive.json", json), note: entries.length > ARCHIVE_ENTRIES ? `Lista com os primeiros ${ARCHIVE_ENTRIES} itens.` : null } };
      }
    }
    return { tmp: dir, text: null, derived, preview: { kind: "none" } };
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}

/** Remove os temporários depois que os derivados foram gravados no armazenamento. */
export async function cleanupDerived(out: ProcessOutput) {
  await rm(out.tmp, { recursive: true, force: true });
}
