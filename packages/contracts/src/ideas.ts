import { z } from "zod";

/* =====================================================================
 * Idea Studio — contratos compartilhados entre web, API, módulo e Sigma.
 * ===================================================================== */

export const IdeaStatus = z.enum([
  "interviewing", // entrevista em andamento
  "briefing_review", // briefing gerado, aguardando revisão/confirmação
  "confirmed", // briefing confirmado pelo usuário
  "sent_to_sigma", // transferido ao Sigma Agent (projeto criado)
]);
export type IdeaStatus = z.infer<typeof IdeaStatus>;

/** Tópicos que a entrevista investiga (Bloco 4, item 3). */
export const InterviewTopic = z.enum([
  "idea",
  "goal",
  "audience",
  "niche",
  "format",
  "duration",
  "visualStyle",
  "narrativeStyle",
  "references",
  "constraints",
]);
export type InterviewTopic = z.infer<typeof InterviewTopic>;

export const TOPIC_LABELS: Record<InterviewTopic, string> = {
  idea: "Ideia principal",
  goal: "Objetivo",
  audience: "Público-alvo",
  niche: "Nicho",
  format: "Formato",
  duration: "Duração",
  visualStyle: "Estilo visual",
  narrativeStyle: "Estilo narrativo",
  references: "Referências",
  constraints: "Restrições e preferências",
};

export const Reference = z.object({
  title: z.string().describe("Nome curto da referência (canal, vídeo, estilo, obra)"),
  url: z.string().nullable().describe("URL, se o usuário informou; senão null"),
  note: z.string().nullable().describe("Por que essa referência importa; senão null"),
});
export type Reference = z.infer<typeof Reference>;

/**
 * Fatos coletados na entrevista. É o "estado" salvo a cada turno — a fonte
 * para não repetir perguntas e para montar o briefing.
 */
export const InterviewFacts = z.object({
  idea: z.string().nullable(),
  goal: z.string().nullable(),
  audience: z.string().nullable(),
  niche: z.string().nullable(),
  format: z.string().nullable(),
  duration: z.string().nullable(),
  visualStyle: z.string().nullable(),
  narrativeStyle: z.string().nullable(),
  references: z.array(Reference),
  constraints: z.array(z.string()),
  preferences: z.array(z.string()),
  notes: z.array(z.string()),
  /** Tópicos que o usuário pediu para pular ou deixar a critério da IA. */
  skipped: z.array(InterviewTopic),
});
export type InterviewFacts = z.infer<typeof InterviewFacts>;

export const emptyFacts = (): InterviewFacts => ({
  idea: null,
  goal: null,
  audience: null,
  niche: null,
  format: null,
  duration: null,
  visualStyle: null,
  narrativeStyle: null,
  references: [],
  constraints: [],
  preferences: [],
  notes: [],
  skipped: [],
});

export const BriefingAttachment = z.object({
  fileId: z.string(),
  name: z.string(),
  usage: z.string().describe("Como o material deve ser usado no projeto"),
});

/** Briefing estruturado (Bloco 4, item 4). */
export const Briefing = z.object({
  projectName: z.string().describe("Nome provisório do projeto"),
  coreIdea: z.string().describe("Ideia central em 1–3 frases"),
  objective: z.string(),
  targetAudience: z.string(),
  niche: z.string(),
  format: z.string(),
  visualStyle: z.string(),
  narrativeStyle: z.string(),
  estimatedDuration: z.string(),
  references: z.array(Reference),
  requirements: z.array(z.string()).describe("Requisitos obrigatórios"),
  constraints: z.array(z.string()).describe("Restrições: o que evitar ou não fazer"),
  attachments: z.array(BriefingAttachment).describe("Materiais anexados e seu uso"),
  notes: z.array(z.string()).describe("Observações importantes"),
});
export type Briefing = z.infer<typeof Briefing>;

export const BriefingStatus = z.enum(["draft", "confirmed", "superseded"]);
export const BriefingSource = z.enum(["ai", "ai_revision", "user_edit"]);

export const BriefingVersion = z.object({
  id: z.string(),
  version: z.number().int(),
  status: BriefingStatus,
  source: BriefingSource,
  data: Briefing,
  createdAt: z.string(),
  confirmedAt: z.string().nullable(),
});
export type BriefingVersion = z.infer<typeof BriefingVersion>;

export const AttachmentDTO = z.object({
  id: z.string(),
  name: z.string(),
  mimeType: z.string(),
  size: z.number(),
});
export type AttachmentDTO = z.infer<typeof AttachmentDTO>;

export const MessageKind = z.enum(["chat", "briefing", "event"]);

export const IdeaMessageDTO = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant", "system"]),
  kind: MessageKind,
  content: z.string(),
  attachments: z.array(AttachmentDTO),
  briefingVersion: z.number().nullable(),
  createdAt: z.string(),
});
export type IdeaMessageDTO = z.infer<typeof IdeaMessageDTO>;

export const IdeaSummaryDTO = z.object({
  id: z.string(),
  title: z.string(),
  status: IdeaStatus,
  updatedAt: z.string(),
  projectId: z.string().nullable(),
});
export type IdeaSummaryDTO = z.infer<typeof IdeaSummaryDTO>;

export const IdeaDetailDTO = IdeaSummaryDTO.extend({
  facts: InterviewFacts,
  messages: z.array(IdeaMessageDTO),
  briefing: BriefingVersion.nullable(),
  attachments: z.array(AttachmentDTO),
  /** Tópicos ainda sem resposta (para o painel de progresso). */
  missingTopics: z.array(InterviewTopic),
});
export type IdeaDetailDTO = z.infer<typeof IdeaDetailDTO>;

/* ---------------- Requisições ---------------- */

export const CreateIdeaInput = z.object({
  text: z.string().trim().max(20_000).optional(),
  attachmentIds: z.array(z.uuid()).max(10).default([]),
});
export const SendMessageInput = z.object({
  text: z.string().trim().max(20_000).default(""),
  attachmentIds: z.array(z.uuid()).max(10).default([]),
});
/** `baseVersion`: versão sobre a qual o usuário editou (controle de concorrência). */
export const UpdateBriefingInput = z.object({ data: Briefing, baseVersion: z.number().int() });

/* =====================================================================
 * Transferência para o Sigma Agent — pacote de contexto versionado.
 * Tudo o que o Sigma precisa, sem perda: briefing, entrevista completa,
 * fatos estruturados, arquivos e preferências/restrições.
 * ===================================================================== */

export const SigmaHandoffV1 = z.object({
  schemaVersion: z.literal(1),
  kind: z.literal("idea_studio.briefing"),
  createdAt: z.string(),
  source: z.object({
    ideaId: z.string(),
    briefingId: z.string(),
    briefingVersion: z.number().int(),
    createdBy: z.string(),
  }),
  project: z.object({ id: z.string(), name: z.string(), workspaceId: z.string() }),
  briefing: Briefing,
  interview: z.object({
    facts: InterviewFacts,
    transcript: z.array(
      z.object({
        role: z.enum(["user", "assistant", "system"]),
        kind: MessageKind,
        content: z.string(),
        attachmentIds: z.array(z.string()),
        createdAt: z.string(),
      }),
    ),
  }),
  attachments: z.array(AttachmentDTO.extend({ storageKey: z.string(), textExcerpt: z.string().nullable() })),
  userDirectives: z.object({
    requirements: z.array(z.string()),
    constraints: z.array(z.string()),
    preferences: z.array(z.string()),
  }),
  /** O que se espera do Sigma ao receber o pacote. */
  instructions: z.string(),
});
export type SigmaHandoffV1 = z.infer<typeof SigmaHandoffV1>;

/** Evento de domínio publicado quando um briefing é enviado ao Sigma. */
export const SIGMA_HANDOFF_EVENT = "sigma.project_handoff.created" as const;
