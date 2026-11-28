import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  Briefing,
  SIGMA_HANDOFF_EVENT,
  SigmaHandoffV1,
  emptyFacts,
  type AttachmentDTO,
  type BriefingVersion,
  type IdeaDetailDTO,
  type IdeaMessageDTO,
  type IdeaSummaryDTO,
  type InterviewFacts,
} from "@seo-master/contracts";
import { AIError, type AIContentPart, type AIMessage, type AIProvider, type AIUsage } from "@seo-master/ai";
import { AgentCore, CoreError } from "@seo-master/agent-core";
import { InsufficientCreditsError, type CreditGate } from "@seo-master/billing";
import {
  domainEvents,
  files,
  ideaBriefings,
  ideaMessages,
  ideas,
  projectContexts,
  projects,
  usageEvents,
  withUser,
  type Database,
  type Tx,
} from "@seo-master/db";
import {
  InterviewTurnOutput,
  RevisionTurnOutput,
  applyUpdates,
  hasMinimum,
  missingTopics,
  parseFacts,
  reconcileBriefing,
} from "./interview";
import { BRIEFING_SYSTEM, INTERVIEW_SYSTEM, REVISION_SYSTEM, briefingBlock, interviewStateBlock } from "./prompts";

/* ---------------- Dependências e erros ---------------- */

export interface FileReader {
  read(storageKey: string): Promise<Buffer>;
}

export type Actor = { userId: string; workspaceId: string };

export class DomainError extends Error {
  constructor(
    readonly code: "not_found" | "conflict" | "validation_error" | "ai_unavailable" | "ai_refused" | "insufficient_credits",
    message: string,
  ) {
    super(message);
  }
}

type IdeaRow = typeof ideas.$inferSelect;
type MessageRow = typeof ideaMessages.$inferSelect;
type FileRow = typeof files.$inferSelect;
type BriefingRow = typeof ideaBriefings.$inferSelect;

const MAX_INLINE_IMAGE = 5 * 1024 * 1024;
const MAX_INLINE_PDF = 20 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

const iso = (d: Date | string) => new Date(d).toISOString();
const defaultTitle = (text?: string) => {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t ? (t.length > 60 ? `${t.slice(0, 57)}…` : t) : "Nova ideia";
};

const toAttachment = (f: FileRow): AttachmentDTO => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size });

const toBriefing = (b: BriefingRow): BriefingVersion => ({
  id: b.id,
  version: b.version,
  status: b.status,
  source: b.source,
  data: Briefing.parse(b.data),
  createdAt: iso(b.createdAt),
  confirmedAt: b.confirmedAt ? iso(b.confirmedAt) : null,
});

/* =====================================================================
 * IdeaService — regras do Idea Studio. Todo acesso a dados passa por
 * withUser (RLS); chamadas de IA acontecem FORA das transações.
 * ===================================================================== */

export class IdeaService {
  constructor(
    /** `credits`: medição e cobrança do uso de IA (opcional apenas em testes isolados). */
    private readonly deps: { db: Database; ai: AIProvider; files: FileReader; credits?: CreditGate; agentCore?: AgentCore },
  ) {
    this.core = deps.agentCore ?? (deps.credits ? new AgentCore({ db: deps.db, ai: deps.ai, credits: deps.credits }) : null);
  }
  /** Agent Core (identidade de sistema "idea-studio"); ausente só em testes isolados sem cobrança. */
  private readonly core: AgentCore | null;

  private tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.deps.db, actor.userId, fn);
  }

  /* ---------------- Consultas ---------------- */

  async list(actor: Actor): Promise<IdeaSummaryDTO[]> {
    const rows = await this.tx(actor, (tx) =>
      tx
        .select()
        .from(ideas)
        .where(and(eq(ideas.workspaceId, actor.workspaceId), isNull(ideas.deletedAt)))
        .orderBy(desc(ideas.updatedAt)),
    );
    return rows.map((r) => ({ id: r.id, title: r.title, status: r.status, updatedAt: iso(r.updatedAt), projectId: r.projectId }));
  }

  async get(actor: Actor, ideaId: string): Promise<IdeaDetailDTO> {
    return this.tx(actor, (tx) => this.loadDetail(tx, actor, ideaId));
  }

  private async loadIdea(tx: Tx, actor: Actor, ideaId: string): Promise<IdeaRow> {
    const [row] = await tx
      .select()
      .from(ideas)
      .where(and(eq(ideas.id, ideaId), eq(ideas.workspaceId, actor.workspaceId), isNull(ideas.deletedAt)));
    if (!row) throw new DomainError("not_found", "Ideia não encontrada.");
    return row;
  }

  private async latestBriefing(tx: Tx, ideaId: string): Promise<BriefingRow | undefined> {
    const [b] = await tx.select().from(ideaBriefings).where(eq(ideaBriefings.ideaId, ideaId)).orderBy(desc(ideaBriefings.version)).limit(1);
    return b;
  }

  private async loadMessages(tx: Tx, ideaId: string) {
    return tx.select().from(ideaMessages).where(eq(ideaMessages.ideaId, ideaId)).orderBy(asc(ideaMessages.seq));
  }

  private async loadFiles(tx: Tx, ids: string[]): Promise<FileRow[]> {
    if (!ids.length) return [];
    return tx.select().from(files).where(and(inArray(files.id, ids), isNull(files.deletedAt)));
  }

  private async loadDetail(tx: Tx, actor: Actor, ideaId: string): Promise<IdeaDetailDTO> {
    const idea = await this.loadIdea(tx, actor, ideaId);
    const msgs = await this.loadMessages(tx, ideaId);
    const fileRows = await this.loadFiles(tx, [...new Set(msgs.flatMap((m) => m.attachmentIds))]);
    const fileMap = new Map(fileRows.map((f) => [f.id, toAttachment(f)]));
    const briefing = await this.latestBriefing(tx, ideaId);
    const facts = parseFacts(idea.facts);
    const messages: IdeaMessageDTO[] = msgs.map((m) => ({
      id: m.id,
      role: m.role,
      kind: m.kind,
      content: m.content,
      attachments: m.attachmentIds.map((id) => fileMap.get(id)).filter((a): a is AttachmentDTO => Boolean(a)),
      briefingVersion: m.briefingVersion,
      createdAt: iso(m.createdAt),
    }));
    return {
      id: idea.id,
      title: idea.title,
      status: idea.status,
      updatedAt: iso(idea.updatedAt),
      projectId: idea.projectId,
      facts,
      messages,
      briefing: briefing ? toBriefing(briefing) : null,
      attachments: [...fileMap.values()],
      missingTopics: missingTopics(facts),
    };
  }

  /* ---------------- Entrevista ---------------- */

  /** Cria a ideia; se houver texto/anexos, já processa o primeiro turno. */
  async create(actor: Actor, input: { text?: string; attachmentIds?: string[] }): Promise<IdeaDetailDTO> {
    const attachmentIds = input.attachmentIds ?? [];
    const ideaId = await this.tx(actor, async (tx) => {
      const [row] = await tx
        .insert(ideas)
        .values({ workspaceId: actor.workspaceId, createdBy: actor.userId, title: defaultTitle(input.text), facts: emptyFacts() })
        .returning();
      return row!.id;
    });
    if (input.text || attachmentIds.length) {
      return this.sendMessage(actor, ideaId, { text: input.text ?? "", attachmentIds });
    }
    return this.get(actor, ideaId);
  }

  /** Salva a mensagem do usuário (autosave) e obtém a resposta da IA. */
  async sendMessage(actor: Actor, ideaId: string, input: { text: string; attachmentIds: string[] }): Promise<IdeaDetailDTO> {
    if (!input.text.trim() && !input.attachmentIds.length) throw new DomainError("validation_error", "Mensagem vazia.");
    await this.tx(actor, async (tx) => {
      await this.loadIdea(tx, actor, ideaId);
      const found = await this.loadFiles(tx, input.attachmentIds);
      if (found.length !== new Set(input.attachmentIds).size) throw new DomainError("validation_error", "Anexo inválido.");
      await tx.insert(ideaMessages).values({
        ideaId,
        workspaceId: actor.workspaceId,
        role: "user",
        content: input.text.trim(),
        attachmentIds: input.attachmentIds,
        createdBy: actor.userId,
      });
      await tx.update(ideas).set({ updatedAt: new Date() }).where(eq(ideas.id, ideaId));
    });
    return this.respond(actor, ideaId);
  }

  /**
   * Gera a resposta da IA para a última mensagem do usuário. Também é o
   * "tentar novamente" após falha: a mensagem do usuário já está salva.
   */
  async respond(actor: Actor, ideaId: string): Promise<IdeaDetailDTO> {
    const ctx = await this.tx(actor, async (tx) => {
      const idea = await this.loadIdea(tx, actor, ideaId);
      const msgs = await this.loadMessages(tx, ideaId);
      const last = [...msgs].reverse().find((m) => m.kind === "chat");
      if (!last || last.role !== "user") throw new DomainError("conflict", "Não há mensagem aguardando resposta.");
      const fileRows = await this.loadFiles(tx, [...new Set(msgs.flatMap((m) => m.attachmentIds))]);
      const briefing = await this.latestBriefing(tx, ideaId);
      return { idea, msgs, fileRows, briefing };
    });

    if (ctx.idea.status === "interviewing" || !ctx.briefing) return this.interviewTurn(actor, ctx);
    return this.revisionTurn(actor, { ...ctx, briefing: ctx.briefing });
  }

  private async interviewTurn(actor: Actor, ctx: { idea: IdeaRow; msgs: MessageRow[]; fileRows: FileRow[] }) {
    const facts = parseFacts(ctx.idea.facts);
    const conversation = await this.buildConversation(ctx.msgs, ctx.fileRows, interviewStateBlock(facts, missingTopics(facts)));
    const turn = await this.callAI(actor, {
      purpose: "ideas.interview_turn",
      system: INTERVIEW_SYSTEM,
      messages: conversation,
      schema: InterviewTurnOutput,
      effort: "low",
      maxTokens: 4_000,
    }, ctx.idea.id);

    const nextFacts = applyUpdates(facts, turn.data.updates);
    const ready = turn.data.readyForBriefing && hasMinimum(nextFacts);

    await this.tx(actor, async (tx) => {
      await tx.insert(ideaMessages).values({
        ideaId: ctx.idea.id,
        workspaceId: actor.workspaceId,
        role: "assistant",
        content: turn.data.reply,
        metadata: { model: turn.usage.model, purpose: "interview_turn" },
      });
      await tx
        .update(ideas)
        .set({ facts: nextFacts, title: turn.data.title?.trim() || ctx.idea.title, updatedAt: new Date() })
        .where(eq(ideas.id, ctx.idea.id));
      await this.recordUsage(tx, actor, turn.usage, "ideas.interview_turn", ctx.idea.id);
    });

    if (ready) return this.generateBriefing(actor, ctx.idea.id);
    return this.get(actor, ctx.idea.id);
  }

  private async revisionTurn(actor: Actor, ctx: { idea: IdeaRow; msgs: MessageRow[]; fileRows: FileRow[]; briefing: BriefingRow }) {
    const current = Briefing.parse(ctx.briefing.data);
    const conversation = await this.buildConversation(ctx.msgs, ctx.fileRows, briefingBlock(current));
    const turn = await this.callAI(actor, {
      purpose: "ideas.briefing_revision",
      system: REVISION_SYSTEM,
      messages: conversation,
      schema: RevisionTurnOutput,
      effort: "medium",
    }, ctx.idea.id);

    const attachments = ctx.fileRows.map(toAttachment);
    const facts = parseFacts(ctx.idea.facts);

    await this.tx(actor, async (tx) => {
      let version: number | null = null;
      if (turn.data.revisedBriefing) {
        const data = reconcileBriefing(turn.data.revisedBriefing, facts, attachments);
        version = await this.saveNewVersion(tx, actor, ctx.idea.id, data, "ai_revision");
      }
      await tx.insert(ideaMessages).values({
        ideaId: ctx.idea.id,
        workspaceId: actor.workspaceId,
        role: "assistant",
        content: turn.data.reply,
        kind: version ? "briefing" : "chat",
        briefingVersion: version,
        metadata: { model: turn.usage.model, purpose: "briefing_revision" },
      });
      await this.recordUsage(tx, actor, turn.usage, "ideas.briefing_revision", ctx.idea.id);
    });
    return this.get(actor, ctx.idea.id);
  }

  /* ---------------- Briefing ---------------- */

  /** Gera (ou regenera) o briefing a partir da entrevista. */
  async generateBriefing(actor: Actor, ideaId: string): Promise<IdeaDetailDTO> {
    const ctx = await this.tx(actor, async (tx) => {
      const idea = await this.loadIdea(tx, actor, ideaId);
      const msgs = await this.loadMessages(tx, ideaId);
      const fileRows = await this.loadFiles(tx, [...new Set(msgs.flatMap((m) => m.attachmentIds))]);
      return { idea, msgs, fileRows };
    });
    if (!ctx.msgs.some((m) => m.role === "user")) throw new DomainError("validation_error", "Descreva a ideia antes de gerar o briefing.");

    const facts = parseFacts(ctx.idea.facts);
    const attachments = ctx.fileRows.map(toAttachment);
    const instruction = `${interviewStateBlock(facts, missingTopics(facts))}

<anexos>
${attachments.length ? attachments.map((a) => `- id=${a.id} | ${a.name} (${a.mimeType})`).join("\n") : "nenhum"}
</anexos>

Organize agora o briefing completo do projeto com base em toda a entrevista acima.`;
    const conversation = await this.buildConversation(ctx.msgs, ctx.fileRows, instruction, { forceUserTail: true });

    const result = await this.callAI(actor, {
      purpose: "ideas.briefing",
      system: BRIEFING_SYSTEM,
      messages: conversation,
      schema: Briefing,
      effort: "medium",
    }, ideaId);
    const data = reconcileBriefing(result.data, facts, attachments);

    await this.tx(actor, async (tx) => {
      const version = await this.saveNewVersion(tx, actor, ideaId, data, "ai");
      await tx.insert(ideaMessages).values({
        ideaId,
        workspaceId: actor.workspaceId,
        role: "assistant",
        kind: "briefing",
        briefingVersion: version,
        content: "Organizei tudo no briefing abaixo. Revise com calma: você pode editar os campos diretamente ou me pedir ajustes por aqui. Quando estiver tudo certo, confirme para enviar ao Sigma Agent.",
        metadata: { model: result.usage.model, purpose: "briefing" },
      });
      await tx.update(ideas).set({ title: data.projectName }).where(eq(ideas.id, ideaId));
      await this.recordUsage(tx, actor, result.usage, "ideas.briefing", ideaId);
    });
    return this.get(actor, ideaId);
  }

  /** Nova versão em rascunho; versões anteriores ficam no histórico. */
  private async saveNewVersion(tx: Tx, actor: Actor, ideaId: string, data: Briefing, source: "ai" | "ai_revision" | "user_edit") {
    const prev = await this.latestBriefing(tx, ideaId);
    if (prev && prev.status !== "superseded") {
      await tx.update(ideaBriefings).set({ status: "superseded" }).where(eq(ideaBriefings.id, prev.id));
    }
    const version = (prev?.version ?? 0) + 1;
    await tx.insert(ideaBriefings).values({
      ideaId,
      workspaceId: actor.workspaceId,
      version,
      source,
      data,
      createdBy: actor.userId,
    });
    await tx.update(ideas).set({ status: "briefing_review", updatedAt: new Date() }).where(eq(ideas.id, ideaId));
    return version;
  }

  /** Edição manual (autosave). Rascunho é atualizado; confirmado gera nova versão. */
  async updateBriefing(actor: Actor, ideaId: string, data: Briefing, baseVersion: number): Promise<IdeaDetailDTO> {
    return this.tx(actor, async (tx) => {
      await this.loadIdea(tx, actor, ideaId);
      const latest = await this.latestBriefing(tx, ideaId);
      if (!latest) throw new DomainError("conflict", "Esta ideia ainda não tem briefing.");
      if (latest.version !== baseVersion) {
        throw new DomainError("conflict", "O briefing foi atualizado enquanto você editava. Suas últimas alterações não foram aplicadas.");
      }
      if (latest.status === "draft") {
        await tx
          .update(ideaBriefings)
          .set({ data, source: "user_edit", updatedAt: new Date() })
          .where(eq(ideaBriefings.id, latest.id));
        await tx.update(ideas).set({ title: data.projectName, updatedAt: new Date() }).where(eq(ideas.id, ideaId));
      } else {
        await this.saveNewVersion(tx, actor, ideaId, data, "user_edit");
        await tx.update(ideas).set({ title: data.projectName }).where(eq(ideas.id, ideaId));
      }
      return this.loadDetail(tx, actor, ideaId);
    });
  }

  async confirmBriefing(actor: Actor, ideaId: string): Promise<IdeaDetailDTO> {
    return this.tx(actor, async (tx) => {
      const idea = await this.loadIdea(tx, actor, ideaId);
      const latest = await this.latestBriefing(tx, ideaId);
      if (!latest) throw new DomainError("conflict", "Esta ideia ainda não tem briefing.");
      if (latest.status === "draft") {
        await tx.update(ideaBriefings).set({ status: "confirmed", confirmedAt: new Date() }).where(eq(ideaBriefings.id, latest.id));
        await tx.insert(ideaMessages).values({
          ideaId,
          workspaceId: actor.workspaceId,
          role: "system",
          kind: "event",
          content: `Briefing v${latest.version} confirmado.`,
          briefingVersion: latest.version,
          createdBy: actor.userId,
        });
      }
      await tx
        .update(ideas)
        .set({ status: idea.status === "sent_to_sigma" && latest.status !== "draft" ? "sent_to_sigma" : "confirmed", updatedAt: new Date() })
        .where(eq(ideas.id, ideaId));
      return this.loadDetail(tx, actor, ideaId);
    });
  }

  /* ---------------- Transferência para o Sigma Agent ---------------- */

  /**
   * Cria um novo projeto e um pacote de contexto imutável para o Sigma com
   * TUDO: briefing confirmado, transcrição completa, fatos, anexos e diretivas.
   * Também serve para "transformar uma ideia antiga em um novo projeto".
   * Tudo numa transação, com evento no outbox para o Sigma consumir.
   */
  async sendToSigma(actor: Actor, ideaId: string): Promise<{ projectId: string; idea: IdeaDetailDTO }> {
    return this.tx(actor, async (tx) => {
      const idea = await this.loadIdea(tx, actor, ideaId);
      const latest = await this.latestBriefing(tx, ideaId);
      if (!latest || latest.status !== "confirmed") {
        throw new DomainError("conflict", "Confirme o briefing antes de enviar ao Sigma Agent.");
      }
      const briefing = Briefing.parse(latest.data);
      const facts: InterviewFacts = parseFacts(idea.facts);
      const msgs = await this.loadMessages(tx, ideaId);
      const fileIds = [...new Set([...msgs.flatMap((m) => m.attachmentIds), ...briefing.attachments.map((a) => a.fileId)])];
      const fileRows = await this.loadFiles(tx, fileIds);

      const [project] = await tx
        .insert(projects)
        .values({
          workspaceId: actor.workspaceId,
          channelId: idea.channelId,
          name: briefing.projectName,
          sourceIdeaId: idea.id,
          createdBy: actor.userId,
        })
        .returning();

      const payload = SigmaHandoffV1.parse({
        schemaVersion: 1,
        kind: "idea_studio.briefing",
        createdAt: new Date().toISOString(),
        source: { ideaId: idea.id, briefingId: latest.id, briefingVersion: latest.version, createdBy: actor.userId },
        project: { id: project!.id, name: project!.name, workspaceId: actor.workspaceId },
        briefing,
        interview: {
          facts,
          transcript: msgs.map((m) => ({
            role: m.role,
            kind: m.kind,
            content: m.content,
            attachmentIds: m.attachmentIds,
            createdAt: iso(m.createdAt),
          })),
        },
        attachments: fileRows.map((f) => ({ ...toAttachment(f), storageKey: f.storageKey, textExcerpt: f.textExcerpt })),
        userDirectives: {
          requirements: briefing.requirements,
          constraints: [...new Set([...briefing.constraints, ...facts.constraints])],
          preferences: facts.preferences,
        },
        instructions:
          "Planeje a execução deste projeto a partir do briefing confirmado: defina etapas, selecione os agentes necessários e respeite integralmente as restrições e preferências do usuário. Decisões importantes exigem aprovação do usuário.",
      });

      const [context] = await tx
        .insert(projectContexts)
        .values({
          projectId: project!.id,
          workspaceId: actor.workspaceId,
          kind: payload.kind,
          schemaVersion: payload.schemaVersion,
          payload,
          createdBy: actor.userId,
        })
        .returning();

      await tx.insert(domainEvents).values({
        workspaceId: actor.workspaceId,
        type: SIGMA_HANDOFF_EVENT,
        aggregateType: "project",
        aggregateId: project!.id,
        payload: { projectId: project!.id, contextId: context!.id, ideaId: idea.id },
      });

      await tx.insert(ideaMessages).values({
        ideaId,
        workspaceId: actor.workspaceId,
        role: "system",
        kind: "event",
        content: `Enviado ao Sigma Agent. Projeto “${project!.name}” criado e aguardando planejamento.`,
        briefingVersion: latest.version,
        createdBy: actor.userId,
      });
      await tx.update(ideas).set({ status: "sent_to_sigma", projectId: project!.id, updatedAt: new Date() }).where(eq(ideas.id, ideaId));

      return { projectId: project!.id, idea: await this.loadDetail(tx, actor, ideaId) };
    });
  }

  /** Lê o pacote entregue ao Sigma (consumido pelo módulo Sigma no futuro). */
  async getProjectContext(actor: Actor, projectId: string): Promise<SigmaHandoffV1> {
    const [row] = await this.tx(actor, (tx) =>
      tx
        .select()
        .from(projectContexts)
        .where(and(eq(projectContexts.projectId, projectId), eq(projectContexts.workspaceId, actor.workspaceId)))
        .orderBy(desc(projectContexts.createdAt))
        .limit(1),
    );
    if (!row) throw new DomainError("not_found", "Contexto do projeto não encontrado.");
    return SigmaHandoffV1.parse(row.payload);
  }

  /* ---------------- Histórico ---------------- */

  async duplicate(actor: Actor, ideaId: string): Promise<IdeaDetailDTO> {
    return this.tx(actor, async (tx) => {
      const src = await this.loadIdea(tx, actor, ideaId);
      const latest = await this.latestBriefing(tx, ideaId);
      const msgs = await this.loadMessages(tx, ideaId);
      const [copy] = await tx
        .insert(ideas)
        .values({
          workspaceId: actor.workspaceId,
          channelId: src.channelId,
          createdBy: actor.userId,
          title: `Cópia de ${src.title}`,
          status: latest ? "briefing_review" : "interviewing",
          facts: src.facts,
          duplicatedFrom: src.id,
        })
        .returning();
      for (const m of msgs.filter((x) => x.kind !== "event")) {
        await tx.insert(ideaMessages).values({
          ideaId: copy!.id,
          workspaceId: actor.workspaceId,
          role: m.role,
          kind: m.kind,
          content: m.content,
          attachmentIds: m.attachmentIds,
          briefingVersion: m.briefingVersion,
          metadata: m.metadata,
          createdBy: m.createdBy,
          createdAt: m.createdAt,
        });
      }
      // Histórico completo de versões; a mais recente volta a ser rascunho na cópia.
      const versions = await tx.select().from(ideaBriefings).where(eq(ideaBriefings.ideaId, ideaId)).orderBy(asc(ideaBriefings.version));
      for (const v of versions) {
        await tx.insert(ideaBriefings).values({
          ideaId: copy!.id,
          workspaceId: actor.workspaceId,
          version: v.version,
          status: v.id === latest?.id ? "draft" : "superseded",
          source: v.source,
          data: v.data,
          createdBy: actor.userId,
        });
      }
      return this.loadDetail(tx, actor, copy!.id);
    });
  }

  async remove(actor: Actor, ideaId: string): Promise<void> {
    await this.tx(actor, async (tx) => {
      await this.loadIdea(tx, actor, ideaId);
      await tx.update(ideas).set({ deletedAt: new Date() }).where(eq(ideas.id, ideaId));
    });
  }

  /* ---------------- Infra ---------------- */

  private async callAI<T>(actor: Actor, req: Parameters<AIProvider["generateStructured"]>[0] & { schema: import("zod").ZodType<T> }, ideaId?: string) {
    if (this.core) {
      // Pelo Agent Core: execução registrada, custos e saúde do provedor centralizados.
      return this.core
        .execute(actor, { agent: { kind: "system", slug: "idea-studio" }, module: "ideas", purpose: req.purpose, ref: ideaId ? { type: "idea", id: ideaId } : undefined, system: req.system, messages: req.messages, schema: req.schema, effort: req.effort, maxTokens: req.maxTokens, model: req.model })
        .catch((e) => {
          if (!(e instanceof CoreError)) throw e;
          throw new DomainError(e.code === "insufficient_credits" ? "insufficient_credits" : e.code === "ai_refused" ? "ai_refused" : "ai_unavailable", e.message);
        });
    }
    if (!this.deps.ai.available) {
      throw new DomainError("ai_unavailable", "A IA ainda não está configurada neste ambiente (chave da API ausente).");
    }
    try {
      return await this.deps.ai.generateStructured(req);
    } catch (e) {
      if (e instanceof AIError && e.code === "refused") throw new DomainError("ai_refused", e.message);
      if (e instanceof AIError) throw new DomainError("ai_unavailable", e.message);
      throw e;
    }
  }

  /** Sem Agent Core (testes isolados): só mede o uso. Com o Core, a cobrança já foi feita na execução. */
  private async recordUsage(tx: Tx, actor: Actor, usage: AIUsage, purpose: string, ideaId: string) {
    if (this.core) return;
    await tx.insert(usageEvents).values({
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      provider: usage.provider,
      model: usage.model,
      purpose,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      refType: "idea",
      refId: ideaId,
    });
  }

  /** Monta a conversa para a IA: anexos no turno em que foram enviados + bloco de contexto no fim. */
  private async buildConversation(
    msgs: MessageRow[],
    fileRows: FileRow[],
    tailContext: string,
    opts: { forceUserTail?: boolean } = {},
  ): Promise<AIMessage[]> {
    const fileMap = new Map(fileRows.map((f) => [f.id, f]));
    const out: { role: "user" | "assistant"; parts: AIContentPart[] }[] = [];
    const push = (role: "user" | "assistant", parts: AIContentPart[]) => {
      const last = out[out.length - 1];
      if (last && last.role === role) last.parts.push(...parts);
      else out.push({ role, parts });
    };

    for (const m of msgs) {
      if (m.role === "system") continue;
      if (m.role === "assistant") {
        if (m.content) push("assistant", [{ type: "text", text: m.content }]);
        continue;
      }
      const parts: AIContentPart[] = [];
      for (const id of m.attachmentIds) {
        const f = fileMap.get(id);
        if (f) parts.push(...(await this.fileParts(f)));
      }
      if (m.content) parts.push({ type: "text", text: m.content });
      if (parts.length) push("user", parts);
    }

    if (opts.forceUserTail || out[out.length - 1]?.role !== "user") push("user", [{ type: "text", text: tailContext }]);
    else out[out.length - 1]!.parts.push({ type: "text", text: tailContext });

    // A API exige que a conversa comece pelo usuário.
    if (out[0]?.role === "assistant") out.unshift({ role: "user", parts: [{ type: "text", text: "(início da conversa)" }] });
    return out.map((m) => ({ role: m.role, content: m.parts }));
  }

  private async fileParts(f: FileRow): Promise<AIContentPart[]> {
    const label = `Anexo "${f.name}" (${f.mimeType}, id ${f.id})`;
    if (f.textExcerpt) return [{ type: "document", title: label, text: f.textExcerpt }];
    if ((IMAGE_TYPES as readonly string[]).includes(f.mimeType) && f.size <= MAX_INLINE_IMAGE) {
      const data = await this.deps.files.read(f.storageKey);
      return [
        { type: "text", text: label },
        { type: "image", mediaType: f.mimeType as (typeof IMAGE_TYPES)[number], base64: data.toString("base64") },
      ];
    }
    if (f.mimeType === "application/pdf" && f.size <= MAX_INLINE_PDF) {
      const data = await this.deps.files.read(f.storageKey);
      return [{ type: "pdf", title: label, base64: data.toString("base64") }];
    }
    return [{ type: "text", text: `${label}: conteúdo não legível pela IA neste formato; considere apenas o nome e o contexto dado pelo usuário.` }];
  }
}
