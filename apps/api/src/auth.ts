import { and, eq, isNull } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { asSystem, users, workspaceMembers, workspaces, type Database } from "@seo-master/db";
import type { Actor } from "@seo-master/module-ideas";
import { SESSION_COOKIE, type ActiveSession, type SessionStore } from "@seo-master/module-security";

/**
 * Autenticação de DESENVOLVIMENTO (AUTH_MODE=dev): dois usuários fictícios, cada um com seu
 * workspace, selecionados por cookie — permite testar o isolamento de dados.
 * Em produção, AUTH_MODE=supabase validará o JWT do Supabase Auth (bloco de
 * autenticação); a aplicação recusa iniciar em produção com o modo dev.
 */
export const DEV_USERS = {
  "demo-a": { id: "00000000-0000-4000-8000-00000000000a", name: "Usuário Demo A", email: "demo-a@seomaster.local", workspace: "Império Demo A" },
  "demo-b": { id: "00000000-0000-4000-8000-00000000000b", name: "Usuário Demo B", email: "demo-b@seomaster.local", workspace: "Império Demo B" },
} as const;
export type DevUserKey = keyof typeof DEV_USERS;
export const DEV_COOKIE = "sm_dev_user";

export class UnauthorizedError extends Error {}

export async function seedDevUsers(db: Database) {
  await asSystem(db, async (tx) => {
    for (const u of Object.values(DEV_USERS)) {
      const existing = await tx.select().from(users).where(eq(users.id, u.id));
      if (existing.length) continue;
      await tx.insert(users).values({ id: u.id, email: u.email, name: u.name });
      const [ws] = await tx.insert(workspaces).values({ name: u.workspace, createdBy: u.id }).returning();
      await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId: u.id, role: "owner" });
    }
  });
}

export type Session = Actor & { name: string; email: string; workspaceName: string; emailVerified: boolean; /** Sessão no servidor (login por senha); null no modo dev. */ auth: ActiveSession | null };

export function createDevAuth(db: Database) {
  const cache = new Map<string, Session>();
  return async function resolveSession(req: FastifyRequest): Promise<Session> {
    const key = (req.cookies?.[DEV_COOKIE] ?? "demo-a") as DevUserKey;
    const user = DEV_USERS[key];
    if (!user) throw new UnauthorizedError();
    const hit = cache.get(user.id);
    if (hit) return hit;
    const [row] = await asSystem(db, (tx) =>
      tx
        .select({ workspaceId: workspaceMembers.workspaceId, workspaceName: workspaces.name })
        .from(workspaceMembers)
        .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
        // O workspace interno da plataforma (Marketing AI) nunca é o workspace da sessão.
        .where(and(eq(workspaceMembers.userId, user.id), eq(workspaces.kind, "customer")))
        .limit(1),
    );
    if (!row) throw new UnauthorizedError();
    const session = { userId: user.id, workspaceId: row.workspaceId, workspaceName: row.workspaceName, name: user.name, email: user.email, emailVerified: true, auth: null };
    cache.set(user.id, session);
    return session;
  };
}

/**
 * Login por senha (AUTH_MODE=password): o cookie HttpOnly `sm_session` leva um segredo aleatório;
 * o servidor confere o hash, a validade, a revogação e a inatividade, e carrega o usuário e o seu
 * workspace de cliente. A identidade NUNCA vem de parâmetros enviados pelo navegador.
 */
export function createPasswordAuth(db: Database, store: SessionStore) {
  const cache = new Map<string, { s: Omit<Session, "auth">; at: number }>();
  const resolve = async function resolveSession(req: FastifyRequest): Promise<Session> {
    const active = await store.resolve(req.cookies?.[SESSION_COOKIE]);
    if (!active) throw new UnauthorizedError();
    const hit = cache.get(active.userId);
    if (hit && Date.now() - hit.at < 30_000) return { ...hit.s, auth: active };
    const [row] = await asSystem(db, (tx) =>
      tx
        .select({ workspaceId: workspaceMembers.workspaceId, workspaceName: workspaces.name, name: users.name, email: users.email, verified: users.emailVerifiedAt })
        .from(users)
        .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
        .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
        .where(and(eq(users.id, active.userId), isNull(users.deletedAt), eq(workspaces.kind, "customer")))
        .orderBy(workspaces.createdAt)
        .limit(1),
    );
    if (!row) throw new UnauthorizedError();
    const s = { userId: active.userId, workspaceId: row.workspaceId, workspaceName: row.workspaceName, name: row.name, email: row.email, emailVerified: Boolean(row.verified) };
    cache.set(active.userId, { s, at: Date.now() });
    return { ...s, auth: active };
  };
  return Object.assign(resolve, { forget: (userId?: string) => (userId ? cache.delete(userId) : cache.clear()) });
}
