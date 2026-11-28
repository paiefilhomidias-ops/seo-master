import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ShortDoc, CaptionStyle } from "@seo-master/contracts";
import { buildAss, captionsFromScript, captionsFromTranscript, renderHash, renderProblems, timelineSeconds } from "../src/captions";
import { extractEmbeddedSubtitles, extractFrames, parseSubtitles, probe, run, toSrt } from "../src/media";
import { buildRenderPlan, executeRender } from "../src/render";

const dir = mkdtempSync(join(tmpdir(), "shorts-test-"));
const f = (n: string) => join(dir, n);
const V = "00000000-0000-4000-8000-000000000001";
const I = "00000000-0000-4000-8000-000000000002";
const A = "00000000-0000-4000-8000-000000000003";

beforeAll(async () => {
  // Mídia de teste gerada de verdade: vídeo horizontal 1280x720 com áudio e legenda embutida, imagem e áudio.
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=12", "-f", "lavfi", "-i", "sine=frequency=440:duration=12", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", f("src.mp4")]);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", f("src.mp4"), "-f", "srt", "-i", "-", "-map", "0", "-map", "1", "-c", "copy", "-c:s", "mov_text", f("withsubs.mp4")], {
    input: "1\n00:00:01,000 --> 00:00:03,500\nOlá mundo dos Shorts\n\n2\n00:00:05,000 --> 00:00:07,000\nSegunda fala\n",
  });
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=800x800", "-frames:v", "1", f("img.png")]);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=660:duration=3", f("voz.mp3")]);
});

describe("Mídia real (ffprobe/ffmpeg)", () => {
  it("lê metadados, legenda embutida e quadros", async () => {
    const p = await probe(f("withsubs.mp4"));
    expect(p).toMatchObject({ width: 1280, height: 720, hasVideo: true, hasAudio: true, hasSubtitles: true, videoCodec: "h264" });
    expect(p.duration).toBeGreaterThan(11.5);
    expect((await probe(f("img.png"))).hasAudio).toBe(false);
    expect((await probe(f("voz.mp3"))).hasVideo).toBe(false);
    const subs = await extractEmbeddedSubtitles(f("withsubs.mp4"));
    expect(subs.map((s) => s.text)).toEqual(["Olá mundo dos Shorts", "Segunda fala"]);
    expect(subs[0]!.start).toBeCloseTo(1, 2);
    const frames = await extractFrames(f("src.mp4"), 12, 4, dir);
    expect(frames.map((x) => x.t)).toEqual([1.5, 4.5, 7.5, 10.5]);
    expect(Buffer.from(frames[0]!.base64, "base64").subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    await expect(probe(f("nao-existe.mp4"))).rejects.toThrow(/ffprobe falhou/);
  });

  it("lê SRT e VTT e gera SRT", () => {
    const vtt = "WEBVTT\n\n00:00.500 --> 00:02.000\n<v Ana>Oi <b>pessoal</b>\n\n00:01:02.250 --> 00:01:04.000 align:start\nlinha";
    expect(parseSubtitles(vtt)).toEqual([{ start: 0.5, end: 2, text: "Oi pessoal" }, { start: 62.25, end: 64, text: "linha" }]);
    expect(parseSubtitles("1\n00:00:01,000 --> 00:00:00,500\ninválido")).toEqual([]);
    expect(toSrt([{ start: 61.5, end: 63, text: "a" }])).toBe("1\n00:01:01,500 --> 00:01:03,000\na\n");
  });

  it("legendas: estimativa pelo roteiro e remapeamento pela transcrição", () => {
    const doc = ShortDoc.parse({
      script: { hooks: ["Você sabia?"], beats: [{ id: "b1", narration: "um dois três quatro cinco seis", visual: "", seconds: 3 }, { id: "b2", narration: "sete oito", visual: "", seconds: 2 }] },
      timeline: { clips: [{ id: "c1", kind: "video", mediaId: V, in: 4, out: 8 }, { id: "c2", kind: "image", mediaId: I, duration: 2 }, { id: "c3", kind: "video", mediaId: V, in: 0, out: 2 }] },
    });
    const est = captionsFromScript(doc.script, 3);
    expect(est.map((s) => [s.text, s.start, s.end])).toEqual([["um dois três", 0, 1.5], ["quatro cinco seis", 1.5, 3], ["sete oito", 3, 5]]);
    const tr = captionsFromTranscript(doc.timeline, new Map([[V, [{ start: 1, end: 3.5, text: "Olá mundo" }, { start: 5, end: 7, text: "Segunda fala" }]]]));
    // Trecho 4–8 s começa em 0 no Short; trecho 0–2 s começa em 6 s (depois da imagem de 2 s).
    expect(tr.map((s) => [s.text, s.start, s.end])).toEqual([["Segunda fala", 1, 3], ["Olá mundo", 7, 8]]);
    expect(timelineSeconds(doc.timeline)).toBe(8);
    const hash = renderHash(doc);
    expect(renderHash({ ...doc, seo: { ...doc.seo, description: "x" } })).toBe(hash);
    expect(renderHash({ ...doc, export: { ...doc.export, fps: 60 } })).not.toBe(hash);
  });

  it("gera ASS com estilo e posição", () => {
    const ass = buildAss([{ id: "1", start: 0.5, end: 1.25, text: "oi {x}" }], CaptionStyle.parse({ uppercase: true, color: "#D71920", position: "top", marginV: 200 }), 720, 1280);
    expect(ass).toContain("PlayResX: 720");
    expect(ass).toContain("Style: Default,Inter,48,&H002019D7");
    expect(ass).toContain(",8,40,40,133,1");
    expect(ass).toContain("Dialogue: 0,0:00:00.50,0:00:01.25,Default,,0,0,0,,OI \\{X\\}");
  });

  it("renderiza um Short vertical real com cortes, imagem, narração e legendas", async () => {
    const doc = ShortDoc.parse({
      timeline: {
        clips: [
          { id: "c1", kind: "video", mediaId: V, in: 2, out: 5, cropX: 0.2, transition: "fade" },
          { id: "c2", kind: "image", mediaId: I, duration: 1.5, zoom: true },
          { id: "c3", kind: "video", mediaId: V, in: 8, out: 10 },
        ],
        audio: [{ id: "a1", mediaId: A, role: "narration", start: 0.5, volume: 1 }],
      },
      captions: { segments: [{ id: "s", start: 0, end: 2, text: "Legenda queimada" }] },
      export: { resolution: "720x1280" },
    });
    const media = new Map([
      [V, { path: f("src.mp4"), kind: "video" as const, hasAudio: true, duration: 12 }],
      [I, { path: f("img.png"), kind: "image" as const, hasAudio: false, duration: 0 }],
      [A, { path: f("voz.mp3"), kind: "audio" as const, hasAudio: true, duration: 3 }],
    ]);
    const problems = renderProblems(doc, new Map([[V, { kind: "video", status: "ready", duration: 12 }], [I, { kind: "image", status: "ready", duration: 0 }], [A, { kind: "audio", status: "ready", duration: 3 }]]));
    expect(problems).toEqual([]);
    const plan = buildRenderPlan(doc, media, dir, f("out.mp4"));
    expect(plan.steps.map((s) => s.label)).toEqual(["Clipe 1 de 3", "Clipe 2 de 3", "Clipe 3 de 3", "Unindo os clipes", "Legendas e mixagem final"]);
    const progress: number[] = [];
    await executeRender(plan, { onProgress: (p) => progress.push(p) });
    const out = await probe(f("out.mp4"));
    expect(out).toMatchObject({ width: 720, height: 1280, hasAudio: true, videoCodec: "h264", audioCodec: "aac" });
    expect(out.duration).toBeGreaterThan(6.3);
    expect(out.duration).toBeLessThan(6.8);
    expect(progress.at(-1)).toBe(100);
    expect(progress.some((p) => p > 0 && p < 100)).toBe(true);
  });

  it("aponta problemas antes de renderizar e cancela com segurança", async () => {
    const bad = ShortDoc.parse({ timeline: { clips: [{ id: "c", kind: "video", mediaId: V, in: 5, out: 40 }] } });
    expect(renderProblems(bad, new Map([[V, { kind: "video", status: "ready", duration: 12 }]]))).toEqual([expect.stringContaining("trecho inválido")]);
    expect(renderProblems(ShortDoc.parse({}), new Map())).toEqual([expect.stringContaining("vazia")]);
    const doc = ShortDoc.parse({ timeline: { clips: [{ id: "c", kind: "video", mediaId: V, in: 0, out: 12 }] } });
    const plan = buildRenderPlan(doc, new Map([[V, { path: f("src.mp4"), kind: "video" as const, hasAudio: true, duration: 12 }]]), dir, f("cancel.mp4"));
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 150);
    await expect(executeRender(plan, { signal: ctrl.signal })).rejects.toThrow(/Cancelado/);
  });
});
