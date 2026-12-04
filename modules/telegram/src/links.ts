import { createHmac, randomInt } from "node:crypto";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import {
  TelegramPermissions,
  TelegramPrefs,
  type TelegramActivityDTO,
  type TelegramCodeDTO,
  type TelegramLinkDTO,
  type UpdateTelegramLinkInput,
} from "@seo-master/contracts";
import { asSystem, telegramApprovals, telegramAudit, telegramCodeAttempts, telegramLinkCodes, telegramLinks, telegramMessages, telegramSessions, users, workspaceMembers, workspaces, type Tx } from "@seo-master/db";
import { TelegramError, iso, tx, type Actor, type TelegramDeps } from "./deps";
import type { TgUser } from "./client";

export type LinkRow = typeof telegramLinks.$inferSelect;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_TTL_MS = 10 * 60_000;
const MAX_CODES_PER_HOUR = 6;
export const MAX_FAILED_ATTEMPTS = 5;
export const ATTEMPT_WINDOW_MS = 15 * 60_000;

/** Normaliza o que o usuário digitou ("abcd-2345", "ABCD 2345") para o formato do código. */
export const normalizeCode = (s: string) => s.toUpperCase().replace(/[\s-]/g, "");
export const looksLikeCode = (s: string) => /^[A-Z0-9]{8}$/.test(normalizeCode(s));

export function linkDTO(r: LinkRow): TelegramLinkDTO {
  return {
    id: r.id,
    username: r.username,
    firstName: r.firstName,
    linkedAt: iso(r.createdAt)!,
    lastSeenAt: iso(r.lastSeenAt),
    permissions: TelegramPermissions.parse(r.permissions ?? {}),
    prefs: TelegramPrefs.parse(r.prefs ?? {}),
  };
}

/** Vinculação de contas: código temporário gerado no SEO Master e enviado ao bot. */
export class LinkService {
  constructor(private readonly d: TelegramDeps) {}

  private hash(code: string) {
    return createHmac("sha256", this.d.config.webhookSecret ?? "seo-master-telegram-link").update(normalizeCode(code)).digest("hex");
  }

  async active(actor: Actor) {
    return tx(this.d, actor, async (t) => (await t.select().from(telegramLinks).where(and(eq(telegramLinks.userId, actor.userId), isNull(telegramLinks.revokedAt))))[0] ?? null);
  }

  async pendingCode(actor: Actor) {
    return tx(this.d, actor, async (t) => (await t.select().from(telegramLinkCodes).where(and(eq(telegramLinkCodes.userId, actor.userId), isNull(telegramLinkCodes.usedAt), gt(telegramLinkCodes.expiresAt, new Date()))).orderBy(desc(telegramLinkCodes.createdAt)).limit(1))[0] ?? null);
  }

  /** Gera um código de uso único (válido por 10 minutos); o anterior deixa de valer. */
  async generateCode(actor: Actor, botUsername: string | null): Promise<TelegramCodeDTO> {
    if (!this.d.client) throw new TelegramError("not_configured", "O bot do Telegram não está configurado neste servidor.");
    const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    const expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await tx(this.d, actor, async (t) => {
      const [{ n }] = (await t.select({ n: sql<number>`count(*)::int` }).from(telegramLinkCodes).where(and(eq(telegramLinkCodes.userId, actor.userId), gt(telegramLinkCodes.createdAt, new Date(Date.now() - 3_600_000))))) as [{ n: number }];
      if (n >= MAX_CODES_PER_HOUR) throw new TelegramError("rate_limited", "Muitos códigos gerados na última hora. Aguarde um pouco.");
      await t.update(telegramLinkCodes).set({ expiresAt: new Date() }).where(and(eq(telegramLinkCodes.userId, actor.userId), isNull(telegramLinkCodes.usedAt), gt(telegramLinkCodes.expiresAt, new Date())));
      await t.insert(telegramLinkCodes).values({ workspaceId: actor.workspaceId, userId: actor.userId, codeHash: this.hash(code), expiresAt });
      await t.insert(telegramAudit).values({ workspaceId: actor.workspaceId, userId: actor.userId, action: "code_created", detail: "Código de vinculação gerado no SEO Master." });
    });
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: expiresAt.toISOString(), deepLink: botUsername ? `https://t.me/${botUsername}?start=${code}` : null };
  }

  async cancelCode(actor: Actor) {
    await tx(this.d, actor, (t) => t.update(telegramLinkCodes).set({ expiresAt: new Date() }).where(and(eq(telegramLinkCodes.userId, actor.userId), isNull(telegramLinkCodes.usedAt), gt(telegramLinkCodes.expiresAt, new Date()))));
  }

  /** Tentativas recusadas recentes desta conta do Telegram (bloqueio temporário). */
  async blocked(telegramUserId: number) {
    return asSystem(this.d.db, async (t) => {
      const [{ n }] = (await t
        .select({ n: sql<number>`count(*)::int` })
        .from(telegramCodeAttempts)
        .where(and(eq(telegramCodeAttempts.telegramUserId, telegramUserId), eq(telegramCodeAttempts.success, false), gt(telegramCodeAttempts.createdAt, new Date(Date.now() - ATTEMPT_WINDOW_MS))))) as [{ n: number }];
      return n >= MAX_FAILED_ATTEMPTS;
    });
  }

  /**
   * Valida o código no servidor e associa ESTA conta do Telegram (id numérico informado pelo próprio
   * Telegram na atualização autenticada) ao usuário que gerou o código. O nome de usuário não é prova de nada.
   */
  async redeem(from: TgUser, chatId: number, raw: string): Promise<{ ok: true; link: LinkRow; name: string; workspace: string; replaced: boolean } | { ok: false; message: string }> {
    if (await this.blocked(from.id)) return { ok: false, message: "Muitas tentativas inválidas. Aguarde 15 minutos e gere um novo código no SEO Master." };
    const h = this.hash(raw);
    const res = await asSystem(this.d.db, async (t) => {
      const fail = async (message: string) => {
        await t.insert(telegramCodeAttempts).values({ telegramUserId: from.id, success: false });
        return { ok: false as const, message };
      };
      const [code] = await t.select().from(telegramLinkCodes).where(eq(telegramLinkCodes.codeHash, h));
      if (!code) return fail("Código inválido. Confira o código no SEO Master (Telegram AI) e tente de novo.");
      if (code.usedAt) return fail("Este código já foi usado. Gere um novo no SEO Master.");
      if (code.expiresAt < new Date()) return fail("Este código expirou. Gere um novo no SEO Master.");
      const [member] = await t.select().from(workspaceMembers).where(and(eq(workspaceMembers.userId, code.userId), eq(workspaceMembers.workspaceId, code.workspaceId)));
      if (!member) return fail("A conta que gerou o código não tem mais acesso a este workspace.");
      const [other] = await t.select().from(telegramLinks).where(and(eq(telegramLinks.telegramUserId, from.id), isNull(telegramLinks.revokedAt)));
      if (other && other.userId !== code.userId) return fail("Este Telegram já está vinculado a outra conta do SEO Master. Use /disconnect nela antes.");
      const used = await t.update(telegramLinkCodes).set({ usedAt: new Date() }).where(and(eq(telegramLinkCodes.id, code.id), isNull(telegramLinkCodes.usedAt))).returning({ id: telegramLinkCodes.id });
      if (!used.length) return fail("Este código já foi usado. Gere um novo no SEO Master.");
      // Vínculo anterior do mesmo usuário (outra conta do Telegram ou a mesma) é substituído.
      const prev = await t
        .update(telegramLinks)
        .set({ revokedAt: new Date(), revokedReason: "Substituído por uma nova vinculação." })
        .where(and(eq(telegramLinks.userId, code.userId), isNull(telegramLinks.revokedAt)))
        .returning({ id: telegramLinks.id, tg: telegramLinks.telegramUserId });
      const [link] = await t
        .insert(telegramLinks)
        .values({ workspaceId: code.workspaceId, userId: code.userId, telegramUserId: from.id, chatId, username: from.username ?? null, firstName: from.first_name ?? "", permissions: TelegramPermissions.parse({}), prefs: TelegramPrefs.parse({}), lastSeenAt: new Date() })
        .returning();
      await t.insert(telegramSessions).values({ linkId: link!.id, workspaceId: code.workspaceId, userId: code.userId, state: {} });
      await t.insert(telegramCodeAttempts).values({ telegramUserId: from.id, success: true });
      await t.insert(telegramAudit).values({
        workspaceId: code.workspaceId, userId: code.userId, action: "linked",
        detail: `Telegram vinculado${from.username ? ` (@${from.username})` : ""}${prev.length ? "; vínculo anterior substituído" : ""}.`, data: { telegramUserId: from.id },
      });
      const [u] = await t.select({ name: users.name }).from(users).where(eq(users.id, code.userId));
      const [w] = await t.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, code.workspaceId));
      return { ok: true as const, link: link!, name: u?.name ?? "", workspace: w?.name ?? "", replaced: prev.some((p) => p.tg !== from.id) };
    });
    return res;
  }

  /** Vínculo ativo da conta do Telegram que enviou a atualização (verificado a cada atualização). */
  async byTelegram(telegramUserId: number) {
    return asSystem(this.d.db, async (t) => {
      const [l] = await t.select().from(telegramLinks).where(and(eq(telegramLinks.telegramUserId, telegramUserId), isNull(telegramLinks.revokedAt)));
      if (!l) return null;
      // Perdeu o acesso ao workspace: o vínculo é revogado na hora.
      const [m] = await t.select().from(workspaceMembers).where(and(eq(workspaceMembers.userId, l.userId), eq(workspaceMembers.workspaceId, l.workspaceId)));
      if (!m) {
        await t.update(telegramLinks).set({ revokedAt: new Date(), revokedReason: "O usuário perdeu o acesso ao workspace." }).where(eq(telegramLinks.id, l.id));
        return null;
      }
      await t.update(telegramLinks).set({ lastSeenAt: new Date() }).where(eq(telegramLinks.id, l.id));
      return l;
    });
  }

  async update(actor: Actor, input: UpdateTelegramLinkInput) {
    const l = await this.active(actor);
    if (!l) throw new TelegramError("not_found", "Nenhum Telegram vinculado.");
    const perms = TelegramPermissions.parse({ ...TelegramPermissions.parse(l.permissions ?? {}), ...(input.permissions ?? {}) });
    const cur = TelegramPrefs.parse(l.prefs ?? {});
    const parsed = TelegramPrefs.safeParse({ ...cur, ...(input.prefs ?? {}), categories: { ...cur.categories, ...(input.prefs?.categories ?? {}) } });
    if (!parsed.success) throw new TelegramError("validation_error", parsed.error.issues[0]?.message ?? "Preferências inválidas.");
    await tx(this.d, actor, async (t) => {
      await t.update(telegramLinks).set({ permissions: perms, prefs: parsed.data }).where(eq(telegramLinks.id, l.id));
      if (input.permissions) {
        const changed = Object.entries(input.permissions).filter(([k, v]) => (TelegramPermissions.parse(l.permissions ?? {}) as Record<string, boolean>)[k] !== v);
        if (changed.length) await t.insert(telegramAudit).values({ workspaceId: actor.workspaceId, userId: actor.userId, action: "permissions", detail: `Permissões alteradas: ${changed.map(([k, v]) => `${k}=${v ? "sim" : "não"}`).join(", ")}.` });
      }
    });
    return linkDTO({ ...l, permissions: perms, prefs: parsed.data });
  }

  /** Desconecta (pelo SEO Master ou pelo bot). Retorna o vínculo revogado. */
  async revoke(actor: Actor, reason: string, via: "web" | "telegram") {
    const r = await tx(this.d, actor, async (t) => {
      const rows = await t.update(telegramLinks).set({ revokedAt: new Date(), revokedReason: reason }).where(and(eq(telegramLinks.userId, actor.userId), isNull(telegramLinks.revokedAt))).returning();
      if (rows.length) await t.insert(telegramAudit).values({ workspaceId: actor.workspaceId, userId: actor.userId, action: "unlinked", detail: `Telegram desvinculado ${via === "web" ? "pelo SEO Master" : "pelo bot"}.` });
      // Aprovações pendentes deixam de valer.
      await t.update(telegramApprovals).set({ status: "expired", decidedAt: new Date() }).where(and(eq(telegramApprovals.userId, actor.userId), eq(telegramApprovals.status, "pending")));
      return rows[0] ?? null;
    });
    return r;
  }

  async log(link: Pick<LinkRow, "id" | "userId" | "workspaceId">, direction: "in" | "out", kind: string, text: string, data: Record<string, unknown> = {}) {
    await asSystem(this.d.db, (t) => t.insert(telegramMessages).values({ workspaceId: link.workspaceId, userId: link.userId, linkId: link.id, direction, kind, text: text.slice(0, 2_000), data }));
  }

  async audit(link: Pick<LinkRow, "userId" | "workspaceId">, action: string, detail: string, data: Record<string, unknown> = {}, t?: Tx) {
    const run = (x: Tx) => x.insert(telegramAudit).values({ workspaceId: link.workspaceId, userId: link.userId, action, detail: detail.slice(0, 500), data });
    if (t) await run(t);
    else await asSystem(this.d.db, run);
  }

  async activity(actor: Actor, before?: string): Promise<TelegramActivityDTO> {
    const cut = before ? new Date(before) : new Date(Date.now() + 1_000);
    return tx(this.d, actor, async (t) => {
      const hist = await t.select().from(telegramMessages).where(and(eq(telegramMessages.userId, actor.userId), lt(telegramMessages.createdAt, cut))).orderBy(desc(telegramMessages.createdAt)).limit(51);
      const audit = await t.select().from(telegramAudit).where(eq(telegramAudit.userId, actor.userId)).orderBy(desc(telegramAudit.createdAt)).limit(30);
      const aps = await t.select().from(telegramApprovals).where(eq(telegramApprovals.userId, actor.userId)).orderBy(desc(telegramApprovals.createdAt)).limit(30);
      return {
        history: hist.slice(0, 50).map((m) => ({ id: m.id, direction: m.direction, kind: m.kind, text: m.text, createdAt: iso(m.createdAt)! })),
        audit: audit.map((a) => ({ id: a.id, action: a.action, detail: a.detail, createdAt: iso(a.createdAt)! })),
        approvals: aps.map((a) => ({ id: a.id, action: a.action, summary: a.summary, status: a.status, result: a.result, createdAt: iso(a.createdAt)!, decidedAt: iso(a.decidedAt) })),
        hasMore: hist.length > 50,
      };
    });
  }
}
