import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { AUTO_OPS, DeviceRoot } from "@seo-master/contracts";

/** Operações executadas no computador (o resto roda no navegador ou no servidor). */
export const DESKTOP_OPS = Object.entries(AUTO_OPS)
  .filter(([, v]) => v.target === "desktop")
  .map(([k]) => k);

export const LocalConfig = z.object({
  server: z.string().default(""),
  deviceId: z.string().default(""),
  deviceName: z.string().default(""),
  /** Pastas autorizadas: o aplicativo nunca acessa nada fora delas. */
  roots: z.array(DeviceRoot).default([]),
  /** Operações desligadas neste computador (o servidor também é avisado). */
  disabledOps: z.array(z.string()).default([]),
  /** Padrões extras bloqueados localmente. */
  blockedPatterns: z.array(z.string()).default([]),
  /** "Pausar tudo" local: não busca etapas. */
  paused: z.boolean().default(false),
});
export type LocalConfig = z.infer<typeof LocalConfig>;

/** Pasta de configuração por sistema operacional (sobrescrevível por SMA_CONFIG_DIR). */
export function configDir(env = process.env, platform = process.platform) {
  if (env.SMA_CONFIG_DIR) return env.SMA_CONFIG_DIR;
  if (platform === "win32") return join(env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "SEO Master Automation");
  if (platform === "darwin") return join(homedir(), "Library", "Application Support", "SEO Master Automation");
  return join(env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "seo-master-automation");
}

export class ConfigStore {
  readonly dir: string;
  readonly file: string;
  constructor(dir = configDir()) {
    this.dir = dir;
    this.file = join(dir, "config.json");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  /** Lixeira do aplicativo: exclusões e cópias de segurança (nunca apaga de verdade). */
  get trashDir() {
    return join(this.dir, "lixeira");
  }
  load(): LocalConfig {
    if (!existsSync(this.file)) return LocalConfig.parse({});
    try {
      return LocalConfig.parse(JSON.parse(readFileSync(this.file, "utf8")));
    } catch {
      return LocalConfig.parse({});
    }
  }
  save(c: LocalConfig) {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
  update(fn: (c: LocalConfig) => LocalConfig | void) {
    const c = this.load();
    const r = fn(c) ?? c;
    this.save(r);
    return r;
  }
}

/** Onde o token do dispositivo fica guardado. */
export interface TokenStore {
  readonly kind: string;
  /** true quando o sistema operacional cifra o token (chaveiro do sistema). */
  readonly encrypted: boolean;
  get(): string | null;
  set(token: string): void;
  clear(): void;
}

/**
 * Arquivo com permissão 0600 (só o usuário). Usado pela CLI e quando o chaveiro do sistema não está
 * disponível; a interface avisa que o token não está cifrado.
 */
export class FileTokenStore implements TokenStore {
  readonly kind = "arquivo protegido (0600)";
  readonly encrypted = false;
  constructor(private readonly dir: string) {}
  private get file() {
    return join(this.dir, "token");
  }
  get() {
    try {
      return readFileSync(this.file, "utf8").trim() || null;
    } catch {
      return null;
    }
  }
  set(token: string) {
    writeFileSync(this.file, token, { mode: 0o600 });
    try {
      chmodSync(this.file, 0o600);
    } catch {
      /* Windows: a pasta do perfil já é privada do usuário. */
    }
  }
  clear() {
    if (existsSync(this.file)) writeFileSync(this.file, "", { mode: 0o600 });
  }
}

/** Cifrado pelo chaveiro do sistema (Electron safeStorage: Keychain, DPAPI, libsecret/kwallet). */
export class EncryptedTokenStore implements TokenStore {
  readonly kind = "chaveiro do sistema";
  readonly encrypted = true;
  constructor(
    private readonly dir: string,
    private readonly crypto: { encrypt: (s: string) => Buffer; decrypt: (b: Buffer) => string },
  ) {}
  private get file() {
    return join(this.dir, "token.enc");
  }
  get() {
    try {
      const b = readFileSync(this.file);
      return b.length ? this.crypto.decrypt(b) : null;
    } catch {
      return null;
    }
  }
  set(token: string) {
    writeFileSync(this.file, this.crypto.encrypt(token), { mode: 0o600 });
  }
  clear() {
    if (existsSync(this.file)) writeFileSync(this.file, Buffer.alloc(0), { mode: 0o600 });
  }
}
