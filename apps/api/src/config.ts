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
  /** YouTube Analytics (OAuth 2.0 do Google, cliente "Aplicativo da Web"). Sem eles, a integração aparece como pendente. */
  GOOGLE_OAUTH_CLIENT_ID: z.string().optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional(),
  /** Ex.: https://app.seudominio.com/api/analytics/oauth/callback (cadastrado no cliente OAuth). */
  GOOGLE_OAUTH_REDIRECT_URI: z.string().url().optional(),
  /** 32 bytes em base64 para criptografar os tokens OAuth em repouso (openssl rand -base64 32). */
  TOKEN_ENCRYPTION_KEY: z.string().optional(),
  /** Telegram AI: token do bot criado no @BotFather. Sem ele, o módulo aparece como "não configurado". */
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  /** webhook (produção, exige URL pública HTTPS), polling (desenvolvimento) ou off. */
  TELEGRAM_MODE: z.enum(["webhook", "polling", "off"]).default("polling"),
  /** Ex.: https://api.seudominio.com/api/telegram/webhook (portas aceitas pelo Telegram: 443, 80, 88, 8443). */
  TELEGRAM_WEBHOOK_URL: z.string().url().optional(),
  /** 1–256 caracteres A-Z a-z 0-9 _ - (openssl rand -hex 32). Também protege o hash dos códigos de vinculação. */
  TELEGRAM_WEBHOOK_SECRET: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/, "TELEGRAM_WEBHOOK_SECRET: use só A-Z a-z 0-9 _ -").optional(),
  /** Endereço público do SEO Master (botões "Abrir no SEO Master" no Telegram). */
  APP_PUBLIC_URL: z.string().url().optional(),
  /** Marketing AI / Admin Panel: e-mails (separados por vírgula) dos DONOS da plataforma. Vazio = ninguém tem acesso administrativo. */
  PLATFORM_ADMIN_EMAILS: z.string().default(""),
  /**
   * Plans & Credits: id (UUID) do usuário PROPRIETÁRIO da plataforma. Só vale junto com o e-mail em
   * PLATFORM_ADMIN_EMAILS (dono ativo) e para o workspace que ele criou: acesso interno ilimitado, sem
   * cobrança de créditos — o custo real dos provedores continua registrado. Vazio = ninguém isento.
   */
  PLATFORM_OWNER_USER_ID: z.union([z.uuid(), z.literal("")]).default(""),
  /** Stripe (pagamentos): chave secreta (sk_...) e segredo do endpoint de webhook (whsec_...). Sem eles, compras ficam indisponíveis. */
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  SEO_MASTER_AI_MODEL: z.string().default("claude-opus-5-5"),
  MAX_UPLOAD_MB: z.coerce.number().default(25),
  /** Restaura uma cópia de segurança do banco embarcado na inicialização (só com a pasta do banco vazia). */
  DB_RESTORE_FILE: z.string().optional(),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const config = Env.parse(env);
  if (config.NODE_ENV === "production" && config.AUTH_MODE === "dev") {
    throw new Error("AUTH_MODE=dev não é permitido em produção.");
  }
  if (config.NODE_ENV === "production" && config.TELEGRAM_BOT_TOKEN && !config.TELEGRAM_WEBHOOK_SECRET) {
    throw new Error("TELEGRAM_WEBHOOK_SECRET é obrigatório em produção quando o Telegram AI está ativo.");
  }
  return config;
}
