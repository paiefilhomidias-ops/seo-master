export const agentsManifest = {
  id: "agents",
  name: "Agent Marketplace",
  version: "0.1.0",
  dependsOn: ["billing", "files"],
  tables: ["agent_hires", "project_agents", "agent_conversations", "agent_messages", "custom_agents"],
  emits: [],
  consumes: [],
  aiPurposes: ["agents.chat.*"],
} as const;
