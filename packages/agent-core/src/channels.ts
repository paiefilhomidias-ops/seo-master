import { and, eq, inArray } from "drizzle-orm";
import { ChannelManual, renderChannelGuidelines } from "@seo-master/contracts";
import { agentHires, agentTeamMembers, channelLinks, channelVersions, channels, projects, type Tx } from "@seo-master/db";

/**
 * Diretrizes do canal vinculado a um projeto, para o contexto de um agente.
 * Só existem com Manual de Identidade APROVADO. Agentes contratados recebem
 * apenas se autorizados no canal (diretamente ou por uma equipe autorizada);
 * agentes de sistema (Sigma, Assistente) recebem sempre.
 */
export async function channelGuidelinesFor(tx: Tx, q: { workspaceId: string; projectId: string | null; agentSlug: string; system: boolean }): Promise<string | null> {
  if (!q.projectId) return null;
  const [p] = await tx.select({ channelId: projects.channelId }).from(projects).where(and(eq(projects.id, q.projectId), eq(projects.workspaceId, q.workspaceId)));
  if (!p?.channelId) return null;
  return guidelinesForChannel(tx, { ...q, channelId: p.channelId });
}

export async function guidelinesForChannel(tx: Tx, q: { workspaceId: string; channelId: string; agentSlug: string; system: boolean }): Promise<string | null> {
  const [ch] = await tx.select().from(channels).where(and(eq(channels.id, q.channelId), eq(channels.workspaceId, q.workspaceId)));
  if (!ch?.currentVersion || ch.status === "archived") return null;
  if (!q.system && !(await channelAuthorized(tx, q.workspaceId, ch.id, q.agentSlug))) return null;
  const [v] = await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, ch.id), eq(channelVersions.version, ch.currentVersion)));
  if (!v) return null;
  return renderChannelGuidelines(ch.name, ChannelManual.parse(v.manual ?? {}));
}

/** Agente contratado autorizado no canal (vínculo direto ou equipe autorizada da qual é membro). */
export async function channelAuthorized(tx: Tx, workspaceId: string, channelId: string, agentSlug: string) {
  const links = await tx.select().from(channelLinks).where(and(eq(channelLinks.channelId, channelId), eq(channelLinks.workspaceId, workspaceId)));
  const hireIds = links.filter((l) => l.kind === "agent" && l.hireId).map((l) => l.hireId!);
  if (hireIds.length) {
    const hires = await tx.select({ slug: agentHires.agentSlug, custom: agentHires.customAgentId, status: agentHires.status }).from(agentHires).where(inArray(agentHires.id, hireIds));
    if (hires.some((h) => h.status === "active" && (h.slug === agentSlug || `custom-${h.custom}` === agentSlug))) return true;
  }
  const teamIds = links.filter((l) => l.kind === "team" && l.teamId).map((l) => l.teamId!);
  if (teamIds.length) {
    const members = await tx.select({ slug: agentTeamMembers.agentSlug }).from(agentTeamMembers).where(inArray(agentTeamMembers.teamId, teamIds));
    if (members.some((m) => m.slug === agentSlug)) return true;
  }
  return false;
}
