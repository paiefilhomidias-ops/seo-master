import { randomUUID } from "node:crypto";
import { FileCore, LocalDiskStorage } from "@seo-master/files";
import { minimalPdf } from "../../../packages/files/test/fixtures";
import { createWriteStream, mkdirSync, mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, eq } from "drizzle-orm";
import { AgentCoreService } from "@seo-master/agent-core";
import { FakeProvider, ProviderHealth } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { MarketplaceService } from "@seo-master/module-agents";
import { SigmaService } from "@seo-master/module-sigma";
import { TeamService, teamContextPort } from "@seo-master/module-teams";
import { WorkspaceService, addDays, todayIn } from "@seo-master/module-workspace";
import { asSystem, createDb, files, notifications, telegramApprovals, telegramAudit, telegramLinkCodes, telegramLinks, telegramMessages, telegramUpdates, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { TelegramClient, TelegramService, mdToHtml, parseDay, splitMarkdown, type InlineButton, type TgUpdate } from "../src";

let h: DbHandle;
beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

type Actor = { userId: string; workspaceId: string };
async function makeActor(name: string): Promise<Actor> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${name}-${userId}@t.dev`, name }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name: `WS ${name}`, createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  await new CreditService(h.db).ensureMonthlyGrant(workspaceId);
  return { userId, workspaceId };
}

/** Telegram simulado: responde como a Bot API e registra cada chamada (nenhuma rede real). */
class FakeTelegram {
  calls: { method: string; params: Record<string, unknown> }[] = [];
  files = new Map<string, { path: string; data: Buffer; size?: number }>();
  blocked = new Set<number>();
  private mid = 100;
  fetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const file = url.match(/\/file\/bot[^/]+\/(.+)$/);
    if (file) {
      const f = [...this.files.values()].find((x) => x.path === file[1]);
      return f ? new Response(new Uint8Array(f.data)) : new Response("nf", { status: 404 });
    }
    const method = url.split("/").pop()!;
    let params: Record<string, unknown> = {};
    if (init?.body instanceof FormData) {
      for (const [k, v] of init.body.entries()) params[k] = typeof v === "string" ? v : { name: (v as File).name, size: (v as File).size, type: (v as File).type };
    } else if (init?.body) params = JSON.parse(String(init.body));
    this.calls.push({ method, params });
    const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { headers: { "content-type": "application/json" } });
    if (this.blocked.has(Number(params.chat_id)) && method.startsWith("send") && method !== "sendChatAction")
      return new Response(JSON.stringify({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }));
    switch (method) {
      case "getMe":
        return ok({ id: 999, is_bot: true, first_name: "SEO Master AI", username: "seomaster_test_bot" });
      case "getMyName":
        return ok({ name: "" });
      case "getMyDescription":
        return ok({ description: "" });
      case "getMyShortDescription":
        return ok({ short_description: "" });
      case "getFile": {
        const f = this.files.get(String(params.file_id));
        return f ? ok({ file_id: params.file_id, file_path: f.path, file_size: f.size ?? f.data.length }) : new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: invalid file_id" }));
      }
      case "getWebhookInfo":
        return ok({ url: "https://example.test/api/telegram/webhook", pending_update_count: 0 });
      case "sendMessage":
      case "sendDocument":
      case "editMessageText":
        return ok({ message_id: this.mid++, chat: { id: params.chat_id }, date: 0 });
      default:
        return ok(true);
    }
  };
  messages(chatId?: number) {
    return this.calls.filter((c) => (c.method === "sendMessage" || c.method === "editMessageText") && (chatId === undefined || Number(c.params.chat_id) === chatId));
  }
  texts(chatId?: number) {
    return this.messages(chatId).map((c) => String(c.params.text));
  }
  last(chatId: number) {
    return this.messages(chatId).at(-1)!;
  }
  /** Botão (inline) com o texto indicado, procurando da mensagem mais recente para a mais antiga. */
  button(chatId: number, label: string | RegExp): InlineButton {
    for (const m of [...this.messages(chatId)].reverse()) {
      const rows = (m.params.reply_markup as { inline_keyboard?: InlineButton[][] } | undefined)?.inline_keyboard ?? [];
      for (const b of rows.flat()) if (typeof label === "string" ? b.text.includes(label) : label.test(b.text)) return b;
    }
    throw new Error(`botão não encontrado: ${label}\n${this.texts(chatId).slice(-3).join("\n---\n")}`);
  }
  reset() {
    this.calls = [];
  }
}

function setup(ai: FakeProvider, opts: { appUrl?: string } = {}) {
  const credits = new CreditService(h.db);
  const market0 = new MarketplaceService({ db: h.db, ai, credits });
  const core = new AgentCoreService({ db: h.db, ai, credits, resolver: market0.directory, configured: { anthropic: true }, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1000 }), log: { error: () => {} } });
  const market = new MarketplaceService({ db: h.db, ai, credits, agentCore: core.core });
  const sigma = new SigmaService({ db: h.db, ai, directory: market.directory, credits, teams: teamContextPort, agentCore: core.core }, { error: () => {} });
  const teams = new TeamService({ db: h.db, ai, credits, sigma, directory: market.directory, agentCore: core.core });
  const dir = mkdtempSync(join(tmpdir(), "tg-"));
  const storage = {
    localPath: (k: string) => join(dir, k),
    read: (k: string) => readFile(join(dir, k)),
    writeStream: async (k: string, s: Readable) => {
      mkdirSync(dirname(join(dir, k)), { recursive: true });
      await pipeline(s, createWriteStream(join(dir, k)));
    },
  };
  const ws = new WorkspaceService({ db: h.db, core, sigma, marketplace: market, teams, directory: market.directory, storage, fileCore: new FileCore({ db: h.db, storage: new LocalDiskStorage(dir), reserveBytes: 0 }), log: { error: () => {} } });
  const tg = new FakeTelegram();
  const svc = new TelegramService(
    {
      db: h.db, workspace: ws, sigma, core, storage,
      client: new TelegramClient({ token: "123:SECRET-TOKEN", fetch: tg.fetch }),
      config: { token: "123:SECRET-TOKEN", mode: "webhook", webhookUrl: "https://example.test/api/telegram/webhook", webhookSecret: "test_secret-123", appUrl: opts.appUrl ?? null },
      integrations: { moduleContext: { "spyseo-analyst": async () => "Canais monitorados: Canal Rival (concorrente)." } },
      log: { error: () => {}, warn: () => {}, info: () => {} },
    },
    { paceMs: 0 },
  );
  let upd = Math.floor(Math.random() * 1e9);
  const from = (id: number, username = "fulano") => ({ id, is_bot: false, first_name: "Fulano", username });
  const say = async (id: number, text: string, extra: Record<string, unknown> = {}) => {
    const u: TgUpdate = { update_id: ++upd, message: { message_id: upd, date: 0, chat: { id, type: "private" }, from: from(id), text, ...extra } };
    const r = await svc.bot.receive(u);
    await settle();
    return { u, r };
  };
  const press = async (id: number, b: InlineButton) => {
    const u: TgUpdate = { update_id: ++upd, callback_query: { id: `cb${upd}`, from: from(id), message: { message_id: 1, chat: { id, type: "private" } }, data: b.callback_data } };
    await svc.bot.receive(u);
    await settle();
  };
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await svc.idle();
      await ws.idle();
      await core.tasks.idle();
      await sigma.runner.idle();
    }
  };
  const link = async (a: Actor, id: number) => {
    const c = await svc.generateCode(a);
    await say(id, `/start ${c.code.replace("-", "")}`);
    return c;
  };
  return { svc, ws, sigma, core, market, tg, say, press, settle, link, from, nextUpdate: () => ++upd };
}

describe("Telegram AI — utilitários", () => {
  it("Markdown → HTML do Telegram com escape e divisão sem quebrar blocos de código", () => {
    expect(mdToHtml("# Título\n**negrito** e `a<b>` [link](https://x.dev) <script>")).toBe('<b>Título</b>\n<b>negrito</b> e <code>a&lt;b&gt;</code> <a href="https://x.dev">link</a> &lt;script&gt;');
    const md = ["a".repeat(3_000), "", "```", ...Array.from({ length: 300 }, (_, i) => `linha ${i}`), "```"].join("\n");
    const parts = splitMarkdown(md, 1_000);
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1_000);
    for (const p of parts.slice(1)) expect((p.match(/```/g) ?? []).length % 2).toBe(0);
  });
  it("datas digitadas", () => {
    expect(parseDay("25/12", "2026-12-04")).toBe("2026-12-25");
    expect(parseDay("01/02", "2026-12-04")).toBe("2027-02-01");
    expect(parseDay("31/02/2027", "2026-12-04")).toBeNull();
    expect(parseDay("2027-01-10", "2026-12-04")).toBe("2027-01-10");
  });
});

describe("Telegram AI — vinculação e segurança", () => {
  it("código temporário de uso único, expiração, limite de tentativas e nome de usuário sem valor de prova", async () => {
    const A = await makeActor("ana");
    const B = await makeActor("beto");
    const { svc, tg, say, link } = setup(new FakeProvider());
    // Sem iniciar o bot, não há código.
    await expect(svc.generateCode(A)).rejects.toMatchObject({ code: "not_configured" });
    await svc.start();
    expect(tg.calls.map((c) => c.method)).toEqual(expect.arrayContaining(["getMe", "setMyCommands", "setMyName", "setMyDescription", "setMyShortDescription", "setWebhook"]));
    const hook = tg.calls.find((c) => c.method === "setWebhook")!.params;
    expect(hook).toMatchObject({ secret_token: "test_secret-123", allowed_updates: ["message", "callback_query"] });

    // Sem vínculo: apresentação, sem acesso a nada.
    await say(5001, "quais são meus projetos?");
    expect(tg.texts(5001).at(-1)).toContain("Para vincular");

    const code = await svc.generateCode(A);
    expect(code.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(code.deepLink).toBe(`https://t.me/seomaster_test_bot?start=${code.code.replace("-", "")}`);
    // Só o hash fica no banco.
    const stored = await asSystem(h.db, (t) => t.select().from(telegramLinkCodes).where(eq(telegramLinkCodes.userId, A.userId)));
    expect(stored[0]!.codeHash).not.toContain(code.code.replace("-", ""));

    // Mesmo @username de outra pessoa não dá acesso: só o código validado no servidor.
    await say(5002, "AAAA-2222");
    expect(tg.texts(5002).at(-1)).toContain("Código inválido");
    for (let i = 0; i < 4; i++) await say(5002, "BBBB-3333");
    await say(5002, code.code); // código certo, mas a conta do Telegram está bloqueada temporariamente
    expect(tg.texts(5002).at(-1)).toContain("Muitas tentativas");
    expect(await svc.links.active(A)).toBeNull();

    // Vincula com o código (digitado com hífen e minúsculas).
    await say(5003, code.code.toLowerCase());
    expect(tg.texts(5003).at(-1)).toContain("Conta vinculada");
    const l = await svc.links.active(A);
    expect(l).toMatchObject({ telegramUserId: 5003, chatId: 5003 });
    // Reutilizar o código: recusado.
    await say(5004, code.code);
    expect(tg.texts(5004).at(-1)).toContain("já foi usado");
    // Este Telegram não pode ser vinculado a outra conta enquanto estiver ativo.
    const cb = await svc.generateCode(B);
    await say(5003, `/start ${cb.code.replace("-", "")}`);
    expect(tg.texts(5003).at(-1)).toContain("já está vinculado a outra conta");
    // Código expirado.
    await asSystem(h.db, (t) => t.update(telegramLinkCodes).set({ expiresAt: new Date(Date.now() - 1_000) }).where(eq(telegramLinkCodes.userId, B.userId)));
    await say(5005, cb.code);
    expect(tg.texts(5005).at(-1)).toContain("expirou");
    // Novo código invalida o anterior.
    const c1 = await svc.generateCode(B);
    const c2 = await svc.generateCode(B);
    await say(5006, c1.code);
    expect(tg.texts(5006).at(-1)).toContain("expirou");
    await say(5006, c2.code);
    expect(tg.texts(5006).at(-1)).toContain("Conta vinculada");
    // Status para a página web.
    const st = await svc.status(B);
    expect(st.bot).toMatchObject({ configured: true, username: "seomaster_test_bot", mode: "webhook" });
    expect(st.link).toMatchObject({ username: "fulano", permissions: { chat: true, destructive: false } });
    // O token nunca aparece no banco nem nos registros.
    const aud = await asSystem(h.db, (t) => t.select().from(telegramAudit));
    expect(JSON.stringify(aud)).not.toContain("SECRET-TOKEN");
    await svc.stop();
  });

  it("webhook com segredo, atualização duplicada processada uma única vez e limite por usuário", async () => {
    const A = await makeActor("dup");
    const { svc, tg, link, settle, nextUpdate, from } = setup(new FakeProvider().on("workspace.chat.sigma", () => ({ reply: "Olá! Sou o Sigma." })));
    await svc.start();
    await link(A, 6001);
    const u: TgUpdate = { update_id: nextUpdate(), message: { message_id: 1, date: 0, chat: { id: 6001, type: "private" }, from: from(6001), text: "/help" } };
    expect(await svc.webhook("errado", u)).toBe("forbidden");
    expect(await svc.webhook(undefined, u)).toBe("forbidden");
    tg.reset();
    expect(await svc.webhook("test_secret-123", u)).toBe("ok");
    expect(await svc.webhook("test_secret-123", u)).toBe("ok"); // reenvio do Telegram
    await settle();
    expect(await svc.bot.receive(u)).toBe("duplicate");
    await settle();
    expect(tg.texts(6001).filter((t) => t.includes("<b>Comandos</b>"))).toHaveLength(1);
    const [row] = await asSystem(h.db, (t) => t.select().from(telegramUpdates).where(eq(telegramUpdates.updateId, u.update_id)));
    expect(row!.status).toBe("done");
    // Grupos: recusado.
    tg.reset();
    await svc.bot.receive({ update_id: nextUpdate(), message: { message_id: 2, date: 0, chat: { id: -100, type: "group" }, from: from(6001), text: "/projects" } });
    await settle();
    expect(tg.texts(-100)[0]).toContain("conversa privada");
    // Limite: mais de 30 mensagens por minuto → aviso único e o resto é descartado.
    tg.reset();
    for (let i = 0; i < 34; i++) await svc.bot.receive({ update_id: nextUpdate(), message: { message_id: 10 + i, date: 0, chat: { id: 6001, type: "private" }, from: from(6001), text: "/cancel" } });
    await settle();
    expect(tg.texts(6001).filter((t) => t.includes("Muitas mensagens"))).toHaveLength(1);
    expect(tg.texts(6001).filter((t) => t.includes("Fluxo cancelado")).length).toBeLessThanOrEqual(30);
    await svc.stop();
  });
});

describe("Telegram AI — chat, agentes e arquivos", () => {
  it("conversa com o Sigma e com um agente contratado, conversa exclusiva por agente, arquivo e permissões", async () => {
    const A = await makeActor("chat");
    const ai = new FakeProvider()
      .on("workspace.chat.sigma", (r) => ({ reply: `**Plano**: ${JSON.stringify(r.messages).includes("anexo") || JSON.stringify(r.messages).includes("roteiro.pdf") ? "li o arquivo" : "três vídeos"}.` }))
      .on("workspace.chat.script-agent", () => ({ reply: "# Roteiro\nGancho forte." }))
      .on("workspace.chat.spyseo-analyst", (r) => ({ reply: JSON.stringify(r.system ?? "").includes("Canal Rival") ? "Analisei o Canal Rival." : "Sem dados." }));
    const { svc, ws, market, tg, say, press, link } = setup(ai);
    await svc.start();
    await market.hire(A, "script-agent");
    await link(A, 7001);
    tg.reset();
    await say(7001, "Planeje vídeos sobre finanças");
    expect(tg.calls.some((c) => c.method === "sendChatAction" && c.params.action === "typing")).toBe(true);
    expect(tg.texts(7001).at(-1)).toContain("<b>Plano</b>: três vídeos.");
    expect(tg.texts(7001).at(-1)).toContain("<b>Sigma Agent</b>");
    // A conversa fica no SEO Master (origem Telegram), com o histórico.
    const convs = await ws.conversations.list(A, {});
    expect(convs.find((c) => c.origin === "telegram")).toBeTruthy();

    // Agentes: os contratados aparecem; os não contratados, com a explicação.
    await say(7001, "/agents");
    const agentsMsg = tg.texts(7001).at(-1)!;
    expect(agentsMsg).toContain("SEO Agent — contrate no Marketplace");
    await press(7001, tg.button(7001, "Script Agent"));
    expect(tg.texts(7001).at(-1)).toContain("Agora você conversa com <b>Script Agent</b>");
    await say(7001, "Escreva um gancho");
    expect(tg.texts(7001).at(-1)).toContain("<b>Roteiro</b>\nGancho forte.");
    // Agente de módulo com os dados reais do módulo.
    await say(7001, "/agents");
    await press(7001, tg.button(7001, "SpySEO"));
    await say(7001, "Como está o concorrente?");
    expect(tg.texts(7001).at(-1)).toContain("Analisei o Canal Rival.");
    const tgConvs = (await ws.conversations.list(A, {})).filter((c) => c.origin === "telegram");
    expect(new Set(tgConvs.map((c) => c.agent.slug))).toEqual(new Set(["sigma", "script-agent", "spyseo-analyst"]));

    // Arquivo com legenda: guardado com segurança e enviado ao agente atual (Sigma).
    await say(7001, "/agents");
    await press(7001, tg.button(7001, "Sigma Agent"));
    tg.files.set("F1", { path: "documents/roteiro.pdf", data: minimalPdf("Roteiro do episodio") });
    await say(7001, "", { text: undefined, caption: "Revise o anexo", document: { file_id: "F1", file_unique_id: "u1", file_name: "roteiro.pdf", mime_type: "application/pdf" } });
    expect(tg.texts(7001).at(-1)).toContain("li o arquivo");
    const stored = await asSystem(h.db, (t) => t.select().from(files).where(and(eq(files.workspaceId, A.workspaceId), eq(files.name, "roteiro.pdf"))));
    expect(stored).toHaveLength(1);
    // Conteúdo que não corresponde ao tipo: recusado.
    tg.files.set("F2", { path: "documents/falso.pdf", data: Buffer.from("MZ executável") });
    await say(7001, "", { text: undefined, document: { file_id: "F2", file_unique_id: "u2", file_name: "falso.pdf", mime_type: "application/pdf" } });
    expect(tg.texts(7001).at(-1)).toMatch(/Conteúdo recusado: o arquivo é um exe/);
    // Acima do limite da Bot API: nem baixa.
    tg.files.set("F3", { path: "videos/grande.mp4", data: Buffer.from("x"), size: 30 * 1024 * 1024 });
    await say(7001, "", { text: undefined, video: { file_id: "F3", file_unique_id: "u3", file_size: 30 * 1024 * 1024, duration: 10 } });
    expect(tg.texts(7001).at(-1)).toContain("limite é 20 MB");
    // Arquivo sem legenda: opções de destino.
    tg.files.set("F4", { path: "documents/notas.txt", data: Buffer.from("notas do vídeo") });
    await say(7001, "", { text: undefined, document: { file_id: "F4", file_unique_id: "u4", file_name: "notas.txt", mime_type: "text/plain" } });
    expect(tg.texts(7001).at(-1)).toContain("guardado com segurança");
    const p = await ws.projects.create(A, { name: "Série Finanças", description: "", objectives: [], category: null, tags: [], channelId: null, dueDate: null });
    await press(7001, tg.button(7001, "Escolher projeto"));
    await press(7001, tg.button(7001, "Série Finanças"));
    expect(tg.texts(7001).at(-1)).toContain("Arquivo adicionado");
    expect((await ws.files.list(A, p)).map((f) => f.name)).toEqual(["notas.txt"]);

    // Permissão de chat desligada no SEO Master: o bot recusa.
    await svc.links.update(A, { permissions: { chat: false } });
    await say(7001, "Oi");
    expect(tg.texts(7001).at(-1)).toContain("Conversar com agentes");
    expect(tg.texts(7001).at(-1)).toContain("desativada");
    // Histórico das interações associado à conta.
    const hist = await svc.links.activity(A);
    expect(hist.history.some((m) => m.direction === "in" && m.text.includes("Planeje vídeos"))).toBe(true);
    expect(hist.audit.some((a) => a.action === "file_received")).toBe(true);
    await svc.stop();
  });
});

describe("Telegram AI — Workspace, projetos e aprovações", () => {
  it("nova tarefa guiada, status refletido no Workspace e vice-versa", async () => {
    const A = await makeActor("tasks");
    const { svc, ws, tg, say, press, link } = setup(new FakeProvider());
    await svc.start();
    await link(A, 8001);
    await ws.projects.create(A, { name: "Canal Receitas", description: "", objectives: [], category: null, tags: [], channelId: null, dueDate: null });
    await say(8001, "/newtask Gravar episódio 7");
    expect(tg.texts(8001).at(-1)).toContain("Em qual projeto?");
    await press(8001, tg.button(8001, "Canal Receitas"));
    await press(8001, tg.button(8001, "Amanhã"));
    await press(8001, tg.button(8001, "1 dia antes"));
    await press(8001, tg.button(8001, "Alta"));
    await press(8001, tg.button(8001, "Sem agente"));
    expect(tg.texts(8001).at(-1)).toContain("Confirmar tarefa");
    await press(8001, tg.button(8001, "Criar tarefa"));
    const tomorrow = addDays(todayIn("America/Sao_Paulo"), 1);
    const [t] = await ws.tasks.list(A, { q: "episódio 7" });
    expect(t).toMatchObject({ title: "Gravar episódio 7", priority: "high", dueDate: tomorrow, reminderMinutes: 1440, project: { name: "Canal Receitas" } });
    // Alteração feita na web aparece no Telegram.
    const st = await ws.tasks.listStatuses(A);
    await ws.tasks.update(A, t!.id, { statusId: st.find((s) => s.label === "Em revisão")!.id });
    await say(8001, "/tasks");
    expect(tg.texts(8001).at(-1)).toContain("Gravar episódio 7</b> — Em revisão");
    // Concluir pelo Telegram aparece no Workspace.
    await press(8001, tg.button(8001, "Gravar episódio 7"));
    await press(8001, tg.button(8001, "Concluir"));
    expect((await ws.tasks.get(A, t!.id)).status).toBe("done");
    await press(8001, tg.button(8001, "Reabrir"));
    expect((await ws.tasks.get(A, t!.id)).status).toBe("todo");
    // Mudar o status para um personalizado e comentar.
    await press(8001, tg.button(8001, "Status"));
    await press(8001, tg.button(8001, "Planejamento"));
    expect((await ws.tasks.get(A, t!.id)).statusInfo.label).toBe("Planejamento");
    await press(8001, tg.button(8001, "Comentar"));
    await say(8001, "Falta a trilha sonora");
    expect((await ws.tasks.get(A, t!.id)).commentList.map((c) => c.body)).toEqual(["Falta a trilha sonora"]);
    await svc.stop();
  });

  it("projetos: contexto, análise; exclusão só com permissão e confirmação explícita; isolamento entre contas", async () => {
    const A = await makeActor("proj");
    const X = await makeActor("intruso");
    const ai = new FakeProvider()
      .on("workspace.project_analysis", () => ({ summary: "Projeto no início.", suggestedTasks: [{ title: "Roteiro do ep. 1", description: "Escrever", agentSlug: null, priority: "high" }], recommendedAgents: [], recommendedTeams: [], risks: ["Prazo curto"] }))
      .on("sigma.chat", () => ({ reply: "Vou organizar o projeto.", actions: [], memory: [], projectName: null }));
    const { svc, ws, tg, say, press, link } = setup(ai, { appUrl: "https://app.seomaster.test" });
    await svc.start();
    await link(A, 9001);
    await link(X, 9002);
    const pid = await ws.projects.create(A, { name: "Documentário", description: "Sobre IA", objectives: [], category: null, tags: [], channelId: null, dueDate: null });
    await say(9001, "/projects");
    await press(9001, tg.button(9001, "Documentário"));
    expect(tg.texts(9001).at(-1)).toContain("<b>Documentário</b>");
    expect(tg.button(9001, "Abrir").url).toBe(`https://app.seomaster.test/projetos/${pid}`);
    expect(() => tg.button(9001, "Excluir")).toThrow();
    // Contexto do projeto: o Sigma responde na conversa do próprio projeto (mesmo sistema da web).
    await press(9001, tg.button(9001, "Usar como contexto"));
    await say(9001, "Organize a equipe");
    expect(tg.texts(9001).at(-1)).toContain("Vou organizar o projeto.");
    expect((await svc.d.sigma.get(A, pid)).messages.some((m) => m.content === "Organize a equipe")).toBe(true);
    // Análise do Sigma (assíncrona) e criação da tarefa sugerida.
    await say(9001, "/projects");
    await press(9001, tg.button(9001, "Documentário"));
    await press(9001, tg.button(9001, "Análise do Sigma"));
    expect(tg.texts(9001).at(-1)).toContain("Prazo curto");
    await press(9001, tg.button(9001, "Criar 1"));
    expect((await ws.tasks.list(A, { projectId: pid })).map((t) => t.title)).toContain("Roteiro do ep. 1");

    // Outra conta não acessa o projeto, nem por botão forjado.
    tg.reset();
    await svc.bot.receive({ update_id: Date.now(), callback_query: { id: "forjado", from: { id: 9002, is_bot: false, first_name: "X" }, message: { message_id: 1, chat: { id: 9002, type: "private" } }, data: `p:${pid}` } });
    await svc.idle();
    expect(tg.texts(9002).join("\n")).not.toContain("Documentário");
    expect(tg.texts(9002).at(-1)).toMatch(/não encontrado|⚠️/);

    // Exclusão: requer a permissão e a confirmação pelos botões; texto ambíguo não autoriza.
    await svc.links.update(A, { permissions: { destructive: true } });
    await say(9001, "/projects");
    await press(9001, tg.button(9001, "Documentário"));
    await press(9001, tg.button(9001, "Excluir"));
    expect(tg.texts(9001).at(-1)).toContain("ação permanente");
    await say(9001, "sim");
    expect(tg.texts(9001).at(-1)).toContain("não são consideradas autorização");
    expect((await ws.projects.get(A, pid)).name).toBe("Documentário");
    // Botão de aprovação usado por outra conta do Telegram: recusado.
    const yes = tg.button(9001, "Excluir definitivamente");
    await press(9002, yes);
    expect((await ws.projects.get(A, pid)).name).toBe("Documentário");
    await press(9001, yes);
    await expect(ws.projects.get(A, pid)).rejects.toMatchObject({ code: "not_found" });
    expect(tg.texts(9001).at(-1)).toContain("Projeto excluído");
    // Uso único.
    await press(9001, yes);
    const ap = await asSystem(h.db, (t) => t.select().from(telegramApprovals).where(eq(telegramApprovals.action, "project_delete")));
    expect(ap.filter((a) => a.userId === A.userId).map((a) => a.status)).toEqual(["approved"]);
    await svc.stop();
  });
});

describe("Telegram AI — Sigma", () => {
  it("o Sigma monta o plano pela conversa; aprovação só pelo botão, sem pedido duplicado nas notificações", async () => {
    const A = await makeActor("sigma");
    const ai = new FakeProvider()
      .on("sigma.chat", () => ({ reply: "Vou montar o plano.", actions: [{ type: "create_plan" }], memory: [], projectName: "Vídeo IA" }))
      .on("sigma.plan", () => ({
        objective: "Vídeo sobre IA", summary: "Roteiro em uma etapa.", team: [{ agentSlug: "script-agent", justification: "Roteiro" }],
        stages: [{ key: "s1", name: "Roteiro", description: "Escrever" }],
        tasks: [{ key: "t1", stageKey: "s1", title: "Roteiro do vídeo", description: "Escreva", agentSlug: "script-agent", dependsOn: [], priority: "high", expectedOutput: "Roteiro", qualityCriteria: ["Claro"], condition: null, dueDate: null }],
        qualityCriteria: ["Didático"], risks: [], recommendedAgents: [],
      }))
      .on("agents.task.script-agent", () => { throw new Error("sem IA no teste"); });
    const { svc, sigma, market, tg, say, press, link } = setup(ai);
    await svc.start();
    await market.hire(A, "script-agent");
    await link(A, 9301);
    await say(9301, "/sigma");
    await press(9301, tg.button(9301, "Nova produção"));
    await say(9301, "Quero um vídeo explicando IA para iniciantes");
    const all = tg.texts(9301).join("\n");
    expect(all).toContain("Vou montar o plano.");
    expect(all).toContain("Plano aguardando sua aprovação");
    expect(all).toContain("Roteiro do vídeo");
    const [p] = (await sigma.list(A));
    expect(p!.status).toBe("awaiting_plan_approval");
    // A notificação do mesmo plano não gera um segundo pedido.
    const before = tg.texts(9301).filter((t) => t.includes("Plano aguardando")).length;
    await svc.tick();
    expect(tg.texts(9301).filter((t) => t.includes("Plano aguardando")).length).toBe(before);
    // Texto ambíguo não aprova.
    await say(9301, "ok");
    expect((await sigma.get(A, p!.id)).plan!.status).toBe("draft");
    await press(9301, tg.button(9301, "Aprovar plano"));
    expect((await sigma.get(A, p!.id)).plan!.status).toBe("approved");
    expect(tg.texts(9301).join("\n")).toContain("o Sigma iniciou a execução");
    await svc.stop();
  });
});

describe("Telegram AI — notificações", () => {
  it("envio conforme preferências, sem duplicar, com limite por hora e resumo; usuário que bloqueou o bot", async () => {
    const A = await makeActor("notif");
    const { svc, ws, tg, link } = setup(new FakeProvider());
    await svc.start();
    await link(A, 9101);
    const t = await ws.tasks.create(A, { title: "Editar vídeo" });
    const push = (kind: string, title: string, dedupeKey: string | null = null) => ws.notifications.push({ workspaceId: A.workspaceId, userId: A.userId, kind, title, href: `/workspace?tarefa=${t.id}`, dedupeKey });
    await push("task_done", "Tarefa concluída: Editar vídeo");
    tg.reset();
    await svc.tick();
    const msgs = tg.texts(9101);
    expect(msgs.some((m) => m.includes("Tarefa concluída: Editar vídeo"))).toBe(true);
    expect(tg.button(9101, "Ver tarefa").callback_data).toBe(`t:${t.id}`);
    await svc.tick();
    expect(tg.texts(9101).filter((m) => m.includes("Tarefa concluída: Editar vídeo"))).toHaveLength(1);
    // Categoria desligada: não envia.
    await svc.links.update(A, { prefs: { categories: { tasks_done: false } } });
    await push("task_done", "Outra concluída");
    await svc.tick();
    expect(tg.texts(9101).some((m) => m.includes("Outra concluída"))).toBe(false);
    // Limite por hora: o excedente vira um único resumo.
    await svc.links.update(A, { prefs: { maxPerHour: 2 } });
    for (let i = 0; i < 4; i++) await push("task_due", `Prazo hoje ${i}`, `due:x${i}:today`);
    await svc.tick();
    await svc.tick();
    const due = tg.texts(9101).filter((m) => m.includes("Prazo hoje"));
    expect(due.length).toBeLessThanOrEqual(2);
    expect(tg.texts(9101).filter((m) => m.includes("Limite de 2 notificações"))).toHaveLength(1);
    // Bot bloqueado: falha registrada, sem repetir indefinidamente.
    await svc.links.update(A, { prefs: { maxPerHour: 60 } });
    tg.blocked.add(9101);
    await push("agent_task_failed", "Falha na tarefa X");
    await svc.tick();
    const aud = await asSystem(h.db, (q) => q.select().from(telegramAudit).where(and(eq(telegramAudit.userId, A.userId), eq(telegramAudit.action, "unreachable"))));
    expect(aud).toHaveLength(1);
    await svc.stop();
  });

  it("desconectar pelo bot (com confirmação) e pela web revoga o acesso", async () => {
    const A = await makeActor("disc");
    const B = await makeActor("disc2");
    const { svc, tg, say, press, link } = setup(new FakeProvider());
    await svc.start();
    await link(A, 9201);
    await say(9201, "/disconnect");
    await press(9201, tg.button(9201, "Desconectar"));
    expect(await svc.links.active(A)).toBeNull();
    await say(9201, "/projects");
    expect(tg.texts(9201).at(-1)).toContain("Para vincular");
    // Pela web: o bot avisa e para de responder.
    await link(B, 9202);
    await svc.revoke(B);
    expect(tg.texts(9202).at(-1)).toContain("foi desconectado");
    await say(9202, "/tasks");
    expect(tg.texts(9202).at(-1)).toContain("Para vincular");
    const [l] = await asSystem(h.db, (t) => t.select().from(telegramLinks).where(eq(telegramLinks.userId, B.userId)));
    expect(l!.revokedAt).not.toBeNull();
    const n = await asSystem(h.db, (t) => t.select().from(telegramMessages).where(eq(telegramMessages.userId, B.userId)));
    expect(n.length).toBeGreaterThan(0);
    void notifications;
    await svc.stop();
  });
});
