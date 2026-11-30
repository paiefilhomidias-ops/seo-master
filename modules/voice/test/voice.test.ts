import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import { TTSError } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { agentConversations, agentMessages, asSystem, createDb, projectFiles, projects, usageEvents, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { FakeTTSProvider, VoiceService, probeDuration, splitScript, type Actor, type VoiceStorage } from "../src";

let h: DbHandle;
const root = mkdtempSync(join(tmpdir(), "sm-voice-t-"));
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
const setup = (tts = new FakeTTSProvider(), integrations = {}) => ({ svc: new VoiceService({ db: h.db, tts, credits: new CreditService(h.db), storage, integrations, log: { error: () => {} } }), tts });
const SCRIPT = `## Abertura
**Narração:** Você sabia que o Sr. Silva economizou R$ 2.500,00 em 3 meses? Pois é! [música]

Hoje eu mostro três passos simples.`;
const VOICE = { voiceId: "voz-teste-1", voiceName: "[teste] Ana", modelId: "eleven_multilingual_v2", languageCode: "pt", style: "natural" as const, params: { stability: 0.5, similarityBoost: 0.75, style: 0, useSpeakerBoost: true, speed: 1 } };

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("ElevenLabs Sentence Sync", () => {
  it("divide o roteiro respeitando pontuação, abreviações, Markdown e parágrafos", () => {
    const seg = { mode: "sentence" as const, targetChars: 220, stripMarkdown: true, dropBracketed: true };
    expect(splitScript(SCRIPT, seg)).toEqual([
      { text: "Você sabia que o Sr. Silva economizou R$ 2.500,00 em 3 meses?", paragraphEnd: false },
      { text: "Pois é!", paragraphEnd: true },
      { text: "Hoje eu mostro três passos simples.", paragraphEnd: true },
    ]);
    expect(splitScript(SCRIPT, { ...seg, mode: "target", targetChars: 100 }).map((x) => x.text)).toEqual(["Você sabia que o Sr. Silva economizou R$ 2.500,00 em 3 meses? Pois é!", "Hoje eu mostro três passos simples."]);
    const long = splitScript("Primeiro, organize as contas da casa; depois, separe uma reserva para emergências, mesmo que pequena, e só então pense em investir com calma e segurança.", { ...seg, targetChars: 60 });
    expect(long.length).toBeGreaterThan(1);
    expect(long.every((x) => x.text.length <= 120)).toBe(true);
  });

  it("gera frase a frase, não repete o que não mudou, regenera só a frase escolhida com aprovação e restauração", async () => {
    const A = await makeActor("a");
    const B = await makeActor("b");
    const { svc, tts } = setup();
    let v = await svc.create(A, { name: "Episódio 1", script: SCRIPT, source: "manual", sourceRef: null, projectId: null, channelId: null });
    expect(v.segments.map((s) => [s.number, s.status, s.paragraphEnd])).toEqual([[1, "missing", false], [2, "missing", true], [3, "missing", true]]);
    expect(v.totals.pendingChars).toBe(v.segments.reduce((n, s) => n + s.text.length, 0));
    expect(v.totals.estimatedCredits).toBeGreaterThan(0);
    await expect(svc.generate(A, v.id, {})).rejects.toMatchObject({ code: "validation_error" }); // sem voz
    await expect(svc.get(B, v.id)).rejects.toMatchObject({ code: "not_found" });

    v = await svc.update(A, v.id, { settings: VOICE });
    const jobs = await svc.generate(A, v.id, {});
    expect(jobs).toHaveLength(3);
    await svc.idle();
    v = await svc.get(A, v.id);
    expect(v.segments.map((s) => [s.status, s.current?.version, s.current?.status])).toEqual([["ready", 1, "approved"], ["ready", 1, "approved"], ["ready", 1, "approved"]]);
    // Contexto vizinho enviado para continuidade da narração.
    const c2 = tts.calls.find((c) => c.text === "Pois é!")!;
    expect([c2.previousText, c2.nextText]).toEqual([v.segments[0]!.text, v.segments[2]!.text]);
    expect(v.segments[0]!.current!.words.length).toBeGreaterThan(5);
    expect(v.segments[0]!.current!.metrics).toMatchObject({ leadingSilenceMs: expect.any(Number), charsPerSec: expect.any(Number) });
    const usage = await withUser(h.db, A.userId, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.workspaceId, A.workspaceId)));
    expect(usage.filter((u) => u.provider === "elevenlabs").map((u) => u.inputTokens).reduce((x, y) => x + y)).toBe(v.segments.reduce((n, s) => n + s.text.length, 0));

    // Nada mudou: nenhuma geração nova.
    expect(await svc.generate(A, v.id, {})).toEqual([]);
    expect(tts.calls).toHaveLength(3);

    // Editar a frase 2 marca só ela como desatualizada; a nova versão não substitui a aprovada sem confirmação.
    const s2 = v.segments[1]!;
    v = await svc.patchSegment(A, s2.id, { text: "Pois é, dá para fazer!" });
    expect(v.segments.map((s) => s.status)).toEqual(["ready", "outdated", "ready"]);
    await svc.generate(A, v.id, {});
    await svc.idle();
    v = await svc.get(A, v.id);
    expect(tts.calls).toHaveLength(4);
    expect(v.segments[1]).toMatchObject({ status: "review", current: { version: 1 }, candidate: { version: 2, text: "Pois é, dá para fazer!" } });
    v = await svc.approveTake(A, v.segments[1]!.candidate!.id);
    expect(v.segments[1]).toMatchObject({ status: "ready", current: { version: 2 }, candidate: null });
    const hist = await svc.takes(A, s2.id);
    expect(hist.map((t) => [t.version, t.current])).toEqual([[2, true], [1, false]]);
    v = await svc.approveTake(A, hist[1]!.id); // restaurar a anterior
    expect(v.segments[1]).toMatchObject({ status: "outdated", current: { version: 1 } });
    v = await svc.approveTake(A, hist[0]!.id);
    await expect(svc.approveTake(B, hist[0]!.id)).rejects.toMatchObject({ code: "not_found" });

    // Regenerar Frase (forçado) numa frase pronta: candidata; descartar mantém a atual.
    await svc.generate(A, v.id, { segmentIds: [v.segments[0]!.id], force: true });
    await svc.idle();
    v = await svc.get(A, v.id);
    expect(v.segments[0]).toMatchObject({ status: "review", current: { version: 1 }, candidate: { version: 2 } });
    await expect(svc.discardTake(A, v.segments[0]!.current!.id)).rejects.toMatchObject({ code: "conflict" });
    v = await svc.discardTake(A, v.segments[0]!.candidate!.id);
    expect(v.segments[0]!.status).toBe("ready");

    // Voltar ao texto antigo reaproveita a versão já gerada (sem custo).
    const calls = tts.calls.length;
    v = await svc.patchSegment(A, s2.id, { text: "Pois é!" });
    expect(v.segments[1]!.status).toBe("outdated"); // a atual é a v2 (texto novo)
    await svc.generate(A, v.id, { segmentIds: [s2.id] });
    await svc.idle();
    v = await svc.get(A, v.id);
    expect(tts.calls.length).toBe(calls);
    expect(v.segments[1]).toMatchObject({ status: "review", candidate: { version: 1 } });
    v = await svc.approveTake(A, v.segments[1]!.candidate!.id);
    expect(v.segments[1]!.status).toBe("ready");

    // Voz própria num segmento: só ele fica desatualizado.
    v = await svc.patchSegment(A, v.segments[2]!.id, { override: { ...VOICE, voiceId: "voz-teste-2", voiceName: "[teste] Bruno" } });
    expect(v.segments.map((s) => [s.status, s.voiceName])).toEqual([["ready", "[teste] Ana"], ["ready", "[teste] Ana"], ["outdated", "[teste] Bruno"]]);
  });

  it("edição da divisão (separar, unir, inserir, reordenar, remover) e redivisão que preserva áudios", async () => {
    const A = await makeActor("c");
    const { svc } = setup();
    let v = await svc.create(A, { name: "Divisão", script: SCRIPT, source: "manual", sourceRef: null, projectId: null, channelId: null, settings: VOICE });
    await svc.generate(A, v.id, {});
    await svc.idle();
    v = await svc.get(A, v.id);
    const [s1, s2, s3] = v.segments;
    v = await svc.splitSegment(A, s1!.id, s1!.text.indexOf("economizou"));
    expect(v.segments.map((s) => s.text)).toEqual(["Você sabia que o Sr. Silva", "economizou R$ 2.500,00 em 3 meses?", "Pois é!", "Hoje eu mostro três passos simples."]);
    expect(v.segments.map((s) => s.status)).toEqual(["outdated", "missing", "ready", "ready"]);
    v = await svc.merge(A, v.id, [v.segments[0]!.id, v.segments[1]!.id]);
    expect(v.segments[0]).toMatchObject({ text: s1!.text, status: "ready" }); // texto igual ao do áudio aprovado
    await expect(svc.merge(A, v.id, [v.segments[0]!.id, v.segments[2]!.id])).rejects.toMatchObject({ code: "validation_error" });
    v = await svc.insertSegment(A, v.id, { afterId: s2!.id, text: "Fica comigo até o fim." });
    v = await svc.reorder(A, v.id, [s3!.id, ...v.segments.filter((s) => s.id !== s3!.id).map((s) => s.id)]);
    expect(v.segments.map((s) => s.text)).toEqual(["Hoje eu mostro três passos simples.", s1!.text, "Pois é!", "Fica comigo até o fim."]);
    v = await svc.removeSegment(A, v.segments[3]!.id);
    expect(v.segments).toHaveLength(3);

    // Redividir com uma frase nova: as frases iguais mantêm os áudios (mesmo segmento e histórico).
    v = await svc.split(A, v.id, { script: `${SCRIPT}\n\nE no fim, um bônus.` });
    expect(v.segments.map((s) => [s.text, s.status])).toEqual([[s1!.text, "ready"], ["Pois é!", "ready"], [s3!.text, "ready"], ["E no fim, um bônus.", "missing"]]);
    expect(v.segments[0]!.id).toBe(s1!.id);
  });

  it("montagem com pausas e legendas, revisão com medições reais e conferência de pronúncia (STT), falhas e integrações", async () => {
    const A = await makeActor("d");
    const tts = new FakeTTSProvider();
    const toVideo = vi.fn(async () => ({}));
    const { svc } = setup(tts, { addToVideo: toVideo });
    let v = await svc.create(A, { name: "Montagem", script: SCRIPT, source: "manual", sourceRef: null, projectId: null, channelId: null, settings: VOICE });
    await expect(svc.assemble(A, v.id, {})).rejects.toMatchObject({ code: "conflict" });

    // Falha da ElevenLabs (cota): a frase fica com erro e o trabalho falha sem tentar de novo.
    tts.failNext = new TTSError("Cota de caracteres da ElevenLabs esgotada: x", "quota_exceeded");
    await svc.generate(A, v.id, { segmentIds: [v.segments[0]!.id] });
    await svc.idle();
    v = await svc.get(A, v.id);
    expect(v.segments[0]).toMatchObject({ status: "error", lastError: expect.stringContaining("Cota") });
    const failed = (await svc.listJobs(A, v.id))[0]!;
    expect(failed).toMatchObject({ status: "failed" });
    await svc.retryJob(A, failed.id);
    await svc.generate(A, v.id, {});
    await svc.idle();
    v = await svc.get(A, v.id);
    expect(v.segments.every((s) => s.status === "ready")).toBe(true);

    v = await svc.update(A, v.id, { assembly: { sentencePauseMs: 300, paragraphPauseMs: 900, trimSilence: true, format: "mp3" } });
    await svc.patchSegment(A, v.segments[0]!.id, { pauseAfterMs: 500 });
    v = await svc.get(A, v.id);
    expect(v.segments.map((s) => s.effectivePauseMs)).toEqual([500, 900, 900]);
    const job = await svc.assemble(A, v.id, {});
    await svc.idle();
    const [done] = await svc.jobsByIds(A, [job.id]);
    expect(done).toMatchObject({ status: "done" });
    const r = done!.result as { fileId: string; srtFileId: string; durationMs: number; timings: { start: number; end: number }[] };
    const spoken = v.segments.reduce((n, s) => n + s.current!.durationMs - Math.max(0, s.current!.metrics!.leadingSilenceMs - 40) - Math.max(0, s.current!.metrics!.trailingSilenceMs - 40), 0);
    expect(Math.abs(r.durationMs - (spoken + 500 + 900))).toBeLessThan(40);
    const f = await svc.fileContent(A, r.fileId);
    expect(f.mimeType).toBe("audio/mpeg");
    expect(Math.abs((await probeDuration(f.path)) * 1000 - r.durationMs)).toBeLessThan(120);
    expect(r.timings[1]!.start - r.timings[0]!.end).toBeCloseTo(0.5, 2);
    const srt = readFileSync((await svc.fileContent(A, r.srtFileId)).path, "utf8");
    expect(srt).toContain("1\n00:00:00,000 --> ");
    expect(srt).toContain("Pois é!");

    // Conferência de pronúncia: a frase 3 foi “ouvida” diferente.
    tts.mishear = (t) => (t.startsWith("Hoje") ? "Hoje eu mostro tres passos simplórios." : t);
    await svc.transcribe(A, v.id, {});
    await svc.idle();
    const review = await svc.review(A, v.id);
    expect(review.overall.checkedPronunciation).toBe(3);
    expect(review.items.find((i) => i.aspect === "pronúncia")).toMatchObject({ number: 3, message: expect.stringContaining("simples") });
    expect(review.notEvaluated.map((n) => n.aspect)).toEqual(["Naturalidade, entonação e fluidez"]);
    expect(review.overall.wordsPerMinute).toBeGreaterThan(0);

    // Integrações: arquivos do projeto e Visual Studio.
    const proj = await withUser(h.db, A.userId, async (tx) => (await tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Canal", createdBy: A.userId }).returning())[0]!);
    await svc.toProject(A, r.fileId, proj.id);
    await svc.toProject(A, r.srtFileId, proj.id);
    const links = await withUser(h.db, A.userId, (tx) => tx.select().from(projectFiles).where(eq(projectFiles.projectId, proj.id)));
    expect(links.map((l) => l.category).sort()).toEqual(["Documentos", "Áudios"].sort());
    const vid = randomUUID();
    await svc.toVideo(A, r.fileId, vid);
    expect(toVideo).toHaveBeenCalledWith(A, vid, r.fileId);
    await expect(svc.toShort(A, r.fileId, vid)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("importa roteiros do Script Agent e documentos (TXT, SRT, DOCX)", async () => {
    const A = await makeActor("e");
    const { svc } = setup();
    await withUser(h.db, A.userId, async (tx) => {
      const [c] = await tx.insert(agentConversations).values({ workspaceId: A.workspaceId, title: "Roteiro do episódio", agentSlug: "script-agent", createdBy: A.userId }).returning();
      await tx.insert(agentMessages).values({ workspaceId: A.workspaceId, conversationId: c!.id, role: "assistant", content: "# Roteiro\nOlá! Bem-vindo ao canal.", agentSlug: "script-agent" });
    });
    const src = await svc.sources(A);
    expect(src.map((s) => [s.kind, s.title])).toEqual([["script_agent", "Roteiro do episódio"]]);
    const imp = await svc.importSource(A, src[0]!.ref);
    expect(imp).toMatchObject({ text: "# Roteiro\nOlá! Bem-vindo ao canal.", source: "script_agent" });
    const B = await makeActor("f");
    await expect(svc.importSource(B, src[0]!.ref)).rejects.toMatchObject({ code: "not_found" });

    const up = (name: string, buf: Buffer, mimeType = "text/plain") => svc.importDocument({ stream: Readable.from([buf]), name, mimeType, truncated: () => false });
    expect((await up("r.txt", Buffer.from("Uma frase. Outra frase."))).text).toBe("Uma frase. Outra frase.");
    expect((await up("r.srt", Buffer.from("1\n00:00:01,000 --> 00:00:02,000\nOlá mundo.\n\n2\n00:00:02,000 --> 00:00:03,000\nTudo bem?\n"))).text).toBe("Olá mundo.\nTudo bem?");
    const dir = mkdtempSync(join(tmpdir(), "docx-"));
    mkdirSync(join(dir, "word"));
    writeFileSync(join(dir, "word", "document.xml"), '<w:document><w:body><w:p><w:r><w:t>Primeiro parágrafo &amp; mais.</w:t></w:r></w:p><w:p><w:r><w:t>Segundo.</w:t></w:r></w:p></w:body></w:document>');
    execFileSync("zip", ["-q", "-r", join(dir, "r.docx"), "word"], { cwd: dir });
    expect((await up("roteiro.docx", readFileSync(join(dir, "r.docx")), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).text).toBe("Primeiro parágrafo & mais.\n\nSegundo.");
    await expect(up("x.bin", Buffer.from([0, 255, 0, 1]))).rejects.toMatchObject({ code: "validation_error" });
  });
});
