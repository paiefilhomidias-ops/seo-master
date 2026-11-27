import { mkdirSync } from "node:fs";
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

export type Schema = typeof schema;
export type Database = PgDatabase<PgQueryResultHKT, Schema>;
/** Transação já posicionada no contexto de um usuário (RLS ativo). */
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations");

export type DbConfig =
  /** Postgres real (Supabase em produção). */
  | { kind: "postgres"; url: string }
  /** Postgres embarcado (PGlite) — desenvolvimento local e testes. `dataDir` omitido = memória. */
  | { kind: "pglite"; dataDir?: string };

export type DbHandle = { db: Database; close: () => Promise<void> };

export async function createDb(config: DbConfig): Promise<DbHandle> {
  if (config.kind === "postgres") {
    const pool = new pg.Pool({ connectionString: config.url, max: 10 });
    const db = drizzlePg(pool, { schema }) as unknown as Database;
    await migratePg(db as never, { migrationsFolder });
    return { db, close: () => pool.end() };
  }
  if (config.dataDir) mkdirSync(config.dataDir, { recursive: true });
  const client = new PGlite(config.dataDir);
  const db = drizzlePglite(client, { schema }) as unknown as Database;
  await migratePglite(db as never, { migrationsFolder });
  return { db, close: () => client.close() };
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
