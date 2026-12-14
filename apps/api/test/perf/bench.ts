/**
 * Benchmark reproduzível da API (Bloco 32). Sobe a aplicação real (Fastify + Postgres embarcado),
 * semeia volume (projetos, tarefas, conversas longas, notificações, arquivos) e mede:
 *  - latência (p50/p95/p99) e vazão das rotas mais usadas, com concorrência;
 *  - chats: abrir uma conversa de milhares de mensagens (última página e páginas anteriores);
 *  - várias gerações de chat simultâneas (fila/concorrência do Agent Core com IA de teste de latência fixa);
 *  - consultas lentas registradas pelo monitor e auditoria de índices (chaves estrangeiras sem índice).
 * A IA é o provedor de TESTE com atraso fixo: mede a plataforma, não o modelo.
 *
 *   pnpm --filter @seo-master/api exec tsx test/perf/bench.ts [saida.json]
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { sql } from "drizzle-orm";
import { FakeProvider } from "@seo-master/ai";
import { agentConversations, agentMessages, asSystem, notifications, projects, workTasks, type Database } from "@seo-master/db";
import { buildApp } from "../../src/app";
import { loadConfig } from "../../src/config";

const SIZES = { projects: 200, tasks: 3_000, conversations: 300, longChat: 5_000, notifications: 2_000 };
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 200);
const CONCURRENCY = Number(process.env.BENCH_CONCURRENCY ?? 16);
const AI_DELAY_MS = 150;
/** Colunas de autoria (apontam para usuários) — deixadas sem índice de propósito (ver 0059_perf_indexes.sql). */
const AUTHORSHIP = /\.(created_by|updated_by|added_by|decided_by|hired_by|actor_id|actor_user_id|approved_by|deleted_by|uploaded_by|requested_by|granted_by|connected_by|author_id)$/;

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10 : 0;
};

async function main() {
  const out = process.argv[2];
  const dataDir = mkdtempSync(join(tmpdir(), "seo-bench-"));
  const ai = new FakeProvider({ inputTokens: 500, outputTokens: 200 }).on("workspace.chat.*", async () => {
    await new Promise((r) => setTimeout(r, AI_DELAY_MS));
    return { reply: "[teste] Resposta de benchmark com algumas frases para simular uma resposta real do assistente." };
  });
  const config = loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dataDir, ABUSE_REQUESTS_PER_MINUTE: "1000000", ABUSE_WRITES_PER_MINUTE: "1000000", PLATFORM_ADMIN_EMAILS: "demo-b@seomaster.local" } as NodeJS.ProcessEnv);
  const app = await buildApp(config, { ai, background: false });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}/api`;
  const headers = { cookie: "sm_dev_user=demo-a", origin: "http://localhost:3100" };
  const get = (path: string) => fetch(base + path, { headers }).then(async (r) => ({ status: r.status, body: await r.text() }));
  const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

  // Sessão (cria o workspace do usuário de demonstração).
  const session = JSON.parse((await get("/session")).body) as { user: { id: string }; workspace: { id: string } };
  const userId = session.user.id;
  const workspaceId = session.workspace.id;
  const db = (app as unknown as { admin: { d: { db: Database } } }).admin.d.db;

  // ---------- Semeadura em massa ----------
  const t0 = performance.now();
  const projectIds = await asSystem(db, async (tx) => {
    const rows = await tx.insert(projects).values(Array.from({ length: SIZES.projects }, (_, i) => ({ workspaceId, name: `Projeto ${i}`, createdBy: userId }))).returning({ id: projects.id });
    return rows.map((r) => r.id);
  });
  await asSystem(db, async (tx) => {
    for (let i = 0; i < SIZES.tasks; i += 500)
      await tx.insert(workTasks).values(Array.from({ length: Math.min(500, SIZES.tasks - i) }, (_, k) => ({ workspaceId, title: `Tarefa ${i + k}`, createdBy: userId, projectId: projectIds[(i + k) % projectIds.length]! })));
  });
  const convIds = await asSystem(db, async (tx) =>
    (await tx.insert(agentConversations).values(Array.from({ length: SIZES.conversations }, (_, i) => ({ workspaceId, title: `Conversa ${i}`, createdBy: userId }))).returning({ id: agentConversations.id })).map((r) => r.id),
  );
  const longChat = convIds[0]!;
  await asSystem(db, async (tx) => {
    for (let i = 0; i < SIZES.longChat; i += 500)
      await tx.insert(agentMessages).values(Array.from({ length: Math.min(500, SIZES.longChat - i) }, (_, k) => ({ workspaceId, conversationId: longChat, role: (i + k) % 2 ? ("assistant" as const) : ("user" as const), content: `Mensagem ${i + k} `.repeat(40), status: "complete" as const })));
    // Uma mensagem por conversa (a lista mostra a última de cada).
    await tx.insert(agentMessages).values(convIds.slice(1).map((c) => ({ workspaceId, conversationId: c, role: "user" as const, content: "Olá" })));
    for (let i = 0; i < SIZES.notifications; i += 500)
      await tx.insert(notifications).values(Array.from({ length: Math.min(500, SIZES.notifications - i) }, (_, k) => ({ workspaceId, userId, kind: "system", title: `Aviso ${i + k}` })));
    await tx.execute(sql`analyze`);
  });
  const seedMs = Math.round(performance.now() - t0);

  // ---------- Latência das rotas ----------
  const routes: Record<string, string> = {
    session: "/session",
    "nav.dashboard": "/nav/dashboard",
    "nav.search": "/nav/search?q=Projeto%2012",
    "workspace.hub": "/workspace/hub",
    "projects.list": "/workspace/projects",
    "conversations.list": "/workspace/conversations",
    "chat.lastPage": `/workspace/conversations/${longChat}`,
    "chat.olderPage": `/workspace/conversations/${longChat}?before=2500`,
    "tasks.page": "/workspace/tasks-page",
    "files.list": "/files/list",
    "notifications.count": "/workspace/notifications/count",
    "notifications.list": "/workspace/notifications?unread=1",
  };
  const latency: Record<string, { p50: number; p95: number; p99: number; rps: number; errors: number; bytes: number }> = {};
  for (const [name, path] of Object.entries(routes)) {
    for (let i = 0; i < 5; i++) await get(path); // aquecimento
    const times: number[] = [];
    let errors = 0;
    let bytes = 0;
    const start = performance.now();
    let next = 0;
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (next < ROUNDS) {
          next++;
          const s = performance.now();
          const r = await get(path);
          times.push(performance.now() - s);
          if (r.status >= 400) errors++;
          bytes = r.body.length;
        }
      }),
    );
    const secs = (performance.now() - start) / 1000;
    latency[name] = { p50: pct(times, 50), p95: pct(times, 95), p99: pct(times, 99), rps: Math.round(ROUNDS / secs), errors, bytes };
  }

  // ---------- Gerações simultâneas (chat) ----------
  const N = 24;
  const sendStart = performance.now();
  const created = await Promise.all(Array.from({ length: N }, (_, i) => post("/workspace/conversations", { text: `Pergunta ${i}`, attachmentIds: [] })));
  const ids = created.map((c) => (c.body as { id?: string; conversation?: { id: string } })?.id ?? (c.body as { conversation?: { id: string } })?.conversation?.id).filter(Boolean) as string[];
  const acceptMs = Math.round(performance.now() - sendStart);
  const done = new Map<string, number>();
  while (done.size < ids.length && performance.now() - sendStart < 120_000) {
    for (const id of ids) {
      if (done.has(id)) continue;
      const c = JSON.parse((await get(`/workspace/conversations/${id}`)).body) as { messages?: { status: string }[] };
      if (c.messages?.length && !c.messages.some((m) => m.status === "generating")) done.set(id, performance.now() - sendStart);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  const chatConcurrency = { createStatus: [...new Set(created.map((c) => c.status))], bodyKeys: Object.keys((created[0]?.body as object) ?? {}).slice(0, 8), conversations: N, accepted: ids.length, acceptAllMs: acceptMs, completed: done.size, p50DoneMs: pct([...done.values()], 50), maxDoneMs: Math.round(Math.max(0, ...done.values())), aiDelayMs: AI_DELAY_MS };

  // ---------- Índices e monitor ----------
  const missingFkIndexes = await asSystem(db, async (tx) => {
    const r = await tx.execute(sql`
      select c.conrelid::regclass::text as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and array_length(c.conkey, 1) = 1
        and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])
      order by 1, 2`);
    return ((r as unknown as { rows: { tbl: string; col: string }[] }).rows ?? []).map((x) => `${x.tbl}.${x.col}`);
  });
  // Painel de desempenho: negado a quem não é administrador; lido pelo administrador (demo-b).
  const perf = await get("/admin/performance");
  const adminPerf = await fetch(base + "/admin/performance", { headers: { cookie: "sm_dev_user=demo-b", origin: headers.origin } }).then(async (r) => ({ status: r.status, body: (await r.json().catch(() => null)) as Record<string, unknown> | null }));
  const perfApp = (app as unknown as { perf: { db: { snapshot: (n?: number) => unknown } } }).perf;
  const queries = perfApp?.db.snapshot(25) ?? null;
  const result = {
    at: new Date().toISOString(), node: process.version, sizes: SIZES, rounds: ROUNDS, concurrency: CONCURRENCY, seedMs,
    latency, chatConcurrency, missingFkIndexes: { count: missingFkIndexes.length, excludingAuthorship: missingFkIndexes.filter((x) => !AUTHORSHIP.test(x)).length, sample: missingFkIndexes.slice(0, 300) },
    memoryMb: Math.round(process.memoryUsage().rss / 1048576), performanceEndpoint: { nonAdmin: perf.status, admin: adminPerf.status }, panel: adminPerf.body ? { process: adminPerf.body.process, queues: adminPerf.body.queues, storage: adminPerf.body.storage, requestsSlowest: (adminPerf.body.requests as { slowest?: unknown[] })?.slowest?.slice(0, 8) } : null, queries,
  };
  console.log(JSON.stringify({ ...result, queries: undefined, panel: undefined, missingFkIndexes: { count: missingFkIndexes.length, excludingAuthorship: missingFkIndexes.filter((x) => !AUTHORSHIP.test(x)).length } }, null, 2));
  if (out) writeFileSync(out, JSON.stringify(result, null, 2));
  await app.close();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
