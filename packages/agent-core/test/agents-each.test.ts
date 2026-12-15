import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { AIError, FakeProvider } from "@seo-master/ai";
import { MARKETPLACE_AGENTS, SYSTEM_AGENTS, type AgentDefinition } from "@seo-master/agents";
import { CreditService } from "@seo-master/billing";
import { agentRuns, asSystem, createDb, usageEvents, users, withUser, workspaceMembers, workspaces, type DbHandle, type Tx } from "@seo-master/db";
import { MarketplaceService } from "@seo-master/module-agents";
import { z } from "zod";
import { AgentCoreService, hasTool, pickModels, type AgentRef, type AgentResolverPort, type CoreActor, type CoreTool } from "../src";

type SystemSlug = Extract<AgentRef, { kind: "system" }>["slug"];

/*
 * Bloco 33 — cada agente testado individualmente pelo Agent Core.
 *
 * Todas as respostas aqui vêm do FakeProvider (provedor "fake", modelo "fake"):
 * são SIMULADAS. O teste verifica o caminho real da plataforma (instruções,
 * seleção de modelo, permissões, registro da execução, cobrança e falhas), não
 * a qualidade de uma resposta de IA real. Cada execução gravada leva o
 * modelo "fake" (e o consumo, o provedor "fake"), o que a distingue de uma
 * execução real.
 */

let h: DbHandle;
const TOOLS: CoreTool[] = ["web_research", "vision", "file_reading"];
const Reply = z.object({ reply: z.string() });

async function makeActor(name: string): Promise<CoreActor> {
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

function setup(ai: FakeProvider) {
  const credits = new CreditService(h.db);
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const d = market.directory;
  const resolver: AgentResolverPort = {
    catalog: () => d.catalog(),
    activeForWorkspace: (tx: Tx, ws: string) => d.activeForWorkspace(tx, ws),
    forProject: (tx: Tx, ws: string, p: string) => d.forProject(tx, ws, p),
    allForWorkspace: (tx: Tx, ws: string) => d.allForWorkspace(tx, ws) as never,
  };
  const svc = new AgentCoreService({ db: h.db, ai, credits, resolver, configured: { anthropic: true }, retry: { attempts: 3, baseDelayMs: 0 }, log: { error: () => {} } });
  return { core: svc.core, market };
}

const runOf = (a: CoreActor, id: string) => withUser(h.db, a.userId, (tx) => tx.select().from(agentRuns).where(eq(agentRuns.id, id))).then((r) => r[0]!);

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("Bloco 33 — agentes de sistema, um a um (respostas simuladas)", () => {
  it("há agentes de sistema com slug único e instruções próprias", () => {
    expect(SYSTEM_AGENTS.length).toBeGreaterThan(5);
    expect(new Set(SYSTEM_AGENTS.map((a) => a.slug)).size).toBe(SYSTEM_AGENTS.length);
    for (const a of SYSTEM_AGENTS) expect(a.instructions.trim().length, a.slug).toBeGreaterThan(10);
  });

  for (const sys of SYSTEM_AGENTS) {
    const agent = { ...sys, slug: sys.slug as SystemSlug };
    it(`${agent.slug}: instruções, modelo, registro, cobrança e falha`, async () => {
      const A = await makeActor(agent.slug);
      const ai = new FakeProvider({ inputTokens: 2_000, outputTokens: 500 });
      const { core } = setup(ai);
      const purpose = `qa.${agent.slug}`;
      ai.on(purpose, () => ({ reply: `ok ${agent.slug}` }));

      // Sem instrução de tarefa: valem as instruções do próprio agente.
      const r = await core.execute(A, { agent: { kind: "system", slug: agent.slug }, module: agent.module, purpose, messages: [{ role: "user", content: "teste" }], schema: Reply, idempotencyKey: `qa:${agent.slug}` });
      expect(r.data.reply).toBe(`ok ${agent.slug}`);
      const sys = ai.calls.at(-1)!.system ?? "";
      expect(sys).toContain(agent.instructions);
      expect(sys).toContain("<regras_de_seguranca>");

      // Com instrução de tarefa do módulo: ela substitui a identidade, mantendo as regras de segurança.
      await core.execute(A, { agent: { kind: "system", slug: agent.slug }, module: agent.module, purpose, system: `TAREFA-${agent.slug}`, messages: [{ role: "user", content: "teste" }], schema: Reply });
      expect(ai.calls.at(-1)!.system).toContain(`TAREFA-${agent.slug}`);
      expect(ai.calls.at(-1)!.system).toContain("<regras_de_seguranca>");

      const run = await runOf(A, r.runId!);
      expect(run).toMatchObject({ status: "succeeded", agentSlug: agent.slug, agentKind: "system", module: agent.module, attempts: 1, model: "fake" });
      expect(run.requestedModel).toBe(pickModels({ kind: "system", slug: agent.slug }).primary);
      expect(run.output).toEqual({ reply: `ok ${agent.slug}` });
      expect(run.credits).toBeGreaterThan(0);
      // Marca de execução simulada: modelo "fake" na execução e no consumo registrado.
      const usage = await withUser(h.db, A.userId, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.purpose, purpose)));
      expect(usage.length).toBe(2);
      expect(usage.every((u) => u.model === "fake")).toBe(true);

      // Falha definitiva: registrada como falha, sem resultado inventado.
      ai.on(`${purpose}.fail`, () => {
        throw new AIError("Resposta inválida do provedor.", "invalid_output");
      });
      await expect(core.execute(A, { agent: { kind: "system", slug: agent.slug }, module: agent.module, purpose: `${purpose}.fail`, messages: [{ role: "user", content: "x" }], schema: Reply })).rejects.toBeTruthy();
      const failed = await withUser(h.db, A.userId, (tx) => tx.select().from(agentRuns).where(eq(agentRuns.purpose, `${purpose}.fail`)));
      expect(failed[0]).toMatchObject({ status: "failed", output: null, agentSlug: agent.slug });
    });
  }
});

describe("Bloco 33 — agentes do Marketplace, um a um (respostas simuladas)", () => {
  it("catálogo com slugs únicos, instruções e modelo implementado", () => {
    expect(new Set(MARKETPLACE_AGENTS.map((a) => a.slug)).size).toBe(MARKETPLACE_AGENTS.length);
    for (const a of MARKETPLACE_AGENTS) {
      expect(a.instructions.trim().length, a.slug).toBeGreaterThan(20);
      expect(pickModels({ kind: "hired", def: a, hireId: "x" }).primary, a.slug).toBeTruthy();
    }
  });

  for (const agent of MARKETPLACE_AGENTS as AgentDefinition[]) {
    it(`${agent.slug}: contratação, identidade, ferramentas autorizadas, modelo, registro e repetição`, async () => {
      const A = await makeActor(agent.slug);
      const ai = new FakeProvider({ inputTokens: 3_000, outputTokens: 800 });
      const { core, market } = setup(ai);

      if (agent.available === false) {
        await expect(core.execute(A, { agent: { kind: "hired", def: agent, hireId: randomUUID() }, module: "qa", purpose: "qa.x", messages: [{ role: "user", content: "x" }], schema: Reply })).rejects.toMatchObject({ code: "agent_unavailable" });
        expect(ai.calls).toHaveLength(0);
        return;
      }

      await market.hire(A, agent.slug);
      const hire = (await market.hires(A)).find((x) => x.agent.slug === agent.slug);
      expect(hire, "contratação registrada").toBeTruthy();
      const ref = { kind: "hired" as const, def: agent, hireId: hire!.hireId };
      const purpose = `qa.${agent.slug}`;

      // Transitório duas vezes, depois responde: repetição registrada.
      let n = 0;
      ai.on(purpose, () => {
        if (++n < 3) throw new AIError("Falha no provedor de IA (503).", "provider_error", true);
        return { reply: `ok ${agent.slug}` };
      });
      const r = await core.execute(A, { agent: ref, module: "qa", purpose, system: `TAREFA-${agent.slug}`, messages: [{ role: "user", content: "teste" }], schema: Reply, idempotencyKey: `qa:${agent.slug}` });
      expect(r).toMatchObject({ data: { reply: `ok ${agent.slug}` }, attempts: 3, reused: false });
      const sys = ai.calls.at(-1)!.system ?? "";
      expect(sys).toContain(agent.name); // identidade do agente
      expect(sys).toContain(`TAREFA-${agent.slug}`);
      expect(sys).toContain("<regras_de_seguranca>");

      const run = await runOf(A, r.runId!);
      expect(run).toMatchObject({ status: "succeeded", agentSlug: agent.slug, agentKind: "marketplace", attempts: 3, model: "fake" });
      expect(run.requestedModel).toBe(pickModels(ref).primary);
      expect(run.output).toEqual({ reply: `ok ${agent.slug}` });
      expect(run.credits).toBeGreaterThan(0);
      expect(run.tools ?? []).toEqual(hasTool(agent, "web_research") && agent.webResearch ? expect.arrayContaining(["web_research"]) : expect.any(Array));

      // Ferramentas: só as autorizadas na definição; recusa antes de chamar a IA.
      ai.on(`${purpose}.tool`, () => ({ reply: "ferramenta" }));
      for (const t of TOOLS) {
        const before = ai.calls.length;
        const p = core.execute(A, { agent: ref, module: "qa", purpose: `${purpose}.tool`, messages: [{ role: "user", content: "x" }], schema: Reply, tools: [t] });
        if (hasTool(agent, t)) {
          await expect(p, `${agent.slug} deveria poder usar ${t}`).resolves.toMatchObject({ data: { reply: "ferramenta" } });
        } else {
          await expect(p, `${agent.slug} não deveria poder usar ${t}`).rejects.toMatchObject({ code: "permission_denied" });
          expect(ai.calls.length).toBe(before);
        }
      }
    });
  }
});
