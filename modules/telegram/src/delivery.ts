import { and, asc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { TelegramPrefs, type TelegramNotifyCategory } from "@seo-master/contracts";
import { asSystem, notifications, telegramLinks, telegramOutbox } from "@seo-master/db";
import { partsIn } from "@seo-master/module-workspace";
import { TelegramApiError, type ReplyMarkup } from "./client";
import type { TelegramDeps } from "./deps";
import type { LinkRow, LinkService } from "./links";

export type NotificationRow = typeof notifications.$inferSelect;
export type Rendered = { text: string; reply_markup?: ReplyMarkup };

const MAX_ATTEMPTS = 5;
const MAX_AGE_MS = 24 * 3_600_000;

/** Tipo de notificação → categoria configurável no Telegram (null = não vai para o Telegram). */
export function categoryOf(kind: string, dedupeKey: string | null): TelegramNotifyCategory | null {
  if (kind === "task_done") return "tasks_done";
  if (kind === "task_due") return dedupeKey?.endsWith(":late") ? "overdue" : "due_soon";
  if (kind === "reminder") return "due_soon";
  if (kind === "agent_task_done") return "agent_results";
  if (kind === "agent_task_failed") return "failures";
  if (kind === "agent_task_awaiting_approval") return "approvals";
  if (kind === "sigma_awaiting_plan_approval" || kind === "sigma_awaiting_delivery_approval") return "approvals";
  if (kind === "sigma_needs_attention") return "failures";
  if (kind === "sigma_delivered" || kind === "task_assigned" || kind === "task_comment") return "project_updates";
  return null;
}

/** Está dentro do horário de silêncio (fuso do workspace)? */
export function inQuiet(prefs: TelegramPrefs, tz: string, now = new Date()) {
  if (!prefs.quietStart || !prefs.quietEnd || prefs.quietStart === prefs.quietEnd) return false;
  const t = partsIn(now, tz).time;
  return prefs.quietStart < prefs.quietEnd ? t >= prefs.quietStart && t < prefs.quietEnd : t >= prefs.quietStart || t < prefs.quietEnd;
}

/**
 * Entrega ao Telegram com respeito aos limites da API:
 * ~1 mensagem por segundo por conversa, 429 com retry_after, novas tentativas
 * controladas (fila de saída) e dedupe por chave (cada notificação sai uma única vez).
 */
export class Delivery {
  private readonly last = new Map<number, number>();
  private readonly chains = new Map<number, Promise<unknown>>();
  /** Renderização das notificações (definida pelo bot: botões de aprovação, tarefa e link). */
  render: ((link: LinkRow, n: NotificationRow) => Promise<Rendered | null>) | null = null;

  constructor(
    private readonly d: TelegramDeps,
    private readonly links: LinkService,
    private readonly paceMs = 1_000,
  ) {}

  /** Chamada direta à API serializada por conversa (respeita o intervalo mínimo entre mensagens). */
  async api<T = unknown>(chatId: number, method: string, params: Record<string, unknown>): Promise<T> {
    const client = this.d.client;
    if (!client) throw new TelegramApiError(method, 0, "bot não configurado", null);
    const run = async () => {
      const wait = (this.last.get(chatId) ?? 0) + this.paceMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        return await client.call<T>(method, { chat_id: chatId, ...params });
      } finally {
        this.last.set(chatId, Date.now());
      }
    };
    const prev = this.chains.get(chatId) ?? Promise.resolve();
    const next = prev.then(run, run);
    this.chains.set(
      chatId,
      next.catch(() => undefined),
    );
    return next;
  }

  /** Envio de arquivo (multipart) com uma nova tentativa se o Telegram pedir para aguardar. */
  async document(chatId: number, file: { name: string; data: Buffer; mimeType: string }, params: Record<string, unknown> = {}) {
    const client = this.d.client;
    if (!client) throw new TelegramApiError("sendDocument", 0, "bot não configurado", null);
    for (let attempt = 0; ; attempt++) {
      try {
        await this.d.client!.call("sendChatAction", { chat_id: chatId, action: "upload_document" }).catch(() => undefined);
        return await client.upload<{ message_id: number }>("sendDocument", "document", file, { chat_id: chatId, ...params });
      } catch (e) {
        if (e instanceof TelegramApiError && e.code === 429 && attempt < 2) {
          await new Promise((r) => setTimeout(r, Math.min(30, e.retryAfter ?? 3) * 1_000));
          continue;
        }
        throw e;
      }
    }
  }

  /**
   * Mensagem para a conversa: tenta na hora; falha temporária vai para a fila de saída.
   * Com dedupeKey, a mesma mensagem nunca é enviada duas vezes.
   */
  async send(target: { chatId: number; linkId?: string | null }, method: string, payload: Record<string, unknown>, opts: { dedupeKey?: string } = {}): Promise<{ message_id: number } | null> {
    let rowId: string | null = null;
    if (opts.dedupeKey) {
      const [r] = await asSystem(this.d.db, (t) =>
        t.insert(telegramOutbox).values({ linkId: target.linkId ?? null, chatId: target.chatId, method, payload, dedupeKey: opts.dedupeKey }).onConflictDoNothing().returning({ id: telegramOutbox.id }),
      );
      if (!r) return null; // já enviada (ou na fila)
      rowId = r.id;
    }
    try {
      const res = await this.api<{ message_id: number }>(target.chatId, method, payload);
      if (rowId) await asSystem(this.d.db, (t) => t.update(telegramOutbox).set({ status: "sent", sentAt: new Date(), attempts: 1 }).where(eq(telegramOutbox.id, rowId!)));
      return res;
    } catch (e) {
      await this.failed(e, target, method, payload, rowId, 1);
      return null;
    }
  }

  private async failed(e: unknown, target: { chatId: number; linkId?: string | null }, method: string, payload: Record<string, unknown>, rowId: string | null, attempts: number) {
    const err = e instanceof TelegramApiError ? e : new TelegramApiError(method, 0, (e as Error).message, null);
    if (err.transient && attempts < MAX_ATTEMPTS) {
      const delay = err.retryAfter ? err.retryAfter * 1_000 : Math.min(300_000, 2 ** attempts * 5_000);
      const nextAt = new Date(Date.now() + delay);
      if (rowId) await asSystem(this.d.db, (t) => t.update(telegramOutbox).set({ status: "pending", attempts, nextAt, lastError: err.description.slice(0, 300) }).where(eq(telegramOutbox.id, rowId)));
      else await asSystem(this.d.db, (t) => t.insert(telegramOutbox).values({ linkId: target.linkId ?? null, chatId: target.chatId, method, payload, attempts, nextAt, lastError: err.description.slice(0, 300) }));
      return;
    }
    if (rowId) await asSystem(this.d.db, (t) => t.update(telegramOutbox).set({ status: "failed", attempts, lastError: err.description.slice(0, 300) }).where(eq(telegramOutbox.id, rowId)));
    if (err.unreachable && target.linkId) {
      const [l] = await asSystem(this.d.db, (t) => t.select().from(telegramLinks).where(eq(telegramLinks.id, target.linkId!)));
      if (l) await this.links.audit(l, "unreachable", "O Telegram recusou a entrega (bot bloqueado ou conversa encerrada).");
    }
    this.d.log?.warn?.({ method, code: err.code, description: err.description }, "telegram: falha de entrega");
  }

  /** Reenvia o que está na fila de saída e já pode sair. */
  async flush(now = new Date()) {
    const rows = await asSystem(this.d.db, (t) =>
      t.select().from(telegramOutbox).where(and(eq(telegramOutbox.status, "pending"), lte(telegramOutbox.nextAt, now))).orderBy(asc(telegramOutbox.nextAt)).limit(50),
    );
    for (const r of rows) {
      // Reserva a linha (outra execução não envia a mesma mensagem).
      const [claimed] = await asSystem(this.d.db, (t) =>
        t.update(telegramOutbox).set({ nextAt: new Date(Date.now() + 120_000) }).where(and(eq(telegramOutbox.id, r.id), eq(telegramOutbox.status, "pending"), lte(telegramOutbox.nextAt, now))).returning({ id: telegramOutbox.id }),
      );
      if (!claimed) continue;
      if (r.linkId) {
        const [l] = await asSystem(this.d.db, (t) => t.select({ revokedAt: telegramLinks.revokedAt }).from(telegramLinks).where(eq(telegramLinks.id, r.linkId!)));
        if (!l || l.revokedAt) {
          await asSystem(this.d.db, (t) => t.update(telegramOutbox).set({ status: "skipped", lastError: "vínculo revogado" }).where(eq(telegramOutbox.id, r.id)));
          continue;
        }
      }
      try {
        await this.api(r.chatId, r.method, r.payload as Record<string, unknown>);
        await asSystem(this.d.db, (t) => t.update(telegramOutbox).set({ status: "sent", sentAt: new Date(), attempts: r.attempts + 1 }).where(eq(telegramOutbox.id, r.id)));
      } catch (e) {
        await this.failed(e, { chatId: r.chatId, linkId: r.linkId }, r.method, r.payload as Record<string, unknown>, r.id, r.attempts + 1);
      }
    }
  }

  /** Notificações novas do SEO Master → Telegram, conforme as preferências de cada vínculo. */
  async scan(now = new Date()) {
    if (!this.d.client || !this.render) return;
    const links = await asSystem(this.d.db, (t) => t.select().from(telegramLinks).where(isNull(telegramLinks.revokedAt)));
    const tz = new Map<string, string>();
    for (const link of links) {
      try {
        if (!tz.has(link.workspaceId)) tz.set(link.workspaceId, (await this.d.workspace.tasks.getSettings({ userId: link.userId, workspaceId: link.workspaceId })).timezone);
        await this.scanLink(link, tz.get(link.workspaceId)!, now);
      } catch (e) {
        this.d.log?.error({ err: e }, "telegram: varredura de notificações");
      }
    }
  }

  private async scanLink(link: LinkRow, tz: string, now: Date) {
    const prefs = TelegramPrefs.parse(link.prefs ?? {});
    const since = new Date(Math.max(new Date(link.notifySince).getTime(), now.getTime() - MAX_AGE_MS * 2));
    const rows = await asSystem(this.d.db, (t) =>
      t
        .select()
        .from(notifications)
        .where(and(eq(notifications.userId, link.userId), eq(notifications.workspaceId, link.workspaceId), gt(notifications.createdAt, since)))
        .orderBy(asc(notifications.createdAt))
        .limit(100),
    );
    if (!rows.length) return;
    const keys = rows.map((r) => `notif:${r.id}`);
    const done = new Set(
      (await asSystem(this.d.db, (t) => t.select({ k: telegramOutbox.dedupeKey }).from(telegramOutbox).where(inArray(telegramOutbox.dedupeKey, keys)))).map((r) => r.k),
    );
    const quiet = inQuiet(prefs, tz, now);
    const hourAgo = new Date(now.getTime() - 3_600_000);
    let sentLastHour = Number(
      (
        (await asSystem(this.d.db, (t) =>
          t
            .select({ n: sql<number>`count(*)::int` })
            .from(telegramOutbox)
            .where(and(eq(telegramOutbox.linkId, link.id), sql`${telegramOutbox.dedupeKey} like 'notif:%'`, inArray(telegramOutbox.status, ["sent", "pending"]), gt(telegramOutbox.createdAt, hourAgo))),
        )) as [{ n: number }]
      )[0].n,
    );
    let overflow = 0;
    const skip = (r: NotificationRow, why: string) =>
      asSystem(this.d.db, (t) => t.insert(telegramOutbox).values({ linkId: link.id, chatId: link.chatId, method: "sendMessage", payload: {}, dedupeKey: `notif:${r.id}`, status: "skipped", lastError: why }).onConflictDoNothing());
    for (const r of rows) {
      if (done.has(`notif:${r.id}`)) continue;
      const cat = categoryOf(r.kind, r.dedupeKey);
      if (!cat) {
        await skip(r, "tipo não enviado ao Telegram");
        continue;
      }
      if (!prefs.categories[cat]) {
        await skip(r, "categoria desativada");
        continue;
      }
      if (r.readAt) {
        await skip(r, "já lida no SEO Master");
        continue;
      }
      if (now.getTime() - new Date(r.createdAt).getTime() > MAX_AGE_MS) {
        await skip(r, "antiga demais");
        continue;
      }
      if (quiet) continue; // espera o fim do horário de silêncio
      if (sentLastHour >= prefs.maxPerHour) {
        overflow++;
        await skip(r, "limite por hora (incluída no resumo)");
        continue;
      }
      const m = await this.render!(link, r);
      if (!m) {
        await skip(r, "já apresentada na conversa");
        continue;
      }
      await this.send({ chatId: link.chatId, linkId: link.id }, "sendMessage", { text: m.text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(m.reply_markup ? { reply_markup: m.reply_markup } : {}) }, { dedupeKey: `notif:${r.id}` });
      await this.links.log(link, "out", "notification", r.title, { notificationId: r.id, kind: r.kind });
      sentLastHour++;
    }
    if (overflow > 0) {
      const hour = now.toISOString().slice(0, 13);
      await this.send(
        { chatId: link.chatId, linkId: link.id },
        "sendMessage",
        {
          text: `🔕 <b>Limite de ${prefs.maxPerHour} notificações por hora atingido.</b>\nOutras atualizações foram guardadas no SEO Master. Use /notifications para ver as pendentes ou ajuste o limite em /settings.`,
          parse_mode: "HTML",
        },
        { dedupeKey: `digest:${link.id}:${hour}` },
      );
    }
  }
}
