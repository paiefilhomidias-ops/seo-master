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

const ai = new FakeProvider()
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

const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "development", DATA_DIR: mkdtempSync(join(tmpdir(), "sm-e2e-")) }), { ai });
await app.listen({ port: Number(process.env.PORT ?? 4000), host: "127.0.0.1" });
