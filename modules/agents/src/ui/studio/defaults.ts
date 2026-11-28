import type { CustomAgentConfig } from "@seo-master/contracts";

/** Configuração inicial (espelha defaultConfig do pacote de agentes, sem importar código de servidor). */
export function defaultAgentConfig(name = "Novo agente"): CustomAgentConfig {
  return {
    identity: {
      name,
      role: "Assistente especializado",
      description: "Descreva o que este agente faz e para quem.",
      specialty: "Defina a especialidade",
      category: "Geral",
      personality: "",
      tone: "",
      writingStyle: "",
      reasoningStyle: "",
      desiredBehaviors: [],
      forbiddenBehaviors: [],
    },
    instructions: {
      main: "Descreva aqui, com detalhes, como o agente deve trabalhar, o que entregar e com qual qualidade.",
      objectives: [],
      responsibilities: [],
      procedures: [],
      rules: [],
      restrictions: [],
      qualityCriteria: [],
      examples: [],
      taskGuidelines: [],
    },
    model: { primary: "claude-sonnet-5-5", fallback: "claude-opus-5-5", effort: "medium" },
    tools: ["project_context", "agent_collaboration", "workflow_execution"],
    memory: { agentMemory: true, sharedKnowledge: true, projectKnowledge: true, projectFiles: false, conversationHistory: true, knowledgeFileIds: [], knowledgeLibraryIds: [] },
    autonomy: "semi",
    limits: { maxCreditsPerRun: 50, maxCreditsPerDay: 300 },
    collaboration: { sigmaCanAssign: true, workflows: true },
    avatar: { icon: "Bot", fileId: null },
  };
}
