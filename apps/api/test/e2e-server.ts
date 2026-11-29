/**
 * Servidor da API para testes E2E de interface (Playwright) com o provedor
 * de IA de TESTE (respostas roteirizadas). Não usar como demonstração da IA.
 *   pnpm --filter @seo-master/api exec tsx test/e2e-server.ts
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeProvider, type StructuredRequest } from "@seo-master/ai";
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
  .on("shorts.research", async () => (await wait(400), {
    summary: "[teste] Shorts de finanças com listas rápidas e mitos estão em alta.",
    opportunities: [{ title: "[teste] Erros comuns com dinheiro", why: "Dúvidas recorrentes de iniciantes", evidence: "inferência" }],
    ideas: [
      { title: "[teste] 3 erros com o cartão", angle: "Lista rápida de erros", hooks: ["Você comete esse erro?", "Pare de fazer isso com o cartão"], format: "lista", whyItWorks: "Gancho direto e útil", seconds: 30 },
      { title: "[teste] Mito ou verdade: reserva", angle: "Mito vs. verdade", hooks: ["Reserva de emergência é só para rico?"], format: "mito vs. verdade", whyItWorks: "Quebra de crença", seconds: 40 },
    ],
    cautions: ["[teste] Sem acesso a métricas privadas de outros canais"],
  }))
  .on("shorts.script", async () => (await wait(400), {
    title: "[teste] 3 erros com o cartão",
    angle: "Lista rápida",
    hooks: ["Você comete esse erro?", "Pare de fazer isso", "Erro número 1"],
    beats: [
      { narration: "Primeiro erro: pagar só o mínimo da fatura.", visual: "Fatura na tela", onScreenText: "Erro 1", seconds: 3 },
      { narration: "Segundo erro: parcelar tudo sem planejar.", visual: "Lista de parcelas", onScreenText: "Erro 2", seconds: 3 },
    ],
    cta: "Siga para mais dicas",
    notes: "Ritmo rápido",
  }))
  .on("shorts.seo", async () => (await wait(300), {
    titles: ["[teste] 3 erros com o cartão de crédito", "[teste] Pare de pagar só o mínimo"],
    description: "[teste] Os erros mais comuns com o cartão e como evitar.",
    hashtags: ["#Shorts", "#cartão", "#finanças"],
    keywords: ["cartão", "fatura", "criptomoedas"],
    ctas: ["Siga para mais dicas"],
    publishing: ["[teste] Publique quando seu público costuma estar ativo"],
  }))
  .on("shorts.cuts", async () => (await wait(400), {
    clips: [{ start: 2, end: 8, title: "[teste] Trecho com a fala principal", hook: "Olha isso", reason: "[teste] Fala completa na transcrição e cena estável", score: 8 }],
    notes: "[teste] Baseado nos quadros e na transcrição",
  }))
  .on("shorts.import", async () => (await wait(300), { title: "[teste] Importado do Sigma", angle: "a", hooks: ["h"], beats: [{ narration: "Fala importada", visual: "v", onScreenText: "", seconds: 3 }], cta: "", notes: "" }))
  .on("teams.suggest", async () => (await wait(300), {
    members: [
      { agentSlug: "research-agent", responsibility: "[teste] Pesquisa e dados confiáveis" },
      { agentSlug: "script-agent", responsibility: "[teste] Roteiros e integração final" },
      { agentSlug: "seo-agent", responsibility: "[teste] Títulos, descrições e tags" },
    ],
    leaderSlug: "script-agent",
    recommendedHires: [{ agentSlug: "shorts-architect", reason: "[teste] Cortes verticais" }],
    rationale: "[teste] Pesquisa alimenta roteiro e SEO; o roteirista integra.",
  }))
  .on("sigma.chat", async () => (await wait(300), { reply: "[teste] O projeto está em andamento conforme o registro de atividades.", actions: [], memory: [], projectName: null }));

/* ---------------- AI Agent Studio (respostas roteirizadas de teste) ---------------- */
const studioConfig = {
  identity: {
    name: "[teste] Revisor de Roteiros", role: "Revisa roteiros mantendo a voz do canal", description: "Revisa roteiros apontando problemas de clareza, ritmo e tom.",
    specialty: "Revisão de roteiros", category: "Roteiro", personality: "Direto e gentil", tone: "Profissional e próximo", writingStyle: "Frases curtas",
    reasoningStyle: "Diagnóstico primeiro, depois ajustes em ordem de impacto", desiredBehaviors: ["Justificar cada sugestão"], forbiddenBehaviors: ["Reescrever o roteiro inteiro sem pedido"],
  },
  instructions: {
    main: "Revise o roteiro recebido e entregue uma lista numerada de ajustes com justificativa, preservando a voz do canal.",
    objectives: ["Aumentar clareza e retenção"], responsibilities: ["Revisar ganchos", "Revisar ritmo"], procedures: ["Ler o roteiro inteiro", "Listar problemas", "Propor ajustes"],
    rules: ["Ser específico"], restrictions: ["Não inventar dados"], qualityCriteria: ["Lista numerada", "Cada item justificado"],
    examples: [{ input: "Roteiro com gancho fraco", output: "1. Reescreva o gancho como pergunta — aumenta a curiosidade." }], taskGuidelines: [],
  },
  model: { primary: "claude-sonnet-5-5", fallback: "claude-opus-5-5", effort: "medium" },
  tools: ["project_context", "agent_collaboration", "workflow_execution"],
  memory: { agentMemory: true, sharedKnowledge: true, projectKnowledge: true, projectFiles: false, conversationHistory: true, knowledgeFileIds: [], knowledgeLibraryIds: [] },
  autonomy: "semi",
  limits: { maxCreditsPerRun: 60, maxCreditsPerDay: 400 },
  collaboration: { sigmaCanAssign: true, workflows: true },
  avatar: { icon: "Bot", fileId: null },
};
let interviewTurn = 0;
ai.on("studio.interview", async () => {
  await wait(300);
  interviewTurn++;
  return interviewTurn === 1
    ? { reply: "[teste] Que tipo de conteúdo ele vai revisar e com qual personalidade?", ready: false, covered: ["function"] }
    : { reply: "[teste] Perfeito! Já tenho o suficiente — gere a configuração.", ready: true, covered: ["function", "specialty", "tasks", "personality"] };
})
  .on("studio.generate_config", async () => (await wait(400), studioConfig))
  .on("studio.improve_instructions", async () => (await wait(300), { instructions: { ...studioConfig.instructions, main: "[teste] Revise o roteiro em três passes (gancho, ritmo, fechamento) e entregue uma lista numerada de ajustes, cada um com justificativa e exemplo de reescrita." }, changes: ["[teste] Procedimento em passes explícitos", "[teste] Exige exemplo de reescrita"] }))
  .on("studio.test.chat", async () => (await wait(300), { reply: "[teste] 1. Troque o gancho por uma pergunta — gera curiosidade.\n2. Corte a introdução pela metade — melhora a retenção." }))
  .on("studio.test.evaluate", async () => (await wait(200), { score: 8.5, instructionCompliance: [{ item: "Lista numerada", ok: true, note: "" }, { item: "Cada item justificado", ok: true, note: "" }], issues: [], suggestions: ["[teste] Pedir a duração alvo do vídeo"] }))
  .on("studio.avatar", async () => (await wait(300), {
    svg: '<svg viewBox="0 0 512 512"><defs><radialGradient id="bg" cx="50%" cy="35%" r="70%"><stop offset="0" stop-color="#2e2e2e"/><stop offset="1" stop-color="#101010"/></radialGradient><linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5f5f5"/><stop offset="1" stop-color="#b5b5b5"/></linearGradient></defs><rect width="512" height="512" rx="96" fill="url(#bg)"/><rect x="146" y="150" width="220" height="190" rx="48" fill="url(#face)"/><circle cx="210" cy="240" r="22" fill="#101010"/><circle cx="302" cy="240" r="22" fill="#101010"/><path d="M216 300 Q256 326 296 300" stroke="#d71920" stroke-width="10" fill="none" stroke-linecap="round"/><rect x="246" y="100" width="20" height="50" rx="10" fill="#b5b5b5"/><circle cx="256" cy="96" r="18" fill="#d71920"/><rect x="150" y="360" width="212" height="70" rx="30" fill="#252525"/><script>alert(1)</script></svg>',
    description: "[teste] Robô revisor minimalista com antena vermelha",
  }))
  .on("agents.task.custom-*", async () => (await wait(500), out("[teste] Revisão concluída", "1. Gancho reescrito como pergunta.")))
  .on("workflow.condition", async () => (await wait(200), { decision: "yes", reason: "[teste] O roteiro precisa de revisão." }))
  .on("workflow.completion", async () => (await wait(200), { checks: [{ criterion: "Tem lista de ajustes", met: true, note: "" }] }));

/* ---------------- Projects & AI Workspace (respostas roteirizadas de teste) ---------------- */
const lastUser = (r: StructuredRequest<unknown>) => {
  const m = [...r.messages].reverse().find((x) => x.role === "user");
  // Só o texto mais recente (turnos sem resposta são agrupados com o seguinte).
  return typeof m?.content === "string" ? m.content : ([...(m?.content ?? [])].reverse().find((p) => p.type === "text") as { text: string } | undefined)?.text ?? "";
};
ai.on("workspace.chat.*", async (r) => {
  const who = r.purpose.slice("workspace.chat.".length);
  const said = lastUser(r);
  if (said.includes("[lento]")) await wait(15_000);
  else await wait(700);
  if (said.includes("Continue exatamente")) return { reply: `[teste] (${who}) Continuação: terceiro ponto e conclusão.` };
  const ctx = r.system.includes("<projeto>") ? " Usei o contexto do projeto." : "";
  return { reply: `[teste] (${who}) Resposta sobre: ${said.slice(0, 60)}.${ctx}\n\n\`\`\`json\n{"ok": true}\n\`\`\`` };
})
  .on("workspace.conversation_summary", async () => (await wait(300), { summary: "[teste] Conversa sobre a série de finanças.", decisions: ["Formato Shorts"], results: ["Lista de temas"], pending: ["Roteiros"] }))
  .on("workspace.project_draft", async () => (await wait(300), { name: "[teste] Série de finanças", description: "Shorts didáticos de finanças pessoais.", objectives: ["Publicar 10 episódios"], category: "Educação", tags: ["finanças", "shorts"] }))
  .on("workspace.project_analysis", async () => (await wait(500), {
    summary: "[teste] Projeto no início: falta definir os episódios.",
    suggestedTasks: [{ title: "[teste] Definir 5 episódios", description: "Lista de temas", agentSlug: "research-agent", priority: "high" }],
    recommendedAgents: [{ agentSlug: "seo-agent", reason: "[teste] Títulos e tags" }],
    recommendedTeams: [],
    risks: ["[teste] Evitar recomendações de investimento"],
  }));

const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "development", DATA_DIR: mkdtempSync(join(tmpdir(), "sm-e2e-")) }), { ai });
await app.listen({ port: Number(process.env.PORT ?? 4000), host: "127.0.0.1" });
