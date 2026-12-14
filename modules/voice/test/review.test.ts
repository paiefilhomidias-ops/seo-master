import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream, mkdtempSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { FakeProvider, ProviderHealth } from "@seo-master/ai";
import { AgentCoreService } from "@seo-master/agent-core";
import { MarketplaceService } from "@seo-master/module-agents";
import { CreditService } from "@seo-master/billing";
import type { VoiceoverReviewAgentOutput } from "@seo-master/contracts";
import { asSystem, createDb, projectFiles, projects, users, voiceScriptProposals, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import {
  FakeTTSProvider, VoiceReviewService, VoiceScriptService, VoiceoverService, alignScript, analyze, analyzeSignal, decodePcm, measureLoudness, measureStats, probeAudio, sentencesOf,
  type Actor, type VoiceStorage,
} from "../src";

let h: DbHandle;
const root = mkdtempSync(join(tmpdir(), "sm-rv-t-"));
const p = (k: string) => join(root, k);
const storage: VoiceStorage = {
  localPath: p,
  read: (k) => readFile(p(k)),
  async put(k, d) {
    await mkdir(dirname(p(k)), { recursive: true });
    await writeFile(p(k), d);
  },
};

async function makeActor(name: string): Promise<Actor> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${name}-${userId}@t.dev`, name }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name, createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  await new CreditService(h.db).ensureMonthlyGrant(workspaceId);
  return { userId, workspaceId };
}

const notes: { projectId: string; type: string; summary: string; memory?: string }[] = [];
function setup(opts: { tts?: FakeTTSProvider; ai?: FakeProvider; noCore?: boolean } = {}) {
  const tts = opts.tts ?? new FakeTTSProvider();
  const ai = opts.ai ?? new FakeProvider({ inputTokens: 300, outputTokens: 200 });
  const credits = new CreditService(h.db);
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const core = new AgentCoreService({ db: h.db, ai, credits, resolver: market.directory, configured: { anthropic: true }, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1000 }), log: { error: () => {} } });
  const voice = new VoiceoverService({ db: h.db, tts, credits, storage, core, log: { error: () => {} } });
  const scripts = new VoiceScriptService({ db: h.db, core, voice, storage });
  const sigma = { note: async (_a: Actor, projectId: string, n: { type: string; summary: string; memory?: string }) => void notes.push({ projectId, ...n }) };
  const review = new VoiceReviewService({ db: h.db, tts, credits, storage, voice, scripts, core: opts.noCore ? undefined : core, sigma, log: { error: () => {} } });
  return { review, voice, scripts, tts, ai };
}

const VOICE = { voiceId: "voz-teste-1", voiceName: "[teste] Ana", modelId: "eleven_multilingual_v2", languageCode: "pt", style: "natural" as const, params: { stability: 0.5, similarityBoost: 0.75, style: 0, useSpeakerBoost: true, speed: 1 } };
const SCRIPT = `Hoje eu mostro três passos simples para organizar as finanças.

O primeiro passo é anotar todos os gastos do mês. O segundo passo é cortar o que sobra sem culpa.

No fim, você decide o ritmo da mudança.`;

function synth(file: string, filter: string) {
  execFileSync("ffmpeg", ["-v", "error", "-y", "-filter_complex", filter, "-map", "[o]", "-ac", "1", file]);
  return file;
}
const sec = (s: number) => Math.round(s * 100) / 100;

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("Voiceover Review — medição do sinal", () => {
  it("mede duração, loudness, ruído, silêncios e acha a falha de 50 ms no meio da fala; sem transcrição não conclui sobre pronúncia", async () => {
    const f = synth(join(root, "syn.wav"),
      "anoisesrc=a=0.002:d=0.4:r=44100[n0];sine=f=180:d=1.6:r=44100,volume=0.25[s1];anoisesrc=a=0.002:d=1.3:r=44100[n1];sine=f=180:d=1.5:r=44100,volume=0.25[s2];anullsrc=r=44100:cl=mono,atrim=duration=0.05[z];sine=f=180:d=1.2:r=44100,volume=0.25[s3];anoisesrc=a=0.002:d=0.4:r=44100[n2];[n0][s1][n1][s2][z][s3][n2]concat=n=7:v=0:a=1[o]");
    const [probe, loud, stats, pcm] = await Promise.all([probeAudio(f), measureLoudness(f), measureStats(f), decodePcm(f)]);
    const sig = analyzeSignal(pcm);
    expect(probe).toMatchObject({ codec: "pcm_s16le", sampleRate: 44100, channels: 1 });
    expect(probe.durationSec).toBeCloseTo(6.45, 1);
    expect(sig.silences.some((s) => Math.abs(s.start - 2.0) < 0.05 && Math.abs(s.end - 3.3) < 0.05)).toBe(true);
    expect(sig.digitalSilence.some((s) => s.start > 4.7 && s.end < 4.9)).toBe(true);
    const out = analyze({ probe, loud, stats, sig, words: null, script: null, segments: null, style: "documental", noTranscriptReason: "Transcrição desativada nesta revisão." });
    expect(out.metrics.f0Hz).toBeGreaterThan(170);
    expect(out.metrics.f0Hz).toBeLessThan(190);
    expect(out.metrics.integratedLufs).toBeLessThan(-30);
    const cut = out.issues.find((i) => i.category === "cortes");
    expect(cut!.start).toBeLessThan(4.8);
    expect(cut!.end).toBeGreaterThan(4.84);
    expect(out.issues.some((i) => i.category === "tecnica" && i.title.includes("baixo"))).toBe(true);
    const state = Object.fromEntries(out.criteria.map((c) => [c.key, c.state]));
    expect(state).toMatchObject({ naturalidade: "nao_avaliado", pronuncia: "nao_avaliado", articulacao: "nao_avaliado", cortes: "problema", tecnica: "problema" });
    expect(out.issues.some((i) => i.category === "pronuncia" || i.category === "articulacao")).toBe(false);
    expect(out.notEvaluated.map((n) => n.reason)).toContain("Transcrição desativada nesta revisão.");
  });

  it("acusa clipping e áudio que começa e termina no meio da fala", async () => {
    const f = synth(join(root, "clip.wav"), "sine=f=220:d=2:r=44100,volume=12[o]");
    const [probe, loud, stats, pcm] = await Promise.all([probeAudio(f), measureLoudness(f), measureStats(f), decodePcm(f)]);
    const out = analyze({ probe, loud, stats, sig: analyzeSignal(pcm), words: null, script: null, segments: null, style: "nao_definido", noTranscriptReason: "x" });
    expect(out.metrics.clippedSamples).toBeGreaterThan(0);
    expect(out.issues.filter((i) => i.category === "tecnica").map((i) => i.title).join(" ")).toMatch(/clipping|satura/i);
    expect(out.issues.filter((i) => i.category === "cortes").length).toBeGreaterThanOrEqual(2);
  });

  it("alinha roteiro × transcrição por frase: tempos, trocas e palavras que faltaram", () => {
    const script = sentencesOf("O primeiro passo é anotar tudo. O segundo passo é cortar o que sobra.");
    const said = "O primeiro passo é anotar tudo o segundo pacto é cortar que sobra".split(" ");
    const words = said.map((t, i) => ({ text: t, start: i * 0.4, end: i * 0.4 + 0.3 }));
    const al = alignScript(script, words);
    expect(al.sentences[0]).toMatchObject({ start: 0, end: sec(5 * 0.4 + 0.3), missing: [], substituted: [] });
    expect(al.sentences[1]!.start).toBeCloseTo(6 * 0.4, 5);
    expect(al.sentences[1]!.substituted).toEqual([{ expected: "passo", heard: "pacto" }]);
    expect(al.sentences[1]!.missing).toEqual(["o"]);
  });
});

describe("Voiceover Review — serviço", () => {
  it("revisa a montagem do Sentence Sync por frase, com relatório do agente, regeneração só da frase e aprovação", async () => {
    const A = await makeActor("a");
    const B = await makeActor("b");
    // Áudio falso com ~0,07 s por caractere: as palavras do STT falso (0,3 s cada) cabem na tomada.
    const tts = new FakeTTSProvider({ secondsPerChar: 0.07 });
    const ai = new FakeProvider({ inputTokens: 300, outputTokens: 200 });
    const { review, voice, scripts } = setup({ tts, ai });
    const [proj] = await withUser(h.db, A.userId, (tx) => tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Canal finanças", createdBy: A.userId }).returning());
    let v = await voice.create(A, { name: "Episódio 7", script: SCRIPT, source: "manual", sourceRef: null, projectId: proj!.id, channelId: null, settings: VOICE });
    await voice.generate(A, v.id, {});
    await voice.idle();
    await voice.assemble(A, v.id, {});
    await voice.idle();
    v = await voice.get(A, v.id);
    expect(v.outputs.find((o) => o.kind === "assembly")).toBeTruthy();
    expect(v.segments.length).toBeGreaterThanOrEqual(3);

    // Fontes: a montagem aparece para escolha.
    const sources = await review.audioSources(A, { projectId: proj!.id });
    expect(sources.some((s) => s.kind === "voice_assembly" && s.voiceProjectId === v.id)).toBe(true);

    // A frase 3 foi “ouvida” com troca de palavra (pronúncia).
    tts.mishear = (t) => (t.startsWith("O segundo") ? t.replace("cortar", "contar") : t);
    let seen = "";
    ai.on("voicereview.report", (r) => {
      seen = String(r.messages[0]!.content);
      const id = /(i\d+) \[pronuncia/.exec(seen)?.[1] ?? "i1";
      return {
        overview: "Narração limpa; uma palavra da frase 3 saiu diferente do roteiro.",
        positives: [{ text: "Volume consistente", basis: "loudness medido" }],
        priorities: [{ text: "Regenerar a frase 3", issueIds: [id, "i999"] }],
        suggestions: [{ issueId: id, suggestion: "Regenere a frase com o verbo destacado.", alternativeText: "O segundo passo é [pausa] cortar, sem culpa, o que sobra." }, { issueId: "i999", suggestion: "inventado", alternativeText: null }],
      } satisfies VoiceoverReviewAgentOutput;
    });
    const created = await review.create(A, { kind: "voice", voiceProjectId: v.id, output: "assembly", name: "Ep. 7 — revisão", projectId: null, style: "documental", language: "pt", transcribe: true, script: null });
    expect(created).toMatchObject({ project: { id: proj!.id } });
    expect(["queued", "processing"]).toContain(created.status);
    await review.idle();
    let r = await review.get(A, created.id);
    expect(r).toMatchObject({ status: "done", stage: "Concluída", source: { kind: "voice_assembly", bySentence: true } });
    expect(r.credits).toBeGreaterThan(0);
    expect(r.transcript!.words.length).toBeGreaterThan(10);
    // Cada frase do Sentence Sync está ligada ao tempo dela na montagem.
    const timings = ((await voice.listJobs(A, v.id)).find((j) => j.kind === "assemble")!.result as { timings: { segmentId: string; start: number; end: number }[] }).timings;
    expect(r.sentences.map((s) => s.segmentId)).toEqual(v.segments.map((s) => s.id));
    for (const [i, s] of r.sentences.entries()) {
      expect(s.start!).toBeGreaterThanOrEqual(timings[i]!.start - 0.01);
      expect(s.end!).toBeLessThanOrEqual(timings[i]!.end + 0.01);
    }
    for (const w of r.transcript!.words) expect(w.end).toBeLessThanOrEqual(r.metrics!.durationSec + 0.05);
    const k = v.segments.findIndex((s) => s.text.includes("O segundo"));
    expect(r.issues.filter((i) => i.category === "pronuncia").length).toBe(1);
    const pron = r.issues.find((i) => i.category === "pronuncia")!;
    expect(pron).toMatchObject({ segmentId: v.segments[k]!.id, textRelated: true, aiSuggestion: "Regenere a frase com o verbo destacado." });
    expect(pron.alternativeText).toBe("O segundo passo é cortar, sem culpa, o que sobra.");
    expect(pron.start).toBeGreaterThanOrEqual(timings[k]!.start - 0.01);
    expect(r.report).toMatchObject({ ai: true, priorities: [{ issueIds: [pron.id] }] });
    expect(seen).toContain("Naturalidade da voz=nao_avaliado");
    expect(r.criteria.find((c) => c.key === "naturalidade")!.state).toBe("nao_avaliado");

    // Outro workspace não vê a revisão nem o áudio.
    await expect(review.get(B, r.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(review.fileContent(B, r.id, "play")).rejects.toMatchObject({ code: "not_found" });
    expect((await review.fileContent(A, r.id, "play")).playable).toBe(true);

    // Regenerar só a frase: a nova tomada fica candidata; a atual continua em uso.
    const before = await voice.get(A, v.id);
    await review.regenerate(A, r.id, pron.id);
    await voice.idle();
    let sync = await review.sync(A, r.id);
    const s3 = sync.segments[k]!;
    expect(s3.candidate).toBeTruthy();
    expect(s3.current!.takeId).toBe(before.segments[k]!.current!.id);
    expect(s3.analyzedTakeId).toBe(before.segments[k]!.current!.id);
    sync = await review.decideTake(A, r.id, { takeId: s3.candidate!.takeId, decision: "approve", full: false });
    expect(sync.segments[k]!.current!.takeId).toBe(s3.candidate!.takeId);
    for (const i of v.segments.keys()) if (i !== k) expect(sync.segments[i]!.current!.takeId).toBe(before.segments[i]!.current!.id);
    expect((await voice.takes(A, v.segments[k]!.id)).length).toBe(2); // a versão anterior foi preservada

    // VoiceScript: a versão alternativa vira proposta pendente (nada aplicado sem aprovação).
    const sent = await review.toScript(A, r.id, [pron.id]);
    expect(sent).toMatchObject({ edits: 1 });
    const [prop] = await withUser(h.db, A.userId, (tx) => tx.select().from(voiceScriptProposals).where(eq(voiceScriptProposals.id, sent.proposalId!)));
    expect(prop).toMatchObject({ status: "proposed" });
    expect((prop!.edits as { text: string; decision: string; original: string }[])[0]).toMatchObject({ text: "O segundo passo é cortar, sem culpa, o que sobra.", decision: "pending", original: "O segundo passo é cortar o que sobra sem culpa." });
    const script = await scripts.get(A, sent.scriptId);
    expect(script.current.text).toContain("O segundo passo é cortar o que sobra sem culpa.");

    await review.setIssueStatus(A, r.id, pron.id, "resolved");
    r = await review.get(A, r.id);
    expect(r.issues.find((i) => i.id === pron.id)!.status).toBe("resolved");
    expect(r.actions.map((x) => x.type)).toEqual(["regenerate_segment", "approve_take", "to_voicescript", "issue_status"]);

    // Nova análise da montagem atualizada (agora a tomada aprovada; sem a troca) com comparação.
    tts.mishear = (t) => t;
    await voice.assemble(A, v.id, {});
    await voice.idle();
    const again = await review.reanalyze(A, r.id);
    await review.idle();
    const r2 = await review.get(A, again.id);
    expect(r2).toMatchObject({ status: "done", previousId: r.id });
    expect(r2.comparison).toMatchObject({ previousId: r.id });
    expect(r2.issues.some((i) => i.category === "pronuncia")).toBe(false);
    expect(r2.comparison!.categories.find((c) => c.key === "pronuncia")).toMatchObject({ before: 1, after: 0 });

    // Relatório em Markdown e salvo no projeto (um arquivo novo; nada sobrescrito).
    const md = await review.reportMarkdown(A, r2.id);
    expect(md.text).toContain("## Comparação com a análise anterior");
    expect(md.text).toContain("não são notas científicas");
    const saved = await review.saveReport(A, r2.id);
    const pf = await withUser(h.db, A.userId, (tx) => tx.select().from(projectFiles).where(eq(projectFiles.fileId, saved.fileId)));
    expect(pf[0]).toMatchObject({ projectId: proj!.id });
    expect((await review.list(A, { voiceProjectId: v.id })).map((x) => x.id)).toEqual([r2.id, r.id]);
  });

  it("envio de arquivo com roteiro, sem Agent Core e sem transcrição de áudio desconhecido: análise do sinal continua e o motivo fica registrado", async () => {
    const A = await makeActor("c");
    const { review } = setup({ noCore: true });
    const f = synth(join(root, "up.wav"), "anoisesrc=a=0.002:d=0.3:r=44100[a];sine=f=160:d=2:r=44100,volume=0.2[b];anoisesrc=a=0.002:d=0.3:r=44100[c];[a][b][c]concat=n=3:v=0:a=1[o]");
    const up = await review.upload(A, { stream: createReadStream(f), name: "minha-narracao.wav", mimeType: "audio/wav", truncated: () => false }, { name: "Narração enviada", projectId: null, style: "nao_definido", language: "pt", transcribe: true, script: { text: "Uma frase só. E outra frase.", origin: "texto informado", voiceScriptId: null } });
    await review.idle();
    const r = await review.get(A, up.id);
    expect(r.status).toBe("done");
    expect(r.transcript).toBeNull();
    expect(r.notEvaluated.some((n) => n.reason.startsWith("Transcrição não realizada"))).toBe(true);
    expect(r.report).toMatchObject({ ai: false });
    expect(r.sentences.map((s) => s.text)).toEqual(["Uma frase só.", "E outra frase."]);
    expect(r.sentences.every((s) => s.start === null)).toBe(true); // sem transcrição não há tempo por frase inventado
    expect(r.credits).toBe(0);

    // Arquivo que não é áudio: recusado antes de entrar na fila.
    await expect(review.upload(A, { stream: Readable.from(Buffer.from("isto não é áudio")), name: "x.mp3", mimeType: "audio/mpeg", truncated: () => false }, { name: "x", projectId: null, style: "nao_definido", language: "pt", transcribe: false, script: null })).rejects.toMatchObject({ code: "validation_error" });
    // Formato que o navegador não toca: cópia MP3 só para reprodução; o original fica intacto.
    const ogg = join(root, "n.ogg");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", f, "-c:a", "libopus", ogg]);
    const r3 = await review.upload(A, { stream: createReadStream(ogg), name: "n.ogg", mimeType: "audio/ogg", truncated: () => false }, { name: "ogg", projectId: null, style: "nao_definido", language: "pt", transcribe: false, script: null });
    await review.idle();
    const g = await review.get(A, r3.id);
    expect(g.status).toBe("done");
    expect(g.source.playFileId).not.toBeNull();
    expect((await review.fileContent(A, g.id, "play")).mimeType).toBe("audio/mpeg");
    const orig = await review.fileContent(A, g.id, "original");
    expect(orig.mimeType).toBe("audio/ogg");
    expect(readFileSync(orig.path).equals(readFileSync(ogg))).toBe(true);
  });

  it("Sigma pede a revisão e recebe o resultado na atividade do projeto", async () => {
    const A = await makeActor("d");
    const { review, voice } = setup({ noCore: true });
    const [proj] = await withUser(h.db, A.userId, (tx) => tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Projeto Sigma", createdBy: A.userId }).returning());
    await expect(review.requestFromSigma(A, proj!.id)).rejects.toMatchObject({ code: "conflict" });
    const v = await voice.create(A, { name: "Narração do projeto", script: SCRIPT, source: "manual", sourceRef: null, projectId: proj!.id, channelId: null, settings: VOICE });
    await voice.generate(A, v.id, {});
    await voice.idle();
    await voice.assemble(A, v.id, {});
    await voice.idle();
    const r = await review.requestFromSigma(A, proj!.id);
    expect(r.requestedBy).toBe("sigma");
    await review.idle();
    const note = notes.find((n) => n.projectId === proj!.id);
    expect(note).toMatchObject({ type: "voice_review_ready" });
    expect(note!.summary).toContain("ponto(s) de atenção");
  });
});
