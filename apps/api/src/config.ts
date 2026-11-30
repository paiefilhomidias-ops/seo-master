import { resolve } from "node:path";
import { z } from "zod";

/** Configuração por ambiente, validada na inicialização. Segredos só aqui (backend). */
const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default("127.0.0.1"),
  /** Postgres (Supabase). Sem ele, usa Postgres embarcado em DATA_DIR. */
  DATABASE_URL: z.string().optional(),
  DATA_DIR: z.string().default(resolve(process.cwd(), ".data")),
  AUTH_MODE: z.enum(["dev", "supabase"]).default("dev"),
  ANTHROPIC_API_KEY: z.string().optional(),
  /** YouTube Data API v3 (dados públicos de canais). Opcional: sem ela, o usuário informa os dados manualmente. */
  YOUTUBE_API_KEY: z.string().optional(),
  /** Gemini (Google AI) para geração e edição de imagens no Visual Production Studio. Opcional. */
  GEMINI_API_KEY: z.string().optional(),
  ELEVENLABS_API_KEY: z.string().optional(),
  SEO_MASTER_AI_MODEL: z.string().default("claude-opus-5-5"),
  MAX_UPLOAD_MB: z.coerce.number().default(25),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const config = Env.parse(env);
  if (config.NODE_ENV === "production" && config.AUTH_MODE === "dev") {
    throw new Error("AUTH_MODE=dev não é permitido em produção.");
  }
  return config;
}
