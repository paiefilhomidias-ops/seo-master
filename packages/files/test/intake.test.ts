import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanupDerived, identify, IntakeError, lineDiff, processFile, scanFile, zipFindings } from "../src";
import { makeFixtures } from "./fixtures";

const fx = makeFixtures();
const id = (file: string, name = file) => identify(fx.p(file), name);

describe("identificação do tipo real", () => {
  it("aceita formatos reais", async () => {
    expect(await id("img.png")).toMatchObject({ ext: "png", family: "image" });
    expect(await id("img.jpg", "foto.jpeg")).toMatchObject({ ext: "jpeg", mime: "image/jpeg" });
    expect(await id("tone.mp3")).toMatchObject({ family: "audio" });
    expect(await id("tone.wav")).toMatchObject({ ext: "wav" });
    expect(await id("clip.mp4")).toMatchObject({ family: "video" });
    expect(await id("doc.pdf")).toMatchObject({ family: "document" });
    expect(await id("doc.docx")).toMatchObject({ ext: "docx", family: "document" });
    expect(await id("sheet.xlsx")).toMatchObject({ family: "spreadsheet" });
    expect(await id("deck.pptx")).toMatchObject({ family: "presentation" });
    expect(await id("data.csv")).toMatchObject({ family: "spreadsheet" });
    expect(await id("notes.md")).toMatchObject({ ext: "md" });
    expect(await id("safe.svg")).toMatchObject({ family: "image" });
    expect((await id("bundle.zip")).zip?.map((e) => e.name).sort()).toEqual(["a.txt", "b/", "b/c.md"]);
  });

  it("recusa extensão que não corresponde ao conteúdo", async () => {
    await expect(id("img.png", "foto.jpg")).rejects.toThrow(/não corresponde/);
    await expect(id("fake.pdf")).rejects.toThrow(/não corresponde/);
    await expect(id("fake.docx")).rejects.toThrow(/estrutura de um .docx/);
    await expect(id("bad.json")).rejects.toThrow(/JSON inválido/);
    await expect(id("img.png", "musica.mp3")).rejects.toBeInstanceOf(IntakeError);
    await expect(id("notes.md", "app.exe")).rejects.toThrow(/não suportado/);
    await expect(id("evil.png")).rejects.toMatchObject({ reason: "security" });
  });
});

describe("verificação de segurança", () => {
  it("bloqueia conteúdo perigoso e libera o limpo", async () => {
    expect((await scanFile(fx.p("eicar.txt"), await id("eicar.txt"))).verdict).toBe("blocked");
    expect((await scanFile(fx.p("evil.svg"), await id("evil.svg"))).findings.join(" ")).toMatch(/script/i);
    expect((await scanFile(fx.p("macro.docx"), await id("macro.docx"))).verdict).toBe("blocked");
    expect((await scanFile(fx.p("exe.zip"), await id("exe.zip"))).verdict).toBe("blocked");
    for (const f of ["doc.pdf", "doc.docx", "bundle.zip", "safe.svg", "img.png"]) expect((await scanFile(fx.p(f), await id(f))).verdict).toBe("clean");
  });

  it("detecta bomba de compressão e caminhos perigosos", () => {
    const big = { compressed: 1000, uncompressed: 5 * 1024 ** 3, encrypted: false, method: 8, dir: false };
    expect(zipFindings([{ name: "x.bin", ...big }], false).join(" ")).toMatch(/compress|descompact/i);
    expect(zipFindings([{ name: "../../etc/passwd", ...big, uncompressed: 10 }], false).join(" ")).toMatch(/caminho/i);
  });
});

describe("processamento e pré-visualização", () => {
  const run = async (file: string) => {
    const i = await id(file);
    return processFile({ path: fx.p(file), name: file, ext: i.ext, mime: i.mime, zip: i.zip, keyPrefix: "ws/derived/sha" });
  };

  it("extrai texto e gera prévias reais", async () => {
    const pdf = await run("doc.pdf");
    expect(pdf.text).toContain("Relatorio trimestral");
    expect(pdf.preview).toMatchObject({ kind: "pages", pages: 1 });
    expect(pdf.derived.length).toBeGreaterThanOrEqual(1);
    await cleanupDerived(pdf);

    const docx = await run("doc.docx");
    expect(docx.text).toContain("Roteiro do episodio um");
    await cleanupDerived(docx);

    const xlsx = await run("sheet.xlsx");
    expect(xlsx.preview).toMatchObject({ kind: "sheet", sheets: ["Dados"] });
    const data = JSON.parse(await readFile(xlsx.derived.find((d) => d.key.endsWith("sheet.json"))!.path, "utf8"));
    expect(JSON.stringify(data)).toContain("Intro");
    await cleanupDerived(xlsx);

    const pptx = await run("deck.pptx");
    expect(pptx.text).toContain("Slide de abertura");
    await cleanupDerived(pptx);

    const img = await run("img.png");
    expect(img.preview).toMatchObject({ kind: "image", width: 320, height: 200 });
    await cleanupDerived(img);

    const mp3 = await run("tone.mp3");
    expect(mp3.preview).toMatchObject({ kind: "audio", playable: true });
    expect(mp3.preview.durationSec).toBeGreaterThan(0.5);

    const mp4 = await run("clip.mp4");
    expect(mp4.preview).toMatchObject({ kind: "video", playable: true, width: 160 });
    await cleanupDerived(mp4);

    const zip = await run("bundle.zip");
    expect(zip.preview).toMatchObject({ kind: "archive", entries: 2 });
    await cleanupDerived(zip);

    const md = await run("notes.md");
    expect(md.preview.kind).toBe("markdown");
    expect(md.text).toContain("18 a 25");
  });

  it("compara versões de texto", () => {
    const d = lineDiff("a\nb\nc", "a\nB\nc\nd");
    expect(d.lines.filter((x) => x.op !== "same").length).toBeGreaterThan(0);
  });
});

export const scratch = mkdtempSync(join(tmpdir(), "sm-files-"));
