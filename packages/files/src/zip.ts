import { open } from "node:fs/promises";

/**
 * Leitura do diretório central de um ZIP (sem extrair nada): nomes, tamanhos, compressão e
 * criptografia de cada entrada. Usado para conferir a estrutura real de DOCX/XLSX/PPTX e para
 * inspecionar ZIPs enviados (bombas de compressão, caminhos perigosos, executáveis).
 */
export type ZipEntry = { name: string; compressed: number; uncompressed: number; encrypted: boolean; method: number; dir: boolean };
export class ZipError extends Error {}

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const Z64_LOC = 0x07064b50;
const Z64_EOCD = 0x06064b50;
const MAX_ENTRIES = 100_000;

export async function readZipDirectory(path: string): Promise<ZipEntry[]> {
  const fh = await open(path, "r");
  try {
    const { size } = await fh.stat();
    if (size < 22) throw new ZipError("Arquivo ZIP incompleto.");
    const tailLen = Math.min(size, 65_557);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let at = -1;
    for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === EOCD) { at = i; break; }
    if (at < 0) throw new ZipError("Estrutura ZIP não encontrada.");
    let count = tail.readUInt16LE(at + 10);
    let cdSize = tail.readUInt32LE(at + 12);
    let cdOffset = tail.readUInt32LE(at + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      // ZIP64: localizador logo antes do EOCD.
      const loc = at - 20;
      if (loc < 0 || tail.readUInt32LE(loc) !== Z64_LOC) throw new ZipError("ZIP64 inválido.");
      const z64Off = Number(tail.readBigUInt64LE(loc + 8));
      const z = Buffer.alloc(56);
      await fh.read(z, 0, 56, z64Off);
      if (z.readUInt32LE(0) !== Z64_EOCD) throw new ZipError("ZIP64 inválido.");
      count = Number(z.readBigUInt64LE(32));
      cdSize = Number(z.readBigUInt64LE(40));
      cdOffset = Number(z.readBigUInt64LE(48));
    }
    if (count > MAX_ENTRIES) throw new ZipError(`ZIP com entradas demais (${count}).`);
    if (cdOffset + cdSize > size || cdSize > 64 * 1024 * 1024) throw new ZipError("Diretório do ZIP inválido.");
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);
    const out: ZipEntry[] = [];
    let p = 0;
    while (p + 46 <= cd.length && out.length < count) {
      if (cd.readUInt32LE(p) !== CEN) throw new ZipError("Entrada do ZIP inválida.");
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      let compressed = cd.readUInt32LE(p + 20);
      let uncompressed = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString(flags & 0x800 ? "utf8" : "latin1");
      // Campo extra ZIP64 com os tamanhos reais.
      if (compressed === 0xffffffff || uncompressed === 0xffffffff) {
        let e = p + 46 + nameLen;
        const end = e + extraLen;
        while (e + 4 <= end) {
          const id = cd.readUInt16LE(e), len = cd.readUInt16LE(e + 2);
          if (id === 0x0001) {
            let q = e + 4;
            if (uncompressed === 0xffffffff) { uncompressed = Number(cd.readBigUInt64LE(q)); q += 8; }
            if (compressed === 0xffffffff) compressed = Number(cd.readBigUInt64LE(q));
            break;
          }
          e += 4 + len;
        }
      }
      out.push({ name, compressed, uncompressed, encrypted: Boolean(flags & 1), method, dir: name.endsWith("/") });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  } finally {
    await fh.close();
  }
}
