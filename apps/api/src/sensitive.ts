import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  agentConversations, asSystem, autoDevices, files, mktAdmins, projectFiles, projects, telegramLinks, users, withUser, workTasks, ytaConnections, type Database,
} from "@seo-master/db";
import type { PlatformAdmins } from "@seo-master/module-marketing";
import type { ProtectedRoute } from "@seo-master/module-security";

const uuid = z.string().uuid();
const param = (req: FastifyRequest, k: string) => {
  const v = (req.params as Record<string, unknown> | undefined)?.[k];
  return uuid.safeParse(v).success ? (v as string) : null;
};
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Operações sensíveis e como o servidor as DESCREVE antes de pedir aprovação. A descrição lê o
 * alvo com as permissões do próprio usuário (RLS): alvo inexistente ou alheio devolve null e a
 * rota segue para responder 404/403 normalmente — o guarda nunca revela dados de outra conta.
 */
export function sensitiveRoutes(db: Database, admins: PlatformAdmins): ProtectedRoute[] {
  return [
    {
      method: "POST", url: "/api/workspace/projects/:id/delete", action: "project.delete", password: true,
      describe: async (req, w) => {
        const id = param(req, "id");
        if (!id) return null;
        return withUser(db, w.userId, async (tx) => {
          const [p] = await tx.select({ name: projects.name }).from(projects).where(and(eq(projects.id, id), eq(projects.workspaceId, w.workspaceId)));
          if (!p) return null;
          const [t] = await tx.select({ n: sql<number>`count(*)::int` }).from(workTasks).where(eq(workTasks.projectId, id));
          const [f] = await tx.select({ n: sql<number>`count(*)::int` }).from(projectFiles).where(eq(projectFiles.projectId, id));
          const [c] = await tx.select({ n: sql<number>`count(*)::int` }).from(agentConversations).where(eq(agentConversations.projectId, id));
          return {
            targetType: "project", targetId: id, summary: `Excluir definitivamente o projeto "${p.name}".`,
            details: [`${count(t?.n ?? 0, "tarefa será apagada", "tarefas serão apagadas")}.`, `${count(f?.n ?? 0, "arquivo vinculado sai", "arquivos vinculados saem")} do projeto.`, `${count(c?.n ?? 0, "conversa perde", "conversas perdem")} o vínculo com o projeto.`, "Não é possível desfazer."],
          };
        });
      },
    },
    {
      method: "DELETE", url: "/api/workspace/projects/:id/files/:sub", action: "file.delete",
      describe: async (req, w) => {
        const id = param(req, "id"), sub = param(req, "sub");
        if (!id || !sub) return null;
        return withUser(db, w.userId, async (tx) => {
          const [r] = await tx.select({ name: files.name, fileId: files.id }).from(projectFiles).innerJoin(files, eq(files.id, projectFiles.fileId))
            .where(and(eq(projectFiles.id, sub), eq(projectFiles.projectId, id), eq(projectFiles.workspaceId, w.workspaceId)));
          if (!r) return null;
          const [other] = await tx.select({ n: sql<number>`count(*)::int` }).from(projectFiles).where(and(eq(projectFiles.fileId, r.fileId), ne(projectFiles.projectId, id)));
          return {
            targetType: "project_file", targetId: sub, summary: `Excluir o arquivo "${r.name}" do projeto.`,
            details: (other?.n ?? 0) > 0
              ? ["O arquivo continua em outros projetos; aqui só o vínculo é removido."]
              : ["O arquivo e as versões anteriores vão para a lixeira.", "O conteúdo é apagado do armazenamento em 30 dias."],
          };
        });
      },
    },
    {
      method: "DELETE", url: "/api/workspace/conversations/:id", action: "conversation.delete",
      describe: async (req, w) => {
        const id = param(req, "id");
        if (!id) return null;
        return withUser(db, w.userId, async (tx) => {
          const [c] = await tx.select({ title: agentConversations.title, createdBy: agentConversations.createdBy }).from(agentConversations).where(and(eq(agentConversations.id, id), eq(agentConversations.workspaceId, w.workspaceId)));
          if (!c || c.createdBy !== w.userId) return null;
          return { targetType: "conversation", targetId: id, summary: `Excluir a conversa "${c.title}" e todas as mensagens.`, details: ["Os arquivos anexados continuam em Arquivos.", "Não é possível desfazer."] };
        });
      },
    },
    {
      method: "POST", url: "/api/analytics/connections/:id/disconnect", action: "channel.disconnect",
      describe: async (req, w) => {
        const id = param(req, "id");
        if (!id) return null;
        const del = Boolean((req.body as { deleteData?: unknown } | undefined)?.deleteData);
        return withUser(db, w.userId, async (tx) => {
          const [c] = await tx.select({ title: ytaConnections.title }).from(ytaConnections).where(and(eq(ytaConnections.id, id), eq(ytaConnections.workspaceId, w.workspaceId)));
          if (!c) return null;
          return {
            targetType: "yta_connection", targetId: id, summary: `Desconectar o canal "${c.title}" do YouTube Analytics.`,
            details: ["A autorização é revogada no Google e os tokens são apagados.", del ? "Os dados já coletados também serão apagados." : "Os dados já coletados continuam disponíveis."],
          };
        });
      },
    },
    {
      method: "POST", url: "/api/telegram/link/revoke", action: "telegram.unlink",
      describe: async (_req, w) => {
        const [l] = await asSystem(db, (tx) => tx.select({ id: telegramLinks.id, username: telegramLinks.username, firstName: telegramLinks.firstName }).from(telegramLinks).where(and(eq(telegramLinks.userId, w.userId), eq(telegramLinks.workspaceId, w.workspaceId), isNull(telegramLinks.revokedAt))));
        if (!l) return null;
        return { targetType: "telegram_link", targetId: l.id, summary: `Desconectar o Telegram ${l.username ? `@${l.username}` : l.firstName}.`, details: ["O bot deixa de responder a este Telegram.", "Para usar de novo, gere um novo código."] };
      },
    },
    {
      method: "DELETE", url: "/api/automation/devices/:id", action: "device.revoke",
      describe: async (req, w) => {
        const id = param(req, "id");
        if (!id) return null;
        const [d] = await asSystem(db, (tx) => tx.select({ name: autoDevices.name, kind: autoDevices.kind }).from(autoDevices).where(and(eq(autoDevices.id, id), eq(autoDevices.userId, w.userId), eq(autoDevices.workspaceId, w.workspaceId), isNull(autoDevices.revokedAt))));
        if (!d) return null;
        return { targetType: "auto_device", targetId: id, summary: `Revogar o ${d.kind === "desktop" ? "aplicativo desktop" : "navegador"} "${d.name}".`, details: ["O token do dispositivo deixa de valer imediatamente.", "Automações em andamento nele são interrompidas."] };
      },
    },
    {
      method: "POST", url: "/api/account/sessions/revoke-others", action: "sessions.revoke_all",
      describe: async (_req, w) => ({ targetType: "user", targetId: w.userId, summary: "Encerrar todas as outras sessões da sua conta.", details: ["Outros navegadores e dispositivos precisarão entrar de novo.", "Esta sessão continua ativa."] }),
    },
    {
      method: "POST", url: "/api/privacy/exports", action: "account.export", password: true,
      describe: async (_req, w) => ({ targetType: "user", targetId: w.userId, summary: "Gerar um arquivo com todos os seus dados.", details: ["Inclui projetos, conversas, tarefas, canais e metadados de arquivos.", "Senhas, tokens e chaves não são incluídos.", "O arquivo fica disponível por 48 horas, só para você."] }),
    },
    {
      method: "PUT", url: "/api/admin/admins/:userId", action: "admin.update_access", password: true,
      describe: async (req, w) => {
        const target = param(req, "userId");
        const me = await admins.of(w.userId);
        if (!target || !me || me.role !== "owner" || target === w.userId) return null;
        const [u] = await asSystem(db, (tx) => tx.select({ name: users.name, email: users.email, role: mktAdmins.role }).from(mktAdmins).innerJoin(users, eq(users.id, mktAdmins.userId)).where(eq(mktAdmins.userId, target)));
        if (!u) return null;
        const role = String((req.body as { role?: unknown } | undefined)?.role ?? "");
        return { targetType: "admin", targetId: target, summary: `Alterar o acesso administrativo de ${u.name} <${u.email}>.`, details: [`Nível atual: ${u.role}. Novo nível: ${role || "—"}.`, "A alteração fica na auditoria administrativa."] };
      },
    },
    {
      method: "DELETE", url: "/api/admin/admins/:userId", action: "admin.revoke", password: true,
      describe: async (req, w) => {
        const target = param(req, "userId");
        const me = await admins.of(w.userId);
        if (!target || !me || me.role !== "owner" || target === w.userId) return null;
        const [u] = await asSystem(db, (tx) => tx.select({ name: users.name, email: users.email }).from(mktAdmins).innerJoin(users, eq(users.id, mktAdmins.userId)).where(and(eq(mktAdmins.userId, target), isNull(mktAdmins.revokedAt))));
        if (!u) return null;
        return { targetType: "admin", targetId: target, summary: `Remover o acesso administrativo de ${u.name} <${u.email}>.`, details: ["A pessoa perde o Admin Panel e o Marketing AI imediatamente.", "A remoção fica na auditoria administrativa."] };
      },
    },
  ];
}
