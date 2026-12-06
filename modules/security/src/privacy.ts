import { gzipSync } from "node:zlib";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import {
  asSystem, authCredentials, authSessions, billingPayments, billingSubscriptions, dataExports, retainedRecords, users, workspaceMembers, workspaces, type Database,
} from "@seo-master/db";
import type { DataExportDTO } from "@seo-master/contracts";
import type { ActivityLog } from "./activity";
import { SecurityError } from "./errors";
import type { RequestMeta } from "./auth";
import type { SessionStore } from "./sessions";

/** Onde a exportação e os arquivos do usuário ficam (mesmo armazenamento da plataforma). */
export interface PrivacyStorage {
  put(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  removePrefix(prefix: string): Promise<void>;
}

export const EXPORT_HOURS = 48;
const EXPORT_ROW_LIMIT = 50_000;
/** Colunas que nunca saem numa exportação (segredos, hashes, chaves internas). */
const SECRET_COLUMN = /(^|_)(token|secret|password|hash|encrypted|enc|ciphertext|iv|key|salt|csrf)(_|$)/i;
/** Tabelas que não entram na exportação nem na exclusão genérica. */
const SKIP_TABLES = new Set([
  "users", "workspaces", "workspace_members", "auth_credentials", "auth_tokens", "auth_rate_limits", "data_exports", "retained_records",
  // Registros somente inclusão (auditoria/segurança): mantidos por obrigação e interesse legítimo, sem conteúdo do usuário.
  "admin_audit", "security_events", "billing_audit", "mkt_audit", "platform_settings_versions",
]);
/** Registros de auditoria preservados após a exclusão (informados na política de retenção). */
export const RETENTION_POLICY = [
  { item: "Sessões encerradas ou expiradas", period: "30 dias" },
  { item: "Links de confirmação e de redefinição de senha", period: "30 dias após o vencimento" },
  { item: "Atividade da conta (logins, trocas de senha, aprovações)", period: "180 dias" },
  { item: "Histórico de aprovações de operações sensíveis", period: "1 ano" },
  { item: "Arquivo de exportação dos seus dados", period: `${EXPORT_HOURS} horas` },
  { item: "Registros fiscais de pagamentos (após excluir a conta)", period: "5 anos (obrigação legal)" },
  { item: "Logs de segurança e auditoria administrativa (sem conteúdo)", period: "Mantidos para segurança da plataforma" },
  { item: "Projetos, conversas, arquivos e demais dados", period: "Até você excluir ou encerrar a conta" },
];

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (Array.isArray(r) ? r : ((r as { rows?: Row[] }).rows ?? [])) as Row[];
const ident = (s: string) => {
  if (!/^[a-z][a-z0-9_]*$/.test(s)) throw new Error(`identificador inválido: ${s}`);
  return `"${s}"`;
};

export type PrivacyDeps = {
  db: Database;
  storage: PrivacyStorage;
  activity: ActivityLog;
  sessions: SessionStore;
  onEvent?: (e: { kind: string; userId: string; detail: string }) => Promise<void> | void;
  log?: { error: (o: unknown, msg: string) => void };
};

const toDTO = (r: typeof dataExports.$inferSelect): DataExportDTO => ({
  id: r.id, status: r.status, sizeBytes: r.sizeBytes, error: r.error, expiresAt: r.expiresAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null,
});

/**
 * Direitos do titular (LGPD): exportação dos dados (portabilidade/acesso) e exclusão da conta.
 * A exportação reúne todas as linhas dos workspaces de cliente do usuário e as linhas pessoais,
 * sem segredos; o arquivo vence em 48 h e só é baixado pela própria sessão. A exclusão apaga os
 * workspaces dos quais ele é o único membro (com os arquivos no armazenamento), remove as linhas
 * pessoais, encerra as sessões e anonimiza o cadastro; ficam só registros fiscais e de auditoria.
 */
export class PrivacyService {
  private jobs = new Set<Promise<unknown>>();
  constructor(private readonly d: PrivacyDeps) {}

  private async tables() {
    const rows = rowsOf(await asSystem(this.d.db, (tx) => tx.execute(sql`
      select c.table_name as t, array_agg(c.column_name::text order by c.ordinal_position) as cols
      from information_schema.columns c join information_schema.tables tb on tb.table_name = c.table_name and tb.table_schema = c.table_schema
      where c.table_schema = 'public' and tb.table_type = 'BASE TABLE' group by c.table_name order by c.table_name`)));
    return rows.map((r) => ({ name: String(r.t), cols: (Array.isArray(r.cols) ? r.cols : String(r.cols).replace(/[{}]/g, "").split(",")) as string[] }))
      .filter((t) => !SKIP_TABLES.has(t.name) && !t.name.startsWith("__"));
  }

  /** Workspaces de cliente do usuário (o workspace interno da plataforma não é dado pessoal dele). */
  private async customerWorkspaces(userId: string) {
    return asSystem(this.d.db, (tx) =>
      tx.select({ id: workspaces.id, name: workspaces.name, role: workspaceMembers.role, createdBy: workspaces.createdBy })
        .from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
        .where(and(eq(workspaceMembers.userId, userId), eq(workspaces.kind, "customer"))),
    );
  }

  async listExports(userId: string) {
    await this.expireExports();
    const rows = await asSystem(this.d.db, (tx) => tx.select().from(dataExports).where(eq(dataExports.userId, userId)).orderBy(desc(dataExports.createdAt)).limit(10));
    return rows.map(toDTO);
  }

  /** Pede uma exportação (no máximo uma em andamento e três por dia). */
  async requestExport(userId: string, meta: RequestMeta) {
    const recent = await asSystem(this.d.db, (tx) => tx.select().from(dataExports).where(and(eq(dataExports.userId, userId), sql`${dataExports.createdAt} > now() - interval '1 day'`)));
    if (recent.some((r) => r.status === "pending")) throw new SecurityError("conflict", "Já existe uma exportação em andamento.");
    if (recent.length >= 3) throw new SecurityError("rate_limited", "Limite de 3 exportações por dia. Tente amanhã.");
    const [row] = await asSystem(this.d.db, (tx) => tx.insert(dataExports).values({ userId }).returning());
    await this.d.activity.record(userId, "export_requested", "", meta);
    const job = this.build(row!.id, userId).finally(() => this.jobs.delete(job));
    this.jobs.add(job);
    return toDTO(row!);
  }

  /** Monta o arquivo (JSON compactado com gzip). */
  async build(exportId: string, userId: string) {
    try {
      const data = await this.collect(userId);
      const buf = gzipSync(Buffer.from(JSON.stringify(data, null, 1)));
      const key = `exports/${userId}/${exportId}.json.gz`;
      await this.d.storage.put(key, buf);
      await asSystem(this.d.db, (tx) => tx.update(dataExports).set({ status: "ready", storageKey: key, sizeBytes: buf.length, finishedAt: new Date(), expiresAt: new Date(Date.now() + EXPORT_HOURS * 3_600_000) }).where(eq(dataExports.id, exportId)));
      await this.d.activity.record(userId, "export_ready", "");
    } catch (err) {
      this.d.log?.error({ err }, "privacidade: falha na exportação");
      await asSystem(this.d.db, (tx) => tx.update(dataExports).set({ status: "failed", error: "Não foi possível gerar o arquivo. Tente de novo.", finishedAt: new Date() }).where(eq(dataExports.id, exportId)));
    }
  }

  async collect(userId: string) {
    const [u] = await asSystem(this.d.db, (tx) => tx.select({ id: users.id, name: users.name, email: users.email, createdAt: users.createdAt, emailVerifiedAt: users.emailVerifiedAt, lastSeenAt: users.lastSeenAt }).from(users).where(eq(users.id, userId)));
    if (!u) throw new SecurityError("not_found", "Conta não encontrada.");
    const wss = await this.customerWorkspaces(userId);
    const wsIds = wss.map((w) => w.id);
    const out: Record<string, Row[]> = {};
    const omitted: Record<string, string[]> = {};
    for (const t of await this.tables()) {
      const hasWs = t.cols.includes("workspace_id");
      const hasUser = t.cols.includes("user_id");
      if (!hasWs && !hasUser) continue;
      if (hasWs && !wsIds.length && !hasUser) continue;
      const keep = t.cols.filter((c) => !SECRET_COLUMN.test(c));
      const drop = t.cols.filter((c) => SECRET_COLUMN.test(c));
      if (drop.length) omitted[t.name] = drop;
      const cols = keep.map(ident).join(", ");
      const where = hasWs
        ? wsIds.length ? sql`workspace_id in (${sql.join(wsIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`false`
        : sql`user_id = ${userId}::uuid`;
      const rows = rowsOf(await asSystem(this.d.db, (tx) => tx.execute(sql`select ${sql.raw(cols)} from ${sql.raw(ident(t.name))} where ${where} limit ${EXPORT_ROW_LIMIT}`)));
      if (rows.length) out[t.name] = rows;
    }
    return {
      format: "seo-master-export/1",
      generatedAt: new Date().toISOString(),
      account: u,
      workspaces: wss.map((w) => ({ id: w.id, name: w.name, role: w.role })),
      tables: out,
      note: "Senhas, tokens, chaves e hashes não são exportados. O conteúdo dos arquivos enviados pode ser baixado individualmente em Arquivos; aqui estão os metadados.",
      omittedColumns: omitted,
    };
  }

  /** Arquivo pronto, só para o próprio usuário e dentro do prazo. */
  async download(userId: string, id: string, meta: RequestMeta) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new SecurityError("not_found", "Exportação não encontrada.");
    const [r] = await asSystem(this.d.db, (tx) => tx.select().from(dataExports).where(and(eq(dataExports.id, id), eq(dataExports.userId, userId))));
    if (!r || r.status !== "ready" || !r.storageKey || !r.expiresAt || r.expiresAt.getTime() < Date.now()) throw new SecurityError("not_found", "Exportação não encontrada ou vencida.");
    const data = await this.d.storage.read(r.storageKey);
    await this.d.activity.record(userId, "export_downloaded", "", meta);
    return { data, filename: `seo-master-dados-${r.createdAt.toISOString().slice(0, 10)}.json.gz` };
  }

  async expireExports() {
    const old = await asSystem(this.d.db, (tx) =>
      tx.update(dataExports).set({ status: "expired" }).where(and(eq(dataExports.status, "ready"), lt(dataExports.expiresAt, new Date()))).returning({ key: dataExports.storageKey }),
    );
    for (const o of old) if (o.key) await this.d.storage.remove(o.key).catch(() => undefined);
  }

  /**
   * Exclusão da conta. `owner` (proprietário da plataforma) é recusado: a conta mantém a
   * plataforma. Uma assinatura paga ativa precisa ser cancelada antes (evita cobrança órfã).
   */
  async deleteAccount(userId: string, opts: { owner: boolean }, meta: RequestMeta) {
    if (opts.owner) throw new SecurityError("forbidden", "A conta do proprietário da plataforma não pode ser excluída por aqui.");
    const wss = await this.customerWorkspaces(userId);
    const sole: string[] = [];
    for (const w of wss) {
      const [m] = await asSystem(this.d.db, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, w.id)));
      if ((m?.n ?? 0) <= 1) sole.push(w.id);
    }
    if (sole.length) {
      const subs = await asSystem(this.d.db, (tx) =>
        tx.select().from(billingSubscriptions).where(and(inArray(billingSubscriptions.workspaceId, sole), eq(billingSubscriptions.provider, "stripe"), inArray(billingSubscriptions.status, ["active", "past_due", "processing"]), eq(billingSubscriptions.cancelAtPeriodEnd, false))),
      );
      if (subs.length) throw new SecurityError("conflict", "Cancele a assinatura paga em Planos e créditos antes de excluir a conta.");
    }
    // Arquivos no armazenamento (antes das linhas, para saber as chaves).
    const keys = sole.length
      ? rowsOf(await asSystem(this.d.db, (tx) => tx.execute(sql`select storage_key as k from files where workspace_id in (${sql.join(sole.map((id) => sql`${id}::uuid`), sql`, `)})`))).map((r) => String(r.k))
      : [];
    const userTables = (await this.tables()).filter((t) => t.cols.includes("user_id") && !t.cols.includes("workspace_id"));
    await asSystem(this.d.db, async (tx) => {
      await tx.execute(sql`select set_config('app.erasure_user', ${userId}, true)`);
      // Registros fiscais: pagamentos confirmados ficam 5 anos, sem conteúdo do usuário.
      if (sole.length) {
        const paid = await tx.select().from(billingPayments).where(and(inArray(billingPayments.workspaceId, sole), inArray(billingPayments.status, ["paid", "refunded"])));
        if (paid.length)
          await tx.insert(retainedRecords).values(paid.map((p) => ({
            formerUserId: userId, kind: "billing_payment", reason: "Obrigação fiscal (comprovação de pagamentos)",
            retainUntil: new Date(Date.now() + 5 * 365 * 86_400_000),
            data: { paymentId: p.id, kind: p.kind, status: p.status, amountCents: p.amountCents, currency: p.currency, description: p.description, invoiceId: p.invoiceId, invoiceNumber: p.invoiceNumber, paidAt: p.paidAt?.toISOString() ?? null, provider: p.provider },
          })));
        await tx.delete(workspaces).where(inArray(workspaces.id, sole));
      }
      // Workspaces compartilhados: sai só a participação.
      await tx.delete(workspaceMembers).where(eq(workspaceMembers.userId, userId));
      for (const t of userTables) {
        try {
          await tx.transaction(async (sp) => {
            await sp.execute(sql`delete from ${sql.raw(ident(t.name))} where user_id = ${userId}::uuid`);
          });
        } catch (err) {
          this.d.log?.error({ err, table: t.name }, "privacidade: linha pessoal mantida (referenciada)");
        }
      }
      await tx.delete(authCredentials).where(eq(authCredentials.userId, userId));
      await tx.delete(authSessions).where(eq(authSessions.userId, userId));
      await tx.update(users).set({ email: `excluido+${userId}@contas.invalid`, name: "Conta excluída", deletedAt: new Date(), emailVerifiedAt: null, lastSeenAt: null }).where(eq(users.id, userId));
    });
    this.d.sessions.clearCache();
    for (const k of keys) await this.d.storage.remove(k).catch(() => undefined);
    for (const id of sole) await this.d.storage.removePrefix(id).catch(() => undefined);
    await this.d.storage.removePrefix(`exports/${userId}`).catch(() => undefined);
    await Promise.resolve(this.d.onEvent?.({ kind: "account_deleted", userId, detail: `Conta excluída a pedido do titular (${sole.length} espaço(s) apagado(s)).` })).catch(() => undefined);
    void meta;
    return { deletedWorkspaces: sole.length };
  }

  /** Retenção: exportações vencidas e registros fiscais após o prazo. */
  async purge() {
    await this.expireExports();
    await asSystem(this.d.db, (tx) => tx.delete(retainedRecords).where(lt(retainedRecords.retainUntil, new Date())));
    await asSystem(this.d.db, (tx) => tx.delete(dataExports).where(lt(dataExports.createdAt, sql`now() - interval '30 days'`)));
  }

  async idle() {
    await Promise.allSettled([...this.jobs]);
  }
}
