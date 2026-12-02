import { z } from "zod";
import { patchOf } from "./patch";

/* =====================================================================
 * SEO Knowledge Studio (Bloco 17): bibliotecas de conhecimento nativas,
 * fontes processadas e indexadas, chat com citações, ferramentas de
 * estudo e acesso controlado dos agentes pelo Agent Core.
 * ===================================================================== */

export const KB_LIMITS = { fileMB: 30, urlMB: 5, textChars: 2_000_000, sourcesPerLibrary: 300, chatChunks: 8, studioChars: 48_000, studioSources: 20 } as const;
export const KB_SOURCE_CATEGORIES = ["Referência", "Documentação técnica", "Pesquisa", "Relatório", "Manual do canal", "Transcrição", "Diretrizes de marca", "Entregas de agentes", "Outros"] as const;

export const LibraryInput = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2_000).default(""),
  objective: z.string().trim().max(1_000).default(""),
  category: z.string().trim().max(80).default(""),
  projectId: z.uuid().nullable().default(null),
  channelId: z.uuid().nullable().default(null),
});
export const UpdateLibraryInput = patchOf(LibraryInput).extend({ archived: z.boolean().optional() });

export const AccessInput = z.object({
  kind: z.enum(["agent", "project", "channel"]),
  ref: z.string().min(1).max(120),
  mode: z.enum(["read", "write"]).default("read"),
  /** Fontes visíveis ao agente (nulo = todas). */
  sourceIds: z.array(z.uuid()).max(300).nullable().default(null),
});
export const TextSourceInput = z.object({ title: z.string().trim().min(1).max(200), text: z.string().trim().min(1).max(2_000_000), kind: z.enum(["text", "transcript"]).default("text"), category: z.string().trim().max(80).default("") });
export const UrlSourceInput = z.object({ url: z.url().max(2_000), title: z.string().trim().max(200).optional(), category: z.string().trim().max(80).default("") });
export const UpdateSourceInput = z.object({ title: z.string().trim().min(1).max(200).optional(), category: z.string().trim().max(80).optional() });
export const ReplaceSourceInput = z.object({ text: z.string().trim().min(1).max(2_000_000).optional(), url: z.url().max(2_000).optional(), note: z.string().trim().max(300).default("") });

export const SourceDTO = z.object({
  id: z.string(), kind: z.string(), title: z.string(), category: z.string(), status: z.enum(["pending", "processing", "ready", "failed"]), error: z.string().nullable(),
  version: z.number(), chars: z.number(), chunkCount: z.number(), topics: z.array(z.string()), url: z.string().nullable(), fileId: z.string().nullable(), mimeType: z.string().nullable(),
  meta: z.record(z.string(), z.unknown()), createdAt: z.string(), updatedAt: z.string(),
});
export type SourceDTO = z.infer<typeof SourceDTO>;
export const AccessDTO = z.object({ id: z.string(), kind: z.enum(["agent", "project", "channel"]), ref: z.string(), label: z.string(), mode: z.enum(["read", "write"]), sourceIds: z.array(z.string()).nullable() });
export type AccessDTO = z.infer<typeof AccessDTO>;
export const LibraryDTO = z.object({
  id: z.string(), name: z.string(), description: z.string(), objective: z.string(), category: z.string(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(), channel: z.object({ id: z.string(), name: z.string() }).nullable(),
  sources: z.array(SourceDTO), access: z.array(AccessDTO), topics: z.array(z.object({ term: z.string(), sources: z.number() })),
  archived: z.boolean(), createdAt: z.string(), updatedAt: z.string(),
});
export type LibraryDTO = z.infer<typeof LibraryDTO>;

/** Citação: sempre um segmento efetivamente recuperado (com cópia do trecho e da versão usada). */
export const CitationDTO = z.object({
  n: z.number(), chunkId: z.string(), sourceId: z.string(), sourceTitle: z.string(), page: z.number().nullable(), section: z.string().nullable(),
  quote: z.string(), version: z.number(), url: z.string().nullable(), fileId: z.string().nullable(),
  /** Calculado na leitura: a fonte mudou (ou foi removida) depois da resposta. */
  stale: z.boolean().default(false),
});
export type CitationDTO = z.infer<typeof CitationDTO>;

/** Saída estruturada do assistente da base (chat). */
export const KnowledgeAnswerOutput = z.object({
  answer: z.string().describe("Resposta em Markdown, com marcadores [n] logo após cada informação tirada do trecho n"),
  statements: z.array(z.object({ text: z.string(), basis: z.enum(["fonte", "interpretação"]), citations: z.array(z.number().int()) })).max(20).describe("Principais afirmações da resposta e sua base: 'fonte' (dito nos trechos citados) ou 'interpretação' (conclusão sua)"),
  insufficient: z.boolean().describe("true se os trechos não bastam para responder bem"),
  followUps: z.array(z.string()).max(3).describe("Perguntas complementares úteis"),
});
export const KbMessageDTO = z.object({
  id: z.string(), role: z.enum(["user", "assistant"]), content: z.string(), citations: z.array(CitationDTO),
  statements: KnowledgeAnswerOutput.shape.statements, insufficient: z.boolean(), followUps: z.array(z.string()), status: z.enum(["complete", "error"]), error: z.string().nullable(), createdAt: z.string(),
});
export type KbMessageDTO = z.infer<typeof KbMessageDTO>;
export const AskInput = z.object({ conversationId: z.uuid().nullable().default(null), message: z.string().trim().min(2).max(4_000), sourceIds: z.array(z.uuid()).max(300).nullable().default(null) });

export const STUDIO_TOOLS = {
  summary: { label: "Resumo", guide: "Resumo fiel das ideias principais, em parágrafos curtos." },
  report: { label: "Relatório", guide: "Relatório estruturado: contexto, achados, evidências, implicações e recomendações (estas marcadas como interpretação)." },
  study_guide: { label: "Guia de estudo", guide: "Guia de estudo com objetivos, tópicos em ordem lógica, pontos-chave e perguntas de revisão." },
  qa: { label: "Perguntas e respostas", guide: "Lista de perguntas importantes com respostas curtas fundamentadas." },
  concepts: { label: "Conceitos importantes", guide: "Lista dos conceitos centrais com uma explicação de cada um." },
  glossary: { label: "Glossário", guide: "Glossário em ordem alfabética dos termos técnicos, com definição tirada das fontes." },
  comparison: { label: "Comparação entre documentos", guide: "Comparação entre as fontes: pontos em comum, divergências e lacunas; tabela quando útil." },
  thematic: { label: "Análise temática", guide: "Temas recorrentes, como cada fonte trata cada tema, e tensões entre eles." },
  mindmap: { label: "Mapa mental", guide: "Mapa mental hierárquico: tema central, ramos principais e sub-ramos curtos." },
  outline: { label: "Estrutura de tópicos", guide: "Estrutura de tópicos numerada (1, 1.1, 1.1.1) cobrindo o conteúdo." },
} as const;
export type StudioTool = keyof typeof STUDIO_TOOLS;
export const StudioInput = z.object({
  kind: z.enum(["summary", "report", "study_guide", "qa", "concepts", "glossary", "comparison", "thematic", "mindmap", "outline"]),
  sourceIds: z.array(z.uuid()).min(1).max(20),
  instructions: z.string().trim().max(1_000).default(""),
});
export const StudioOutput = z.object({
  title: z.string(),
  markdown: z.string().describe("Conteúdo em Markdown com marcadores [n] referentes aos trechos usados"),
  mindmap: z.array(z.object({ id: z.string(), parent: z.string().nullable(), label: z.string(), citations: z.array(z.number().int()).default([]) })).max(120).default([]).describe("Só para mapa mental: nós com id, pai (null na raiz) e rótulo curto"),
});
export const NoteDTO = z.object({
  id: z.string(), kind: z.string(), title: z.string(), sourceIds: z.array(z.string()), markdown: z.string(),
  mindmap: StudioOutput.shape.mindmap, citations: z.array(CitationDTO),
  coverage: z.array(z.object({ sourceId: z.string(), title: z.string(), usedChunks: z.number(), totalChunks: z.number() })), createdAt: z.string(),
});
export type NoteDTO = z.infer<typeof NoteDTO>;

export const KbEventDTO = z.object({ id: z.string(), kind: z.string(), detail: z.string(), agentSlug: z.string().nullable(), createdAt: z.string() });
export const KbQueryDTO = z.object({ id: z.string(), origin: z.enum(["chat", "studio", "agent"]), agentSlug: z.string().nullable(), query: z.string(), chunks: z.number(), createdAt: z.string() });
