import { SIGMA_HANDOFF_EVENT } from "@seo-master/contracts";

/** Declaração do módulo para o registro da plataforma (docs/ARQUITETURA.md §2). */
export const ideasManifest = {
  id: "ideas",
  name: "Idea Studio",
  version: "0.1.0",
  dependsOn: ["workspaces", "files"],
  tables: ["ideas", "idea_messages", "idea_briefings", "projects", "project_contexts"],
  emits: [SIGMA_HANDOFF_EVENT],
  consumes: [],
  aiPurposes: ["ideas.interview_turn", "ideas.briefing", "ideas.briefing_revision"],
} as const;
