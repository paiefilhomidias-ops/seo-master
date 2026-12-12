import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { ContextSection } from "@seo-master/agents";
import { channelGuidelinesFor, type MemoryService } from "@seo-master/agent-core";
import { ProjectPreferences } from "@seo-master/contracts";
import { agentTeamMembers, agentTeams, channels, files, projectFiles, projectTeams, workTasks, type Tx } from "@seo-master/db";
import { agentReadable } from "@seo-master/files";
import type { ProjectRow } from "./deps";

/** Quem receberia o contexto: Assistente, Sigma ou agente contratado (com seus escopos de contexto). */
export type ContextReader = { kind: "assistant" | "sigma" | "hired"; slug: string; scopes: string[] };

export const preferencesOf = (p: ProjectRow) => ProjectPreferences.parse(p.preferences ?? {});

/**
 * O agente pode ler o contexto deste projeto? Agentes contratados só quando
 * autorizados no projeto (verificado por quem chama); Assistente e Sigma
 * conforme a preferência do projeto.
 */
export function canReadProject(p: ProjectRow, reader: ContextReader) {
  const prefs = preferencesOf(p);
  if (reader.kind === "assistant") return prefs.aiContext.assistant;
  if (reader.kind === "sigma") return prefs.aiContext.sigma;
  return true;
}

/** Seções de contexto do projeto para uma conversa, respeitando os escopos do agente. */
export async function projectSections(tx: Tx, memory: MemoryService, p: ProjectRow, reader: ContextReader): Promise<{ sections: ContextSection[]; files: number }> {
  const system = reader.kind !== "hired";
  const has = (s: string) => system || reader.scopes.includes(s);
  const [ch] = p.channelId ? await tx.select().from(channels).where(eq(channels.id, p.channelId)) : [];
  const info = [
    `Nome: ${p.name}`,
    p.description && `Descrição: ${p.description}`,
    p.objectives.length ? `Objetivos:\n${p.objectives.map((o) => `- ${o}`).join("\n")}` : "",
    p.category && `Categoria: ${p.category}`,
    p.tags.length ? `Etiquetas: ${p.tags.join(", ")}` : "",
    ch && `Canal do YouTube: ${ch.name}${ch.youtubeChannelId ? ` (${ch.youtubeChannelId})` : ""}`,
    p.dueDate && `Prazo final: ${p.dueDate}`,
  ]
    .filter(Boolean)
    .join("\n");
  const sections: ContextSection[] = [{ tag: "projeto", body: info, priority: 1 }];
  // Diretrizes do canal (Manual aprovado): agentes contratados só se autorizados no canal.
  const guidelines = await channelGuidelinesFor(tx, { workspaceId: p.workspaceId, projectId: p.id, agentSlug: reader.slug, system });
  if (guidelines) sections.push({ tag: "diretrizes_do_canal", body: guidelines, priority: 2, minChars: 2_000 });

  const mem = await memory.forAgent(tx, p.workspaceId, { agentSlug: reader.slug, projectId: p.id, scopes: { project: has("project_directives") || has("briefing"), agentMemory: has("agent_memory"), shared: has("shared_knowledge") } });
  if (mem.directives.length) sections.push({ tag: "decisoes_e_diretivas_do_projeto", body: mem.directives.map((d) => `- (${d.kind}) ${d.content}`).join("\n"), priority: 2 });
  if (mem.agentMemory.length) sections.push({ tag: "sua_memoria", body: mem.agentMemory.map((m) => `- ${m}`).join("\n"), priority: 3 });
  if (mem.shared.length || mem.team.length) sections.push({ tag: "conhecimento_compartilhado", body: [...mem.shared, ...mem.team].map((m) => `- ${m}`).join("\n"), priority: 4 });

  const tasks = await tx.select().from(workTasks).where(and(eq(workTasks.projectId, p.id), ne(workTasks.status, "cancelled"))).limit(40);
  if (tasks.length) sections.push({ tag: "tarefas_do_projeto", body: tasks.map((t) => `- [${t.status === "done" ? "concluída" : "aberta"}] ${t.title}${t.dueDate ? ` (prazo ${t.dueDate})` : ""}`).join("\n"), priority: 4 });

  if (system) {
    const teams = await tx
      .select({ id: agentTeams.id, name: agentTeams.name, objective: agentTeams.objective })
      .from(projectTeams)
      .innerJoin(agentTeams, eq(agentTeams.id, projectTeams.teamId))
      .where(and(eq(projectTeams.projectId, p.id), eq(projectTeams.status, "active")));
    if (teams.length) {
      const members = await tx.select().from(agentTeamMembers).where(inArray(agentTeamMembers.teamId, teams.map((t) => t.id)));
      sections.push({ tag: "equipes_do_projeto", body: teams.map((t) => `- ${t.name}: ${members.filter((m) => m.teamId === t.id).map((m) => m.agentSlug).join(", ")}${t.objective ? ` — ${t.objective}` : ""}`).join("\n"), priority: 4 });
    }
  }

  let nFiles = 0;
  if (has("project_files")) {
    const rows = await tx
      .select({ name: files.name, excerpt: files.textExcerpt, category: projectFiles.category })
      .from(projectFiles)
      .innerJoin(files, eq(files.id, projectFiles.fileId))
      .where(and(eq(projectFiles.projectId, p.id), eq(projectFiles.sharedWithAgents, true), isNull(files.deletedAt), agentReadable(reader.kind === "hired" ? reader.slug : null)))
      .limit(30);
    const readable = rows.filter((r) => r.excerpt);
    nFiles = readable.length;
    if (rows.length) {
      sections.push({
        tag: "arquivos_do_projeto",
        body: [
          `Arquivos compartilhados com os agentes: ${rows.map((r) => `${r.name} (${r.category})`).join("; ")}`,
          ...readable.map((r) => `<arquivo nome="${r.name.replace(/"/g, "'")}">\n${r.excerpt!.slice(0, 15_000)}\n</arquivo>`),
        ].join("\n\n"),
        priority: 5,
        untrusted: true,
        minChars: 2_000,
      });
    }
  }
  return { sections, files: nFiles };
}
