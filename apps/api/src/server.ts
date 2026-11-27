import { buildApp } from "./app";
import { loadConfig } from "./config";

// Variáveis locais de desenvolvimento (apps/api/.env), se existirem. Nunca versionadas.
try {
  process.loadEnvFile(".env");
} catch {}


const config = loadConfig();
const app = await buildApp(config);
await app.listen({ port: config.PORT, host: config.HOST });
if (!config.ANTHROPIC_API_KEY) {
  app.log.warn("ANTHROPIC_API_KEY ausente: o Idea Studio salva mensagens, mas a IA não responderá até a chave ser configurada.");
}
