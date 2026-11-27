import { eq } from "drizzle-orm";
import { asSystem, projects } from "@seo-master/db";
import type { Actor, SigmaCore } from "./core";
import type { SigmaEngine } from "./engine";

type Logger = { error: (obj: unknown, msg?: string) => void; info?: (obj: unknown, msg?: string) => void };

/**
 * Executa o motor em segundo plano, um ciclo por projeto de cada vez.
 * O estado é durável no banco: ao reiniciar, `resumeAll` retoma projetos em
 * execução. Para múltiplas instâncias da API, este agendador é trocado por
 * uma fila (BullMQ) com a mesma interface `kick`.
 */
export class SigmaRunner {
  private readonly active = new Map<string, Promise<void>>();
  private readonly again = new Set<string>();

  constructor(
    private readonly core: SigmaCore,
    private readonly engine: SigmaEngine,
    private readonly log: Logger = console,
  ) {}

  kick(actor: Actor, projectId: string) {
    if (this.active.has(projectId)) {
      this.again.add(projectId);
      return;
    }
    const run = (async () => {
      try {
        do {
          this.again.delete(projectId);
          await this.engine.advance(actor, projectId);
        } while (this.again.has(projectId));
      } catch (e) {
        this.log.error({ err: e, projectId }, "falha no motor do Sigma");
      } finally {
        this.active.delete(projectId);
      }
    })();
    this.active.set(projectId, run);
  }

  /** Aguarda o término do trabalho em segundo plano (testes e encerramento). */
  async idle(projectId?: string) {
    for (;;) {
      const pending = projectId ? [this.active.get(projectId)].filter(Boolean) : [...this.active.values()];
      if (!pending.length) return;
      await Promise.all(pending);
    }
  }

  isActive(projectId: string) {
    return this.active.has(projectId);
  }

  /** Retoma projetos que estavam em execução quando o servidor parou. */
  async resumeAll() {
    const running = await asSystem(this.core.deps.db, (tx) =>
      tx.select({ id: projects.id, workspaceId: projects.workspaceId, createdBy: projects.createdBy }).from(projects).where(eq(projects.status, "running")),
    );
    for (const p of running) {
      const actor = { userId: p.createdBy, workspaceId: p.workspaceId };
      await this.core.tx(actor, (tx) => this.engine.recoverInterrupted(tx, p.id));
      this.kick(actor, p.id);
    }
    return running.length;
  }
}
