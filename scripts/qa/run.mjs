#!/usr/bin/env node
/**
 * QA do SEO Master (Bloco 33) — pipeline com estágios, relatório, histórico e comparação.
 *
 *   node scripts/qa/run.mjs                      # todos os estágios, exceto UI (E2E) e desempenho
 *   node scripts/qa/run.mjs --e2e=all            # inclui as suítes de interface (Playwright)
 *   node scripts/qa/run.mjs --e2e=navigation,files --perf
 *   node scripts/qa/run.mjs --only=static,types  # estágios escolhidos
 *   node scripts/qa/run.mjs compare <relatorioA> <relatorioB>
 *
 * Ordem: formatação → análise estática → tipos → unitários → integração → UI → segurança →
 * build de produção → integrações externas → desempenho (opcional).
 *
 * Regras: nenhum resultado é inventado. Estágio não executado aparece como "não executado";
 * integração sem credencial aparece como "pendente". Falha crítica encerra com código 1, a
 * menos que exista uma aprovação explícita e válida em qa/waivers.json.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const QA = join(ROOT, "qa");
const args = process.argv.slice(2);
const flag = (n) => args.find((a) => a === `--${n}` || a.startsWith(`--${n}=`))?.split("=")[1] ?? (args.includes(`--${n}`) ? "" : undefined);

if (args[0] === "compare") {
  const [a, b] = [args[1], args[2]].map((p) => JSON.parse(readFileSync(p.endsWith(".json") ? p : join(p, "report.json"), "utf8")));
  console.log(compare(a, b).join("\n"));
  process.exit(0);
}

const SEV = ["Crítico", "Alto", "Médio", "Baixo"];
const sh = (cmd, opts = {}) => {
  const t0 = Date.now();
  const r = spawnSync("bash", ["-lc", cmd], { cwd: opts.cwd ?? ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: { ...process.env, FORCE_COLOR: "0", ...(opts.env ?? {}) }, timeout: opts.timeout ?? 60 * 60_000 });
  return { code: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}`, ms: Date.now() - t0 };
};
const tail = (s, n = 4000) => (s.length > n ? `…${s.slice(-n)}` : s);
const git = (c) => sh(`git ${c}`).out.trim();

const sha = git("rev-parse --short HEAD") || "sem-git";
const dirty = git("status --porcelain").length > 0;
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outDir = join(QA, "reports", `${stamp}-${sha}`);
const work = join(tmpdir(), `qa-${stamp}`);
mkdirSync(outDir, { recursive: true });
mkdirSync(work, { recursive: true });
const logs = join(work, "logs");
mkdirSync(logs, { recursive: true });

const only = flag("only")?.split(",").filter(Boolean);
const want = (id) => !only || only.includes(id);
const stages = [];
const failures = []; // { stage, severity, module, title, detail }

function stage(id, name, severity, fn) {
  if (!want(id)) return stages.push({ id, name, severity, status: "não executado", reason: "fora da seleção (--only)" });
  process.stdout.write(`▶ ${name}… `);
  const t0 = Date.now();
  let res;
  try {
    res = fn();
  } catch (e) {
    res = { status: "falhou", summary: `Erro no executor: ${e.message}` };
  }
  const s = { id, name, severity, durationMs: Date.now() - t0, ...res };
  stages.push(s);
  console.log(`${s.status}${s.summary ? ` — ${s.summary}` : ""}`);
  if (s.status === "falhou" && !(s.failures?.length)) failures.push({ stage: id, severity, module: "plataforma", title: `${name} falhou`, detail: tail(s.log ?? "", 1500) });
  for (const f of s.failures ?? []) failures.push({ stage: id, severity: f.severity ?? severity, ...f });
  return s;
}

/* 1. Formatação: espaços, linhas em branco no fim, marcadores de conflito (git diff --check). */
stage("format", "Formatação", "Baixo", () => {
  // Árvore vazia × diretório de trabalho: cobre o repositório inteiro, inclusive o que não foi commitado.
  const r = sh(`git diff --check $(git hash-object -t tree /dev/null) -- . ':!pnpm-lock.yaml' ':!qa/reports'`);
  const lines = r.out.split("\n").filter((l) => /^\S.*:\d+:/.test(l));
  return { status: lines.length ? "falhou" : "aprovado", summary: `${lines.length} ocorrência(s)`, failures: lines.map((l) => ({ module: l.split("/").slice(0, 2).join("/"), title: "Formatação", detail: l, severity: /conflict/.test(l) ? "Crítico" : "Baixo" })) };
});

/* 2. Análise estática: testes focados/pulados, debugger, segredos no código. */
stage("static", "Análise estática", "Alto", () => {
  const files = git("ls-files").split("\n").filter((f) => /\.(ts|tsx|mjs|cjs|js|json|ya?ml|env\.example)$/.test(f) && !f.startsWith("qa/reports/") && f !== "pnpm-lock.yaml" && !f.startsWith("scripts/qa/"));
  const rules = [
    { re: /\b(it|test|describe)\.only\(/, severity: "Alto", title: "Teste focado (.only) desativa os demais" },
    { re: /\b(it|test|describe)\.skip\(|\bxit\(|\bxdescribe\(/, severity: "Alto", title: "Teste desativado (.skip) sem justificativa" },
    { re: /^\s*debugger;?\s*$/, severity: "Médio", title: "debugger esquecido" },
    { re: /sk-ant-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|sk_live_[0-9A-Za-z]{20,}|-----BEGIN (RSA |EC )?PRIVATE KEY-----|xox[bp]-[0-9A-Za-z-]{20,}|\b\d{8,10}:AA[0-9A-Za-z_-]{33}\b/, severity: "Crítico", title: "Possível credencial no repositório" },
    { re: /^(<<<<<<<|>>>>>>>) /, severity: "Crítico", title: "Marcador de conflito" },
  ];
  const found = [];
  for (const f of files) {
    let text;
    try {
      if (statSync(join(ROOT, f)).size > 2_000_000) continue;
      text = readFileSync(join(ROOT, f), "utf8");
    } catch {
      continue;
    }
    text.split("\n").forEach((line, i) => {
      for (const r of rules) if (r.re.test(line) && !/qa-allow/.test(line)) found.push({ module: f.split("/").slice(0, 2).join("/"), title: r.title, severity: r.severity, detail: `${f}:${i + 1}` });
    });
  }
  return { status: found.length ? "falhou" : "aprovado", summary: `${files.length} arquivos, ${found.length} ocorrência(s)`, failures: found };
});

/* 3. Tipos. */
stage("types", "Verificação de tipos", "Crítico", () => {
  const r = sh("pnpm -s turbo run typecheck --force --output-logs=errors-only");
  writeFileSync(join(logs, "types.log"), r.out);
  const errs = r.out.split("\n").filter((l) => /error TS\d+/.test(l));
  return { status: r.code ? "falhou" : "aprovado", summary: `${errs.length} erro(s) de tipo`, log: tail(r.out), failures: errs.slice(0, 50).map((l) => ({ module: l.match(/@seo-master\/[\w-]+/)?.[0] ?? "plataforma", title: "Erro de tipo", detail: l.trim() })) };
});

/* 4–5. Unitários e integração (vitest em todos os pacotes, com cobertura v8). */
const tests = { files: [], coverage: null };
let testRun = null;
if (want("unit") || want("integration") || want("security")) {
  process.stdout.write("▶ Executando vitest em todos os pacotes… ");
  const t0 = Date.now();
  for (const f of findFiles(".qa-vitest.json")) rmSync(f, { force: true });
  const r = sh("pnpm -s turbo run test --force --concurrency=4 --output-logs=errors-only -- --reporter=default --reporter=json --outputFile.json=.qa-vitest.json --coverage.enabled --coverage.provider=v8 --coverage.reporter=json-summary --coverage.reportsDirectory=.qa-coverage --coverage.include='src/**'");
  writeFileSync(join(logs, "vitest.log"), r.out);
  testRun = { code: r.code, ms: Date.now() - t0, log: r.out };
  const cov = { lines: [0, 0], statements: [0, 0], functions: [0, 0], branches: [0, 0] };
  for (const f of findFiles(".qa-vitest.json")) {
    const pkgDir = f.replace(/\/\.qa-vitest\.json$/, "");
    const pkg = relative(ROOT, pkgDir);
    const j = JSON.parse(readFileSync(f, "utf8"));
    for (const tr of j.testResults ?? []) {
      const src = existsSync(tr.name) ? readFileSync(tr.name, "utf8") : "";
      const kind = /createDb\(|buildApp\(|e2e-server|ffmpeg|spawn\(/.test(src) ? "integration" : "unit";
      const security = /security|isolation|isolamento|qa-sweep|rls|privacy/i.test(tr.name);
      const a = tr.assertionResults ?? [];
      tests.files.push({
        pkg, file: relative(ROOT, tr.name), kind, security,
        passed: a.filter((x) => x.status === "passed").length, failed: a.filter((x) => x.status === "failed").length,
        pending: a.filter((x) => x.status === "pending" || x.status === "skipped" || x.status === "todo").length,
        failedTests: a.filter((x) => x.status === "failed").map((x) => ({ name: x.fullName, message: tail((x.failureMessages ?? []).join("\n"), 800) })),
        error: tr.status === "failed" && !a.some((x) => x.status === "failed") ? tail(tr.message ?? "falha ao carregar o arquivo", 800) : null,
      });
    }
    rmSync(f, { force: true });
    const cs = join(pkgDir, ".qa-coverage", "coverage-summary.json");
    if (existsSync(cs)) {
      const t = JSON.parse(readFileSync(cs, "utf8")).total;
      for (const k of Object.keys(cov)) cov[k] = [cov[k][0] + t[k].covered, cov[k][1] + t[k].total];
    }
    rmSync(join(pkgDir, ".qa-coverage"), { recursive: true, force: true });
  }
  if (cov.lines[1]) tests.coverage = Object.fromEntries(Object.entries(cov).map(([k, [c, t]]) => [k, { covered: c, total: t, pct: Math.round((c / t) * 1000) / 10 }]));
  console.log(`${tests.files.length} arquivos em ${Math.round(testRun.ms / 1000)} s`);
}
const testStage = (kind, name) => () => {
  if (!testRun) return { status: "não executado" };
  const fs = tests.files.filter((f) => (kind === "security" ? f.security : f.kind === kind));
  const sum = (k) => fs.reduce((n, f) => n + f[k], 0);
  const failed = fs.filter((f) => f.failed || f.error);
  const loadFailure = testRun.code !== 0 && !tests.files.some((f) => f.failed || f.error);
  return {
    // Nenhum arquivo coletado nunca conta como aprovado.
    status: failed.length || loadFailure || !tests.files.length ? "falhou" : "aprovado",
    summary: `${fs.length} arquivos · ${sum("passed")} aprovados · ${sum("failed")} falhas · ${sum("pending")} pendentes`,
    counts: { files: fs.length, passed: sum("passed"), failed: sum("failed"), pending: sum("pending") },
    files: fs.map(({ failedTests, ...f }) => f),
    log: loadFailure ? tail(testRun.log) : undefined,
    failures: failed.flatMap((f) => (f.error ? [{ module: f.pkg, title: `${name}: arquivo não executou`, detail: `${f.file}: ${f.error}` }] : f.failedTests.map((t) => ({ module: f.pkg, title: `${name}: ${t.name}`, detail: `${f.file}: ${t.message}` })))),
  };
};
stage("unit", "Testes unitários", "Crítico", testStage("unit", "Unitário"));
stage("integration", "Testes de integração", "Crítico", testStage("integration", "Integração"));

/* 6. Interface (E2E com Playwright contra a API de teste e o build de produção do web). */
const e2eSel = flag("e2e");
stage("ui", "Testes de interface (E2E)", "Crítico", () => {
  if (e2eSel === undefined) return { status: "não executado", summary: "use --e2e=all ou --e2e=suite1,suite2", pendingReason: "não solicitado nesta execução" };
  const all = readdirSync(join(ROOT, "e2e")).filter((f) => f.endsWith(".cjs")).map((f) => f.replace(/\.cjs$/, ""));
  const list = !e2eSel || e2eSel === "all" ? all.filter((s) => s !== "desktop-electron") : e2eSel.split(",");
  const build = sh("pnpm -s --filter @seo-master/web build");
  if (build.code) return { status: "falhou", summary: "build do web falhou", log: tail(build.out) };
  const results = [];
  // --pg=postgres://usuario@host:porta  → cada suíte roda num banco Postgres novo (o mesmo motor da produção),
  // em vez do PGlite embarcado. O banco é criado vazio e removido ao fim da suíte.
  const pg = flag("pg");
  const web = spawn("pnpm", ["exec", "next", "start", "-p", "3100"], { cwd: join(ROOT, "apps/web"), detached: true, stdio: "ignore" });
  try {
    for (const suite of list) {
      const env = suite === "security" || suite === "onboarding" ? { AUTH_MODE: "password" } : {};
      const dbName = pg ? `qa_e2e_${suite.replace(/[^a-z0-9]/gi, "_")}_${process.pid}` : null;
      if (pg) {
        const c = sh(`psql "${pg}/postgres" -v ON_ERROR_STOP=1 -qc 'drop database if exists ${dbName}' -c 'create database ${dbName}'`);
        if (c.code) {
          results.push({ suite, status: "falhou", detail: `não foi possível criar o banco Postgres: ${tail(c.out, 600)}` });
          continue;
        }
        env.DATABASE_URL = `${pg}/${dbName}`;
      }
      const api = spawn("pnpm", ["exec", "tsx", "test/e2e-server.ts"], { cwd: join(ROOT, "apps/api"), detached: true, stdio: "ignore", env: { ...process.env, ...env } });
      try {
        const up = sh(`for i in $(seq 1 90); do curl -s -o /dev/null localhost:4000/api/auth/config && curl -s -o /dev/null localhost:3100 && exit 0; sleep 1; done; exit 1`);
        if (up.code) {
          results.push({ suite, status: "falhou", detail: "servidores de teste não subiram" });
          continue;
        }
        const out = join(work, "e2e", suite);
        mkdirSync(out, { recursive: true });
        const r = sh(`node e2e/${suite}.cjs ${out}`, { timeout: 15 * 60_000 });
        writeFileSync(join(logs, `e2e-${suite}.log`), r.out);
        const steps = r.out.split("\n").filter((l) => /^(ok|FAIL)\s/.test(l));
        results.push({ suite, status: r.code ? "falhou" : "aprovado", steps: steps.length, failedSteps: steps.filter((l) => l.startsWith("FAIL")), detail: r.code ? tail(r.out, 1200) : null });
      } finally {
        kill(api);
        if (pg) {
          sh("sleep 1");
          sh(`psql "${pg}/postgres" -qc 'drop database if exists ${dbName} with (force)'`);
        }
      }
    }
  } finally {
    kill(web);
  }
  const bad = results.filter((r) => r.status !== "aprovado");
  const skipped = all.filter((s) => !list.includes(s));
  return {
    status: bad.length ? "falhou" : "aprovado",
    summary: `${results.length} suítes · ${results.reduce((n, r) => n + (r.steps ?? 0), 0)} etapas · ${bad.length} falha(s) · banco: ${pg ? "Postgres (servidor real)" : "PGlite embarcado"}${skipped.length ? ` · não executadas: ${skipped.join(", ")}` : ""}`,
    suites: results, notRun: skipped, database: pg ? "postgres" : "pglite",
    failures: bad.map((r) => ({ module: `e2e/${r.suite}`, title: `E2E ${r.suite}`, detail: r.detail ?? r.failedSteps?.join("\n") })),
  };
});

/* 7. Segurança: testes de isolamento/permissões/varredura + auditoria de dependências. */
stage("security", "Segurança", "Crítico", () => {
  const t = testStage("security", "Segurança")();
  const audit = sh("pnpm audit --prod --json", { timeout: 120_000 });
  let vulns = null;
  try {
    vulns = JSON.parse(audit.out.slice(audit.out.indexOf("{"))).metadata?.vulnerabilities ?? null;
  } catch {}
  const failures = [...(t.failures ?? [])];
  if (vulns?.critical) failures.push({ module: "dependências", severity: "Crítico", title: `${vulns.critical} vulnerabilidade(s) crítica(s) em dependências de produção`, detail: "pnpm audit --prod" });
  if (vulns?.high) failures.push({ module: "dependências", severity: "Alto", title: `${vulns.high} vulnerabilidade(s) alta(s) em dependências de produção`, detail: "pnpm audit --prod" });
  return {
    status: failures.length ? "falhou" : t.status === "não executado" ? "não executado" : "aprovado",
    summary: `${t.summary ?? "testes não executados"} · auditoria: ${vulns ? Object.entries(vulns).map(([k, v]) => `${k} ${v}`).join(", ") : "indisponível (sem acesso ao registro)"}`,
    counts: t.counts, files: t.files, audit: vulns, failures,
  };
});

/* 8. Build de produção. */
stage("build", "Build de produção", "Crítico", () => {
  const r = sh("pnpm -s turbo run build --output-logs=errors-only");
  writeFileSync(join(logs, "build.log"), r.out);
  return { status: r.code ? "falhou" : "aprovado", summary: r.code ? "falhou" : "todos os pacotes", log: r.code ? tail(r.out) : undefined };
});

/* 9. Integrações externas: verificação oficial real; sem credencial = pendente. */
stage("integrations", "Integrações externas", "Alto", () => {
  const file = join(work, "integrations.json");
  const r = sh(`pnpm -s --filter @seo-master/api qa:integrations ${file}`, { timeout: 180_000 });
  if (!existsSync(file)) return { status: "falhou", summary: "verificador não executou", log: tail(r.out) };
  const j = JSON.parse(readFileSync(file, "utf8"));
  const by = (k) => j.integrations.filter((i) => i.result === k).map((i) => i.id);
  return {
    status: by("falhou").length ? "falhou" : "aprovado",
    summary: `aprovadas: ${by("aprovado").join(", ") || "nenhuma"} · pendentes: ${by("pendente").join(", ") || "nenhuma"}${by("falhou").length ? ` · falharam: ${by("falhou").join(", ")}` : ""}`,
    integrations: j.integrations,
    failures: j.integrations.filter((i) => i.result === "falhou").map((i) => ({ module: `integração:${i.id}`, title: `${i.id} indisponível`, detail: i.error })),
  };
});

/* 10. Desempenho (opcional): benchmark do Bloco 32 comparado à linha de base. */
stage("perf", "Desempenho", "Médio", () => {
  if (flag("perf") === undefined) return { status: "não executado", summary: "use --perf", pendingReason: "não solicitado nesta execução" };
  const file = join(outDir, "perf.json");
  const r = sh(`npx tsx test/perf/bench.ts ${file}`, { cwd: join(ROOT, "apps/api"), timeout: 30 * 60_000 });
  return { status: r.code ? "falhou" : "aprovado", summary: r.code ? "benchmark falhou" : `resultado em ${relative(ROOT, file)} (linha de base: docs/perf/baseline-after.json). Nenhuma capacidade de usuários simultâneos é afirmada.`, log: r.code ? tail(r.out) : undefined };
});

/* Aprovações explícitas (waivers) e problemas conhecidos. */
const waivers = readJson(join(QA, "waivers.json"), { waivers: [] }).waivers;
const today = new Date().toISOString().slice(0, 10);
for (const f of failures) {
  const w = waivers.find((w) => w.stage === f.stage && (!w.match || `${f.title} ${f.detail}`.includes(w.match)) && w.approvedBy && w.reason && (!w.expires || w.expires >= today));
  if (w) f.waiver = { approvedBy: w.approvedBy, reason: w.reason, expires: w.expires ?? null };
}
const known = readJson(join(QA, "issues.json"), { issues: [] }).issues;
const blocking = failures.filter((f) => f.severity === "Crítico" && !f.waiver);
const totals = ["passed", "failed", "pending"].reduce((o, k) => ({ ...o, [k]: tests.files.reduce((n, f) => n + f[k], 0) }), {});
const e2e = stages.find((s) => s.id === "ui");
const report = {
  version: 1,
  generatedAt: new Date().toISOString(),
  commit: sha, dirty, branch: git("rev-parse --abbrev-ref HEAD"),
  node: process.version,
  simulatedAI: "Testes de agentes usam o provedor de IA de teste (FakeProvider/E2E): respostas simuladas, marcadas com provedor/modelo \"fake\". Execuções reais só com credenciais configuradas (ver estágio de integrações).",
  stages,
  totals: { ...totals, files: tests.files.length, e2eSuites: e2e?.suites?.length ?? 0, e2eSteps: e2e?.suites?.reduce((n, s) => n + (s.steps ?? 0), 0) ?? 0 },
  coverage: tests.coverage,
  failures,
  blocking: blocking.length,
  knownIssues: known,
  result: blocking.length ? "bloqueado" : failures.length ? "aprovado com ressalvas" : "aprovado",
};
const prev = lastReport();
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
writeFileSync(join(outDir, "report.md"), markdown(report, prev));
appendFileSync(join(QA, "history.jsonl"), `${JSON.stringify({ at: report.generatedAt, commit: sha, dirty, result: report.result, blocking: report.blocking, totals: report.totals, coverage: report.coverage?.lines?.pct ?? null, stages: Object.fromEntries(stages.map((s) => [s.id, s.status])), report: relative(ROOT, outDir) })}\n`);
rmSync(work, { recursive: true, force: true });
for (const f of failures) console.log(`\n✗ [${f.severity}] ${f.stage} · ${f.module} · ${f.title}${f.waiver ? ` (aprovada por ${f.waiver.approvedBy})` : ""}\n${String(f.detail ?? "").slice(0, 1500)}`);
console.log(`\nResultado: ${report.result} — relatório em ${relative(ROOT, outDir)}/report.md`);
process.exit(blocking.length ? 1 : 0);

/* ───────────── utilitários ───────────── */
function findFiles(name) {
  const out = [];
  for (const top of ["apps", "packages", "modules"]) {
    const base = join(ROOT, top);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base)) if (existsSync(join(base, d, name))) out.push(join(base, d, name));
  }
  return out;
}
function readJson(p, dflt) {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return dflt;
  }
}
function kill(child) {
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {}
  sh("sleep 1");
}
function lastReport() {
  const lines = existsSync(join(QA, "history.jsonl")) ? readFileSync(join(QA, "history.jsonl"), "utf8").trim().split("\n").filter(Boolean) : [];
  for (const l of lines.reverse()) {
    const h = JSON.parse(l);
    const p = join(ROOT, h.report, "report.json");
    if (existsSync(p)) return JSON.parse(readFileSync(p, "utf8"));
  }
  return null;
}
function compare(a, b) {
  const lines = [`Comparação: ${a.commit} (${a.generatedAt.slice(0, 10)}) → ${b.commit} (${b.generatedAt.slice(0, 10)})`, ""];
  lines.push("| Estágio | Antes | Depois |", "|---|---|---|");
  for (const s of b.stages) lines.push(`| ${s.name} | ${a.stages.find((x) => x.id === s.id)?.status ?? "—"} | ${s.status} |`);
  const d = (k) => `${a.totals[k] ?? 0} → ${b.totals[k] ?? 0}`;
  lines.push("", `Testes: aprovados ${d("passed")} · falhas ${d("failed")} · pendentes ${d("pending")} · arquivos ${d("files")}`);
  if (a.coverage && b.coverage) lines.push(`Cobertura de linhas: ${a.coverage.lines.pct}% → ${b.coverage.lines.pct}%`);
  const key = (f) => `${f.stage}|${f.title}`;
  const before = new Set(a.failures.map(key));
  const after = new Set(b.failures.map(key));
  const novos = b.failures.filter((f) => !before.has(key(f)));
  const resolvidos = a.failures.filter((f) => !after.has(key(f)));
  lines.push(`Falhas novas: ${novos.length}${novos.length ? `\n${novos.map((f) => `  - [${f.severity}] ${f.title}`).join("\n")}` : ""}`);
  lines.push(`Falhas resolvidas: ${resolvidos.length}${resolvidos.length ? `\n${resolvidos.map((f) => `  - [${f.severity}] ${f.title}`).join("\n")}` : ""}`);
  return lines;
}
function markdown(r, prev) {
  const L = [];
  L.push(`# Relatório de QA — ${r.generatedAt.slice(0, 16).replace("T", " ")} UTC`, "");
  L.push(`Commit \`${r.commit}\`${r.dirty ? " (com alterações não commitadas)" : ""} · branch \`${r.branch}\` · Node ${r.node}`, "");
  L.push(`**Resultado: ${r.result}** · falhas bloqueantes: ${r.blocking}`, "");
  L.push(`> ${r.simulatedAI}`, "");
  L.push("## Estágios", "", "| # | Estágio | Severidade em falha | Status | Resumo | Duração |", "|---|---|---|---|---|---|");
  r.stages.forEach((s, i) => L.push(`| ${i + 1} | ${s.name} | ${s.severity} | ${s.status} | ${(s.summary ?? s.reason ?? "").replace(/\|/g, "/")} | ${s.durationMs ? `${Math.round(s.durationMs / 1000)} s` : "—"} |`));
  L.push("", "## Totais", "", `- Arquivos de teste (vitest): ${r.totals.files}`, `- Testes aprovados: ${r.totals.passed}`, `- Testes com falha: ${r.totals.failed}`, `- Testes pendentes (pulados/todo): ${r.totals.pending}`, `- Suítes E2E executadas: ${r.totals.e2eSuites} (${r.totals.e2eSteps} etapas)`);
  if (r.coverage) L.push(`- Cobertura (src, v8): linhas ${r.coverage.lines.pct}% · instruções ${r.coverage.statements.pct}% · funções ${r.coverage.functions.pct}% · ramificações ${r.coverage.branches.pct}%`);
  else L.push("- Cobertura: não medida nesta execução");
  L.push("", "## Falhas", "");
  if (!r.failures.length) L.push("Nenhuma.");
  else {
    L.push("| Severidade | Estágio | Módulo | Falha | Aprovação |", "|---|---|---|---|---|");
    for (const f of [...r.failures].sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity))) L.push(`| ${f.severity} | ${f.stage} | ${f.module} | ${String(f.title).replace(/\|/g, "/").slice(0, 160)} | ${f.waiver ? `aprovada por ${f.waiver.approvedBy}: ${f.waiver.reason}` : "—"} |`);
    L.push("", "<details><summary>Detalhes</summary>", "", ...r.failures.map((f) => `### ${f.title}\n\n\`\`\`\n${String(f.detail ?? "").slice(0, 1500)}\n\`\`\``), "</details>");
  }
  const integ = r.stages.find((s) => s.id === "integrations")?.integrations;
  if (integ) {
    L.push("", "## Integrações externas (verificação oficial real)", "", "| Integração | Resultado | Detalhe |", "|---|---|---|");
    for (const i of integ) L.push(`| ${i.id} | ${i.result} | ${String(i.error ?? i.detail).replace(/\|/g, "/").slice(0, 200)} |`);
  }
  const ui = r.stages.find((s) => s.id === "ui");
  if (ui?.suites) {
    L.push("", "## Suítes de interface", "", "| Suíte | Status | Etapas |", "|---|---|---|");
    for (const s of ui.suites) L.push(`| ${s.suite} | ${s.status} | ${s.steps ?? "—"} |`);
  }
  const pend = r.stages.filter((s) => s.status === "não executado");
  L.push("", "## Testes pendentes", "");
  L.push(pend.length ? pend.map((s) => `- ${s.name}: ${s.pendingReason ?? s.reason ?? s.summary ?? "não executado"}`).join("\n") : "Nenhum estágio pendente.");
  if (r.knownIssues.length) {
    L.push("", "## Problemas conhecidos e riscos (qa/issues.json)", "", "| ID | Severidade | Módulo | Status | Descrição |", "|---|---|---|---|---|");
    for (const i of r.knownIssues) L.push(`| ${i.id} | ${i.severity} | ${i.module} | ${i.status} | ${String(i.title).replace(/\|/g, "/")} |`);
  }
  if (prev) L.push("", "## Comparação com a execução anterior", "", ...compare(prev, r));
  return `${L.join("\n")}\n`;
}
