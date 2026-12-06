import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { dirname, join, resolve, sep } from "node:path";
import type { FileReader } from "@seo-master/module-ideas";

/** Armazenamento de arquivos. Local em desenvolvimento; Supabase Storage/S3 depois (mesma interface). */
export interface FileStorage extends FileReader {
  put(key: string, data: Buffer): Promise<void>;
  /** Exclusão definitiva (sem erro se já não existir). */
  remove(key: string): Promise<void>;
  /** Apaga uma "pasta" inteira (ex.: todos os arquivos de um workspace excluído). */
  removePrefix(prefix: string): Promise<void>;
}

/**
 * Armazenamento de mídia pesada (vídeo/áudio): grava em streaming (sem
 * carregar na memória) e expõe caminho local para o ffmpeg. Em produção com
 * armazenamento remoto, o worker baixa para disco temporário.
 */
export interface MediaStorage extends FileStorage {
  writeStream(key: string, stream: Readable): Promise<void>;
  /** Move um arquivo já gerado em disco (ex.: saída do ffmpeg) para o armazenamento. */
  putFile(key: string, path: string): Promise<void>;
  localPath(key: string): string;
}

export class LocalDiskStorage implements MediaStorage {
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  private path(key: string) {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error("Chave de armazenamento inválida.");
    return p;
  }
  async put(key: string, data: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data);
  }
  read(key: string) {
    return readFile(this.path(key));
  }
  async writeStream(key: string, stream: Readable) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.part`;
    try {
      await pipeline(stream, createWriteStream(tmp));
      await rename(tmp, p);
    } catch (e) {
      await unlink(tmp).catch(() => {});
      throw e;
    }
  }
  async putFile(key: string, path: string) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await rename(path, p).catch(async () => writeFile(p, await readFile(path)));
  }
  async remove(key: string) {
    await unlink(this.path(key)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
  async removePrefix(prefix: string) {
    if (!/^[A-Za-z0-9_-][A-Za-z0-9_/-]*$/.test(prefix)) throw new Error("Prefixo inválido.");
    await rm(this.path(prefix), { recursive: true, force: true });
  }
  localPath(key: string) {
    return this.path(key);
  }
}
