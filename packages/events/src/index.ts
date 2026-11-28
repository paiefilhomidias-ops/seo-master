import { and, asc, eq, isNull } from "drizzle-orm";
import { asSystem, domainEvents, type Database } from "@seo-master/db";

export type DomainEvent = typeof domainEvents.$inferSelect;
export type EventHandler = (event: DomainEvent) => Promise<void>;
type Logger = { error: (obj: unknown, msg?: string) => void };

/**
 * Entrega eventos do outbox (`domain_events`) aos módulos assinantes.
 * Garantia "pelo menos uma vez": o evento só é marcado como publicado depois
 * que todos os handlers terminam; handlers devem ser idempotentes.
 * Para várias instâncias, substituir por fila/Realtime mantendo `on`.
 */
export class OutboxDispatcher {
  private readonly handlers = new Map<string, EventHandler[]>();
  private readonly failures = new Map<string, { count: number; nextAt: number }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly db: Database,
    private readonly log: Logger = console,
    private readonly opts = { intervalMs: 1_000, batch: 20, maxAttempts: 8 },
  ) {}

  on(type: string, handler: EventHandler) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
    return this;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.drain(), this.opts.intervalMs);
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** Processa os eventos pendentes uma vez (também usado em testes). */
  drain(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.process().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async process() {
    const pending = await asSystem(this.db, (tx) =>
      tx.select().from(domainEvents).where(isNull(domainEvents.publishedAt)).orderBy(asc(domainEvents.createdAt)).limit(this.opts.batch),
    );
    for (const event of pending) {
      const f = this.failures.get(event.id);
      if (f && (f.count >= this.opts.maxAttempts || Date.now() < f.nextAt)) continue;
      try {
        for (const h of this.handlers.get(event.type) ?? []) await h(event);
        await asSystem(this.db, (tx) =>
          tx.update(domainEvents).set({ publishedAt: new Date() }).where(and(eq(domainEvents.id, event.id), isNull(domainEvents.publishedAt))),
        );
        this.failures.delete(event.id);
      } catch (err) {
        const count = (f?.count ?? 0) + 1;
        this.failures.set(event.id, { count, nextAt: Date.now() + Math.min(60_000, 1_000 * 2 ** count) });
        this.log.error({ err, eventId: event.id, type: event.type, attempt: count }, "falha ao processar evento");
      }
    }
  }
}

/**
 * Sinal de mudança por chave (ex.: id do projeto) para atualizações em tempo
 * real (SSE do Agent Canvas). Em processo; com várias instâncias, trocar por
 * Supabase Realtime/Redis pub-sub mantendo `publish`/`subscribe`.
 */
export class ChangeHub {
  private readonly subs = new Map<string, Set<(key: string) => void>>();

  publish = (key: string) => {
    for (const fn of this.subs.get(key) ?? []) {
      try {
        fn(key);
      } catch {
        /* ouvinte com falha não afeta os demais */
      }
    }
  };

  subscribe(key: string, fn: (key: string) => void) {
    let set = this.subs.get(key);
    if (!set) this.subs.set(key, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (!set!.size) this.subs.delete(key);
    };
  }

  listeners(key?: string) {
    return key ? (this.subs.get(key)?.size ?? 0) : [...this.subs.values()].reduce((n, s) => n + s.size, 0);
  }
}
