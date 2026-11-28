import { and, asc, eq, inArray, lt } from "drizzle-orm";
import { asSystem, shortsJobs, type Database } from "@seo-master/db";

export type JobRow = typeof shortsJobs.$inferSelect;
type Logger = { error: (obj: unknown, msg?: string) => void };

export const MAX_ATTEMPTS = 3;

/**
 * Fila de tarefas pesadas (render, análise). Estado durável no banco:
 * - processa uma tarefa por vez (protege CPU/disco deste servidor);
 * - `resumeAll` recoloca na fila o que estava em andamento ao reiniciar;
 * - `cancel` interrompe o ffmpeg com segurança (o original nunca é alterado).
 * Para vários servidores, trocar por BullMQ mantendo `enqueue/cancel`.
 */
export class ShortsJobRunner {
  private queue: string[] = [];
  private current: { id: string; ctrl: AbortController } | null = null;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly db: Database,
    private readonly execute: (job: JobRow, signal: AbortSignal, progress: (pct: number, step: string) => Promise<void>) => Promise<JobRow["output"]>,
    private readonly log: Logger = console,
    private readonly onChange?: (shortId: string) => void,
  ) {}

  enqueue(jobId: string) {
    if (!this.queue.includes(jobId)) this.queue.push(jobId);
    this.loop ??= this.drain().finally(() => (this.loop = null));
  }

  /** Cancela: se estiver rodando, interrompe; se estiver na fila, remove. */
  async cancel(jobId: string) {
    this.queue = this.queue.filter((x) => x !== jobId);
    if (this.current?.id === jobId) this.current.ctrl.abort();
    await asSystem(this.db, (tx) => tx.update(shortsJobs).set({ status: "cancelled", step: "Cancelado", finishedAt: new Date() }).where(and(eq(shortsJobs.id, jobId), inArray(shortsJobs.status, ["queued", "running"]))));
  }

  async idle() {
    while (this.loop) await this.loop;
  }

  /** Retoma tarefas interrompidas por reinício (até o limite de tentativas). */
  async resumeAll() {
    const rows = await asSystem(this.db, async (tx) => {
      await tx.update(shortsJobs).set({ status: "failed", error: "Interrompida várias vezes; tente novamente.", finishedAt: new Date() }).where(and(eq(shortsJobs.status, "running"), eq(shortsJobs.attempts, MAX_ATTEMPTS)));
      await tx.update(shortsJobs).set({ status: "queued", step: "Retomando após reinício" }).where(and(eq(shortsJobs.status, "running"), lt(shortsJobs.attempts, MAX_ATTEMPTS)));
      return tx.select({ id: shortsJobs.id }).from(shortsJobs).where(eq(shortsJobs.status, "queued")).orderBy(asc(shortsJobs.createdAt));
    });
    rows.forEach((r) => this.enqueue(r.id));
    return rows.length;
  }

  private async drain() {
    while (this.queue.length) {
      const id = this.queue.shift()!;
      const job = await asSystem(this.db, async (tx) => {
        const [j] = await tx.select().from(shortsJobs).where(eq(shortsJobs.id, id));
        if (!j || j.status !== "queued") return null;
        const [up] = await tx.update(shortsJobs).set({ status: "running", attempts: j.attempts + 1, startedAt: new Date(), error: null, progress: 0 }).where(and(eq(shortsJobs.id, id), eq(shortsJobs.status, "queued"))).returning();
        return up ?? null;
      });
      if (!job) continue;
      const ctrl = new AbortController();
      this.current = { id, ctrl };
      this.onChange?.(job.shortId);
      let last = 0;
      const progress = async (pct: number, step: string) => {
        if (Date.now() - last < 700 && pct < 100) return;
        last = Date.now();
        await asSystem(this.db, (tx) => tx.update(shortsJobs).set({ progress: pct, step }).where(and(eq(shortsJobs.id, id), eq(shortsJobs.status, "running"))));
        this.onChange?.(job.shortId);
      };
      try {
        const output = await this.execute(job, ctrl.signal, progress);
        if (!ctrl.signal.aborted) await asSystem(this.db, (tx) => tx.update(shortsJobs).set({ status: "done", progress: 100, step: "Concluído", output, finishedAt: new Date() }).where(and(eq(shortsJobs.id, id), eq(shortsJobs.status, "running"))));
      } catch (e) {
        if (!ctrl.signal.aborted) {
          this.log.error({ err: e, jobId: id }, "falha em tarefa do Shorts");
          await asSystem(this.db, (tx) => tx.update(shortsJobs).set({ status: "failed", error: (e as Error).message.slice(0, 1_000), finishedAt: new Date() }).where(and(eq(shortsJobs.id, id), eq(shortsJobs.status, "running"))));
        }
      } finally {
        this.current = null;
        this.onChange?.(job.shortId);
      }
    }
  }
}
