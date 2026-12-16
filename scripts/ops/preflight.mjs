#!/usr/bin/env node
/**
 * Verificação do arquivo de variáveis ANTES de subir um ambiente (homologação ou produção).
 *
 *   node scripts/ops/preflight.mjs deploy/.env.homologacao --stage=homologacao
 *   node scripts/ops/preflight.mjs deploy/.env.production  --stage=producao
 *
 * Só lê o arquivo: não conecta em nada e NUNCA imprime valores (nem parte deles) — apenas o nome
 * da variável e o problema. Erros encerram com código 1; avisos não bloqueiam.
 * A validação completa continua na inicialização da API (apps/api/src/config.ts).
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const stage = (args.find((a) => a.startsWith("--stage=")) ?? "").slice(8);
if (!file || !["homologacao", "producao"].includes(stage)) {
  console.error("Uso: node scripts/ops/preflight.mjs <arquivo .env> --stage=homologacao|producao");
  process.exit(2);
}

/** Leitura no formato dotenv usado pelo Docker Compose (aspas simples/duplas, comentários). */
function parse(text) {
  const env = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith("'") && v.endsWith("'") && v.length >= 2) || (v.startsWith('"') && v.endsWith('"') && v.length >= 2)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    env[key] = v;
  }
  return env;
}

let env;
try {
  env = parse(readFileSync(file, "utf8"));
} catch (e) {
  console.error(`Não foi possível ler ${file}: ${e.code ?? e.message}`);
  process.exit(2);
}

const errors = [];
const warnings = [];
const ok = [];
const has = (k) => Boolean(env[k]);
const err = (k, msg) => errors.push(`${k}: ${msg}`);
const warn = (k, msg) => warnings.push(`${k}: ${msg}`);
/** Valores copiados do modelo sem trocar. */
const PLACEHOLDER = /seudominio|usuario:senha@host|^changeme$|^xxx/i;
const url = (v) => {
  try {
    return new URL(v);
  } catch {
    return null;
  }
};

// ---------- Base ----------
if (env.NODE_ENV !== "production") err("NODE_ENV", 'precisa ser "production".');
if (stage === "homologacao" && env.DEPLOY_STAGE !== "homologacao") err("DEPLOY_STAGE", 'precisa ser "homologacao" (faixa de ambiente de teste e bloqueio de chave live do Stripe).');
if (stage === "producao" && env.DEPLOY_STAGE === "homologacao") err("DEPLOY_STAGE", 'está "homologacao" num arquivo de produção.');
if (env.AUTH_MODE !== "password") err("AUTH_MODE", 'precisa ser "password".');

for (const k of Object.keys(env)) if (env[k] && PLACEHOLDER.test(env[k])) err(k, "ainda tem o valor de exemplo do modelo.");

const pub = url(env.APP_PUBLIC_URL ?? "");
if (!pub) err("APP_PUBLIC_URL", "obrigatório (URL completa).");
else if (pub.protocol !== "https:") err("APP_PUBLIC_URL", "precisa usar https://.");
else if (pub.pathname !== "/" || pub.search) err("APP_PUBLIC_URL", "use só a origem, sem caminho (ex.: https://dominio).");

const origin = pub?.origin;
if (origin && env.SEO_MASTER_DOMAIN && env.SEO_MASTER_DOMAIN !== pub.host) err("SEO_MASTER_DOMAIN", "diferente do domínio de APP_PUBLIC_URL.");
if (origin && env.WEB_ORIGINS && !env.WEB_ORIGINS.split(",").map((s) => s.trim()).includes(origin)) warn("WEB_ORIGINS", "não inclui a origem de APP_PUBLIC_URL (a API a aceita mesmo assim; confira se é intencional).");

// Banco no próprio servidor (homologação): o compose monta DATABASE_URL a partir de APP_DB_PASSWORD.
const localDb = "APP_DB_PASSWORD" in env || "POSTGRES_SUPERUSER_PASSWORD" in env;
if (localDb) {
  for (const k of ["APP_DB_PASSWORD", "POSTGRES_SUPERUSER_PASSWORD"]) {
    if (!has(k)) err(k, "obrigatório com o Postgres no servidor (openssl rand -hex 32).");
    else if (!/^[0-9a-f]{32,}$/i.test(env[k])) err(k, "use 32+ caracteres hexadecimais (openssl rand -hex 32): outros caracteres quebram a URL do banco.");
  }
  if (has("APP_DB_PASSWORD") && env.APP_DB_PASSWORD === env.POSTGRES_SUPERUSER_PASSWORD) err("POSTGRES_SUPERUSER_PASSWORD", "precisa ser diferente de APP_DB_PASSWORD.");
  if (has("DATABASE_URL")) warn("DATABASE_URL", "ignorada: com o Postgres no servidor o compose monta a URL a partir de APP_DB_PASSWORD. Remova para evitar confusão.");
}
const db = localDb ? null : url(env.DATABASE_URL ?? "");
if (localDb) ok.push("banco: Postgres no próprio servidor (serviço postgres)");
else if (!db) err("DATABASE_URL", "obrigatório (Postgres).");
else if (!/^postgres(ql)?:$/.test(db.protocol)) err("DATABASE_URL", "precisa começar com postgres:// ou postgresql://.");
else {
  if (!/sslmode=(require|verify-ca|verify-full)/.test(db.search) && !["localhost", "127.0.0.1"].includes(db.hostname)) warn("DATABASE_URL", "sem sslmode=require: a conexão com o banco gerenciado pode trafegar sem TLS.");
  if (stage === "homologacao" && /prod/i.test(db.pathname + db.hostname)) warn("DATABASE_URL", 'o nome parece de produção — a homologação precisa de um banco próprio.');
}

if (env.TRUST_PROXY === undefined || env.TRUST_PROXY === "") warn("TRUST_PROXY", "vazio: atrás do Caddy, o IP do cliente nos limites antiabuso e na auditoria fica errado.");

// ---------- Proprietário ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!has("PLATFORM_ADMIN_EMAILS")) warn("PLATFORM_ADMIN_EMAILS", "vazio: ninguém acessa o Admin. Preencha após criar a conta do proprietário.");
else if (env.PLATFORM_ADMIN_EMAILS.split(",").some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.trim()))) err("PLATFORM_ADMIN_EMAILS", "contém um e-mail inválido.");
if (!has("PLATFORM_OWNER_USER_ID")) warn("PLATFORM_OWNER_USER_ID", "vazio: o proprietário consome créditos como qualquer usuário até ser preenchido (account show <e-mail>).");
else if (!UUID.test(env.PLATFORM_OWNER_USER_ID)) err("PLATFORM_OWNER_USER_ID", "precisa ser o UUID da conta (account show <e-mail>).");

// ---------- E-mail ----------
if (!has("SMTP_HOST")) err("SMTP_HOST", "sem SMTP ninguém confirma e-mail nem recupera a senha.");
else if (!has("SMTP_FROM")) err("SMTP_FROM", "obrigatório com SMTP.");

// ---------- Integrações ----------
// Em uso = algum SEGREDO da integração preenchido (as URLs vêm preenchidas no modelo e não contam).
// Em uso com variável faltando = erro (a integração ficaria quebrada, não "desligada").
const groups = [
  ["Anthropic (IA)", ["ANTHROPIC_API_KEY"], []],
  ["Google Gemini", ["GEMINI_API_KEY"], []],
  ["ElevenLabs", ["ELEVENLABS_API_KEY"], []],
  ["Manus", ["MANUS_API_KEY"], []],
  ["YouTube Data API", ["YOUTUBE_API_KEY"], []],
  ["YouTube Analytics (OAuth)", ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "TOKEN_ENCRYPTION_KEY"], ["GOOGLE_OAUTH_REDIRECT_URI"]],
  ["Telegram", ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET"], ["TELEGRAM_WEBHOOK_URL"]],
  ["Stripe", ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"], []],
];
const status = [];
const unused = new Set();
for (const [name, secrets, extra] of groups) {
  const keys = [...secrets, ...extra];
  if (!secrets.some(has)) {
    status.push(`ausente      ${name}`);
    for (const k of extra) unused.add(k);
  } else if (keys.every(has)) status.push(`configurada  ${name}`);
  else {
    status.push(`INCOMPLETA   ${name}`);
    err(name, `faltam ${keys.filter((k) => !has(k)).join(", ")}.`);
  }
}
// Valor de exemplo numa URL de integração que não está em uso não importa.
for (let i = errors.length - 1; i >= 0; i--) if ([...unused].some((k) => errors[i].startsWith(`${k}: ainda tem o valor de exemplo`))) errors.splice(i, 1);

if (has("TOKEN_ENCRYPTION_KEY") && Buffer.from(env.TOKEN_ENCRYPTION_KEY, "base64").length !== 32) err("TOKEN_ENCRYPTION_KEY", "precisa ter 32 bytes em base64 (openssl rand -base64 32).");
for (const k of ["GOOGLE_OAUTH_REDIRECT_URI", "TELEGRAM_WEBHOOK_URL"]) {
  if (!has(k) || !origin || unused.has(k)) continue;
  const u = url(env[k]);
  if (!u) err(k, "URL inválida.");
  else if (u.origin !== origin) err(k, "precisa estar no mesmo domínio de APP_PUBLIC_URL.");
}
if (has("GOOGLE_OAUTH_REDIRECT_URI") && url(env.GOOGLE_OAUTH_REDIRECT_URI)?.pathname !== "/api/analytics/oauth/callback") err("GOOGLE_OAUTH_REDIRECT_URI", "o caminho precisa ser /api/analytics/oauth/callback.");
if (has("TELEGRAM_WEBHOOK_URL") && url(env.TELEGRAM_WEBHOOK_URL)?.pathname !== "/api/telegram/webhook") err("TELEGRAM_WEBHOOK_URL", "o caminho precisa ser /api/telegram/webhook.");
if (has("TELEGRAM_BOT_TOKEN") && env.TELEGRAM_MODE && env.TELEGRAM_MODE !== "webhook") err("TELEGRAM_MODE", 'em servidor use "webhook".');
if (has("TELEGRAM_WEBHOOK_SECRET") && !/^[A-Za-z0-9_-]{16,256}$/.test(env.TELEGRAM_WEBHOOK_SECRET)) err("TELEGRAM_WEBHOOK_SECRET", "use 16 a 256 caracteres A-Z a-z 0-9 _ - (openssl rand -hex 32).");
if (has("TELEGRAM_BOT_TOKEN") && !/^\d+:[A-Za-z0-9_-]{30,}$/.test(env.TELEGRAM_BOT_TOKEN)) err("TELEGRAM_BOT_TOKEN", "formato inesperado (esperado <número>:<código> do @BotFather).");

if (has("STRIPE_SECRET_KEY")) {
  const live = /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY);
  const test = /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY);
  if (!live && !test) err("STRIPE_SECRET_KEY", "formato inesperado (sk_test_/sk_live_).");
  if (stage === "homologacao" && live) err("STRIPE_SECRET_KEY", "chave LIVE na homologação: use a de teste (sk_test_). A API também recusa.");
  if (stage === "producao" && test) warn("STRIPE_SECRET_KEY", "chave de TESTE em produção: nenhuma cobrança real será feita.");
}
if (has("STRIPE_WEBHOOK_SECRET") && !env.STRIPE_WEBHOOK_SECRET.startsWith("whsec_")) err("STRIPE_WEBHOOK_SECRET", "formato inesperado (whsec_...).");

// ---------- Acesso da homologação (Caddy) ----------
if (stage === "homologacao") {
  if (!has("HOMOLOG_USER")) err("HOMOLOG_USER", "obrigatório: a homologação fica fechada com usuário e senha.");
  if (!has("HOMOLOG_PASSWORD_HASH")) err("HOMOLOG_PASSWORD_HASH", "obrigatório (caddy hash-password).");
  else if (!/^\$2[aby]\$\d{2}\$.{53}$/.test(env.HOMOLOG_PASSWORD_HASH)) err("HOMOLOG_PASSWORD_HASH", "não parece um hash bcrypt (gere com caddy hash-password; nunca a senha em texto). Use aspas simples no arquivo.");
}

// ---------- Web ----------
if (!has("SUPPORT_EMAIL")) (stage === "producao" ? err : warn)("SUPPORT_EMAIL", "canal de suporte não definido (a central de ajuda diz que ainda não existe).");
if (!has("CLAMAV_HOST")) warn("CLAMAV_HOST", "sem antivírus: os envios passam só pela verificação estrutural.");

// ---------- Resultado ----------
ok.unshift(`${Object.keys(env).length} variáveis lidas de ${file} (etapa: ${stage})`);
console.log(ok.join("\n"));
console.log("\nIntegrações:");
for (const s of status) console.log(`  ${s}`);
if (warnings.length) {
  console.log(`\nAvisos (${warnings.length}):`);
  for (const w of warnings) console.log(`  - ${w}`);
}
if (errors.length) {
  console.log(`\nErros (${errors.length}):`);
  for (const e of errors) console.log(`  - ${e}`);
  console.log("\nResultado: NÃO PRONTO — corrija os erros antes de subir.");
  process.exit(1);
}
console.log("\nResultado: arquivo consistente. Integrações configuradas ainda precisam ser verificadas no servidor (Admin → Integrações / qa:integrations).");
