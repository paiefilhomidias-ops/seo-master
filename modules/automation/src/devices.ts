import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { AUTO_ACTIVE, DeviceRoot, type AutoDeviceDTO, type DeviceStateInput, type PairDeviceInput } from "@seo-master/contracts";
import { asSystem, autoApprovals, autoAudit, autoDevices, autoExecutions, autoPairCodes, autoSteps, workspaceMembers } from "@seo-master/db";
import { AutomationError, iso, tx, type Actor, type AutomationDeps } from "./deps";

export type DeviceRow = typeof autoDevices.$inferSelect;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const PAIR_TTL_MS = 10 * 60_000;
const MAX_CODES_PER_HOUR = 6;
/** Dispositivo é considerado conectado se falou com o servidor no último minuto. */
export const ONLINE_MS = 60_000;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const normalizeCode = (s: string) => s.toUpperCase().replace(/[\s-]/g, "");

export function deviceDTO(r: DeviceRow): AutoDeviceDTO {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    platform: r.platform,
    appVersion: r.appVersion,
    tokenPrefix: r.tokenPrefix,
    capabilities: (r.capabilities as string[]) ?? [],
    roots: DeviceRoot.array().catch([]).parse(r.roots ?? []),
    paused: r.paused,
    online: !r.revokedAt && !!r.lastSeenAt && Date.now() - r.lastSeenAt.getTime() < ONLINE_MS,
    lastSeenAt: iso(r.lastSeenAt),
    createdAt: iso(r.createdAt)!,
    revokedAt: iso(r.revokedAt),
    revokedReason: r.revokedReason,
  };
}

/** Pareamento por código de uso único e autenticação dos dispositivos por token (só o hash fica no servidor). */
export class DeviceService {
  constructor(private readonly d: AutomationDeps) {}

  async createCode(actor: Actor, kind: "desktop" | "browser") {
    const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    const expiresAt = new Date(Date.now() + PAIR_TTL_MS);
    // Códigos são gravados pelo papel de sistema (a tabela não é acessível a app_user), depois de verificar a sessão.
    await asSystem(this.d.db, async (t) => {
      const [{ n }] = (await t.select({ n: sql<number>`count(*)::int` }).from(autoPairCodes).where(and(eq(autoPairCodes.userId, actor.userId), gt(autoPairCodes.createdAt, new Date(Date.now() - 3_600_000))))) as [{ n: number }];
      if (n >= MAX_CODES_PER_HOUR) throw new AutomationError("rate_limited", "Muitos códigos gerados na última hora. Aguarde um pouco.");
      await t.update(autoPairCodes).set({ expiresAt: new Date() }).where(and(eq(autoPairCodes.userId, actor.userId), eq(autoPairCodes.kind, kind), isNull(autoPairCodes.usedAt), gt(autoPairCodes.expiresAt, new Date())));
      await t.insert(autoPairCodes).values({ workspaceId: actor.workspaceId, userId: actor.userId, kind, codeHash: sha256(code), expiresAt });
      await t.insert(autoAudit).values({ workspaceId: actor.workspaceId, userId: actor.userId, actor: "user", action: "pair_code", detail: `Código de pareamento gerado (${kind === "desktop" ? "aplicativo desktop" : "extensão"}).` });
    });
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: expiresAt.toISOString() };
  }

  /** Troca o código por um token aleatório de 256 bits. O token é devolvido UMA vez e nunca é gravado. */
  async pair(input: PairDeviceInput) {
    const h = sha256(normalizeCode(input.code));
    const token = `smd_${randomBytes(32).toString("base64url")}`;
    return asSystem(this.d.db, async (t) => {
      const [code] = await t.select().from(autoPairCodes).where(eq(autoPairCodes.codeHash, h));
      if (!code || code.usedAt || code.expiresAt < new Date()) throw new AutomationError("unauthorized", "Código inválido ou expirado. Gere um novo em Automação → Aplicações conectadas.");
      if (code.kind !== input.kind) throw new AutomationError("validation_error", `Este código é para ${code.kind === "desktop" ? "o aplicativo desktop" : "a extensão do navegador"}.`);
      const [m] = await t.select().from(workspaceMembers).where(and(eq(workspaceMembers.userId, code.userId), eq(workspaceMembers.workspaceId, code.workspaceId)));
      if (!m) throw new AutomationError("forbidden", "A conta que gerou o código não tem mais acesso ao workspace.");
      const used = await t.update(autoPairCodes).set({ usedAt: new Date() }).where(and(eq(autoPairCodes.id, code.id), isNull(autoPairCodes.usedAt))).returning({ id: autoPairCodes.id });
      if (!used.length) throw new AutomationError("unauthorized", "Código já utilizado.");
      const [dev] = await t
        .insert(autoDevices)
        .values({
          workspaceId: code.workspaceId, userId: code.userId, kind: input.kind, name: input.name, platform: input.platform, appVersion: input.appVersion,
          tokenHash: sha256(token), tokenPrefix: token.slice(0, 10), capabilities: input.capabilities, roots: [], lastSeenAt: new Date(),
        })
        .returning();
      await t.insert(autoAudit).values({ workspaceId: code.workspaceId, userId: code.userId, deviceId: dev!.id, actor: "device", action: "device_paired", detail: `${input.kind === "desktop" ? "Aplicativo desktop" : "Extensão do navegador"} "${input.name}" conectado (${input.platform || "plataforma não informada"}).` });
      return { token, device: deviceDTO(dev!) };
    });
  }

  /** Autentica a requisição do dispositivo (cabeçalho Authorization: Bearer). */
  async authenticate(header: string | undefined): Promise<DeviceRow> {
    const m = header?.match(/^Bearer (smd_[A-Za-z0-9_-]{20,})$/);
    if (!m) throw new AutomationError("unauthorized", "Dispositivo não autenticado.");
    const h = sha256(m[1]!);
    return asSystem(this.d.db, async (t) => {
      const [dev] = await t.select().from(autoDevices).where(eq(autoDevices.tokenHash, h));
      if (!dev || dev.revokedAt) throw new AutomationError("unauthorized", "Dispositivo desconectado. Pareie novamente.");
      if (this.d.isSuspended?.(dev.userId)) throw new AutomationError("forbidden", "A conta deste dispositivo está suspensa.");
      const [mem] = await t.select().from(workspaceMembers).where(and(eq(workspaceMembers.userId, dev.userId), eq(workspaceMembers.workspaceId, dev.workspaceId)));
      if (!mem) {
        await t.update(autoDevices).set({ revokedAt: new Date(), revokedReason: "O usuário perdeu o acesso ao workspace." }).where(eq(autoDevices.id, dev.id));
        throw new AutomationError("unauthorized", "Dispositivo desconectado.");
      }
      if (!dev.lastSeenAt || Date.now() - dev.lastSeenAt.getTime() > 10_000) await t.update(autoDevices).set({ lastSeenAt: new Date() }).where(eq(autoDevices.id, dev.id));
      return dev;
    });
  }

  async setState(dev: DeviceRow, input: DeviceStateInput) {
    const roots = input.roots;
    if (roots && new Set(roots.map((r) => r.id)).size !== roots.length) throw new AutomationError("validation_error", "Identificadores de pasta repetidos.");
    return asSystem(this.d.db, async (t) => {
      const [r] = await t
        .update(autoDevices)
        .set({ ...(roots ? { roots } : {}), ...(input.capabilities ? { capabilities: input.capabilities } : {}), ...(input.paused !== undefined ? { paused: input.paused } : {}), ...(input.appVersion ? { appVersion: input.appVersion } : {}), lastSeenAt: new Date() })
        .where(eq(autoDevices.id, dev.id))
        .returning();
      const changes = [roots ? `pastas: ${roots.map((x) => `${x.label} (${x.access === "readwrite" ? "leitura e escrita" : "leitura"})`).join(", ") || "nenhuma"}` : "", input.capabilities ? `operações: ${input.capabilities.length}` : "", input.paused !== undefined ? (input.paused ? "pausado no dispositivo" : "retomado no dispositivo") : ""].filter(Boolean);
      if (changes.length) await t.insert(autoAudit).values({ workspaceId: dev.workspaceId, userId: dev.userId, deviceId: dev.id, actor: "device", action: "device_state", detail: `"${dev.name}": ${changes.join("; ")}.`.slice(0, 500) });
      return deviceDTO(r!);
    });
  }

  async list(actor: Actor) {
    return tx(this.d, actor, async (t) => (await t.select().from(autoDevices).where(eq(autoDevices.userId, actor.userId)).orderBy(desc(autoDevices.createdAt)).limit(50)).map(deviceDTO));
  }

  async active(actor: Actor) {
    return tx(this.d, actor, (t) => t.select().from(autoDevices).where(and(eq(autoDevices.userId, actor.userId), isNull(autoDevices.revokedAt))));
  }

  /** Desconecta: o token deixa de valer na hora; execuções ativas que dependiam dele são canceladas. */
  async revoke(actor: Actor, id: string, reason: string, by: "user" | "device") {
    await asSystem(this.d.db, async (t) => {
      const [dev] = await t.select().from(autoDevices).where(and(eq(autoDevices.id, id), eq(autoDevices.userId, actor.userId)));
      if (!dev) throw new AutomationError("not_found", "Dispositivo não encontrado.");
      if (dev.revokedAt) return;
      await t.update(autoDevices).set({ revokedAt: new Date(), revokedReason: reason }).where(eq(autoDevices.id, id));
      const execs = await t
        .select({ id: autoExecutions.id })
        .from(autoExecutions)
        .where(and(eq(autoExecutions.userId, actor.userId), inArray(autoExecutions.status, AUTO_ACTIVE), sql`(${autoExecutions.desktopDeviceId} = ${id} OR ${autoExecutions.browserDeviceId} = ${id})`));
      const ids = execs.map((e) => e.id);
      if (ids.length) {
        await t.update(autoExecutions).set({ status: "cancelled", statusReason: "Dispositivo desconectado.", finishedAt: new Date(), updatedAt: new Date() }).where(inArray(autoExecutions.id, ids));
        await t.update(autoSteps).set({ status: "cancelled" }).where(and(inArray(autoSteps.executionId, ids), inArray(autoSteps.status, ["pending", "running"])));
        await t.update(autoApprovals).set({ status: "cancelled", decidedAt: new Date() }).where(and(inArray(autoApprovals.executionId, ids), eq(autoApprovals.status, "pending")));
      }
      await t.insert(autoAudit).values({ workspaceId: dev.workspaceId, userId: dev.userId, deviceId: id, actor: by, action: "device_revoked", detail: `"${dev.name}" desconectado: ${reason}${ids.length ? ` ${ids.length} execução(ões) cancelada(s).` : ""}` });
    });
  }
}
