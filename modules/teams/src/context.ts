import { and, eq, inArray, ne } from "drizzle-orm";
import { agentTeamMembers, agentTeams, projectTeams, type Tx } from "@seo-master/db";
import type { ProjectTeamContext } from "@seo-master/contracts";

/**
 * Equipes (ativas ou pausadas) associadas a um projeto, com membros e papéis.
 * Implementa a porta `TeamContextPort` do Sigma: o planejador e os agentes
 * recebem papéis, líder e acordos da equipe.
 */
export async function teamsForProject(tx: Tx, workspaceId: string, projectId: string): Promise<ProjectTeamContext[]> {
  const rows = await tx
    .select({ team: agentTeams })
    .from(projectTeams)
    .innerJoin(agentTeams, eq(agentTeams.id, projectTeams.teamId))
    .where(and(eq(projectTeams.projectId, projectId), eq(projectTeams.workspaceId, workspaceId), eq(projectTeams.status, "active"), ne(agentTeams.status, "archived")));
  if (!rows.length) return [];
  const members = await tx.select().from(agentTeamMembers).where(inArray(agentTeamMembers.teamId, rows.map((r) => r.team.id)));
  return rows.map(({ team }) => ({
    id: team.id,
    name: team.name,
    objective: team.objective,
    norms: team.norms,
    status: team.status,
    leaderSlug: team.leaderSlug,
    members: members
      .filter((m) => m.teamId === team.id)
      .sort((a, b) => a.position - b.position)
      .map((m) => ({ agentSlug: m.agentSlug, responsibility: m.responsibility })),
  }));
}

export const teamContextPort = { forProject: teamsForProject };
