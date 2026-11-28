export const teamsManifest = {
  id: "teams",
  name: "AI Teams",
  version: "0.1.0",
  dependsOn: ["sigma", "agents", "canvas"],
  tables: ["agent_teams", "agent_team_members", "project_teams", "agent_team_events"],
  emits: [],
  consumes: [],
  aiPurposes: ["teams.suggest"],
} as const;
