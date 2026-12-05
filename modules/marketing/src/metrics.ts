import { sql, type SQL } from "drizzle-orm";
import { ELEVEN_STT_MODEL, GEMINI_IMAGE_MODEL, priceOf } from "@seo-master/ai";
import { MKT_COST_LABEL, type MktAvailability, type MktBehaviorDTO, type MktFailure, type MktFeatureUsage, type MktFinancialDTO, type MktFunnel, type MktKpiDTO, type MktMoney, type MktOverviewDTO, type MktPeriodInput, type MktRange, type MktSettings } from "@seo-master/contracts";
import { asSystem, type Database, type Tx } from "@seo-master/db";

/* =====================================================================
 * Indicadores AGREGADOS da plataforma. Somente contagens, somas e taxas
 * sobre workspaces de clientes (kind = 'customer'); nenhum conteúdo de
 * conversas, arquivos ou projetos é lido, e nenhum dado pessoal sai daqui.
 * Datas em UTC.
 * ===================================================================== */

const DAY = 86_400_000;
export const MIN_GROUP = 3;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => ymd(new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY) + 1;

export function resolvePeriod(p: MktPeriodInput, now = new Date()): { period: MktRange; previous: MktRange } {
  const today = ymd(now);
  let from: string, to: string;
  switch (p.preset) {
    case "7d": (from = addDays(today, -6)), (to = today); break;
    case "90d": (from = addDays(today, -89)), (to = today); break;
    case "month": (from = `${today.slice(0, 7)}-01`), (to = today); break;
    case "prev_month": {
      const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      (from = ymd(first)), (to = addDays(`${today.slice(0, 7)}-01`, -1));
      break;
    }
    case "custom": (from = p.from!), (to = p.to! > today ? today : p.to!); break;
    default: (from = addDays(today, -29)), (to = today);
  }
  const len = daysBetween(from, to);
  return { period: { from, to }, previous: { from: addDays(from, -len), to: addDays(from, -1) } };
}

/** Fontes de atividade e de uso por funcionalidade (tabela, coluna do usuário). */
type Source = { table: string; user: string | null };
export const FEATURES: { module: string; label: string; sources: Source[] }[] = [
  { module: "ideas", label: "Idea Studio", sources: [{ table: "ideas", user: "created_by" }] },
  { module: "projects", label: "Projetos", sources: [{ table: "projects", user: "created_by" }] },
  { module: "conversations", label: "Conversas com agentes (AI Workspace)", sources: [{ table: "agent_conversations", user: "created_by" }] },
  { module: "sigma", label: "Sigma Agent", sources: [{ table: "sigma_messages", user: "created_by" }, { table: "execution_plans", user: "created_by" }] },
  { module: "marketplace", label: "Marketplace (agentes contratados)", sources: [{ table: "agent_hires", user: null }] },
  { module: "studio", label: "AI Agent Studio", sources: [{ table: "custom_agents", user: "created_by" }] },
  { module: "workflows", label: "Workflows", sources: [{ table: "workflow_runs", user: "created_by" }] },
  { module: "teams", label: "Equipes de agentes", sources: [{ table: "agent_teams", user: "created_by" }] },
  { module: "shorts", label: "Shorts Architect", sources: [{ table: "shorts_projects", user: "created_by" }, { table: "shorts_jobs", user: "created_by" }] },
  { module: "channels", label: "Channel Architect", sources: [{ table: "channel_sessions", user: "created_by" }] },
  { module: "visual", label: "Visual Studio", sources: [{ table: "visual_assets", user: "created_by" }, { table: "visual_videos", user: "created_by" }] },
  { module: "voice", label: "Voiceover Architect", sources: [{ table: "voice_projects", user: "created_by" }, { table: "voice_takes", user: "created_by" }] },
  { module: "knowledge", label: "Knowledge Studio", sources: [{ table: "kb_sources", user: "created_by" }, { table: "kb_queries", user: "user_id" }] },
  { module: "spyseo", label: "SpySEO", sources: [{ table: "spy_channels", user: "created_by" }, { table: "spy_reports", user: "created_by" }] },
  { module: "analytics", label: "YouTube Analytics", sources: [{ table: "yta_reports", user: "created_by" }, { table: "yta_jobs", user: "created_by" }] },
  { module: "tasks", label: "Workspace (tarefas e agenda)", sources: [{ table: "work_tasks", user: "created_by" }, { table: "work_events", user: "created_by" }] },
  { module: "editorial", label: "Calendário editorial", sources: [{ table: "editorial_items", user: "created_by" }] },
  { module: "telegram", label: "Telegram AI", sources: [{ table: "telegram_messages", user: "user_id" }] },
];
const ACTIVITY: Source[] = [...FEATURES.flatMap((f) => f.sources).filter((s) => s.user), { table: "usage_events", user: "user_id" }];

const JOBS: { module: string; label: string; table: string }[] = [
  { module: "shorts", label: "Shorts Architect (processamento)", table: "shorts_jobs" },
  { module: "visual", label: "Visual Studio (gerações e renderizações)", table: "visual_jobs" },
  { module: "voice", label: "Voiceover Architect (narrações)", table: "voice_jobs" },
  { module: "knowledge", label: "Knowledge Studio (processamento de fontes)", table: "kb_jobs" },
  { module: "spyseo", label: "SpySEO (coletas)", table: "spy_jobs" },
  { module: "analytics", label: "YouTube Analytics (sincronizações)", table: "yta_jobs" },
];

const raw = (s: string) => sql.raw(s);
const ts = (d: string) => sql`${`${d}T00:00:00Z`}::timestamptz`;
const end = (d: string) => ts(addDays(d, 1));
const customer = (alias: string) => sql`${raw(alias)}.workspace_id in (select id from workspaces where kind = 'customer')`;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const pct = (a: number | null, b: number | null) => (a === null || b === null || b === 0 ? null : ((a - b) / b) * 100);

/** Eventos de atividade (usuário, workspace, momento) de todas as fontes. */
const activityUnion = () => sql.join(ACTIVITY.map((s) => sql`select ${raw(s.user!)} as user_id, workspace_id, created_at from ${raw(s.table)} where ${raw(s.user!)} is not null`), sql` union all `);

export function aiCategory(model: string): "text" | "image" | "audio" {
  if (model.startsWith("eleven_") || model === ELEVEN_STT_MODEL) return "audio";
  if (model === GEMINI_IMAGE_MODEL.id || model.includes("image")) return "image";
  return "text";
}
/** Custo de uma linha de uso pelo preço de tabela do provedor (US$). */
export const usdOf = (model: string, inputTokens: number, outputTokens: number) => {
  const p = priceOf(model);
  return (inputTokens / 1e6) * p.inputPerM + (outputTokens / 1e6) * p.outputPerM;
};

const UNAVAILABLE_PAYMENTS = "Sem integração de pagamentos e assinaturas: o SEO Master ainda não registra cobranças nem mudanças de plano.";

export class Metrics {
  constructor(private readonly db: Database) {}

  private async q<T = Record<string, unknown>>(tx: Tx, query: SQL): Promise<T[]> {
    return ((await tx.execute(query)) as unknown as { rows: T[] }).rows;
  }

  private async counts(tx: Tx, r: MktRange) {
    const [u] = await this.q(tx, sql`select
        (select count(*) from users where created_at < ${end(r.to)}) as total,
        (select count(*) from users where created_at >= ${ts(r.from)} and created_at < ${end(r.to)}) as new_users,
        (select count(distinct a.user_id) from (${activityUnion()}) a where ${customer("a")} and a.created_at >= ${ts(r.from)} and a.created_at < ${end(r.to)}) as active`);
    return { total: num(u!.total), newUsers: num(u!.new_users), active: num(u!.active) };
  }

  private async retention(tx: Tx, cur: MktRange, prev: MktRange) {
    const [r] = await this.q(tx, sql`with a as (select distinct user_id, created_at from (${activityUnion()}) x where ${customer("x")}),
        p as (select distinct user_id from a where created_at >= ${ts(prev.from)} and created_at < ${end(prev.to)}),
        c as (select distinct user_id from a where created_at >= ${ts(cur.from)} and created_at < ${end(cur.to)})
      select (select count(*) from p) as base, (select count(*) from p where user_id in (select user_id from c)) as kept`);
    const base = num(r!.base);
    return { base, kept: num(r!.kept), rate: base ? (num(r!.kept) / base) * 100 : null };
  }

  private async plans(tx: Tx) {
    return (await this.q<{ plan: string; n: unknown }>(tx, sql`select plan, count(*) as n from workspaces where kind = 'customer' group by plan`)).map((r) => ({ plan: r.plan, n: num(r.n) }));
  }

  private async aiUsage(tx: Tx, r: MktRange, opts: { internal?: boolean } = {}) {
    const rows = await this.q<{ model: string; provider: string; plan: string; kind: string; inp: unknown; outp: unknown; calls: unknown; credits: unknown }>(
      tx,
      sql`select u.model, u.provider, w.plan, w.kind, sum(u.input_tokens) as inp, sum(u.output_tokens) as outp, count(*) as calls, sum(u.credits) as credits
          from usage_events u join workspaces w on w.id = u.workspace_id
          where u.created_at >= ${ts(r.from)} and u.created_at < ${end(r.to)} ${opts.internal === false ? sql`and w.kind = 'customer'` : sql``}
          group by u.model, u.provider, w.plan, w.kind`,
    );
    return rows.map((x) => ({ model: x.model, provider: x.provider, plan: x.plan, internal: x.kind !== "customer", calls: num(x.calls), credits: num(x.credits), usd: usdOf(x.model, num(x.inp), num(x.outp)) }));
  }

  private async daily(tx: Tx, r: MktRange) {
    const rows = await this.q<{ d: string; kind: string; v: unknown }>(
      tx,
      sql`select to_char(date_trunc('day', created_at at time zone 'UTC'), 'YYYY-MM-DD') as d, 'new' as kind, count(*) as v from users where created_at >= ${ts(r.from)} and created_at < ${end(r.to)} group by 1
          union all
          select to_char(date_trunc('day', a.created_at at time zone 'UTC'), 'YYYY-MM-DD'), 'active', count(distinct a.user_id) from (${activityUnion()}) a where ${customer("a")} and a.created_at >= ${ts(r.from)} and a.created_at < ${end(r.to)} group by 1`,
    );
    const usage = await this.q<{ d: string; model: string; inp: unknown; outp: unknown }>(
      tx,
      sql`select to_char(date_trunc('day', created_at at time zone 'UTC'), 'YYYY-MM-DD') as d, model, sum(input_tokens) as inp, sum(output_tokens) as outp from usage_events where created_at >= ${ts(r.from)} and created_at < ${end(r.to)} group by 1, 2`,
    );
    const days: string[] = [];
    for (let d = r.from; d <= r.to; d = addDays(d, 1)) days.push(d);
    const pick = (k: string) => days.map((d) => ({ date: d, value: num(rows.find((x) => x.d === d && x.kind === k)?.v) }));
    const cost = days.map((d) => ({ date: d, value: Math.round(usage.filter((u) => u.d === d).reduce((s, u) => s + usdOf(u.model, num(u.inp), num(u.outp)), 0) * 10000) / 10000 }));
    return { newUsers: pick("new"), active: pick("active"), aiUsd: cost };
  }

  /** Custos informados, rateados pelos dias de sobreposição com o período. */
  private async manualCosts(tx: Tx, r: MktRange) {
    const rows = await this.q<{ category: string; amount_cents: unknown; period_start: string; period_end: string }>(
      tx,
      sql`select category, amount_cents, period_start, period_end from mkt_costs where deleted_at is null and period_start <= ${r.to} and period_end >= ${r.from}`,
    );
    const by = new Map<string, number>();
    for (const c of rows) {
      const s = c.period_start > r.from ? c.period_start : r.from, e = c.period_end < r.to ? c.period_end : r.to;
      const share = daysBetween(s, e) / daysBetween(c.period_start, c.period_end);
      by.set(c.category, (by.get(c.category) ?? 0) + (num(c.amount_cents) / 100) * share);
    }
    return { any: rows.length > 0, by };
  }

  private money(usd: number, s: MktSettings): MktMoney {
    return { usd: Math.round(usd * 10000) / 10000, converted: s.currency === "USD" ? usd : s.usdRate ? usd * s.usdRate : null };
  }

  async overview(input: MktPeriodInput, s: MktSettings, now = new Date()): Promise<MktOverviewDTO> {
    const { period, previous } = resolvePeriod(input, now);
    return asSystem(this.db, async (tx) => {
      const cur = await this.counts(tx, period), prev = await this.counts(tx, previous);
      const ret = await this.retention(tx, period, previous);
      const prevRet = await this.retention(tx, previous, resolvePeriod({ preset: "custom", from: addDays(previous.from, -daysBetween(previous.from, previous.to)), to: addDays(previous.from, -1) }, now).period);
      const plans = await this.plans(tx);
      const free = plans.filter((p) => p.plan === "free").reduce((a, p) => a + p.n, 0);
      const paid = plans.filter((p) => p.plan !== "free").reduce((a, p) => a + p.n, 0);
      const ai = await this.aiUsage(tx, period), aiPrev = await this.aiUsage(tx, previous);
      const aiUsd = ai.reduce((a, x) => a + x.usd, 0), aiPrevUsd = aiPrev.reduce((a, x) => a + x.usd, 0);
      const manual = await this.manualCosts(tx, period), manualPrev = await this.manualCosts(tx, previous);
      const series = await this.daily(tx, period);
      const [camp] = await this.q(tx, sql`select (select count(distinct campaign_id) from mkt_campaign_results where date >= ${period.from} and date <= ${period.to}) as cur, (select count(distinct campaign_id) from mkt_campaign_results where date >= ${previous.from} and date <= ${previous.to}) as prev, (select count(*) from mkt_campaign_results where date >= ${period.from} and date <= ${period.to}) as results`);

      const ok: MktAvailability = { status: "available", reason: null };
      const unavailable = (reason: string): MktAvailability => ({ status: "unavailable", reason });
      const kpi = (k: Omit<MktKpiDTO, "deltaPct" | "series"> & { series?: MktKpiDTO["series"] }): MktKpiDTO => ({ ...k, deltaPct: k.availability.status === "unavailable" ? null : pct(k.value, k.previous), series: k.series ?? null });
      const conv = (usd: number) => this.money(usd, s).converted;
      const manualTotal = (m: typeof manual) => [...m.by.values()].reduce((a, b) => a + b, 0);
      const opCur = manual.any ? manualTotal(manual) + (conv(aiUsd) ?? 0) : null;
      const opPrev = manualPrev.any ? manualTotal(manualPrev) + (conv(aiPrevUsd) ?? 0) : null;
      const opAvailability: MktAvailability = !manual.any
        ? unavailable("Nenhum custo de infraestrutura ou ferramenta foi informado para o período (Configurações → Custos). Os custos de IA aparecem no indicador ao lado.")
        : s.currency === "BRL" && !s.usdRate
          ? { status: "partial", reason: "Sem cotação do dólar nas Configurações: os custos de IA (em US$) não entram no total." }
          : ok;

      const kpis: MktKpiDTO[] = [
        kpi({ key: "totalUsers", label: "Usuários cadastrados", unit: "count", value: cur.total, previous: prev.total, availability: ok, source: "Cadastro de usuários", note: "Total ao fim do período." }),
        kpi({ key: "newUsers", label: "Novos usuários", unit: "count", value: cur.newUsers, previous: prev.newUsers, availability: ok, source: "Cadastro de usuários", note: null, series: series.newUsers }),
        kpi({ key: "activeUsers", label: "Usuários ativos", unit: "count", value: cur.active, previous: prev.active, availability: ok, source: "Atividade registrada nos módulos", note: "Usuários com pelo menos uma ação registrada (criação, envio, consulta ou uso de IA) no período.", series: series.active }),
        kpi({ key: "freeSubscriptions", label: "Assinaturas gratuitas", unit: "count", value: free, previous: null, availability: { status: "partial", reason: "Situação atual: não há histórico de planos para comparar períodos." }, source: "Plano dos workspaces", note: "Workspaces de clientes no plano Gratuito." }),
        kpi({ key: "paidSubscriptions", label: "Assinaturas pagas", unit: "count", value: paid, previous: null, availability: { status: "partial", reason: "Plano atribuído ao workspace; sem pagamentos integrados, não é possível confirmar que estão pagando." }, source: "Plano dos workspaces", note: null }),
        kpi({ key: "newSubscriptions", label: "Novas assinaturas", unit: "count", value: null, previous: null, availability: unavailable(UNAVAILABLE_PAYMENTS), source: "Pagamentos (não integrado)", note: null }),
        kpi({ key: "cancellations", label: "Cancelamentos", unit: "count", value: null, previous: null, availability: unavailable(UNAVAILABLE_PAYMENTS), source: "Pagamentos (não integrado)", note: null }),
        kpi({ key: "mrr", label: "Receita recorrente (MRR)", unit: "money", value: null, previous: null, availability: unavailable(UNAVAILABLE_PAYMENTS), source: "Pagamentos (não integrado)", note: null }),
        kpi({ key: "revenue", label: "Receita total", unit: "money", value: null, previous: null, availability: unavailable(UNAVAILABLE_PAYMENTS), source: "Pagamentos (não integrado)", note: null }),
        kpi({ key: "conversion", label: "Taxa de conversão", unit: "percent", value: null, previous: null, availability: unavailable("Exige o histórico de assinaturas (de gratuito para pago), que depende da integração de pagamentos."), source: "Pagamentos (não integrado)", note: null }),
        kpi({ key: "retention", label: "Retenção de usuários", unit: "percent", value: ret.rate, previous: prevRet.rate, availability: ret.base ? ok : unavailable("Nenhum usuário ativo no período anterior para medir quem voltou."), source: "Atividade registrada nos módulos", note: ret.base ? `${ret.kept} de ${ret.base} usuários ativos no período anterior voltaram neste período.` : null }),
        kpi({ key: "campaigns", label: "Campanhas com resultados", unit: "count", value: num(camp!.cur), previous: num(camp!.prev), availability: num(camp!.results) ? ok : unavailable("Nenhum resultado de campanha registrado no período (não há integração com anúncios ou e-mail; os resultados são informados em Campanhas)."), source: "Resultados informados pelo administrador", note: num(camp!.results) ? `${num(camp!.results)} resultado(s) registrado(s).` : null }),
        kpi({ key: "operationalCosts", label: "Custos operacionais", unit: "money", value: opCur, previous: opPrev, availability: opAvailability, source: "Custos informados + custos de IA medidos", note: manual.any ? "Custos informados rateados pelos dias do período." : null }),
        kpi({ key: "aiCosts", label: "Custos com APIs de IA", unit: "usd", value: Math.round(aiUsd * 10000) / 10000, previous: Math.round(aiPrevUsd * 10000) / 10000, availability: ok, source: "Uso medido × preço de tabela dos provedores", note: "Estimativa pelo preço de tabela (US$); a fatura real do provedor pode diferir. Inclui o uso interno do Marketing AI.", series: series.aiUsd }),
      ];
      const dependencies: MktOverviewDTO["dependencies"] = [
        { name: "Pagamentos e assinaturas (ex.: Stripe, Mercado Pago)", status: "missing", affects: ["Assinaturas pagas confirmadas", "Novas assinaturas", "Cancelamentos", "Receita recorrente", "Receita total", "Taxa de conversão", "Receita por plano"], detail: "O SEO Master ainda não cobra nem registra pagamentos. Com a integração, estes indicadores passam a ser calculados a partir das cobranças reais." },
        { name: "Plataformas de anúncios e e-mail", status: "missing", affects: ["Desempenho de campanhas (automático)", "Envio e publicação de campanhas"], detail: "Sem integração, os resultados de campanhas são informados manualmente e nada é enviado ou publicado." },
        ...(!manual.any ? [{ name: "Custos de infraestrutura", status: "partial" as const, affects: ["Custos operacionais", "Margem estimada"], detail: "Informe os custos (servidores, banco, armazenamento, ferramentas) em Configurações." }] : []),
        ...(s.currency === "BRL" && !s.usdRate ? [{ name: "Cotação do dólar", status: "partial" as const, affects: ["Custos de IA em reais", "Margem estimada"], detail: "Os provedores de IA cobram em dólar; informe a cotação em Configurações." }] : []),
      ];
      return { period, previousPeriod: previous, currency: s.currency, kpis, dependencies };
    });
  }

  async behavior(input: MktPeriodInput, now = new Date()): Promise<MktBehaviorDTO> {
    const { period, previous } = resolvePeriod(input, now);
    return asSystem(this.db, async (tx) => {
      const features: MktFeatureUsage[] = [];
      for (const f of FEATURES) {
        const union = sql.join(f.sources.map((s) => sql`select ${s.user ? raw(s.user) : sql`null::uuid`} as user_id, workspace_id, created_at from ${raw(s.table)}`), sql` union all `);
        const [r] = await this.q(tx, sql`select
            count(*) filter (where created_at >= ${ts(period.from)} and created_at < ${end(period.to)}) as ev,
            count(*) filter (where created_at >= ${ts(previous.from)} and created_at < ${end(previous.to)}) as prev,
            count(distinct workspace_id) filter (where created_at >= ${ts(period.from)} and created_at < ${end(period.to)}) as ws,
            count(distinct user_id) filter (where created_at >= ${ts(period.from)} and created_at < ${end(period.to)}) as us
          from (${union}) x where ${customer("x")}`);
        const ws = num(r!.ws);
        features.push({ module: f.module, label: f.label, events: num(r!.ev), previousEvents: num(r!.prev), workspaces: ws, users: num(r!.us), deltaPct: pct(num(r!.ev), num(r!.prev)), smallGroup: ws > 0 && ws < MIN_GROUP });
      }
      features.sort((a, b) => b.workspaces - a.workspaces || b.events - a.events);

      const inP = (col = "created_at") => sql`${raw(col)} >= ${ts(period.from)} and ${raw(col)} < ${end(period.to)}`;
      const one = async (q: SQL) => num((await this.q<{ n: unknown }>(tx, q))[0]?.n);
      const ws = (t: string) => sql`${raw(t)}.workspace_id in (select id from workspaces where kind = 'customer')`;
      const newUsers = await one(sql`select count(*) as n from users where ${inP()}`);
      const activated = await one(sql`select count(distinct a.user_id) as n from (${activityUnion()}) a where ${customer("a")} and a.user_id in (select id from users where ${inP()})`);
      const twoDays = await one(sql`select count(*) as n from (select a.user_id from (${activityUnion()}) a where ${customer("a")} and a.user_id in (select id from users where ${inP()}) group by a.user_id having count(distinct date_trunc('day', a.created_at)) >= 2) z`);
      const funnels: MktFunnel[] = [
        { key: "activation", label: "Ativação de novos usuários", steps: [{ label: "Cadastrados no período", count: newUsers }, { label: "Fizeram ao menos uma ação", count: activated }, { label: "Voltaram em outro dia", count: twoDays }], note: "Mede onde os novos usuários param logo no início." },
        { key: "ideas", label: "Idea Studio", steps: [{ label: "Ideias iniciadas", count: await one(sql`select count(*) as n from ideas where ${ws("ideas")} and ${inP()}`) }, { label: "Briefing confirmado", count: await one(sql`select count(*) as n from ideas where ${ws("ideas")} and ${inP()} and status in ('confirmed','sent_to_sigma')`) }, { label: "Enviadas ao Sigma", count: await one(sql`select count(*) as n from ideas where ${ws("ideas")} and ${inP()} and status = 'sent_to_sigma'`) }], note: "Ideias criadas no período e até onde chegaram." },
        { key: "sigma", label: "Sigma Agent", steps: [{ label: "Planos elaborados", count: await one(sql`select count(*) as n from execution_plans where ${ws("execution_plans")} and ${inP()}`) }, { label: "Planos aprovados", count: await one(sql`select count(*) as n from execution_plans where ${ws("execution_plans")} and ${inP()} and approved_at is not null`) }, { label: "Entregas aceitas", count: await one(sql`select count(*) as n from project_deliveries where ${ws("project_deliveries")} and ${inP()} and status = 'accepted'`) }], note: "Do plano à entrega aceita." },
        { key: "channels", label: "Channel Architect", steps: [{ label: "Assistentes iniciados", count: await one(sql`select count(*) as n from channel_sessions where ${ws("channel_sessions")} and ${inP()}`) }, { label: "Concluídos", count: await one(sql`select count(*) as n from channel_sessions where ${ws("channel_sessions")} and ${inP()} and status = 'completed'`) }], note: "Assistente de criação/reformulação de canal." },
        { key: "shorts", label: "Shorts Architect", steps: [{ label: "Projetos criados", count: await one(sql`select count(*) as n from shorts_projects where ${ws("shorts_projects")} and ${inP()}`) }, { label: "Enviados para revisão", count: await one(sql`select count(*) as n from shorts_projects where ${ws("shorts_projects")} and ${inP()} and status in ('in_review','approved','rejected')`) }, { label: "Aprovados", count: await one(sql`select count(*) as n from shorts_projects where ${ws("shorts_projects")} and ${inP()} and status = 'approved'`) }], note: "Projetos de Shorts criados no período." },
        { key: "telegram", label: "Telegram AI", steps: [{ label: "Códigos gerados", count: await one(sql`select count(*) as n from telegram_link_codes where ${ws("telegram_link_codes")} and ${inP()}`) }, { label: "Contas vinculadas", count: await one(sql`select count(*) as n from telegram_link_codes where ${ws("telegram_link_codes")} and ${inP()} and used_at is not null`) }], note: "Vinculação do bot." },
      ];

      const failures: MktFailure[] = [];
      const runs = await this.q<{ module: string; failed: unknown; total: unknown }>(tx, sql`select module, count(*) filter (where status = 'failed') as failed, count(*) as total from agent_runs where ${ws("agent_runs")} and ${inP()} group by module`);
      const codes = await this.q<{ module: string; code: string; n: unknown }>(tx, sql`select module, coalesce(error_code, 'desconhecido') as code, count(*) as n from agent_runs where ${ws("agent_runs")} and ${inP()} and status = 'failed' group by 1, 2 order by 3 desc`);
      for (const r of runs) failures.push({ module: r.module, label: `Agentes — ${r.module}`, failed: num(r.failed), total: num(r.total), rate: num(r.total) ? (num(r.failed) / num(r.total)) * 100 : null, topErrors: codes.filter((c) => c.module === r.module).slice(0, 3).map((c) => ({ code: c.code, count: num(c.n) })) });
      for (const j of JOBS) {
        const [r] = await this.q(tx, sql`select count(*) filter (where status = 'failed') as failed, count(*) as total from ${raw(j.table)} where ${ws(j.table)} and ${inP()}`);
        if (num(r!.total)) failures.push({ module: j.module, label: j.label, failed: num(r!.failed), total: num(r!.total), rate: (num(r!.failed) / num(r!.total)) * 100, topErrors: [] });
      }
      failures.sort((a, b) => b.failed - a.failed);

      // Coortes semanais (últimas 8 semanas): fração de cada coorte ativa nas 4 semanas seguintes.
      const cohortRows = await this.q<{ cohort: string; users: unknown; w1: unknown; w2: unknown; w3: unknown; w4: unknown }>(
        tx,
        sql`with c as (select id, date_trunc('week', created_at) as wk from users where created_at >= now() - interval '8 weeks'),
            a as (select distinct x.user_id, date_trunc('week', x.created_at) as wk from (${activityUnion()}) x where ${customer("x")})
          select to_char(c.wk, 'YYYY-MM-DD') as cohort, count(*) as users,
            ${sql.join([1, 2, 3, 4].map((w) => sql`case when c.wk + interval '${raw(String(w))} week' > now() then null else count(*) filter (where exists (select 1 from a where a.user_id = c.id and a.wk = c.wk + interval '${raw(String(w))} week')) end as ${raw(`w${w}`)}`), sql`, `)}
          from c group by c.wk order by c.wk`,
      );
      const cohorts = cohortRows.map((r) => ({ cohort: r.cohort, users: num(r.users), weeks: [r.w1, r.w2, r.w3, r.w4].map((v) => (v === null || v === undefined ? null : num(v))) }));
      return {
        period, features, funnels, failures,
        retention: { cohorts, note: "Coortes pela semana de cadastro; cada coluna mostra quantos usuários tiveram atividade na semana seguinte correspondente (vazio = semana ainda não terminou)." },
        privacy: `Somente contagens agregadas de workspaces de clientes. Nenhum conteúdo de conversa, arquivo ou projeto é lido. Grupos com menos de ${MIN_GROUP} workspaces são sinalizados e não são detalhados para o agente.`,
      };
    });
  }

  async financial(input: MktPeriodInput, s: MktSettings, now = new Date()): Promise<MktFinancialDTO> {
    const { period } = resolvePeriod(input, now);
    return asSystem(this.db, async (tx) => {
      const ai = await this.aiUsage(tx, period);
      const customerAi = ai.filter((x) => !x.internal);
      const total = ai.reduce((a, x) => a + x.usd, 0);
      const cats = { text: "Modelos de texto (Claude)", image: "Geração de imagens", audio: "Áudio (voz e transcrição)" } as const;
      const byCategory = (Object.keys(cats) as (keyof typeof cats)[]).map((c) => ({ category: c, label: cats[c], usd: Math.round(ai.filter((x) => aiCategory(x.model) === c).reduce((a, x) => a + x.usd, 0) * 10000) / 10000, calls: ai.filter((x) => aiCategory(x.model) === c).reduce((a, x) => a + x.calls, 0) }));
      const providers = [...new Set(ai.map((x) => x.provider))].map((p) => ({ provider: p, usd: Math.round(ai.filter((x) => x.provider === p).reduce((a, x) => a + x.usd, 0) * 10000) / 10000 }));
      const plans = await this.plans(tx);
      // Planos administrados no banco (Bloco 25); o plano efetivo de cada workspace fica em workspaces.plan.
      const catalog = await this.q<{ slug: string; name: string }>(tx, sql`select slug, name from billing_plans where status <> 'archived' order by sort`);
      const planKeys = [...new Set([...catalog.map((p) => p.slug), ...plans.map((p) => p.plan)])];
      const label = (p: string) => catalog.find((c) => c.slug === p)?.name ?? p;
      const credits = planKeys.map((p) => ({ plan: p, label: label(p), credits: customerAi.filter((x) => x.plan === p).reduce((a, x) => a + x.credits, 0), workspaces: plans.find((x) => x.plan === p)?.n ?? 0 }));
      const manual = await this.manualCosts(tx, period);
      const manualTotal = manual.any ? [...manual.by.values()].reduce((a, b) => a + b, 0) : null;
      const months = daysBetween(period.from, period.to) / 30.4375;
      const planRows: MktFinancialDTO["plans"] = planKeys.map((p) => {
        const n = plans.find((x) => x.plan === p)?.n ?? 0;
        const price = s.planPrices[p] !== undefined ? s.planPrices[p]! / 100 : null;
        const aiCost = this.money(customerAi.filter((x) => x.plan === p).reduce((a, x) => a + x.usd, 0), s);
        const revenueEstimate = p === "free" ? 0 : price !== null ? price * n * months : null;
        const margin = revenueEstimate !== null && aiCost.converted !== null ? revenueEstimate - aiCost.converted : null;
        return {
          plan: p, label: label(p), workspaces: n, listPrice: p === "free" ? 0 : price, revenueEstimate, aiCost, marginEstimate: margin,
          note: p === "free" ? "Plano gratuito: todo o consumo de IA é custo sem receita." : price === null ? "Informe o preço de tabela nas Configurações para estimar a margem." : "Estimativa: preço de tabela × workspaces no plano × meses do período, menos o custo de IA medido. Não é receita confirmada.",
        };
      });
      // Evolução mensal (últimos 6 meses).
      const evolution: MktFinancialDTO["evolution"] = [];
      for (let i = 5; i >= 0; i--) {
        const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 0));
        const r = { from: ymd(first), to: ymd(last) };
        const u = await this.aiUsage(tx, r);
        const m = await this.manualCosts(tx, r);
        evolution.push({ month: r.from.slice(0, 7), aiUsd: Math.round(u.reduce((a, x) => a + x.usd, 0) * 10000) / 10000, operational: m.any ? Math.round([...m.by.values()].reduce((a, b) => a + b, 0) * 100) / 100 : null });
      }
      const imbalances: MktFinancialDTO["imbalances"] = [];
      const freeUsd = customerAi.filter((x) => x.plan === "free").reduce((a, x) => a + x.usd, 0), custUsd = customerAi.reduce((a, x) => a + x.usd, 0);
      if (custUsd > 0 && freeUsd / custUsd >= 0.5) imbalances.push({ severity: "high", text: `${Math.round((freeUsd / custUsd) * 100)}% do custo de IA de clientes no período veio do plano gratuito (sem receita).` });
      for (const p of planRows) if (p.marginEstimate !== null && p.plan !== "free" && p.marginEstimate < 0) imbalances.push({ severity: "high", text: `Margem estimada negativa no plano ${p.label}: o custo de IA medido supera a receita estimada pelo preço de tabela.` });
      const lastTwo = evolution.slice(-2);
      if (lastTwo.length === 2 && lastTwo[0]!.aiUsd > 0 && lastTwo[1]!.aiUsd / lastTwo[0]!.aiUsd >= 1.5) imbalances.push({ severity: "medium", text: `O custo de IA do mês atual (${lastTwo[1]!.month}) já é ${Math.round((lastTwo[1]!.aiUsd / lastTwo[0]!.aiUsd) * 100)}% do mês anterior.` });
      const internal = ai.filter((x) => x.internal).reduce((a, x) => a + x.usd, 0);
      return {
        period, currency: s.currency, usdRate: s.usdRate,
        revenue: { availability: { status: "unavailable", reason: UNAVAILABLE_PAYMENTS }, byPlan: planKeys.map((p) => ({ plan: p, value: null })) },
        aiCosts: { total: this.money(total, s), byCategory, byProvider: providers, internalUsd: Math.round(internal * 10000) / 10000, note: "Calculado com o consumo medido (tokens/caracteres) e o preço de tabela de cada modelo. É uma estimativa do valor faturado pelo provedor." },
        credits: { total: credits.reduce((a, c) => a + c.credits, 0), byPlan: credits },
        videoProcessing: { availability: { status: "unavailable", reason: "Vídeo e áudio são montados no próprio servidor (ffmpeg), sem API paga: o custo está na infraestrutura, que deve ser informada em Custos." } },
        operationalCosts: { availability: manual.any ? { status: "available", reason: null } : { status: "unavailable", reason: "Nenhum custo informado para o período." }, byCategory: [...manual.by.entries()].map(([c, v]) => ({ category: c, label: (MKT_COST_LABEL as Record<string, string>)[c] ?? c, amount: Math.round(v * 100) / 100 })), total: manualTotal === null ? null : Math.round(manualTotal * 100) / 100 },
        plans: planRows, evolution, imbalances,
        disclaimer: "Receitas e margens são ESTIMATIVAS a partir de preços informados; não há pagamentos integrados. Custos de IA são estimados pelo preço de tabela.",
      };
    });
  }
}
