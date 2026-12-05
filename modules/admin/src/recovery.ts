import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statfsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { agentRuns, asSystem, creditHolds, platformBackups, recoveryRuns, users, type Database } from "@seo-master/db";
import type { BackupDTO, RecoveryDTO, RecoveryRunDTO, RecoveryStepDTO } from "@seo-master/contracts";
import { PlatformSettings } from "@seo-master/contracts";
import type { AdminAuditLog } from "./audit";
import { AdminError } from "./errors";
import type { Incidents } from "./incidents";
import type { SettingsService } from "./settings";

export type RecoveryDeps = {
  db: Database;
  dataDir: string | null;
  audit: AdminAuditLog;
  incidents: Incidents;
  settings: SettingsService;
  expireHolds: () => Promise<void>;
  /** Cópia do banco embarcado; ausente no Postgres. */
  dump?: () => Promise<Uint8Array>;
  /** Horário de início do processo: execuções "running" anteriores a ele foram interrompidas. */
  bootAt: Date;
  /** Uma execução de agente "running" há mais que isto (sem reinício) é considerada travada. */
  staleRunMinutes?: number;
};

const MIN_FREE_MB = 512;

/**
 * Recuperação após falhas críticas: no início (reinício após queda), periódica e manual.
 * Cada passo é real e idempotente; o resultado fica registrado e falhas viram incidentes.
 */
export class Recovery {
  private bootSteps: RecoveryStepDTO[] = [];
  private timer: NodeJS.Timeout | null = null;
  private backupTimer: NodeJS.Timeout | null = null;
  constructor(private readonly d: RecoveryDeps) {}

  get backupsSupported() {
    return Boolean(this.d.dump && this.d.dataDir);
  }
  private get backupDir() {
    return this.d.dataDir ? join(this.d.dataDir, "backups") : null;
  }
  private get marker() {
    return this.d.dataDir ? join(this.d.dataDir, ".running") : null;
  }

  /** Passos já executados pelos módulos no início (retomadas), entram no relatório do boot. */
  addBootStep(s: RecoveryStepDTO) {
    this.bootSteps.push(s);
  }

  /** Detecta desligamento sem encerramento limpo (o marcador do processo anterior ficou no disco). */
  detectUncleanShutdown(): boolean {
    const m = this.marker;
    if (!m) return false;
    const unclean = existsSync(m);
    let prev: { pid?: number; startedAt?: string } = {};
    if (unclean) {
      try {
        prev = JSON.parse(readFileSync(m, "utf8")) as typeof prev;
      } catch {
        /* marcador ilegível ainda indica queda */
      }
      void this.d.incidents.record({ severity: "critical", source: "platform", code: "unclean_shutdown", message: "O servidor foi interrompido sem encerramento limpo (queda, falta de memória ou término forçado). A recuperação automática foi executada no reinício.", detail: { previousStartedAt: prev.startedAt ?? null } });
    }
    try {
      writeFileSync(m, JSON.stringify({ pid: process.pid, startedAt: this.d.bootAt.toISOString() }));
    } catch {
      /* sem disco gravável: o passo de armazenamento acusa */
    }
    return unclean;
  }
  /** Encerramento limpo: remove o marcador. */
  markCleanShutdown() {
    const m = this.marker;
    if (m) rmSync(m, { force: true });
    this.stop();
  }

  /* ---------------- passos ---------------- */

  private async staleRuns(trigger: "boot" | "manual" | "scheduled"): Promise<RecoveryStepDTO> {
    const cutoff = trigger === "boot" ? this.d.bootAt : new Date(Date.now() - (this.d.staleRunMinutes ?? 30) * 60_000);
    const reason = trigger === "boot" ? "Interrompida por reinício do servidor" : "Sem resposta além do tempo limite";
    const affected = await asSystem(this.d.db, async (tx) => {
      const stale = await tx.update(agentRuns).set({ status: "failed", errorCode: "interrupted", error: reason, finishedAt: new Date() })
        .where(and(eq(agentRuns.status, "running"), lt(agentRuns.createdAt, cutoff))).returning({ id: agentRuns.id });
      if (stale.length) {
        // A reserva de créditos dessas execuções volta ao saldo (o consumo não aconteceu).
        await tx.update(creditHolds).set({ status: "released", reason: `Execução interrompida: ${reason}`, settledAt: new Date() })
          .where(and(eq(creditHolds.status, "held"), inArray(creditHolds.key, stale.map((r) => `run:${r.id}`))));
      }
      return stale.length;
    });
    return { step: "stale_runs", label: "Execuções de agentes interrompidas", ok: true, affected, detail: affected ? `${affected} execução(ões) marcadas como falha "interrompida" e reservas de créditos liberadas.` : "Nenhuma execução presa." };
  }

  private async holds(): Promise<RecoveryStepDTO> {
    const [before] = await asSystem(this.d.db, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(creditHolds).where(and(eq(creditHolds.status, "held"), sql`${creditHolds.expiresAt} <= now()`)));
    await this.d.expireHolds();
    const n = before?.n ?? 0;
    return { step: "credit_holds", label: "Reservas de créditos vencidas", ok: true, affected: n, detail: n ? `${n} reserva(s) vencida(s) liberada(s).` : "Nenhuma reserva vencida." };
  }

  private async auditChain(): Promise<RecoveryStepDTO> {
    const v = await this.d.audit.verify();
    if (!v.ok) await this.d.incidents.record({ severity: "critical", source: "security", code: "audit_chain_broken", message: `A cadeia da auditoria administrativa foi quebrada no registro ${v.brokenAtSeq}: ${v.reason}` });
    return { step: "audit_chain", label: "Integridade da auditoria", ok: v.ok, affected: v.ok ? 0 : 1, detail: v.ok ? `${v.checked} registro(s) verificados, cadeia íntegra.` : `Quebra no registro ${v.brokenAtSeq}: ${v.reason}` };
  }

  private storage(): RecoveryStepDTO {
    const dir = this.d.dataDir;
    if (!dir) return { step: "storage", label: "Armazenamento", ok: true, affected: 0, detail: "Sem diretório de dados (banco em memória)." };
    try {
      mkdirSync(dir, { recursive: true });
      const f = join(dir, `.probe-${process.pid}`);
      writeFileSync(f, "ok");
      const ok = readFileSync(f, "utf8") === "ok";
      unlinkSync(f);
      const st = statfsSync(dir);
      const freeMb = Math.floor((Number(st.bavail) * Number(st.bsize)) / 1_048_576);
      const low = freeMb < MIN_FREE_MB;
      if (low) void this.d.incidents.record({ severity: "critical", source: "storage", code: "low_disk", message: `Pouco espaço livre no disco de dados: ${freeMb} MB.` });
      return { step: "storage", label: "Armazenamento", ok: ok && !low, affected: 0, detail: `Gravação e leitura ok; ${freeMb} MB livres${low ? ` (abaixo de ${MIN_FREE_MB} MB)` : ""}.` };
    } catch (e) {
      void this.d.incidents.record({ severity: "critical", source: "storage", code: "not_writable", message: `Diretório de dados sem gravação: ${(e as Error).message}` });
      return { step: "storage", label: "Armazenamento", ok: false, affected: 0, detail: `Falha: ${(e as Error).message}` };
    }
  }

  private async database(): Promise<RecoveryStepDTO> {
    const t0 = Date.now();
    try {
      await asSystem(this.d.db, (tx) => tx.execute(sql`select 1`));
      return { step: "database", label: "Banco de dados", ok: true, affected: 0, detail: `Respondeu em ${Date.now() - t0} ms.` };
    } catch (e) {
      return { step: "database", label: "Banco de dados", ok: false, affected: 0, detail: `Falha: ${(e as Error).message}` };
    }
  }

  private async settingsIntegrity(): Promise<RecoveryStepDTO> {
    try {
      const cur = await this.d.settings.load();
      PlatformSettings.parse(cur.data);
      return { step: "settings", label: "Configurações da plataforma", ok: true, affected: 0, detail: `Versão ${cur.version} válida.` };
    } catch (e) {
      return { step: "settings", label: "Configurações da plataforma", ok: false, affected: 0, detail: `Inválidas: ${(e as Error).message}. Reverta para uma versão anterior em Configurações.` };
    }
  }

  /** Executa todos os passos. Execuções periódicas só ficam registradas se algo foi corrigido ou falhou. */
  async run(trigger: "boot" | "manual" | "scheduled", userId: string | null = null): Promise<RecoveryRunDTO | null> {
    const startedAt = new Date();
    const steps: RecoveryStepDTO[] = trigger === "boot" ? [...this.bootSteps] : [];
    const guard = async (label: string, f: () => Promise<RecoveryStepDTO> | RecoveryStepDTO) => {
      try {
        steps.push(await f());
      } catch (e) {
        steps.push({ step: label, label, ok: false, affected: 0, detail: `Falha: ${(e as Error).message}` });
      }
    };
    await guard("database", () => this.database());
    await guard("stale_runs", () => this.staleRuns(trigger));
    await guard("credit_holds", () => this.holds());
    await guard("audit_chain", () => this.auditChain());
    await guard("storage", () => this.storage());
    await guard("settings", () => this.settingsIntegrity());
    const ok = steps.every((s) => s.ok);
    if (trigger === "scheduled" && ok && steps.every((s) => s.affected === 0)) return null;
    if (!ok) await this.d.incidents.record({ severity: "error", source: "recovery", code: "step_failed", message: `Recuperação (${trigger}) com falhas: ${steps.filter((s) => !s.ok).map((s) => s.label).join(", ")}` });
    const [row] = await asSystem(this.d.db, (tx) => tx.insert(recoveryRuns).values({ trigger, triggeredBy: userId, ok, results: steps, startedAt, finishedAt: new Date() }).returning());
    return { id: row!.id, trigger, ok, startedAt: startedAt.toISOString(), finishedAt: new Date(row!.finishedAt!).toISOString(), by: null, results: steps };
  }

  /* ---------------- cópias de segurança ---------------- */

  async backup(kind: "manual" | "scheduled", userId: string | null): Promise<BackupDTO> {
    if (!this.d.dump || !this.backupDir) throw new AdminError("unavailable", "Cópias pelo painel só existem no banco embarcado (PGlite). No Postgres/Supabase use o backup do provedor.");
    mkdirSync(this.backupDir, { recursive: true });
    const bytes = await this.d.dump();
    const sha = createHash("sha256").update(bytes).digest("hex");
    const fileName = `seo-master-${new Date().toISOString().replace(/[:.]/g, "-")}.tar.gz`;
    writeFileSync(join(this.backupDir, fileName), bytes);
    const [row] = await asSystem(this.d.db, (tx) => tx.insert(platformBackups).values({ fileName, sizeBytes: bytes.byteLength, sha256: sha, kind, createdBy: userId }).returning());
    await this.prune();
    return { id: row!.id, fileName, sizeBytes: bytes.byteLength, sha256: sha, kind, createdAt: new Date(row!.createdAt).toISOString(), by: null };
  }

  /** Mantém só as N cópias mais recentes (configuração de armazenamento). */
  private async prune() {
    const keep = this.d.settings.current.storage.keepBackups;
    const rows = await asSystem(this.d.db, (tx) => tx.select().from(platformBackups).where(isNull(platformBackups.deletedAt)).orderBy(desc(platformBackups.createdAt)));
    for (const r of rows.slice(keep)) {
      if (this.backupDir) rmSync(join(this.backupDir, r.fileName), { force: true });
      await asSystem(this.d.db, (tx) => tx.update(platformBackups).set({ deletedAt: new Date() }).where(eq(platformBackups.id, r.id)));
    }
  }

  async backupFile(id: string) {
    const [r] = await asSystem(this.d.db, (tx) => tx.select().from(platformBackups).where(and(eq(platformBackups.id, id), isNull(platformBackups.deletedAt))));
    if (!r || !this.backupDir) throw new AdminError("not_found", "Cópia não encontrada.");
    const path = join(this.backupDir, r.fileName);
    if (!existsSync(path)) throw new AdminError("not_found", "O arquivo da cópia não está mais no disco.");
    const bytes = readFileSync(path);
    if (createHash("sha256").update(bytes).digest("hex") !== r.sha256) throw new AdminError("conflict", "O arquivo da cópia foi alterado (hash não confere). Não use esta cópia.");
    return { fileName: r.fileName, bytes };
  }

  async lastBackupAt() {
    const [r] = await asSystem(this.d.db, (tx) => tx.select({ at: platformBackups.createdAt }).from(platformBackups).orderBy(desc(platformBackups.createdAt)).limit(1));
    return r ? new Date(r.at).toISOString() : null;
  }

  async lastRun() {
    const [r] = await asSystem(this.d.db, (tx) => tx.select().from(recoveryRuns).orderBy(desc(recoveryRuns.startedAt)).limit(1));
    return r ? { at: new Date(r.startedAt).toISOString(), ok: r.ok } : null;
  }

  async dto(): Promise<RecoveryDTO> {
    const counts = await this.d.incidents.counts();
    return asSystem(this.d.db, async (tx) => {
      const runs = await tx.select({ r: recoveryRuns, u: users }).from(recoveryRuns).leftJoin(users, eq(users.id, recoveryRuns.triggeredBy)).orderBy(desc(recoveryRuns.startedAt)).limit(30);
      const backups = await tx.select({ b: platformBackups, u: users }).from(platformBackups).leftJoin(users, eq(users.id, platformBackups.createdBy)).where(isNull(platformBackups.deletedAt)).orderBy(desc(platformBackups.createdAt)).limit(60);
      const staleCut = new Date(Date.now() - (this.d.staleRunMinutes ?? 30) * 60_000);
      const [stale] = await tx.select({ n: sql<number>`count(*)::int` }).from(agentRuns).where(and(eq(agentRuns.status, "running"), lt(agentRuns.createdAt, staleCut)));
      const [holds] = await tx.select({ n: sql<number>`count(*)::int` }).from(creditHolds).where(and(eq(creditHolds.status, "held"), sql`${creditHolds.expiresAt} <= now()`));
      return {
        runs: runs.map(({ r, u }) => ({ id: r.id, trigger: r.trigger, ok: r.ok, startedAt: new Date(r.startedAt).toISOString(), finishedAt: r.finishedAt ? new Date(r.finishedAt).toISOString() : null, by: u ? u.name : null, results: r.results as RecoveryStepDTO[] })),
        backups: {
          supported: this.backupsSupported,
          reason: this.backupsSupported ? null : "O banco em uso é Postgres externo ou memória: as cópias são feitas pelo provedor do banco (ex.: backups do Supabase).",
          items: backups.map(({ b, u }) => ({ id: b.id, fileName: b.fileName, sizeBytes: b.sizeBytes, sha256: b.sha256, kind: b.kind, createdAt: new Date(b.createdAt).toISOString(), by: u ? u.name : b.kind === "scheduled" ? "automática" : null })),
          restoreInstructions: "Para restaurar: pare o servidor, mova a pasta de dados atual (DATA_DIR/db) para outro lugar, defina DB_RESTORE_FILE com o caminho da cópia baixada e inicie o servidor. A restauração só acontece com a pasta do banco vazia — nada é sobrescrito.",
        },
        pending: { staleRuns: stale?.n ?? 0, expiredHolds: holds?.n ?? 0, openCritical: counts.critical },
      };
    });
  }

  /** Agenda a recuperação periódica (15 min) e as cópias automáticas. */
  start(log?: { error: (o: unknown, m?: string) => void }) {
    this.timer = setInterval(() => void this.run("scheduled").catch((e) => log?.error({ err: e }, "recuperação periódica falhou")), 15 * 60_000);
    this.timer.unref();
    if (this.backupsSupported) {
      this.backupTimer = setInterval(() => void this.maybeScheduledBackup().catch((e) => {
        log?.error({ err: e }, "cópia automática falhou");
        void this.d.incidents.record({ severity: "error", source: "backup", code: "scheduled_failed", message: `Cópia de segurança automática falhou: ${(e as Error).message}` });
      }), 10 * 60_000);
      this.backupTimer.unref();
    }
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.backupTimer) clearInterval(this.backupTimer);
    this.timer = this.backupTimer = null;
  }

  async maybeScheduledBackup() {
    const s = this.d.settings.current.storage;
    if (!s.backupsEnabled || !this.backupsSupported) return null;
    const last = await this.lastBackupAt();
    if (last && Date.now() - new Date(last).getTime() < s.backupIntervalHours * 3_600_000) return null;
    return this.backup("scheduled", null);
  }
}
