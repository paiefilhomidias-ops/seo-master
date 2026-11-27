import { z } from "zod";
import {
  Briefing,
  InterviewTopic,
  Reference,
  emptyFacts,
  type AttachmentDTO,
  type InterviewFacts,
} from "@seo-master/contracts";

/* ---------------- Saídas estruturadas da IA ---------------- */

const nullableText = (d: string) => z.string().nullable().describe(d);

/** Turno da entrevista: resposta ao usuário + fatos novos extraídos. */
export const InterviewTurnOutput = z.object({
  reply: z
    .string()
    .describe("Mensagem ao usuário em português do Brasil. No máximo UMA pergunta, curta e natural."),
  title: nullableText("Nome provisório curto (até 6 palavras) assim que a ideia estiver clara; senão null"),
  updates: z
    .object({
      idea: nullableText("Ideia principal, se nova ou refinada neste turno; senão null"),
      goal: nullableText("Objetivo do conteúdo; senão null"),
      audience: nullableText("Público-alvo; senão null"),
      niche: nullableText("Nicho; senão null"),
      format: nullableText("Formato (Short, vídeo longo, série, live…); senão null"),
      duration: nullableText("Duração desejada; senão null"),
      visualStyle: nullableText("Estilo visual; senão null"),
      narrativeStyle: nullableText("Estilo narrativo / tom; senão null"),
      newReferences: z.array(Reference).describe("Referências novas citadas neste turno"),
      newConstraints: z.array(z.string()).describe("Restrições novas (o que evitar, limites)"),
      newPreferences: z.array(z.string()).describe("Preferências novas do usuário"),
      newNotes: z.array(z.string()).describe("Outras informações importantes"),
      skippedTopics: z.array(InterviewTopic).describe("Tópicos que o usuário pediu para pular ou deixou a critério da IA"),
    })
    .describe("Somente informações NOVAS ou corrigidas neste turno. Use null/[] quando não houver."),
  readyForBriefing: z.boolean().describe("true quando há informação suficiente para um briefing completo"),
});
export type InterviewTurnOutput = z.infer<typeof InterviewTurnOutput>;

/** Turno de revisão: o usuário pede ajustes no briefing. */
export const RevisionTurnOutput = z.object({
  reply: z.string().describe("Resposta curta ao usuário em português do Brasil explicando o que mudou (ou tirando dúvida)"),
  revisedBriefing: Briefing.nullable().describe("Briefing completo revisado se o usuário pediu alteração; senão null"),
});
export type RevisionTurnOutput = z.infer<typeof RevisionTurnOutput>;

/* ---------------- Estado da entrevista ---------------- */

const SCALAR_TOPICS = ["idea", "goal", "audience", "niche", "format", "duration", "visualStyle", "narrativeStyle"] as const;

/** Mínimo para um briefing útil; o resto pode ser decidido pela IA ou pelo Sigma. */
export const REQUIRED_TOPICS: InterviewTopic[] = ["idea", "goal", "audience", "format"];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function mergeList(current: string[], incoming: string[]) {
  const seen = new Set(current.map(norm));
  const out = [...current];
  for (const item of incoming) {
    const v = item.trim();
    if (v && !seen.has(norm(v))) {
      seen.add(norm(v));
      out.push(v);
    }
  }
  return out;
}

export function mergeReferences(current: Reference[], incoming: Reference[]): Reference[] {
  const key = (r: Reference) => norm(r.url ?? r.title);
  const seen = new Set(current.map(key));
  const out = [...current];
  for (const r of incoming) {
    if (!r.title.trim() && !r.url) continue;
    if (!seen.has(key(r))) {
      seen.add(key(r));
      out.push(r);
    }
  }
  return out;
}

/** Aplica as atualizações de um turno. Nunca apaga um fato já conhecido com null. */
export function applyUpdates(facts: InterviewFacts, updates: InterviewTurnOutput["updates"]): InterviewFacts {
  const next: InterviewFacts = { ...facts };
  for (const k of SCALAR_TOPICS) {
    const v = updates[k];
    if (v && v.trim()) next[k] = v.trim();
  }
  next.references = mergeReferences(facts.references, updates.newReferences);
  next.constraints = mergeList(facts.constraints, updates.newConstraints);
  next.preferences = mergeList(facts.preferences, updates.newPreferences);
  next.notes = mergeList(facts.notes, updates.newNotes);
  next.skipped = [...new Set([...facts.skipped, ...updates.skippedTopics])];
  return next;
}

export function parseFacts(raw: unknown): InterviewFacts {
  return { ...emptyFacts(), ...(raw as Partial<InterviewFacts>) };
}

/** Tópicos ainda em aberto (nem respondidos, nem pulados). */
export function missingTopics(facts: InterviewFacts): InterviewTopic[] {
  return InterviewTopic.options.filter((t) => {
    if (facts.skipped.includes(t)) return false;
    if (t === "references") return facts.references.length === 0;
    if (t === "constraints") return facts.constraints.length === 0 && facts.preferences.length === 0;
    return !facts[t];
  });
}

export function hasMinimum(facts: InterviewFacts) {
  return REQUIRED_TOPICS.every((t) => Boolean(facts[t as (typeof SCALAR_TOPICS)[number]]));
}

/**
 * Garante que nada do que o usuário informou se perca no briefing gerado pela
 * IA: todos os anexos, restrições, preferências e referências entram, mesmo
 * que o modelo os omita.
 */
export function reconcileBriefing(briefing: Briefing, facts: InterviewFacts, attachments: AttachmentDTO[]): Briefing {
  const byId = new Map(briefing.attachments.map((a) => [a.fileId, a]));
  const allAttachments = attachments.map(
    (f) => byId.get(f.id) ?? { fileId: f.id, name: f.name, usage: "Material de referência anexado pelo usuário" },
  );
  const prefsAsRequirements = facts.preferences.filter(
    (p) => ![...briefing.requirements, ...briefing.notes].some((x) => norm(x).includes(norm(p))),
  );
  return {
    ...briefing,
    references: mergeReferences(briefing.references, facts.references),
    constraints: mergeList(briefing.constraints, facts.constraints),
    requirements: mergeList(briefing.requirements, prefsAsRequirements.map((p) => `Preferência do usuário: ${p}`)),
    attachments: allAttachments,
  };
}
