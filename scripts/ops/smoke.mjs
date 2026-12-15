#!/usr/bin/env node
/**
 * Teste rápido DEPOIS de subir um ambiente (homologação ou produção). Só faz leituras e chamadas
 * sem efeito: nenhuma conta é criada e nada é gravado.
 *
 *   SMOKE_USER=equipe SMOKE_PASSWORD='…' node scripts/ops/smoke.mjs https://homolog.seudominio.com --stage=homologacao
 *   node scripts/ops/smoke.mjs https://app.seudominio.com --stage=producao
 *
 * A senha da homologação vem do ambiente (nunca por argumento, para não ficar no histórico do shell)
 * e não é impressa. Falha em qualquer verificação encerra com código 1.
 */
const args = process.argv.slice(2);
const base = (args.find((a) => !a.startsWith("--")) ?? "").replace(/\/+$/, "");
const stage = (args.find((a) => a.startsWith("--stage=")) ?? "").slice(8);
if (!/^https?:\/\//.test(base) || !["homologacao", "producao"].includes(stage)) {
  console.error("Uso: node scripts/ops/smoke.mjs <url base> --stage=homologacao|producao  (SMOKE_USER/SMOKE_PASSWORD para a homologação)");
  process.exit(2);
}
const user = process.env.SMOKE_USER ?? "";
const pass = process.env.SMOKE_PASSWORD ?? "";
const auth = user && pass ? { authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}` } : {};
if (stage === "homologacao" && !user) {
  console.error("Defina SMOKE_USER e SMOKE_PASSWORD (acesso da homologação).");
  process.exit(2);
}

const results = [];
const check = (name, pass, detail = "") => results.push({ name, pass, detail });

async function req(path, { method = "GET", headers = {}, body, redirect = "manual" } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetch(base + path, { method, headers, body, redirect, signal: ctrl.signal });
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: r.status, headers: r.headers, text, json };
  } catch (e) {
    return { status: 0, headers: new Headers(), text: "", json: null, error: e.cause?.code ?? e.name };
  } finally {
    clearTimeout(t);
  }
}
const basicChallenge = (r) => r.status === 401 && /^basic/i.test(r.headers.get("www-authenticate") ?? "");

// 1. Saúde e prontidão (abertas também na homologação, para o monitor externo).
const health = await req("/api/health");
check("/api/health responde 200", health.status === 200 && health.json?.status === "ok", health.error ?? `HTTP ${health.status}`);
check("/api/health sem cache", (health.headers.get("cache-control") ?? "").includes("no-store"));
if (stage === "homologacao") check("API em modo homologação (DEPLOY_STAGE)", health.json?.stage === "homologacao", "faixa de ambiente de teste e bloqueio de chave live do Stripe");
else check("API sem marca de homologação", !health.json?.stage, health.json?.stage ? `stage=${health.json.stage}` : "");

const ready = await req("/api/ready");
check("/api/ready responde 200 (banco e armazenamento)", ready.status === 200 && ready.json?.status === "ready", ready.json ? JSON.stringify(ready.json.checks ?? ready.json) : ready.error ?? `HTTP ${ready.status}`);
check("banco em uso é Postgres", ready.json?.database === "postgres", `database=${ready.json?.database ?? "?"}`);

// 2. Acesso fechado (homologação) e páginas públicas.
if (stage === "homologacao") {
  const anon = await req("/entrar");
  check("homologação pede usuário e senha (HTTP Basic)", basicChallenge(anon), `HTTP ${anon.status}`);
  check("homologação marcada como noindex", /noindex/i.test(anon.headers.get("x-robots-tag") ?? "") || /noindex/i.test(health.headers.get("x-robots-tag") ?? ""));
  const wrong = await req("/entrar", { headers: { authorization: `Basic ${Buffer.from(`${user}:senha-errada-${Date.now()}`).toString("base64")}` } });
  check("senha errada é recusada", basicChallenge(wrong), `HTTP ${wrong.status}`);
}
for (const p of ["/bem-vindo", "/entrar", "/cadastro", "/termos", "/privacidade", "/ajuda"]) {
  const r = await req(p, { headers: auth });
  check(`página ${p} responde 200`, r.status === 200, r.error ?? `HTTP ${r.status}`);
}

// 3. API: sem sessão = 401 da própria API (não do proxy); cabeçalhos de segurança.
const session = await req("/api/nav/onboarding", { headers: auth });
check("rota protegida sem sessão → 401 da API", session.status === 401 && !basicChallenge(session), `HTTP ${session.status}`);
check("X-Content-Type-Options: nosniff", (session.headers.get("x-content-type-options") ?? "").toLowerCase() === "nosniff");
check("X-Frame-Options presente", Boolean(session.headers.get("x-frame-options")));
if (base.startsWith("https://")) check("HSTS (Strict-Transport-Security)", Boolean(session.headers.get("strict-transport-security")));

// 4. Webhooks alcançáveis por serviços externos sem a senha da homologação, e recusando quem não assina.
const tg = await req("/api/telegram/webhook", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
check("webhook do Telegram fora da senha e recusa chamada sem segredo", !basicChallenge(tg) && [401, 403, 404, 503].includes(tg.status), `HTTP ${tg.status}`);
const st = await req("/api/plans/webhook/stripe", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
check("webhook do Stripe fora da senha e recusa chamada sem assinatura", !basicChallenge(st) && st.status >= 400 && st.status < 500, `HTTP ${st.status}`);

// 5. HTTPS: http:// redireciona.
if (base.startsWith("https://")) {
  const http = await fetch(base.replace(/^https:/, "http:") + "/api/health", { redirect: "manual" }).catch(() => null);
  check("http:// redireciona para https://", Boolean(http && [301, 302, 307, 308].includes(http.status) && (http.headers.get("location") ?? "").startsWith("https://")), http ? `HTTP ${http.status}` : "sem resposta");
}

let failed = 0;
for (const r of results) {
  if (!r.pass) failed++;
  console.log(`${r.pass ? "ok   " : "FALHA"}  ${r.name}${r.detail ? `  (${r.detail})` : ""}`);
}
console.log(`\n${results.length - failed}/${results.length} verificações aprovadas em ${base} (etapa: ${stage}).`);
process.exit(failed ? 1 : 0);
