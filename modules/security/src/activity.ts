import { and, desc, eq, lt, sql } from "drizzle-orm";
import { accountActivity, asSystem, type Database } from "@seo-master/db";
import type { AccountActivityDTO } from "@seo-master/contracts";

export const ACTIVITY_LABEL: Record<string, string> = {
  register: "Conta criada",
  login: "Login",
  login_new_device: "Login em um novo dispositivo",
  login_failed: "Tentativa de login com senha errada",
  login_locked: "Login bloqueado temporariamente após várias tentativas",
  logout: "Logout",
  session_revoked: "Sessão encerrada",
  sessions_revoked: "Outras sessões encerradas",
  session_expired: "Sessão expirada",
  password_changed: "Senha alterada",
  password_reset_requested: "Pedido de redefinição de senha",
  password_reset: "Senha redefinida pelo link de e-mail",
  email_verified: "E-mail confirmado",
  reauth: "Senha confirmada para uma operação sensível",
  reauth_failed: "Confirmação de senha falhou",
  profile_updated: "Perfil atualizado",
  approval_confirmed: "Operação sensível aprovada",
  approval_rejected: "Operação sensível recusada",
  approval_executed: "Operação sensível executada",
  approval_failed: "Operação sensível falhou",
  integration_connected: "Integração conectada",
  integration_revoked: "Integração revogada",
  export_requested: "Exportação de dados solicitada",
  export_ready: "Exportação de dados pronta",
  export_downloaded: "Exportação de dados baixada",
  account_deleted: "Conta excluída",
  suspicious_activity: "Atividade suspeita detectada",
};

/** Atividade da conta visível ao titular (somente inclusão no banco; sem senhas, tokens ou conteúdo). */
export class ActivityLog {
  constructor(private readonly db: Database) {}

  async record(userId: string, kind: string, detail = "", meta: { ipHash?: string | null; userAgent?: string | null } = {}) {
    await asSystem(this.db, (tx) => tx.insert(accountActivity).values({ userId, kind, detail: detail.slice(0, 500), ipHash: meta.ipHash ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null }));
  }

  async list(userId: string, limit = 100): Promise<AccountActivityDTO[]> {
    const rows = await asSystem(this.db, (tx) => tx.select().from(accountActivity).where(eq(accountActivity.userId, userId)).orderBy(desc(accountActivity.createdAt), desc(accountActivity.id)).limit(limit));
    return rows.map((r) => ({ id: r.id, kind: r.kind, label: ACTIVITY_LABEL[r.kind] ?? r.kind, detail: r.detail, userAgent: r.userAgent, at: r.createdAt.toISOString() }));
  }

  /** Já houve login deste dispositivo (mesmo IP e navegador)? */
  async knownDevice(userId: string, ipHash: string | null, userAgent: string) {
    const rows = await asSystem(this.db, (tx) =>
      tx.select({ id: accountActivity.id }).from(accountActivity)
        .where(and(eq(accountActivity.userId, userId), sql`${accountActivity.kind} in ('login', 'login_new_device', 'register')`, eq(accountActivity.userAgent, userAgent.slice(0, 300)), ipHash ? eq(accountActivity.ipHash, ipHash) : sql`true`))
        .limit(1),
    );
    return rows.length > 0;
  }

  /** Retenção: a atividade fica 180 dias (o gatilho só permite apagar o que passou do prazo). */
  async purge(days = 180) {
    await asSystem(this.db, (tx) => tx.delete(accountActivity).where(lt(accountActivity.createdAt, sql`now() - make_interval(days => ${days})`)));
  }
}
