import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { MKT_PERMISSIONS, type MktAdminDTO, type MktPermission, type PlatformAdminDTO } from "@seo-master/contracts";
import { asSystem, mktAdmins, mktAudit, users, workspaceMembers, workspaces, type Database, type Tx } from "@seo-master/db";
import { MktError } from "./errors";

export type AdminActor = { userId: string };
/** Administrador verificado no backend; `workspaceId` = workspace interno da plataforma (execuções do agente). */
export type VerifiedAdmin = { userId: string; workspaceId: string; role: "owner" | "analyst"; permissions: Record<MktPermission, boolean> };

const ALL: Record<MktPermission, boolean> = Object.fromEntries(MKT_PERMISSIONS.map((p) => [p, true])) as Record<MktPermission, boolean>;
const NONE: Record<MktPermission, boolean> = Object.fromEntries(MKT_PERMISSIONS.map((p) => [p, false])) as Record<MktPermission, boolean>;
export const PLATFORM_WORKSPACE_NAME = "SEO Master — Administração da plataforma";

/**
 * Administradores da PLATAFORMA (não confundir com papéis dentro de um workspace de cliente).
 * - Donos: e-mails em PLATFORM_ADMIN_EMAILS (configuração do servidor). Todas as permissões.
 * - Analistas: concedidos por um dono, com permissões escolhidas.
 * O acesso é verificado no backend a cada requisição; as tabelas mkt_* não têm política RLS para
 * usuários comuns, então nem uma consulta direta de app_user as lê.
 * O agente roda num workspace interno ("platform"), fora das métricas de clientes; os administradores
 * ativos são membros dele (RLS das execuções do Agent Core) e só eles.
 */
export class PlatformAdmins {
  private platformWs: string | null = null;
  private readonly ownerEmails: Set<string>;

  constructor(private readonly db: Database, ownerEmails: string[]) {
    this.ownerEmails = new Set(ownerEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  }

  get configured() {
    return this.ownerEmails.size > 0;
  }

  /** Sincroniza donos da configuração (inclusive remoções) e a participação no workspace interno. */
  async sync() {
    await asSystem(this.db, async (tx) => {
      const owners = this.ownerEmails.size ? await tx.select({ id: users.id }).from(users).where(inArray(sql`lower(${users.email})`, [...this.ownerEmails])) : [];
      for (const o of owners) await this.upsertOwner(tx, o.id);
      // Dono removido da configuração perde o acesso.
      const envRows = await tx.select().from(mktAdmins).where(and(eq(mktAdmins.source, "env"), isNull(mktAdmins.revokedAt)));
      for (const r of envRows) if (!owners.some((o) => o.id === r.userId)) await tx.update(mktAdmins).set({ revokedAt: new Date() }).where(eq(mktAdmins.userId, r.userId));
      await this.syncMembers(tx);
    });
  }

  private async upsertOwner(tx: Tx, userId: string) {
    await tx
      .insert(mktAdmins)
      .values({ userId, role: "owner", permissions: ALL, source: "env" })
      .onConflictDoUpdate({ target: mktAdmins.userId, set: { role: "owner", permissions: ALL, source: "env", revokedAt: null } });
  }

  private async ensureWorkspace(tx: Tx, createdBy: string) {
    if (this.platformWs) return this.platformWs;
    const [ws] = await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.kind, "platform"));
    if (ws) return (this.platformWs = ws.id);
    const [created] = await tx.insert(workspaces).values({ name: PLATFORM_WORKSPACE_NAME, kind: "platform", plan: "internal", createdBy }).returning({ id: workspaces.id });
    return (this.platformWs = created!.id);
  }

  /** Membros do workspace interno = administradores ativos (nem mais, nem menos). */
  private async syncMembers(tx: Tx) {
    const active = await tx.select({ userId: mktAdmins.userId }).from(mktAdmins).where(isNull(mktAdmins.revokedAt));
    if (!active.length && !this.platformWs) {
      const [ws] = await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.kind, "platform"));
      if (!ws) return;
      this.platformWs = ws.id;
    }
    const wsId = this.platformWs ?? (await this.ensureWorkspace(tx, active[0]!.userId));
    const members = await tx.select({ userId: workspaceMembers.userId }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, wsId));
    for (const a of active) if (!members.some((m) => m.userId === a.userId)) await tx.insert(workspaceMembers).values({ workspaceId: wsId, userId: a.userId, role: "admin" }).onConflictDoNothing();
    const stale = members.filter((m) => !active.some((a) => a.userId === m.userId)).map((m) => m.userId);
    if (stale.length) await tx.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, wsId), inArray(workspaceMembers.userId, stale)));
  }

  /** Administrador da sessão, ou null. Donos configurados depois do início são reconhecidos aqui. */
  async of(userId: string): Promise<VerifiedAdmin | null> {
    return asSystem(this.db, async (tx) => {
      let [row] = await tx.select().from(mktAdmins).where(eq(mktAdmins.userId, userId));
      if (!row || row.revokedAt) {
        const [u] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
        if (!u || !this.ownerEmails.has(u.email.toLowerCase())) return null;
        await this.upsertOwner(tx, userId);
        [row] = await tx.select().from(mktAdmins).where(eq(mktAdmins.userId, userId));
      }
      const workspaceId = await this.ensureWorkspace(tx, userId);
      await tx.insert(workspaceMembers).values({ workspaceId, userId, role: "admin" }).onConflictDoNothing();
      const perms = row!.role === "owner" ? ALL : { ...NONE, ...(row!.permissions as Partial<Record<MktPermission, boolean>>) };
      return { userId, workspaceId, role: row!.role, permissions: perms };
    });
  }

  async dto(userId: string): Promise<PlatformAdminDTO> {
    const a = await this.of(userId);
    return a ? { role: a.role, permissions: a.permissions } : null;
  }

  /** Verificação de acesso no backend (403 para quem não é administrador ou não tem a permissão). */
  async require(userId: string, perm?: MktPermission): Promise<VerifiedAdmin> {
    const a = await this.of(userId);
    if (!a) throw new MktError("forbidden", "Área exclusiva do administrador da plataforma.");
    if (perm && !a.permissions[perm]) throw new MktError("forbidden", "Seu acesso de administrador não inclui esta permissão.");
    return a;
  }

  async platformWorkspaceId() {
    if (this.platformWs) return this.platformWs;
    const [ws] = await asSystem(this.db, (tx) => tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.kind, "platform")));
    return (this.platformWs = ws?.id ?? null);
  }

  async list(): Promise<MktAdminDTO[]> {
    const rows = await asSystem(this.db, (tx) => tx.select({ a: mktAdmins, u: users }).from(mktAdmins).innerJoin(users, eq(users.id, mktAdmins.userId)).where(isNull(mktAdmins.revokedAt)));
    return rows.map(({ a, u }) => ({
      userId: a.userId, name: u.name, email: u.email, role: a.role, source: a.source, createdAt: new Date(a.createdAt).toISOString(),
      permissions: a.role === "owner" ? ALL : { ...NONE, ...(a.permissions as Partial<Record<MktPermission, boolean>>) },
    }));
  }

  /** Só donos concedem acesso de analista, a usuários já cadastrados. */
  async grant(owner: VerifiedAdmin, email: string, permissions: Partial<Record<MktPermission, boolean>>) {
    if (owner.role !== "owner") throw new MktError("forbidden", "Só um dono pode conceder acesso administrativo.");
    await asSystem(this.db, async (tx) => {
      const [u] = await tx.select().from(users).where(eq(sql`lower(${users.email})`, email.trim().toLowerCase()));
      if (!u) throw new MktError("not_found", "Nenhum usuário cadastrado com este e-mail.");
      const [cur] = await tx.select().from(mktAdmins).where(eq(mktAdmins.userId, u.id));
      if (cur && !cur.revokedAt && cur.role === "owner") throw new MktError("conflict", "Este usuário já é dono.");
      const perms = { ...NONE, ...permissions };
      await tx.insert(mktAdmins).values({ userId: u.id, role: "analyst", permissions: perms, source: "granted", grantedBy: owner.userId }).onConflictDoUpdate({ target: mktAdmins.userId, set: { role: "analyst", permissions: perms, source: "granted", grantedBy: owner.userId, revokedAt: null } });
      await tx.insert(mktAudit).values({ userId: owner.userId, action: "admin.grant", targetType: "user", targetId: u.id, detail: `Acesso de analista concedido a ${u.email} (${Object.entries(perms).filter(([, v]) => v).map(([k]) => k).join(", ") || "somente leitura"})` });
      await this.syncMembers(tx);
    });
  }

  async revoke(owner: VerifiedAdmin, userId: string) {
    if (owner.role !== "owner") throw new MktError("forbidden", "Só um dono pode remover administradores.");
    await asSystem(this.db, async (tx) => {
      const [cur] = await tx.select().from(mktAdmins).where(eq(mktAdmins.userId, userId));
      if (!cur || cur.revokedAt) throw new MktError("not_found", "Administrador não encontrado.");
      if (cur.source === "env") throw new MktError("conflict", "Donos são definidos na configuração do servidor (PLATFORM_ADMIN_EMAILS).");
      await tx.update(mktAdmins).set({ revokedAt: new Date() }).where(eq(mktAdmins.userId, userId));
      await tx.insert(mktAudit).values({ userId: owner.userId, action: "admin.revoke", targetType: "user", targetId: userId, detail: "Acesso administrativo removido" });
      await this.syncMembers(tx);
    });
  }
}
