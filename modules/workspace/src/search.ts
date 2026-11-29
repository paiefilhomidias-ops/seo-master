import { and, desc, eq, gte, ilike, inArray, isNull, lte, or } from "drizzle-orm";
import type { SearchResultsDTO } from "@seo-master/contracts";
import { agentMessages, files, projectFiles, projects } from "@seo-master/db";
import type { ConversationService } from "./conversations";
import { WorkspaceBase, iso, type Actor, type WorkspaceDeps } from "./deps";
import type { ProjectService } from "./projects";

type Query = { q: string; type: "all" | "projects" | "conversations" | "files"; projectId?: string; channelId?: string; agentSlug?: string; category?: string; from?: string; to?: string };

const snippet = (text: string, q: string) => {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text.replace(/\s+/g, " ").slice(0, 160);
  const s = Math.max(0, i - 60);
  return `${s ? "…" : ""}${text.slice(s, i + q.length + 100).replace(/\s+/g, " ")}${i + q.length + 100 < text.length ? "…" : ""}`;
};
const inDates = (d: string, q: Query) => (!q.from || d.slice(0, 10) >= q.from) && (!q.to || d.slice(0, 10) <= q.to);

/** Pesquisa global: projetos, conversas (título e mensagens) e arquivos (nome e conteúdo de texto). */
export class SearchService extends WorkspaceBase {
  constructor(d: WorkspaceDeps, private readonly projects: ProjectService, private readonly conversations: ConversationService) {
    super(d);
  }

  async search(actor: Actor, q: Query): Promise<SearchResultsDTO> {
    const want = (t: Query["type"]) => q.type === "all" || q.type === t;
    const like = `%${q.q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
    const out: SearchResultsDTO = { projects: [], conversations: [], files: [] };

    if (want("projects") && !q.projectId) {
      out.projects = (await this.projects.list(actor, { q: q.q, channelId: q.channelId, category: q.category, agentSlug: q.agentSlug, archived: "include" })).filter((p) => inDates(p.updatedAt, q)).slice(0, 30);
    }

    // Filtro por canal vale para o que pertence a projetos do canal.
    const channelProjects = q.channelId
      ? await this.tx(actor, async (tx) => (await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.workspaceId, actor.workspaceId), eq(projects.channelId, q.channelId!)))).map((p) => p.id))
      : null;

    if (want("conversations")) {
      const convs = (await this.conversations.list(actor, { q: q.q, projectId: q.projectId, agentSlug: q.agentSlug, archived: "include", limit: 60 }))
        .filter((c) => inDates(c.updatedAt, q) && (!channelProjects || (c.project && channelProjects.includes(c.project.id))))
        .slice(0, 30);
      const hits = convs.length
        ? await this.tx(actor, (tx) => tx.select({ conv: agentMessages.conversationId, content: agentMessages.content }).from(agentMessages).where(and(inArray(agentMessages.conversationId, convs.map((c) => c.id)), ilike(agentMessages.content, like))).orderBy(desc(agentMessages.seq)))
        : [];
      out.conversations = convs.map((c) => {
        const h = hits.find((x) => x.conv === c.id);
        return { id: c.id, title: c.title, snippet: h ? snippet(h.content, q.q) : c.preview, project: c.project, agentName: c.agent.name, updatedAt: c.updatedAt };
      });
    }

    if (want("files")) {
      out.files = await this.tx(actor, async (tx) => {
        const conds = [eq(projectFiles.workspaceId, actor.workspaceId), isNull(files.deletedAt), or(ilike(files.name, like), ilike(files.textExcerpt, like))!];
        if (q.projectId) conds.push(eq(projectFiles.projectId, q.projectId));
        if (channelProjects) conds.push(inArray(projectFiles.projectId, channelProjects.length ? channelProjects : ["00000000-0000-0000-0000-000000000000"]));
        if (q.category) conds.push(eq(projectFiles.category, q.category));
        if (q.from) conds.push(gte(projectFiles.addedAt, new Date(`${q.from}T00:00:00Z`)));
        if (q.to) conds.push(lte(projectFiles.addedAt, new Date(`${q.to}T23:59:59Z`)));
        const rows = await tx
          .select({ link: projectFiles, file: files, project: { id: projects.id, name: projects.name } })
          .from(projectFiles)
          .innerJoin(files, eq(files.id, projectFiles.fileId))
          .innerJoin(projects, eq(projects.id, projectFiles.projectId))
          .where(and(...conds))
          .orderBy(desc(projectFiles.addedAt))
          .limit(30);
        return rows.map((r) => ({
          id: r.link.id, fileId: r.file.id, name: r.file.name, mimeType: r.file.mimeType, category: r.link.category, project: r.project,
          snippet: r.file.textExcerpt && r.file.textExcerpt.toLowerCase().includes(q.q.toLowerCase()) ? snippet(r.file.textExcerpt, q.q) : null, addedAt: iso(r.link.addedAt)!,
        }));
      });
    }
    return out;
  }
}
