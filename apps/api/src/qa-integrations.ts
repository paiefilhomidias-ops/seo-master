/**
 * QA (Bloco 33): estado REAL das integrações externas, pelas mesmas verificações oficiais
 * do Admin (sem gerar conteúdo, sem custo de tokens/caracteres).
 *
 *   pnpm --filter @seo-master/api qa:integrations [saida.json]
 *
 * Integração sem chave configurada é registrada como "pendente", nunca como aprovada.
 * Roda com um banco embutido temporário: nada é gravado no banco do ambiente.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INTEGRATIONS } from "@seo-master/contracts";
import { buildApp } from "./app";
import { loadConfig } from "./config";

try {
  process.loadEnvFile(".env");
} catch {}

type Result = "aprovado" | "degradado" | "falhou" | "pendente" | "desativado";
const LABEL: Record<string, Result> = { ok: "aprovado", degraded: "degradado", down: "falhou", not_configured: "pendente", not_integrated: "pendente", disabled: "desativado" };

const dir = mkdtempSync(join(tmpdir(), "qa-integrations-"));
const app = await buildApp({ ...loadConfig(), DATA_DIR: dir, DATABASE_URL: undefined }, { db: { kind: "pglite" }, background: false });
const out: { id: string; state: string; result: Result; detail: string; error: string | null; latencyMs: number | null }[] = [];
try {
  for (const id of INTEGRATIONS) {
    const r = await app.integrationMonitor.check(id, null);
    out.push({ id, state: r.state, result: LABEL[r.state] ?? "falhou", detail: r.detail, error: r.error, latencyMs: r.latencyMs });
  }
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
}
const report = { checkedAt: new Date().toISOString(), simulated: false, integrations: out };
const file = process.argv[2];
if (file) writeFileSync(file, JSON.stringify(report, null, 2));
for (const r of out) console.log(`${r.result.padEnd(10)} ${r.id.padEnd(18)} ${r.error ?? r.detail}`);
process.exit(out.some((r) => r.result === "falhou") ? 1 : 0);
