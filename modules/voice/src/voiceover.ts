import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { creditsFor } from "@seo-master/billing";
import {
  ADAPT_STYLES, AdaptationOutput, VOICE_LIMITS, VoiceConfig,
  type AdaptationDTO, type CompareResultDTO, type ExportApproval, type LibraryAudioDTO, type PresetDTO, type ScriptSourceDTO, type VoiceProjectDTO, type VoiceReviewDTO,
} from "@seo-master/contracts";
import { agentConversations, agentMessages, files, projectFiles, projects, voiceAdaptations, voiceFullTakes, voiceJobs, voicePresets, voiceProjects, voiceSegments, voiceTakes, type Tx } from "@seo-master/db";
import { analyzeAudio, probeDuration } from "./audio";
import { VoiceError, VoiceService, audioHash, fullTextOf, iso, type Actor, type JobRow } from "./service";
import { normWords } from "./split";

const ADAPT_SYSTEM = `Você é o Voiceover Architect do SEO Master: adapta roteiros escritos para a NARRAÇÃO FALADA por voz sintética (ElevenLabs), para soar natural, não robótica.

Regras invioláveis — o significado não pode mudar:
- Não acrescente fatos, números, nomes, promessas, opiniões ou exemplos que não estejam no roteiro.
- Não remova informações nem altere a ordem das ideias. Não troque termos técnicos por outros de sentido diferente.
- Mantenha o idioma do roteiro.

O que você pode (e deve) fazer:
- Pontuação para a fala: vírgulas, pontos, reticências e travessões criam pausas naturais e ritmo.
- Dividir frases longas; juntar fragmentos; trocar construções escritas por equivalentes falados.
- Escrever por extenso números, valores, datas, siglas, símbolos e abreviações quando isso evitar erros de pronúncia (ex.: "R$ 2.500" → "dois mil e quinhentos reais"; "Sr." → "senhor").
- Transições curtas sem conteúdo novo ("Agora,", "Mas atenção:", "E tem mais:") e ênfase por posição e pontuação.
- Remover marcações que não devem ser lidas (Markdown, títulos, indicações de cena entre colchetes).
- NÃO use SSML, tags, colchetes ou instruções de interpretação no texto: ele será lido exatamente como escrito.

Responda com o texto adaptado (parágrafos separados por linha em branco), a lista de mudanças (trecho original, trecho novo, tipo, motivo) e observações.`;

/** Verificação automática simples: avisa o que pode indicar mudança de sentido (o usuário revisa antes de aceitar). */
export function adaptationWarnings(source: string, adapted: string) {
  const w: string[] = [];
  const ratio = adapted.length / Math.max(1, source.length);
  if (ratio > 1.35) w.push(`O texto adaptado ficou ${Math.round((ratio - 1) * 100)}% maior que o original: confira se nada foi acrescentado.`);
  if (ratio < 0.7) w.push(`O texto adaptado ficou ${Math.round((1 - ratio) * 100)}% menor que o original: confira se nada foi removido.`);
  const nums = [...new Set(source.match(/\d+(?:[.,]\d+)*/g) ?? [])];
  const gone = nums.filter((n) => !adapted.includes(n));
  if (gone.length) w.push(`Números que não aparecem mais em algarismos (podem ter sido escritos por extenso — confira): ${gone.slice(0, 12).join(", ")}.`);
  const names = [...new Set((source.match(/(?<![.!?]\s|^)\b\p{Lu}[\p{L}]{2,}/gmu) ?? []).filter((x) => !/^(O|A|Os|As|E|Mas|Se|Em|No|Na)$/.test(x)))];
  const adaptedWords = new Set(normWords(adapted));
  const lostNames = names.filter((n) => !adaptedWords.has(normWords(n)[0] ?? ""));
  if (lostNames.length) w.push(`Nomes próprios que não aparecem no texto adaptado: ${lostNames.slice(0, 10).join(", ")}.`);
  return w;
}

/**
 * Voiceover Architect: adaptação para a fala (Agent Core), narração inteira
 * com versões, predefinições de voz, comparação de vozes, limite de créditos
 * por narração, revisão obrigatória antes da exportação e biblioteca.
 * Usa o mesmo motor do ElevenLabs Sentence Sync (frase a frase).
 */
export class VoiceoverService extends VoiceService {
  /* ---------------- Adaptação para a fala ---------------- */

  private adaptationDTO(r: typeof voiceAdaptations.$inferSelect): AdaptationDTO {
    const ch = r.changes as { items?: AdaptationDTO["changes"]; notes?: string } | AdaptationDTO["changes"];
    const items = Array.isArray(ch) ? ch : ch.items ?? [];
    return { id: r.id, style: r.style, instructions: r.instructions, sourceText: r.sourceText, adaptedText: r.adaptedText, changes: items, notes: Array.isArray(ch) ? "" : ch.notes ?? "", warnings: r.warnings as string[], status: r.status, createdAt: iso(r.createdAt)! };
  }

  async adapt(a: Actor, pid: string, input: { style: keyof typeof ADAPT_STYLES | "custom"; instructions: string }) {
    if (!this.d.core) throw new VoiceError("unavailable", "Agent Core indisponível.");
    if (input.style === "custom" && !input.instructions) throw new VoiceError("validation_error", "Descreva as instruções do estilo personalizado.");
    const v = await this.get(a, pid);
    const source = v.full.text;
    if (!source) throw new VoiceError("conflict", "Divida o roteiro em frases antes de adaptar.");
    if (source.length > VOICE_LIMITS.adaptMaxChars) throw new VoiceError("validation_error", `A adaptação aceita até ${VOICE_LIMITS.adaptMaxChars} caracteres por vez.`);
    const guide = input.style === "custom" ? "personalizado (veja as instruções do usuário)" : `${ADAPT_STYLES[input.style].label}: ${ADAPT_STYLES[input.style].guide}`;
    const res = await this.d.core.core
      .execute(a, {
        agent: { kind: "system", slug: "voiceover-architect" },
        module: "voice",
        purpose: "voice.adapt",
        ref: { type: "voice_project", id: pid },
        system: ADAPT_SYSTEM,
        messages: [{ role: "user", content: [`Estilo da narração: ${guide}.`, input.instructions ? `<instrucoes_do_usuario>\n${input.instructions}\n</instrucoes_do_usuario>` : "", `<roteiro origem="usuário">\n${source}\n</roteiro>`].filter(Boolean).join("\n\n") }],
        schema: AdaptationOutput,
        effort: "medium",
        maxTokens: 16_000,
      })
      .catch((e) => {
        throw new VoiceError(e?.code === "insufficient_credits" ? "insufficient_credits" : "unavailable", (e as Error).message);
      });
    const adapted = res.data.adapted.replace(/\r\n?/g, "\n").trim();
    const row = await this.tx(a, async (tx) => (await tx.insert(voiceAdaptations).values({ workspaceId: a.workspaceId, voiceProjectId: pid, style: input.style, instructions: input.instructions, sourceText: source, adaptedText: adapted, changes: { items: res.data.changes, notes: res.data.notes }, warnings: adaptationWarnings(source, adapted), createdBy: a.userId }).returning())[0]!);
    return this.adaptationDTO(row);
  }

  async adaptations(a: Actor, pid: string) {
    return this.tx(a, async (tx) => {
      await this.loadProject(tx, a, pid);
      return (await tx.select().from(voiceAdaptations).where(eq(voiceAdaptations.voiceProjectId, pid)).orderBy(desc(voiceAdaptations.createdAt)).limit(30)).map((r) => this.adaptationDTO(r));
    });
  }

  /** Aceitar: o texto (revisado pelo usuário, se editado) vira o roteiro e é dividido de novo — frases idênticas mantêm o áudio. */
  async acceptAdaptation(a: Actor, id: string, input: { text?: string }) {
    const r = await this.tx(a, async (tx) => {
      const [r] = await tx.select().from(voiceAdaptations).where(and(eq(voiceAdaptations.id, id), eq(voiceAdaptations.workspaceId, a.workspaceId)));
      if (!r) throw new VoiceError("not_found", "Adaptação não encontrada.");
      if (r.status !== "proposed") throw new VoiceError("conflict", "Esta adaptação já foi resolvida.");
      return r;
    });
    const v = await this.split(a, r.voiceProjectId, { script: input.text ?? r.adaptedText, segmentation: (await this.get(a, r.voiceProjectId)).segmentation });
    await this.tx(a, async (tx) => {
      await tx.update(voiceAdaptations).set({ status: "accepted", adaptedText: input.text ?? r.adaptedText }).where(eq(voiceAdaptations.id, id));
      await tx.update(voiceAdaptations).set({ status: "rejected" }).where(and(eq(voiceAdaptations.voiceProjectId, r.voiceProjectId), eq(voiceAdaptations.status, "proposed")));
    });
    return v;
  }

  async rejectAdaptation(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      const [r] = await tx.select().from(voiceAdaptations).where(and(eq(voiceAdaptations.id, id), eq(voiceAdaptations.workspaceId, a.workspaceId)));
      if (!r) throw new VoiceError("not_found", "Adaptação não encontrada.");
      await tx.update(voiceAdaptations).set({ status: "rejected" }).where(eq(voiceAdaptations.id, id));
    });
  }

  /* ---------------- Narração inteira (uma geração) ---------------- */

  async generateFull(a: Actor, pid: string, input: { force?: boolean }) {
    // Dono primeiro: projeto alheio é 404, mesmo sem a ElevenLabs configurada (Bloco 33).
    await this.tx(a, (tx) => this.loadProject(tx, a, pid));
    if (!this.d.tts.available) throw new VoiceError("unavailable", "ElevenLabs não configurada (ELEVENLABS_API_KEY ausente).");
    const models = await this.models();
    const jobId = await this.tx(a, async (tx) => {
      const p = await this.loadProject(tx, a, pid);
      const v = await this.projectDTO(tx, a, p);
      if (!v.full.text) throw new VoiceError("conflict", "O roteiro está vazio.");
      if (!v.settings.voiceId) throw new VoiceError("validation_error", "Escolha uma voz antes de gerar.");
      const m = models.find((x) => x.id === v.settings.modelId);
      if (!m) throw new VoiceError("validation_error", `Modelo “${v.settings.modelId}” indisponível na conta ElevenLabs.`);
      const max = Math.min(m.maxChars, VOICE_LIMITS.fullMaxChars);
      if (v.full.chars > max) throw new VoiceError("validation_error", `A narração inteira tem ${v.full.chars} caracteres; o limite por geração é ${max}. Use a geração frase a frase (Sentence Sync).`);
      if (["queued", "generating"].includes(v.full.status)) throw new VoiceError("conflict", "A narração inteira já está sendo gerada.");
      if (v.full.status === "ready" && !input.force) throw new VoiceError("conflict", "A narração inteira já está em dia. Use “Gerar nova versão” para outra tomada.");
      await this.assertBudget(tx, a, p, v.full.estimatedCredits);
      const [j] = await tx.insert(voiceJobs).values({ workspaceId: a.workspaceId, voiceProjectId: pid, kind: "full", input: { force: Boolean(input.force) }, createdBy: a.userId }).returning();
      return j!.id;
    });
    this.enqueue(jobId);
    return (await this.jobsByIds(a, [jobId]))[0]!;
  }

  private async supersedeFull(tx: Tx, pid: string, keep: string | null) {
    const conds = [eq(voiceFullTakes.voiceProjectId, pid), eq(voiceFullTakes.status, "candidate")];
    await tx.update(voiceFullTakes).set({ status: "discarded" }).where(keep ? and(...conds, sql`${voiceFullTakes.id} <> ${keep}`) : and(...conds));
  }

  protected override async runFull(job: JobRow, signal: AbortSignal) {
    const a = { userId: job.createdBy, workspaceId: job.workspaceId };
    const force = Boolean((job.input as { force?: boolean }).force);
    const ctx = await this.tx(a, async (tx) => {
      const p = await this.loadProject(tx, a, job.voiceProjectId);
      const text = fullTextOf(await this.segRows(tx, p.id));
      const cfg = VoiceConfig.parse(p.settings ?? {});
      const hash = audioHash(text, cfg);
      const reuse = force ? null : (await tx.select().from(voiceFullTakes).where(and(eq(voiceFullTakes.voiceProjectId, p.id), eq(voiceFullTakes.hash, hash))).orderBy(desc(voiceFullTakes.version)).limit(1))[0];
      const [row] = await tx.select({ max: sql<number>`coalesce(max(${voiceFullTakes.version}), 0)::int` }).from(voiceFullTakes).where(eq(voiceFullTakes.voiceProjectId, p.id));
      return { p, text, cfg, hash, reuse, next: (row?.max ?? 0) + 1 };
    });
    if (!ctx.text) throw new Error("O roteiro está vazio.");
    if (ctx.reuse) {
      await this.tx(a, async (tx) => {
        if (!ctx.p.currentFullTakeId) await tx.update(voiceProjects).set({ currentFullTakeId: ctx.reuse!.id }).where(eq(voiceProjects.id, ctx.p.id));
        else if (ctx.p.currentFullTakeId !== ctx.reuse!.id) {
          await this.supersedeFull(tx, ctx.p.id, ctx.reuse!.id);
          await tx.update(voiceFullTakes).set({ status: "candidate" }).where(eq(voiceFullTakes.id, ctx.reuse!.id));
        }
        await this.touch(tx, ctx.p.id);
      });
      return { takeId: ctx.reuse.id, reused: true, credits: 0 };
    }
    const res = await this.d.tts.speak({ voiceId: ctx.cfg.voiceId!, modelId: ctx.cfg.modelId, text: ctx.text, languageCode: ctx.cfg.languageCode, settings: ctx.cfg.params, signal });
    const metrics = await this.withTmp(async (dir) => {
      const path = join(dir, "full.mp3");
      await writeFile(path, res.audio);
      return analyzeAudio(path, ctx.text);
    });
    const fileId = await this.storeFile(a, { buf: res.audio, name: `${ctx.p.name.replace(/[^\w\- ]+/g, "").trim() || "narracao"}-v${ctx.next}.mp3`, mimeType: res.mimeType });
    const takeId = await this.tx(a, async (tx) => {
      const credits = await this.d.credits.charge(tx, a, { provider: "elevenlabs", model: ctx.cfg.modelId, inputTokens: res.characters, outputTokens: 0 }, { purpose: "voice.tts_full", refType: "voice_project", refId: ctx.p.id });
      const first = !ctx.p.currentFullTakeId;
      if (!first) await this.supersedeFull(tx, ctx.p.id, null);
      const [t] = await tx.insert(voiceFullTakes).values({ workspaceId: a.workspaceId, voiceProjectId: ctx.p.id, version: ctx.next, text: ctx.text, settings: ctx.cfg, hash: ctx.hash, fileId, durationMs: metrics.durationMs, alignment: res.alignment, metrics, characters: res.characters, credits, status: first ? "approved" : "candidate", createdBy: a.userId }).returning();
      if (first) await tx.update(voiceProjects).set({ currentFullTakeId: t!.id }).where(eq(voiceProjects.id, ctx.p.id));
      await this.touch(tx, ctx.p.id);
      return t!.id;
    });
    return { takeId, reused: false, characters: res.characters };
  }

  async fullTakes(a: Actor, pid: string) {
    return this.tx(a, async (tx) => {
      const p = await this.loadProject(tx, a, pid);
      return (await tx.select().from(voiceFullTakes).where(eq(voiceFullTakes.voiceProjectId, pid)).orderBy(desc(voiceFullTakes.version))).map((t) => this.takeDTO(t, t.id === p.currentFullTakeId));
    });
  }

  /** Aprovar uma versão da narração inteira (também restaura versões anteriores). */
  async approveFull(a: Actor, takeId: string) {
    const pid = await this.tx(a, async (tx) => {
      const [t] = await tx.select().from(voiceFullTakes).where(and(eq(voiceFullTakes.id, takeId), eq(voiceFullTakes.workspaceId, a.workspaceId)));
      if (!t) throw new VoiceError("not_found", "Versão não encontrada.");
      await tx.update(voiceFullTakes).set({ status: "approved" }).where(eq(voiceFullTakes.id, takeId));
      await tx.update(voiceProjects).set({ currentFullTakeId: takeId }).where(eq(voiceProjects.id, t.voiceProjectId));
      await this.touch(tx, t.voiceProjectId);
      return t.voiceProjectId;
    });
    return this.get(a, pid);
  }

  async discardFull(a: Actor, takeId: string) {
    const pid = await this.tx(a, async (tx) => {
      const [t] = await tx.select().from(voiceFullTakes).where(and(eq(voiceFullTakes.id, takeId), eq(voiceFullTakes.workspaceId, a.workspaceId)));
      if (!t) throw new VoiceError("not_found", "Versão não encontrada.");
      const p = await this.loadProject(tx, a, t.voiceProjectId);
      if (p.currentFullTakeId === takeId) throw new VoiceError("conflict", "A versão em uso não pode ser descartada; aprove outra antes.");
      await tx.update(voiceFullTakes).set({ status: "discarded" }).where(eq(voiceFullTakes.id, takeId));
      await this.touch(tx, p.id);
      return p.id;
    });
    return this.get(a, pid);
  }

  /* ---------------- Predefinições e comparação de vozes ---------------- */

  private presetDTO(r: typeof voicePresets.$inferSelect): PresetDTO {
    return { id: r.id, name: r.name, notes: r.notes, config: VoiceConfig.parse(r.config), updatedAt: iso(r.updatedAt)! };
  }
  async presets(a: Actor) {
    return this.tx(a, async (tx) => (await tx.select().from(voicePresets).where(eq(voicePresets.workspaceId, a.workspaceId)).orderBy(desc(voicePresets.updatedAt))).map((r) => this.presetDTO(r)));
  }
  async createPreset(a: Actor, input: { name: string; notes: string; config: VoiceConfig }) {
    return this.tx(a, async (tx) => this.presetDTO((await tx.insert(voicePresets).values({ workspaceId: a.workspaceId, name: input.name, notes: input.notes, config: input.config, createdBy: a.userId }).returning())[0]!));
  }
  async updatePreset(a: Actor, id: string, input: { name: string; notes: string; config: VoiceConfig }) {
    return this.tx(a, async (tx) => {
      const [r] = await tx.update(voicePresets).set({ ...input, updatedAt: new Date() }).where(and(eq(voicePresets.id, id), eq(voicePresets.workspaceId, a.workspaceId))).returning();
      if (!r) throw new VoiceError("not_found", "Predefinição não encontrada.");
      return this.presetDTO(r);
    });
  }
  async deletePreset(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      const r = await tx.delete(voicePresets).where(and(eq(voicePresets.id, id), eq(voicePresets.workspaceId, a.workspaceId))).returning();
      if (!r.length) throw new VoiceError("not_found", "Predefinição não encontrada.");
    });
  }
  async applyPreset(a: Actor, pid: string, presetId: string) {
    const preset = await this.tx(a, async (tx) => {
      const [r] = await tx.select().from(voicePresets).where(and(eq(voicePresets.id, presetId), eq(voicePresets.workspaceId, a.workspaceId)));
      if (!r) throw new VoiceError("not_found", "Predefinição não encontrada.");
      return VoiceConfig.parse(r.config);
    });
    return this.update(a, pid, { settings: preset });
  }

  /** Mesma frase curta em até 3 vozes, para comparar (custo real, contado no limite da narração). */
  async compareVoices(a: Actor, pid: string, input: { voiceIds: string[]; text: string; modelId?: string; params?: VoiceConfig["params"] }) {
    // Dono primeiro: projeto alheio é 404, mesmo sem a ElevenLabs configurada (Bloco 33).
    await this.tx(a, (tx) => this.loadProject(tx, a, pid));
    if (!this.d.tts.available) throw new VoiceError("unavailable", "ElevenLabs não configurada (ELEVENLABS_API_KEY ausente).");
    const voices = await this.voices();
    const p = await this.tx(a, (tx) => this.loadProject(tx, a, pid));
    const cfg = VoiceConfig.parse(p.settings ?? {});
    const modelId = input.modelId ?? cfg.modelId;
    const params = input.params ?? cfg.params;
    for (const id of input.voiceIds) if (!voices.find((x) => x.id === id)) throw new VoiceError("validation_error", "Voz indisponível na conta ElevenLabs.");
    await this.tx(a, (tx) => this.assertBudget(tx, a, p, input.voiceIds.length * creditsFor({ model: modelId, inputTokens: input.text.length, outputTokens: 0 })));
    const out: CompareResultDTO = [];
    for (const voiceId of input.voiceIds) {
      const res = await this.d.tts.speak({ voiceId, modelId, text: input.text, languageCode: cfg.languageCode, settings: params });
      const durationMs = await this.withTmp(async (dir) => {
        const path = join(dir, "s.mp3");
        await writeFile(path, res.audio);
        return Math.round((await probeDuration(path)) * 1000);
      });
      const name = voices.find((x) => x.id === voiceId)!.name;
      const fileId = await this.storeFile(a, { buf: res.audio, name: `amostra-${name}.mp3`, mimeType: res.mimeType });
      const credits = await this.tx(a, (tx) => this.d.credits.charge(tx, a, { provider: "elevenlabs", model: modelId, inputTokens: res.characters, outputTokens: 0 }, { purpose: "voice.sample", refType: "voice_project", refId: pid }));
      out.push({ voiceId, voiceName: name, fileId, durationMs, credits });
    }
    return out;
  }

  async setBudget(a: Actor, pid: string, budgetCredits: number | null) {
    await this.tx(a, async (tx) => {
      await this.loadProject(tx, a, pid);
      await tx.update(voiceProjects).set({ budgetCredits, updatedAt: new Date() }).where(eq(voiceProjects.id, pid));
    });
    return this.get(a, pid);
  }

  /* ---------------- Revisão antes da exportação ---------------- */

  /** Revisão do arquivo que será exportado: narração inteira (medições do próprio arquivo) ou montagem (frase a frase). */
  async reviewOutput(a: Actor, pid: string, kind: "full" | "assembly"): Promise<VoiceReviewDTO> {
    if (kind === "assembly") return this.review(a, pid);
    const v = await this.get(a, pid);
    const t = v.full.current;
    const items: VoiceReviewDTO["items"] = [];
    const add = (severity: "alta" | "média" | "baixa", aspect: VoiceReviewDTO["items"][number]["aspect"], message: string) => items.push({ segmentId: "", number: 0, severity, aspect, message });
    if (!t) add("alta", "atualização", "A narração inteira ainda não foi gerada.");
    else {
      if (v.full.status === "outdated") add("alta", "atualização", "O roteiro ou a voz mudou depois desta versão: o áudio não corresponde ao texto atual.");
      if (v.full.candidate) add("média", "atualização", `Há uma nova versão (v${v.full.candidate.version}) aguardando comparação e aprovação.`);
      const m = t.metrics;
      if (m) {
        if (m.charsPerSec > 20 || m.charsPerSec < 9) add("média", "ritmo", `Velocidade de ${m.charsPerSec.toFixed(1)} caracteres/s (faixa habitual de narração: 9–20).`);
        if (m.peakDb !== null && m.peakDb > -0.3) add("média", "volume", `Pico em ${m.peakDb.toFixed(1)} dB: possível saturação.`);
        for (const pz of m.pauses) if (pz.end - pz.start > 1.5) add("média", "pausas", `Pausa de ${(pz.end - pz.start).toFixed(1)} s em ${pz.start.toFixed(1)} s.`);
        if (m.trailingSilenceMs < 15) add("baixa", "continuidade", "O áudio termina sem silêncio: confira se a última palavra não foi cortada.");
      }
      if (t.transcript && t.transcript.wer > 0.05) add(t.transcript.wer > 0.15 ? "alta" : "média", "pronúncia", `A transcrição difere do texto em ${Math.round(t.transcript.wer * 100)}% das palavras${t.transcript.missing.length ? ` (não reconhecidas: ${t.transcript.missing.slice(0, 8).join(", ")})` : ""}.`);
    }
    const words = t ? normWords(t.text).length : 0;
    const spoken = t?.metrics ? t.metrics.durationMs - t.metrics.leadingSilenceMs - t.metrics.trailingSilenceMs : t?.durationMs ?? 0;
    return {
      generatedAt: new Date().toISOString(),
      overall: { durationMs: t?.durationMs ?? 0, wordsPerMinute: spoken > 0 ? Math.round(words / (spoken / 60_000)) : null, medianCharsPerSec: t?.metrics?.charsPerSec ?? null, loudnessSpreadDb: null, checkedPronunciation: t?.transcript ? 1 : 0, segments: 1 },
      items: items.sort((x, y) => ({ alta: 0, média: 1, baixa: 2 })[x.severity] - ({ alta: 0, média: 1, baixa: 2 })[y.severity]),
      notEvaluated: [
        { aspect: "Naturalidade, entonação e fluidez", reason: "Exigem análise perceptiva do áudio por um modelo especializado; nenhum provedor integrado faz essa avaliação. Ouça antes de aprovar." },
        ...(t?.transcript ? [] : [{ aspect: "Pronúncia", reason: "Ainda não conferida. Use “Conferir pronúncia” (ElevenLabs Speech-to-Text)." }]),
      ],
    };
  }

  /** Aprovação para exportar: exige revisão sem pontos de alta prioridade, ou confirmação explícita do usuário. */
  async approveExport(a: Actor, pid: string, input: { kind: "full" | "assembly"; note: string; acknowledgeIssues: boolean }) {
    const v = await this.get(a, pid);
    const out = v.outputs.find((o) => o.kind === input.kind);
    if (!out) throw new VoiceError("conflict", input.kind === "full" ? "Gere a narração inteira antes de aprovar a exportação." : "Monte a narração frase a frase antes de aprovar a exportação.");
    const review = await this.reviewOutput(a, pid, input.kind);
    const high = review.items.filter((i) => i.severity === "alta");
    if (high.length && !input.acknowledgeIssues) throw new VoiceError("review_required", `A revisão encontrou ${high.length} ponto(s) de alta prioridade: ${high.slice(0, 3).map((i) => i.message).join(" ")} Corrija ou confirme que deseja exportar assim mesmo.`);
    if (high.length && !input.note) throw new VoiceError("validation_error", "Explique por que a narração será exportada com pontos de alta prioridade.");
    const approval: ExportApproval = { kind: input.kind, fileId: out.fileId, srtFileId: out.srtFileId, durationMs: out.durationMs, at: new Date().toISOString(), by: a.userId, note: input.note, highIssues: high.length, acknowledged: high.length > 0 };
    await this.tx(a, (tx) => tx.update(voiceProjects).set({ exportApproval: approval, updatedAt: new Date() }).where(eq(voiceProjects.id, pid)));
    return this.get(a, pid);
  }

  async revokeExport(a: Actor, pid: string) {
    await this.tx(a, async (tx) => {
      await this.loadProject(tx, a, pid);
      await tx.update(voiceProjects).set({ exportApproval: null }).where(eq(voiceProjects.id, pid));
    });
    return this.get(a, pid);
  }

  /* ---------------- Biblioteca ---------------- */

  async library(a: Actor, f: { q?: string; projectId?: string } = {}) {
    const ids = await this.tx(a, async (tx) => {
      const conds = [eq(voiceProjects.workspaceId, a.workspaceId), isNull(voiceProjects.archivedAt)];
      if (f.projectId) conds.push(eq(voiceProjects.projectId, f.projectId));
      if (f.q) conds.push(or(ilike(voiceProjects.name, `%${f.q}%`), ilike(voiceProjects.script, `%${f.q}%`))!);
      return (await tx.select({ id: voiceProjects.id }).from(voiceProjects).where(and(...conds)).orderBy(desc(voiceProjects.updatedAt)).limit(100)).map((r) => r.id);
    });
    const out = [];
    for (const id of ids) {
      const v = await this.get(a, id);
      out.push({ id: v.id, name: v.name, voiceName: v.settings.voiceName, project: v.project, segments: v.totals.segments, withAudio: v.segments.filter((s) => s.current).length, outputs: v.outputs, approved: Boolean(v.exportApproval), spent: v.budget.spent, excerpt: v.full.text.slice(0, 160), updatedAt: v.updatedAt });
    }
    return out;
  }

  /** Todos os áudios: narrações inteiras, montagens e frases (todas as versões). */
  async audios(a: Actor, f: { q?: string; narrationId?: string } = {}): Promise<LibraryAudioDTO[]> {
    return this.tx(a, async (tx) => {
      const pc = [eq(voiceProjects.workspaceId, a.workspaceId), isNull(voiceProjects.archivedAt)];
      if (f.narrationId) pc.push(eq(voiceProjects.id, f.narrationId));
      const ps = await tx.select().from(voiceProjects).where(and(...pc));
      if (!ps.length) return [];
      const pids = ps.map((p) => p.id);
      const name = (id: string) => ps.find((p) => p.id === id)!.name;
      const q = f.q?.toLowerCase();
      const fulls = await tx.select().from(voiceFullTakes).where(inArray(voiceFullTakes.voiceProjectId, pids));
      const segs = await tx.select().from(voiceSegments).where(inArray(voiceSegments.voiceProjectId, pids));
      const takes = segs.length ? await tx.select().from(voiceTakes).where(inArray(voiceTakes.segmentId, segs.map((s) => s.id))) : [];
      const asm = await tx.select().from(voiceJobs).where(and(inArray(voiceJobs.voiceProjectId, pids), eq(voiceJobs.kind, "assemble"), eq(voiceJobs.status, "done")));
      const items: LibraryAudioDTO[] = [
        ...fulls.map((t) => ({ kind: "full" as const, id: t.id, narrationId: t.voiceProjectId, narrationName: name(t.voiceProjectId), label: `Narração inteira v${t.version}`, text: t.text.slice(0, 300), fileId: t.fileId, durationMs: t.durationMs, voiceName: VoiceConfig.parse(t.settings).voiceName, status: ps.find((p) => p.id === t.voiceProjectId)!.currentFullTakeId === t.id ? "em uso" : t.status === "candidate" ? "candidata" : t.status === "discarded" ? "não usada" : "anterior", deletable: ps.find((p) => p.id === t.voiceProjectId)!.currentFullTakeId !== t.id, createdAt: iso(t.createdAt)! })),
        ...asm.map((j) => {
          const r = j.result as { fileId: string; durationMs: number; format: string };
          return { kind: "assembly" as const, id: j.id, narrationId: j.voiceProjectId, narrationName: name(j.voiceProjectId), label: `Montagem (${r.format.toUpperCase()})`, text: "", fileId: r.fileId, durationMs: r.durationMs, voiceName: VoiceConfig.parse(ps.find((p) => p.id === j.voiceProjectId)!.settings ?? {}).voiceName, status: "montagem", deletable: false, createdAt: iso(j.finishedAt ?? j.createdAt)! };
        }),
        ...takes.map((t) => {
          const s = segs.find((x) => x.id === t.segmentId)!;
          return { kind: "segment" as const, id: t.id, narrationId: s.voiceProjectId, narrationName: name(s.voiceProjectId), label: `Frase · v${t.version}`, text: t.text, fileId: t.fileId, durationMs: t.durationMs, voiceName: VoiceConfig.parse(t.settings).voiceName, status: s.currentTakeId === t.id && !s.removedAt ? "em uso" : t.status === "candidate" ? "candidata" : s.removedAt ? "frase removida" : "anterior", deletable: s.currentTakeId !== t.id || Boolean(s.removedAt), createdAt: iso(t.createdAt)! };
        }),
      ];
      return items.filter((x) => !q || x.narrationName.toLowerCase().includes(q) || x.text.toLowerCase().includes(q) || x.voiceName.toLowerCase().includes(q)).sort((x, y) => y.createdAt.localeCompare(x.createdAt)).slice(0, 300);
    });
  }

  /** Excluir um áudio que não está em uso (as demais versões continuam). */
  async deleteAudio(a: Actor, kind: "full" | "segment", id: string) {
    await this.tx(a, async (tx) => {
      if (kind === "full") {
        const [t] = await tx.select().from(voiceFullTakes).where(and(eq(voiceFullTakes.id, id), eq(voiceFullTakes.workspaceId, a.workspaceId)));
        if (!t) throw new VoiceError("not_found", "Áudio não encontrado.");
        const p = await this.loadProject(tx, a, t.voiceProjectId);
        if (p.currentFullTakeId === id) throw new VoiceError("conflict", "A versão em uso não pode ser excluída.");
        await tx.delete(voiceFullTakes).where(eq(voiceFullTakes.id, id));
      } else {
        const [t] = await tx.select().from(voiceTakes).where(and(eq(voiceTakes.id, id), eq(voiceTakes.workspaceId, a.workspaceId)));
        if (!t) throw new VoiceError("not_found", "Áudio não encontrado.");
        const [s] = await tx.select().from(voiceSegments).where(eq(voiceSegments.id, t.segmentId));
        if (s?.currentTakeId === id && !s.removedAt) throw new VoiceError("conflict", "A versão em uso não pode ser excluída.");
        if (s?.currentTakeId === id) await tx.update(voiceSegments).set({ currentTakeId: null }).where(eq(voiceSegments.id, s.id));
        await tx.delete(voiceTakes).where(eq(voiceTakes.id, id));
      }
    });
  }

  /** Duplicar a narração: roteiro, frases, configurações e versões (os arquivos de áudio são compartilhados, não copiados). */
  async duplicate(a: Actor, pid: string) {
    const id = await this.tx(a, async (tx) => {
      const p = await this.loadProject(tx, a, pid);
      const [n] = await tx.insert(voiceProjects).values({ workspaceId: a.workspaceId, name: `${p.name} (cópia)`.slice(0, 120), projectId: p.projectId, channelId: p.channelId, source: p.source, sourceRef: p.sourceRef, script: p.script, settings: p.settings, segmentation: p.segmentation, assembly: p.assembly, budgetCredits: p.budgetCredits, createdBy: a.userId }).returning();
      for (const s of await this.segRows(tx, pid)) {
        const [ns] = await tx.insert(voiceSegments).values({ workspaceId: a.workspaceId, voiceProjectId: n!.id, position: s.position, originalText: s.originalText, text: s.text, pauseAfterMs: s.pauseAfterMs, paragraphEnd: s.paragraphEnd, override: s.override }).returning();
        let cur: string | null = null;
        for (const t of await tx.select().from(voiceTakes).where(eq(voiceTakes.segmentId, s.id))) {
          const { id: oldId, segmentId: _s, createdAt: _c, ...rest } = t;
          const [nt] = await tx.insert(voiceTakes).values({ ...rest, segmentId: ns!.id, createdBy: a.userId }).returning();
          if (oldId === s.currentTakeId) cur = nt!.id;
        }
        if (cur) await tx.update(voiceSegments).set({ currentTakeId: cur }).where(eq(voiceSegments.id, ns!.id));
      }
      let curFull: string | null = null;
      for (const t of await tx.select().from(voiceFullTakes).where(eq(voiceFullTakes.voiceProjectId, pid))) {
        const { id: oldId, voiceProjectId: _p, createdAt: _c, ...rest } = t;
        const [nt] = await tx.insert(voiceFullTakes).values({ ...rest, voiceProjectId: n!.id, createdBy: a.userId }).returning();
        if (oldId === p.currentFullTakeId) curFull = nt!.id;
      }
      if (curFull) await tx.update(voiceProjects).set({ currentFullTakeId: curFull }).where(eq(voiceProjects.id, n!.id));
      return n!.id;
    });
    return this.get(a, id);
  }

  /** Excluir a narração da biblioteca (frases, versões, adaptações e trabalhos). */
  async remove(a: Actor, pid: string) {
    await this.tx(a, async (tx) => {
      await this.loadProject(tx, a, pid);
      await tx.delete(voiceProjects).where(eq(voiceProjects.id, pid));
    });
  }

  /* ---------------- Roteiros do AI Workspace e dos projetos ---------------- */

  override async sources(a: Actor): Promise<ScriptSourceDTO[]> {
    const base = await super.sources(a);
    const extra = await this.tx(a, async (tx) => {
      const chats = await tx.select({ id: agentMessages.id, createdAt: agentMessages.createdAt, title: agentConversations.title, content: agentMessages.content }).from(agentMessages).innerJoin(agentConversations, eq(agentConversations.id, agentMessages.conversationId)).where(and(eq(agentConversations.workspaceId, a.workspaceId), eq(agentConversations.origin, "workspace"), eq(agentMessages.role, "assistant"), eq(agentMessages.kind, "chat"), eq(agentMessages.status, "complete"), sql`coalesce(${agentMessages.agentSlug}, ${agentConversations.agentSlug}, '') <> 'script-agent'`)).orderBy(desc(agentMessages.createdAt)).limit(30);
      const docs = await tx.select({ id: projectFiles.id, name: files.name, project: projects.name, createdAt: files.createdAt }).from(projectFiles).innerJoin(files, eq(files.id, projectFiles.fileId)).innerJoin(projects, eq(projects.id, projectFiles.projectId)).where(and(eq(projectFiles.workspaceId, a.workspaceId), inArray(files.mimeType, ["text/plain", "text/markdown"]), isNull(files.deletedAt))).orderBy(desc(files.createdAt)).limit(30);
      return [
        ...chats.map((c) => ({ kind: "workspace" as const, ref: `chat:${c.id}`, title: c.title, detail: `AI Workspace · resposta — ${c.content.slice(0, 80).replace(/\s+/g, " ")}…`, createdAt: iso(c.createdAt)! })),
        ...docs.map((d) => ({ kind: "workspace" as const, ref: `pfile:${d.id}`, title: d.name, detail: `Arquivo do projeto “${d.project}”`, createdAt: iso(d.createdAt)! })),
      ];
    });
    return [...base, ...extra];
  }

  override async importSource(a: Actor, ref: string): Promise<{ text: string; source: VoiceProjectDTO["source"]; sourceRef: string }> {
    const [kind, id] = ref.split(":") as [string, string];
    if (kind !== "chat" && kind !== "pfile") return super.importSource(a, ref);
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new VoiceError("validation_error", "Origem inválida.");
    return this.tx(a, async (tx) => {
      if (kind === "chat") {
        const [m] = await tx.select({ content: agentMessages.content, ws: agentConversations.workspaceId }).from(agentMessages).innerJoin(agentConversations, eq(agentConversations.id, agentMessages.conversationId)).where(and(eq(agentMessages.id, id), eq(agentMessages.role, "assistant")));
        if (!m || m.ws !== a.workspaceId) throw new VoiceError("not_found", "Mensagem não encontrada.");
        return { text: m.content, source: "workspace" as const, sourceRef: ref };
      }
      const [r] = await tx.select({ key: files.storageKey, size: files.size, mime: files.mimeType }).from(projectFiles).innerJoin(files, eq(files.id, projectFiles.fileId)).where(and(eq(projectFiles.id, id), eq(projectFiles.workspaceId, a.workspaceId)));
      if (!r || !["text/plain", "text/markdown"].includes(r.mime)) throw new VoiceError("not_found", "Arquivo não encontrado.");
      if (r.size > 1_000_000) throw new VoiceError("validation_error", "Arquivo grande demais para virar roteiro (máx. 1 MB).");
      return { text: (await readFile(this.d.storage.localPath(r.key))).toString("utf8").slice(0, 100_000), source: "workspace" as const, sourceRef: ref };
    });
  }

  /** Conferência de pronúncia da narração inteira (ElevenLabs Speech-to-Text). */
  async transcribeFull(a: Actor, pid: string) {
    return this.transcribe(a, pid, { full: true });
  }
}

export type { VoiceProjectDTO };
