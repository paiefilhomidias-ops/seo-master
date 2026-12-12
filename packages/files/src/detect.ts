import { open, stat } from "node:fs/promises";
import { FILE_FORMATS, extOf, isFileExt, type FileExt, type FileFamily } from "@seo-master/contracts";
import { readZipDirectory, ZipError, type ZipEntry } from "./zip";

/** Recusa na entrada (tipo, estrutura ou segurança): o arquivo não é guardado. */
export class IntakeError extends Error {
  constructor(message: string, readonly reason: "type" | "size" | "security" | "empty" | "quota" | "unavailable" = "type") {
    super(message);
  }
}

export type Identified = { ext: FileExt; mime: string; family: FileFamily; zip: ZipEntry[] | null };

const HEAD = 64 * 1024;
const TEXT_MAX = 100 * 1024 * 1024;
const OOXML: Partial<Record<FileExt, string>> = { docx: "word/document.xml", xlsx: "xl/workbook.xml", pptx: "ppt/presentation.xml" };
const OLE_STREAM: Partial<Record<FileExt, string[]>> = { doc: ["WordDocument"], xls: ["Workbook", "Book"], ppt: ["PowerPoint Document"] };
const utf16 = (s: string) => Buffer.from(s, "utf16le");

export async function readHead(path: string, n = HEAD) {
  const fh = await open(path, "r");
  try {
    const { size } = await fh.stat();
    const b = Buffer.alloc(Math.min(size, n));
    await fh.read(b, 0, b.length, 0);
    return b;
  } finally {
    await fh.close();
  }
}

/** Procura uma sequência de bytes no arquivo inteiro, em blocos (sem carregar tudo na memória). */
export async function fileContains(path: string, needles: Buffer[], maxBytes = 512 * 1024 * 1024) {
  const fh = await open(path, "r");
  try {
    const chunk = 4 * 1024 * 1024;
    const overlap = Math.max(...needles.map((n) => n.length));
    const buf = Buffer.alloc(chunk + overlap);
    let pos = 0;
    let carry = 0;
    while (pos < maxBytes) {
      const { bytesRead } = await fh.read(buf, carry, chunk, pos);
      if (!bytesRead) break;
      const view = buf.subarray(0, carry + bytesRead);
      for (const n of needles) if (view.includes(n)) return n;
      carry = Math.min(overlap, view.length);
      view.copy(buf, 0, view.length - carry);
      pos += bytesRead;
    }
    return null;
  } finally {
    await fh.close();
  }
}

/** O que o conteúdo realmente é, pela assinatura (independente do nome). */
export function sniff(h: Buffer): string | null {
  const ascii = (a: number, b: number) => h.subarray(a, b).toString("latin1");
  const starts = (...b: number[]) => b.every((x, i) => h[i] === x);
  if (starts(0x4d, 0x5a)) return "executável do Windows";
  if (starts(0x7f, 0x45, 0x4c, 0x46)) return "executável (ELF)";
  if (starts(0xcf, 0xfa, 0xed, 0xfe) || starts(0xfe, 0xed, 0xfa, 0xcf) || starts(0xca, 0xfe, 0xba, 0xbe)) return "executável (Mach-O/Java)";
  if (ascii(0, 2) === "#!") return "script executável";
  if (h.subarray(0, 1024).includes(Buffer.from("%PDF-"))) return "pdf";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpg";
  if (ascii(0, 4) === "GIF8") return "gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "wav";
  if (ascii(0, 4) === "OggS") return "ogg";
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) return "webm";
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return "ole";
  if (starts(0x50, 0x4b, 0x03, 0x04) || starts(0x50, 0x4b, 0x05, 0x06)) return "zip";
  if (ascii(4, 8) === "ftyp") return ascii(8, 12) === "qt  " ? "mov" : /^M4[AB] /.test(ascii(8, 12)) ? "m4a" : "mp4";
  if (["moov", "mdat", "wide", "free"].includes(ascii(4, 8))) return "mov";
  if (ascii(0, 3) === "ID3") return "mp3";
  if (h[0] === 0xff && h.length > 1 && (h[1]! & 0xf6) === 0xf0) return "aac";
  if (h[0] === 0xff && h.length > 1 && (h[1]! & 0xe0) === 0xe0) return "mp3";
  if (ascii(0, 5) === "{\\rtf") return "rtf";
  if (ascii(0, 7) === "Rar!\x1a\x07" || ascii(0, 6) === "Rar!\x1a\x07") return "rar";
  if (starts(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)) return "7z";
  if (starts(0x1f, 0x8b)) return "gzip";
  return null;
}

const EXEC = new Set(["executável do Windows", "executável (ELF)", "executável (Mach-O/Java)", "script executável"]);

async function validUtf8(path: string, size: number) {
  if (size > TEXT_MAX) throw new IntakeError("Arquivo de texto acima de 100 MB.", "size");
  const { readFile } = await import("node:fs/promises");
  const buf = await readFile(path);
  if (buf.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    // Textos antigos em Latin-1/Windows-1252: aceitos se não houver bytes de controle.
    return /[\x00-\x08\x0e-\x1f]/.test(buf.toString("latin1")) ? null : buf.toString("latin1");
  }
}

/**
 * Identifica o tipo REAL do arquivo e recusa quando o conteúdo não corresponde à extensão.
 * Não basta a extensão estar na lista: assinatura, estrutura (ZIP/OLE) e texto são conferidos.
 */
export async function identify(path: string, originalName: string): Promise<Identified> {
  const ext = extOf(originalName);
  if (!ext || !isFileExt(ext)) throw new IntakeError(`Formato não suportado${ext ? ` (.${ext})` : ""}. Envie documentos, planilhas, apresentações, imagens, áudios, vídeos ou ZIP.`);
  const { size } = await stat(path);
  if (!size) throw new IntakeError("Arquivo vazio.", "empty");
  const h = await readHead(path);
  const real = sniff(h);
  if (real && EXEC.has(real)) throw new IntakeError(`Conteúdo recusado: o arquivo é um ${real}, não um .${ext}.`, "security");
  const fmt = FILE_FORMATS[ext];
  const ok = (zip: ZipEntry[] | null = null): Identified => ({ ext, mime: fmt.mime, family: fmt.family, zip });
  const mismatch = (what?: string | null) => new IntakeError(`O conteúdo não corresponde à extensão .${ext}${what ? ` (parece ser ${what.toUpperCase()})` : ""}.`);

  switch (ext) {
    case "pdf":
      if (real !== "pdf") throw mismatch(real);
      return ok();
    case "png": case "gif": case "webp": case "wav": case "ogg": case "webm": case "rtf": case "mov":
      if (real !== ext && !(ext === "mov" && real === "mp4")) throw mismatch(real);
      if (ext === "webm" && !h.subarray(0, 64).includes(Buffer.from("webm"))) throw mismatch("Matroska/MKV");
      return ok();
    case "jpg": case "jpeg":
      if (real !== "jpg") throw mismatch(real);
      return ok();
    case "mp4":
      if (real !== "mp4" && real !== "mov" && real !== "m4a") throw mismatch(real);
      return ok();
    case "m4a":
      if (real !== "m4a" && real !== "mp4") throw mismatch(real);
      return ok();
    case "mp3":
      if (real !== "mp3") throw mismatch(real);
      return ok();
    case "aac":
      if (real !== "aac" && h.subarray(0, 4).toString("latin1") !== "ADIF") throw mismatch(real);
      return ok();
    case "doc": case "xls": case "ppt": {
      if (real !== "ole") throw mismatch(real);
      const found = await fileContains(path, OLE_STREAM[ext]!.map(utf16), 256 * 1024 * 1024);
      if (!found) throw new IntakeError(`O arquivo não tem a estrutura de um .${ext} (documento do Office com outro conteúdo).`);
      return ok();
    }
    case "docx": case "xlsx": case "pptx": case "zip": {
      if (real !== "zip") throw mismatch(real);
      let entries: ZipEntry[];
      try {
        entries = await readZipDirectory(path);
      } catch (e) {
        throw new IntakeError(e instanceof ZipError ? e.message : "Não foi possível ler o arquivo compactado.");
      }
      if (ext !== "zip") {
        const names = new Set(entries.map((e) => e.name));
        if (!names.has("[Content_Types].xml") || !names.has(OOXML[ext]!)) throw new IntakeError(`O arquivo não tem a estrutura de um .${ext}.`);
      }
      return ok(entries);
    }
    case "svg": {
      const t = await validUtf8(path, size);
      if (!t || !/<svg[\s>]/i.test(t.slice(0, 4096))) throw mismatch(real);
      return ok();
    }
    case "txt": case "md": case "csv": case "json": {
      if (real && !["mp3", "aac"].includes(real)) throw mismatch(real);
      const t = await validUtf8(path, size);
      if (t === null) throw new IntakeError(`O arquivo não é texto legível (.${ext}).`);
      if (ext === "json") {
        try {
          JSON.parse(t);
        } catch {
          throw new IntakeError("JSON inválido.");
        }
      }
      return ok();
    }
  }
  throw new IntakeError("Formato não suportado.");
}
