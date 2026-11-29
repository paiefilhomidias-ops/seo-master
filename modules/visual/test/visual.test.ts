import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AgentCoreService } from "@seo-master/agent-core";
import { FakeImageProvider, FakeProvider, GeminiImageProvider, ProviderHealth, type ImageProvider } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { MarketplaceService } from "@seo-master/module-agents";
import { asSystem, createDb, projectFiles, projects, usageEvents, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { eq } from "drizzle-orm";
import { VideoStudioService, kfExpr, probeImage, sample, sceneStarts, type Actor, type VisualStorage } from "../src";

let h: DbHandle;
const root = mkdtempSync(join(tmpdir(), "sm-vis-"));
const p = (k: string) => join(root, k);
const storage: VisualStorage = {
  localPath: p,
  read: (k) => readFile(p(k)),
  async put(k, d) {
    await mkdir(dirname(p(k)), { recursive: true });
    await writeFile(p(k), d);
  },
  async putFile(k, path) {
    await mkdir(dirname(p(k)), { recursive: true });
    await rename(path, p(k)).catch(async () => writeFile(p(k), await readFile(path)));
  },
  async writeStream(k, s) {
    await mkdir(dirname(p(k)), { recursive: true });
    await pipeline(s, createWriteStream(p(k)));
  },
};
/** PNG real: círculo vermelho sobre fundo verde (como uma geração com fundo chroma key). */
const greenPng = (w = 512, h = 512) => {
  const svg = join(root, `g-${randomUUID()}.svg`);
  execFileSync("sh", ["-c", `printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#00FF00"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 3}" fill="#E11D2A"/></svg>' > ${svg}`]);
  const out = svg.replace(".svg", ".png");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-width", String(w), "-height", String(h), "-i", svg, "-frames:v", "1", out]);
  return readFileSync(out);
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

function setup<I extends ImageProvider = FakeImageProvider>(ai: FakeProvider, image: I = new FakeImageProvider(() => greenPng(768, 768)) as unknown as I) {
  const credits = new CreditService(h.db);
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const core = new AgentCoreService({ db: h.db, ai, credits, resolver: market.directory, configured: { anthropic: true }, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1000 }), log: { error: () => {} } });
  return { svc: new VideoStudioService({ db: h.db, core, credits, image, storage, log: { error: () => {} } }), image };
}
const SVG = '<svg viewBox="0 0 1024 1024"><circle cx="512" cy="512" r="300" fill="#E11D2A" onclick="x()"/><script>alert(1)</script></svg>';

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("Visual Production Studio", () => {
  it("gera (imagem e vetor), remove fundo, edita com versões, exporta, envia ao projeto e cobra por geração", async () => {
    const A = await makeActor("a");
    const B = await makeActor("b");
    const ai = new FakeProvider({ inputTokens: 500, outputTokens: 300 }).on("visual.vector", () => ({ svg: SVG, rationale: "Forma simples" }));
    const { svc, image } = setup(ai);

    // Imagem com fundo transparente: original preservado (v1) e versão sem fundo (v2).
    const jobs = await svc.generate(A, { engine: "image", kind: "character", name: "Mascote", prompt: "Mascote vermelho redondo", style: "flat", lighting: "", atmosphere: "", composition: "", aspect: "1:1", transparent: true, variations: 2, projectId: null, channelId: null, planId: null, planRef: null });
    expect(jobs).toHaveLength(2);
    await svc.idle();
    expect(image.calls[0]!.prompt).toContain("fundo verde chroma key");
    expect(image.calls[1]!.prompt).toContain("Variação 2");
    let lib = await svc.listAssets(A, { kind: "character" });
    expect(lib.map((x) => x.name).sort()).toEqual(["Mascote (1)", "Mascote (2)"]);
    const mascot = await svc.getAsset(A, lib[0]!.id);
    expect(mascot.history.map((v) => [v.version, v.source, v.operation])).toEqual([[2, "edit", "fundo removido"], [1, "gemini", null]]);
    expect(mascot.current.hasAlpha).toBe(true);
    const usage = await withUser(h.db, A.userId, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.purpose, "visual.image.character")));
    expect(usage).toHaveLength(2);
    expect(usage[0]!.credits).toBeGreaterThan(0);

    // Vetor: SVG sanitizado → PNG transparente.
    await svc.generate(A, { engine: "vector", kind: "object", name: "Moeda", prompt: "Moeda dourada", style: "", lighting: "", atmosphere: "", composition: "", aspect: "1:1", transparent: true, variations: 1, projectId: null, channelId: null, planId: null, planRef: null });
    await svc.idle();
    const coin = (await svc.listAssets(A, { kind: "object" }))[0]!;
    expect(coin.current).toMatchObject({ source: "vector", hasAlpha: true, width: 1024, height: 1024 });

    // Asset Creator: recorte, escala, espelho — cada um uma nova versão; voltar a uma versão.
    let a1 = await svc.edit(A, mascot.id, { op: "crop", x: 100, y: 100, width: 400, height: 300 });
    expect(a1.current).toMatchObject({ width: 400, height: 300, version: 3, operation: "recortado" });
    await expect(svc.edit(A, mascot.id, { op: "crop", x: 300, y: 0, width: 300, height: 10 })).rejects.toMatchObject({ code: "validation_error" });
    a1 = await svc.edit(A, mascot.id, { op: "scale", width: 200, height: 150 });
    a1 = await svc.edit(A, mascot.id, { op: "flip", axis: "horizontal" });
    expect(a1.versions).toBe(5);
    a1 = await svc.setCurrentVersion(A, mascot.id, 2);
    expect(a1.current.width).toBe(768);
    for (const fmt of ["png", "jpeg", "webp"] as const) {
      const e = await svc.exportAsset(A, mascot.id, fmt);
      const tmp = join(root, `e.${fmt}`);
      await writeFile(tmp, e.data);
      expect((await probeImage(tmp)).codec).toBe(fmt === "jpeg" ? "mjpeg" : fmt);
    }

    // Biblioteca: renomear, duplicar, buscar, projeto, isolamento.
    const [proj] = await withUser(h.db, A.userId, (tx) => tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Série", createdBy: A.userId }).returning());
    await svc.updateAsset(A, mascot.id, { name: "Mascote oficial", tags: ["mascote"] });
    const dup = await svc.duplicateAsset(A, mascot.id);
    expect(dup.current.fileId).toBe(a1.current.fileId);
    expect((await svc.listAssets(A, { q: "oficial" })).length).toBe(2);
    await svc.addToProject(A, mascot.id, proj!.id);
    const links = await withUser(h.db, A.userId, (tx) => tx.select().from(projectFiles).where(eq(projectFiles.projectId, proj!.id)));
    expect(links).toHaveLength(1);
    await expect(svc.getAsset(B, mascot.id)).rejects.toMatchObject({ code: "not_found" });
    expect(await svc.listAssets(B)).toEqual([]);

    // Pedir alteração ao vetor: nova versão a partir do SVG atual.
    const job = await svc.revise(A, coin.id, "mais brilho");
    await svc.idle();
    expect((await svc.jobsByIds(A, [job.id]))[0]!.status).toBe("done");
    expect(ai.calls.at(-1)!.messages[0]!.content).toContain("<versao_atual>");
    expect((await svc.getAsset(A, coin.id)).versions).toBe(2);
  });

  it("composição: camadas, salvamento com revisão, histórico, render real (PNG) e clipe de profundidade (MP4)", async () => {
    const A = await makeActor("c");
    const { svc } = setup(new FakeProvider());
    const up = async (name: string, w: number, hh: number) => svc.upload(A, { stream: Readable.from([greenPng(w, hh)]), name, mimeType: "image/png", truncated: () => false }, { kind: "background", projectId: null, channelId: null });
    await expect(svc.upload(A, { stream: Readable.from([Buffer.from("x")]), name: "x.png", mimeType: "image/png", truncated: () => false }, { kind: "object", projectId: null, channelId: null })).rejects.toMatchObject({ code: "validation_error" });
    const bg = await up("Fundo", 1280, 720);
    const fg = await up("Objeto", 400, 400);
    let c = await svc.createComposition(A, { name: "Cena 1", width: 1280, height: 720, background: "#101010", projectId: null, channelId: null });
    await expect(svc.render(A, c.id, { kind: "render" })).rejects.toMatchObject({ code: "conflict" });
    const L = (id: string, assetId: string, o: object) => ({ id, assetId, version: null, name: id, x: 0, y: 0, width: 1280, height: 720, rotation: 0, opacity: 1, flipX: false, crop: { top: 0, right: 0, bottom: 0, left: 0 }, plane: "mid" as const, depth: 0.5, visible: true, locked: false, ...o });
    c = await svc.saveComposition(A, c.id, { revision: c.revision, layers: [L("bg", bg.id, { plane: "background", depth: 0.1 }), L("fg", fg.id, { x: 700, y: 300, width: 300, height: 300, rotation: 15, opacity: 0.8, plane: "foreground", depth: 1 })], camera: { durationSec: 2, panX: -120, panY: 0 }, checkpoint: "Primeira montagem" });
    await expect(svc.saveComposition(A, c.id, { revision: 1, name: "x" })).rejects.toMatchObject({ code: "conflict" });
    expect(c.sources.fg).toMatchObject({ width: 400, height: 400 });
    expect(c.versions.map((v) => v.note)).toEqual(["Primeira montagem", "Criada"]);
    await expect(svc.deleteAsset(A, fg.id)).rejects.toMatchObject({ code: "conflict" });

    const r = await svc.render(A, c.id, { kind: "render", format: "png", saveToLibrary: true });
    const pjob = await svc.render(A, c.id, { kind: "parallax" });
    await svc.idle();
    const [done, clip] = await svc.jobsByIds(A, [r.id, pjob.id]);
    expect(done).toMatchObject({ status: "done" });
    const out = await svc.fileContent(A, done!.fileId!);
    expect(await probeImage(out.path)).toMatchObject({ width: 1280, height: 720 });
    expect((await svc.listAssets(A, { kind: "composition" }))[0]!.name).toBe("Cena 1");
    expect(clip).toMatchObject({ status: "done" });
    const mp4 = await svc.fileContent(A, clip!.fileId!);
    expect(mp4.mimeType).toBe("video/mp4");
    expect((await probeImage(mp4.path)).codec).toBe("h264");

    c = await svc.restoreComposition(A, c.id, 1);
    expect(c.layers).toEqual([]);
  });

  it("Scene Architect (roteiro → cenas → geração → composição) e Visual Director (análise com imagens)", async () => {
    const A = await makeActor("s");
    const plan = {
      title: "Finanças em 3 cenas",
      scenes: [0, 1].map((i) => ({
        title: `Cena ${i + 1}`, summary: "Resumo", durationSec: 5, environment: "Escritório", atmosphere: "Calma", lighting: "Suave", composition: "Regra dos terços", framing: "Plano médio", style: "Flat",
        elements: [{ name: "Fundo escritório", kind: "environment", description: "Fundo", plane: "background", separate: true, prompt: "Escritório flat" }, { name: "Moeda", kind: "object", description: "Moeda", plane: "foreground", separate: true, prompt: "Moeda dourada" }, { name: "Luz", kind: "effect", description: "", plane: "mid", separate: false, prompt: "" }],
        fullScenePrompt: "Escritório com moeda", alternatives: [{ name: "Close", description: "Close na moeda" }],
      })),
    };
    const ai = new FakeProvider({ inputTokens: 400, outputTokens: 200 })
      .on("visual.scene_plan", () => plan)
      .on("visual.vector", () => ({ svg: '<svg viewBox="0 0 100 100"><rect width="100" height="100" fill="#222"/></svg>', rationale: "ok" }))
      .on("visual.direction", (r) => ({ summary: `Analisei ${(r.messages[0]!.content as unknown[]).filter((p) => (p as { type: string }).type === "image").length} imagens`, colors: "Coerente", lighting: "Ok", atmosphere: "Ok", style: "Ok", issues: [{ target: "Moeda", problem: "Saturada", recommendation: "Reduzir saturação", severity: "média" }], compositionTips: [], references: [] }));
    const { svc } = setup(ai, new GeminiImageProvider()); // sem chave: só vetor disponível
    const p = await svc.planScenes(A, { source: "Roteiro: abertura no escritório; depois a moeda.", mode: "script", projectId: null, channelId: null });
    expect(ai.calls.at(-1)!.messages[0]!.content).toContain("ROTEIRO");
    const reordered = await svc.reorderScenes(A, p.id, [1, 0]);
    expect((reordered.data as typeof plan).scenes[0]!.title).toBe("Cena 2");
    await expect(svc.generateFromPlan(A, p.id, 0, { what: "both", engine: "image" })).rejects.toMatchObject({ code: "unavailable" }); // provedor sem chave abaixo
    const jobs = await svc.generateFromPlan(A, p.id, 0, { what: "elements", engine: "vector" });
    expect(jobs).toHaveLength(2); // só os separáveis
    await svc.idle();
    const comp = await svc.composeFromPlan(A, p.id, 0);
    expect(comp.layers.map((l) => [l.name, l.plane])).toEqual([["Fundo escritório", "background"], ["Moeda", "foreground"]]);

    // Vídeo a partir da proposta: só a cena com composição/recursos entra.
    const vid = await svc.videoFromPlan(A, p.id);
    expect(vid.timeline.scenes.map((x) => [x.compositionId, x.durationSec, x.useCamera])).toEqual([[comp.id, 5, true]]);
    expect(vid.planId).toBe(p.id);

    const assets = await svc.listAssets(A);
    const rep = await svc.direction(A, { assetIds: assets.map((x) => x.id), channelId: null, notes: "" });
    expect((rep.data as { summary: string }).summary).toBe("Analisei 2 imagens");
    expect(ai.calls.at(-1)!.system).toContain("Visual Director");
  });

  it("vídeo: cenas, quadros-chave, transições, áudio real, versões, isolamento e exportação MP4 conferida quadro a quadro", async () => {
    const A = await makeActor("v");
    const B = await makeActor("w");
    const { svc } = setup(new FakeProvider());
    const obj = await svc.upload(A, { stream: Readable.from([greenPng(400, 400)]), name: "Bola", mimeType: "image/png", truncated: () => false }, { kind: "object", projectId: null, channelId: null });
    await svc.edit(A, obj.id, { op: "remove_background", color: "#00FF00", similarity: 0.3, blend: 0.05 });
    const L = { id: "bola", assetId: obj.id, version: null, name: "Bola", x: 100, y: 80, width: 200, height: 200, rotation: 0, opacity: 1, flipX: false, crop: { top: 0, right: 0, bottom: 0, left: 0 }, plane: "foreground" as const, depth: 1, visible: true, locked: false };
    const mk = async (name: string) => {
      const c = await svc.createComposition(A, { name, width: 640, height: 360, background: "#000000", projectId: null, channelId: null });
      return svc.saveComposition(A, c.id, { revision: c.revision, layers: [L] });
    };
    const c1 = await mk("Abertura");
    const c2 = await mk("Fecho");
    let v = await svc.createVideo(A, { name: "Meu vídeo", width: 640, height: 360, projectId: null, channelId: null, compositionIds: [c1.id, c2.id] });
    expect(v.timeline.scenes.map((x) => [x.durationSec, x.transition.type])).toEqual([[5, "cut"], [5, "fade"]]);
    expect(v.durationSec).toBeCloseTo(9.4);
    expect(Object.keys(v.compositions).sort()).toEqual([c1.id, c2.id].sort());
    await expect(svc.exportVideo(B, v.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(svc.createVideo(B, { name: "x", width: 640, height: 360, projectId: null, channelId: null, compositionIds: [c1.id] })).rejects.toMatchObject({ code: "validation_error" });

    // Cena 1: a bola desliza 300 px em 2 s (linear); cena 2 entra com cortina de 0,5 s.
    const kf = (t: number, dx: number) => ({ t, dx, dy: 0, scale: 1, rotation: 0, opacity: 1, easing: "linear" as const });
    const scenes = [
      { ...v.timeline.scenes[0]!, durationSec: 2, animations: { bola: [kf(0, 0), kf(2, 300)] } },
      { ...v.timeline.scenes[1]!, durationSec: 1.5, transition: { type: "wipeleft" as const, durationSec: 0.5 } },
    ];
    v = await svc.saveVideo(A, v.id, { revision: v.revision, timeline: { scenes, audio: [] }, checkpoint: "Animação" });
    await expect(svc.saveVideo(A, v.id, { revision: 1, name: "x" })).rejects.toMatchObject({ code: "conflict" });
    await expect(svc.saveVideo(A, v.id, { revision: v.revision, timeline: { scenes: [{ ...scenes[0]!, compositionId: randomUUID() }], audio: [] } })).rejects.toMatchObject({ code: "validation_error" });
    expect(v.durationSec).toBeCloseTo(3);
    expect(sceneStarts(v.timeline.scenes).starts).toEqual([0, 1.5]);
    expect(sample(scenes[0]!.animations.bola, 1).dx).toBe(150);
    expect(kfExpr(scenes[0]!.animations.bola, "dx")).toContain("if(lt(t,2)");

    // Áudio real: 4 s de tom; arquivo inválido é recusado.
    const mp3 = join(root, "tom.mp3");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=4", mp3]);
    await expect(svc.uploadAudio(A, v.id, { stream: Readable.from([Buffer.from("não é áudio")]), name: "x.mp3", mimeType: "audio/mpeg", truncated: () => false }, "narration")).rejects.toMatchObject({ code: "validation_error" });
    v = await svc.uploadAudio(A, v.id, { stream: Readable.from([readFileSync(mp3)]), name: "narração.mp3", mimeType: "audio/mpeg", truncated: () => false }, "narration");
    expect(v.timeline.audio[0]).toMatchObject({ kind: "narration", start: 0, volume: 1 });
    expect(v.timeline.audio[0]!.sourceDuration).toBeGreaterThan(3.9);
    const audio = [{ ...v.timeline.audio[0]!, start: 0.5, trimStart: 1, duration: 2, fadeOut: 0.5 }];
    await expect(svc.saveVideo(A, v.id, { revision: v.revision, timeline: { scenes, audio: [{ ...audio[0]!, trimStart: 3, duration: 2 }] } })).rejects.toMatchObject({ code: "validation_error" });
    v = await svc.saveVideo(A, v.id, { revision: v.revision, timeline: { scenes, audio } });

    const job = await svc.exportVideo(A, v.id);
    await expect(svc.exportVideo(A, v.id)).rejects.toMatchObject({ code: "conflict" });
    await svc.idle();
    const [done] = await svc.jobsByIds(A, [job.id]);
    expect(done).toMatchObject({ status: "done", kind: "video" });
    const out = await svc.fileContent(A, done!.fileId!);
    const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,width,height", "-of", "json", out.path]).toString()) as { format: { duration: string }; streams: { codec_type: string; codec_name: string; width?: number }[] };
    expect(Number(probe.format.duration)).toBeCloseTo(3, 1);
    expect(probe.streams.map((x) => [x.codec_type, x.codec_name])).toEqual([["video", "h264"], ["audio", "aac"]]);
    // Pixel no centro previsto da bola em t=1 s (x = 100+100+150 = 350): vermelho; em t=0 o mesmo ponto é fundo.
    const px = (t: number) => [...execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", String(t), "-i", out.path, "-frames:v", "1", "-vf", "format=rgb24,crop=1:1:350:180", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])];
    const [r1, g1] = px(1);
    expect(r1).toBeGreaterThan(150);
    expect(g1).toBeLessThan(90);
    expect(px(0)[0]).toBeLessThan(40);
    expect((await svc.listJobs(A, { videoId: v.id })).map((j) => j.id)).toEqual([job.id]);

    // Versões, duplicação, envio ao projeto e arquivamento.
    v = await svc.restoreVideo(A, v.id, 1);
    expect(v.timeline.scenes.map((x) => x.durationSec)).toEqual([5, 5]);
    expect(v.versions[0]!.note).toBe("Restaurado da revisão 1");
    const copy = await svc.duplicateVideo(A, v.id);
    expect(copy.name).toBe("Meu vídeo (cópia)");
    const proj = await withUser(h.db, A.userId, async (tx) => (await tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Canal", createdBy: A.userId }).returning())[0]!);
    await svc.fileToProject(A, done!.fileId!, proj.id);
    const links = await withUser(h.db, A.userId, (tx) => tx.select().from(projectFiles).where(eq(projectFiles.projectId, proj.id)));
    expect(links.map((x) => x.category)).toEqual(["Vídeos"]);
    await expect(svc.fileToProject(B, done!.fileId!, proj.id)).rejects.toMatchObject({ code: "validation_error" });
    await svc.archiveVideo(A, copy.id);
    expect((await svc.listVideos(A)).map((x) => x.name)).toEqual(["Meu vídeo"]);
  });

  it("Gemini: chamada oficial generateContent com imagem, proporção e uso; erros claros", async () => {
    const seen: { url: string; body: { generationConfig: { responseModalities: string[]; imageConfig: { aspectRatio: string } } }; key: string | null }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      seen.push({ url, body: JSON.parse(init.body as string), key: (init.headers as Record<string, string>)["x-goog-api-key"] ?? null });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }, { inlineData: { mimeType: "image/png", data: Buffer.from("png").toString("base64") } }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 1290 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const g = new GeminiImageProvider({ apiKey: "k", fetch: f });
    const r = await g.generate({ purpose: "t", prompt: "gato", aspect: "16:9" });
    expect(seen[0]!.url).toContain("/models/gemini-2.5-flash-image:generateContent");
    expect(seen[0]!.body.generationConfig).toMatchObject({ responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "16:9" } });
    expect(seen[0]!.key).toBe("k");
    expect(r).toMatchObject({ mimeType: "image/png", usage: { model: "gemini-2.5-flash-image", inputTokens: 12, outputTokens: 1290 } });
    const blocked = new GeminiImageProvider({ apiKey: "k", fetch: (async () => new Response(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }), { status: 200 })) as unknown as typeof fetch });
    await expect(blocked.generate({ purpose: "t", prompt: "x", aspect: "1:1" })).rejects.toMatchObject({ code: "refused" });
    await expect(new GeminiImageProvider().generate({ purpose: "t", prompt: "x", aspect: "1:1" })).rejects.toMatchObject({ code: "unavailable" });
  });
});
