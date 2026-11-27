import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { FileReader } from "@seo-master/module-ideas";

/** Armazenamento de arquivos. Local em desenvolvimento; Supabase Storage/S3 depois (mesma interface). */
export interface FileStorage extends FileReader {
  put(key: string, data: Buffer): Promise<void>;
}

export class LocalDiskStorage implements FileStorage {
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
}
