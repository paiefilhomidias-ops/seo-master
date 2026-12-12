import { randomUUID } from "node:crypto";
import { createReadStream, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { asSystem, createDb, fileEvents, files, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { agentReadable, FileCore, LocalDiskStorage, type Actor } from "../src";
import { makeFixtures } from "./fixtures";

const fx = makeFixtures();
let h: DbHandle;
let storage: LocalDiskStorage;
let limit: number | null = null;
let exempt = false;
let core: FileCore;

async function actor(name: string): Promise<Actor> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${name}-${userId}@t.dev`, name }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name, createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  return { userId, workspaceId };
}
const up = (file: string, name = file) => ({ stream: createReadStream(fx.p(file)), name });

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
  storage = new LocalDiskStorage(mkdtempSync(join(tmpdir(), "sm-files-store-")));
  core = new FileCore({ db: h.db, storage, quota: async () => ({ limitBytes: limit, exempt, planName: "Free" }), reserveBytes: 0, log: { error: () => {} } });
});
afterAll(async () => {
  core.stop();
  await h.close();
});

describe("núcleo de arquivos", () => {
  it("envio validado, processamento assíncrono, deduplicação e isolamento", async () => {
    const A = await actor("A");
    const B = await actor("B");
    const f = await core.ingest(A, up("doc.pdf", "relatório.pdf"));
    expect(f).toMatchObject({ status: "pending", extension: "pdf", mimeType: "application/pdf", version: 1 });
    expect((f.scan as { verdict: string }).verdict).toBe("clean");
    await core.idle();
    const [ready] = await withUser(h.db, A.userId, (tx) => tx.select().from(files).where(eq(files.id, f.id)));
    expect(ready).toMatchObject({ status: "ready" });
    expect(ready!.textExcerpt).toContain("Relatorio trimestral");

    // Mesmo conteúdo: novo registro, mesmo objeto armazenado (sem cópia), prévia reaproveitada.
    const twin = await core.ingest(A, up("doc.pdf", "copia.pdf"));
    expect(twin.storageKey).toBe(f.storageKey);
    expect(twin.status).toBe("ready");
    expect(await withUser(h.db, A.userId, (tx) => core.storedBytes(tx, A.workspaceId))).toBe(f.size);

    // Outro usuário não enxerga (RLS).
    const seen = await withUser(h.db, B.userId, (tx) => tx.select().from(files).where(eq(files.id, f.id)));
    expect(seen).toHaveLength(0);

    // Conteúdo bloqueado não é armazenado e o bloqueio fica registrado.
    await expect(core.ingest(A, up("eicar.txt"))).rejects.toMatchObject({ reason: "security" });
    const ev = await withUser(h.db, A.userId, (tx) => tx.select().from(fileEvents).where(eq(fileEvents.workspaceId, A.workspaceId)));
    expect(ev.some((e) => e.action === "upload_blocked")).toBe(true);
    await expect(core.ingest(A, up("img.png", "foto.jpg"))).rejects.toThrow(/não corresponde/);
  });

  it("cota do plano, proprietário sem limite de plano", async () => {
    const A = await actor("Q");
    limit = 500;
    await expect(core.ingest(A, up("img.png"))).rejects.toMatchObject({ reason: "quota" });
    exempt = true;
    const ok = await core.ingest(A, up("img.png"));
    expect(ok.status).toBe("pending");
    limit = null;
    exempt = false;
    await core.idle();
  });

  it("versões, restauração, lixeira e exclusão definitiva com contagem de referências", async () => {
    const A = await actor("V");
    const v1 = await core.ingest(A, up("notes.md", "plano.md"));
    await core.idle();
    await expect(core.ingestPath(A, (await core.receive(A, up("img.png"))), "img.png", { replace: v1 })).rejects.toThrow(/mesmo tipo/);
    const v2 = await core.ingestPath(A, await core.receive(A, up("data.csv", "x.md")), "x.md", { replace: v1 }).catch(() => null);
    // csv renomeado para .md é texto válido; vira v2 com o nome do documento.
    expect(v2).toMatchObject({ version: 2, name: "plano.md", previousVersionId: v1.id });
    const chain = await withUser(h.db, A.userId, (tx) => core.chain(tx, A, v1.id));
    expect(chain.map((c) => c.version)).toEqual([2, 1]);
    const v3 = await core.restoreVersion(A, v2!.id, v1.id);
    expect(v3).toMatchObject({ version: 3, storageKey: v1.storageKey });
    await core.idle();

    // Agente só lê arquivos prontos e liberados.
    const readable = await withUser(h.db, A.userId, (tx) => tx.select({ id: files.id }).from(files).where(agentReadable("research-agent")));
    expect(readable.map((r) => r.id)).toContain(v3.id);
    expect(readable.map((r) => r.id)).not.toContain(v1.id);

    await core.trash(A, v3.id);
    const [t] = await withUser(h.db, A.userId, (tx) => tx.select().from(files).where(eq(files.id, v1.id)));
    expect(t!.deletedAt).not.toBeNull();
    await core.restore(A, v3.id);

    const path = storage.localPath(v1.storageKey);
    expect(existsSync(path)).toBe(true);
    await core.purge(A, v3.id);
    expect(existsSync(path)).toBe(false);
    const rows = await withUser(h.db, A.userId, (tx) => tx.select().from(files).where(eq(files.workspaceId, A.workspaceId)));
    expect(rows.every((r) => r.purgedAt)).toBe(true);
    expect(await withUser(h.db, A.userId, (tx) => core.storedBytes(tx, A.workspaceId))).toBe(0);
  });
});
