import { SIGMA_HANDOFF_EVENT } from "@seo-master/contracts";

export const sigmaManifest = {
  id: "sigma",
  name: "Sigma Agent",
  version: "0.1.0",
  dependsOn: ["ideas", "files", "agents"],
  tables: ["sigma_messages", "execution_plans", "project_tasks", "task_results", "project_deliveries", "memory_entries", "project_activity"],
  emits: [],
  consumes: [SIGMA_HANDOFF_EVENT],
  aiPurposes: ["sigma.plan", "sigma.chat", "sigma.review", "sigma.consolidation", "agents.task.*"],
} as const;
