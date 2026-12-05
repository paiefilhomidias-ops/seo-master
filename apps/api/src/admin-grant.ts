/**
 * Promove uma conta EXISTENTE a administrador da plataforma — somente pela linha de comando
 * do servidor (não existe rota nem botão para isso). Donos vêm de PLATFORM_ADMIN_EMAILS.
 *
 *   pnpm --filter @seo-master/api admin:grant <e-mail> <admin|operator|analyst>
 */
import { join } from "node:path";
import { createDb } from "@seo-master/db";
import { AdminAuditLog } from "@seo-master/module-admin";
import { PlatformAdmins } from "@seo-master/module-marketing";
import { loadConfig } from "./config";

try {
  process.loadEnvFile(".env");
} catch {}

const [email, role] = process.argv.slice(2);
const ROLES = ["admin", "operator", "analyst"] as const;
if (!email || !ROLES.includes(role as (typeof ROLES)[number])) {
  console.error("Uso: admin:grant <e-mail> <admin|operator|analyst>");
  process.exit(2);
}
const config = loadConfig();
const handle = await createDb(config.DATABASE_URL ? { kind: "postgres", url: config.DATABASE_URL } : { kind: "pglite", dataDir: join(config.DATA_DIR, "pg") });
try {
  const audit = new AdminAuditLog(handle.db);
  const admins = new PlatformAdmins(handle.db, config.PLATFORM_ADMIN_EMAILS.split(","), config.PLATFORM_OWNER_USER_ID || null);
  admins.setAuditHook((e) => audit.append(e));
  const u = await admins.grantFromServer(email, role as (typeof ROLES)[number]);
  console.log(`${u.email} agora é ${role}. A alteração está na auditoria administrativa.`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await handle.close();
}
