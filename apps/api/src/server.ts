import { buildApp } from "./app";
import { loadConfig } from "./config";

// Variáveis locais de desenvolvimento (apps/api/.env), se existirem. Nunca versionadas.
try {
  process.loadEnvFile(".env");
} catch {}


const config = loadConfig();
const app = await buildApp(config);
// Falhas críticas do processo viram incidentes (com aviso aos administradores) antes de qualquer saída.
process.on("unhandledRejection", (reason) => {
  app.log.error({ err: reason }, "promessa rejeitada sem tratamento");
  void app.admin.d.incidents.record({ severity: "critical", source: "process", code: "unhandled_rejection", message: reason instanceof Error ? reason.message : String(reason) });
});
process.on("uncaughtException", (err) => {
  app.log.fatal({ err }, "exceção não tratada: encerrando");
  // O marcador de execução fica no disco: no próximo início a recuperação registra a queda.
  void app.admin.d.incidents.record({ severity: "critical", source: "process", code: "uncaught_exception", message: err.message }).finally(() => process.exit(1));
  setTimeout(() => process.exit(1), 3_000).unref();
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => void app.close().finally(() => process.exit(0)));
await app.listen({ port: config.PORT, host: config.HOST });
if (!config.ANTHROPIC_API_KEY) {
  app.log.warn("ANTHROPIC_API_KEY ausente: o Idea Studio salva mensagens, mas a IA não responderá até a chave ser configurada.");
}
