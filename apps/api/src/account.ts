import { and, eq, isNull, sql } from "drizzle-orm";
import {
  agentConversations, asSystem, autoDevices, channels, files, projects, telegramLinks, users, workTasks, workspaceMembers, workspaces, ytaConnections, type Database,
} from "@seo-master/db";
import type { AccountDTO, ConnectedIntegrationDTO } from "@seo-master/contracts";

const n = (v: unknown) => Number(v ?? 0);

/** Resumo da conta para "Minha conta" (só dados do próprio usuário e dos workspaces de cliente dele). */
export async function accountInfo(db: Database, userId: string): Promise<Pick<AccountDTO, "user" | "workspaces" | "counts">> {
  return asSystem(db, async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId));
    const wss = await tx
      .select({ id: workspaces.id, name: workspaces.name, role: workspaceMembers.role, members: sql<number>`(select count(*)::int from workspace_members m where m.workspace_id = ${workspaces.id})` })
      .from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(and(eq(workspaceMembers.userId, userId), eq(workspaces.kind, "customer")));
    const ids = wss.map((w) => w.id);
    const inWs = <T extends { workspaceId: unknown }>(t: T) => (ids.length ? sql`${t.workspaceId} in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})` : sql`false`);
    const [p] = await tx.select({ c: sql<number>`count(*)::int` }).from(projects).where(inWs(projects));
    const [c] = await tx.select({ c: sql<number>`count(*)::int` }).from(agentConversations).where(and(inWs(agentConversations), eq(agentConversations.createdBy, userId)));
    const [f] = await tx.select({ c: sql<number>`count(*)::int`, b: sql<number>`coalesce(sum(${files.size}), 0)::bigint` }).from(files).where(and(inWs(files), isNull(files.deletedAt)));
    const [ch] = await tx.select({ c: sql<number>`count(*)::int` }).from(channels).where(inWs(channels));
    const [t] = await tx.select({ c: sql<number>`count(*)::int` }).from(workTasks).where(inWs(workTasks));
    return {
      user: { id: userId, name: u?.name ?? "", email: u?.email ?? "", emailVerified: Boolean(u?.emailVerifiedAt), createdAt: (u?.createdAt ?? new Date()).toISOString() },
      workspaces: wss.map((w) => ({ id: w.id, name: w.name, role: w.role, members: n(w.members) })),
      counts: { projects: n(p?.c), conversations: n(c?.c), files: n(f?.c), filesBytes: n(f?.b), channels: n(ch?.c), tasks: n(t?.c) },
    };
  });
}

/** Integrações ligadas à conta (para revisar e revogar): YouTube Analytics, Telegram e dispositivos. */
export async function integrationsFor(db: Database, w: { userId: string; workspaceId: string }): Promise<ConnectedIntegrationDTO[]> {
  return asSystem(db, async (tx) => {
    const yt = await tx.select().from(ytaConnections).where(and(eq(ytaConnections.workspaceId, w.workspaceId), sql`${ytaConnections.status} <> 'disconnected'`));
    const tg = await tx.select().from(telegramLinks).where(and(eq(telegramLinks.workspaceId, w.workspaceId), eq(telegramLinks.userId, w.userId), isNull(telegramLinks.revokedAt)));
    const dv = await tx.select().from(autoDevices).where(and(eq(autoDevices.workspaceId, w.workspaceId), eq(autoDevices.userId, w.userId), isNull(autoDevices.revokedAt)));
    return [
      ...yt.map((c): ConnectedIntegrationDTO => ({
        id: c.id, kind: "youtube", name: `YouTube Analytics · ${c.title}`, connectedAt: c.createdAt.toISOString(), revokeHref: "/analytics",
        detail: `${c.status === "reauth_required" ? "Precisa autorizar de novo. " : ""}Permissões concedidas: ${c.scopes.map((s) => s.replace("https://www.googleapis.com/auth/", "")).join(", ") || "—"}`,
      })),
      ...tg.map((l): ConnectedIntegrationDTO => ({ id: l.id, kind: "telegram", name: `Telegram${l.username ? ` · @${l.username}` : ""}`, detail: "Bot oficial do SEO Master vinculado a esta conta.", connectedAt: l.createdAt.toISOString(), revokeHref: "/telegram" })),
      ...dv.map((d): ConnectedIntegrationDTO => ({ id: d.id, kind: "device", name: `${d.kind === "desktop" ? "Aplicativo desktop" : "Extensão do navegador"} · ${d.name}`, detail: "Dispositivo pareado para automações.", connectedAt: d.createdAt.toISOString(), revokeHref: "/automacao" })),
    ];
  });
}
