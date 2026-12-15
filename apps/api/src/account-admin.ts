/**
 * Operações de conta pela linha de comando do servidor (sem rota nem botão):
 *
 *   pnpm --filter @seo-master/api account verify-email <e-mail>
 *     Confirma o e-mail de uma conta. Necessário para o PROPRIETÁRIO quando o servidor não tem
 *     SMTP: com login por senha, o e-mail de PLATFORM_ADMIN_EMAILS só vale depois de confirmado.
 *   pnpm --filter @seo-master/api account revoke-sessions <e-mail>
 *     Encerra todas as sessões de uma conta (resposta a incidente).
 *   pnpm --filter @seo-master/api account show <e-mail>
 *     Mostra o id (UUID) da conta e se o e-mail foi confirmado — o id vai em PLATFORM_OWNER_USER_ID.
 */
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { asSystem, authSessions, createDb, users } from "@seo-master/db";
import { loadConfig } from "./config";

try {
  process.loadEnvFile(".env");
} catch {}

const [cmd, email] = process.argv.slice(2);
if (!email || !["verify-email", "revoke-sessions", "show"].includes(cmd ?? "")) {
  console.error("Uso: account <verify-email|revoke-sessions|show> <e-mail>");
  process.exit(2);
}
const config = loadConfig();
const handle = await createDb(config.DATABASE_URL ? { kind: "postgres", url: config.DATABASE_URL } : { kind: "pglite", dataDir: join(config.DATA_DIR, "pg") });
try {
  const [u] = await asSystem(handle.db, (tx) => tx.select().from(users).where(eq(sql`lower(${users.email})`, email.trim().toLowerCase())));
  if (!u || u.deletedAt) throw new Error("Conta não encontrada.");
  if (cmd === "show") {
    console.log(`id: ${u.id}\ne-mail: ${u.email}\ne-mail confirmado: ${u.emailVerifiedAt ? "sim" : "não"}`);
  } else if (cmd === "verify-email") {
    await asSystem(handle.db, (tx) => tx.update(users).set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` }).where(eq(users.id, u.id)));
    console.log(`E-mail de ${u.email} confirmado.`);
  } else {
    const r = await asSystem(handle.db, (tx) => tx.update(authSessions).set({ revokedAt: new Date(), revokedReason: "encerradas pelo servidor" }).where(eq(authSessions.userId, u.id)).returning({ id: authSessions.id }));
    console.log(`${r.length} sessão(ões) de ${u.email} encerrada(s).`);
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await handle.close();
}
