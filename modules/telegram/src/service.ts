import { timingSafeEqual } from "node:crypto";
import type { TelegramStatusDTO } from "@seo-master/contracts";
import { asSystem, telegramLinks } from "@seo-master/db";
import { isNull } from "drizzle-orm";
import { BOT_COMMANDS, MENU_KEYBOARD, TelegramBot } from "./bot";
import { TelegramApiError, type TgUpdate } from "./client";
import { Delivery } from "./delivery";
import { TelegramError, type Actor, type TelegramDeps } from "./deps";
import { esc } from "./format";
import { LinkService, linkDTO } from "./links";

export const BOT_PROFILE = {
  name: "SEO Master AI",
  shortDescription: "Assistente oficial do SEO Master: Sigma, agentes, projetos, tarefas e notificações.",
  description:
    "Assistente oficial do SEO Master no Telegram. Converse com o Sigma e os agentes, acompanhe projetos e tarefas do Workspace, envie arquivos, aprove planos e receba notificações. Para começar, gere um código de vinculação em SEO Master › Telegram AI.",
} as const;

/** Atualizações recebidas (o resto é ignorado pelo Telegram, poupando requisições). */
const ALLOWED_UPDATES = ["message", "callback_query"];

/**
 * Telegram AI: liga o bot oficial (Bot API) aos serviços centrais do SEO Master.
 * Sem TELEGRAM_BOT_TOKEN o módulo fica "não configurado" — nada é simulado.
 */
export class TelegramService {
  readonly links: LinkService;
  readonly out: Delivery;
  readonly bot: TelegramBot;
  private me: { id: number; username: string } | null = null;
  private startError: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private pollAbort: AbortController | null = null;
  private lastDue = 0;
  private ticking = false;

  constructor(
    readonly d: TelegramDeps,
    opts: { paceMs?: number } = {},
  ) {
    this.links = new LinkService(d);
    this.out = new Delivery(d, this.links, opts.paceMs ?? 1_000);
    this.bot = new TelegramBot(d, this.links, this.out);
    // Canal externo de avisos exibido nas preferências de notificação do Workspace.
    d.workspace.notifications.telegram = async (a) => {
      if (!d.client) return { configured: false, reason: "O bot do Telegram não está configurado no servidor (TELEGRAM_BOT_TOKEN)." };
      const l = await this.links.active(a);
      return l ? { configured: true, reason: `Vinculado${l.username ? ` a @${l.username}` : ""}. Ajuste os tipos em Telegram AI.` } : { configured: false, reason: "Vincule seu Telegram em Telegram AI para receber avisos por lá." };
    };
    // Agentes de módulo disponíveis no chat do Telegram, com os dados reais de cada módulo.
    for (const [slug, context] of Object.entries(d.integrations?.moduleContext ?? {})) {
      d.workspace.conversations.registerModuleAgent({ slug: slug as "spyseo-analyst", context: context! });
    }
  }

  get configured() {
    return Boolean(this.d.client);
  }

  /** Inicialização: identidade do bot, comandos, perfil e webhook (ou polling em desenvolvimento). */
  async start() {
    const c = this.d.client;
    if (!c || this.d.config.mode === "off") return;
    try {
      this.me = await c.call<{ id: number; username: string }>("getMe");
      this.bot.username = this.me.username;
      await c.call("setMyCommands", { commands: BOT_COMMANDS });
      await this.profile();
      if (this.d.config.mode === "webhook") {
        if (!this.d.config.webhookUrl || !this.d.config.webhookSecret) throw new TelegramError("not_configured", "Modo webhook exige TELEGRAM_WEBHOOK_URL e TELEGRAM_WEBHOOK_SECRET.");
        await c.call("setWebhook", { url: this.d.config.webhookUrl, secret_token: this.d.config.webhookSecret, allowed_updates: ALLOWED_UPDATES, max_connections: 20 });
      } else {
        await c.call("deleteWebhook", { drop_pending_updates: false });
        void this.poll();
      }
      this.startError = null;
      this.d.log?.info?.({ bot: this.me.username, mode: this.d.config.mode }, "Telegram AI ativo");
    } catch (e) {
      this.startError = e instanceof TelegramApiError ? `${e.method}: ${e.description}` : (e as Error).message;
      this.d.log?.error({ err: this.startError }, "Telegram AI: falha ao iniciar");
    }
    await this.bot.resume();
    this.startScheduler();
  }

  /** Nome e descrições do bot (só altera quando diferem — a API limita essas chamadas). */
  private async profile() {
    const c = this.d.client!;
    const name = await c.call<{ name: string }>("getMyName").catch(() => null);
    if (name && name.name !== BOT_PROFILE.name) await c.call("setMyName", { name: BOT_PROFILE.name }).catch((e) => this.d.log?.warn?.({ err: String(e) }, "setMyName"));
    const desc = await c.call<{ description: string }>("getMyDescription").catch(() => null);
    if (desc && desc.description !== BOT_PROFILE.description) await c.call("setMyDescription", { description: BOT_PROFILE.description }).catch(() => undefined);
    const short = await c.call<{ short_description: string }>("getMyShortDescription").catch(() => null);
    if (short && short.short_description !== BOT_PROFILE.shortDescription) await c.call("setMyShortDescription", { short_description: BOT_PROFILE.shortDescription }).catch(() => undefined);
  }

  /** Long polling (desenvolvimento sem URL pública). Um único consumidor por bot. */
  private async poll() {
    if (this.polling || !this.d.client) return;
    this.polling = true;
    let offset = 0;
    while (this.polling) {
      try {
        const ups = await this.d.client.call<TgUpdate[]>("getUpdates", { offset, timeout: 25, allowed_updates: ALLOWED_UPDATES }, 35_000);
        for (const u of ups) {
          offset = Math.max(offset, u.update_id + 1);
          await this.bot.receive(u);
        }
      } catch (e) {
        if (!this.polling) break;
        const wait = e instanceof TelegramApiError && e.retryAfter ? e.retryAfter * 1_000 : 5_000;
        if (!(e instanceof TelegramApiError && e.code === 0)) this.d.log?.warn?.({ err: String((e as Error).message) }, "Telegram AI: getUpdates");
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  /** Webhook: o segredo do cabeçalho X-Telegram-Bot-Api-Secret-Token é comparado em tempo constante. */
  verifySecret(header: unknown) {
    const secret = this.d.config.webhookSecret;
    if (!secret || typeof header !== "string") return false;
    const a = Buffer.from(header);
    const b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async webhook(header: unknown, body: unknown) {
    if (!this.configured || this.d.config.mode !== "webhook") return "disabled" as const;
    if (!this.verifySecret(header)) return "forbidden" as const;
    await this.bot.receive(body as TgUpdate);
    return "ok" as const;
  }

  /* ---------------- Agendador: fila de saída, notificações e prazos ---------------- */

  startScheduler(ms = 20_000) {
    if (this.timer || !this.d.client) return;
    this.timer = setInterval(() => void this.tick(), ms);
    this.timer.unref?.();
  }

  async tick(now = new Date()) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.out.flush(now);
      // Prazos próximos e atrasados viram notificações (a cada 15 min) para quem tem Telegram vinculado.
      if (now.getTime() - this.lastDue > 15 * 60_000) {
        this.lastDue = now.getTime();
        const links = await asSystem(this.d.db, (t) => t.select().from(telegramLinks).where(isNull(telegramLinks.revokedAt)));
        for (const l of links) await this.d.workspace.notifications.checkDue({ userId: l.userId, workspaceId: l.workspaceId }).catch((e) => this.d.log?.error({ err: e }, "telegram: prazos"));
        for (const w of new Set(links.map((l) => l.workspaceId))) await this.d.workspace.notifications.checkReminders(w, now).catch(() => undefined);
      }
      await this.out.scan(now);
    } catch (e) {
      this.d.log?.error({ err: e }, "telegram: agendador");
    } finally {
      this.ticking = false;
    }
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.polling = false;
    this.bot.stop();
  }

  async idle() {
    await this.bot.idle();
  }

  /* ---------------- Interface web ---------------- */

  async status(actor: Actor): Promise<TelegramStatusDTO> {
    const link = await this.links.active(actor);
    const code = await this.links.pendingCode(actor);
    let webhook: TelegramStatusDTO["bot"]["webhook"] = null;
    if (this.d.client && this.d.config.mode === "webhook" && this.me) {
      const w = await this.d.client.call<{ url: string; pending_update_count: number; last_error_message?: string; last_error_date?: number }>("getWebhookInfo").catch(() => null);
      if (w) webhook = { url: w.url, pendingUpdates: w.pending_update_count, lastError: w.last_error_message ?? null, lastErrorAt: w.last_error_date ? new Date(w.last_error_date * 1_000).toISOString() : null };
    }
    const reason = !this.d.client
      ? "Defina TELEGRAM_BOT_TOKEN (BotFather) no servidor para ativar o bot."
      : this.d.config.mode === "off"
        ? "O bot está desligado (TELEGRAM_MODE=off)."
        : this.startError
          ? `O bot não iniciou: ${this.startError}`
          : null;
    return {
      bot: { configured: Boolean(this.d.client && this.me && !this.startError), reason, username: this.me?.username ?? null, mode: this.d.config.mode, webhook, appLinks: Boolean(this.d.config.appUrl) },
      link: link ? linkDTO(link) : null,
      pendingCode: code ? { expiresAt: code.expiresAt.toISOString() } : null,
    };
  }

  async generateCode(actor: Actor) {
    if (!this.me) throw new TelegramError("not_configured", "O bot do Telegram não está ativo neste servidor.");
    return this.links.generateCode(actor, this.me.username);
  }

  async revoke(actor: Actor) {
    const l = await this.links.revoke(actor, "Desconectado pelo SEO Master.", "web");
    if (l && this.d.client)
      await this.d.client
        .call("sendMessage", { chat_id: l.chatId, text: "🔌 Este Telegram foi desconectado do SEO Master pela plataforma. Para usar de novo, gere um novo código em Telegram AI.", reply_markup: { remove_keyboard: true } })
        .catch(() => undefined);
    return { ok: true };
  }

  /** Mensagem de teste para confirmar que a entrega funciona. */
  async test(actor: Actor) {
    const l = await this.links.active(actor);
    if (!l) throw new TelegramError("not_found", "Nenhum Telegram vinculado.");
    if (!this.d.client) throw new TelegramError("not_configured", "O bot não está configurado.");
    try {
      await this.out.api(l.chatId, "sendMessage", { text: `✅ <b>Teste do SEO Master</b>\nAs notificações chegam aqui, ${esc(l.firstName || "")}.`, parse_mode: "HTML", reply_markup: MENU_KEYBOARD });
    } catch (e) {
      if (e instanceof TelegramApiError && e.unreachable) throw new TelegramError("conflict", "O Telegram recusou a entrega: o bot foi bloqueado ou a conversa foi apagada. Abra o bot e envie /start.");
      throw new TelegramError("conflict", "O Telegram não respondeu. Tente de novo em instantes.");
    }
    await this.links.log(l, "out", "test", "Mensagem de teste");
    return { ok: true };
  }
}
