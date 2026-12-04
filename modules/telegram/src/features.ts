import { TELEGRAM_NOTIFY, TELEGRAM_NOTIFY_LABEL, TelegramPrefs, type ProjectStatus, type SigmaProjectDetailDTO, type TelegramNotifyCategory } from "@seo-master/contracts";
import { and, eq, ne } from "drizzle-orm";
import { asSystem, telegramApprovals } from "@seo-master/db";
import { addDays, todayIn } from "@seo-master/module-workspace";
import { TG_LIMITS, type InlineButton, type TgFileRef, type TgMessage } from "./client";
import { clip, dmy, esc } from "./format";
import type { Ctx, TelegramBot } from "./bot";
import { Denied } from "./deps";
import type { Ref, TaskDraft } from "./session";

type Approval = typeof telegramApprovals.$inferSelect;

export const PROJECT_STATUS: Record<ProjectStatus, string> = {
  awaiting_sigma: "Aguardando o Sigma",
  draft: "Rascunho",
  planning: "Planejando",
  awaiting_plan_approval: "Plano aguardando aprovação",
  running: "Em execução",
  paused: "Pausado",
  needs_attention: "Precisa de atenção",
  consolidating: "Consolidando a entrega",
  awaiting_delivery_approval: "Entrega aguardando aprovação",
  delivered: "Entregue",
  cancelled: "Cancelado",
};
const ACTIVE: ProjectStatus[] = ["planning", "awaiting_plan_approval", "running", "paused", "needs_attention", "consolidating", "awaiting_delivery_approval"];
const PRIORITY = { high: "Alta", medium: "Média", low: "Baixa" } as const;
const PRIO_ICON = { high: "🔴", medium: "🟡", low: "🟢" } as const;

/** Agentes de destaque no Telegram (os do Marketplace aparecem quando contratados). */
const FEATURED: { slug: string; name: string; how: string }[] = [
  { slug: "sigma", name: "Sigma Agent", how: "coordenação" },
  { slug: "script-agent", name: "Script Agent", how: "Marketplace" },
  { slug: "seo-agent", name: "SEO Agent", how: "Marketplace" },
  { slug: "thumbnail-architect", name: "Thumbnail Architect", how: "Marketplace" },
  { slug: "research-agent", name: "Research Agent", how: "Marketplace" },
  { slug: "shorts-architect", name: "Shorts Architect", how: "Marketplace" },
  { slug: "spyseo-analyst", name: "SpySEO", how: "módulo SpySEO" },
  { slug: "channel-architect", name: "Channel Architect", how: "módulo Channel Architect" },
  { slug: "voiceover-architect", name: "Voiceover Architect", how: "módulo Voiceover" },
];

const MAX_FILE_MB = TG_LIMITS.downloadBytes / 1_048_576;

/** Funcionalidades do bot: cada uma chama os serviços reais do SEO Master com o usuário vinculado. */
export class Features {
  constructor(private readonly bot: TelegramBot) {}
  private get d() {
    return this.bot.d;
  }

  /* ---------------- Roteamento de botões ---------------- */

  async action(ctx: Ctx, r: Ref) {
    const s = (k: string) => String(r[k] ?? "");
    switch (r.a) {
      case "cmd":
        return this.bot.command(ctx, s("c"), "");
      case "agent":
        return this.selectAgent(ctx, s("slug"));
      case "newchat":
        return this.newChat(ctx);
      case "projs":
        return this.projects(ctx, Number(r.offset ?? 0), true);
      case "proj":
        return this.projectCard(ctx, s("id"), true);
      case "ctx":
        return this.setContext(ctx, s("id"));
      case "ctxoff":
        ctx.s.projectId = null;
        ctx.s.projectName = null;
        await this.bot.answer(ctx, "Contexto removido.");
        return this.bot.say(ctx, "🎯 Sem projeto de contexto. As próximas mensagens usam só o contexto geral da conta.");
      case "pacts":
        return this.projectActivity(ctx, s("id"));
      case "pana":
        return this.analyze(ctx, s("id"));
      case "pres":
        return this.results(ctx, s("id"));
      case "pfiles":
        return this.projectFiles(ctx, s("id"));
      case "pfile":
        this.bot.need(ctx, "files");
        await this.bot.answer(ctx, "Enviando arquivo…");
        return this.bot.storedFile(ctx, s("fileId"));
      case "pfdel":
        return this.askFileRemove(ctx, s("pid"), s("linkId"), s("name"));
      case "parch":
        return this.askArchive(ctx, s("id"));
      case "pdel":
        return this.askDelete(ctx, s("id"));
      case "mktask":
        return this.createSuggested(ctx, r);
      case "coreres":
        return this.coreResultFile(ctx, s("id"));
      case "tasks":
        return this.tasks(ctx, (s("view") || "open") as "open" | "due" | "done", true, (r.projectId as string | null) ?? null);
      case "task":
        return this.taskCard(ctx, s("id"), true);
      case "tdone":
        return this.taskSet(ctx, s("id"), { status: "done" }, "Tarefa concluída.");
      case "treopen":
        return this.taskSet(ctx, s("id"), { status: "todo" }, "Tarefa reaberta.");
      case "tstatus":
        return this.statusPicker(ctx, s("id"));
      case "tset":
        return this.taskSet(ctx, s("id"), { statusId: s("statusId") }, `Status alterado para “${s("label")}”.`);
      case "tdeleg":
        return this.askDelegate(ctx, s("id"));
      case "tcomm":
        this.bot.need(ctx, "tasks");
        ctx.s.flow = { kind: "comment", taskId: s("id") };
        return this.bot.say(ctx, "💬 Escreva o comentário para a tarefa (ou /cancel).");
      case "nt":
        return this.newTaskStep(ctx, r);
      case "np":
        return this.newProjectStep(ctx, r);
      case "sigma":
        return this.sigmaMenu(ctx, true);
      case "sgchat":
        return this.selectAgent(ctx, "sigma");
      case "sgnew":
        this.bot.need(ctx, "chat");
        ctx.s.flow = { kind: "sigma_new" };
        return this.bot.say(ctx, "🎬 <b>Nova produção com o Sigma</b>\nDescreva o vídeo ou objetivo (tema, público, formato, prazo). O Sigma cria o projeto e começa o planejamento.");
      case "sglist":
        return this.productions(ctx);
      case "sgdist":
        return this.distribute(ctx, (r.projectId as string | null) ?? null);
      case "filedo":
        return this.fileAction(ctx, r);
      case "fileproj":
        return this.attachToProject(ctx, s("projectId"), r.fileIds as string[]);
      case "msgfile":
        return this.messageFile(ctx, s("conv"), s("msg"));
      case "retry":
        this.bot.need(ctx, "chat");
        await this.d.workspace.conversations.retry(ctx.actor, s("conv"), s("msg"));
        await this.bot.answer(ctx, "Tentando de novo…");
        return this.watchLast(ctx, s("conv"));
      case "spyrep":
        this.bot.need(ctx, "chat");
        if (!this.d.integrations?.spyReport) return this.bot.say(ctx, "O SpySEO não está disponível neste servidor.");
        ctx.s.flow = { kind: "spy_report" };
        return this.bot.say(ctx, "📑 <b>Relatório estratégico do SpySEO</b>\nQual o foco do relatório? (ex.: “oportunidades de temas”, “frequência de publicação dos concorrentes”)");
      case "manuals":
        return this.manuals(ctx);
      case "manual":
        return this.manual(ctx, s("id"));
      case "notifs":
        return this.notifications(ctx, true);
      case "nread":
        await this.d.workspace.notifications.markRead(ctx.actor, "all");
        await this.bot.answer(ctx, "Notificações marcadas como lidas.");
        return this.notifications(ctx, true);
      case "settog":
        return this.toggleCategory(ctx, s("cat") as TelegramNotifyCategory);
      case "setmax":
        return this.cycleMax(ctx);
      case "status":
        return this.status(ctx, true);
      case "prod":
        return this.production(ctx, s("id"), true);
      case "planreview": {
        const d = await this.d.sigma.get(ctx.actor, s("id"));
        if (d.status !== "awaiting_plan_approval" || d.plan?.status !== "draft") return this.bot.answer(ctx, "Não há plano aguardando aprovação.", true);
        await this.bot.answer(ctx);
        return this.planCard(ctx, d);
      }
      default:
        return this.bot.answer(ctx, "Ação indisponível.");
    }
  }

  /* ---------------- Chat com agentes ---------------- */

  async chat(ctx: Ctx, text: string, attachmentIds: string[]) {
    this.bot.need(ctx, "chat");
    const agent = ctx.s.agent || "sigma";
    if (agent === "sigma" && ctx.s.projectId) return this.sigmaChat(ctx, ctx.s.projectId, text, attachmentIds);
    const conv = this.d.workspace.conversations;
    const key = `${agent}|${ctx.s.projectId ?? ""}`;
    const id = ctx.s.convs[key];
    let dto;
    if (id) {
      try {
        dto = await conv.send(ctx.actor, id, { text, attachmentIds });
      } catch (e) {
        if ((e as { code?: string }).code !== "not_found") throw e;
        delete ctx.s.convs[key];
      }
    }
    dto ??= await conv.create(ctx.actor, { text, attachmentIds, agentSlug: agent, model: null, participants: [], projectId: ctx.s.projectId, origin: "telegram" });
    ctx.s.convs[key] = dto.id;
    const ph = [...dto.messages].reverse().find((m) => m.role === "assistant" && m.status === "generating");
    if (ph) await this.bot.watchReply(ctx, dto.id, ph.id, this.d.core.name(agent));
  }

  private async watchLast(ctx: Ctx, convId: string) {
    const dto = await this.d.workspace.conversations.get(ctx.actor, convId);
    const ph = [...dto.messages].reverse().find((m) => m.role === "assistant" && m.status === "generating");
    if (ph) await this.bot.watchReply(ctx, dto.id, ph.id, this.d.core.name(ph.agentSlug ?? dto.agent.slug));
  }

  /** Sigma com projeto de contexto: mesma conversa e execução do Sigma da plataforma web. */
  private async sigmaChat(ctx: Ctx, projectId: string, text: string, attachmentIds: string[]) {
    const before = await this.d.sigma.get(ctx.actor, projectId);
    const seen = new Set(before.messages.map((m) => m.id));
    const link = ctx.link;
    await this.bot.job(ctx, "sigma", `Sigma · ${before.name}`, { projectId }, async () => {
      const d = await this.d.sigma.send(ctx.actor, projectId, { text, attachmentIds });
      await this.bot.withCtx(link, async (c) => {
        const fresh = d.messages.filter((m) => !seen.has(m.id) && m.role !== "user");
        for (const m of fresh) {
          if (m.kind === "plan") continue;
          await this.bot.markdown(c, `<b>Sigma</b> · <i>${esc(d.name)}</i>\n`, m.content || "(sem conteúdo)");
        }
        if (d.status === "awaiting_plan_approval" && d.plan?.status === "draft") await this.planCard(c, d);
        else if (!fresh.length) await this.bot.say(c, `Σ O Sigma registrou sua mensagem em <b>${esc(d.name)}</b>. Situação: ${esc(PROJECT_STATUS[d.status])}.`);
      });
    });
  }

  planHtml(d: SigmaProjectDetailDTO) {
    const p = d.plan!;
    const names = new Map(d.authorizedAgents.map((a) => [a.slug, a.name]));
    const tasks = p.data.tasks.slice(0, 10).map((t) => `• ${esc(clip(t.title, 80))} — <i>${esc(names.get(t.agentSlug) ?? this.d.core.name(t.agentSlug))}</i>`);
    return [
      `<b>${esc(d.name)}</b> · plano v${p.version}`,
      `🎯 ${esc(clip(p.data.objective, 300))}`,
      esc(clip(p.data.summary, 600)),
      "",
      `<b>Tarefas (${p.data.tasks.length})</b>`,
      ...tasks,
      p.data.tasks.length > 10 ? `<i>…e mais ${p.data.tasks.length - 10}.</i>` : "",
      "",
      `Estimativa: ${p.estimate.aiCalls} chamadas de IA · ~US$ ${p.estimate.estimatedUsd.toFixed(2)}`,
      p.data.risks.length ? `⚠️ Riscos: ${esc(clip(p.data.risks.join("; "), 300))}` : "",
    ]
      .filter((l, i, a) => l !== "" || (a[i - 1] ?? "") !== "")
      .join("\n");
  }

  private async planCard(ctx: Ctx, d: SigmaProjectDetailDTO) {
    if (!ctx.perms.approvals) return void (await this.bot.say(ctx, `🟡 <b>Plano pronto</b>\n${this.planHtml(d)}\n\n<i>Aprovações pelo Telegram estão desativadas — aprove no SEO Master.</i>`, [[this.bot.url("🌐 Abrir no SEO Master", `/sigma/${d.id}`)]]));
    await this.bot.approval(ctx, {
      action: "sigma_plan",
      payload: { projectId: d.id, version: d.plan!.version },
      summary: `Aprovar o plano v${d.plan!.version} de “${d.name}”`,
      html: `🟡 <b>Plano aguardando sua aprovação</b>\n${this.planHtml(d)}\n\nAo aprovar, o Sigma começa a execução com os agentes (consome créditos).`,
      yes: "✅ Aprovar plano",
      no: "✖ Agora não",
      extra: [[this.bot.url("🌐 Revisar no SEO Master", `/sigma/${d.id}`)]],
    });
  }

  async agents(ctx: Ctx, replace = false) {
    const opts = await this.d.workspace.conversations.agentOptions(ctx.actor, ctx.s.projectId, "telegram");
    const avail = new Map(opts.filter((o) => o.available).map((o) => [o.slug, o]));
    const lines = [`🤖 <b>Agentes</b>${ctx.s.projectName ? ` · projeto <b>${esc(ctx.s.projectName)}</b>` : ""}`, `Atual: <b>${esc(this.d.core.name(ctx.s.agent))}</b>`, ""];
    const rows: (InlineButton | null)[][] = [];
    let row: InlineButton[] = [];
    const push = (slug: string, name: string) => {
      row.push(this.bot.b(ctx, `${slug === ctx.s.agent ? "✅ " : ""}${clip(name, 28)}`, { a: "agent", slug }));
      if (row.length === 2) {
        rows.push(row);
        row = [];
      }
    };
    for (const f of FEATURED) {
      const o = avail.get(f.slug);
      if (o) push(f.slug, o.name);
      else lines.push(`⚪ ${esc(f.name)} — ${f.how === "Marketplace" ? (ctx.s.projectId ? "não contratado ou não autorizado neste projeto" : "contrate no Marketplace para conversar") : "indisponível"}`);
    }
    for (const o of opts) if (o.available && !FEATURED.some((f) => f.slug === o.slug)) push(o.slug, o.name);
    if (row.length) rows.push(row);
    rows.push([this.bot.b(ctx, "🆕 Nova conversa", { a: "newchat" }), this.bot.url("🛒 Marketplace", "/agentes")]);
    lines.push("", "<i>Cada agente tem uma conversa exclusiva (por projeto), com o histórico recente como memória.</i>");
    await this.bot.edit(ctx, lines.join("\n"), rows, replace);
  }

  private async selectAgent(ctx: Ctx, slug: string) {
    this.bot.need(ctx, "chat");
    const opts = await this.d.workspace.conversations.agentOptions(ctx.actor, ctx.s.projectId, "telegram");
    const o = opts.find((x) => x.slug === slug && x.available);
    if (!o) return this.bot.answer(ctx, "Este agente não está disponível.", true);
    ctx.s.agent = slug;
    await this.bot.answer(ctx, `Conversando com ${o.name}`);
    const extra: (InlineButton | null)[][] = [];
    if (slug === "spyseo-analyst" && this.d.integrations?.spyReport) extra.push([this.bot.b(ctx, "📑 Relatório estratégico", { a: "spyrep" })]);
    if (slug === "channel-architect" && this.d.integrations?.channelManuals) extra.push([this.bot.b(ctx, "📘 Manuais dos canais", { a: "manuals" })]);
    if (slug === "sigma") extra.push([this.bot.b(ctx, "Σ Menu do Sigma", { a: "sigma" })]);
    const has = Boolean(ctx.s.convs[`${slug}|${ctx.s.projectId ?? ""}`]);
    await this.bot.say(
      ctx,
      `💬 Agora você conversa com <b>${esc(o.name)}</b>${ctx.s.projectName ? ` no projeto <b>${esc(ctx.s.projectName)}</b>` : ""}.\n${has ? "Continuando a conversa anterior (use /newchat para começar do zero)." : "Envie sua mensagem."}${o.kind === "module" ? "\n<i>Este agente usa os dados reais do módulo dele na sua conta.</i>" : ""}`,
      extra,
    );
  }

  async newChat(ctx: Ctx) {
    delete ctx.s.convs[`${ctx.s.agent}|${ctx.s.projectId ?? ""}`];
    await this.bot.answer(ctx, "Nova conversa");
    await this.bot.say(ctx, `🆕 Nova conversa com <b>${esc(this.d.core.name(ctx.s.agent))}</b>. A anterior continua salva no SEO Master.`);
  }

  private async messageFile(ctx: Ctx, convId: string, msgId: string) {
    const dto = await this.d.workspace.conversations.get(ctx.actor, convId, { limit: 100 });
    const m = dto.messages.find((x) => x.id === msgId);
    if (!m) return this.bot.answer(ctx, "Mensagem não encontrada.", true);
    await this.bot.answer(ctx, "Gerando arquivo…");
    await this.bot.file(ctx, `${clip(dto.title.replace(/[^\p{L}\p{N} _-]/gu, ""), 50) || "resposta"}.md`, Buffer.from(m.content, "utf8"), "text/markdown");
  }

  /* ---------------- Fluxos guiados (texto) ---------------- */

  async flowText(ctx: Ctx, text: string) {
    const flow = ctx.s.flow!;
    switch (flow.kind) {
      case "newtask":
        if (flow.step === "title") {
          flow.data.title = text.slice(0, 200);
          return this.newTaskAsk(ctx, "project");
        }
        if (flow.step === "due_text") {
          const day = parseDay(text, await this.today(ctx));
          if (!day) return void (await this.bot.say(ctx, "Data inválida. Use DD/MM ou DD/MM/AAAA (ou /cancel)."));
          flow.data.dueDate = day;
          return this.newTaskAsk(ctx, "reminder");
        }
        return void (await this.bot.say(ctx, "Use os botões da mensagem acima para continuar (ou /cancel)."));
      case "newproject":
        if (flow.step === "name") {
          if (text.length < 2) return void (await this.bot.say(ctx, "Nome muito curto."));
          flow.data.name = text.slice(0, 120);
          flow.step = "description";
          return void (await this.bot.say(ctx, "📝 Descreva o projeto (objetivo, público, formato) — ou toque em Pular.", [[this.bot.b(ctx, "Pular", { a: "np", step: "skip" })]]));
        }
        if (flow.step === "description") {
          flow.data.description = text.slice(0, 4_000);
          return this.newProjectConfirm(ctx);
        }
        return void (await this.bot.say(ctx, "Use os botões para confirmar (ou /cancel)."));
      case "comment":
        ctx.s.flow = null;
        this.bot.need(ctx, "tasks");
        await this.d.workspace.tasks.addComment(ctx.actor, flow.taskId, text.slice(0, 4_000));
        return void (await this.bot.say(ctx, "💬 Comentário adicionado.", [[{ text: "🔎 Ver tarefa", callback_data: `t:${flow.taskId}` }]]));
      case "changes":
        ctx.s.flow = null;
        this.bot.need(ctx, "approvals");
        await this.d.core.tasks.requestChanges(ctx.actor, flow.coreTaskId, text.slice(0, 5_000));
        await this.bot.links.audit(ctx.link, "changes_requested", "Ajustes pedidos a um agente pelo Telegram.", { coreTaskId: flow.coreTaskId });
        return void (await this.bot.say(ctx, "✏️ Ajustes enviados. O agente vai refazer o trabalho e você será avisado do novo resultado."));
      case "sigma_new": {
        ctx.s.flow = null;
        this.bot.need(ctx, "chat");
        this.bot.need(ctx, "projects");
        const link = ctx.link;
        await this.bot.say(ctx, "Σ Criando a produção e passando para o Sigma…");
        await this.bot.job(ctx, "sigma_new", "Nova produção com o Sigma", {}, async () => {
          const d = await this.d.sigma.create(ctx.actor, { text });
          await this.bot.withCtx(link, async (c) => {
            c.s.projectId = d.id;
            c.s.projectName = d.name;
            c.s.agent = "sigma";
            const reply = [...d.messages].reverse().find((m) => m.role === "assistant" && m.kind === "chat");
            if (reply) await this.bot.markdown(c, `<b>Sigma</b> · <i>${esc(d.name)}</i>\n`, reply.content);
            if (d.status === "awaiting_plan_approval" && d.plan?.status === "draft") await this.planCard(c, d);
            await this.bot.say(c, `🎯 Projeto <b>${esc(d.name)}</b> criado e definido como contexto. Continue conversando com o Sigma por aqui.`, [[{ text: "📊 Produção", callback_data: `sp:${d.id}` }, this.bot.url("🌐 Abrir", `/sigma/${d.id}`)]]);
          });
        });
        return;
      }
      case "attach":
        ctx.s.flow = null;
        return this.chat(ctx, text, flow.fileIds);
      case "spy_report": {
        ctx.s.flow = null;
        const channels = (await this.d.integrations?.spyChannels?.(ctx.actor)) ?? [];
        if (!channels.length) return void (await this.bot.say(ctx, "Nenhum canal coletado no SpySEO ainda. Adicione concorrentes no SpySEO antes de gerar o relatório.", [[this.bot.url("🌐 Abrir SpySEO", "/spyseo")]]));
        await this.bot.approval(ctx, {
          action: "spy_report",
          payload: { request: text.slice(0, 1_000) },
          summary: `Gerar relatório estratégico do SpySEO: “${clip(text, 80)}”`,
          html: `📑 <b>Relatório estratégico do SpySEO</b>\nFoco: ${esc(clip(text, 300))}\nCanais analisados (${channels.length}): ${esc(clip(channels.map((c) => c.name).join(", "), 400))}\n\nUsa a IA da plataforma (consome créditos). O relatório chega aqui como resumo e arquivo .md.`,
          yes: "✅ Gerar relatório",
        });
        return;
      }
    }
  }

  /* ---------------- Arquivos recebidos ---------------- */

  async fileIn(ctx: Ctx, m: TgMessage) {
    this.bot.need(ctx, "files");
    const pick = pickFile(m);
    if (!pick) return void (await this.bot.say(ctx, "Tipo de mensagem não suportado."));
    if (pick.ref.file_size && pick.ref.file_size > TG_LIMITS.downloadBytes) return void (await this.bot.say(ctx, `📎 O arquivo tem ${(pick.ref.file_size / 1_048_576).toFixed(1)} MB. Pelo Telegram o limite é ${MAX_FILE_MB} MB (limite da Bot API); envie arquivos maiores pelo SEO Master.`));
    const dl = await this.d.client!.download(pick.ref.file_id);
    const f = await this.d.workspace.files.storeLoose(ctx.actor, { stream: dl.stream, name: pick.name, mimeType: pick.mime, truncated: dl.truncated });
    await this.bot.links.audit(ctx.link, "file_received", `Arquivo recebido: ${f.name} (${(f.size / 1024).toFixed(0)} KB).`, { fileId: f.id });
    const caption = m.caption?.trim();
    if (caption) {
      if (ctx.s.flow?.kind === "attach") ctx.s.flow = null;
      return this.chat(ctx, caption, [f.id]);
    }
    const prev = ctx.s.flow?.kind === "attach" ? ctx.s.flow : null;
    const fileIds = [...(prev?.fileIds ?? []), f.id].slice(-10);
    const names = [...(prev?.names ?? []), f.name].slice(-10);
    ctx.s.flow = { kind: "attach", fileIds, names };
    const agent = this.d.core.name(ctx.s.agent);
    await this.bot.say(
      ctx,
      `📎 <b>${esc(f.name)}</b> recebido e guardado com segurança no SEO Master.${fileIds.length > 1 ? `\n(${fileIds.length} arquivos aguardando)` : ""}\n\nEscreva o que o agente <b>${esc(agent)}</b> deve fazer com ${fileIds.length > 1 ? "os arquivos" : "o arquivo"}, ou escolha:`,
      [
        [this.bot.b(ctx, `🤖 Analisar com ${clip(agent, 20)}`, { a: "filedo", mode: "analyze", fileIds })],
        ctx.s.projectId && ctx.perms.projects ? [this.bot.b(ctx, `📁 Adicionar a ${clip(ctx.s.projectName ?? "projeto", 24)}`, { a: "fileproj", projectId: ctx.s.projectId, fileIds })] : [],
        ctx.perms.projects ? [this.bot.b(ctx, "📂 Escolher projeto", { a: "filedo", mode: "choose", fileIds })] : [],
      ],
    );
  }

  private async fileAction(ctx: Ctx, r: Ref) {
    const fileIds = r.fileIds as string[];
    if (r.mode === "analyze") {
      ctx.s.flow = null;
      await this.bot.answer(ctx, "Enviando ao agente…");
      return this.chat(ctx, fileIds.length > 1 ? "Analise os arquivos anexados e resuma os pontos principais." : "Analise o arquivo anexado e resuma os pontos principais.", fileIds);
    }
    this.bot.need(ctx, "projects");
    const list = await this.d.workspace.projects.list(ctx.actor, { sort: "updated", limit: 8 });
    if (!list.length) return this.bot.say(ctx, "Você ainda não tem projetos. Crie um com /newproject.");
    await this.bot.say(ctx, "📂 Para qual projeto?", list.map((p) => [this.bot.b(ctx, clip(p.name, 40), { a: "fileproj", projectId: p.id, fileIds })]));
  }

  private async attachToProject(ctx: Ctx, projectId: string, fileIds: string[]) {
    this.bot.need(ctx, "files");
    this.bot.need(ctx, "projects");
    await this.d.workspace.files.attach(ctx.actor, projectId, fileIds);
    const p = await this.d.workspace.projects.get(ctx.actor, projectId);
    if (ctx.s.flow?.kind === "attach") ctx.s.flow = null;
    await this.bot.links.audit(ctx.link, "file_attached", `${fileIds.length} arquivo(s) adicionado(s) ao projeto “${p.name}”.`, { projectId });
    await this.bot.answer(ctx, "Arquivo adicionado.");
    await this.bot.say(ctx, `✅ ${fileIds.length > 1 ? `${fileIds.length} arquivos adicionados` : "Arquivo adicionado"} ao projeto <b>${esc(p.name)}</b> (aba Arquivos). Os agentes autorizados podem usá-lo.`, [[{ text: "📁 Projeto", callback_data: `p:${p.id}` }, this.bot.url("🌐 Abrir", `/projetos/${p.id}?tab=arquivos`)]]);
  }

  /* ---------------- Projetos ---------------- */

  async projects(ctx: Ctx, offset: number, replace = false) {
    this.bot.need(ctx, "projects");
    const list = await this.d.workspace.projects.list(ctx.actor, { sort: "updated", limit: 200 });
    const page = list.slice(offset, offset + 8);
    if (!list.length) return void (await this.bot.edit(ctx, "📁 Você ainda não tem projetos.", [[this.bot.b(ctx, "➕ Novo projeto", { a: "cmd", c: "newproject" })]], replace));
    const lines = [`📁 <b>Projetos</b> (${list.length})`, ""];
    for (const p of page) lines.push(`${p.id === ctx.s.projectId ? "🎯" : "•"} <b>${esc(clip(p.name, 60))}</b> — ${esc(PROJECT_STATUS[p.sigmaStatus])}${p.counts.openTasks ? ` · ${p.counts.openTasks} tarefa(s) aberta(s)` : ""}${p.dueDate ? ` · prazo ${dmy(p.dueDate)}` : ""}`);
    const rows: (InlineButton | null)[][] = page.map((p) => [this.bot.b(ctx, clip(p.name, 40), { a: "proj", id: p.id })]);
    rows.push([offset > 0 ? this.bot.b(ctx, "⬅️", { a: "projs", offset: Math.max(0, offset - 8) }) : null, offset + 8 < list.length ? this.bot.b(ctx, "➡️", { a: "projs", offset: offset + 8 }) : null]);
    rows.push([this.bot.b(ctx, "➕ Novo projeto", { a: "cmd", c: "newproject" }), this.bot.url("🌐 Abrir", "/projetos")]);
    await this.bot.edit(ctx, lines.join("\n"), rows, replace);
  }

  async projectCard(ctx: Ctx, id: string, replace = false) {
    this.bot.need(ctx, "projects");
    const p = await this.d.workspace.projects.get(ctx.actor, id);
    const lines = [
      `📁 <b>${esc(p.name)}</b>${p.archived ? " <i>(arquivado)</i>" : ""}`,
      p.description ? esc(clip(p.description, 600)) : "<i>Sem descrição.</i>",
      "",
      `Sigma: <b>${esc(PROJECT_STATUS[p.sigmaStatus])}</b>`,
      p.objectives.length ? `Objetivos: ${esc(clip(p.objectives.join("; "), 300))}` : "",
      p.channel ? `Canal: ${esc(p.channel.name)}` : "",
      p.dueDate ? `Prazo: ${dmy(p.dueDate)}` : "",
      `Tarefas abertas: ${p.counts.openTasks} · Arquivos: ${p.counts.files} · Conversas: ${p.counts.conversations}`,
      `Agentes autorizados: ${p.agents.length ? esc(clip(p.agents.map((a) => a.name).join(", "), 300)) : "nenhum"}`,
    ].filter((l) => l !== "");
    const isCtx = ctx.s.projectId === p.id;
    const rows: (InlineButton | null)[][] = [
      [isCtx ? this.bot.b(ctx, "🎯 Sair do contexto", { a: "ctxoff" }) : this.bot.b(ctx, "🎯 Usar como contexto", { a: "ctx", id: p.id }), this.bot.b(ctx, "📊 Produção", { a: "prod", id: p.id })],
      [this.bot.b(ctx, "✅ Tarefas", { a: "tasks", view: "open", projectId: p.id }), this.bot.b(ctx, "📎 Arquivos", { a: "pfiles", id: p.id })],
      [this.bot.b(ctx, "🕘 Atividades", { a: "pacts", id: p.id }), this.bot.b(ctx, "📦 Resultados", { a: "pres", id: p.id })],
      [ctx.perms.chat ? this.bot.b(ctx, "🧠 Análise do Sigma", { a: "pana", id: p.id }) : null],
      p.canWrite && ctx.perms.destructive ? [p.archived ? null : this.bot.b(ctx, "🗄 Arquivar", { a: "parch", id: p.id }), this.bot.b(ctx, "🗑 Excluir", { a: "pdel", id: p.id }, "danger")] : [],
      [this.bot.b(ctx, "⬅️ Projetos", { a: "projs", offset: 0 }), this.bot.url("🌐 Abrir", `/projetos/${p.id}`)],
    ];
    await this.bot.edit(ctx, lines.join("\n"), rows, replace);
  }

  private async setContext(ctx: Ctx, id: string) {
    this.bot.need(ctx, "projects");
    const p = await this.d.workspace.projects.get(ctx.actor, id, { open: true });
    ctx.s.projectId = p.id;
    ctx.s.projectName = p.name;
    await this.bot.answer(ctx, "Projeto definido como contexto.");
    await this.bot.say(
      ctx,
      `🎯 <b>${esc(p.name)}</b> é o contexto agora. O agente atual (<b>${esc(this.d.core.name(ctx.s.agent))}</b>) usa os dados do projeto${ctx.s.agent === "sigma" ? " e a conversa do Sigma deste projeto" : ""}.\n<i>No projeto, só agentes autorizados nele podem responder.</i>`,
      [[this.bot.b(ctx, "🤖 Trocar agente", { a: "cmd", c: "agents" }), this.bot.b(ctx, "Sair do contexto", { a: "ctxoff" })]],
    );
  }

  private async projectActivity(ctx: Ctx, id: string) {
    this.bot.need(ctx, "projects");
    const h = await this.d.workspace.projects.history(ctx.actor, id, { limit: 12 });
    const lines = ["🕘 <b>Atividades recentes</b>", "", ...(h.length ? h.map((a) => `• <i>${fmtDate(a.createdAt)}</i> ${esc(a.actorName)}: ${esc(clip(a.summary, 200))}`) : ["Nenhuma atividade registrada."])];
    await this.bot.say(ctx, lines.join("\n"), [[{ text: "⬅️ Projeto", callback_data: `p:${id}` }]]);
  }

  private async analyze(ctx: Ctx, id: string) {
    this.bot.need(ctx, "projects");
    this.bot.need(ctx, "chat");
    await this.bot.answer(ctx, "O Sigma está analisando…");
    await this.bot.say(ctx, "🧠 O Sigma está analisando o projeto. Aviso quando terminar.");
    const link = ctx.link;
    await this.bot.job(ctx, "analysis", "Análise do projeto pelo Sigma", { projectId: id }, async () => {
      const a = await this.d.workspace.projects.analyze(ctx.actor, id);
      await this.bot.withCtx(link, async (c) => {
        const lines = ["🧠 <b>Análise do Sigma</b>", esc(a.summary)];
        if (a.risks.length) lines.push("", "<b>Riscos</b>", ...a.risks.map((r) => `• ${esc(r)}`));
        if (a.suggestedTasks.length) lines.push("", "<b>Tarefas sugeridas</b>", ...a.suggestedTasks.map((t, i) => `${i + 1}. ${esc(t.title)}${t.agentName ? ` — <i>${esc(t.agentName)}</i>` : ""} (${PRIORITY[t.priority]})`));
        if (a.recommendedAgents.length) lines.push("", "<b>Agentes recomendados</b>", ...a.recommendedAgents.map((r) => `• ${esc(r.name)}: ${esc(clip(r.reason, 160))}${r.authorized ? "" : r.hired ? " (autorize no projeto)" : " (não contratado)"}`));
        const rows = c.perms.tasks ? a.suggestedTasks.slice(0, 6).map((t, i) => [this.bot.b(c, `➕ Criar ${i + 1}: ${clip(t.title, 30)}`, { a: "mktask", projectId: id, title: t.title, description: t.description, agentSlug: t.agentSlug, priority: t.priority })]) : [];
        await this.bot.say(c, lines.join("\n"), [...rows, [{ text: "⬅️ Projeto", callback_data: `p:${id}` }]]);
      });
    });
  }

  private async createSuggested(ctx: Ctx, r: Ref) {
    this.bot.need(ctx, "tasks");
    const t = await this.d.workspace.tasks.create(ctx.actor, { title: String(r.title), description: String(r.description ?? ""), projectId: String(r.projectId), agentSlug: (r.agentSlug as string | null) ?? null, priority: (r.priority as "high" | "medium" | "low") ?? "medium" });
    await this.bot.answer(ctx, "Tarefa criada.");
    await this.bot.say(ctx, `✅ Tarefa criada no Workspace: <b>${esc(t.title)}</b>`, [[{ text: "🔎 Ver tarefa", callback_data: `t:${t.id}` }]]);
  }

  /** Resultados dos agentes no projeto (Sigma e tarefas do Agent Core). */
  private async results(ctx: Ctx, id: string) {
    this.bot.need(ctx, "projects");
    const d = await this.d.sigma.get(ctx.actor, id);
    const done = d.tasks.filter((t) => t.status === "done" && t.results.length);
    const core = (await this.d.core.tasks.list(ctx.actor, { status: "done" })).filter((t) => t.projectId === id && t.result).slice(0, 5);
    const lines = [`📦 <b>Resultados · ${esc(d.name)}</b>`, ""];
    if (d.delivery) lines.push(`📄 Entrega: <b>${esc(d.delivery.data.title)}</b> (${d.delivery.status === "accepted" ? "aprovada" : d.delivery.status === "awaiting_approval" ? "aguardando aprovação" : "substituída"})`, esc(clip(d.delivery.data.summary, 500)), "");
    for (const t of done.slice(-6)) {
      const r = t.results[t.results.length - 1]!;
      lines.push(`✅ <b>${esc(clip(t.title, 70))}</b> — <i>${esc(this.d.core.name(r.agentSlug))}</i>`, esc(clip(r.output.summary ?? "", 220)));
    }
    for (const t of core) lines.push(`✅ <b>${esc(clip(t.title, 70))}</b> — <i>${esc(t.agentName)}</i>`, esc(clip(t.result!.summary, 220)));
    if (!d.delivery && !done.length && !core.length) lines.push("Ainda não há resultados de agentes neste projeto.");
    const rows: (InlineButton | null)[][] = [];
    if (d.delivery) rows.push([{ text: "📄 Receber a entrega", callback_data: `dl:${d.id}` }]);
    for (const t of core) rows.push([this.bot.b(ctx, `📄 ${clip(t.title, 34)}`, { a: "coreres", id: t.id })]);
    rows.push([{ text: "⬅️ Projeto", callback_data: `p:${id}` }, this.bot.url("🌐 Abrir", `/sigma/${id}`)]);
    await this.bot.say(ctx, lines.join("\n"), rows);
  }

  private async coreResultFile(ctx: Ctx, id: string) {
    const t = await this.d.core.tasks.get(ctx.actor, id);
    if (!t.result) return this.bot.answer(ctx, "Esta tarefa ainda não tem resultado.", true);
    await this.bot.answer(ctx, "Enviando…");
    const md = [`# ${t.title}`, "", `Agente: ${t.agentName}`, "", "## Resumo", t.result.summary, "", "## Entrega", t.result.deliverable, ...(t.result.assumptions.length ? ["", "## Premissas", ...t.result.assumptions.map((a) => `- ${a}`)] : []), ...(t.result.openQuestions.length ? ["", "## Perguntas em aberto", ...t.result.openQuestions.map((a) => `- ${a}`)] : [])].join("\n");
    await this.bot.file(ctx, `${slugName(t.title)}.md`, Buffer.from(md, "utf8"), "text/markdown", `📄 <b>${esc(clip(t.title, 200))}</b>`);
  }

  async deliveryFile(ctx: Ctx, projectId: string) {
    this.bot.need(ctx, "projects");
    const d = await this.d.sigma.get(ctx.actor, projectId);
    if (!d.delivery) return this.bot.answer(ctx, "Ainda não há entrega.", true);
    await this.bot.answer(ctx, "Enviando a entrega…");
    const x = d.delivery.data;
    const md = [`# ${x.title}`, "", x.summary, "", ...x.sections.flatMap((s) => [`## ${s.title}`, "", s.content, ""]), ...(x.pendingItems.length ? ["## Pendências", ...x.pendingItems.map((p) => `- ${p}`)] : [])].join("\n");
    await this.bot.file(ctx, `${slugName(x.title)}.md`, Buffer.from(md, "utf8"), "text/markdown", `📄 <b>${esc(clip(x.title, 200))}</b> · ${esc(d.name)}`);
  }

  private async projectFiles(ctx: Ctx, id: string) {
    this.bot.need(ctx, "files");
    const list = await this.d.workspace.files.list(ctx.actor, id);
    const lines = [`📎 <b>Arquivos do projeto</b> (${list.length})`, "", ...(list.length ? list.slice(0, 12).map((f) => `• ${esc(clip(f.name, 60))} — ${(f.size / 1024).toFixed(0)} KB`) : ["Nenhum arquivo. Envie um arquivo aqui na conversa para adicionar."])];
    const rows: (InlineButton | null)[][] = list.slice(0, 12).map((f) => [this.bot.b(ctx, `⬇️ ${clip(f.name, 30)}`, { a: "pfile", fileId: f.fileId }), ctx.perms.destructive ? this.bot.b(ctx, "🗑", { a: "pfdel", pid: id, linkId: f.id, name: f.name }) : null]);
    rows.push([{ text: "⬅️ Projeto", callback_data: `p:${id}` }, this.bot.url("🌐 Abrir", `/projetos/${id}?tab=arquivos`)]);
    await this.bot.say(ctx, lines.join("\n"), rows);
  }

  private async askFileRemove(ctx: Ctx, projectId: string, linkId: string, name: string) {
    this.bot.need(ctx, "files");
    this.bot.need(ctx, "destructive");
    const p = await this.d.workspace.projects.get(ctx.actor, projectId);
    await this.bot.approval(ctx, {
      action: "file_remove",
      payload: { projectId, linkId },
      summary: `Remover o arquivo “${name}” do projeto “${p.name}”`,
      html: `🗑 <b>Remover arquivo</b>\nArquivo: <b>${esc(name)}</b>\nProjeto: <b>${esc(p.name)}</b>\n\nO arquivo sai do projeto (e é excluído se não for usado em outro lugar).`,
      yes: "🗑 Remover",
      danger: true,
    });
  }

  private async askArchive(ctx: Ctx, id: string) {
    this.bot.need(ctx, "destructive");
    const p = await this.d.workspace.projects.get(ctx.actor, id);
    await this.bot.approval(ctx, {
      action: "project_archive",
      payload: { projectId: id },
      summary: `Arquivar o projeto “${p.name}”`,
      html: `🗄 <b>Arquivar projeto</b>\n<b>${esc(p.name)}</b> — ${p.counts.openTasks} tarefa(s) aberta(s), ${p.counts.files} arquivo(s).\nO projeto sai das listas, mas pode ser restaurado no SEO Master.`,
      yes: "🗄 Arquivar",
      danger: true,
    });
  }

  private async askDelete(ctx: Ctx, id: string) {
    this.bot.need(ctx, "destructive");
    const p = await this.d.workspace.projects.get(ctx.actor, id);
    await this.bot.approval(ctx, {
      action: "project_delete",
      payload: { projectId: id, name: p.name },
      summary: `Excluir definitivamente o projeto “${p.name}”`,
      html: `🗑 <b>Excluir projeto — ação permanente</b>\n<b>${esc(p.name)}</b>\n• ${p.counts.openTasks} tarefa(s) aberta(s)\n• ${p.counts.files} arquivo(s)\n• ${p.counts.conversations} conversa(s)\n\nO projeto, o plano do Sigma, as tarefas e os vínculos de arquivos serão excluídos. Não há como desfazer.`,
      yes: "🗑 Excluir definitivamente",
      danger: true,
    });
  }

  async newProject(ctx: Ctx, arg: string) {
    this.bot.need(ctx, "projects");
    ctx.s.flow = { kind: "newproject", step: "name", data: {} };
    if (arg) return this.flowText(ctx, arg);
    await this.bot.say(ctx, "📁 <b>Novo projeto</b>\nQual o nome do projeto? (ou /cancel)");
  }

  private async newProjectConfirm(ctx: Ctx) {
    const f = ctx.s.flow;
    if (f?.kind !== "newproject") return;
    f.step = "confirm";
    await this.bot.say(ctx, `📁 <b>Confirmar novo projeto</b>\nNome: <b>${esc(f.data.name ?? "")}</b>\nDescrição: ${f.data.description ? esc(clip(f.data.description, 500)) : "<i>sem descrição</i>"}`, [
      [this.bot.b(ctx, "✅ Criar projeto", { a: "np", step: "create" }, "success"), this.bot.b(ctx, "✖ Cancelar", { a: "np", step: "cancel" })],
    ]);
  }

  private async newProjectStep(ctx: Ctx, r: Ref) {
    const f = ctx.s.flow;
    if (f?.kind !== "newproject") return this.bot.answer(ctx, "Este fluxo terminou. Use /newproject.", true);
    if (r.step === "skip") return this.newProjectConfirm(ctx);
    if (r.step === "cancel") {
      ctx.s.flow = null;
      return this.bot.edit(ctx, "Criação de projeto cancelada.");
    }
    this.bot.need(ctx, "projects");
    const id = await this.d.workspace.projects.create(ctx.actor, { name: f.data.name!, description: f.data.description ?? "", objectives: [], category: null, tags: [], channelId: null, dueDate: null }, "pelo Telegram");
    ctx.s.flow = null;
    const p = await this.d.workspace.projects.get(ctx.actor, id);
    await this.bot.links.audit(ctx.link, "project_created", `Projeto “${p.name}” criado pelo Telegram.`, { projectId: p.id });
    await this.bot.answer(ctx, "Projeto criado.");
    await this.bot.edit(ctx, `✅ Projeto <b>${esc(p.name)}</b> criado.`, [[this.bot.b(ctx, "🎯 Usar como contexto", { a: "ctx", id: p.id }), { text: "📁 Abrir card", callback_data: `p:${p.id}` }], [this.bot.url("🌐 Abrir no SEO Master", `/projetos/${p.id}`)]]);
  }

  /* ---------------- Tarefas ---------------- */

  private async today(ctx: Ctx) {
    return todayIn((await this.d.workspace.tasks.getSettings(ctx.actor)).timezone);
  }

  async tasks(ctx: Ctx, view: "open" | "due" | "done", replace = false, projectId: string | null = null) {
    this.bot.need(ctx, "tasks");
    const q = view === "done" ? { status: "done" as const, sort: "updated" as const } : view === "due" ? { status: "open" as const, sort: "due" as const, due: "week" as const } : { status: "open" as const, sort: "due" as const };
    const page = await this.d.workspace.tasks.page(ctx.actor, { ...q, limit: 50, offset: 0, ...(projectId ? { projectId } : {}) });
    let items = page.items;
    if (view === "due") {
      const over = await this.d.workspace.tasks.page(ctx.actor, { status: "open", sort: "due", due: "overdue", limit: 20, offset: 0, ...(projectId ? { projectId } : {}) });
      items = [...over.items, ...items.filter((t) => !over.items.some((o) => o.id === t.id))];
    }
    items = items.slice(0, 10);
    const title = { open: "Tarefas pendentes", due: "Prazos (atrasadas e próximos 7 dias)", done: "Concluídas recentemente" }[view];
    const lines = [`✅ <b>${title}</b>${projectId ? " · projeto" : ""}`, ""];
    if (!items.length) lines.push(view === "done" ? "Nenhuma tarefa concluída ainda." : "Nada pendente aqui. 🎉");
    for (const t of items) lines.push(`${t.overdue ? "🔺" : PRIO_ICON[t.priority]} <b>${esc(clip(t.title, 70))}</b> — ${esc(t.statusInfo.label)}${t.dueDate ? ` · ${t.overdue ? "atrasada " : ""}${dmy(t.dueDate)}` : ""}${t.project ? ` · <i>${esc(clip(t.project.name, 30))}</i>` : ""}${t.agent ? ` · 🤖 ${esc(t.agent.name)}` : ""}`);
    const rows: (InlineButton | null)[][] = items.map((t) => [this.bot.b(ctx, clip(t.title, 40), { a: "task", id: t.id })]);
    const tab = (v: "open" | "due" | "done", label: string) => this.bot.b(ctx, `${v === view ? "• " : ""}${label}`, { a: "tasks", view: v, projectId });
    rows.push([tab("open", "Pendentes"), tab("due", "Prazos"), tab("done", "Concluídas")]);
    rows.push([this.bot.b(ctx, "➕ Nova tarefa", { a: "cmd", c: "newtask" }), this.bot.url("🌐 Workspace", "/workspace?view=tarefas")]);
    await this.bot.edit(ctx, lines.join("\n"), rows, replace);
  }

  async taskCard(ctx: Ctx, id: string, replace = false) {
    this.bot.need(ctx, "tasks");
    const t = await this.d.workspace.tasks.get(ctx.actor, id);
    const open = !["done", "cancelled"].includes(t.status);
    const lines = [
      `${PRIO_ICON[t.priority]} <b>${esc(t.title)}</b>`,
      t.description ? esc(clip(t.description, 700)) : "",
      "",
      `Status: <b>${esc(t.statusInfo.label)}</b> · Prioridade: ${PRIORITY[t.priority]}`,
      t.dueDate ? `Prazo: ${t.overdue ? "🔺 atrasada — " : ""}${dmy(t.dueDate)}${t.dueTime ? ` às ${t.dueTime}` : ""}` : "Sem prazo",
      t.project ? `Projeto: ${esc(t.project.name)}` : "",
      t.agent ? `Agente: 🤖 ${esc(t.agent.name)}` : "",
      t.execution ? `Execução: ${esc(t.execution.statusLabel)}${t.execution.progressNote ? ` — ${esc(clip(t.execution.progressNote, 160))}` : ""}` : "",
      t.subtasks.total ? `Subtarefas: ${t.subtasks.done}/${t.subtasks.total}` : "",
      t.commentList.length ? `\n<b>Comentários recentes</b>\n${t.commentList.slice(-3).map((c) => `• ${esc(c.author.name)}: ${esc(clip(c.body, 160))}`).join("\n")}` : "",
    ].filter((l) => l !== "");
    const rows: (InlineButton | null)[][] = [
      [open ? this.bot.b(ctx, "✅ Concluir", { a: "tdone", id }, "success") : this.bot.b(ctx, "↩️ Reabrir", { a: "treopen", id }), this.bot.b(ctx, "🔄 Status", { a: "tstatus", id })],
      [open && t.agent && !t.coreTask ? this.bot.b(ctx, `🤖 Executar com ${clip(t.agent.name, 18)}`, { a: "tdeleg", id }) : null, this.bot.b(ctx, "💬 Comentar", { a: "tcomm", id })],
      [t.coreTask ? { text: "🔎 Execução do agente", callback_data: `ct:${t.coreTask.id}` } : null],
      [this.bot.b(ctx, "⬅️ Tarefas", { a: "tasks", view: "open" }), this.bot.url("🌐 Abrir", `/workspace?tarefa=${id}`)],
    ];
    await this.bot.edit(ctx, lines.join("\n"), rows, replace);
  }

  async taskSet(ctx: Ctx, id: string, patch: { status?: "todo" | "done"; statusId?: string }, msg: string) {
    this.bot.need(ctx, "tasks");
    await this.d.workspace.tasks.update(ctx.actor, id, patch);
    await this.bot.answer(ctx, msg);
    await this.taskCard(ctx, id, true);
  }

  private async statusPicker(ctx: Ctx, id: string) {
    this.bot.need(ctx, "tasks");
    const st = await this.d.workspace.tasks.listStatuses(ctx.actor);
    const rows = st.map((s) => [this.bot.b(ctx, s.label, { a: "tset", id, statusId: s.id, label: s.label })]);
    rows.push([this.bot.b(ctx, "⬅️ Voltar", { a: "task", id })]);
    await this.bot.edit(ctx, "🔄 <b>Escolha o novo status</b>", rows);
  }

  private async askDelegate(ctx: Ctx, id: string) {
    this.bot.need(ctx, "tasks");
    this.bot.need(ctx, "chat");
    const t = await this.d.workspace.tasks.get(ctx.actor, id);
    if (!t.agent) return this.bot.answer(ctx, "Defina o agente da tarefa antes.", true);
    await this.bot.approval(ctx, {
      action: "task_delegate",
      payload: { taskId: id },
      summary: `Executar “${t.title}” com ${t.agent.name}`,
      html: `🤖 <b>Executar tarefa com agente</b>\nTarefa: <b>${esc(t.title)}</b>\nAgente: <b>${esc(t.agent.name)}</b>${t.project ? `\nProjeto: ${esc(t.project.name)}` : ""}\n\nO agente trabalha pelo Agent Core (consome créditos). Você recebe o resultado aqui.`,
      yes: "▶️ Executar",
    });
  }

  async newTask(ctx: Ctx, arg: string) {
    this.bot.need(ctx, "tasks");
    ctx.s.flow = { kind: "newtask", step: "title", data: { projectId: ctx.s.projectId, projectName: ctx.s.projectName } };
    if (arg) return this.flowText(ctx, arg);
    await this.bot.say(ctx, "➕ <b>Nova tarefa</b>\nQual o título? (ou /cancel)");
  }

  private async newTaskAsk(ctx: Ctx, step: "project" | "due" | "reminder" | "priority" | "agent" | "confirm"): Promise<void> {
    const f = ctx.s.flow;
    if (f?.kind !== "newtask") return;
    f.step = step;
    const nt = (field: string, value: unknown, label: string, style?: InlineButton["style"]) => this.bot.b(ctx, label, { a: "nt", field, value }, style);
    if (step === "project") {
      const list = ctx.perms.projects ? await this.d.workspace.projects.list(ctx.actor, { sort: "updated", limit: 6 }) : [];
      const rows: (InlineButton | null)[][] = [];
      if (f.data.projectId) rows.push([nt("projectId", f.data.projectId, `🎯 ${clip(f.data.projectName ?? "Projeto atual", 34)}`, "primary")]);
      for (const p of list.filter((p) => p.id !== f.data.projectId)) rows.push([nt("projectId", p.id, clip(p.name, 40))]);
      rows.push([nt("projectId", null, "Sem projeto")]);
      return void (await this.bot.say(ctx, `➕ <b>${esc(f.data.title ?? "")}</b>\nEm qual projeto?`, rows));
    }
    if (step === "due") {
      const t0 = await this.today(ctx);
      return void (await this.bot.say(ctx, "📅 Qual o prazo?", [
        [nt("dueDate", t0, "Hoje"), nt("dueDate", addDays(t0, 1), "Amanhã"), nt("dueDate", addDays(t0, 7), "Em 7 dias")],
        [nt("dueDate", "type", "✍️ Digitar data"), nt("dueDate", null, "Sem prazo")],
      ]));
    }
    if (step === "reminder") {
      if (!f.data.dueDate) return this.newTaskAsk(ctx, "priority");
      return void (await this.bot.say(ctx, "⏰ Quer um lembrete?", [[nt("reminderMinutes", 1440, "1 dia antes"), nt("reminderMinutes", 0, "No dia"), nt("reminderMinutes", null, "Sem lembrete")]]));
    }
    if (step === "priority") return void (await this.bot.say(ctx, "Prioridade?", [[nt("priority", "high", "🔴 Alta"), nt("priority", "medium", "🟡 Média"), nt("priority", "low", "🟢 Baixa")]]));
    if (step === "agent") {
      const list = await this.d.workspace.hub.assignable(ctx.actor, f.data.projectId ?? undefined);
      const rows = list.slice(0, 8).map((a) => [nt("agentSlug", `${a.slug}|${a.name}`, `🤖 ${clip(a.name, 36)}`)]);
      rows.push([nt("agentSlug", null, "👤 Sem agente (eu faço)")]);
      return void (await this.bot.say(ctx, "Quem executa?", rows));
    }
    const d = f.data;
    await this.bot.say(
      ctx,
      [
        "➕ <b>Confirmar tarefa</b>",
        `Título: <b>${esc(d.title ?? "")}</b>`,
        `Projeto: ${d.projectName ? esc(d.projectName) : "sem projeto"}`,
        `Prazo: ${d.dueDate ? dmy(d.dueDate) : "sem prazo"}${d.reminderMinutes != null ? ` · lembrete ${d.reminderMinutes ? "1 dia antes" : "no dia"}` : ""}`,
        `Prioridade: ${PRIORITY[d.priority ?? "medium"]}`,
        `Responsável: ${d.agentName ? `🤖 ${esc(d.agentName)}` : "você"}`,
      ].join("\n"),
      [[nt("confirm", "yes", "✅ Criar tarefa", "success"), nt("confirm", "no", "✖ Cancelar")]],
    );
  }

  private async newTaskStep(ctx: Ctx, r: Ref) {
    const f = ctx.s.flow;
    if (f?.kind !== "newtask") return this.bot.answer(ctx, "Este fluxo terminou. Use /newtask.", true);
    this.bot.need(ctx, "tasks");
    const v = r.value as string | number | null;
    const d: TaskDraft = f.data;
    await this.bot.answer(ctx);
    switch (r.field) {
      case "projectId": {
        d.projectId = (v as string | null) ?? null;
        d.projectName = d.projectId ? (await this.d.workspace.projects.get(ctx.actor, d.projectId)).name : null;
        return this.newTaskAsk(ctx, "due");
      }
      case "dueDate":
        if (v === "type") {
          f.step = "due_text";
          return void (await this.bot.say(ctx, "Digite a data (DD/MM ou DD/MM/AAAA):"));
        }
        d.dueDate = (v as string | null) ?? null;
        return this.newTaskAsk(ctx, "reminder");
      case "reminderMinutes":
        d.reminderMinutes = (v as number | null) ?? null;
        return this.newTaskAsk(ctx, "priority");
      case "priority":
        d.priority = v as "high" | "medium" | "low";
        return this.newTaskAsk(ctx, "agent");
      case "agentSlug": {
        const [slug, name] = v ? String(v).split("|") : [null, null];
        d.agentSlug = slug ?? null;
        d.agentName = name ?? null;
        return this.newTaskAsk(ctx, "confirm");
      }
      case "confirm": {
        ctx.s.flow = null;
        if (v !== "yes") return this.bot.edit(ctx, "Criação de tarefa cancelada.");
        const t = await this.d.workspace.tasks.create(ctx.actor, { title: d.title!, projectId: d.projectId ?? null, dueDate: d.dueDate ?? null, reminderMinutes: d.reminderMinutes ?? null, priority: d.priority ?? "medium", agentSlug: d.agentSlug ?? null });
        await this.bot.links.audit(ctx.link, "task_created", `Tarefa “${t.title}” criada pelo Telegram.`, { taskId: t.id });
        return this.bot.edit(ctx, `✅ Tarefa criada no Workspace: <b>${esc(t.title)}</b>${t.dueDate ? ` · prazo ${dmy(t.dueDate)}` : ""}`, [
          [{ text: "🔎 Ver tarefa", callback_data: `t:${t.id}` }, t.agent ? this.bot.b(ctx, `🤖 Executar com ${clip(t.agent.name, 16)}`, { a: "tdeleg", id: t.id }) : null],
          [this.bot.url("🌐 Abrir", `/workspace?tarefa=${t.id}`)],
        ]);
      }
    }
  }

  /* ---------------- Agent Core ---------------- */

  async coreTask(ctx: Ctx, id: string) {
    const t = await this.d.core.tasks.get(ctx.actor, id);
    const lines = [
      `🤖 <b>${esc(t.title)}</b>`,
      `Agente: ${esc(t.agentName)}${t.projectName ? ` · Projeto: ${esc(t.projectName)}` : ""}`,
      `Situação: <b>${esc(CORE_STATUS[t.status] ?? t.status)}</b>${t.status === "awaiting_approval" ? ` (${t.approvalStage === "start" ? "autorizar início" : "aprovar resultado"})` : ""}`,
      t.lastError ? `⚠️ ${esc(clip(t.lastError, 300))}` : "",
      t.result ? `\n<b>Resumo</b>\n${esc(clip(t.result.summary, 1_200))}` : "",
    ].filter((l) => l !== "");
    const rows: (InlineButton | null)[][] = [];
    if (t.result) rows.push([this.bot.b(ctx, "📄 Receber resultado", { a: "coreres", id })]);
    if (t.status === "awaiting_approval" && ctx.perms.approvals) {
      const token = await this.bot.newApproval(ctx.link, "core_approve", { taskId: t.id, stage: t.approvalStage }, `${t.approvalStage === "start" ? "Autorizar início de" : "Aprovar resultado de"} “${t.title}” (${t.agentName})`);
      rows.push([{ text: t.approvalStage === "start" ? "▶️ Autorizar" : "✅ Aprovar", callback_data: `ap:${token}:y`, style: "success" }, { text: "✖ Agora não", callback_data: `ap:${token}:n` }]);
      if (t.approvalStage === "result") rows.push([{ text: "✏️ Pedir ajustes", callback_data: `cc:${t.id}` }]);
    }
    if (["waiting", "queued", "running", "awaiting_approval", "paused"].includes(t.status) && ctx.perms.approvals) {
      const token = await this.bot.newApproval(ctx.link, "core_cancel", { taskId: t.id }, `Cancelar a execução de “${t.title}” (${t.agentName})`);
      rows.push([{ text: "⏹ Cancelar execução", callback_data: `ap:${token}:y`, style: "danger" }]);
    }
    rows.push([this.bot.url("🌐 Abrir", "/agentes/core?tab=tasks")]);
    await this.bot.say(ctx, lines.join("\n"), rows);
  }

  async askChanges(ctx: Ctx, coreTaskId: string) {
    this.bot.need(ctx, "approvals");
    const t = await this.d.core.tasks.get(ctx.actor, coreTaskId);
    if (t.status !== "awaiting_approval" || t.approvalStage !== "result") return this.bot.answer(ctx, "Este resultado não aguarda mais revisão.", true);
    ctx.s.flow = { kind: "changes", coreTaskId };
    await this.bot.answer(ctx);
    await this.bot.say(ctx, `✏️ Descreva os ajustes para <b>${esc(t.agentName)}</b> em “${esc(t.title)}” (ou /cancel).`);
  }

  /* ---------------- Sigma ---------------- */

  async sigmaMenu(ctx: Ctx, replace = false) {
    const prods = ctx.perms.projects ? (await this.d.sigma.list(ctx.actor)).filter((p) => ACTIVE.includes(p.status)) : [];
    const lines = [
      "Σ <b>Sigma Agent</b> — seu ponto de contato principal.",
      "Peça planejamentos de vídeos, organização da equipe de agentes, distribuição de tarefas e análises. O Sigma coordena os agentes pelo mesmo sistema de execução da plataforma.",
      "",
      prods.length ? `<b>Produções em andamento (${prods.length})</b>` : "Nenhuma produção em andamento.",
      ...prods.slice(0, 5).map((p) => `• ${esc(clip(p.name, 50))} — ${esc(PROJECT_STATUS[p.status])}${p.progress.total ? ` · ${p.progress.done}/${p.progress.total}` : ""}`),
    ];
    await this.bot.edit(
      ctx,
      lines.join("\n"),
      [
        [this.bot.b(ctx, "💬 Conversar com o Sigma", { a: "sgchat" }), this.bot.b(ctx, "🎬 Nova produção", { a: "sgnew" })],
        [this.bot.b(ctx, "📊 Produções", { a: "sglist" }), this.bot.b(ctx, "🧩 Distribuir tarefas", { a: "sgdist", projectId: ctx.s.projectId })],
      ],
      replace,
    );
  }

  private async productions(ctx: Ctx) {
    this.bot.need(ctx, "projects");
    const list = (await this.d.sigma.list(ctx.actor)).filter((p) => p.status !== "cancelled").slice(0, 10);
    if (!list.length) return this.bot.say(ctx, "Nenhuma produção ainda. Toque em 🎬 Nova produção no menu do Sigma.");
    await this.bot.say(
      ctx,
      ["📊 <b>Produções</b>", "", ...list.map((p) => `• <b>${esc(clip(p.name, 50))}</b> — ${esc(PROJECT_STATUS[p.status])}${p.progress.total ? ` · ${bar(p.progress.done, p.progress.total)}` : ""}`)].join("\n"),
      list.map((p) => [this.bot.b(ctx, clip(p.name, 40), { a: "prod", id: p.id })]),
    );
  }

  async production(ctx: Ctx, id: string, replace = false) {
    this.bot.need(ctx, "projects");
    const d = await this.d.sigma.get(ctx.actor, id);
    const running = d.tasks.filter((t) => t.status === "running");
    const lines = [
      `📊 <b>${esc(d.name)}</b>`,
      `Situação: <b>${esc(PROJECT_STATUS[d.status])}</b>`,
      d.progress.total ? `Progresso: ${bar(d.progress.done, d.progress.total)}` : "",
      running.length ? `Em execução: ${esc(running.map((t) => `${clip(t.title, 40)} (${this.d.core.name(t.agentSlug)})`).join("; "))}` : "",
      d.pending.length ? `\n<b>Aguardando você</b>\n${d.pending.map((p) => `• ${esc(p.label)}`).join("\n")}` : "",
      d.activity.length ? `\n<b>Últimas atividades</b>\n${d.activity.slice(-4).map((a) => `• ${esc(clip(a.summary, 140))}`).join("\n")}` : "",
    ].filter((l) => l !== "");
    const rows: (InlineButton | null)[][] = [];
    if (d.status === "awaiting_plan_approval" && d.plan?.status === "draft") rows.push([this.bot.b(ctx, "🟡 Revisar plano", { a: "planreview", id })]);
    if (d.delivery) rows.push([{ text: "📄 Receber a entrega", callback_data: `dl:${d.id}` }]);
    if (d.delivery?.status === "awaiting_approval" && ctx.perms.approvals) {
      const token = await this.bot.newApproval(ctx.link, "sigma_delivery", { projectId: d.id, deliveryId: d.delivery.id }, `Aprovar a entrega final de “${d.name}”`);
      rows.push([{ text: "✅ Aprovar entrega", callback_data: `ap:${token}:y`, style: "success" }, { text: "✖ Agora não", callback_data: `ap:${token}:n` }]);
    }
    rows.push([this.bot.b(ctx, "🎯 Usar como contexto", { a: "ctx", id }), this.bot.b(ctx, "📦 Resultados", { a: "pres", id })]);
    rows.push([this.bot.b(ctx, "🔄 Atualizar", { a: "prod", id }), this.bot.url("🌐 Abrir", `/sigma/${id}`)]);
    await this.bot.edit(ctx, lines.join("\n"), rows, replace);
    if (d.status === "awaiting_plan_approval" && d.plan?.status === "draft" && !(await this.bot.approvalExists(ctx.link, "sigma_plan", (p) => p.projectId === d.id && p.version === d.plan!.version))) await this.planCard(ctx, d);
  }

  private async distribute(ctx: Ctx, projectId: string | null) {
    this.bot.need(ctx, "tasks");
    this.bot.need(ctx, "chat");
    await this.bot.answer(ctx, "O Sigma está distribuindo…");
    await this.bot.say(ctx, "🧩 O Sigma está avaliando as tarefas pendentes e os agentes disponíveis…");
    const link = ctx.link;
    await this.bot.job(ctx, "distribution", "Distribuição de tarefas pelo Sigma", { projectId }, async () => {
      const r = await this.d.workspace.hub.proposeDistribution(ctx.actor, projectId ? { projectId } : {});
      await this.bot.withCtx(link, async (c) => {
        const assign = r.proposals.filter((p) => p.agentSlug);
        if (!assign.length) return void (await this.bot.say(c, `🧩 ${esc(r.notes || "O Sigma não encontrou tarefas para distribuir aos agentes disponíveis.")}`));
        const html = ["🧩 <b>Proposta de distribuição do Sigma</b>", r.notes ? esc(clip(r.notes, 500)) : "", "", ...assign.slice(0, 15).map((p) => `• <b>${esc(clip(p.title, 60))}</b> → 🤖 ${esc(p.agentName ?? "")}\n  <i>${esc(clip(p.reason, 140))}</i>`)].filter((l, i) => l !== "" || i === 2).join("\n");
        const assignments = assign.map((p) => ({ taskId: p.taskId, agentSlug: p.agentSlug! }));
        const t1 = await this.bot.newApproval(c.link, "distribution_apply", { assignments, delegate: false }, `Atribuir ${assignments.length} tarefa(s) conforme o Sigma`);
        const t2 = await this.bot.newApproval(c.link, "distribution_apply", { assignments, delegate: true }, `Atribuir e iniciar ${assignments.length} tarefa(s) com os agentes`);
        await this.bot.say(c, `${html}\n\n<i>“Atribuir” só define os responsáveis. “Atribuir e executar” inicia os agentes (consome créditos). Confirme pelos botões.</i>`, [
          [{ text: "✅ Atribuir", callback_data: `ap:${t1}:y`, style: "success" }, { text: "▶️ Atribuir e executar", callback_data: `ap:${t2}:y`, style: "primary" }],
          [{ text: "✖ Cancelar", callback_data: `ap:${t1}:n` }],
        ]);
      });
    });
  }

  /* ---------------- Status e notificações ---------------- */

  async status(ctx: Ctx, replace = false) {
    const lines = ["📊 <b>Andamento</b>", ""];
    const prods = ctx.perms.projects ? (await this.d.sigma.list(ctx.actor)).filter((p) => ACTIVE.includes(p.status)) : [];
    lines.push(prods.length ? "<b>Produções do Sigma</b>" : "Nenhuma produção do Sigma em andamento.");
    for (const p of prods.slice(0, 6)) lines.push(`• ${esc(clip(p.name, 50))} — ${esc(PROJECT_STATUS[p.status])}${p.progress.total ? ` · ${bar(p.progress.done, p.progress.total)}` : ""}`);
    const core = await this.d.core.tasks.list(ctx.actor, {});
    const act = core.filter((t) => ["running", "queued", "waiting"].includes(t.status));
    const wait = core.filter((t) => t.status === "awaiting_approval");
    lines.push("", `<b>Agentes</b>: ${act.length} em execução/fila · ${wait.length} aguardando aprovação`);
    for (const t of act.slice(0, 5)) lines.push(`• ${esc(clip(t.title, 50))} — ${esc(t.agentName)} (${esc(CORE_STATUS[t.status] ?? t.status)})`);
    if (ctx.perms.tasks) {
      const over = await this.d.workspace.tasks.page(ctx.actor, { status: "open", due: "overdue", limit: 50, offset: 0 });
      const today = await this.d.workspace.tasks.page(ctx.actor, { status: "open", due: "today", limit: 50, offset: 0 });
      lines.push("", `<b>Tarefas</b>: ${over.items.length} atrasada(s) · ${today.items.length} para hoje`);
    }
    const rows: (InlineButton | null)[][] = [];
    for (const p of prods.slice(0, 4)) rows.push([this.bot.b(ctx, `📊 ${clip(p.name, 36)}`, { a: "prod", id: p.id })]);
    for (const t of wait.slice(0, 3)) rows.push([{ text: `🟡 ${clip(t.title, 36)}`, callback_data: `ct:${t.id}` }]);
    rows.push([this.bot.b(ctx, "🔄 Atualizar", { a: "status" }), this.bot.b(ctx, "✅ Prazos", { a: "tasks", view: "due" })]);
    await this.bot.edit(ctx, lines.join("\n"), rows, replace);
  }

  async notifications(ctx: Ctx, replace = false) {
    const list = await this.d.workspace.notifications.list(ctx.actor, { unread: true, limit: 10 });
    const lines = [`🔔 <b>Notificações não lidas</b> (${list.length}${list.length === 10 ? "+" : ""})`, "", ...(list.length ? list.map((n) => `• <i>${fmtDate(n.createdAt)}</i> <b>${esc(clip(n.title, 90))}</b>${n.body ? `\n  ${esc(clip(n.body, 140))}` : ""}`) : ["Tudo em dia. 🎉"])];
    await this.bot.edit(ctx, lines.join("\n"), [[list.length ? this.bot.b(ctx, "✔️ Marcar todas como lidas", { a: "nread" }) : null, this.bot.b(ctx, "⚙️ Preferências", { a: "cmd", c: "settings" })], [this.bot.url("🌐 Abrir", "/workspace?view=notificacoes")]], replace);
  }

  async settings(ctx: Ctx, replace = false) {
    const prefs = TelegramPrefs.parse(ctx.link.prefs ?? {});
    const lines = [
      "⚙️ <b>Notificações pelo Telegram</b>",
      "Toque para ativar/desativar cada tipo.",
      `Limite: <b>${prefs.maxPerHour}</b> por hora (o excedente vira um resumo).`,
      prefs.quietStart ? `Silêncio: ${prefs.quietStart}–${prefs.quietEnd} (fuso do workspace)` : "Sem horário de silêncio (configure no SEO Master).",
      "",
      "<i>Permissões do vínculo só podem ser alteradas no SEO Master.</i>",
    ];
    const rows: (InlineButton | null)[][] = TELEGRAM_NOTIFY.map((k) => [this.bot.b(ctx, `${prefs.categories[k] ? "✅" : "⬜"} ${TELEGRAM_NOTIFY_LABEL[k]}`, { a: "settog", cat: k })]);
    rows.push([this.bot.b(ctx, `🔢 Limite por hora: ${prefs.maxPerHour}`, { a: "setmax" })]);
    rows.push([this.bot.url("🌐 Telegram AI no SEO Master", "/telegram")]);
    await this.bot.edit(ctx, lines.join("\n"), rows, replace);
  }

  private async toggleCategory(ctx: Ctx, cat: TelegramNotifyCategory) {
    const prefs = TelegramPrefs.parse(ctx.link.prefs ?? {});
    const dto = await this.bot.links.update(ctx.actor, { prefs: { categories: { [cat]: !prefs.categories[cat] } } });
    ctx.link = { ...ctx.link, prefs: dto.prefs };
    await this.bot.answer(ctx, "Preferência salva.");
    await this.settings(ctx, true);
  }

  private async cycleMax(ctx: Ctx) {
    const steps = [5, 10, 20, 30, 60];
    const cur = TelegramPrefs.parse(ctx.link.prefs ?? {}).maxPerHour;
    const next = steps.find((s) => s > cur) ?? steps[0]!;
    const dto = await this.bot.links.update(ctx.actor, { prefs: { maxPerHour: next } });
    ctx.link = { ...ctx.link, prefs: dto.prefs };
    await this.bot.answer(ctx, `Limite: ${next} por hora.`);
    await this.settings(ctx, true);
  }

  async disconnect(ctx: Ctx) {
    await this.bot.approval(ctx, {
      action: "disconnect",
      payload: {},
      summary: "Desconectar este Telegram da conta do SEO Master",
      html: "🔌 <b>Desconectar conta</b>\nEste Telegram deixa de acessar o SEO Master: conversas, notificações e aprovações param. Seu histórico continua salvo na plataforma.",
      yes: "🔌 Desconectar",
      danger: true,
    });
  }

  /* ---------------- Módulos (SpySEO, Channel Architect) ---------------- */

  private async manuals(ctx: Ctx) {
    const list = (await this.d.integrations?.channelManuals?.(ctx.actor)) ?? [];
    if (!list.length) return this.bot.say(ctx, "Nenhum canal com manual no Channel Architect ainda.", [[this.bot.url("🌐 Channel Architect", "/canais")]]);
    await this.bot.say(ctx, "📘 <b>Manuais dos canais</b>", list.slice(0, 10).map((c) => [this.bot.b(ctx, clip(c.name, 40), { a: "manual", id: c.id })]));
  }

  private async manual(ctx: Ctx, id: string) {
    if (!this.d.integrations?.channelManual) return this.bot.answer(ctx, "Indisponível.", true);
    this.bot.need(ctx, "files");
    await this.bot.answer(ctx, "Gerando o manual…");
    const m = await this.d.integrations.channelManual(ctx.actor, id);
    await this.bot.file(ctx, `manual-${slugName(m.name)}.md`, Buffer.from(m.markdown, "utf8"), "text/markdown", `📘 Manual do canal <b>${esc(m.name)}</b>`);
  }

  /* ---------------- Execução das aprovações ---------------- */

  async execute(ctx: Ctx, a: Approval): Promise<string> {
    const p = a.payload as Record<string, unknown>;
    const id = (k: string) => String(p[k]);
    switch (a.action) {
      case "disconnect": {
        await this.bot.links.revoke(ctx.actor, "Desconectado pelo bot.", "telegram");
        await this.bot.edit(ctx, "🔌 <b>Conta desconectada.</b>");
        await this.d.client?.call("sendMessage", { chat_id: ctx.chat, text: "Este Telegram não está mais vinculado ao SEO Master. Para vincular de novo, gere um código em Telegram AI.", reply_markup: { remove_keyboard: true } }).catch(() => undefined);
        return "Conta desconectada.";
      }
      case "sigma_plan": {
        const d = await this.d.sigma.get(ctx.actor, id("projectId"));
        if (!d.plan || d.plan.version !== p.version || d.plan.status !== "draft") throw new Denied("O plano mudou ou já foi decidido desde este pedido. Abra a produção para ver a versão atual.");
        await this.d.sigma.approvePlan(ctx.actor, d.id);
        return `Plano v${d.plan.version} aprovado — o Sigma iniciou a execução. Acompanhe em /status.`;
      }
      case "sigma_delivery": {
        const d = await this.d.sigma.get(ctx.actor, id("projectId"));
        if (!d.delivery || d.delivery.id !== p.deliveryId || d.delivery.status !== "awaiting_approval") throw new Denied("A entrega mudou ou já foi decidida.");
        await this.d.sigma.acceptDelivery(ctx.actor, d.id);
        return "Entrega final aprovada.";
      }
      case "core_approve": {
        const t = await this.d.core.tasks.get(ctx.actor, id("taskId"));
        if (t.status !== "awaiting_approval" || t.approvalStage !== p.stage) throw new Denied("Esta tarefa não aguarda mais esta aprovação.");
        await this.d.core.tasks.approve(ctx.actor, t.id);
        return t.approvalStage === "start" ? `${t.agentName} foi autorizado a começar.` : "Resultado aprovado.";
      }
      case "core_cancel": {
        await this.d.core.tasks.cancel(ctx.actor, id("taskId"));
        return "Execução cancelada.";
      }
      case "task_delegate": {
        await this.d.workspace.tasks.delegate(ctx.actor, id("taskId"));
        return "Tarefa enviada ao agente. Você será avisado do resultado.";
      }
      case "project_archive": {
        await this.d.workspace.projects.setArchived(ctx.actor, id("projectId"), true);
        if (ctx.s.projectId === p.projectId) Object.assign(ctx.s, { projectId: null, projectName: null });
        return "Projeto arquivado.";
      }
      case "project_delete": {
        const cur = await this.d.workspace.projects.get(ctx.actor, id("projectId"));
        await this.d.workspace.projects.remove(ctx.actor, cur.id, cur.name);
        if (ctx.s.projectId === cur.id) Object.assign(ctx.s, { projectId: null, projectName: null });
        return "Projeto excluído.";
      }
      case "file_remove": {
        await this.d.workspace.files.remove(ctx.actor, id("projectId"), id("linkId"));
        return "Arquivo removido do projeto.";
      }
      case "distribution_apply": {
        const assignments = p.assignments as { taskId: string; agentSlug: string }[];
        await this.d.workspace.hub.applyDistribution(ctx.actor, { assignments, delegate: Boolean(p.delegate) });
        await this.invalidateSiblings(a);
        return p.delegate ? `${assignments.length} tarefa(s) atribuída(s) e enviada(s) aos agentes.` : `${assignments.length} tarefa(s) atribuída(s).`;
      }
      case "spy_report": {
        if (!this.d.integrations?.spyReport) throw new Denied("O SpySEO não está disponível neste servidor.");
        const link = ctx.link;
        await this.bot.job(ctx, "spy_report", "Relatório estratégico do SpySEO", p, async () => {
          const r = await this.d.integrations!.spyReport!(ctx.actor, id("request"));
          await this.bot.withCtx(link, async (c) => {
            await this.bot.say(c, `📑 <b>${esc(r.title)}</b>\n${esc(clip(r.summary, 1_500))}`, [[this.bot.url("🌐 Abrir no SpySEO", "/spyseo")]]);
            await this.bot.file(c, `${slugName(r.title)}.md`, Buffer.from(r.markdown, "utf8"), "text/markdown");
          });
        }, { action: "upload_document" });
        return "Gerando o relatório — ele chega aqui quando ficar pronto.";
      }
      default:
        throw new Denied("Ação desconhecida.");
    }
  }

  /** A outra opção do mesmo pedido (ex.: “atribuir” × “atribuir e executar”) deixa de valer. */
  private async invalidateSiblings(a: Approval) {
    await asSystem(this.d.db, (t) =>
      t.update(telegramApprovals).set({ status: "expired", decidedAt: new Date() }).where(and(eq(telegramApprovals.linkId, a.linkId), eq(telegramApprovals.action, a.action), eq(telegramApprovals.status, "pending"), ne(telegramApprovals.id, a.id))),
    );
  }
}

const CORE_STATUS: Record<string, string> = {
  waiting: "Aguardando dependências",
  queued: "Na fila",
  running: "Em execução",
  awaiting_approval: "Aguardando aprovação",
  paused: "Pausada",
  done: "Concluída",
  failed: "Falhou",
  cancelled: "Cancelada",
};

function bar(done: number, total: number) {
  const n = total ? Math.round((done / total) * 10) : 0;
  return `${"▰".repeat(n)}${"▱".repeat(10 - n)} ${done}/${total}`;
}

function fmtDate(isoStr: string) {
  const d = new Date(isoStr);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const slugName = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 60) || "arquivo";

/** DD/MM, DD/MM/AAAA ou AAAA-MM-DD → AAAA-MM-DD (sem datas inválidas). */
export function parseDay(text: string, today: string): string | null {
  const t = text.trim();
  let y: number, m: number, d: number;
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const br = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (br) {
    d = Number(br[1]);
    m = Number(br[2]);
    y = br[3] ? Number(br[3].length === 2 ? `20${br[3]}` : br[3]) : Number(today.slice(0, 4));
    if (!br[3] && `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` < today) y++;
  } else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** Arquivo da mensagem: nome e tipo (o tipo real é conferido pelo conteúdo ao guardar). */
export function pickFile(m: TgMessage): { ref: TgFileRef; name: string; mime: string } | null {
  if (m.document) return { ref: m.document, name: m.document.file_name ?? "documento", mime: m.document.mime_type ?? "application/octet-stream" };
  if (m.photo?.length) {
    const p = [...m.photo].sort((a, b) => (b.file_size ?? b.width * b.height) - (a.file_size ?? a.width * a.height))[0]!;
    return { ref: p, name: `foto-${p.file_unique_id}.jpg`, mime: "image/jpeg" };
  }
  if (m.voice) return { ref: m.voice, name: `audio-${m.voice.file_unique_id}.ogg`, mime: m.voice.mime_type ?? "audio/ogg" };
  if (m.audio) return { ref: m.audio, name: m.audio.file_name ?? `audio-${m.audio.file_unique_id}.mp3`, mime: m.audio.mime_type ?? "audio/mpeg" };
  if (m.video) return { ref: m.video, name: m.video.file_name ?? `video-${m.video.file_unique_id}.mp4`, mime: m.video.mime_type ?? "video/mp4" };
  if (m.video_note) return { ref: m.video_note, name: `video-${m.video_note.file_unique_id}.mp4`, mime: "video/mp4" };
  return null;
}

