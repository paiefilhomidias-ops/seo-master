/**
 * Servidor da API para testes E2E de interface (Playwright) com o provedor
 * de IA de TESTE (respostas roteirizadas). Não usar como demonstração da IA.
 *   pnpm --filter @seo-master/api exec tsx test/e2e-server.ts
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeProvider } from "@seo-master/ai";
import type { Briefing } from "@seo-master/contracts";
import { buildApp } from "../src/app";
import { loadConfig } from "../src/config";

const none = {
  idea: null, goal: null, audience: null, niche: null, format: null, duration: null, visualStyle: null,
  narrativeStyle: null, newReferences: [], newConstraints: [], newPreferences: [], newNotes: [], skippedTopics: [],
};

const ai = new FakeProvider({ inputTokens: 3_000, outputTokens: 800 }) // ≈ 3 créditos por chamada
  .on("ideas.interview_turn", () => ({
    reply: "[teste] Qual é o objetivo principal: ganhar inscritos, vender um produto ou outro?",
    title: "[teste] Série de finanças",
    updates: { ...none, idea: "Série de Shorts de finanças", format: "YouTube Shorts", newConstraints: ["Não indicar investimentos específicos"] },
    readyForBriefing: false,
  }))
  .on("ideas.interview_turn", () => ({
    reply: "[teste] Perfeito, vou organizar tudo no briefing.",
    title: null,
    updates: { ...none, goal: "Ganhar inscritos", audience: "Jovens de 18 a 25 anos", newPreferences: ["Legendas grandes"] },
    readyForBriefing: true,
  }));

const briefing: Briefing = {
  projectName: "[teste] Finanças em 60 segundos",
  coreIdea: "Série de Shorts que explica um conceito de finanças pessoais por episódio.",
  objective: "Ganhar inscritos",
  targetAudience: "Jovens de 18 a 25 anos",
  niche: "Finanças pessoais",
  format: "YouTube Shorts",
  visualStyle: "Minimalista, fundo escuro",
  narrativeStyle: "Didático e direto",
  estimatedDuration: "45–60 s",
  references: [],
  requirements: [],
  constraints: [],
  attachments: [],
  notes: ["Publicar 3 vezes por semana (sugestão)"],
};
ai.on("ideas.briefing", () => briefing);
ai.on("ideas.briefing_revision", () => ({ reply: "[teste] Ajustei a duração.", revisedBriefing: { ...briefing, estimatedDuration: "30 s" } }));

/* ---------------- Sigma (respostas roteirizadas de teste) ---------------- */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const plan = {
  objective: "[teste] Lançar a série Finanças em 60 segundos",
  summary: "[teste] Primeiro a estratégia; depois roteiro e SEO em paralelo.",
  team: [
    { agentSlug: "research-agent", justification: "Pesquisa dados confiáveis" },
    { agentSlug: "script-agent", justification: "Escreve o roteiro" },
    { agentSlug: "seo-agent", justification: "Cria títulos e tags" },
  ],
  stages: [
    { key: "s1", name: "Estratégia", description: "Definir a série" },
    { key: "s2", name: "Produção", description: "Roteiro e metadados" },
  ],
  tasks: [
    { key: "t1", stageKey: "s1", title: "Pesquisa e estratégia", description: "Pesquise e defina 5 episódios.", agentSlug: "research-agent", dependsOn: [], priority: "high", expectedOutput: "Lista de episódios", qualityCriteria: ["5 episódios"] },
    { key: "t2", stageKey: "s2", title: "Roteiro do episódio 1", description: "Roteiro de 30 s.", agentSlug: "script-agent", dependsOn: ["t1"], priority: "high", expectedOutput: "Roteiro", qualityCriteria: ["Até 30 s"] },
    { key: "t3", stageKey: "s2", title: "Títulos e tags", description: "5 títulos e tags.", agentSlug: "seo-agent", dependsOn: ["t1"], priority: "medium", expectedOutput: "Títulos e tags", qualityCriteria: ["5 títulos"] },
  ],
  qualityCriteria: ["Didático", "Sem indicar investimentos"],
  risks: ["[teste] Tema sensível: evitar recomendações financeiras"],
  recommendedAgents: [{ agentSlug: "shorts-architect", reason: "[teste] Recortar o episódio em Shorts" }],
};
const out = (summary: string, body: string) => ({ summary, deliverable: `## ${summary}\n\n${body}\n\n- Item um\n- Item dois\n\n**Observação:** conteúdo de teste.`, assumptions: [], openQuestions: [] });
let seoRound = 0;
ai.on("sigma.plan", async () => (await wait(400), plan))
  .on("agents.task.research-agent", async () => (await wait(1200), out("[teste] 5 episódios definidos", "Episódios: orçamento, reserva, dívidas, metas, hábitos.")))
  .on("agents.task.script-agent", async () => (await wait(1500), out("[teste] Roteiro do episódio 1", "Gancho: você sabe para onde vai seu dinheiro?")))
  .on("agents.task.seo-agent", async () => (await wait(900), out(`[teste] Títulos v${++seoRound}`, "1. Orçamento em 60 segundos")))
  .on("sigma.review", async (req) => {
    await wait(500);
    const first = JSON.stringify(req.messages).includes("Títulos v1");
    return first
      ? { verdict: "revise", checks: [{ criterion: "5 títulos", met: false, note: "só 1 título" }], contradictions: [], feedback: "[teste] Entregue os 5 títulos pedidos.", memoryNote: null }
      : { verdict: "accept", checks: [{ criterion: "Critérios da tarefa", met: true, note: "" }], contradictions: [], feedback: "[teste] Atende aos critérios.", memoryNote: "[teste] Manter frases curtas" };
  })
  .on("sigma.consolidation", async () => (await wait(600), {
    title: "[teste] Kit de lançamento — Finanças em 60 segundos",
    summary: "[teste] Estratégia da série, roteiro do primeiro episódio e metadados prontos para gravação.",
    sections: [
      { title: "Estratégia da série", content: "Episódios: orçamento, reserva, dívidas, metas, hábitos.", sourceTaskKeys: ["t1"] },
      { title: "Roteiro do episódio 1", content: "Gancho: você sabe para onde vai seu dinheiro?", sourceTaskKeys: ["t2"] },
      { title: "Títulos e tags", content: "1. Orçamento em 60 segundos", sourceTaskKeys: ["t3"] },
    ],
    qualityAssessment: [{ criterion: "Didático", met: true, note: "" }],
    resolvedContradictions: [],
    pendingItems: ["Gravar o episódio 1", "Gerar a narração (bloco futuro)"],
  }))
  .on("agents.chat.script-agent", async () => (await wait(300), { reply: "[teste] **Gancho:** você sabe para onde vai o seu dinheiro?\n\n- Variação 1\n- Variação 2" }))
  .on("agents.chat.research-agent", async () => (await wait(300), { reply: "[teste] Descobertas da pesquisa." }))
  .on("sigma.chat", async () => (await wait(300), { reply: "[teste] O projeto está em andamento conforme o registro de atividades.", actions: [], memory: [], projectName: null }));

const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "development", DATA_DIR: mkdtempSync(join(tmpdir(), "sm-e2e-")) }), { ai });
await app.listen({ port: Number(process.env.PORT ?? 4000), host: "127.0.0.1" });
