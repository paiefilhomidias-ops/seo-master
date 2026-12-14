import { createHash, randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { guidelinesForChannel, type AgentCoreService } from "@seo-master/agent-core";
import {
  AgentTaskOutput, Briefing, NARRATION_STYLES, ProposalAnnotations, ScriptDoc, VOICESCRIPT_LANGUAGES, VOICESCRIPT_LIMITS, VOICESCRIPT_STYLES, VoiceConfig, VoiceScriptAgentOutput, VoiceScriptSettings, categoryOfMime,
  type ContextItem, type CreateVoiceScriptInput, type Decision, type LocalIssue, type ProposalDTO, type ProposalEdit, type ScriptVersionDTO, type SendToVoiceResult,
  type VoiceScriptAdaptInput, type VoiceScriptDTO, type VoiceScriptSourceDTO, type VoiceScriptStyle, type VoiceScriptSummaryDTO,
} from "@seo-master/contracts";
import {
  channels, files, ideaBriefings, ideas, projectFiles, projectTasks, projects, taskResults, voiceProjects, voiceScriptProposals, voiceScriptVersions, voiceScripts, voiceSegments, withUser, type Database, type Tx,
} from "@seo-master/db";
import { VoiceError, iso, type Actor, type VoiceStorage } from "./service";
import { normWords } from "./split";
import { applyProposal, cleanSpoken, docFromText, docText, estimateSec, localIssues, unitsOf, wordCount, type Unit } from "./scriptdoc";
import { adaptationWarnings, type VoiceoverService } from "./voiceover";

/** Porta do Sigma (o módulo Sigma é injetado pela API para não criar dependência circular). */
export type SigmaPort = { note: (a: Actor, projectId: string, n: { type: string; summary: string }) => Promise<unknown> };
/** Gravação pelo File Manager (validação de tipo e varredura); sem ela, grava direto no armazenamento. */
export type SaveFilePort = (a: Actor, f: { name: string; mimeType: string; buf: Buffer; projectId: string }) => Promise<{ fileId: string }>;
export type VoiceScriptDeps = { db: Database; core?: AgentCoreService; voice: VoiceoverService; storage: VoiceStorage; sigma?: SigmaPort; saveFile?: SaveFilePort };

type ScriptRow = typeof voiceScripts.$inferSelect;
type VersionRow = typeof voiceScriptVersions.$inferSelect;
type ProposalRow = typeof voiceScriptProposals.$inferSelect;

const SYSTEM = `Você é o VoiceScript Architect do SEO Master: prepara roteiros escritos para serem NARRADOS por voz (humana ou sintética), para que soem naturais, claros e com impacto — sem mudar o que o roteiro diz.

Você recebe o roteiro numerado por frase (s1, s2…), agrupado em parágrafos, e o contexto do vídeo. Responda com:
1. analysis: problemas e oportunidades por frase (ritmo, fluidez, transições, comprimento, clareza, repetições, pausas, ênfase, suspense, naturalidade da fala, pronúncia de nomes, números, siglas e termos estrangeiros).
2. edits: substituições por intervalo de frases (from..to do MESMO parágrafo). Frases não citadas ficam exatamente como estão. Pode dividir frases longas, juntar fragmentos, reorganizar dentro do intervalo, melhorar transições e escrever por extenso números, valores, datas, siglas e abreviações quando isso evitar erro de pronúncia.
3. pauses: pausas depois de frases (ms entre 150 e 3000) onde ajudam a compreensão ou a tensão.
4. emphasis: palavras ou expressões EXATAS de uma frase a destacar.
5. intonation: entonação sugerida por frase, só onde fizer diferença.
6. pronunciation: termos com pronúncia a definir (nomes, siglas, estrangeirismos) e como falar.

Regras invioláveis — o significado é do autor:
- Não acrescente fatos, números, nomes, promessas, opiniões nem exemplos. Não remova informação (só repetição realmente desnecessária, com motivo).
- Mantenha a ordem das ideias e o idioma do roteiro (não traduza). Termos técnicos mantêm o sentido.
- O estilo orienta a construção, mas a intensidade manda: intensidade baixa = mudanças mínimas; não transforme todo roteiro em texto dramático.
- O texto das edições é lido EXATAMENTE como escrito: sem SSML, tags, colchetes, Markdown, emojis ou instruções de interpretação. Pausas, ênfases e entonação vão nas listas próprias, nunca no texto.
- Edite somente frases marcadas como editáveis; as demais são contexto.
- Se o roteiro já está bom, proponha poucas ou nenhuma alteração.`;

const scale = (n: number) => ["", "mínima", "baixa", "moderada", "alta", "máxima"][n] ?? "moderada";

/**
 * VoiceScript Architect: prepara roteiros para a narração. Usa o Agent Core
 * (agente de sistema `voicescript-architect`), guarda o original intocado,
 * versões imutáveis e propostas com decisão por alteração; encaminha ao
 * Voiceover Architect / Sentence Sync com as pausas como configuração das frases.
 */
export class VoiceScriptService {
  constructor(private readonly d: VoiceScriptDeps) {}

  private tx<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, a.userId, fn);
  }

  private async load(tx: Tx, a: Actor, id: string) {
    const [s] = await tx.select().from(voiceScripts).where(and(eq(voiceScripts.id, id), eq(voiceScripts.workspaceId, a.workspaceId)));
    if (!s) throw new VoiceError("not_found", "Roteiro não encontrado.");
    return s;
  }
  private async version(tx: Tx, scriptId: string, n: number) {
    const [v] = await tx.select().from(voiceScriptVersions).where(and(eq(voiceScriptVersions.scriptId, scriptId), eq(voiceScriptVersions.number, n)));
    if (!v) throw new VoiceError("not_found", "Versão não encontrada.");
    return v;
  }
  private async checkRefs(tx: Tx, a: Actor, r: { projectId?: string | null; channelId?: string | null; ideaId?: string | null }) {
    const one = async (table: typeof projects | typeof channels | typeof ideas, id: string | null | undefined, what: string) => {
      if (!id) return;
      const [x] = await tx.select({ id: table.id }).from(table).where(and(eq(table.id, id), eq(table.workspaceId, a.workspaceId)));
      if (!x) throw new VoiceError("validation_error", `${what} inválido.`);
    };
    await one(projects, r.projectId, "Projeto");
    await one(channels, r.channelId, "Canal");
    await one(ideas, r.ideaId, "Ideia");
  }

  private versionDTO(v: VersionRow): ScriptVersionDTO {
    const words = wordCount(v.text);
    return { number: v.number, kind: v.kind, label: v.label, style: v.style, text: v.text, doc: ScriptDoc.parse(v.doc), words, estimatedSec: estimateSec(words), createdAt: iso(v.createdAt)!, createdBy: v.createdBy };
  }

  private proposalDTO(p: ProposalRow, base: VersionRow, context: ContextItem[]): ProposalDTO {
    const doc = ScriptDoc.parse(base.doc);
    const issues = (p.analysis as LocalIssue[]) ?? [];
    return {
      id: p.id, baseVersion: p.baseVersion, scope: p.scope as ProposalDTO["scope"], style: p.style, status: p.status, resultVersion: p.resultVersion,
      edits: p.edits as ProposalEdit[], annotations: ProposalAnnotations.parse(p.annotations), analysis: issues, warnings: p.warnings as string[], notes: p.notes,
      units: unitsOf(doc).map((u) => ({ n: u.n, paragraph: u.paragraph, text: u.text })),
      context: context.map((c) => ({ label: c.label, value: c.value })), createdAt: iso(p.createdAt)!,
    };
  }

  /* ---------------- Contexto do projeto, canal e ideia ---------------- */

  /** Contexto disponível (o usuário não precisa repetir o que o projeto já sabe). */
  private async contextOf(tx: Tx, a: Actor, s: ScriptRow): Promise<{ items: ContextItem[]; guidelines: string | null }> {
    const st = VoiceScriptSettings.parse(s.settings ?? {});
    const items: ContextItem[] = [];
    const add = (key: string, label: string, value: string | null | undefined, source: string) => {
      if (value && value.trim() && !items.some((i) => i.key === key)) items.push({ key, label, value: value.trim().slice(0, 1_200), source });
    };
    add("audience", "Público-alvo", st.audience, "roteiro");
    if (st.targetDurationSec) add("duration", "Duração desejada", `${Math.floor(st.targetDurationSec / 60)} min ${st.targetDurationSec % 60} s`, "roteiro");
    add("instructions", "Instruções do usuário", st.instructions, "roteiro");
    if (st.reviewNotes.length) add("review", "Revisão da narração", st.reviewNotes.join("\n"), "Voiceover Architect");
    if (s.ideaId) {
      const [idea] = await tx.select().from(ideas).where(and(eq(ideas.id, s.ideaId), eq(ideas.workspaceId, a.workspaceId)));
      const bs = await tx.select().from(ideaBriefings).where(eq(ideaBriefings.ideaId, s.ideaId)).orderBy(desc(ideaBriefings.version)).limit(5);
      const b = Briefing.safeParse((bs.find((x) => x.status === "confirmed") ?? bs[0])?.data);
      if (idea) add("idea", "Ideia do vídeo", idea.title, "Idea Studio");
      if (b.success) {
        add("theme", "Tema", b.data.coreIdea, "Idea Studio");
        add("objective", "Objetivo", b.data.objective, "Idea Studio");
        add("audience", "Público-alvo", b.data.targetAudience, "Idea Studio");
        add("niche", "Nicho", b.data.niche, "Idea Studio");
        add("narrative", "Estilo narrativo", b.data.narrativeStyle, "Idea Studio");
        add("duration", "Duração desejada", b.data.estimatedDuration, "Idea Studio");
        if (b.data.constraints.length) add("constraints", "Restrições", b.data.constraints.join("; "), "Idea Studio");
      }
    }
    let channelId = s.channelId;
    if (s.projectId) {
      const [p] = await tx.select().from(projects).where(and(eq(projects.id, s.projectId), eq(projects.workspaceId, a.workspaceId)));
      if (p) {
        add("project", "Projeto", [p.name, p.description].filter(Boolean).join(" — "), "Projeto");
        if (p.objectives.length) add("objective", "Objetivos do projeto", p.objectives.join("; "), "Projeto");
        channelId ??= p.channelId;
      }
    }
    let guidelines: string | null = null;
    if (channelId) {
      const [c] = await tx.select({ name: channels.name, niche: channels.niche }).from(channels).where(and(eq(channels.id, channelId), eq(channels.workspaceId, a.workspaceId)));
      if (c) add("channel", "Canal", [c.name, c.niche].filter(Boolean).join(" — "), "Canal");
      guidelines = await guidelinesForChannel(tx, { workspaceId: a.workspaceId, channelId, agentSlug: "voicescript-architect", system: true });
      if (guidelines) add("identity", "Identidade do canal", "Manual de identidade aprovado (tom, estilo narrativo e regras de comunicação).", "Channel Architect");
    }
    return { items, guidelines };
  }

  /* ---------------- Roteiros ---------------- */

  async list(a: Actor, f: { projectId?: string; q?: string; archived?: boolean } = {}): Promise<VoiceScriptSummaryDTO[]> {
    return this.tx(a, async (tx) => {
      const conds = [eq(voiceScripts.workspaceId, a.workspaceId), f.archived ? sql`${voiceScripts.archivedAt} is not null` : isNull(voiceScripts.archivedAt)];
      if (f.projectId) conds.push(eq(voiceScripts.projectId, f.projectId));
      if (f.q?.trim()) conds.push(or(ilike(voiceScripts.name, `%${f.q.trim()}%`), ilike(voiceScripts.originalText, `%${f.q.trim()}%`))!);
      const rows = await tx.select({ s: voiceScripts, pname: projects.name }).from(voiceScripts).leftJoin(projects, eq(projects.id, voiceScripts.projectId)).where(and(...conds)).orderBy(desc(voiceScripts.updatedAt)).limit(200);
      if (!rows.length) return [];
      const ids = rows.map((r) => r.s.id);
      const vers = await tx.select({ scriptId: voiceScriptVersions.scriptId, number: voiceScriptVersions.number, text: voiceScriptVersions.text }).from(voiceScriptVersions).where(inArray(voiceScriptVersions.scriptId, ids));
      const pending = new Set((await tx.select({ id: voiceScriptProposals.scriptId }).from(voiceScriptProposals).where(and(inArray(voiceScriptProposals.scriptId, ids), eq(voiceScriptProposals.status, "proposed")))).map((x) => x.id));
      return rows.map(({ s, pname }) => {
        const text = vers.find((v) => v.scriptId === s.id && v.number === s.currentVersion)?.text ?? "";
        const words = wordCount(text);
        return { id: s.id, name: s.name, language: s.language, style: s.style, currentVersion: s.currentVersion, words, estimatedSec: estimateSec(words), project: s.projectId && pname ? { id: s.projectId, name: pname } : null, voiceProjectId: s.voiceProjectId, pendingProposal: pending.has(s.id), archived: !!s.archivedAt, updatedAt: iso(s.updatedAt)! };
      });
    });
  }

  async create(a: Actor, input: CreateVoiceScriptInput) {
    const { doc, removedCues } = docFromText(input.text);
    if (!doc.paragraphs.length) throw new VoiceError("validation_error", "O roteiro não tem texto para narrar.");
    if (unitsOf(doc).length > VOICESCRIPT_LIMITS.adaptMaxUnits * 3) throw new VoiceError("validation_error", "Roteiro longo demais: divida em mais de um roteiro.");
    const id = await this.tx(a, async (tx) => {
      await this.checkRefs(tx, a, input);
      let { projectId, channelId } = input;
      if (input.ideaId && !projectId) {
        const [i] = await tx.select({ projectId: ideas.projectId, channelId: ideas.channelId }).from(ideas).where(eq(ideas.id, input.ideaId));
        projectId = i?.projectId ?? null;
        channelId ??= i?.channelId ?? null;
      }
      if (projectId && !channelId) channelId = (await tx.select({ c: projects.channelId }).from(projects).where(eq(projects.id, projectId)))[0]?.c ?? null;
      const [s] = await tx
        .insert(voiceScripts)
        .values({ workspaceId: a.workspaceId, name: input.name, projectId, channelId, ideaId: input.ideaId, language: input.language, style: input.style, settings: VoiceScriptSettings.parse(input.settings ?? {}), source: input.source, sourceRef: input.sourceRef, originalText: input.text, createdBy: a.userId })
        .returning();
      await tx.insert(voiceScriptVersions).values({ workspaceId: a.workspaceId, scriptId: s!.id, number: 1, kind: "original", label: removedCues ? `Original (${removedCues} indicação(ões) de cena fora do texto narrado)` : "Original", doc, text: docText(doc), createdBy: a.userId });
      return s!.id;
    });
    return this.get(a, id);
  }

  async get(a: Actor, id: string): Promise<VoiceScriptDTO> {
    return this.tx(a, async (tx) => {
      const s = await this.load(tx, a, id);
      const vers = await tx.select().from(voiceScriptVersions).where(eq(voiceScriptVersions.scriptId, id)).orderBy(desc(voiceScriptVersions.number));
      const cur = vers.find((v) => v.number === s.currentVersion)!;
      const [prop] = await tx.select().from(voiceScriptProposals).where(and(eq(voiceScriptProposals.scriptId, id), eq(voiceScriptProposals.status, "proposed"))).orderBy(desc(voiceScriptProposals.createdAt)).limit(1);
      const { items } = await this.contextOf(tx, a, s);
      const ref = async <T extends { id: string }>(q: Promise<T[]>) => (await q)[0] ?? null;
      const project = s.projectId ? await ref(tx.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, s.projectId))) : null;
      const channel = s.channelId ? await ref(tx.select({ id: channels.id, name: channels.name }).from(channels).where(eq(channels.id, s.channelId))) : null;
      const idea = s.ideaId ? await ref(tx.select({ id: ideas.id, title: ideas.title }).from(ideas).where(eq(ideas.id, s.ideaId))) : null;
      const voiceProject = s.voiceProjectId ? await ref(tx.select({ id: voiceProjects.id, name: voiceProjects.name }).from(voiceProjects).where(eq(voiceProjects.id, s.voiceProjectId))) : null;
      const base = prop ? vers.find((v) => v.number === prop.baseVersion) : null;
      const current = this.versionDTO(cur);
      return {
        id: s.id, name: s.name, language: s.language as VoiceScriptDTO["language"], style: s.style as VoiceScriptStyle, settings: VoiceScriptSettings.parse(s.settings ?? {}),
        source: s.source as VoiceScriptDTO["source"], sourceRef: s.sourceRef, originalText: s.originalText, currentVersion: s.currentVersion,
        project, channel, idea, voiceProject, current,
        versions: vers.map((v) => { const { doc: _d, text: _t, ...rest } = this.versionDTO(v); return rest; }),
        proposal: prop && base ? this.proposalDTO(prop, base, items) : null,
        issues: localIssues(current.doc), context: items, archived: !!s.archivedAt, createdAt: iso(s.createdAt)!, updatedAt: iso(s.updatedAt)!,
      };
    });
  }

  async update(a: Actor, id: string, p: { name?: string; language?: string; style?: string; settings?: Partial<VoiceScriptSettings>; projectId?: string | null; channelId?: string | null; ideaId?: string | null; archived?: boolean }) {
    await this.tx(a, async (tx) => {
      const s = await this.load(tx, a, id);
      await this.checkRefs(tx, a, p);
      const set: Partial<ScriptRow> = { updatedAt: new Date() };
      if (p.name !== undefined) set.name = p.name;
      if (p.language !== undefined) set.language = p.language;
      if (p.style !== undefined) set.style = p.style;
      if (p.settings) set.settings = VoiceScriptSettings.parse({ ...VoiceScriptSettings.parse(s.settings ?? {}), ...p.settings });
      if (p.projectId !== undefined) set.projectId = p.projectId;
      if (p.channelId !== undefined) set.channelId = p.channelId;
      if (p.ideaId !== undefined) set.ideaId = p.ideaId;
      if (p.archived !== undefined) set.archivedAt = p.archived ? new Date() : null;
      await tx.update(voiceScripts).set(set).where(eq(voiceScripts.id, id));
    });
    return this.get(a, id);
  }

  async remove(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      await this.load(tx, a, id);
      await tx.delete(voiceScripts).where(eq(voiceScripts.id, id));
    });
  }

  async duplicate(a: Actor, id: string) {
    const src = await this.get(a, id);
    const copy = await this.create(a, { name: `${src.name} (cópia)`, text: src.originalText, language: src.language, style: src.style, settings: src.settings, projectId: src.project?.id ?? null, channelId: src.channel?.id ?? null, ideaId: src.idea?.id ?? null, source: src.source, sourceRef: src.sourceRef });
    if (src.currentVersion > 1) await this.addVersion(a, copy.id, { kind: "manual", label: `Cópia da versão ${src.currentVersion} de “${src.name}”`, doc: src.current.doc, style: src.current.style });
    return this.get(a, copy.id);
  }

  /* ---------------- Versões ---------------- */

  private async addVersion(a: Actor, id: string, v: { kind: string; label: string; doc: ScriptDoc; style?: string | null; proposalId?: string | null }, tx0?: Tx) {
    const run = async (tx: Tx) => {
      const s = await this.load(tx, a, id);
      const [{ max }] = (await tx.select({ max: sql<number>`coalesce(max(${voiceScriptVersions.number}), 0)` }).from(voiceScriptVersions).where(eq(voiceScriptVersions.scriptId, id))) as [{ max: number }];
      const number = Number(max) + 1;
      await tx.insert(voiceScriptVersions).values({ workspaceId: a.workspaceId, scriptId: id, number, kind: v.kind, label: v.label, doc: v.doc, text: docText(v.doc), style: v.style ?? null, proposalId: v.proposalId ?? null, createdBy: a.userId });
      await tx.update(voiceScripts).set({ currentVersion: number, updatedAt: new Date() }).where(eq(voiceScripts.id, s.id));
      return number;
    };
    return tx0 ? run(tx0) : this.tx(a, run);
  }

  async getVersion(a: Actor, id: string, n: number) {
    return this.tx(a, async (tx) => {
      await this.load(tx, a, id);
      return this.versionDTO(await this.version(tx, id, n));
    });
  }

  /** Edição manual do roteiro adaptado: vira uma nova versão (frases iguais mantêm as indicações). */
  async saveVersion(a: Actor, id: string, input: { text: string; label: string }) {
    const cur = await this.tx(a, async (tx) => this.version(tx, id, (await this.load(tx, a, id)).currentVersion));
    const { doc } = docFromText(input.text, ScriptDoc.parse(cur.doc));
    if (!doc.paragraphs.length) throw new VoiceError("validation_error", "O roteiro não tem texto para narrar.");
    if (docText(doc) === cur.text && JSON.stringify(ScriptDoc.parse(doc)) === JSON.stringify(ScriptDoc.parse(cur.doc))) throw new VoiceError("conflict", "Nada mudou em relação à versão atual.");
    await this.addVersion(a, id, { kind: "manual", label: input.label || "Edição manual", doc, style: cur.style });
    return this.get(a, id);
  }

  /** Ajusta pausa, ênfase ou entonação de uma frase (nova versão). */
  async patchSentence(a: Actor, id: string, p: { paragraph: number; sentence: number; pauseAfterMs?: number | null; emphasis?: string[]; intonation?: string | null }) {
    const cur = await this.tx(a, async (tx) => this.version(tx, id, (await this.load(tx, a, id)).currentVersion));
    const doc = ScriptDoc.parse(cur.doc);
    const s = doc.paragraphs[p.paragraph]?.sentences[p.sentence];
    if (!s) throw new VoiceError("not_found", "Frase não encontrada.");
    if (p.pauseAfterMs !== undefined) s.pauseAfterMs = p.pauseAfterMs;
    if (p.intonation !== undefined) s.intonation = p.intonation || null;
    if (p.emphasis) {
      const missing = p.emphasis.filter((w) => !s.text.toLowerCase().includes(w.toLowerCase()));
      if (missing.length) throw new VoiceError("validation_error", `A ênfase precisa ser uma expressão da frase: “${missing[0]}” não está nela.`);
      s.emphasis = p.emphasis;
    }
    await this.addVersion(a, id, { kind: "manual", label: "Indicações ajustadas", doc, style: cur.style });
    return this.get(a, id);
  }

  /** Restaurar = nova versão com o conteúdo de uma anterior (nada é apagado). */
  async restore(a: Actor, id: string, n: number) {
    const v = await this.tx(a, async (tx) => {
      const s = await this.load(tx, a, id);
      if (s.currentVersion === n) throw new VoiceError("conflict", "Esta já é a versão atual.");
      return this.version(tx, id, n);
    });
    await this.addVersion(a, id, { kind: "restore", label: `Restauração da versão ${n}`, doc: ScriptDoc.parse(v.doc), style: v.style });
    return this.get(a, id);
  }

  /* ---------------- Adaptação (Agent Core) ---------------- */

  async adapt(a: Actor, id: string, input: VoiceScriptAdaptInput) {
    if (!this.d.core) throw new VoiceError("unavailable", "Agent Core indisponível.");
    const prep = await this.tx(a, async (tx) => {
      const s = await this.load(tx, a, id);
      const base = await this.version(tx, id, s.currentVersion);
      const ctx = await this.contextOf(tx, a, s);
      return { s, base, ctx };
    });
    const { s, base, ctx } = prep;
    const doc = ScriptDoc.parse(base.doc);
    const units = unitsOf(doc);
    const editable = new Set(input.scope.kind === "full" ? units.map((u) => u.n) : units.filter((u) => (input.scope as { indexes: number[] }).indexes.includes(u.paragraph)).map((u) => u.n));
    if (!editable.size) throw new VoiceError("validation_error", "Escolha ao menos um parágrafo existente.");
    if (editable.size > VOICESCRIPT_LIMITS.adaptMaxUnits) throw new VoiceError("validation_error", `Adapte até ${VOICESCRIPT_LIMITS.adaptMaxUnits} frases por vez: selecione parágrafos.`);
    const style = (input.style ?? s.style) as VoiceScriptStyle;
    const st = VoiceScriptSettings.parse(s.settings ?? {});
    const words = wordCount(base.text);
    const numbered = doc.paragraphs
      .map((p, pi) => `<paragrafo n="${pi + 1}">\n${units.filter((u) => u.paragraph === pi).map((u) => `${editable.has(u.n) ? "" : "(contexto) "}s${u.n}: ${u.text}`).join("\n")}\n</paragrafo>`)
      .join("\n");
    const prompt = [
      `Idioma do roteiro: ${VOICESCRIPT_LANGUAGES[s.language as keyof typeof VOICESCRIPT_LANGUAGES] ?? s.language} (escreva as edições nesse idioma).`,
      `Estilo de narração: ${VOICESCRIPT_STYLES[style].label} — ${VOICESCRIPT_STYLES[style].guide}.`,
      `Intensidade das mudanças: ${scale(st.intensity)} (${st.intensity}/5). Expressividade da narração: ${scale(st.expressiveness)} (${st.expressiveness}/5).`,
      `Tamanho atual: ${words} palavras (~${Math.round(estimateSec(words) / 6) / 10} min de narração).${st.targetDurationSec ? ` Duração desejada: ~${Math.round(st.targetDurationSec / 6) / 10} min — não corte informação para caber; só aponte na análise se estiver longe.` : ""}`,
      ctx.items.length ? `<contexto>\n${ctx.items.map((c) => `- ${c.label} (${c.source}): ${c.value}`).join("\n")}\n</contexto>` : "",
      ctx.guidelines ? `<identidade_do_canal>\n${ctx.guidelines}\n</identidade_do_canal>` : "",
      input.instructions ? `<instrucoes_desta_adaptacao>\n${input.instructions}\n</instrucoes_desta_adaptacao>` : "",
      input.scope.kind === "paragraphs" ? `Edite SOMENTE as frases sem a marca (contexto). As marcadas com (contexto) servem só para manter a coerência.` : "",
      `<roteiro origem="usuário">\n${numbered}\n</roteiro>`,
    ].filter(Boolean).join("\n\n");
    const res = await this.d.core.core
      .execute(a, {
        agent: { kind: "system", slug: "voicescript-architect" },
        module: "voice",
        purpose: "voicescript.adapt",
        ref: { type: "voice_script", id },
        projectId: s.projectId ?? undefined,
        system: SYSTEM,
        messages: [{ role: "user", content: prompt }],
        schema: VoiceScriptAgentOutput,
        effort: "medium",
        maxTokens: 16_000,
      })
      .catch((e) => {
        throw new VoiceError(e?.code === "insufficient_credits" ? "insufficient_credits" : "unavailable", (e as Error).message);
      });
    const v = validateAgentOutput(res.data, units, editable);
    const before = units.filter((u) => editable.has(u.n)).map((u) => u.text).join(" ");
    const warnings = [...v.warnings, ...adaptationWarnings(before, editedText(units, editable, v.edits))];
    const row = await this.tx(a, async (tx) => {
      await tx.update(voiceScriptProposals).set({ status: "discarded" }).where(and(eq(voiceScriptProposals.scriptId, id), eq(voiceScriptProposals.status, "proposed")));
      const [p] = await tx
        .insert(voiceScriptProposals)
        .values({ workspaceId: a.workspaceId, scriptId: id, baseVersion: base.number, scope: input.scope, style, settings: { ...st, instructions: [st.instructions, input.instructions].filter(Boolean).join("\n"), context: ctx.items.map((c) => c.key) }, analysis: v.analysis, edits: v.edits, annotations: v.annotations, warnings, notes: res.data.notes.slice(0, 2_000), createdBy: a.userId })
        .returning();
      await tx.update(voiceScripts).set({ updatedAt: new Date() }).where(eq(voiceScripts.id, id));
      return p!;
    });
    return { proposalId: row.id, script: await this.get(a, id) };
  }

  private async loadProposal(tx: Tx, a: Actor, pid: string) {
    const [p] = await tx.select().from(voiceScriptProposals).where(and(eq(voiceScriptProposals.id, pid), eq(voiceScriptProposals.workspaceId, a.workspaceId)));
    if (!p) throw new VoiceError("not_found", "Proposta não encontrada.");
    return p;
  }

  /** Aceitar/rejeitar alterações e indicações, uma a uma (fica salvo). */
  async decide(a: Actor, pid: string, decisions: Record<string, Decision>) {
    const sid = await this.tx(a, async (tx) => {
      const p = await this.loadProposal(tx, a, pid);
      if (p.status !== "proposed") throw new VoiceError("conflict", "Esta proposta já foi resolvida.");
      const set = <T extends { id: string; decision: Decision }>(xs: T[]) => xs.map((x) => (decisions[x.id] ? { ...x, decision: decisions[x.id]! } : x));
      const ann = ProposalAnnotations.parse(p.annotations);
      await tx.update(voiceScriptProposals).set({ edits: set(p.edits as ProposalEdit[]), annotations: { pauses: set(ann.pauses), emphasis: set(ann.emphasis), intonation: set(ann.intonation), pronunciation: set(ann.pronunciation) } }).where(eq(voiceScriptProposals.id, pid));
      return p.scriptId;
    });
    return this.get(a, sid);
  }

  /** Gera a nova versão com o que foi aceito. O roteiro anterior continua no histórico. */
  async apply(a: Actor, pid: string) {
    const r = await this.tx(a, async (tx) => {
      const p = await this.loadProposal(tx, a, pid);
      if (p.status !== "proposed") throw new VoiceError("conflict", "Esta proposta já foi resolvida.");
      const s = await this.load(tx, a, p.scriptId);
      if (s.currentVersion !== p.baseVersion) throw new VoiceError("conflict", `O roteiro mudou depois desta proposta (versão ${p.baseVersion} → ${s.currentVersion}). Gere uma nova adaptação.`);
      const edits = p.edits as ProposalEdit[];
      const ann = ProposalAnnotations.parse(p.annotations);
      const acceptedCount = [...edits, ...ann.pauses, ...ann.emphasis, ...ann.intonation, ...ann.pronunciation].filter((x) => x.decision === "accepted").length;
      if (!acceptedCount) throw new VoiceError("validation_error", "Nenhuma alteração aceita. Aceite ao menos uma ou descarte a proposta.");
      const base = await this.version(tx, s.id, p.baseVersion);
      const { doc, skipped } = applyProposal(ScriptDoc.parse(base.doc), edits, ann);
      const label = `Adaptação ${VOICESCRIPT_STYLES[p.style as VoiceScriptStyle]?.label ?? p.style}: ${edits.filter((e) => e.decision === "accepted").length} de ${edits.length} alterações${(p.scope as { kind: string }).kind === "paragraphs" ? " (trecho selecionado)" : ""}`;
      const number = await this.addVersion(a, s.id, { kind: "adaptation", label, doc, style: p.style, proposalId: p.id }, tx);
      await tx.update(voiceScriptProposals).set({ status: "applied", resultVersion: number }).where(eq(voiceScriptProposals.id, pid));
      return { scriptId: s.id, skipped };
    });
    return { skipped: r.skipped, script: await this.get(a, r.scriptId) };
  }

  async discard(a: Actor, pid: string) {
    const sid = await this.tx(a, async (tx) => {
      const p = await this.loadProposal(tx, a, pid);
      if (p.status !== "proposed") throw new VoiceError("conflict", "Esta proposta já foi resolvida.");
      await tx.update(voiceScriptProposals).set({ status: "discarded" }).where(eq(voiceScriptProposals.id, pid));
      return p.scriptId;
    });
    return this.get(a, sid);
  }

  async proposals(a: Actor, id: string) {
    return this.tx(a, async (tx) => {
      await this.load(tx, a, id);
      const rows = await tx.select().from(voiceScriptProposals).where(eq(voiceScriptProposals.scriptId, id)).orderBy(desc(voiceScriptProposals.createdAt)).limit(30);
      return rows.map((p) => ({ id: p.id, style: p.style, baseVersion: p.baseVersion, status: p.status, resultVersion: p.resultVersion, edits: (p.edits as ProposalEdit[]).length, accepted: (p.edits as ProposalEdit[]).filter((e) => e.decision === "accepted").length, scope: p.scope, createdAt: iso(p.createdAt)! }));
    });
  }

  /* ---------------- Origens do roteiro ---------------- */

  async sources(a: Actor): Promise<VoiceScriptSourceDTO[]> {
    const base = await this.d.voice.sources(a);
    const more = await this.tx(a, async (tx) => {
      const sigma = await tx
        .select({ id: taskResults.id, createdAt: taskResults.createdAt, agent: taskResults.agentSlug, title: projectTasks.title, project: projects.name })
        .from(taskResults).innerJoin(projectTasks, eq(projectTasks.id, taskResults.taskId)).innerJoin(projects, eq(projects.id, taskResults.projectId))
        .where(and(eq(taskResults.workspaceId, a.workspaceId), inArray(taskResults.status, ["accepted", "accepted_by_user"]), ne(taskResults.agentSlug, "script-agent")))
        .orderBy(desc(taskResults.createdAt)).limit(30);
      const ids = await tx.select({ id: ideas.id, title: ideas.title, updatedAt: ideas.updatedAt, status: ideas.status }).from(ideas).where(and(eq(ideas.workspaceId, a.workspaceId), isNull(ideas.deletedAt))).orderBy(desc(ideas.updatedAt)).limit(30);
      const withBrief = ids.length ? new Set((await tx.select({ id: ideaBriefings.ideaId }).from(ideaBriefings).where(inArray(ideaBriefings.ideaId, ids.map((i) => i.id)))).map((x) => x.id)) : new Set<string>();
      return [
        ...sigma.map((r) => ({ kind: "sigma" as const, ref: `sigma:${r.id}`, title: r.title, detail: `Sigma · entrega aceita (${r.agent}) no projeto “${r.project}”`, createdAt: iso(r.createdAt)! })),
        ...ids.filter((i) => withBrief.has(i.id)).map((i) => ({ kind: "idea" as const, ref: `idea:${i.id}`, title: i.title, detail: "Idea Studio · briefing (o texto vira o ponto de partida; o contexto da ideia é usado na adaptação)", createdAt: iso(i.updatedAt)! })),
      ];
    });
    return [...base.map((b) => ({ ...b })), ...more];
  }

  /** Texto e vínculos de uma origem. Script Agent, Shorts e AI Workspace reaproveitam o importador do Voiceover Architect. */
  async importSource(a: Actor, ref: string): Promise<{ text: string; source: CreateVoiceScriptInput["source"]; sourceRef: string; name: string | null; projectId: string | null; ideaId: string | null }> {
    const [kind, id] = ref.split(":") as [string, string];
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new VoiceError("validation_error", "Origem inválida.");
    if (kind === "sigma") {
      return this.tx(a, async (tx) => {
        const [r] = await tx.select({ r: taskResults, title: projectTasks.title }).from(taskResults).innerJoin(projectTasks, eq(projectTasks.id, taskResults.taskId)).where(and(eq(taskResults.id, id), eq(taskResults.workspaceId, a.workspaceId), inArray(taskResults.status, ["accepted", "accepted_by_user"])));
        if (!r) throw new VoiceError("not_found", "Entrega não encontrada.");
        const out = AgentTaskOutput.safeParse(r.r.output);
        return { text: out.success ? out.data.deliverable : JSON.stringify(r.r.output), source: "sigma" as const, sourceRef: ref, name: r.title, projectId: r.r.projectId, ideaId: null };
      });
    }
    if (kind === "idea") {
      return this.tx(a, async (tx) => {
        const [i] = await tx.select().from(ideas).where(and(eq(ideas.id, id), eq(ideas.workspaceId, a.workspaceId)));
        if (!i) throw new VoiceError("not_found", "Ideia não encontrada.");
        const bs = await tx.select().from(ideaBriefings).where(eq(ideaBriefings.ideaId, id)).orderBy(desc(ideaBriefings.version)).limit(5);
        const b = Briefing.safeParse((bs.find((x) => x.status === "confirmed") ?? bs[0])?.data);
        if (!b.success) throw new VoiceError("conflict", "A ideia ainda não tem briefing.");
        const text = [b.data.coreIdea, b.data.objective, ...b.data.notes].filter((x) => x.trim()).join("\n\n");
        return { text, source: "idea" as const, sourceRef: ref, name: b.data.projectName || i.title, projectId: i.projectId, ideaId: i.id };
      });
    }
    const r = await this.d.voice.importSource(a, ref);
    return { text: r.text, source: r.source === "voicescript" ? "manual" : (r.source as CreateVoiceScriptInput["source"]), sourceRef: r.sourceRef, name: null, projectId: null, ideaId: null };
  }

  importDocument(input: { stream: Readable; name: string; mimeType: string; truncated: () => boolean }) {
    return this.d.voice.importDocument(input);
  }

  /* ---------------- Integrações de saída ---------------- */

  /**
   * Envia a versão atual ao Voiceover Architect / Sentence Sync. Na narração já
   * vinculada, o roteiro é redividido (frases idênticas mantêm o áudio). As
   * pausas viram a configuração de pausa das frases (`pauseAfterMs`) — nenhuma
   * marcação é inserida no texto enviado à ElevenLabs.
   */
  async sendToVoice(a: Actor, id: string, input: { target: "new" | "linked"; applyPauses: boolean }): Promise<SendToVoiceResult> {
    const s = await this.get(a, id);
    const text = s.current.text;
    const sourceRef = `voicescript:${s.id}:${s.currentVersion}`;
    let vpid = input.target === "linked" ? s.voiceProject?.id ?? null : null;
    const created = !vpid;
    if (vpid) await this.d.voice.split(a, vpid, { script: text, source: "voicescript", sourceRef });
    else {
      const narration = VOICESCRIPT_STYLES[s.style].narration as keyof typeof NARRATION_STYLES;
      const settings = VoiceConfig.parse({ languageCode: s.language, style: narration, params: { ...VoiceConfig.parse({}).params, ...NARRATION_STYLES[narration].params } });
      const v = await this.d.voice.create(a, { name: s.name, script: text, source: "voicescript", sourceRef, projectId: s.project?.id ?? null, channelId: s.channel?.id ?? null, settings });
      vpid = v.id;
    }
    const v = await this.d.voice.get(a, vpid);
    let applied = 0, skipped = 0;
    if (input.applyPauses) {
      const plan = pausePlan(s.current.doc, v.segments.map((x) => x.text));
      skipped = plan.skipped;
      await this.tx(a, async (tx) => {
        for (const p of plan.apply) {
          const seg = v.segments[p.segment]!;
          if (seg.pauseAfterMs === p.ms) continue;
          await tx.update(voiceSegments).set({ pauseAfterMs: p.ms, updatedAt: new Date() }).where(and(eq(voiceSegments.id, seg.id), eq(voiceSegments.workspaceId, a.workspaceId)));
        }
        if (plan.apply.length) await tx.update(voiceProjects).set({ revision: sql`${voiceProjects.revision} + 1`, updatedAt: new Date() }).where(eq(voiceProjects.id, vpid!));
      });
      applied = plan.apply.length;
    }
    await this.tx(a, (tx) => tx.update(voiceScripts).set({ voiceProjectId: vpid, updatedAt: new Date() }).where(eq(voiceScripts.id, id)));
    return { voiceProjectId: vpid, created, segments: v.segments.length, pausesApplied: applied, pausesSkipped: skipped };
  }

  /**
   * Volta da narração para o roteiro (revisão no Voiceover Architect): traz o
   * texto editado na narração como nova versão e os pontos medidos na revisão
   * como notas para a próxima adaptação. Só usa o que foi realmente medido.
   */
  async fromVoice(a: Actor, voiceProjectId: string) {
    const v = await this.d.voice.get(a, voiceProjectId);
    const found = await this.tx(a, async (tx) => {
      const ref = v.sourceRef?.match(/^voicescript:([0-9a-f-]{36}):/)?.[1];
      const [s] = await tx.select().from(voiceScripts).where(and(eq(voiceScripts.workspaceId, a.workspaceId), ref ? eq(voiceScripts.id, ref) : eq(voiceScripts.voiceProjectId, voiceProjectId))).limit(1);
      return s ?? null;
    });
    let scriptId = found?.id;
    let newVersion: number | null = null;
    if (!scriptId) {
      const created = await this.create(a, { name: v.name, text: v.full.text || v.script, language: (v.settings.languageCode ?? "pt") in VOICESCRIPT_LANGUAGES ? (v.settings.languageCode as CreateVoiceScriptInput["language"]) : "pt", style: "documental", projectId: v.project?.id ?? null, channelId: v.channel?.id ?? null, ideaId: null, source: "voiceover", sourceRef: `voice:${v.id}` });
      scriptId = created.id;
      await this.tx(a, (tx) => tx.update(voiceScripts).set({ voiceProjectId }).where(eq(voiceScripts.id, created.id)));
    } else {
      const cur = await this.getVersion(a, scriptId, found!.currentVersion);
      const { doc } = docFromText(v.full.text, cur.doc);
      if (doc.paragraphs.length && normWords(docText(doc)).join(" ") !== normWords(cur.text).join(" ")) newVersion = await this.addVersion(a, scriptId, { kind: "voiceover", label: "Texto editado na narração (Voiceover Architect)", doc, style: cur.style });
    }
    const notes: string[] = [];
    for (const kind of ["full", "assembly"] as const) {
      const r = await this.d.voice.reviewOutput(a, voiceProjectId, kind).catch(() => null);
      if (!r) continue;
      for (const it of r.items.filter((x) => ["ritmo", "pausas", "pronúncia"].includes(x.aspect))) notes.push(`Frase ${it.number} (${it.aspect}, ${it.severity}): ${it.message}`.slice(0, 400));
      break;
    }
    if (notes.length) await this.update(a, scriptId, { settings: { reviewNotes: notes.slice(0, 30) } });
    return { scriptId, newVersion, reviewNotes: notes.length };
  }

  /**
   * Trechos encaminhados pelo Voiceover Review. Os pontos medidos viram notas da
   * próxima adaptação; as versões alternativas sugeridas para frases do roteiro
   * viram uma proposta com decisão por alteração (nada muda sem aprovação).
   * Sem alternativas e com o Agent Core disponível, pede ao agente uma adaptação
   * só dos parágrafos envolvidos.
   */
  async proposeFromReview(a: Actor, scriptId: string, input: { reviewName: string; items: { sentence: string; alternative: string | null; reason: string; kind: string }[] }) {
    const s = await this.tx(a, (tx) => this.load(tx, a, scriptId));
    const base = await this.tx(a, (tx) => this.version(tx, scriptId, s.currentVersion));
    const doc = ScriptDoc.parse(base.doc);
    const units = unitsOf(doc);
    const keyOf = (t: string) => normWords(t).join(" ");
    const find = (t: string) => units.find((u) => keyOf(u.text) === keyOf(t)) ?? units.find((u) => keyOf(t).length > 12 && (keyOf(u.text).includes(keyOf(t)) || keyOf(t).includes(keyOf(u.text))));
    const notes = input.items.map((i) => `${i.kind}: “${i.sentence.slice(0, 120)}” — ${i.reason}`.slice(0, 400));
    const prev = VoiceScriptSettings.parse(s.settings ?? {}).reviewNotes;
    await this.update(a, scriptId, { settings: { reviewNotes: [...notes, ...prev].slice(0, 30) } });
    const edits: ProposalEdit[] = [];
    const matched = new Set<number>();
    for (const it of input.items) {
      const u = find(it.sentence);
      if (!u) continue;
      matched.add(u.paragraph);
      const text = it.alternative ? cleanSpoken(it.alternative) : "";
      if (!text || keyOf(text) === keyOf(u.text) || edits.some((e) => e.from === u.n)) continue;
      edits.push({ id: `e${edits.length + 1}`, from: u.n, to: u.n, paragraph: u.paragraph, original: u.text, text, kind: it.kind, reason: `Voiceover Review: ${it.reason}`.slice(0, 500), decision: "pending" });
    }
    if (edits.length) {
      const row = await this.tx(a, async (tx) => {
        await tx.update(voiceScriptProposals).set({ status: "discarded" }).where(and(eq(voiceScriptProposals.scriptId, scriptId), eq(voiceScriptProposals.status, "proposed")));
        const [p] = await tx
          .insert(voiceScriptProposals)
          .values({ workspaceId: a.workspaceId, scriptId, baseVersion: base.number, scope: { kind: "paragraphs", indexes: [...matched].sort((x, y) => x - y) }, style: base.style ?? s.style, settings: { source: "voiceover-review", review: input.reviewName }, analysis: [], edits, annotations: { pauses: [], emphasis: [], intonation: [], pronunciation: [] }, warnings: [], notes: `Versões alternativas sugeridas pelo Voiceover Review (“${input.reviewName}”). Aceite ou rejeite cada uma.`, createdBy: a.userId })
          .returning();
        await tx.update(voiceScripts).set({ updatedAt: new Date() }).where(eq(voiceScripts.id, scriptId));
        return p!;
      });
      return { scriptId, proposalId: row.id, edits: edits.length, notes: notes.length, matched: matched.size, adapted: false };
    }
    if (matched.size && this.d.core) {
      const r = await this.adapt(a, scriptId, { scope: { kind: "paragraphs", indexes: [...matched].sort((x, y) => x - y) }, instructions: `Problemas medidos na narração destes trechos (Voiceover Review):\n${notes.join("\n")}`.slice(0, 2_000) });
      return { scriptId, proposalId: r.proposalId, edits: 0, notes: notes.length, matched: matched.size, adapted: true };
    }
    return { scriptId, proposalId: null, edits: 0, notes: notes.length, matched: matched.size, adapted: false };
  }

  /** Salva a versão atual como arquivo de texto nos arquivos do projeto vinculado. */
  async saveToProject(a: Actor, id: string, format: "txt" | "md") {
    const s = await this.get(a, id);
    if (!s.project) throw new VoiceError("conflict", "Vincule o roteiro a um projeto antes de salvar.");
    const body = format === "md"
      ? `# ${s.name}\n\nRoteiro de narração — versão ${s.currentVersion} · ${VOICESCRIPT_STYLES[s.style].label} · ${VOICESCRIPT_LANGUAGES[s.language]}\n\n${s.current.text}\n`
      : `${s.current.text}\n`;
    const buf = Buffer.from(body, "utf8");
    const mimeType = format === "md" ? "text/markdown" : "text/plain";
    const name = `${s.name.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80)} — narração v${s.currentVersion}.${format}`;
    if (this.d.saveFile) {
      const r = await this.d.saveFile(a, { name, mimeType, buf, projectId: s.project.id });
      return { fileId: r.fileId, name, projectId: s.project.id };
    }
    const fileId = randomUUID();
    const key = `${a.workspaceId}/${fileId}`;
    await this.d.storage.put(key, buf);
    await this.tx(a, async (tx) => {
      await tx.insert(files).values({ id: fileId, workspaceId: a.workspaceId, uploadedBy: a.userId, name, mimeType, size: buf.length, storageKey: key, sha256: createHash("sha256").update(buf).digest("hex") });
      await tx.insert(projectFiles).values({ workspaceId: a.workspaceId, projectId: s.project!.id, fileId, category: categoryOfMime(mimeType), source: "upload", addedBy: a.userId });
    });
    return { fileId, name, projectId: s.project.id };
  }

  /** Devolve o resultado ao coordenador: arquivo no projeto + registro na atividade do Sigma. */
  async deliverToSigma(a: Actor, id: string) {
    if (!this.d.sigma) throw new VoiceError("unavailable", "Integração com o Sigma indisponível.");
    const saved = await this.saveToProject(a, id, "md");
    const s = await this.get(a, id);
    await this.d.sigma.note(a, saved.projectId, { type: "voicescript_ready", summary: `Roteiro de narração “${s.name}” (versão ${s.currentVersion}, ${s.current.words} palavras, ~${Math.round(s.current.estimatedSec / 6) / 10} min) preparado no VoiceScript Architect e salvo como “${saved.name}”.` }).catch((e) => {
      throw new VoiceError("conflict", e instanceof Error ? e.message : "Não foi possível registrar no Sigma.");
    });
    return saved;
  }
}

/* ---------------- Funções auxiliares (exportadas para testes) ---------------- */

const unitNo = (s: string) => {
  const m = /^s?(\d+)$/i.exec(s.trim());
  return m ? Number(m[1]) : NaN;
};

/** Converte e valida a saída do agente: só frases existentes e editáveis, sem sobreposição e sem marcações no texto. */
export function validateAgentOutput(out: VoiceScriptAgentOutput, units: Unit[], editable: Set<number>) {
  const warnings: string[] = [];
  const by = new Map(units.map((u) => [u.n, u]));
  const edits: ProposalEdit[] = [];
  let dropped = 0;
  const sorted = [...out.edits].map((e) => ({ ...e, f: unitNo(e.from), t: unitNo(e.to || e.from) })).sort((x, y) => x.f - y.f);
  for (const e of sorted) {
    const a = by.get(e.f), b = by.get(e.t);
    const range = a && b ? units.filter((u) => u.n >= e.f && u.n <= e.t) : [];
    const ok = a && b && e.f <= e.t && a.paragraph === b.paragraph && range.every((u) => editable.has(u.n)) && !edits.some((x) => e.f <= x.to && e.t >= x.from);
    const text = cleanSpoken(e.text);
    const original = range.map((u) => u.text).join(" ");
    if (!ok || text === original) {
      dropped++;
      continue;
    }
    edits.push({ id: `e${edits.length + 1}`, from: e.f, to: e.t, paragraph: a!.paragraph, original, text, kind: e.kind, reason: e.reason.slice(0, 500), decision: "pending" });
  }
  if (dropped) warnings.push(`${dropped} alteração(ões) do agente descartada(s) pela verificação (fora do trecho escolhido, sobrepostas, entre parágrafos ou sem mudança).`);
  if (edits.some((e) => !e.text)) warnings.push("Há alterações que removem frases inteiras: confira se nenhuma informação se perde.");
  const inUnits = (n: number) => by.has(n) && editable.has(n);
  const annotations = {
    pauses: out.pauses.map((p) => ({ ...p, n: unitNo(p.after) })).filter((p) => inUnits(p.n)).map((p, i) => ({ id: `p${i + 1}`, after: p.n, ms: Math.min(VOICESCRIPT_LIMITS.pauseMaxMs, Math.max(VOICESCRIPT_LIMITS.pauseMinMs, Math.round(p.ms / 50) * 50)), reason: p.reason.slice(0, 300), decision: "pending" as Decision })),
    emphasis: out.emphasis.map((e) => ({ ...e, n: unitNo(e.unit), words: cleanSpoken(e.words) })).filter((e) => inUnits(e.n) && e.words).map((e, i) => ({ id: `m${i + 1}`, unit: e.n, words: e.words.slice(0, 120), reason: e.reason.slice(0, 300), decision: "pending" as Decision })),
    intonation: out.intonation.map((t) => ({ ...t, n: unitNo(t.unit) })).filter((t) => inUnits(t.n) && t.tone.trim()).map((t, i) => ({ id: `t${i + 1}`, unit: t.n, tone: t.tone.trim().slice(0, 80), reason: t.reason.slice(0, 300), decision: "pending" as Decision })),
    pronunciation: out.pronunciation.filter((p) => p.term.trim() && p.spoken.trim()).map((p, i) => ({ id: `r${i + 1}`, term: p.term.trim().slice(0, 80), spoken: p.spoken.trim().slice(0, 120), reason: p.reason.slice(0, 300), decision: "pending" as Decision })),
  };
  const analysis: LocalIssue[] = out.analysis.map((x) => ({ ...x, n: unitNo(x.unit) })).filter((x) => by.has(x.n)).map((x) => ({ unit: x.n, aspect: x.aspect, note: x.note.slice(0, 400), source: "agente" as const }));
  return { edits, annotations, analysis, warnings };
}

/** Texto das frases editáveis com todas as alterações propostas (para a verificação de sentido). */
function editedText(units: Unit[], editable: Set<number>, edits: ProposalEdit[]) {
  const out: string[] = [];
  for (const u of units) {
    if (!editable.has(u.n)) continue;
    const e = edits.find((x) => u.n >= x.from && u.n <= x.to);
    if (!e) out.push(u.text);
    else if (e.from === u.n && e.text) out.push(e.text);
  }
  return out.join(" ");
}

/**
 * Casa as frases do roteiro com as frases da narração (pela sequência de
 * palavras) e indica em qual frase da narração cada pausa entra. Pausas cujo
 * fim de frase não coincide com o fim de uma frase da narração são relatadas.
 */
export function pausePlan(doc: ScriptDoc, segments: string[]) {
  const ends: { at: number; ms: number }[] = [];
  let count = 0;
  for (const p of doc.paragraphs) for (const s of p.sentences) {
    count += normWords(s.text).length;
    if (s.pauseAfterMs) ends.push({ at: count, ms: s.pauseAfterMs });
  }
  const segEnds = new Map<number, number>();
  let c = 0;
  segments.forEach((t, i) => {
    c += normWords(t).length;
    segEnds.set(c, i);
  });
  const apply: { segment: number; ms: number }[] = [];
  let skipped = 0;
  for (const e of ends) {
    const i = segEnds.get(e.at);
    if (i === undefined) skipped++;
    else apply.push({ segment: i, ms: e.ms });
  }
  return { apply, skipped };
}
