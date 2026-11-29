import {
  CHANNEL_TOPIC_LABEL,
  ChannelFacts,
  ELEMENT_LABEL,
  openTopics,
  type ChannelElement,
  type ChannelInterviewTurnOutput,
  type ChannelManual,
  type ChannelSnapshot,
  type ElementDecision,
  type ReformulationAnalysis,
} from "@seo-master/contracts";

/* ---------------- Fatos da entrevista ---------------- */

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const mergeList = (cur: string[], inc: string[]) => {
  const seen = new Set(cur.map(norm));
  const out = [...cur];
  for (const v of inc.map((x) => x.trim()).filter(Boolean)) if (!seen.has(norm(v))) (seen.add(norm(v)), out.push(v));
  return out.slice(0, 30);
};
const SCALARS = ["desiredName", "niche", "subniche", "mainTheme", "audience", "ageRange", "goals", "personality", "positioning", "communicationStyle", "visualIdentity", "frequency", "growthGoals"] as const;
const LISTS = ["nameIdeas", "audienceInterests", "differentiators", "competitors", "contentTypes", "videoFormats", "preferences", "constraints", "notes"] as const;

/** Aplica o turno: escalares novos/corrigidos substituem; listas acumulam; tópicos respondidos saem de "pulados". */
export function applyTurn(facts: ChannelFacts, u: ChannelInterviewTurnOutput["updates"]): ChannelFacts {
  const next: ChannelFacts = { ...facts };
  for (const k of SCALARS) if (u[k]?.trim()) next[k] = u[k]!.trim();
  for (const k of LISTS) if (u[k]?.length) next[k] = mergeList(facts[k], u[k]);
  next.skipped = [...new Set([...facts.skipped, ...u.skippedTopics])];
  return next;
}

export function interviewState(facts: ChannelFacts) {
  const open = openTopics(facts);
  return `<estado_da_entrevista>
Respostas já registradas (NÃO pergunte de novo; use para adaptar a próxima pergunta):
${JSON.stringify(facts, null, 2)}

Tópicos ainda em aberto: ${open.length ? open.map((t) => CHANNEL_TOPIC_LABEL[t]).join(", ") : "nenhum"}
</estado_da_entrevista>`;
}

/* ---------------- Preservação (reformulação) ---------------- */

export const preservedOf = (decisions: Record<string, ElementDecision>) => Object.entries(decisions).filter(([, d]) => d === "preserve").map(([k]) => k as ChannelElement);

/**
 * Garante no código que elementos marcados para PRESERVAR não mudam: copia o
 * valor atual (manual aprovado; ou dados atuais do canal) por cima do que a IA propôs.
 */
export function enforcePreserved(next: ChannelManual, preserved: ChannelElement[], current: ChannelManual | null, snapshot: ChannelSnapshot | null, channelName: string, analysis: ReformulationAnalysis | null = null): ChannelManual {
  const m: ChannelManual = structuredClone(next);
  const cur = current;
  const has = (k: ChannelElement) => preserved.includes(k);
  // Sem manual aprovado (canal ainda não construído aqui): o valor atual identificado na análise vale como referência.
  const known = (k: ChannelElement) => {
    const v = analysis?.elements.find((e) => e.key === k)?.current?.trim();
    return v && !/^n[aã]o informad/i.test(v) ? v : null;
  };
  if (m.identity) {
    if (has("name")) m.identity.name = cur?.identity?.name ?? snapshot?.title ?? channelName;
    if (has("description") && (cur?.identity?.description || snapshot?.description)) m.identity.description = cur?.identity?.description ?? snapshot!.description;
    if (cur?.identity) {
      if (has("positioning")) (m.identity.positioning = cur.identity.positioning), (m.identity.valueProposition = cur.identity.valueProposition);
      if (has("audience")) m.identity.audience = cur.identity.audience;
      if (has("personality")) m.identity.personality = cur.identity.personality;
      if (has("tone")) m.identity.tone = cur.identity.tone;
    } else {
      if (has("positioning") && known("positioning")) m.identity.positioning = known("positioning")!;
      if (has("audience") && known("audience")) m.identity.audience = { ...m.identity.audience, primary: known("audience")! };
      if (has("personality") && known("personality")) m.identity.personality = [known("personality")!];
      if (has("tone") && known("tone")) m.identity.tone = known("tone")!;
      if (has("description") && !snapshot?.description && known("description")) m.identity.description = known("description")!;
    }
  }
  if (cur) {
    if (has("pillars") && cur.contentPillars.length) m.contentPillars = cur.contentPillars;
    if (m.narrative && cur.narrative) {
      if (has("titleStyle")) m.narrative.titleStyle = cur.narrative.titleStyle;
      if (has("thumbnailStyle")) m.narrative.thumbnailStyle = cur.narrative.thumbnailStyle;
    }
    if (has("visual") && cur.visual) m.visual = cur.visual;
    if (m.strategy && cur.strategy) {
      if (has("formats")) m.strategy.formats = cur.strategy.formats;
      if (has("frequency")) m.strategy.frequency = cur.strategy.frequency;
    }
  }
  return m;
}

export function decisionsBlock(preserved: ChannelElement[], decisions: Record<string, ElementDecision>, analysis: ReformulationAnalysis | null) {
  const label = { preserve: "PRESERVAR — não altere", update: "ATUALIZAR — evolua mantendo a essência", replace: "SUBSTITUIR — proponha algo novo" } as const;
  const lines = Object.entries(decisions).map(([k, d]) => {
    const cur = analysis?.elements.find((e) => e.key === k)?.current;
    return `- ${ELEMENT_LABEL[k as ChannelElement] ?? k}: ${label[d]}${cur ? ` (atual: ${cur})` : ""}`;
  });
  return lines.length ? `<decisoes_do_usuario>\nReformulação: respeite rigorosamente as decisões abaixo.${preserved.length ? " Elementos preservados devem permanecer idênticos ao atual." : ""}\n${lines.join("\n")}\n</decisoes_do_usuario>` : "";
}

/* ---------------- Manual em Markdown ---------------- */

const li = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");

export function manualMarkdown(channelName: string, m: ChannelManual, meta: { version: number; status: string; approvedAt: string | null; preserved: ChannelElement[] }) {
  const out: string[] = [`# Manual de Identidade do Canal — ${m.identity?.name ?? channelName}`, `Versão ${meta.version} · ${meta.status === "approved" ? `aprovada em ${meta.approvedAt?.slice(0, 10)}` : meta.status === "draft" ? "rascunho (não aprovado)" : meta.status}`];
  if (meta.preserved.length) out.push(`Elementos preservados da identidade anterior: ${meta.preserved.map((k) => ELEMENT_LABEL[k]).join(", ")}.`);
  if (m.identity) {
    const i = m.identity;
    out.push(`## 1. Identidade`, `**Nome:** ${i.name}`, i.alternatives.length ? `**Alternativas:** ${i.alternatives.join(", ")}` : "", `**Descrição do canal:**\n\n${i.description}`, `**Proposta de valor:** ${i.valueProposition}`, `**Posicionamento:** ${i.positioning}`);
    out.push(`## 2. Público-alvo`, `${i.audience.primary}`, `**Faixa etária:** ${i.audience.ageRange}`, `**Interesses:** ${i.audience.interests.join(", ")}`);
    out.push(`## 3. Personalidade e tom`, `**Personalidade:** ${i.personality.join(", ")}`, `**Tom de comunicação:** ${i.tone}`, i.differentiators.length ? `**Diferenciais:**\n${li(i.differentiators)}` : "");
  }
  if (m.contentPillars.length) out.push(`## 4. Pilares de conteúdo`, ...m.contentPillars.map((p) => `### ${p.name}\n${p.description}${p.examples.length ? `\n\nExemplos:\n${li(p.examples)}` : ""}`));
  if (m.narrative) {
    out.push(`## 5. Diretrizes narrativas`, li(m.narrative.guidelines));
    out.push(`### Estilo de títulos`, li(m.narrative.titleStyle.rules), m.narrative.titleStyle.examples.length ? `Exemplos:\n${li(m.narrative.titleStyle.examples)}` : "");
    out.push(`### Estilo de thumbnails`, li(m.narrative.thumbnailStyle.rules), `**Composição:** ${m.narrative.thumbnailStyle.composition}`, `**Uso de texto:** ${m.narrative.thumbnailStyle.textUsage}`);
  }
  if (m.visual) {
    const v = m.visual;
    out.push(`## 6. Identidade visual`, `### Paleta de cores`, v.palette.map((p) => `- **${p.name}** \`${p.hex}\` — ${p.usage}`).join("\n"));
    out.push(`### Tipografia`, `- Títulos: ${v.typography.headings}\n- Textos: ${v.typography.body}\n- ${v.typography.notes}`);
    out.push(`### Elementos gráficos`, li(v.graphicElements), `### Thumbnails`, v.thumbnailStyle, `### Logotipo`, v.logoConcept, `### Banner`, v.bannerConcept);
    if (v.references.length) out.push(`### Referências visuais`, li(v.references));
  }
  if (m.strategy) {
    const s = m.strategy;
    out.push(`## 7. Estratégia de conteúdo`, `**Frequência de publicação:** ${s.frequency}`);
    if (s.series.length) out.push(`### Séries e quadros recorrentes`, s.series.map((x) => `- **${x.name}** (${x.format}, ${x.frequency}): ${x.description}`).join("\n"));
    if (s.categories.length) out.push(`### Categorias de vídeos`, li(s.categories));
    if (s.formats.length) out.push(`### Formatos recomendados`, s.formats.map((f) => `- **${f.name}:** ${f.why}`).join("\n"));
    out.push(`### Vídeos longos`, li(s.longForm), `### Shorts`, li(s.shorts));
    out.push(`### Ideias iniciais`, s.initialIdeas.map((x) => `- **${x.title}** — ${x.format} · pilar ${x.pillar}. Gancho: ${x.hook}`).join("\n"));
    if (s.editorialPlan.length) out.push(`### Planejamento editorial`, s.editorialPlan.map((p) => `**${p.period} — ${p.focus}**\n${li(p.actions)}`).join("\n\n"));
    if (s.evolution.length) out.push(`### Evolução do canal`, li(s.evolution));
  }
  if (m.communication) {
    const c = m.communication;
    out.push(`## 8. Comunicação e roteiro`, `**Narração:** ${c.narrationStyle}`, `**Linguagem:** ${c.language}`, `**Ritmo:** ${c.pacing}`);
    out.push(`### Estrutura dos vídeos`, c.structure.map((x, i) => `${i + 1}. ${x}`).join("\n"), `### Introduções`, li(c.intros), `### Desenvolvimento`, c.development, `### Encerramentos`, li(c.endings), `### Chamadas para ação`, li(c.ctas));
    if (c.doNot.length) out.push(`### Evitar`, li(c.doNot));
  }
  return out.filter(Boolean).join("\n\n") + "\n";
}

/** Resumo das mudanças entre duas versões (para revisão e histórico). */
export function changedSections(prev: ChannelManual | null, next: ChannelManual): string[] {
  if (!prev) return ["versão inicial"];
  const keys: [keyof ChannelManual, string][] = [["identity", "identidade"], ["contentPillars", "pilares"], ["narrative", "diretrizes narrativas"], ["visual", "identidade visual"], ["strategy", "estratégia"], ["communication", "comunicação"]];
  return keys.filter(([k]) => JSON.stringify(prev[k]) !== JSON.stringify(next[k])).map(([, l]) => l);
}

export const factsOf = (raw: unknown) => ChannelFacts.parse(raw ?? {});
