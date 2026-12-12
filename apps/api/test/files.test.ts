import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions } from "fastify";
import { FakeProvider } from "@seo-master/ai";
import { CapturingMailer } from "@seo-master/module-security/testing";
import { buildApp } from "../src/app";
import { loadConfig } from "../src/config";
import { makeFixtures } from "../../../packages/files/test/fixtures";

/**
 * Bloco 30 — File & Storage pela API real: envio direto e em partes, tipo real, segurança,
 * processamento e pré-visualização, pastas, versões, compartilhamento, links, lixeira,
 * exclusão definitiva com aprovação e isolamento entre contas.
 */
const ORIGIN = "http://localhost:3000";
const PW = "cavalo-correto-bateria";
let app: FastifyInstance;
const fx = makeFixtures();

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "sm-files-api-"));
  app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "password", DATA_DIR: dir, APP_PUBLIC_URL: ORIGIN }), { ai: new FakeProvider(), db: { kind: "pglite" }, background: false, mailer: new CapturingMailer() });
  await app.ready();
});
afterAll(async () => {
  await app?.close();
});

type Who = { cookie: string; email: string };
const req = (o: InjectOptions & { as?: Who }) => app.inject({ ...o, headers: { origin: ORIGIN, ...(o.as ? { cookie: o.as.cookie } : {}), ...(o.headers as Record<string, string> | undefined) } });
let n = 0;
async function register(name: string): Promise<Who> {
  const email = `arq${++n}@exemplo.dev`;
  const r = await req({ method: "POST", url: "/api/auth/register", payload: { name, email, password: PW, acceptTerms: true }, headers: { "x-forwarded-for": `10.9.0.${n}` } });
  expect(r.statusCode).toBe(200);
  const c = r.cookies.find((x) => x.name === "sm_session")!;
  return { cookie: `sm_session=${c.value}`, email };
}
async function approved(o: InjectOptions & { as: Who }) {
  const first = await req(o);
  if (first.statusCode !== 428) return first;
  const ap = first.json().error.details.approval;
  expect((await req({ method: "POST", url: `/api/security/approvals/${ap.id}/confirm`, as: o.as, payload: ap.requiresPassword ? { password: PW } : {} })).statusCode).toBe(200);
  return req({ ...o, headers: { ...(o.headers as Record<string, string> | undefined), "x-approval-id": ap.id } });
}
function multipart(name: string, content: Buffer, type = "application/octet-stream") {
  const boundary = "----smfiles";
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), content, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { payload: body, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
const upload = (as: Who, file: string, name = file, url = "/api/files/upload") => req({ method: "POST", url, as, ...multipart(name, readFileSync(fx.p(file))) });
async function ready(as: Who, id: string) {
  for (let i = 0; i < 150; i++) {
    const r = (await req({ method: "GET", url: `/api/files/item/${id}`, as })).json();
    if (r.status === "ready" || r.status === "failed") return r;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error("processamento não terminou");
}

describe("arquivos", () => {
  it("envio validado, processamento real, pré-visualização protegida e isolamento", async () => {
    const A = await register("Ana");
    const B = await register("Bia");
    const up = await upload(A, "doc.pdf", "relatório.pdf");
    expect(up.statusCode).toBe(200);
    const f = up.json();
    expect(f).toMatchObject({ name: "relatório.pdf", extension: "pdf", family: "document", access: "owner", scan: { verdict: "clean" } });
    expect(JSON.stringify(f)).not.toMatch(/storageKey|storage_key|uploads\//);
    const done = await ready(A, f.id);
    expect(done).toMatchObject({ status: "ready", preview: { kind: "pages", pages: 1, hasText: true } });

    const page = await req({ method: "GET", url: `/api/files/item/${f.id}/preview/page-1`, as: A });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toBe("image/png");
    const content = await req({ method: "GET", url: `/api/files/item/${f.id}/content`, as: A });
    expect(content.statusCode).toBe(200);
    expect(content.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(content.headers["content-security-policy"])).toContain("sandbox");
    const ranged = await req({ method: "GET", url: `/api/files/item/${f.id}/content`, as: A, headers: { range: "bytes=0-3" } });
    expect(ranged.statusCode).toBe(206);
    expect(ranged.body).toBe("%PDF");

    // Outra conta: não vê, não baixa, não lista.
    expect((await req({ method: "GET", url: `/api/files/item/${f.id}`, as: B })).statusCode).toBe(404);
    expect((await req({ method: "GET", url: `/api/files/item/${f.id}/content`, as: B })).statusCode).toBe(404);
    expect((await req({ method: "GET", url: "/api/files/list", as: B })).json().total).toBe(0);

    // Tipo real e segurança.
    const fake = await upload(A, "img.png", "foto.jpg");
    expect(fake.statusCode).toBe(400);
    expect(fake.json().error.message).toMatch(/não corresponde/);
    const virus = await upload(A, "eicar.txt");
    expect(virus.statusCode).toBe(400);
    expect(virus.json().error.message).toMatch(/segurança/);
    expect((await upload(A, "macro.docx")).statusCode).toBe(400);
    // Anexo de conversa passa pela mesma validação.
    expect((await upload(A, "fake.pdf", "fake.pdf", "/api/files")).statusCode).toBe(415);

    // Duplicado: mesmo conteúdo, sem nova cópia no armazenamento.
    const dup = (await upload(A, "doc.pdf", "copia.pdf")).json();
    const detail = (await req({ method: "GET", url: `/api/files/item/${dup.id}`, as: A })).json();
    expect(detail.duplicates.map((d: { id: string }) => d.id)).toContain(f.id);
    const usage = (await req({ method: "GET", url: "/api/files/usage", as: A })).json();
    expect(usage.storedBytes).toBe(f.size);
    expect(usage.usedBytes).toBe(f.size * 2);
  });

  it("envio em partes retomável, pastas, versões, compartilhamento, links e lixeira", async () => {
    const A = await register("Caio");
    const B = await register("Duda");
    // Arquivo real > 8 MB (WAV de 100 s) em duas partes.
    const wav = join(fx.dir, "long.wav");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=100", "-ac", "1", "-ar", "44100", wav]);
    const buf = readFileSync(wav);
    const s0 = await req({ method: "POST", url: "/api/files/uploads", as: A, payload: { name: "narracao.wav", size: buf.length, type: "audio/wav" } });
    expect(s0.statusCode).toBe(200);
    const sess = s0.json();
    expect(sess.totalParts).toBe(2);
    const part = (i: number) => req({ method: "PUT", url: `/api/files/uploads/${sess.id}/parts/${i}`, as: A, payload: buf.subarray(i * sess.partSize, (i + 1) * sess.partSize), headers: { "content-type": "application/octet-stream" } });
    expect((await part(1)).statusCode).toBe(409);
    expect((await part(0)).json()).toMatchObject({ nextPart: 1, received: sess.partSize });
    expect((await part(0)).json()).toMatchObject({ nextPart: 1 }); // repetir é seguro
    expect((await req({ method: "POST", url: `/api/files/uploads/${sess.id}/complete`, as: A })).statusCode).toBe(400);
    expect((await part(1)).json()).toMatchObject({ nextPart: 2, received: buf.length });
    const comp = await req({ method: "POST", url: `/api/files/uploads/${sess.id}/complete`, as: A });
    expect(comp.statusCode).toBe(200);
    const audio = await ready(A, comp.json().file.id);
    expect(audio).toMatchObject({ family: "audio", size: buf.length, preview: { kind: "audio" } });
    // Cancelar um envio aberto.
    const s1 = (await req({ method: "POST", url: "/api/files/uploads", as: A, payload: { name: "x.mp4", size: 10, type: "" } })).json();
    expect((await req({ method: "DELETE", url: `/api/files/uploads/${s1.id}`, as: A })).statusCode).toBe(204);
    expect((await req({ method: "PUT", url: `/api/files/uploads/${s1.id}/parts/0`, as: A, payload: Buffer.alloc(10), headers: { "content-type": "application/octet-stream" } })).statusCode).toBe(409);

    // Pastas e organização.
    const folder = (await req({ method: "POST", url: "/api/files/folders", as: A, payload: { name: "Roteiros" } })).json();
    const sub = (await req({ method: "POST", url: "/api/files/folders", as: A, payload: { name: "2026", parentId: folder.id } })).json();
    const md = (await upload(A, "notes.md", "plano.md")).json();
    expect((await req({ method: "PATCH", url: `/api/files/item/${md.id}`, as: A, payload: { folderId: sub.id, tags: ["roteiro"], starred: true, name: "plano-final" } })).json()).toMatchObject({ name: "plano-final.md", folderPath: "Roteiros / 2026", tags: ["roteiro"], starred: true });
    const inSub = (await req({ method: "GET", url: `/api/files/list?folderId=${sub.id}`, as: A })).json();
    expect(inSub.files.map((x: { id: string }) => x.id)).toEqual([md.id]);
    expect(inSub.breadcrumb.map((b: { name: string }) => b.name)).toEqual(["Roteiros", "2026"]);
    expect((await req({ method: "GET", url: "/api/files/list?q=roteiro", as: A })).json().total).toBe(1);
    expect((await req({ method: "GET", url: "/api/files/list?family=audio", as: A })).json().total).toBe(1);

    // Versões: nova, comparar, restaurar (histórico preservado).
    const v2 = await req({ method: "POST", url: `/api/files/item/${md.id}/versions`, as: A, ...multipart("qualquer.md", Buffer.from("# Plano\n\nPúblico: jovens de 18 a 30 anos.\n")) });
    expect(v2.statusCode).toBe(200);
    const d2 = v2.json();
    expect(d2).toMatchObject({ version: 2, name: "plano-final.md", folderId: sub.id, tags: ["roteiro"] });
    expect(d2.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    const diff = (await req({ method: "GET", url: `/api/files/item/${d2.id}/diff?from=${md.id}&to=${d2.id}`, as: A })).json();
    expect(diff.lines.some((l: { op: string; text: string }) => l.op === "add" && l.text.includes("18 a 30"))).toBe(true);
    expect((await req({ method: "POST", url: `/api/files/item/${d2.id}/versions`, as: A, ...multipart("x.png", readFileSync(fx.p("img.png"))) })).statusCode).toBe(400);
    const v3 = (await req({ method: "POST", url: `/api/files/item/${d2.id}/versions/${md.id}/restore`, as: A })).json();
    expect(v3).toMatchObject({ version: 3 });

    // Compartilhar com outra conta (só ver): lista "Compartilhados comigo", vê, não baixa.
    const g = await req({ method: "POST", url: `/api/files/item/${v3.id}/grants`, as: A, payload: { email: B.email, permission: "view" } });
    expect(g.statusCode).toBe(200);
    expect(g.json().grants).toHaveLength(1);
    const mine = (await req({ method: "GET", url: "/api/files/list?view=shared_with_me", as: B })).json();
    expect(mine.files.map((x: { id: string; access: string }) => [x.id, x.access])).toEqual([[v3.id, "view"]]);
    expect((await req({ method: "GET", url: `/api/files/item/${v3.id}/content`, as: B })).statusCode).toBe(200);
    expect((await req({ method: "GET", url: `/api/files/item/${v3.id}/content?download=1`, as: B })).statusCode).toBe(403);
    expect((await req({ method: "PATCH", url: `/api/files/item/${v3.id}`, as: B, payload: { name: "hack" } })).statusCode).toBe(403);
    await req({ method: "DELETE", url: `/api/files/grants/${g.json().grants[0].id}`, as: A });
    expect((await req({ method: "GET", url: `/api/files/item/${v3.id}`, as: B })).statusCode).toBe(404);

    // Link temporário (aprovação), acesso sem conta, permissão e revogação.
    const link = await approved({ method: "POST", url: `/api/files/item/${v3.id}/links`, as: A, payload: { permission: "view", days: 7 } });
    expect(link.statusCode).toBe(200);
    const token = link.json().url.split("/compartilhado/")[1];
    const pub = await app.inject({ method: "GET", url: `/api/shared/${token}` });
    expect(pub.json()).toMatchObject({ name: "plano-final.md", permission: "view" });
    expect((await app.inject({ method: "GET", url: `/api/shared/${token}/content` })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/api/shared/${token}/content?download=1` })).statusCode).toBe(403);
    // Texto extraído (pré-visualização sem páginas): só o que foi extraído de verdade, nunca de outra conta.
    const txt = await req({ method: "GET", url: `/api/files/item/${v3.id}/text`, as: A });
    expect(txt.statusCode).toBe(200);
    expect(txt.headers["content-type"]).toContain("text/plain");
    expect(txt.body).toContain("# Plano");
    expect((await app.inject({ method: "GET", url: `/api/shared/${token}/text` })).body).toContain("# Plano");
    expect((await req({ method: "GET", url: `/api/files/item/${v3.id}/text`, as: B })).statusCode).toBe(404);
    expect((await req({ method: "POST", url: `/api/files/item/${v3.id}/links`, as: A, payload: { permission: "view", days: 90 } })).statusCode).toBe(400);
    const det = (await req({ method: "GET", url: `/api/files/item/${v3.id}`, as: A })).json();
    await req({ method: "DELETE", url: `/api/files/links/${det.links[0].id}`, as: A });
    expect((await app.inject({ method: "GET", url: `/api/shared/${token}` })).statusCode).toBe(404);

    // Lixeira: pasta inteira vai e volta; exclusão definitiva exige aprovação e apaga as versões.
    expect((await req({ method: "POST", url: `/api/files/folders/${folder.id}/trash`, as: A })).statusCode).toBe(204);
    const trash = (await req({ method: "GET", url: "/api/files/list?view=trash", as: A })).json();
    expect(trash.files.map((x: { id: string }) => x.id)).toEqual([v3.id]);
    expect(trash.files[0].purgeAt).toBeTruthy();
    await req({ method: "POST", url: `/api/files/folders/${folder.id}/restore`, as: A });
    expect((await req({ method: "GET", url: `/api/files/list?folderId=${sub.id}`, as: A })).json().total).toBe(1);
    const noApproval = await req({ method: "POST", url: `/api/files/item/${v3.id}/purge`, as: A });
    expect(noApproval.statusCode).toBe(428);
    expect((await approved({ method: "POST", url: `/api/files/item/${v3.id}/purge`, as: A })).statusCode).toBe(204);
    expect((await req({ method: "GET", url: `/api/files/item/${v3.id}`, as: A })).statusCode).toBe(404);
    expect((await req({ method: "GET", url: `/api/files/item/${md.id}`, as: A })).statusCode).toBe(404);
  });
});
