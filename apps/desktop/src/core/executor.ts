import { createHash, randomUUID } from "node:crypto";
import { constants, openAsBlob } from "node:fs";
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile, rm, cp } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { AUTO_OPS, DEFAULT_BLOCKED_PATTERNS, isAutoOp, isBlockedPath, type DeviceRoot } from "@seo-master/contracts";

export const MAX_READ_BYTES = 1_000_000;
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MAX_LIST = 500;

export class StepRefused extends Error {}

export type ExecOutcome = { text?: string; summary: string; data?: Record<string, unknown>; upload?: { blob: Blob; name: string } };

export type ExecutorOptions = { roots: DeviceRoot[]; disabledOps: string[]; blockedPatterns: string[]; trashDir: string };

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const exists = (p: string) => lstat(p).then(() => true, () => false);

/**
 * Executa UMA operação do catálogo dentro das pastas autorizadas. Revalida tudo localmente (o servidor
 * já validou, mas o computador não confia nele): operação desligada, pasta, caminho relativo, links
 * simbólicos que saem da pasta, arquivos sensíveis, tamanho e tipo. Nunca executa programas.
 */
export class Executor {
  constructor(private readonly o: ExecutorOptions) {}

  get patterns() {
    return [...DEFAULT_BLOCKED_PATTERNS, ...this.o.blockedPatterns];
  }

  private root(id: unknown, write: boolean) {
    const r = this.o.roots.find((x) => x.id === id);
    if (!r) throw new StepRefused(`Pasta "${String(id)}" não está autorizada neste computador.`);
    if (write && r.access !== "readwrite") throw new StepRefused(`A pasta "${r.label}" é somente leitura.`);
    return r;
  }

  /** Caminho absoluto dentro da pasta autorizada, sem sair dela (nem por "..", nem por link simbólico). */
  async resolveInside(r: DeviceRoot, rel: unknown, opts: { mustExist?: boolean } = {}) {
    const p = String(rel ?? "");
    if (p.includes("\0") || isAbsolute(p) || /^[a-zA-Z]:/.test(p) || p.startsWith("~")) throw new StepRefused("Use caminhos relativos à pasta autorizada.");
    if (p.split(/[\\/]+/).includes("..")) throw new StepRefused("O caminho não pode sair da pasta autorizada.");
    if (p && p !== "." && isBlockedPath(p, this.patterns)) throw new StepRefused(`"${p}" está bloqueado (arquivos sensíveis).`);
    const base = await realpath(r.path).catch(() => {
      throw new StepRefused(`A pasta "${r.label}" não existe mais neste computador.`);
    });
    const abs = resolve(base, p || ".");
    const inside = (x: string) => x === base || x.startsWith(base.endsWith(sep) ? base : base + sep);
    if (!inside(abs)) throw new StepRefused("O caminho não pode sair da pasta autorizada.");
    // O ancestral existente mais próximo (resolvido) também precisa estar dentro: barra links simbólicos para fora.
    let probe = abs;
    while (!(await exists(probe))) {
      const up = dirname(probe);
      if (up === probe) break;
      probe = up;
    }
    const real = await realpath(probe).catch(() => probe);
    if (!inside(real)) throw new StepRefused("O caminho aponta (por link simbólico) para fora da pasta autorizada.");
    const st = await lstat(abs).catch(() => null);
    if (st?.isSymbolicLink()) throw new StepRefused("Links simbólicos não são seguidos.");
    if (opts.mustExist && !st) throw new StepRefused(`"${p}" não foi encontrado.`);
    return { abs, rel: relative(base, abs) || ".", st };
  }

  private async trash(abs: string, label: string) {
    const dest = join(this.o.trashDir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`, label.replace(/[\\/]+/g, "_"));
    await mkdir(dirname(dest), { recursive: true });
    try {
      await rename(abs, dest);
    } catch {
      await cp(abs, dest, { recursive: true, errorOnExist: true, force: false });
      await rm(abs, { recursive: true });
    }
    return dest;
  }

  async run(op: string, params: Record<string, unknown>): Promise<ExecOutcome> {
    if (!isAutoOp(op) || AUTO_OPS[op].target !== "desktop") throw new StepRefused(`Operação "${op}" não é executada por este aplicativo.`);
    if (this.o.disabledOps.includes(op)) throw new StepRefused(`"${AUTO_OPS[op].label}" está desligada neste computador.`);
    const parsed = AUTO_OPS[op].params.safeParse(params);
    if (!parsed.success) throw new StepRefused(`Parâmetros inválidos: ${parsed.error.issues[0]?.message ?? ""}`);
    const p = parsed.data as Record<string, unknown>;
    const cat = AUTO_OPS[op].category;
    const r = this.root(p.root, cat !== "read" && cat !== "upload");

    switch (op) {
      case "fs.list": {
        const { abs, rel } = await this.resolveInside(r, p.path, { mustExist: true });
        const entries = (await readdir(abs, { withFileTypes: true })).filter((e) => !isBlockedPath(join(rel === "." ? "" : rel, e.name), this.patterns));
        const shown = entries.slice(0, MAX_LIST).map((e) => `${e.name}${e.isDirectory() ? "/" : ""}`).sort();
        return { text: shown.join("\n"), summary: `${entries.length} item(ns) em ${r.label}/${rel === "." ? "" : rel}${entries.length > MAX_LIST ? ` (mostrando ${MAX_LIST})` : ""}.`, data: { count: entries.length } };
      }
      case "fs.read_text": {
        const { abs, st } = await this.resolveInside(r, p.path, { mustExist: true });
        if (!st!.isFile()) throw new StepRefused("Não é um arquivo.");
        if (st!.size > MAX_READ_BYTES) throw new StepRefused(`Arquivo grande demais para leitura (${st!.size} bytes; limite ${MAX_READ_BYTES}).`);
        const buf = await readFile(abs);
        if (buf.includes(0)) throw new StepRefused("O arquivo não é de texto.");
        return { text: buf.toString("utf8"), summary: `Lido: ${basename(abs)} (${buf.length} bytes).`, data: { bytes: buf.length } };
      }
      case "fs.mkdir": {
        const { abs, st } = await this.resolveInside(r, p.path);
        if (st && !st.isDirectory()) throw new StepRefused("Já existe um arquivo com esse nome.");
        await mkdir(abs, { recursive: true });
        return { summary: st ? `A pasta ${p.path} já existia.` : `Pasta ${p.path} criada.` };
      }
      case "fs.write_new": {
        const content = String(p.content ?? "");
        const { abs, st } = await this.resolveInside(r, p.path);
        if (st) {
          // Nova tentativa da mesma etapa (ex.: conexão caiu depois de gravar): mesmo conteúdo = já feito.
          if (st.isFile() && sha(await readFile(abs)) === sha(content)) return { summary: `${p.path} já estava criado com o mesmo conteúdo.` };
          throw new StepRefused(`Já existe "${p.path}". Nada foi sobrescrito.`);
        }
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, content, { flag: "wx" });
        return { summary: `Arquivo ${p.path} criado (${Buffer.byteLength(content)} bytes).` };
      }
      case "fs.copy": {
        const from = await this.resolveInside(r, p.from, { mustExist: true });
        const to = await this.resolveInside(r, p.to);
        if (!from.st!.isFile()) throw new StepRefused("Só arquivos podem ser copiados.");
        if (to.st) {
          if (to.st.isFile() && sha(await readFile(to.abs)) === sha(await readFile(from.abs))) return { summary: `${p.to} já era uma cópia idêntica.` };
          throw new StepRefused(`Já existe "${p.to}". Nada foi sobrescrito.`);
        }
        await mkdir(dirname(to.abs), { recursive: true });
        await copyFile(from.abs, to.abs, constants.COPYFILE_EXCL);
        return { summary: `Copiado ${p.from} → ${p.to}.` };
      }
      case "fs.move": {
        const from = await this.resolveInside(r, p.from);
        const to = await this.resolveInside(r, p.to);
        if (!from.st && to.st) return { summary: `${p.from} já tinha sido movido para ${p.to}.` };
        if (!from.st) throw new StepRefused(`"${p.from}" não foi encontrado.`);
        if (to.st) throw new StepRefused(`Já existe "${p.to}". Nada foi sobrescrito.`);
        await mkdir(dirname(to.abs), { recursive: true });
        try {
          await rename(from.abs, to.abs);
        } catch {
          await cp(from.abs, to.abs, { recursive: true, errorOnExist: true, force: false });
          await rm(from.abs, { recursive: true });
        }
        return { summary: `Movido ${p.from} → ${p.to}.` };
      }
      case "fs.overwrite": {
        const content = String(p.content ?? "");
        const { abs, st } = await this.resolveInside(r, p.path, { mustExist: true });
        if (!st!.isFile()) throw new StepRefused("Não é um arquivo.");
        if (sha(await readFile(abs)) === sha(content)) return { summary: `${p.path} já tinha esse conteúdo.` };
        const backupDir = join(this.o.trashDir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`);
        await mkdir(backupDir, { recursive: true });
        const backup = join(backupDir, basename(abs));
        await copyFile(abs, backup, constants.COPYFILE_EXCL);
        const tmp = `${abs}.sma-${randomUUID().slice(0, 8)}`;
        await writeFile(tmp, content, { flag: "wx" });
        await rename(tmp, abs).catch(async (e) => {
          await unlink(tmp).catch(() => {});
          throw e;
        });
        return { summary: `${p.path} sobrescrito; cópia de segurança na lixeira do aplicativo.`, data: { backup } };
      }
      case "fs.delete": {
        const { abs, rel } = await this.resolveInside(r, p.path, { mustExist: true });
        if (rel === ".") throw new StepRefused("A pasta autorizada inteira não pode ser excluída.");
        const dest = await this.trash(abs, basename(abs));
        return { summary: `${p.path} movido para a lixeira do aplicativo.`, data: { trash: dest } };
      }
      case "fs.upload_to_project": {
        const { abs, st } = await this.resolveInside(r, p.path, { mustExist: true });
        if (!st!.isFile()) throw new StepRefused("Só arquivos podem ser enviados.");
        if (st!.size > MAX_UPLOAD_BYTES) throw new StepRefused(`Arquivo grande demais para envio (limite ${MAX_UPLOAD_BYTES / 1024 / 1024} MB).`);
        const s2 = await stat(abs);
        return { summary: `Enviando ${basename(abs)} (${s2.size} bytes).`, upload: { blob: await openAsBlob(abs), name: basename(abs) } };
      }
    }
    throw new StepRefused(`Operação "${op}" não suportada.`);
  }
}
