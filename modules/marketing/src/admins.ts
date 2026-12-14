import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { ADMIN_LEVELS, MKT_PERMISSIONS, type AdminRole, type MktAdminDTO, type MktPermission, type PlatformAdminDTO } from "@seo-master/contracts";
import { asSystem, mktAdmins, mktAudit, users, workspaceMembers, workspaces, type Database, type Tx } from "@seo-master/db";
import { MktError } from "./errors";

export type AdminActor = { userId: string };
/** Administrador verificado no backend; `workspaceId` = workspace interno da plataforma (execuções do agente). */
export type VerifiedAdmin = { userId: string; workspaceId: string; role: AdminRole; permissions: Record<MktPermission, boolean>; principal: boolean };
/** Hooks do Admin Panel: auditoria imutável e eventos de segurança (registrados fora deste módulo). */
export type AdminAuditHook = (e: { actorUserId: string | null; actorLabel: string; actorRole: string | null; action: string; targetType: string; targetId: string; summary: string; before?: unknown; after?: unknown }) => Promise<void>;

const ALL: Record<MktPermission, boolean> = Object.fromEntries(MKT_PERMISSIONS.map((p) => [p, true])) as Record<MktPermission, boolean>;
const NONE: Record<MktPermission, boolean> = Object.fromEntries(MKT_PERMISSIONS.map((p) => [p, false])) as Record<MktPermission, boolean>;
/** Permissões efetivas: dono = todas; demais = padrão do nível + ajustes gravados (nunca acima do que o nível permite ao dono conceder). */
export function effectivePermissions(role: AdminRole, stored: unknown): Record<MktPermission, boolean> {
  if (role === "owner") return { ...ALL };
  const defaults = Object.fromEntries(ADMIN_LEVELS[role].defaults.map((p) => [p, true]));
  const saved = (stored ?? {}) as Partial<Record<MktPermission, boolean>>;
  const out = { ...NONE, ...defaults } as Record<MktPermission, boolean>;
  for (const p of MKT_PERMISSIONS) if (typeof saved[p] === "boolean") out[p] = saved[p]!;
  return out;
}
export const rankOf = (role: AdminRole | null | undefined) => (role ? ADMIN_LEVELS[role].rank : 0);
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

  private auditHook: AdminAuditHook | null = null;
  constructor(private readonly db: Database, ownerEmails: string[], private readonly principalUserId: string | null = null) {
    this.ownerEmails = new Set(ownerEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  }
  private requireVerified = false;
  /**
   * Com login por senha (Bloco 28), o e-mail de PLATFORM_ADMIN_EMAILS só identifica o dono depois
   * de CONFIRMADO (link enviado ao e-mail) — senão qualquer um cadastraria o e-mail do dono.
   * O id em PLATFORM_OWNER_USER_ID continua reconhecido diretamente.
   */
  setRequireVerified(v: boolean) {
    this.invalidate();
    this.requireVerified = v;
  }
  private ownerMatch(u: { id: string; email: string; emailVerifiedAt: Date | null; deletedAt: Date | null }) {
    if (u.deletedAt || !this.ownerEmails.has(u.email.toLowerCase())) return false;
    return !this.requireVerified || Boolean(u.emailVerifiedAt) || u.id === this.principalUserId;
  }
  /** Liga a auditoria imutável do Admin Panel (alterações de acesso administrativo). */
  setAuditHook(h: AdminAuditHook) {
    this.auditHook = h;
  }
  /** Proprietário principal: PLATFORM_OWNER_USER_ID E dono ativo vindo da configuração. */
  isPrincipal(userId: string, role: AdminRole, source: string) {
    return Boolean(this.principalUserId && this.principalUserId === userId && role === "owner" && source === "env");
  }

  get configured() {
    return this.ownerEmails.size > 0;
  }

  /** Sincroniza donos da configuração (inclusive remoções) e a participação no workspace interno. */
  async sync() {
    this.invalidate();
    try {
      return await this.syncNow();
    } finally {
      this.invalidate();
    }
  }

  private async syncNow() {
    await asSystem(this.db, async (tx) => {
      const found = this.ownerEmails.size ? await tx.select({ id: users.id, email: users.email, emailVerifiedAt: users.emailVerifiedAt, deletedAt: users.deletedAt }).from(users).where(inArray(sql`lower(${users.email})`, [...this.ownerEmails])) : [];
      const owners = found.filter((u) => this.ownerMatch(u));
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

  /**
   * Cache curto (Bloco 32): /session e a verificação de admin consultavam o banco (com escrita)
   * em toda requisição. Mudanças feitas por esta classe (conceder, alterar, revogar, sincronizar)
   * limpam o cache na hora; em várias instâncias, uma revogação feita em outra leva no máximo
   * ADMIN_CACHE_MS para valer aqui.
   */
  private cache = new Map<string, { at: number; v: Promise<VerifiedAdmin | null> }>();
  static readonly ADMIN_CACHE_MS = 10_000;
  invalidate(userId?: string) {
    if (userId) this.cache.delete(userId);
    else this.cache.clear();
  }

  /** Administrador da sessão, ou null. Donos configurados depois do início são reconhecidos aqui. */
  async of(userId: string): Promise<VerifiedAdmin | null> {
    const hit = this.cache.get(userId);
    if (hit && Date.now() - hit.at < PlatformAdmins.ADMIN_CACHE_MS) return hit.v;
    if (this.cache.size > 5_000) this.cache.clear();
    const loaded = this.load(userId);
    const v = loaded.then((r) => r.admin);
    this.cache.set(userId, { at: Date.now(), v });
    // Falha, ou dono ainda sem e-mail confirmado (muda fora desta classe), não fica em cache.
    loaded.then((r) => r.cacheable || this.cache.delete(userId), () => this.cache.delete(userId));
    return v;
  }

  private async load(userId: string): Promise<{ admin: VerifiedAdmin | null; cacheable: boolean }> {
    return asSystem(this.db, async (tx) => {
      let [row] = await tx.select().from(mktAdmins).where(eq(mktAdmins.userId, userId));
      if (!row || row.revokedAt) {
        const [u] = await tx.select({ id: users.id, email: users.email, emailVerifiedAt: users.emailVerifiedAt, deletedAt: users.deletedAt }).from(users).where(eq(users.id, userId));
        if (!u) return { admin: null, cacheable: true };
        if (!this.ownerMatch(u)) return { admin: null, cacheable: !this.ownerEmails.has(u.email.toLowerCase()) };
        await this.upsertOwner(tx, userId);
        [row] = await tx.select().from(mktAdmins).where(eq(mktAdmins.userId, userId));
      }
      const workspaceId = await this.ensureWorkspace(tx, userId);
      await tx.insert(workspaceMembers).values({ workspaceId, userId, role: "admin" }).onConflictDoNothing();
      return { admin: { userId, workspaceId, role: row!.role, permissions: effectivePermissions(row!.role, row!.permissions), principal: this.isPrincipal(userId, row!.role, row!.source) }, cacheable: true };
    });
  }

  async dto(userId: string): Promise<PlatformAdminDTO> {
    const a = await this.of(userId);
    return a ? { role: a.role, permissions: a.permissions, principal: a.principal } : null;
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
      permissions: effectivePermissions(a.role, a.permissions),
      principal: this.isPrincipal(a.userId, a.role, a.source),
    }));
  }

  /** Nível administrativo atual de um usuário (null = conta comum). */
  async roleOf(userId: string): Promise<AdminRole | null> {
    const [r] = await asSystem(this.db, (tx) => tx.select({ role: mktAdmins.role }).from(mktAdmins).where(and(eq(mktAdmins.userId, userId), isNull(mktAdmins.revokedAt))));
    return r?.role ?? null;
  }

  /**
   * Promoção de uma conta comum a administrador: SOMENTE pela configuração do servidor
   * (linha de comando `pnpm --filter @seo-master/api admin:grant`). Não existe rota da API
   * nem botão na interface para isso. Donos continuam vindo de PLATFORM_ADMIN_EMAILS.
   */
  async grantFromServer(email: string, role: Exclude<AdminRole, "owner">, permissions: Partial<Record<MktPermission, boolean>> = {}) {
    this.invalidate();
    try {
      return await this.grantFromServerNow(email, role, permissions);
    } finally {
      this.invalidate();
    }
  }

  private async grantFromServerNow(email: string, role: Exclude<AdminRole, "owner">, permissions: Partial<Record<MktPermission, boolean>> = {}) {
    if (!ADMIN_LEVELS[role] || role === ("owner" as AdminRole)) throw new MktError("validation_error", "Nível inválido. Donos são definidos em PLATFORM_ADMIN_EMAILS.");
    const res = await asSystem(this.db, async (tx) => {
      const [u] = await tx.select().from(users).where(eq(sql`lower(${users.email})`, email.trim().toLowerCase()));
      if (!u) throw new MktError("not_found", "Nenhum usuário cadastrado com este e-mail.");
      const [cur] = await tx.select().from(mktAdmins).where(eq(mktAdmins.userId, u.id));
      if (cur && !cur.revokedAt && cur.role === "owner") throw new MktError("conflict", "Este usuário já é dono.");
      await tx.insert(mktAdmins).values({ userId: u.id, role, permissions, source: "granted", grantedBy: null }).onConflictDoUpdate({ target: mktAdmins.userId, set: { role, permissions, source: "granted", grantedBy: null, revokedAt: null } });
      await tx.insert(mktAudit).values({ userId: null, action: "admin.grant", targetType: "user", targetId: u.id, detail: `Acesso administrativo (${ADMIN_LEVELS[role].label}) concedido a ${u.email} pela configuração do servidor` });
      await this.syncMembers(tx);
      return { user: u, before: cur && !cur.revokedAt ? { role: cur.role, permissions: cur.permissions } : null };
    });
    await this.auditHook?.({ actorUserId: null, actorLabel: "servidor (linha de comando)", actorRole: null, action: "admin.grant", targetType: "user", targetId: res.user.id, summary: `${res.user.email} recebeu o nível ${ADMIN_LEVELS[role].label}`, before: res.before, after: { role, permissions } });
    return res.user;
  }

  /** Alterar nível/permissões de quem JÁ é administrador (só o dono; nunca de outro dono). */
  async updateAccess(owner: VerifiedAdmin, userId: string, role: Exclude<AdminRole, "owner">, permissions: Partial<Record<MktPermission, boolean>>, reason: string) {
    this.invalidate();
    try {
      return await this.updateAccessNow(owner, userId, role, permissions, reason);
    } finally {
      this.invalidate();
    }
  }

  private async updateAccessNow(owner: VerifiedAdmin, userId: string, role: Exclude<AdminRole, "owner">, permissions: Partial<Record<MktPermission, boolean>>, reason: string) {
    if (owner.role !== "owner") throw new MktError("forbidden", "Só o proprietário altera permissões administrativas.");
    if (owner.userId === userId) throw new MktError("forbidden", "Você não pode alterar o próprio acesso.");
    if (!["admin", "operator", "analyst"].includes(role)) throw new MktError("validation_error", "Nível inválido.");
    const clean = Object.fromEntries(Object.entries(permissions).filter(([k, v]) => (MKT_PERMISSIONS as readonly string[]).includes(k) && typeof v === "boolean"));
    const before = await asSystem(this.db, async (tx) => {
      const [cur] = await tx.select().from(mktAdmins).where(eq(mktAdmins.userId, userId));
      if (!cur || cur.revokedAt) throw new MktError("forbidden", "Esta conta não é administradora. A promoção de contas comuns só é feita pela configuração do servidor.");
      if (cur.role === "owner") throw new MktError("forbidden", "Donos são definidos na configuração do servidor (PLATFORM_ADMIN_EMAILS).");
      await tx.update(mktAdmins).set({ role, permissions: clean }).where(eq(mktAdmins.userId, userId));
      await tx.insert(mktAudit).values({ userId: owner.userId, action: "admin.update", targetType: "user", targetId: userId, detail: `Nível ${ADMIN_LEVELS[role].label}${reason ? ` — ${reason}` : ""}` });
      return { role: cur.role, permissions: effectivePermissions(cur.role, cur.permissions) };
    });
    const after = { role, permissions: effectivePermissions(role, clean) };
    await this.auditHook?.({ actorUserId: owner.userId, actorLabel: owner.userId, actorRole: owner.role, action: "admin.update_access", targetType: "user", targetId: userId, summary: `Acesso administrativo alterado para ${ADMIN_LEVELS[role].label}${reason ? ` — ${reason}` : ""}`, before, after });
    return after;
  }

  async revoke(owner: VerifiedAdmin, userId: string) {
    this.invalidate();
    try {
      return await this.revokeNow(owner, userId);
    } finally {
      this.invalidate();
    }
  }

  private async revokeNow(owner: VerifiedAdmin, userId: string) {
    if (owner.role !== "owner") throw new MktError("forbidden", "Só um dono pode remover administradores.");
    if (owner.userId === userId) throw new MktError("forbidden", "Você não pode remover o próprio acesso.");
    await asSystem(this.db, async (tx) => {
      const [cur] = await tx.select().from(mktAdmins).where(eq(mktAdmins.userId, userId));
      if (!cur || cur.revokedAt) throw new MktError("not_found", "Administrador não encontrado.");
      if (cur.source === "env") throw new MktError("conflict", "Donos são definidos na configuração do servidor (PLATFORM_ADMIN_EMAILS).");
      await tx.update(mktAdmins).set({ revokedAt: new Date() }).where(eq(mktAdmins.userId, userId));
      await tx.insert(mktAudit).values({ userId: owner.userId, action: "admin.revoke", targetType: "user", targetId: userId, detail: "Acesso administrativo removido" });
      await this.syncMembers(tx);
      return cur;
    }).then((cur) => this.auditHook?.({ actorUserId: owner.userId, actorLabel: owner.userId, actorRole: owner.role, action: "admin.revoke", targetType: "user", targetId: userId, summary: "Acesso administrativo removido", before: { role: cur.role, permissions: cur.permissions }, after: null }));
  }
}
