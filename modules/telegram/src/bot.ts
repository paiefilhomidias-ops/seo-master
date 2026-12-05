import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { and, desc, eq, gt, inArray, lt } from "drizzle-orm";
import { TelegramPermissions, TELEGRAM_PERMISSION_LABEL, type TelegramPermission } from "@seo-master/contracts";
import { asSystem, telegramApprovals, telegramJobs, telegramLinks, telegramUpdates } from "@seo-master/db";
import type { ReplySettled } from "@seo-master/module-workspace";
import { TG_LIMITS, TelegramApiError, type InlineButton, type ReplyKeyboard, type ReplyMarkup, type TgCallbackQuery, type TgMessage, type TgUpdate, type TgUser } from "./client";
import { Denied, type Actor, type TelegramDeps } from "./deps";
import type { Delivery, NotificationRow, Rendered } from "./delivery";
import { clip, esc, mdToHtml, splitMarkdown } from "./format";
import { looksLikeCode, type LinkRow, type LinkService } from "./links";
import { loadSession, ref, saveSession, type Ref, type SessionState } from "./session";
import { Features } from "./features";

export type Ctx = { link: LinkRow; actor: Actor; chat: number; from: TgUser; perms: TelegramPermissions; s: SessionState; msgId: number | null; cbId: string | null; answered: boolean };

export { Denied };

type Approval = typeof telegramApprovals.$inferSelect;
type Job = typeof telegramJobs.$inferSelect;

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 30;
const APPROVAL_TTL_MS = 30 * 60_000;
const NOTIFY_APPROVAL_TTL_MS = 24 * 3_600_000;

/** Botões fixos do teclado (atalhos para os comandos). */
const MENU: Record<string, string> = {
  "Σ Sigma": "sigma",
  "🤖 Agentes": "agents",
  "📁 Projetos": "projects",
  "✅ Tarefas": "tasks",
  "➕ Nova tarefa": "newtask",
  "📊 Status": "status",
  "🔔 Notificações": "notifications",
  "⚙️ Ajustes": "settings",
};
export const MENU_KEYBOARD: ReplyKeyboard = {
  keyboard: [
    [{ text: "Σ Sigma" }, { text: "🤖 Agentes" }],
    [{ text: "📁 Projetos" }, { text: "✅ Tarefas" }],
    [{ text: "➕ Nova tarefa" }, { text: "📊 Status" }],
    [{ text: "🔔 Notificações" }, { text: "⚙️ Ajustes" }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: "Escreva para o agente atual…",
};

/** Comandos publicados no menu do bot (setMyCommands). */
export const BOT_COMMANDS = [
  { command: "start", description: "Início e vinculação da conta" },
  { command: "help", description: "Como usar o SEO Master AI" },
  { command: "sigma", description: "Sigma: planejar, produzir e distribuir" },
  { command: "agents", description: "Escolher o agente da conversa" },
  { command: "projects", description: "Seus projetos" },
  { command: "tasks", description: "Tarefas pendentes, prazos e concluídas" },
  { command: "newtask", description: "Criar uma tarefa" },
  { command: "status", description: "Andamento de produções e agentes" },
  { command: "notifications", description: "Notificações não lidas" },
  { command: "settings", description: "Preferências de notificação" },
  { command: "newchat", description: "Começar uma nova conversa com o agente" },
  { command: "cancel", description: "Cancelar o fluxo atual" },
  { command: "disconnect", description: "Desconectar sua conta" },
];

const CONFIRM_WORDS = /^(sim|s|ok|okay|pode|confirmo|confirmar|aprovo|aprovar|aprovado|yes|y|manda|vai|claro|isso|beleza|blz|👍|✅)[.! ]*$/i;

/**
 * O bot: recebe atualizações (webhook ou polling), garante que cada uma é processada uma
 * única vez, verifica o vínculo a cada atualização e executa as operações reais da plataforma.
 */
export class TelegramBot {
  readonly f: Features;
  username: string | null = null;
  private readonly queues = new Map<number, Promise<void>>();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly rate = new Map<number, { start: number; n: number; warned: boolean }>();
  private readonly typing = new Map<string, ReturnType<typeof setInterval>>();
  private readonly early = new Map<string, ReplySettled>();

  constructor(
    readonly d: TelegramDeps,
    readonly links: LinkService,
    readonly out: Delivery,
  ) {
    this.f = new Features(this);
    out.render = (link, n) => this.renderNotification(link, n);
    d.workspace.conversations.onReplySettled((e) => void this.track(this.onSettled(e)));
  }

  /* ---------------- Recepção e fila por usuário ---------------- */

  /** Registra a atualização (update_id único) e a processa em segundo plano. Duplicadas são ignoradas. */
  async receive(u: TgUpdate): Promise<"accepted" | "duplicate" | "ignored"> {
    if (typeof u?.update_id !== "number") return "ignored";
    const from = u.message?.from ?? u.callback_query?.from ?? u.edited_message?.from ?? null;
    const kind = u.message ? "message" : u.callback_query ? "callback_query" : u.edited_message ? "edited_message" : "other";
    const handled = kind === "message" || kind === "callback_query";
    const [row] = await asSystem(this.d.db, (t) =>
      t
        .insert(telegramUpdates)
        .values({ updateId: u.update_id, telegramUserId: from?.id ?? null, kind, payload: u, status: handled ? "received" : "ignored", processedAt: handled ? null : new Date() })
        .onConflictDoNothing()
        .returning({ id: telegramUpdates.updateId }),
    );
    if (!row) return "duplicate";
    if (!handled || !from) return "ignored";
    this.enqueue(from.id, () => this.process(u));
    return "accepted";
  }

  /** Executa em ordem, por usuário (evita corridas no estado da conversa). */
  enqueue(key: number, fn: () => Promise<void>) {
    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn).catch((e) => this.d.log?.error({ err: e }, "telegram: fila"));
    this.queues.set(key, next);
    this.track(next);
    void next.then(() => {
      if (this.queues.get(key) === next) this.queues.delete(key);
    });
  }

  private track<T>(p: Promise<T>) {
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p)).catch(() => undefined);
    return p;
  }

  /** Espera tudo o que está em andamento (testes e desligamento). */
  async idle() {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  stop() {
    for (const t of this.typing.values()) clearInterval(t);
    this.typing.clear();
  }

  /** Depois de reiniciar: reprocessa o que foi recebido e não começou; o que estava no meio não é repetido. */
  async resume() {
    const hourAgo = new Date(Date.now() - 3_600_000);
    await asSystem(this.d.db, (t) => t.update(telegramUpdates).set({ status: "failed", error: "interrompida por reinício do servidor", processedAt: new Date() }).where(eq(telegramUpdates.status, "processing")));
    await asSystem(this.d.db, (t) => t.update(telegramJobs).set({ status: "failed", error: "interrompido por reinício do servidor", finishedAt: new Date() }).where(and(eq(telegramJobs.status, "running"), inArray(telegramJobs.kind, ["sigma", "analysis", "distribution", "spy_report", "sigma_new"]))));
    const rows = await asSystem(this.d.db, (t) => t.select().from(telegramUpdates).where(and(eq(telegramUpdates.status, "received"), gt(telegramUpdates.receivedAt, hourAgo))).orderBy(telegramUpdates.updateId));
    for (const r of rows) {
      const u = r.payload as TgUpdate;
      const from = u.message?.from ?? u.callback_query?.from;
      if (from) this.enqueue(from.id, () => this.process(u));
    }
    await asSystem(this.d.db, (t) => t.update(telegramUpdates).set({ status: "ignored", error: "antiga demais" }).where(and(eq(telegramUpdates.status, "received"), lt(telegramUpdates.receivedAt, hourAgo))));
  }

  private async process(u: TgUpdate) {
    const [claimed] = await asSystem(this.d.db, (t) => t.update(telegramUpdates).set({ status: "processing" }).where(and(eq(telegramUpdates.updateId, u.update_id), eq(telegramUpdates.status, "received"))).returning({ id: telegramUpdates.updateId }));
    if (!claimed) return;
    try {
      await this.handle(u);
      await asSystem(this.d.db, (t) => t.update(telegramUpdates).set({ status: "done", processedAt: new Date() }).where(eq(telegramUpdates.updateId, u.update_id)));
    } catch (e) {
      this.d.log?.error({ err: e }, "telegram: atualização");
      await asSystem(this.d.db, (t) => t.update(telegramUpdates).set({ status: "failed", error: String((e as Error).message).slice(0, 500), processedAt: new Date() }).where(eq(telegramUpdates.updateId, u.update_id)));
    }
  }

  /** Limite de mensagens por usuário (por minuto). */
  private allow(tgId: number) {
    const now = Date.now();
    const r = this.rate.get(tgId);
    if (!r || now - r.start > RATE_WINDOW_MS) {
      this.rate.set(tgId, { start: now, n: 1, warned: false });
      return "ok" as const;
    }
    r.n++;
    if (r.n <= RATE_MAX) return "ok" as const;
    if (r.warned) return "drop" as const;
    r.warned = true;
    return "warn" as const;
  }

  private async handle(u: TgUpdate) {
    const m = u.message;
    const q = u.callback_query;
    const from = m?.from ?? q?.from;
    const chat = m?.chat ?? q?.message?.chat;
    if (!from || from.is_bot || !chat) return;
    if (chat.type !== "private") {
      if (m) await this.out.api(chat.id, "sendMessage", { text: "Por segurança, o SEO Master AI só atende em conversa privada." }).catch(() => undefined);
      return;
    }
    const rate = this.allow(from.id);
    if (rate !== "ok") {
      if (q) await this.d.client?.call("answerCallbackQuery", { callback_query_id: q.id, text: "Muitas ações em pouco tempo. Aguarde um minuto." }).catch(() => undefined);
      else if (rate === "warn") await this.out.api(chat.id, "sendMessage", { text: "⏳ Muitas mensagens em pouco tempo. Aguarde um minuto antes de continuar." }).catch(() => undefined);
      return;
    }
    // Identidade verificada a cada atualização: o id numérico enviado pelo Telegram precisa ter vínculo ativo.
    const link = await this.links.byTelegram(from.id);
    if (!link) return this.unlinked(from, chat.id, m, q);
    if (this.d.isSuspended?.(link.userId)) {
      await this.out.api(chat.id, "sendMessage", { text: "Sua conta do SEO Master está suspensa. Entre em contato com o suporte da plataforma." }).catch(() => undefined);
      return;
    }
    if (link.chatId !== chat.id) await asSystem(this.d.db, (t) => t.update(telegramLinks).set({ chatId: chat.id }).where(eq(telegramLinks.id, link.id)));
    const ctx: Ctx = {
      link: { ...link, chatId: chat.id },
      actor: { userId: link.userId, workspaceId: link.workspaceId },
      chat: chat.id,
      from,
      perms: TelegramPermissions.parse(link.permissions ?? {}),
      s: await loadSession(this.d, link),
      msgId: q?.message?.message_id ?? null,
      cbId: q?.id ?? null,
      answered: false,
    };
    try {
      if (q) await this.callback(ctx, q);
      else if (m) await this.message(ctx, m);
    } catch (e) {
      await this.fail(ctx, e);
    } finally {
      if (ctx.cbId && !ctx.answered) await this.answer(ctx);
      await saveSession(this.d, ctx.link, ctx.s);
    }
  }

  /** Erros: mensagens dos serviços são mostradas; falhas internas, não (só registradas). */
  async fail(ctx: Ctx, e: unknown) {
    const err = e as { code?: unknown; message?: string };
    if (e instanceof Denied) return void (await this.say(ctx, `🔒 ${esc(e.message)}`));
    if (typeof err.code === "string" && /^[a-z_]+$/.test(err.code) && err.message) return void (await this.say(ctx, `⚠️ ${esc(err.message)}`));
    if (e instanceof TelegramApiError) this.d.log?.warn?.({ method: e.method, code: e.code }, "telegram: chamada falhou");
    else this.d.log?.error({ err: e }, "telegram: erro ao processar");
    await this.say(ctx, "⚠️ Não consegui concluir agora. Tente de novo em instantes.");
  }

  /* ---------------- Sem vínculo ---------------- */

  private async unlinked(from: TgUser, chatId: number, m?: TgMessage, q?: TgCallbackQuery) {
    if (q) {
      await this.d.client?.call("answerCallbackQuery", { callback_query_id: q.id, text: "Vincule sua conta do SEO Master primeiro.", show_alert: true }).catch(() => undefined);
      return;
    }
    const text = m?.text?.trim() ?? "";
    const payload = text.match(/^\/start(?:@\w+)?\s+(\S+)/)?.[1];
    const code = payload ?? (looksLikeCode(text) ? text : null);
    if (code) return this.redeem(from, chatId, code);
    await this.out.api(chatId, "sendMessage", {
      parse_mode: "HTML",
      text: [
        "👋 <b>Olá! Eu sou o SEO Master AI</b>, o assistente oficial do SEO Master no Telegram.",
        "",
        "Com a conta vinculada você conversa com o Sigma e os agentes, acompanha projetos e tarefas, envia arquivos, aprova planos e recebe notificações — tudo com os dados reais da sua conta.",
        "",
        "<b>Para vincular:</b>",
        "1. No SEO Master, abra <b>Telegram AI</b> e toque em <b>Gerar código</b>.",
        "2. Envie aqui o código de 8 caracteres (ex.: <code>ABCD-2345</code>) ou use o botão “Abrir no Telegram”.",
        "",
        "<i>O código vale 10 minutos e só pode ser usado uma vez. Seu nome de usuário do Telegram não é usado como prova de identidade.</i>",
      ].join("\n"),
    }).catch(() => undefined);
  }

  private async redeem(from: TgUser, chatId: number, code: string) {
    const r = await this.links.redeem(from, chatId, code);
    if (!r.ok) {
      await this.out.api(chatId, "sendMessage", { text: `❌ ${r.message}` }).catch(() => undefined);
      return;
    }
    const lines = [
      `✅ <b>Conta vinculada!</b> Olá, ${esc(r.name || from.first_name)}.`,
      `Workspace: <b>${esc(r.workspace)}</b>.`,
      r.replaced ? "<i>O Telegram vinculado antes a esta conta foi desconectado.</i>" : "",
      "",
      "Escreva qualquer pedido e o <b>Sigma</b> responde — ou escolha outro agente em /agents.",
      "Use o teclado abaixo para projetos, tarefas, status e notificações. /help mostra tudo.",
    ].filter((l, i) => l || i === 3);
    await this.out.api(chatId, "sendMessage", { parse_mode: "HTML", text: lines.join("\n"), reply_markup: MENU_KEYBOARD }).catch(() => undefined);
    await this.links.log(r.link, "out", "linked", "Conta vinculada");
  }

  /* ---------------- Mensagens ---------------- */

  private async message(ctx: Ctx, m: TgMessage) {
    if (m.document || m.photo || m.audio || m.voice || m.video || m.video_note) {
      await this.links.log(ctx.link, "in", "file", m.caption ?? m.document?.file_name ?? "arquivo");
      return this.f.fileIn(ctx, m);
    }
    const text = (m.text ?? "").trim();
    if (!text) return void (await this.say(ctx, "Envie texto, arquivos (documentos, planilhas, imagens, áudio ou vídeo) ou use os comandos do menu."));
    const cmd = text.match(/^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i);
    const menu = MENU[text];
    if (cmd || menu) {
      const name = menu ?? cmd![1]!.toLowerCase();
      const arg = menu ? "" : (cmd![2] ?? "").trim();
      await this.links.log(ctx.link, "in", "command", text.slice(0, 200));
      if (name === "start" && arg && looksLikeCode(arg)) return this.redeem(ctx.from, ctx.chat, arg);
      ctx.s.flow = null;
      return this.command(ctx, name, arg);
    }
    await this.links.log(ctx.link, "in", "text", text);
    if (ctx.s.flow) return this.f.flowText(ctx, text);
    if (CONFIRM_WORDS.test(text) && (await this.hasPendingApproval(ctx))) {
      return void (await this.say(ctx, "Para autorizar uma ação, use os botões <b>Confirmar</b> ou <b>Cancelar</b> da mensagem do pedido. Mensagens de texto não são consideradas autorização."));
    }
    return this.f.chat(ctx, text, []);
  }

  async command(ctx: Ctx, name: string, arg: string) {
    const f = this.f;
    switch (name) {
      case "start":
      case "menu":
        return this.welcome(ctx);
      case "help":
        return this.help(ctx);
      case "agents":
        return f.agents(ctx);
      case "newchat":
        return f.newChat(ctx);
      case "projects":
        return f.projects(ctx, 0);
      case "newproject":
        return f.newProject(ctx, arg);
      case "tasks":
        return f.tasks(ctx, "open");
      case "newtask":
        return f.newTask(ctx, arg);
      case "status":
        return f.status(ctx);
      case "notifications":
        return f.notifications(ctx);
      case "sigma":
        return f.sigmaMenu(ctx);
      case "settings":
        return f.settings(ctx);
      case "cancel":
        return void (await this.say(ctx, "Fluxo cancelado. Escreva sua mensagem ou use o menu."));
      case "disconnect":
        return this.f.disconnect(ctx);
      default:
        return void (await this.say(ctx, "Comando desconhecido. Veja /help."));
    }
  }

  private async welcome(ctx: Ctx) {
    const agent = this.d.core.name(ctx.s.agent);
    await this.say(
      ctx,
      [
        `👋 <b>SEO Master AI</b> — conectado como <b>${esc(ctx.link.firstName || ctx.from.first_name)}</b>.`,
        `Agente atual: <b>${esc(agent)}</b>${ctx.s.projectName ? ` · Projeto: <b>${esc(ctx.s.projectName)}</b>` : ""}.`,
        "",
        "Escreva seu pedido (ex.: “planeje um vídeo sobre…”, “crie uma tarefa…”, “como está o projeto X?”) ou use o menu.",
      ].join("\n"),
      MENU_KEYBOARD,
    );
  }

  private async help(ctx: Ctx) {
    const perms = (Object.keys(TELEGRAM_PERMISSION_LABEL) as TelegramPermission[]).map((p) => `${ctx.perms[p] ? "✅" : "⛔"} ${TELEGRAM_PERMISSION_LABEL[p].label}`);
    await this.say(
      ctx,
      [
        "<b>Como usar</b>",
        "• Escreva livremente: o agente atual responde com o contexto da sua conta (e do projeto selecionado).",
        "• Envie arquivos (PDF, DOCX, planilhas, imagens, áudio, vídeo, texto) com uma legenda para o agente analisar, ou escolha o projeto.",
        "",
        "<b>Comandos</b>",
        ...BOT_COMMANDS.map((c) => `/${c.command} — ${esc(c.description)}`),
        "",
        "<b>Permissões deste vínculo</b> (altere no SEO Master › Telegram AI)",
        ...perms,
        "",
        "<i>Ações importantes (aprovar planos, excluir, arquivar, gerar relatórios) sempre pedem confirmação pelos botões.</i>",
      ].join("\n"),
    );
  }

  /* ---------------- Botões ---------------- */

  private async callback(ctx: Ctx, q: TgCallbackQuery) {
    const data = q.data ?? "";
    await this.links.log(ctx.link, "in", "callback", data);
    const ap = data.match(/^ap:([A-Za-z0-9_-]{8,32}):([yn])$/);
    if (ap) return this.decide(ctx, ap[1]!, ap[2] === "y");
    const direct = data.match(/^(t|tc|p|sp|ct|cc|dl):([0-9a-f-]{36})$/);
    if (direct) {
      const [, k, id] = direct as unknown as [string, string, string];
      if (k === "t") return this.f.taskCard(ctx, id, true);
      if (k === "tc") return this.f.taskSet(ctx, id, { status: "done" }, "Tarefa concluída.");
      if (k === "p") return this.f.projectCard(ctx, id, true);
      if (k === "sp") return this.f.production(ctx, id, true);
      if (k === "ct") return this.f.coreTask(ctx, id);
      if (k === "cc") return this.f.askChanges(ctx, id);
      if (k === "dl") return this.f.deliveryFile(ctx, id);
    }
    const tok = data.match(/^x:([0-9a-z]+)$/)?.[1];
    const r = tok ? ctx.s.refs[tok] : undefined;
    if (!r) return this.answer(ctx, "Este botão expirou. Use o menu novamente.");
    return this.f.action(ctx, r);
  }

  async answer(ctx: Ctx, text?: string, alert = false) {
    if (!ctx.cbId || ctx.answered) return;
    ctx.answered = true;
    await this.d.client?.call("answerCallbackQuery", { callback_query_id: ctx.cbId, ...(text ? { text: text.slice(0, 200), show_alert: alert } : {}) }).catch(() => undefined);
  }

  /* ---------------- Saída ---------------- */

  /** Botão com ação guardada no servidor. */
  b(ctx: Ctx, text: string, r: Ref, style?: InlineButton["style"]): InlineButton {
    return { text, callback_data: ref(ctx.s, r), ...(style ? { style } : {}) };
  }
  /** Link para a página do SEO Master (só quando APP_PUBLIC_URL está configurado). */
  url(text: string, path: string | null | undefined): InlineButton | null {
    const base = this.d.config.appUrl;
    if (!base || !path) return null;
    return { text, url: `${base.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}` };
  }
  kb(rows: (InlineButton | null | undefined)[][]): ReplyMarkup | undefined {
    const r = rows.map((row) => row.filter((x): x is InlineButton => Boolean(x))).filter((row) => row.length);
    return r.length ? { inline_keyboard: r } : undefined;
  }

  async say(ctx: Pick<Ctx, "chat" | "link">, html: string, markup?: ReplyMarkup | (InlineButton | null | undefined)[][]) {
    const reply_markup = Array.isArray(markup) ? this.kb(markup) : markup;
    const res = await this.out.send({ chatId: ctx.chat, linkId: ctx.link.id }, "sendMessage", { text: clip(html, TG_LIMITS.text), parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(reply_markup ? { reply_markup } : {}) });
    await this.links.log(ctx.link, "out", "text", html.replace(/<[^>]+>/g, "").slice(0, 500));
    return res;
  }

  /** Atualiza a mensagem do botão tocado (navegação) ou envia uma nova. */
  async edit(ctx: Ctx, html: string, markup?: (InlineButton | null | undefined)[][], replace = true) {
    if (ctx.msgId && replace) {
      try {
        const reply_markup = markup ? this.kb(markup) : undefined;
        await this.out.api(ctx.chat, "editMessageText", { message_id: ctx.msgId, text: clip(html, TG_LIMITS.text), parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(reply_markup ? { reply_markup } : {}) });
        return;
      } catch (e) {
        if (e instanceof TelegramApiError && /not modified/i.test(e.description)) return;
      }
    }
    await this.say(ctx, html, markup);
  }

  /** Arquivo produzido na plataforma → documento no Telegram (até 50 MB). */
  async file(ctx: Pick<Ctx, "chat" | "link">, name: string, data: Buffer, mimeType: string, caption?: string) {
    if (data.length > TG_LIMITS.uploadBytes) {
      await this.say(ctx, `📎 <b>${esc(name)}</b> tem ${(data.length / 1_048_576).toFixed(1)} MB — acima do limite de 50 MB do Telegram. Baixe pelo SEO Master.`);
      return;
    }
    await this.out.document(ctx.chat, { name, data, mimeType }, caption ? { caption: clip(caption, TG_LIMITS.caption), parse_mode: "HTML" } : {});
    await this.links.log(ctx.link, "out", "file", name, { size: data.length });
  }

  async storedFile(ctx: Ctx, fileId: string) {
    const c = await this.d.workspace.files.content(ctx.actor, fileId);
    if (c.size > TG_LIMITS.uploadBytes) return void (await this.say(ctx, `📎 <b>${esc(c.name)}</b> passa do limite de 50 MB do Telegram. Baixe pelo SEO Master.`));
    await this.file(ctx, c.name, await readFile(c.path), c.mimeType);
  }

  /** Resposta em Markdown dividida em mensagens (ou arquivo, quando muito longa). */
  async markdown(ctx: Ctx, header: string, md: string, buttons: (InlineButton | null)[][] = [], fileName = "resposta.md") {
    const parts = splitMarkdown(md || "(sem conteúdo)");
    const big = parts.length > 4;
    const show = big ? parts.slice(0, 1) : parts;
    for (let i = 0; i < show.length; i++) {
      const last = i === show.length - 1;
      const body = `${i === 0 ? header : ""}${mdToHtml(show[i]!)}${last && big ? "\n\n<i>Resposta longa: o texto completo segue como arquivo.</i>" : ""}`;
      await this.say(ctx, body, last && !big ? buttons : undefined);
    }
    if (big) await this.file(ctx, fileName, Buffer.from(md, "utf8"), "text/markdown", undefined).then(() => (buttons.length ? this.say(ctx, "⬆️ Arquivo completo acima.", buttons) : undefined));
  }

  need(ctx: Ctx, p: TelegramPermission) {
    if (!ctx.perms[p]) throw new Denied(`A permissão “${TELEGRAM_PERMISSION_LABEL[p].label}” está desativada para o Telegram. Ative em SEO Master › Telegram AI.`);
  }

  /* ---------------- Trabalhos demorados ---------------- */

  /** Executa em segundo plano (sem travar a conversa), com indicador de atividade e registro. */
  async job(ctx: Ctx, kind: string, label: string, input: Record<string, unknown>, fn: (job: Job) => Promise<void>, opts: { action?: "typing" | "upload_document" } = {}) {
    const [job] = await asSystem(this.d.db, (t) => t.insert(telegramJobs).values({ workspaceId: ctx.actor.workspaceId, userId: ctx.actor.userId, linkId: ctx.link.id, kind, label, input }).returning());
    this.startTyping(job!.id, ctx.chat, opts.action ?? "typing");
    const link = ctx.link;
    const chat = ctx.chat;
    this.track(
      (async () => {
        try {
          await fn(job!);
          await asSystem(this.d.db, (t) => t.update(telegramJobs).set({ status: "done", finishedAt: new Date() }).where(and(eq(telegramJobs.id, job!.id), eq(telegramJobs.status, "running"))));
        } catch (e) {
          await asSystem(this.d.db, (t) => t.update(telegramJobs).set({ status: "failed", error: String((e as Error).message).slice(0, 500), finishedAt: new Date() }).where(eq(telegramJobs.id, job!.id)));
          await this.withCtx(link, (c) => this.fail(c, e), chat);
        } finally {
          this.stopTyping(job!.id);
        }
      })(),
    );
    return job!;
  }

  private startTyping(id: string, chatId: number, action: string) {
    const tick = () => void this.d.client?.call("sendChatAction", { chat_id: chatId, action }).catch(() => undefined);
    tick();
    const t = setInterval(tick, 4_500);
    t.unref?.();
    this.typing.set(id, t);
    setTimeout(() => this.stopTyping(id), 180_000).unref?.();
  }
  private stopTyping(id: string) {
    const t = this.typing.get(id);
    if (t) clearInterval(t);
    this.typing.delete(id);
  }

  /** Roda com o contexto do usuário, na fila dele (para resultados que chegam depois). */
  withCtx(link: LinkRow, fn: (ctx: Ctx) => Promise<void>, chat?: number) {
    return new Promise<void>((resolve) => {
      this.enqueue(link.telegramUserId, async () => {
        try {
          const [cur] = await asSystem(this.d.db, (t) => t.select().from(telegramLinks).where(eq(telegramLinks.id, link.id)));
          if (!cur || cur.revokedAt) return; // desconectado: nada é enviado
          const ctx: Ctx = {
            link: cur,
            actor: { userId: cur.userId, workspaceId: cur.workspaceId },
            chat: chat ?? cur.chatId,
            from: { id: cur.telegramUserId, is_bot: false, first_name: cur.firstName },
            perms: TelegramPermissions.parse(cur.permissions ?? {}),
            s: await loadSession(this.d, cur),
            msgId: null,
            cbId: null,
            answered: true,
          };
          try {
            await fn(ctx);
          } catch (e) {
            await this.fail(ctx, e).catch(() => undefined);
          } finally {
            await saveSession(this.d, cur, ctx.s);
          }
        } finally {
          resolve();
        }
      });
    });
  }

  /** Começa a acompanhar uma resposta de agente (entregue quando ficar pronta). */
  async watchReply(ctx: Ctx, conversationId: string, messageId: string, agentName: string) {
    await asSystem(this.d.db, (t) =>
      t.insert(telegramJobs).values({ workspaceId: ctx.actor.workspaceId, userId: ctx.actor.userId, linkId: ctx.link.id, kind: "chat", ref: messageId, label: `Resposta de ${agentName}`, input: { conversationId, projectName: ctx.s.projectName } }),
    );
    const [job] = await asSystem(this.d.db, (t) => t.select().from(telegramJobs).where(and(eq(telegramJobs.ref, messageId), eq(telegramJobs.kind, "chat"))));
    this.startTyping(job!.id, ctx.chat, "typing");
    const e = this.early.get(messageId);
    if (e) {
      this.early.delete(messageId);
      void this.deliverReply(job!, e);
    }
  }

  private async onSettled(e: ReplySettled) {
    const [job] = await asSystem(this.d.db, (t) => t.select().from(telegramJobs).where(and(eq(telegramJobs.ref, e.messageId), eq(telegramJobs.kind, "chat"), eq(telegramJobs.status, "running"))));
    if (!job) {
      // A resposta pode terminar antes de o trabalho ser registrado.
      this.early.set(e.messageId, e);
      setTimeout(() => this.early.delete(e.messageId), 60_000).unref?.();
      return;
    }
    await this.deliverReply(job, e);
  }

  private async deliverReply(job: Job, e: ReplySettled) {
    const [claimed] = await asSystem(this.d.db, (t) =>
      t
        .update(telegramJobs)
        .set({ status: e.status === "error" ? "failed" : "done", error: e.error, finishedAt: new Date() })
        .where(and(eq(telegramJobs.id, job.id), eq(telegramJobs.status, "running")))
        .returning(),
    );
    this.stopTyping(job.id);
    if (!claimed) return;
    const [link] = await asSystem(this.d.db, (t) => t.select().from(telegramLinks).where(eq(telegramLinks.id, job.linkId)));
    if (!link) return;
    const input = job.input as { conversationId: string; projectName?: string | null };
    await this.withCtx(link, async (ctx) => {
      const head = `<b>${esc(e.agentName)}</b>${input.projectName ? ` · <i>${esc(input.projectName)}</i>` : ""}\n`;
      const open = this.url("🌐 Abrir conversa", `/chat/${e.conversationId}`);
      if (e.status === "complete") {
        await this.markdown(ctx, head, e.content, [
          [e.content.length > 1_500 ? this.b(ctx, "📄 Receber como arquivo", { a: "msgfile", conv: e.conversationId, msg: e.messageId }) : null, open],
        ]);
      } else if (e.status === "error") {
        await this.say(ctx, `⚠️ <b>${esc(e.agentName)}</b> não conseguiu responder: ${esc(e.error ?? "falha desconhecida")}`, [[this.b(ctx, "🔁 Tentar de novo", { a: "retry", conv: e.conversationId, msg: e.messageId }), open]]);
      } else {
        await this.say(ctx, `⏹ Resposta de <b>${esc(e.agentName)}</b> interrompida.`);
      }
    });
  }

  /* ---------------- Aprovações ---------------- */

  /** Cria um pedido de aprovação (token de uso único, com validade). */
  async newApproval(link: LinkRow, action: string, payload: Record<string, unknown>, summary: string, ttlMs = APPROVAL_TTL_MS) {
    const token = randomBytes(9).toString("base64url");
    await asSystem(this.d.db, (t) =>
      t.insert(telegramApprovals).values({ workspaceId: link.workspaceId, userId: link.userId, linkId: link.id, token, action, payload, summary: summary.slice(0, 500), expiresAt: new Date(Date.now() + ttlMs) }),
    );
    return token;
  }

  /** Pede confirmação explícita com informações suficientes; só os botões autorizam. */
  async approval(ctx: Ctx, a: { action: string; payload: Record<string, unknown>; summary: string; html: string; yes?: string; no?: string; danger?: boolean; extra?: (InlineButton | null)[][] }) {
    const token = await this.newApproval(ctx.link, a.action, a.payload, a.summary);
    await this.say(ctx, `${a.html}\n\n<i>Confirme pelos botões (válido por 30 minutos). Mensagens de texto não autorizam ações.</i>`, [
      [
        { text: a.yes ?? "✅ Confirmar", callback_data: `ap:${token}:y`, style: a.danger ? "danger" : "success" },
        { text: a.no ?? "✖ Cancelar", callback_data: `ap:${token}:n` },
      ],
      ...(a.extra ?? []),
    ]);
    await this.links.audit(ctx.link, "approval_requested", a.summary, { action: a.action });
    return token;
  }

  private async hasPendingApproval(ctx: Ctx) {
    const [a] = await asSystem(this.d.db, (t) => t.select({ id: telegramApprovals.id }).from(telegramApprovals).where(and(eq(telegramApprovals.linkId, ctx.link.id), eq(telegramApprovals.status, "pending"), gt(telegramApprovals.expiresAt, new Date()))).limit(1));
    return Boolean(a);
  }

  private static PERM: Record<string, TelegramPermission[]> = {
    sigma_plan: ["approvals"],
    sigma_delivery: ["approvals"],
    core_approve: ["approvals"],
    core_cancel: ["approvals"],
    task_delegate: ["tasks", "chat"],
    project_delete: ["projects", "destructive"],
    project_archive: ["projects", "destructive"],
    file_remove: ["files", "destructive"],
    spy_report: ["chat"],
    distribution_apply: ["tasks"],
    disconnect: [],
  };

  private async decide(ctx: Ctx, token: string, yes: boolean) {
    const [a] = await asSystem(this.d.db, (t) => t.select().from(telegramApprovals).where(eq(telegramApprovals.token, token)));
    // O pedido precisa ser deste vínculo (mesma conta do Telegram e do SEO Master).
    if (!a || a.linkId !== ctx.link.id || a.userId !== ctx.actor.userId) return this.answer(ctx, "Pedido não encontrado.", true);
    if (a.status !== "pending") return this.answer(ctx, `Este pedido já foi ${({ approved: "confirmado", rejected: "cancelado", expired: "encerrado", failed: "processado" } as Record<string, string>)[a.status] ?? "processado"}.`, true);
    if (a.expiresAt < new Date()) {
      await asSystem(this.d.db, (t) => t.update(telegramApprovals).set({ status: "expired", decidedAt: new Date() }).where(and(eq(telegramApprovals.id, a.id), eq(telegramApprovals.status, "pending"))));
      await this.answer(ctx, "Pedido expirado.");
      return this.edit(ctx, `⌛ <b>${esc(a.summary)}</b>\nPedido expirado. Repita a ação para gerar um novo.`);
    }
    if (yes) for (const p of TelegramBot.PERM[a.action] ?? ["approvals"]) this.need(ctx, p);
    const [upd] = await asSystem(this.d.db, (t) =>
      t.update(telegramApprovals).set({ status: yes ? "approved" : "rejected", decidedAt: new Date() }).where(and(eq(telegramApprovals.id, a.id), eq(telegramApprovals.status, "pending"))).returning(),
    );
    if (!upd) return this.answer(ctx, "Este pedido já foi processado.");
    if (!yes) {
      await this.links.audit(ctx.link, "approval_rejected", a.summary, { action: a.action });
      await this.answer(ctx, "Cancelado.");
      return this.edit(ctx, `✖ <b>${esc(a.summary)}</b>\nCancelado — nada foi alterado.`);
    }
    await this.answer(ctx, "Confirmado. Executando…");
    try {
      const result = await this.f.execute(ctx, a);
      await asSystem(this.d.db, (t) => t.update(telegramApprovals).set({ result: result.slice(0, 500) }).where(eq(telegramApprovals.id, a.id)));
      await this.links.audit(ctx.link, "approval_executed", `${a.summary} — ${result}`, { action: a.action });
      if (a.action !== "disconnect") await this.edit(ctx, `✅ <b>${esc(a.summary)}</b>\n${esc(result)}`);
    } catch (e) {
      const msg = e instanceof Denied || (typeof (e as { code?: unknown }).code === "string" && /^[a-z_]+$/.test(String((e as { code?: unknown }).code))) ? (e as Error).message : "Falha ao executar.";
      await asSystem(this.d.db, (t) => t.update(telegramApprovals).set({ status: "failed", result: msg.slice(0, 500) }).where(eq(telegramApprovals.id, a.id)));
      await this.links.audit(ctx.link, "approval_failed", `${a.summary} — ${msg}`, { action: a.action });
      if (!(e instanceof Denied) && msg === "Falha ao executar.") this.d.log?.error({ err: e }, "telegram: aprovação");
      await this.edit(ctx, `⚠️ <b>${esc(a.summary)}</b>\nNão foi possível concluir: ${esc(msg)}`);
    }
  }

  /** Aprovações já mostradas para um objeto (evita repetir o mesmo pedido em notificações). */
  async approvalExists(link: LinkRow, action: string, match: (p: Record<string, unknown>) => boolean) {
    const rows = await asSystem(this.d.db, (t) =>
      t.select().from(telegramApprovals).where(and(eq(telegramApprovals.linkId, link.id), eq(telegramApprovals.action, action), gt(telegramApprovals.expiresAt, new Date()))).orderBy(desc(telegramApprovals.createdAt)).limit(20),
    );
    return rows.some((r: Approval) => r.status === "pending" && match(r.payload as Record<string, unknown>));
  }

  /* ---------------- Notificações ---------------- */

  private async renderNotification(link: LinkRow, n: NotificationRow): Promise<Rendered | null> {
    const actor = { userId: link.userId, workspaceId: link.workspaceId };
    const perms = TelegramPermissions.parse(link.permissions ?? {});
    const ref = (n.ref ?? null) as { type: string; id: string } | null;
    const icon = n.kind.includes("failed") || n.kind === "sigma_needs_attention" ? "⚠️" : n.kind.includes("awaiting") ? "🟡" : n.kind.includes("done") || n.kind === "sigma_delivered" ? "✅" : n.kind === "task_due" || n.kind === "reminder" ? "⏰" : "🔔";
    let text = `${icon} <b>${esc(n.title)}</b>${n.body ? `\n${esc(clip(n.body, 600))}` : ""}`;
    const rows: (InlineButton | null)[][] = [];
    const open = this.url("🌐 Abrir no SEO Master", n.href);
    try {
      if (ref?.type === "core_task" && n.kind === "agent_task_awaiting_approval") {
        const t = await this.d.core.tasks.get(actor, ref.id);
        if (t.status === "awaiting_approval") {
          if (perms.approvals) {
            const token = await this.newApproval(link, "core_approve", { taskId: t.id, stage: t.approvalStage }, `${t.approvalStage === "start" ? "Autorizar início de" : "Aprovar resultado de"} “${t.title}” (${t.agentName})`, NOTIFY_APPROVAL_TTL_MS);
            if (t.result) text += `\n\n<b>Resumo do resultado:</b>\n${esc(clip(t.result.summary, 900))}`;
            rows.push([{ text: t.approvalStage === "start" ? "▶️ Autorizar" : "✅ Aprovar", callback_data: `ap:${token}:y`, style: "success" }, { text: "✖ Agora não", callback_data: `ap:${token}:n` }]);
            if (t.approvalStage === "result") rows.push([{ text: "✏️ Pedir ajustes", callback_data: `cc:${t.id}` }, { text: "🔎 Detalhes", callback_data: `ct:${t.id}` }]);
          } else text += "\n<i>Aprovações pelo Telegram estão desativadas — aprove no SEO Master.</i>";
        }
      } else if (ref?.type === "core_task" && n.kind === "agent_task_done") {
        rows.push([{ text: "📄 Ver resultado", callback_data: `ct:${ref.id}` }]);
      } else if (ref?.type === "sigma_project" && n.kind === "sigma_awaiting_plan_approval") {
        const d = await this.d.sigma.get(actor, ref.id);
        if (d.plan?.status === "draft" && d.status === "awaiting_plan_approval") {
          const version = d.plan.version;
          // Já apresentado na conversa com o Sigma: não repete.
          if (await this.approvalExists(link, "sigma_plan", (p) => p.projectId === d.id && p.version === version)) return null;
          const card = this.f.planHtml(d);
          text = `🟡 <b>Plano aguardando sua aprovação</b>\n${card}`;
          if (perms.approvals) {
            const token = await this.newApproval(link, "sigma_plan", { projectId: d.id, version }, `Aprovar o plano v${version} de “${d.name}”`, NOTIFY_APPROVAL_TTL_MS);
            rows.push([{ text: "✅ Aprovar plano", callback_data: `ap:${token}:y`, style: "success" }, { text: "✖ Agora não", callback_data: `ap:${token}:n` }]);
          }
          rows.push([{ text: "📊 Produção", callback_data: `sp:${d.id}` }]);
        }
      } else if (ref?.type === "sigma_project" && n.kind === "sigma_awaiting_delivery_approval") {
        const d = await this.d.sigma.get(actor, ref.id);
        if (d.delivery?.status === "awaiting_approval") {
          text += `\n\n<b>${esc(d.delivery.data.title)}</b>\n${esc(clip(d.delivery.data.summary, 700))}`;
          if (perms.approvals) {
            const token = await this.newApproval(link, "sigma_delivery", { projectId: d.id, deliveryId: d.delivery.id }, `Aprovar a entrega final de “${d.name}”`, NOTIFY_APPROVAL_TTL_MS);
            rows.push([{ text: "✅ Aprovar entrega", callback_data: `ap:${token}:y`, style: "success" }, { text: "✖ Agora não", callback_data: `ap:${token}:n` }]);
          }
          rows.push([{ text: "📄 Receber a entrega", callback_data: `dl:${d.id}` }]);
        }
      } else if (ref?.type === "sigma_project") {
        rows.push([{ text: "📊 Ver produção", callback_data: `sp:${ref.id}` }]);
      } else if (ref?.type === "work_task") {
        rows.push([{ text: "🔎 Ver tarefa", callback_data: `t:${ref.id}` }, ...(n.kind === "task_due" || n.kind === "reminder" ? [{ text: "✅ Concluir", callback_data: `tc:${ref.id}` }] : [])]);
      }
    } catch (e) {
      this.d.log?.warn?.({ err: e }, "telegram: detalhes da notificação");
    }
    if (open) rows.push([open]);
    return { text, reply_markup: this.kb(rows) };
  }
}
