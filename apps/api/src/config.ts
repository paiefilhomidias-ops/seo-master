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
  /**
   * password = contas próprias da API (senha scrypt, sessão no servidor por cookie HttpOnly);
   * dev = dois usuários de demonstração por cookie, SÓ para desenvolvimento/testes (proibido em produção).
   */
  AUTH_MODE: z.enum(["password", "dev"]).default("password"),
  /** E-mail transacional (verificação, recuperação de senha, alertas) por SMTP. Sem host/remetente, fica indisponível. */
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  /** true = TLS direto (porta 465); false = STARTTLS obrigatório. */
  SMTP_SECURE: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  /** Ex.: "SEO Master <nao-responda@seudominio.com>". */
  SMTP_FROM: z.string().optional(),
  /** Origens aceitas em requisições que mudam estado (CSRF), separadas por vírgula. APP_PUBLIC_URL entra sempre. */
  WEB_ORIGINS: z.string().default("http://localhost:3000,http://127.0.0.1:3000,http://localhost:3100,http://127.0.0.1:3100"),
  /** Proxies confiáveis para o IP do cliente (X-Forwarded-For): "loopback" (Next na mesma máquina), lista de IPs ou "false". */
  TRUST_PROXY: z.string().default("loopback"),
  ANTHROPIC_API_KEY: z.string().optional(),
  /** YouTube Data API v3 (dados públicos de canais). Opcional: sem ela, o usuário informa os dados manualmente. */
  YOUTUBE_API_KEY: z.string().optional(),
  /** Gemini (Google AI) para geração e edição de imagens no Visual Production Studio. Opcional. */
  GEMINI_API_KEY: z.string().optional(),
  ELEVENLABS_API_KEY: z.string().optional(),
  /** Manus AI (API oficial v2) para pesquisa aprofundada assíncrona. Opcional. */
  MANUS_API_KEY: z.string().optional(),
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
  /** Consultas acima deste tempo entram no registro de consultas lentas (Admin → Desempenho). */
  SLOW_QUERY_MS: z.coerce.number().int().positive().default(200),
  /** Requisições acima deste tempo entram no registro de requisições lentas. */
  SLOW_REQUEST_MS: z.coerce.number().int().positive().default(1000),
  /** Conexões máximas do pool do Postgres (ignorado no banco embarcado). */
  DB_POOL_MAX: z.coerce.number().int().positive().max(200).default(10),
  /** Limite antiabuso por sessão (requisições por minuto e escritas por minuto). */
  ABUSE_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(600),
  ABUSE_WRITES_PER_MINUTE: z.coerce.number().int().positive().default(150),
  /** Respostas 403/404 seguidas (janela de 5 min) que pausam a conta por suspeita de varredura de IDs. */
  ABUSE_DENIALS_PER_WINDOW: z.coerce.number().int().min(5).max(1_000_000).default(40),
  /** Antivírus opcional (ClamAV/clamd, protocolo INSTREAM). Sem ele, a verificação estrutural do SEO Master continua ativa. */
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().default(3310),
  /** Restaura uma cópia de segurança do banco embarcado na inicialização (só com a pasta do banco vazia). */
  DB_RESTORE_FILE: z.string().optional(),
  /**
   * Produção sem DATABASE_URL usaria o banco embarcado (PGlite): um único processo, sem réplicas e sem
   * o backup do provedor. Só é aceito com EMBEDDED_DB_IN_PRODUCTION=allow (instalação pessoal).
   */
  EMBEDDED_DB_IN_PRODUCTION: z.enum(["allow", "deny"]).default("deny"),
  /**
   * Etapa da implantação (docs/LANCAMENTO.md). Em "homologacao" a interface mostra a faixa de ambiente
   * de teste e chaves do Stripe em modo live são recusadas (nenhuma cobrança real durante a homologação).
   */
  DEPLOY_STAGE: z.enum(["homologacao", "producao"]).optional(),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const config = Env.parse(env);
  if (config.NODE_ENV === "production" && config.AUTH_MODE === "dev") {
    throw new Error("AUTH_MODE=dev não é permitido em produção.");
  }
  if (config.NODE_ENV === "production" && config.APP_PUBLIC_URL && !config.APP_PUBLIC_URL.startsWith("https://")) {
    throw new Error("APP_PUBLIC_URL precisa usar HTTPS em produção (cookies de sessão seguros).");
  }
  if (config.NODE_ENV === "production" && !config.DATABASE_URL && config.EMBEDDED_DB_IN_PRODUCTION !== "allow") {
    throw new Error("Produção exige DATABASE_URL (Postgres). Para uma instalação pessoal com o banco embarcado, defina EMBEDDED_DB_IN_PRODUCTION=allow.");
  }
  if (config.NODE_ENV === "production" && config.TELEGRAM_BOT_TOKEN && !config.TELEGRAM_WEBHOOK_SECRET) {
    throw new Error("TELEGRAM_WEBHOOK_SECRET é obrigatório em produção quando o Telegram AI está ativo.");
  }
  if (config.DEPLOY_STAGE === "homologacao" && config.STRIPE_SECRET_KEY && /^(sk|rk)_live_/.test(config.STRIPE_SECRET_KEY)) {
    throw new Error("Homologação não aceita chave do Stripe em modo live (sk_live_/rk_live_): use a chave de teste (sk_test_).");
  }
  return config;
}
