import { randomUUID } from "node:crypto";
import { createReadStream, mkdtempSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import type { Readable } from "node:stream";
import { FakeProvider, type StructuredRequest } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { MarketplaceService } from "@seo-master/module-agents";
import { ShortDoc, type ExecutionPlan } from "@seo-master/contracts";
import { asSystem, createDb, usageEvents, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { SigmaService, type Actor } from "@seo-master/module-sigma";
import { eq } from "drizzle-orm";
import { ShortsService, probe, run, type MediaStore } from "../src";

let h: DbHandle;
const dir = mkdtempSync(join(tmpdir(), "shorts-svc-"));
const f = (n: string) => join(dir, n);

class TestStore implements MediaStore {
  constructor(private root: string) {}
  localPath(key: string) {
    return join(this.root, key);
  }
  async writeStream(key: string, stream: Readable) {
    await mkdir(dirname(this.localPath(key)), { recursive: true });
    await pipeline(stream, createWriteStream(this.localPath(key)));
  }
  async putFile(key: string, path: string) {
    await mkdir(dirname(this.localPath(key)), { recursive: true });
    await rename(path, this.localPath(key)).catch(async () => writeFile(this.localPath(key), await readFile(path)));
  }
}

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

const text = (r: StructuredRequest<unknown>) => JSON.stringify(r.messages);
const SCRIPT = {
  title: "3 erros com dinheiro",
  angle: "Erros comuns",
  hooks: ["Você comete esses 3 erros?", "Pare de perder dinheiro", "Erro número 1"],
  beats: [
    { narration: "Primeiro erro: não anotar os gastos do mês.", visual: "Caderno", onScreenText: "Erro 1", seconds: 4 },
    { narration: "Segundo erro: usar o cartão sem limite.", visual: "Cartão", onScreenText: "Erro 2", seconds: 4 },
  ],
  cta: "Siga para mais dicas",
  notes: "Ritmo rápido",
};

function scriptedAI() {
  const ai = new FakeProvider({ inputTokens: 2_000, outputTokens: 600 });
  ai.on("shorts.research", () => ({ summary: "Finanças pessoais em alta", opportunities: [{ title: "Erros comuns", why: "Muitas buscas", evidence: "inferência" }], ideas: [{ title: "3 erros", angle: "lista", hooks: ["Você erra?"], format: "lista", whyItWorks: "rápido", seconds: 30 }], cautions: ["Sem métricas privadas"] }));
  ai.on("shorts.script", () => SCRIPT);
  ai.on("shorts.import", () => ({ ...SCRIPT, title: "Importado do Sigma" }));
  ai.on("shorts.seo", () => ({
    titles: ["3 erros com dinheiro que você comete", "x".repeat(130)],
    description: "Aprenda a evitar erros com gastos e cartão. Resultado garantido!",
    hashtags: ["Shorts", "#financas", "#finanças pessoais"],
    keywords: ["gastos do mês", "cartão", "criptomoedas"],
    ctas: ["Siga"],
    publishing: ["Publique no horário em que seu público está ativo (veja suas métricas)"],
  }));
  ai.on("shorts.cuts", () => ({
    clips: [
      { start: 4, end: 8, title: "Segunda fala", hook: "Olha isso", reason: "Fala clara na transcrição", score: 9 },
      { start: 10, end: 300, title: "Fora", hook: "", reason: "", score: 5 },
      { start: 1, end: 2, title: "Curto", hook: "", reason: "", score: 5 },
    ],
    notes: "Baseado na transcrição e nos quadros",
  }));
  ai.on("sigma.plan", (): ExecutionPlan => ({
    objective: "Short",
    summary: "s",
    team: [{ agentSlug: "shorts-architect", justification: "Shorts" }],
    stages: [{ key: "s1", name: "Roteiro", description: "" }],
    tasks: [{ key: "t1", stageKey: "s1", title: "Roteiro do Short", description: "Escreva", agentSlug: "shorts-architect", dependsOn: [], priority: "high", expectedOutput: "Roteiro", qualityCriteria: ["30 s"], condition: null, dueDate: null }],
    qualityCriteria: [],
    risks: [],
    recommendedAgents: [],
  }));
  ai.on("sigma.chat", () => ({ reply: "Ok", actions: [{ type: "create_plan" }], memory: [], projectName: "Projeto Shorts" }));
  ai.on("agents.task.shorts-architect", () => ({ summary: "Roteiro pronto", deliverable: `Gancho: você erra?\n${"Roteiro completo do Short de 30 segundos. ".repeat(5)}`, assumptions: [], openQuestions: [] }));
  ai.on("sigma.review", () => ({ verdict: "accept", checks: [], contradictions: [], feedback: "ok", memoryNote: null }));
  ai.on("sigma.consolidation", () => ({ title: "E", summary: "S", sections: [{ title: "a", content: "b", sourceTaskKeys: ["t1"] }], qualityAssessment: [], resolvedContradictions: [], pendingItems: [] }));
  return ai;
}

function setup(ai: FakeProvider) {
  const credits = new CreditService(h.db);
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const sigma = new SigmaService({ db: h.db, ai, directory: market.directory, credits }, { error: () => {} });
  const shorts = new ShortsService({ db: h.db, ai, credits, directory: market.directory, sigma, storage: new TestStore(join(dir, "store")), workDir: join(dir, "work"), log: { error: () => {} } });
  return { market, sigma, shorts, credits };
}

const upload = (s: ShortsService, a: Actor, id: string, file: string, mimeType: string, role: string, rights: "own" | "licensed" | "authorized" = "own") =>
  s.upload(a, id, { stream: createReadStream(f(file)), name: file, mimeType, role, rights, maxBytes: 1e9, truncated: () => false });

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=12", "-f", "lavfi", "-i", "sine=frequency=440:duration=12", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", f("plain.mp4")]);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", f("plain.mp4"), "-f", "srt", "-i", "-", "-map", "0", "-map", "1", "-c", "copy", "-c:s", "mov_text", f("aula.mp4")], {
    input: "1\n00:00:01,000 --> 00:00:03,500\nPrimeiro erro é não anotar os gastos\n\n2\n00:00:05,000 --> 00:00:07,000\nSegundo erro é o cartão\n",
  });
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=600x900", "-frames:v", "1", f("capa.png")]);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=660:duration=2", f("voz.mp3")]);
  await writeFile(f("falso.mp4"), "isto não é um vídeo");
});
afterAll(() => h.close());

describe("Shorts Architect", () => {
  it("do roteiro ao render aprovado: agentes, mídia real, análise, legendas, SEO, revisão e versões", async () => {
    const A = await makeActor("a");
    const ai = scriptedAI();
    const { shorts, market } = setup(ai);
    let s = await shorts.create(A, { name: "Erros com dinheiro", brief: { niche: "Finanças pessoais", audience: "Jovens", goal: "Inscritos", tone: "Direto", language: "pt-BR", targetSeconds: 30 }, projectId: null, idea: { title: "3 erros", angle: "lista", hooks: ["Você erra?"] }, fromTask: null });
    expect(s.doc.script.hooks).toEqual(["Você erra?"]);
    expect(s.capabilities).toMatchObject({ rendering: true, speechToText: false, voiceGeneration: false, youtubePublishing: false });
    // Sem o Shorts Architect contratado, a IA não roda.
    await expect(shorts.generateScript(A, s.id, { instructions: "" })).rejects.toThrow(/Contrate e ative o Shorts Architect/);
    await market.hire(A, "shorts-architect");
    s = await shorts.generateScript(A, s.id, { instructions: "" });
    expect(s.doc.script.beats.map((b) => b.seconds)).toEqual([4, 4]);
    expect(text(ai.calls.at(-1)!)).toContain("Nicho: Finanças pessoais");
    expect(s.versions.map((v) => v.label)).toEqual(["Roteiro gerado pela IA", "Criado a partir de ideia da pesquisa"]);
    const usage = await withUser(h.db, A.userId, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.refId, s.id)));
    expect(usage.map((u) => [u.purpose, u.agentSlug])).toEqual([["shorts.script", "shorts-architect"]]);
    expect(s.usage.calls).toBe(1);

    // Mídia: medição real; legenda embutida extraída; validações.
    s = await upload(shorts, A, s.id, "aula.mp4", "video/mp4", "source");
    const video = s.media.find((m) => m.name === "aula.mp4")!;
    expect(video).toMatchObject({ status: "ready", kind: "video", rights: "own" });
    expect(video.probe).toMatchObject({ width: 1280, height: 720, hasAudio: true });
    expect(video.transcript?.source).toBe("embedded");
    expect(video.transcript?.segments).toHaveLength(2);
    s = await upload(shorts, A, s.id, "capa.png", "image/png", "asset");
    s = await upload(shorts, A, s.id, "voz.mp3", "audio/mpeg", "narration");
    s = await upload(shorts, A, s.id, "falso.mp4", "video/mp4", "source");
    expect(s.media.find((m) => m.name === "falso.mp4")).toMatchObject({ status: "failed", error: expect.stringContaining("Não foi possível ler") });
    await expect(upload(shorts, A, s.id, "voz.mp3", "audio/mpeg", "source")).rejects.toThrow(/incompatível/);
    await expect(shorts.attachTranscript(A, video.id, { name: "x.srt", text: "sem tempos" })).rejects.toThrow(/Nenhuma legenda/);
    await expect(shorts.attachTranscript(A, video.id, { name: "x.srt", text: "1\n01:00:00,000 --> 01:00:02,000\nlonge" })).rejects.toThrow(/duração do vídeo/);

    // Análise de cortes: quadros reais + transcrição; sugestões validadas pela duração.
    s = await shorts.analyze(A, video.id);
    await shorts.runner.idle();
    s = await shorts.get(A, s.id);
    expect(s.jobs[0]).toMatchObject({ type: "analyze", status: "done" });
    const analysis = s.media.find((m) => m.id === video.id)!.analysis!;
    expect(analysis.inputs).toEqual({ transcriptSegments: 2, frames: 6, audioAnalyzed: false });
    expect(analysis.clips.map((c) => [c.start, c.end])).toEqual([[4, 8]]); // 10–300 vira 10–12 (2 s) e é descartado; 1–2 s também
    const cutsCall = ai.calls.find((c) => c.purpose === "shorts.cuts")!;
    const parts = cutsCall.messages[0]!.content as { type: string }[];
    expect(parts.filter((p) => p.type === "image")).toHaveLength(6);
    expect(parts.some((p) => p.type === "document")).toBe(true);

    // Montagem: corte sugerido + imagem + narração; legendas pela transcrição remapeada.
    const img = s.media.find((m) => m.name === "capa.png")!;
    const voz = s.media.find((m) => m.name === "voz.mp3")!;
    const doc = ShortDoc.parse({ ...s.doc, timeline: { clips: [{ id: "c1", kind: "video", mediaId: video.id, in: 4, out: 8, cropX: 0.3 }, { id: "c2", kind: "image", mediaId: img.id, duration: 2, transition: "fade" }], audio: [{ id: "a1", mediaId: voz.id, role: "narration", start: 1, volume: 0.8 }] }, export: { resolution: "720x1280" } });
    s = await shorts.save(A, s.id, { name: s.name, brief: s.brief, doc, baseVersion: s.version, projectId: null });
    await expect(shorts.save(A, s.id, { name: s.name, brief: s.brief, doc, baseVersion: s.version - 1, projectId: null })).rejects.toThrow(/outra janela/);
    s = await shorts.captionsFrom(A, s.id, "transcript");
    expect(s.doc.captions.source).toBe("transcript");
    expect(s.doc.captions.segments.map((c) => [c.start, c.end])).toEqual([[1, 3]]);
    expect(s.doc.captions.segments[0]!.text).toBe("Segundo erro é o cartão");

    // SEO: alinhado ao conteúdo, com alertas reais do código.
    await expect(shorts.generateSeo(A, (await shorts.create(A, { name: "vazio", brief: s.brief, projectId: null, idea: null, fromTask: null })).id)).rejects.toThrow(/conteúdo real/);
    s = await shorts.generateSeo(A, s.id);
    expect(s.doc.seo.hashtags).toEqual(["#Shorts", "#financas", "#finançaspessoais"]);
    expect(s.doc.seo.titles[1]!.length).toBeLessThanOrEqual(100);
    expect(s.doc.seo.warnings).toEqual(expect.arrayContaining([expect.stringContaining("“criptomoedas” não aparece"), expect.stringContaining("promessa enganosa"), expect.stringContaining("Título encurtado")]));
    expect(s.doc.seo.warnings.some((w) => w.includes("cartão"))).toBe(false);

    // Revisão: só com render da versão atual.
    await expect(shorts.submitForReview(A, s.id)).rejects.toThrow(/Renderize/);
    s = await shorts.render(A, s.id);
    await shorts.runner.idle();
    s = await shorts.get(A, s.id);
    const job = s.jobs.find((j) => j.type === "render")!;
    expect(job).toMatchObject({ status: "done", progress: 100 });
    expect(s.currentRender?.id).toBe(job.id);
    const out = await shorts.mediaFile(A, job.output!.mediaId!);
    const p = await probe(out.path);
    expect(p).toMatchObject({ width: 720, height: 1280, hasAudio: true });
    expect(p.duration).toBeGreaterThan(5.8);
    expect(p.duration).toBeLessThan(6.3);
    expect(s.events.some((e) => e.type === "rendered")).toBe(true);

    await expect(shorts.review(A, s.id, { decision: "approved", notes: "" })).rejects.toThrow(/Envie o Short para revisão/);
    s = await shorts.submitForReview(A, s.id);
    await expect(shorts.review(A, s.id, { decision: "rejected", notes: "" })).rejects.toThrow(/motivo/);
    s = await shorts.review(A, s.id, { decision: "approved", notes: "Pronto" });
    expect(s.status).toBe("approved");
    expect(s.review).toMatchObject({ decision: "approved", renderJobId: job.id });
    const meta = await shorts.metadata(A, s.id);
    expect(meta).toMatchObject({ approved: true, title: "3 erros com dinheiro que você comete" });
    expect(meta.text).toContain("#Shorts #financas");

    // Mexer no vídeo depois de aprovado volta a rascunho; SEO não.
    const seoOnly = { ...s.doc, seo: { ...s.doc.seo, description: "Nova descrição" } };
    s = await shorts.save(A, s.id, { name: s.name, brief: s.brief, doc: seoOnly, baseVersion: s.version, projectId: null });
    expect(s.status).toBe("approved");
    s = await shorts.save(A, s.id, { name: s.name, brief: s.brief, doc: { ...s.doc, export: { ...s.doc.export, fps: 60 } }, baseVersion: s.version, projectId: null });
    expect(s.status).toBe("draft");
    expect(s.currentRender).toBeNull();

    // Versões: comparar e restaurar.
    const v = s.versions.find((x) => x.label === "Roteiro gerado pela IA")!;
    expect((await shorts.version(A, s.id, v.number)).doc.timeline.clips).toEqual([]);
    s = await shorts.restore(A, s.id, v.number);
    expect(s.doc.timeline.clips).toEqual([]);
    expect(s.versions[0]!.label).toBe(`Restaurada da versão ${v.number}`);

    // Mídia na linha do tempo não pode ser removida; fora dela, o original é preservado.
    s = await shorts.removeMedia(A, img.id);
    expect(s.media.some((m) => m.id === img.id)).toBe(false);
    expect((await probe((await shorts.mediaFile(A, img.id)).path)).width).toBe(600);

    // Isolamento.
    const B = await makeActor("b");
    await expect(shorts.get(B, s.id)).rejects.toThrow(/não encontrado/);
    await expect(shorts.mediaFile(B, video.id)).rejects.toThrow(/não encontrada/);
    await expect(shorts.render(B, s.id)).rejects.toThrow(/não encontrado/);
    expect(await shorts.list(B)).toEqual([]);
  });

  it("render: problemas antes de começar, cancelamento seguro e nova tentativa", async () => {
    const A = await makeActor("r");
    const { shorts } = setup(scriptedAI());
    let s = await shorts.create(A, { name: "Render", brief: { niche: "", audience: "", goal: "", tone: "", language: "pt-BR", targetSeconds: 30 }, projectId: null, idea: null, fromTask: null });
    await expect(shorts.render(A, s.id)).rejects.toThrow(/vazia/);
    s = await upload(shorts, A, s.id, "plain.mp4", "video/mp4", "source", "licensed");
    const v = s.media[0]!;
    const doc = ShortDoc.parse({ timeline: { clips: [{ id: "c", kind: "video", mediaId: v.id, in: 0, out: 12 }] }, export: { quality: "high" } });
    s = await shorts.save(A, s.id, { name: s.name, brief: s.brief, doc, baseVersion: s.version, projectId: null });
    s = await shorts.render(A, s.id);
    await expect(shorts.render(A, s.id)).rejects.toThrow(/em andamento/);
    const jobId = s.jobs[0]!.id;
    await new Promise((r) => setTimeout(r, 300));
    s = await shorts.cancelJob(A, jobId);
    await shorts.runner.idle();
    s = await shorts.get(A, s.id);
    expect(s.jobs[0]!.status).toBe("cancelled");
    expect(s.currentRender).toBeNull();
    s = await shorts.retryJob(A, jobId);
    await shorts.runner.idle();
    s = await shorts.get(A, s.id);
    expect(s.jobs[0]).toMatchObject({ status: "done" });
    expect(s.currentRender?.id).toBe(jobId);
  });

  it("Sigma delega: Short a partir da entrega aceita de uma tarefa e registro no projeto", async () => {
    const A = await makeActor("sg");
    const { shorts, sigma, market } = setup(scriptedAI());
    await market.hire(A, "shorts-architect");
    const p = await sigma.create(A, { text: "Quero um Short", attachmentIds: [] });
    if ((await sigma.get(A, p.id)).status !== "running") await sigma.approvePlan(A, p.id).catch(() => {});
    await sigma.runner.idle(p.id);
    const done = await sigma.get(A, p.id);
    expect(done.tasks.find((t) => t.key === "t1")?.status).toBe("done");
    const s = await shorts.create(A, { name: "Do Sigma", brief: { niche: "", audience: "", goal: "", tone: "", language: "pt-BR", targetSeconds: 30 }, projectId: null, idea: null, fromTask: { projectId: p.id, taskKey: "t1" } });
    expect(s.projectId).toBe(p.id);
    expect(s.doc.script.title).toBe("Importado do Sigma");
    expect(s.events.some((e) => e.type === "imported")).toBe(true);
    expect((await sigma.get(A, p.id)).activity.some((x) => x.type === "short_created")).toBe(true);
    await expect(shorts.create(A, { name: "x", brief: s.brief, projectId: null, idea: null, fromTask: { projectId: p.id, taskKey: "t9" } })).rejects.toThrow(/resultado aceito/);
  });

  it("pesquisa com o agente disponível e histórico", async () => {
    const A = await makeActor("p");
    const ai = scriptedAI();
    const { shorts, market } = setup(ai);
    await market.hire(A, "shorts-architect");
    const r = await shorts.research(A, { brief: { niche: "Finanças", audience: "", goal: "", tone: "", language: "pt-BR", targetSeconds: 30 }, focus: "cartão" });
    expect(r.result.agent).toBe("Shorts Architect");
    expect(ai.calls.at(-1)!.webResearch).toEqual({ maxSearches: 5 });
    expect((await shorts.researchHistory(A)).map((x) => x.id)).toEqual([r.id]);
  });
});
