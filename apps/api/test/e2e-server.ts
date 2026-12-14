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
import { FakeTTSProvider } from "@seo-master/module-voice";
import { FakeYouTube, sampleChannels } from "@seo-master/module-spyseo";
import { FakeGoogle, sampleAnalyticsChannels } from "@seo-master/module-analytics";
import { FakeStripe } from "@seo-master/module-plans/testing";
import { CapturingMailer } from "@seo-master/module-security/testing";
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

/* ---------------- Channel Architect (respostas roteirizadas de teste) ---------------- */
const NOF = { desiredName: null, nameIdeas: [], niche: null, subniche: null, mainTheme: null, audience: null, ageRange: null, audienceInterests: [], goals: null, differentiators: [], competitors: [], personality: null, positioning: null, communicationStyle: null, visualIdentity: null, contentTypes: [], videoFormats: [], frequency: null, growthGoals: null, preferences: [], constraints: [], notes: [], skippedTopics: [] };
ai.on("channels.interview", async (r) => {
  await wait(500);
  // A conversa vai inteira na mensagem; o teste reage só à última fala do criador.
  const said = lastUser(r).split("Criador: ").at(-1)?.split("\n\n")[0] ?? "";
  if (/finan/i.test(said) && !/jovens/i.test(said)) return { reply: "[teste] Finanças para quem está começando é um ótimo recorte. Quem você imagina assistindo — estudantes, jovens no primeiro emprego ou outro público?", updates: { ...NOF, niche: "Finanças pessoais", mainTheme: "Organização do dinheiro para iniciantes" }, readyToBuild: false };
  if (/jovens/i.test(said)) return { reply: "[teste] Perfeito. E qual é o principal objetivo do canal: crescer audiência, vender um produto ou monetizar com afiliados?", updates: { ...NOF, audience: "Jovens no primeiro emprego", ageRange: "18–28", contentTypes: ["Shorts educativos", "Vídeos explicativos"] }, readyToBuild: false };
  if (/afiliad|objetivo|monetiz/i.test(said)) return { reply: "[teste] Já tenho o suficiente para construir o posicionamento. Se quiser, siga para a próxima etapa.", updates: { ...NOF, goals: "Educar e monetizar com afiliados" }, readyToBuild: true };
  if (/manter|mudar/i.test(said)) return { reply: "[teste] Entendi o que mudar e o que manter. Pode seguir para a análise.", updates: { ...NOF, niche: "Finanças pessoais", audience: "Iniciantes", goals: "Crescer audiência", contentTypes: ["Shorts"] }, readyToBuild: true };
  return { reply: "[teste] Conte um pouco mais sobre o tema do canal.", updates: NOF, readyToBuild: false };
})
  .on("channels.analysis", async () => (await wait(500), {
    summary: "[teste] Canal com nome forte, mas tom formal demais para o público.",
    strengths: ["Nome memorável"], weaknesses: ["Thumbnails sem padrão"],
    elements: [
      { key: "name", current: "Bolso Cheio", assessment: "Reconhecido", recommendation: "preserve", reason: "Base de inscritos já associa o nome" },
      { key: "tone", current: "Formal", assessment: "Distante do público", recommendation: "update", reason: "Público jovem" },
      { key: "thumbnailStyle", current: "Sem padrão", assessment: "Inconsistente", recommendation: "replace", reason: "Falta identidade" },
    ],
  }))
  .on("channels.positioning", async () => (await wait(700), {
    identity: { name: "[teste] Grana Clara", alternatives: ["Bolso Claro", "Dinheiro Fácil de Entender"], description: "[teste] Finanças pessoais sem enrolação para quem está no primeiro emprego.", valueProposition: "Decisões de dinheiro explicadas em 60 segundos", positioning: "O amigo que explica finanças sem jargão", audience: { primary: "Jovens no primeiro emprego", ageRange: "18–28", interests: ["carreira", "primeiros investimentos"] }, personality: ["direto", "bem-humorado"], tone: "Leve e confiante", differentiators: ["Exemplos com valores reais do dia a dia"] },
    contentPillars: [{ name: "Orçamento", description: "Organizar o mês", examples: ["Regra 50-30-20"] }, { name: "Dívidas", description: "Sair do vermelho", examples: [] }, { name: "Primeiros investimentos", description: "Começar com pouco", examples: [] }],
    narrative: { guidelines: ["Um conceito por vídeo"], titleStyle: { rules: ["Número + benefício"], examples: ["3 erros com o cartão"] }, thumbnailStyle: { rules: ["Rosto + 3 palavras"], composition: "Rosto à esquerda", textUsage: "Máximo 3 palavras" } },
  }))
  .on("channels.visual", async () => (await wait(500), { palette: [{ name: "Vermelho", hex: "#E11D2A", usage: "Destaques" }, { name: "Grafite", hex: "#111111", usage: "Fundo" }, { name: "Branco", hex: "#FFFFFF", usage: "Texto" }], typography: { headings: "Inter Tight", body: "Inter", notes: "Pesos fortes nos títulos" }, graphicElements: ["Setas de destaque"], thumbnailStyle: "Alto contraste com rosto", references: ["Editorial minimalista"], logoConcept: "Monograma GC", bannerConcept: "Nome + promessa na área segura" }))
  .on("channels.strategy", async () => (await wait(700), { series: [{ name: "[teste] 60s de Grana", format: "Short", description: "Um conceito por episódio", frequency: "3x/semana" }], categories: ["Orçamento", "Dívidas"], formats: [{ name: "Shorts", why: "Descoberta" }], initialIdeas: [1, 2, 3].map((i) => ({ title: `[teste] Ideia ${i}`, pillar: "Orçamento", format: "Short", hook: "Você sabia?" })), longForm: ["Guia mensal de orçamento"], shorts: ["Mitos sobre dinheiro"], frequency: "3 Shorts e 1 vídeo longo por semana", editorialPlan: [{ period: "Mês 1", focus: "Base", actions: ["Publicar 12 Shorts"] }], evolution: ["Lives mensais de dúvidas"] }))
  .on("channels.communication", async () => (await wait(500), { narrationStyle: "[teste] Primeira pessoa, conversa", language: "Simples, sem jargão", pacing: "Rápido", structure: ["Gancho", "Conceito", "Exemplo", "CTA"], intros: ["Pergunta direta"], development: "Um exemplo com valores reais", endings: ["Resumo em uma frase"], ctas: ["Siga para o próximo"], doNot: ["Prometer enriquecimento"] }))
  .on("channels.asset.*", async (r) => {
    await wait(400);
    const banner = r.purpose.endsWith("banner");
    const vb = banner ? "0 0 2560 1440" : r.purpose.endsWith("thumbnail_template") ? "0 0 1280 720" : "0 0 1024 1024";
    const [w, h] = vb.split(" ").slice(2).map(Number) as [number, number];
    return { svg: `<svg viewBox="${vb}"><rect width="${w}" height="${h}" fill="#111111"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 3}" fill="#E11D2A"/><text x="${w / 2}" y="${h / 2 + 40}" font-family="Inter, Arial, sans-serif" font-size="${Math.min(w, h) / 8}" text-anchor="middle" fill="#FFFFFF">GC</text></svg>`, rationale: "[teste] Monograma em alto contraste" };
  });

// Visual Studio: o Gemini fica sem chave no E2E (a interface mostra o aviso real); vetorial, Scene Architect e Visual Director usam respostas determinísticas.
let vecN = 0;
const VEC_COLORS = ["#E11D2A", "#2563EB", "#16A34A", "#F59E0B"];
ai.on("visual.vector", async () => {
  await wait(300);
  const c = VEC_COLORS[vecN++ % VEC_COLORS.length];
  return { svg: `<svg viewBox="0 0 1024 1024"><circle cx="512" cy="512" r="360" fill="${c}"/><circle cx="400" cy="430" r="50" fill="#FFFFFF"/><circle cx="624" cy="430" r="50" fill="#FFFFFF"/></svg>`, rationale: "[teste] Personagem simples" };
})
  .on("visual.scene_plan", async () => (await wait(500), {
    title: "[teste] Cofrinho na cidade",
    scenes: [0, 1].map((i) => ({
      title: i ? "Cofrinho encontra a moeda" : "Cidade ao amanhecer", summary: "[teste] Resumo da cena", durationSec: 5 + i,
      environment: "Rua de cidade", atmosphere: "Otimista", lighting: "Luz dourada", composition: "Regra dos terços", framing: "Plano aberto", style: "Flat",
      elements: [
        { name: `Cidade ${i + 1}`, kind: "background", description: "Prédios ao fundo", plane: "background", separate: true, prompt: "prédios em flat" },
        { name: `Cofrinho ${i + 1}`, kind: "character", description: "Porquinho sorridente", plane: "foreground", separate: true, prompt: "cofrinho porco sorrindo" },
      ],
      fullScenePrompt: "Cidade com cofrinho", alternatives: [{ name: "Noite", description: "Versão noturna" }],
    })),
  }))
  .on("visual.direction", async () => (await wait(400), {
    summary: "[teste] Conjunto coerente, com pequenas diferenças de saturação.", colors: "Paleta quente predominante", lighting: "Frontal e suave", atmosphere: "Otimista", style: "Flat consistente",
    issues: [{ target: "Personagem", problem: "Saturação maior que o fundo", recommendation: "Reduzir saturação em 10%", severity: "média" }],
    compositionTips: ["Deixar espaço para texto à direita"], references: [{ group: "Estilo", items: ["Ilustração flat editorial"] }],
  }));

// Voiceover Architect: adaptação determinística (troca abreviações e valores por extenso, preservando o resto).
ai.on("voice.adapt", async (r) => {
  await wait(300);
  const src = String((r.messages[0]!.content as string).match(/<roteiro origem="usuário">\n([\s\S]*?)\n<\/roteiro>/)?.[1] ?? "");
  const adapted = src.replace(/Sr\./g, "senhor").replace(/R\$ 2\.500,00/g, "dois mil e quinhentos reais").replace(/\b3 meses/g, "três meses");
  return { adapted, changes: [{ original: "Sr.", adapted: "senhor", kind: "pronúncia", reason: "[teste] Abreviação por extenso" }, { original: "R$ 2.500,00", adapted: "dois mil e quinhentos reais", kind: "pronúncia", reason: "[teste] Valor por extenso" }], notes: "" };
});
// Voiceover Review: relatório no formato real do agente, só sobre os apontamentos recebidos (ids i1…).
ai.on("voicereview.report", async (r) => {
  await wait(300);
  const content = String(r.messages.at(-1)!.content);
  const issues = [...content.matchAll(/^(i\d+) \[(\w+), (\w+)[^\]]*\] ([^.]*)\.(?:.*Frase: “([^”]*)”)?/gm)].map((m) => ({ id: m[1]!, category: m[2]!, title: m[4]!, sentence: m[5] ?? null }));
  const pron = issues.find((i) => i.category === "pronuncia");
  return {
    overview: `[teste] ${issues.length} ponto(s) medido(s) na narração; a prioridade é corrigir a frase com palavra trocada.`,
    positives: [{ text: "[teste] Nível de fala estável entre as frases", basis: "nível medido por frase" }],
    priorities: pron ? [{ text: "[teste] Regenerar a frase com a palavra trocada", issueIds: [pron.id] }] : [],
    suggestions: issues.map((i) => ({ issueId: i.id, suggestion: `[teste] Sugestão para ${i.title.toLowerCase()}`, alternativeText: i === pron && i.sentence ? i.sentence.replace(/simples/, "bem simples") : null })),
  };
});
// VoiceScript Architect: proposta determinística sobre as frases editáveis recebidas (s1…sN), no formato real do agente.
ai.on("voicescript.adapt", async (r) => {
  await wait(300);
  const content = String(r.messages.at(-1)!.content);
  const units = [...content.matchAll(/^s(\d+): (.*)$/gm)].map((m) => ({ id: `s${m[1]}`, text: m[2]! }));
  const [a, b] = units;
  const edits = [];
  if (a) edits.push({ from: a.id, to: a.id, text: a.text.replace(/Sr\./g, "senhor").replace(/\b3 meses/g, "três meses"), kind: "pronúncia", reason: "[teste] Abreviação e número por extenso" });
  if (b) edits.push({ from: b.id, to: b.id, text: `E tem mais: ${b.text.charAt(0).toLowerCase()}${b.text.slice(1)}`, kind: "transição", reason: "[teste] Transição falada entre as ideias" });
  return {
    analysis: a ? [{ unit: a.id, aspect: "pronúncia", note: "[teste] Abreviação lida de forma ambígua" }] : [],
    edits: edits.filter((e) => e.text !== units.find((u) => u.id === e.from)!.text),
    pauses: a ? [{ after: a.id, ms: 600, reason: "[teste] Respiro depois da abertura" }] : [],
    emphasis: a ? [{ unit: a.id, words: a.text.split(" ")[0]!.replace(/[.,!?]/g, ""), reason: "[teste] Abertura" }] : [],
    intonation: b ? [{ unit: b.id, tone: "curiosidade", reason: "[teste] Gancho" }] : [],
    pronunciation: [{ term: "SEO", spoken: "ésse-é-ó", reason: "[teste] Sigla soletrada" }],
    notes: "",
  };
});
// SEO Knowledge Studio: respostas determinísticas que citam o 1º trecho recuperado; páginas públicas simuladas (sem rede).
ai.on("knowledge.chat", async (r) => {
  await wait(300);
  const content = String(r.messages.at(-1)!.content);
  const first = content.match(/<trecho id="1"[^>]*>\n([\s\S]*?)\n<\/trecho>/)?.[1] ?? "";
  return { answer: `Segundo as fontes: ${first.slice(0, 160)} [1]`, statements: [{ text: first.slice(0, 120), basis: "fonte", citations: [1] }, { text: "[teste] Vale testar isso no seu canal.", basis: "interpretação", citations: [] }], insufficient: false, followUps: ["[teste] Como medir isso?"] };
}).on("knowledge.studio.*", async (r) => {
  await wait(300);
  const mind = r.purpose.endsWith("mindmap");
  return { title: mind ? "[teste] Mapa mental" : "[teste] Resumo das fontes", markdown: "- Ponto principal tirado das fontes [1]", mindmap: mind ? [{ id: "r", parent: null, label: "Tema central", citations: [1] }, { id: "a", parent: "r", label: "Ramo A", citations: [] }] : [] };
});
const PAGES: Record<string, string> = {
  "https://exemplo.com/miniaturas": "<html><head><title>Guia de miniaturas</title></head><body><h1>Miniaturas</h1><p>Miniaturas com rostos expressivos aumentam a taxa de cliques.</p></body></html>",
  "https://exemplo.com/miniaturas-v2": "<html><head><title>Guia de miniaturas</title></head><body><h1>Miniaturas</h1><p>Use no máximo três palavras grandes na miniatura.</p></body></html>",
  "https://rival.example/": "<html><head><title>Rival Studio</title></head><body><h1>Rival Studio</h1><p>Plano Pro por R$ 49 por mês com roteiros ilimitados.</p></body></html>",
  "https://rival.example/precos": "<html><head><title>Preços Rival</title></head><body><p>Plano Básico gratuito com 3 roteiros por mês.</p></body></html>",
};
const web = {
  lookup: async (host: string) => [{ address: host.startsWith("interno") ? "10.0.0.8" : "93.184.216.34" }],
  fetch: (async (url: string) => (PAGES[url] ? new Response(PAGES[url], { headers: { "content-type": "text/html; charset=utf-8" } }) : new Response("não encontrado", { status: 404 }))) as unknown as typeof fetch,
};
// SEO Master Workspace: distribuição roteirizada do Sigma (primeira tarefa → Script Agent).
ai.on("workspace.distribute", async (r) => {
  await wait(200);
  const text = String((r.messages[0] as { content: string }).content);
  const blocks = [...text.matchAll(/id=([0-9a-f-]{36}) \| tipo=([^|]+)\|[\s\S]*?título: ([^\n]+)/g)].map((m) => ({ id: m[1]!, script: /Roteiro/i.test(m[2]!) || /Roteiro/i.test(m[3]!) }));
  return { assignments: blocks.map((b) => ({ taskId: b.id, agentSlug: b.script ? "script-agent" : null, reason: b.script ? "[teste] Tarefa de roteiro" : "[teste] Nenhum agente contratado serve" })), notes: "[teste] Contrate um SEO Agent para tarefas de otimização." };
});

// SpySEO: respostas da YouTube Data API SIMULADAS (formato oficial) e análises roteirizadas.
const yt = new FakeYouTube(sampleChannels());
const ins = (text: string) => ({ text: `[teste] ${text}`, basedOn: "títulos coletados" });
ai.on("spyseo.titles", async () => {
  await wait(300);
  return {
    interpretation: { structures: [ins("Número + benefício")], recurringThemes: [ins("Reserva de emergência")], keywordUse: [], clarity: "[teste] Títulos diretos", curiosity: "[teste] Perguntas", valuePropositions: [], communicationPatterns: [], popularTraits: [ins("Listas numeradas")] },
    recommendations: { opportunities: ["[teste] Orçamento para casais"], originalTitles: [{ title: "Orçamento a dois sem brigas", rationale: "[teste] lacuna observada" }, { title: "7 hábitos financeiros que mudaram minha vida", rationale: "cópia" }] },
  };
}).on("spyseo.strategic", async () => {
  await wait(300);
  return {
    interpretation: { summary: "[teste] Concorrentes publicam mais vídeos médios.", patterns: [ins("Listas numeradas")], strategies: [{ channel: "Finanças Claras", observation: "[teste] Séries semanais" }], evolution: [] },
    recommendations: { opportunities: ["[teste] Explorar orçamento familiar"], originalTitles: [{ title: "Quanto custa morar sozinho em 2026", rationale: "[teste]" }], thumbnailRecommendations: ["[teste] Um número grande"], videoIdeas: [{ title: "[teste] Planilha a dois", angle: "casais" }], differentials: ["[teste] Linguagem simples"] },
  };
});

// YouTube Analytics: OAuth do Google e APIs do YouTube SIMULADOS (formato oficial), só neste servidor de teste.
const google = new FakeGoogle(sampleAnalyticsChannels());
ai.on("analytics.report", async () => {
  await wait(300);
  return {
    summary: "[teste] As visualizações cresceram em relação ao período anterior.",
    bestContent: [{ text: "[teste] O vídeo mais visto liderou o período.", kind: "fato", evidence: ["F1"] }],
    underperformers: [{ text: "[teste] Alguns vídeos ficaram abaixo da mediana.", kind: "fato", evidence: [] }],
    formats: [{ text: "[teste] Shorts trouxeram mais visualizações, medidas de forma diferente.", kind: "hipótese", evidence: ["F2"] }],
    evolution: [], attention: [],
    opportunities: [{ hypothesis: "[teste] Transformar os temas dos vídeos longos mais vistos em Shorts.", howToInvestigate: "[teste] Publicar 4 Shorts e comparar com a mediana.", evidence: ["F1"] }],
  };
});


/* ---------------- Telegram (Bot API SIMULADA — só no servidor de teste) ---------------- */
// Em produção o bot fala com https://api.telegram.org; aqui as chamadas ficam registradas
// e o teste E2E envia updates pelo webhook real (com o secret_token) e lê as mensagens enviadas.
const tgSent: { method: string; params: Record<string, unknown> }[] = [];
let tgMid = 100;
const tgFetch: typeof fetch = async (input, init) => {
  const method = String(input).split("/").pop()!;
  let params: Record<string, unknown> = {};
  if (init?.body instanceof FormData) for (const [k, v] of init.body.entries()) params[k] = typeof v === "string" ? v : { name: (v as File).name, size: (v as File).size };
  else if (init?.body) params = JSON.parse(String(init.body));
  tgSent.push({ method, params });
  const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { headers: { "content-type": "application/json" } });
  switch (method) {
    case "getMe": return ok({ id: 999, is_bot: true, first_name: "SEO Master AI", username: "seomaster_e2e_bot" });
    case "getMyName": return ok({ name: "SEO Master AI" });
    case "getMyDescription": return ok({ description: "" });
    case "getMyShortDescription": return ok({ short_description: "" });
    case "sendMessage": case "sendDocument": case "editMessageText": return ok({ message_id: tgMid++, chat: { id: params.chat_id }, date: 0 });
    default: return ok(true);
  }
};

// Voz: provedor de TESTE (MP3 real gerado com ffmpeg) — em produção só existe o adaptador oficial da ElevenLabs.
const tts = new FakeTTSProvider();
tts.mishear = (t) => t.replace(/simples/g, "simplórios");
/* ---------------- Marketing AI (respostas roteirizadas de teste) ---------------- */
ai.on("marketing.chat", async (r) => {
  await wait(300);
  const last = String(r.messages.at(-1)?.content ?? "");
  const asksAction = /promoção/i.test(last.split("<conversa>").pop() ?? "");
  return {
    reply: asksAction ? "[teste] Proponho uma promoção, mas ela só acontece se você aprovar." : "[teste] Os usuários ativos vêm dos indicadores agregados (F1).",
    factsUsed: ["F1"],
    remember: asksAction ? [] : ["[teste] Meta do trimestre: dobrar usuários ativos"],
    proposedActions: asksAction ? [{ type: "promotion", title: "[teste] Desconto de 20% no plano Criador", rationale: "Converter usuários gratuitos ativos", details: "Cupom válido por 7 dias" }] : [],
  };
});
ai.on("marketing.analysis", async () => (await wait(300), {
  summary: "[teste] A base gratuita é grande e o uso se concentra em poucas funcionalidades.",
  findings: [{ text: "[teste] Há usuários ativos no período.", kind: "fato", evidence: ["F1"] }, { text: "[teste] Afirmação sem dado de apoio.", kind: "fato", evidence: ["F999"] }],
  recommendations: [{ area: "conversion", title: "[teste] Testar plano anual com desconto", rationale: "Base gratuita grande", expectedImpact: "Mais conversões (hipótese)", priority: "high", evidence: ["F1"] }],
  dataGaps: ["Pagamentos não integrados"],
}));
const campaign = {
  objective: "[teste] Converter usuários gratuitos", audience: "Criadores iniciantes", communicationStrategy: "Educativa, com casos reais", valueProposition: "Uma equipe de agentes para o seu canal",
  adCopies: [{ headline: "[teste] Seu canal com uma equipe de IA", body: "Roteiros, SEO e Shorts em um só lugar.", cta: "Comece grátis" }],
  videoIdeas: [{ title: "[teste] Do zero ao primeiro Short", description: "Tutorial em 60 s" }], scripts: [], socialPosts: [{ network: "Instagram", text: "[teste] Post de lançamento" }],
  emails: [{ subject: "[teste] Seu próximo vídeo em minutos", body: "Corpo do e-mail" }], calendar: [{ when: "Semana 1", channel: "E-mail", action: "Envio inicial" }],
  kpis: [{ name: "Cadastros", target: "+10%", measurement: "Novos usuários no painel" }],
};
ai.on("marketing.campaign", async () => (await wait(300), campaign));
ai.on("marketing.competitor", async () => (await wait(300), {
  summary: "[teste] O Rival foca em roteiros com preço baixo.",
  items: [
    { category: "pricing", statement: "[teste] Plano Pro custa R$ 49 por mês", kind: "verificado", quote: "Plano Pro por R$ 49 por mês", page: "P1" },
    { category: "features", statement: "[teste] Tem 100 agentes", kind: "verificado", quote: "100 agentes especializados", page: "P1" },
    { category: "opportunities", statement: "[teste] Destacar a equipe de agentes coordenada", kind: "hipótese", quote: "", page: "" },
  ],
}));
ai.on("marketing.report", async () => (await wait(300), {
  summary: "[teste] Semana estável, sem dados de receita.",
  highlights: [{ text: "[teste] Usuários ativos medidos", kind: "fato", evidence: ["F1"] }], changes: [], opportunities: [], problems: [{ text: "[teste] Receita indisponível sem pagamentos", kind: "fato", evidence: [] }],
  recommendations: [], priorities: ["[teste] Integrar pagamentos"],
}));

/* ---------------- Desktop Automation (planos roteirizados; o servidor valida tudo) ---------------- */
// "E2E-PASTA" → plano no aplicativo desktop; "E2E-WEB <url>" → plano na extensão.
ai.on("automation.plan", async (r) => {
  await wait(200);
  const req = JSON.stringify(r.messages);
  const root = /id \\?"([^"\\]+)\\?"/.exec(String(r.system ?? ""))?.[1] ?? "r1";
  if (req.includes("E2E-WEB")) {
    const url = /E2E-WEB (\S+?)(?:\\|"|\s)/.exec(req)?.[1] ?? "http://localhost:4599/form";
    return { title: "[teste] Ler página e preencher formulário", summary: "Leitura de página pública e preenchimento sem envio.", steps: [
      { op: "web.read_page", params: { url }, why: "Ler o conteúdo da página." },
      { op: "web.fill_form", params: { url, fields: [{ selector: "#nome", value: "Canal E2E" }, { selector: "#tema", value: "Finanças" }] }, why: "Preencher os campos pedidos." },
      { op: "agent.summarize", params: { fromSteps: [0], instructions: "Resuma a página." }, why: "Organizar o que foi lido." },
    ], cannotDo: "" };
  }
  if (req.includes("E2E-PASTA")) {
    return { title: "[teste] Organizar notas da pasta", summary: "Lista, lê, resume e grava um arquivo novo; remove o rascunho com aprovação.", steps: [
      { op: "fs.list", params: { root, path: "" }, why: "Ver o que há na pasta." },
      { op: "fs.read_text", params: { root, path: "notas.txt" }, why: "Ler as notas." },
      { op: "agent.summarize", params: { fromSteps: [1], instructions: "Resuma as notas em tópicos." }, why: "Organizar as notas." },
      { op: "fs.write_new", params: { root, path: "resumo.txt", fromStep: 2 }, why: "Gravar o resumo." },
      { op: "fs.delete", params: { root, path: "rascunho.txt" }, why: "Remover o rascunho antigo." },
    ], cannotDo: "" };
  }
  return { title: "[teste] Nada a fazer", summary: "", steps: [], cannotDo: "[teste] Pedido não reconhecido." };
});
ai.on("automation.summarize", async () => (await wait(200), { text: "[teste] Resumo: orçamento, reserva e metas." }));

// Stripe SIMULADO (só no servidor de teste): Checkout, assinaturas e eventos assinados com o segredo do webhook.
const stripe = new FakeStripe();
// AUTH_MODE=password liga o login por senha real (suíte e2e/security.cjs); as demais suítes usam os usuários de demonstração.
const authMode = process.env.AUTH_MODE === "password" ? "password" : "dev";
// Caixa de saída SOMENTE de teste: o e-mail não sai do servidor; a suíte lê os links por /test-mail/last.
const mailbox = new CapturingMailer();
const app = await buildApp(loadConfig({ ...process.env, AUTH_MODE: authMode, NODE_ENV: "development", DATA_DIR: mkdtempSync(join(tmpdir(), "sm-e2e-")), TELEGRAM_WEBHOOK_URL: "https://seo-master.e2e/api/telegram/webhook", PLATFORM_ADMIN_EMAILS: "demo-a@seomaster.local", APP_PUBLIC_URL: "http://localhost:3100" }), { mailer: authMode === "password" ? mailbox : undefined, stripe: { secretKey: "sk_test_e2e", webhookSecret: stripe.webhookSecret, fetch: stripe.fetch }, ai, tts, web, telegram: { token: "999:e2e-token", fetch: tgFetch, mode: "webhook", webhookSecret: "e2e_webhook_secret", appUrl: "http://localhost:3100", paceMs: 0 }, youtube: { fetch: yt.fetch, imageFetch: yt.imageFetch, apiKey: "e2e-teste" }, google: { clientId: "e2e-client", clientSecret: "e2e-secret", redirectUri: "http://localhost:3100/api/analytics/oauth/callback", authUrl: "http://localhost:4000/test-google/authorize", fetch: google.fetch, encryptionKey: Buffer.alloc(32, 3).toString("base64") } });
// Tela de consentimento SIMULADA (só no servidor de teste): escolha de conta e retorno com código.
app.get("/test-google/authorize", async (req, reply) => {
  const params = new URLSearchParams(req.query as Record<string, string>);
  const ch = params.get("__channel");
  if (!ch) return reply.type("text/html; charset=utf-8").send(google.chooserHtml(params));
  params.delete("__channel");
  return reply.redirect(google.approve(params, ch));
});
// Mensagens enviadas pelo bot (só no servidor de teste).
app.get("/test-telegram/sent", async () => tgSent.filter((c) => c.method === "sendMessage" || c.method === "editMessageText" || c.method === "sendDocument"));
// Stripe simulado: última sessão de Checkout e entrega de eventos ASSINADOS ao webhook real
// (/api/plans/webhook/stripe) — o mesmo caminho que o Stripe usa em produção.
let lastDelivered: { payload: string; header: string; type: string }[] = [];
const deliver = async (events: { payload: string; header: string; type: string }[]) => {
  lastDelivered = events;
  const out = [];
  for (const e of events) {
    const r = await app.inject({ method: "POST", url: "/api/plans/webhook/stripe", payload: e.payload, headers: { "content-type": "application/json", "stripe-signature": e.header } });
    out.push({ type: e.type, status: r.statusCode });
  }
  return out;
};
app.get("/test-stripe/last", async () => {
  const s = [...stripe.sessions.values()].at(-1);
  return s ? { sessionId: s.id, paymentId: s.client_reference_id, successUrl: s.success_url, mode: s.mode, subscription: s.subscription } : null;
});
app.post("/test-stripe/complete", async (req) => {
  const b = req.body as { sessionId: string; paid?: boolean };
  return deliver(stripe.complete(b.sessionId, { paid: b.paid }));
});
app.post("/test-stripe/renew", async (req) => {
  const b = req.body as { subscription: string; paid?: boolean };
  return deliver(stripe.renew(b.subscription, { paid: b.paid }));
});
// Reentrega dos MESMOS eventos (o Stripe reenvia quando não recebe 2xx a tempo).
app.post("/test-stripe/replay", async () => deliver(lastDelivered));
app.post("/test-stripe/end", async (req) => deliver(stripe.end((req.body as { subscription: string }).subscription)));
app.post("/test-stripe/forged", async () => {
  const e = stripe.event("checkout.session.completed", { id: "cs_forjado", object: "checkout.session" });
  const r = await app.inject({ method: "POST", url: "/api/plans/webhook/stripe", payload: e.payload, headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=assinatura-falsa" } });
  return { status: r.statusCode };
});
// Promoção a administrador: em produção só pela linha de comando (pnpm admin:grant), nunca por
// rota ou botão. Aqui o servidor de TESTE chama o mesmo método do comando.
app.post("/test-admin/grant", async (req) => {
  const b = req.body as { email: string; role: "admin" | "operator" | "analyst"; permissions?: Record<string, boolean> };
  return app.admin.d.admins.grantFromServer(b.email, b.role, b.permissions as never);
});
app.get("/test-mail/last", async (req, reply) => {
  const q = req.query as { to?: string; path?: string };
  const link = mailbox.lastLink(String(q.to ?? ""), String(q.path ?? ""));
  return link ?? reply.code(404).send({ error: "sem e-mail" });
});
await app.listen({ port: Number(process.env.PORT ?? 4000), host: "127.0.0.1" });
