import { createWriteStream } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { dirname, join, resolve, sep } from "node:path";

/**
 * Armazenamento de objetos em disco local (desenvolvimento e servidor único). As chaves são
 * internas (`workspace/id`) e nunca são expostas ao usuário; o acesso passa sempre pela API.
 */
export class LocalDiskStorage {
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  rootDir() {
    return this.root;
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
    await rename(path, p).catch(async () => {
      await copyFile(path, p);
      await unlink(path).catch(() => {});
    });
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
