import { desc, eq, inArray, isNotNull } from "drizzle-orm";
import { asSystem, platformSettings, platformSettingsVersions, users, type Database } from "@seo-master/db";
import { PlatformSettings, TOGGLEABLE_MODULES, type PlatformPublicDTO } from "@seo-master/contracts";
import { AdminError } from "./errors";

export const defaultSettings = (): PlatformSettings => PlatformSettings.parse({});

/** Mudanças que exigem confirmação explícita (afetam todos os usuários ou a segurança). */
export function criticalChanges(before: PlatformSettings, after: PlatformSettings): string[] {
  const out: string[] = [];
  if (before.maintenance.enabled !== after.maintenance.enabled) out.push(after.maintenance.enabled ? "Ativar o modo de manutenção (usuários comuns ficam sem acesso)" : "Desativar o modo de manutenção");
  const added = after.modules.disabled.filter((m) => !before.modules.disabled.includes(m));
  if (added.length) out.push(`Desativar módulos: ${added.map((m) => TOGGLEABLE_MODULES[m]?.label ?? m).join(", ")}`);
  const agents = after.agents.disabled.filter((a) => !before.agents.disabled.includes(a));
  if (agents.length) out.push(`Desativar agentes: ${agents.join(", ")}`);
  if (before.security.requireReason && !after.security.requireReason) out.push("Deixar de exigir motivo em ações sensíveis");
  if (before.storage.backupsEnabled && !after.storage.backupsEnabled) out.push("Desligar as cópias de segurança automáticas");
  if (after.storage.keepBackups < before.storage.keepBackups) out.push(`Reduzir as cópias guardadas para ${after.storage.keepBackups}`);
  return out;
}

/**
 * Configurações globais com histórico imutável (cada alteração vira uma versão) e reversão.
 * Cache em memória (o servidor é a única fonte de escrita).
 */
export class SettingsService {
  private cache: { data: PlatformSettings; version: number } | null = null;
  private listeners: ((s: PlatformSettings) => void)[] = [];
  constructor(private readonly db: Database, private readonly bounds: { maxUploadMb: number }) {}

  onChange(l: (s: PlatformSettings) => void) {
    this.listeners.push(l);
  }

  /** Configuração atual (cria a versão 1 com os padrões na primeira leitura). */
  async load() {
    if (this.cache) return this.cache;
    const row = await asSystem(this.db, async (tx) => {
      const [cur] = await tx.select().from(platformSettings).where(eq(platformSettings.id, "main"));
      if (cur) return cur;
      const data = defaultSettings();
      await tx.insert(platformSettingsVersions).values({ version: 1, data, reason: "Configuração inicial (padrões)" }).onConflictDoNothing();
      const [created] = await tx.insert(platformSettings).values({ id: "main", data, version: 1 }).onConflictDoNothing().returning();
      return created ?? (await tx.select().from(platformSettings).where(eq(platformSettings.id, "main")))[0]!;
    });
    this.cache = { data: PlatformSettings.parse(row.data), version: row.version };
    return this.cache;
  }
  /** Leitura síncrona (políticas por requisição); antes do primeiro carregamento, os padrões. */
  get current(): PlatformSettings {
    return this.cache?.data ?? defaultSettings();
  }

  publicDTO(): PlatformPublicDTO {
    const s = this.current;
    return { name: s.identity.name, tagline: s.identity.tagline, disabledModules: s.modules.disabled, maintenance: s.maintenance };
  }

  private validate(s: PlatformSettings) {
    const unknown = s.modules.disabled.filter((m) => !TOGGLEABLE_MODULES[m]);
    if (unknown.length) throw new AdminError("validation_error", `Módulos desconhecidos: ${unknown.join(", ")}.`);
    if (s.usage.maxUploadMb > this.bounds.maxUploadMb) throw new AdminError("validation_error", `O limite de envio não pode passar do limite técnico do servidor (${this.bounds.maxUploadMb} MB, MAX_UPLOAD_MB).`);
    if (s.maintenance.enabled && !s.maintenance.message.trim()) throw new AdminError("validation_error", "Informe a mensagem exibida durante a manutenção.");
  }

  /** Salva uma nova versão. Mudanças críticas exigem `confirm`; o motivo pode ser obrigatório. */
  async update(userId: string, input: { settings: PlatformSettings; reason: string; confirm: boolean }, opts: { restoredFrom?: number } = {}) {
    const cur = await this.load();
    const next = PlatformSettings.parse(input.settings);
    this.validate(next);
    const critical = criticalChanges(cur.data, next);
    if (critical.length && !input.confirm) throw new AdminError("confirmation_required", "Esta alteração precisa de confirmação.", { changes: critical });
    if (cur.data.security.requireReason && (critical.length || opts.restoredFrom) && input.reason.trim().length < 3) throw new AdminError("validation_error", "Informe o motivo da alteração (exigido pela política de segurança).");
    const version = await asSystem(this.db, async (tx) => {
      const [row] = await tx.select().from(platformSettings).where(eq(platformSettings.id, "main"));
      const v = (row?.version ?? 0) + 1;
      await tx.insert(platformSettingsVersions).values({ version: v, data: next, changedBy: userId, reason: input.reason, restoredFrom: opts.restoredFrom ?? null });
      await tx.update(platformSettings).set({ data: next, version: v, updatedBy: userId, updatedAt: new Date() }).where(eq(platformSettings.id, "main"));
      return v;
    });
    this.cache = { data: next, version };
    for (const l of this.listeners) l(next);
    return { before: cur.data, after: next, version, critical };
  }

  async restore(userId: string, version: number, reason: string, confirm: boolean) {
    const [v] = await asSystem(this.db, (tx) => tx.select().from(platformSettingsVersions).where(eq(platformSettingsVersions.version, version)));
    if (!v) throw new AdminError("not_found", "Versão não encontrada.");
    return this.update(userId, { settings: PlatformSettings.parse(v.data), reason: reason || `Reversão para a versão ${version}`, confirm }, { restoredFrom: version });
  }

  async versions(limit = 50) {
    return asSystem(this.db, async (tx) => {
      const rows = await tx.select().from(platformSettingsVersions).orderBy(desc(platformSettingsVersions.version)).limit(limit);
      const ids = [...new Set(rows.map((r) => r.changedBy).filter(Boolean))] as string[];
      const names = ids.length ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : [];
      return rows.map((r) => ({ version: r.version, at: new Date(r.createdAt).toISOString(), by: names.find((n) => n.id === r.changedBy)?.name ?? (r.changedBy ? r.changedBy : "sistema"), reason: r.reason, restoredFrom: r.restoredFrom, data: PlatformSettings.parse(r.data) }));
    });
  }
}

/** Contas suspensas (em memória; recarregada no início e a cada alteração). */
export class SuspensionCache {
  private set = new Set<string>();
  constructor(private readonly db: Database) {}
  async reload() {
    const rows = await asSystem(this.db, (tx) => tx.select({ id: users.id }).from(users).where(isNotNull(users.suspendedAt)));
    this.set = new Set(rows.map((r) => r.id));
  }
  has(userId: string) {
    return this.set.has(userId);
  }
}
