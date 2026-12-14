import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import * as schema from "./schema";
import { QueryMonitor, instrumentQueryable } from "./monitor";

export type Schema = typeof schema;
export type Database = PgDatabase<PgQueryResultHKT, Schema>;
/** Transação já posicionada no contexto de um usuário (RLS ativo). */
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations");

export type DbConfig =
  /** Postgres real (Supabase em produção). */
  | { kind: "postgres"; url: string }
  /** Postgres embarcado (PGlite) — desenvolvimento local e testes. `dataDir` omitido = memória. */
  | { kind: "pglite"; dataDir?: string; /** Restaura uma cópia (`dumpDataDir`) — só se `dataDir` estiver vazio. */ restoreFrom?: string };

export type DbHandle = {
  db: Database;
  close: () => Promise<void>;
  /** Cópia de segurança do banco embarcado (tar.gz). Ausente no Postgres (use o backup do provedor). */
  dump?: () => Promise<Uint8Array>;
  /** Origem da restauração aplicada nesta inicialização, se houve. */
  restoredFrom?: string | null;
  /** Tempo real de cada consulta (agregado) e consultas lentas recentes — sem valores de parâmetros. */
  monitor: QueryMonitor;
  /** Conexões do pool (Postgres) — ausente no PGlite, que tem uma única conexão. */
  pool?: () => { total: number; idle: number; waiting: number; max: number };
};

export async function createDb(config: DbConfig, opts: { slowQueryMs?: number; poolMax?: number } = {}): Promise<DbHandle> {
  const monitor = new QueryMonitor(opts.slowQueryMs ?? 200);
  if (config.kind === "postgres") {
    const max = opts.poolMax ?? 10;
    const pool = new pg.Pool({ connectionString: config.url, max });
    instrumentQueryable(pool, monitor);
    // Transações usam um cliente dedicado do pool: cada cliente é instrumentado ao conectar.
    pool.on("connect", (client) => void instrumentQueryable(client, monitor));
    const db = drizzlePg(pool, { schema }) as unknown as Database;
    await migratePg(db as never, { migrationsFolder });
    return { db, close: () => pool.end(), monitor, pool: () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount, max }) };
  }
  if (config.dataDir) mkdirSync(config.dataDir, { recursive: true });
  let loadDataDir: Blob | undefined;
  let restoredFrom: string | null = null;
  if (config.restoreFrom) {
    if (!config.dataDir) throw new Error("DB_RESTORE_FILE exige um diretório de dados (banco em memória não restaura).");
    if (readdirSync(config.dataDir).length > 0) throw new Error(`DB_RESTORE_FILE: o diretório ${config.dataDir} não está vazio. Mova o banco atual antes de restaurar (nada foi sobrescrito).`);
    if (!existsSync(config.restoreFrom)) throw new Error(`DB_RESTORE_FILE: arquivo não encontrado: ${config.restoreFrom}`);
    loadDataDir = new Blob([readFileSync(config.restoreFrom)]);
    restoredFrom = config.restoreFrom;
  }
  const client = new PGlite(config.dataDir, loadDataDir ? { loadDataDir } : undefined);
  instrumentQueryable(client, monitor);
  // O objeto de transação do PGlite é outro: instrumentado a cada transação.
  const origTransaction = client.transaction.bind(client);
  (client as { transaction: unknown }).transaction = <T>(fn: (tx: object) => Promise<T>) => origTransaction((tx) => fn(instrumentQueryable(tx, monitor)));
  const db = drizzlePglite(client, { schema }) as unknown as Database;
  await migratePglite(db as never, { migrationsFolder });
  return {
    db,
    close: () => client.close(),
    dump: async () => new Uint8Array(await (await client.dumpDataDir("gzip")).arrayBuffer()),
    restoredFrom,
    monitor,
  };
}

/**
 * Executa `fn` numa transação como o usuário indicado: define `app.user_id`
 * e troca para o papel `app_user`, sujeito às políticas RLS. É a ÚNICA forma
 * pela qual código de requisição deve acessar dados de negócio.
 */
export async function withUser<T>(db: Database, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    await tx.execute(sql`set local role app_user`);
    return fn(tx);
  });
}

/**
 * Acesso privilegiado (sem RLS) — apenas para tarefas de sistema: migrações,
 * seed de desenvolvimento, workers que filtram explicitamente por workspace.
 */
export async function asSystem<T>(db: Database, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(fn);
}
