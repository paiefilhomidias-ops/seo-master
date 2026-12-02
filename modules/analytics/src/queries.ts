import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import {
  CONTENT_LABEL, FILTER_TYPE, KPIS, SOURCES,
  type Availability, type ContentFilter, type DailyMetrics, type DashboardDTO, type DashboardQuery, type KpiDTO, type PeriodInput, type Range,
} from "@seo-master/contracts";
import { ytaDaily, ytaReachDaily, ytaSnapshots, ytaVideos, type Tx } from "@seo-master/db";
import { sha256 } from "./crypto";
import { addDays, byMonth, daysBetween, delta, eachDay, isoDay, median, reachTotals, resolvePeriod, subscriberCurve, subscriberMilestones, weekOf } from "./periods";
import { AnalyticsError, rowsOf, type Actor, type AnalyticsService, type ConnRow } from "./service";

const H = 3_600_000;
const TOTAL_METRICS = ["views", "engagedViews", "estimatedMinutesWatched", "averageViewDuration", "averageViewPercentage", "subscribersGained", "subscribersLost", "likes", "comments", "shares"];
const VIDEO_METRICS = [...TOTAL_METRICS];
type Totals = Record<string, number | null> & { _rows: number; _approx?: number; _local?: number };
const ADDITIVE = new Set(["views", "engagedViews", "estimatedMinutesWatched", "subscribersGained", "subscribersLost", "likes", "comments", "shares", "estimatedRevenue"]);

/** Combina linhas (lotes de vídeos ou dias): soma o que é aditivo; médias ponderadas pelas visualizações. */
function combine(rows: Record<string, string | number>[], metrics: string[]): Totals {
  const out: Totals = { _rows: rows.length };
  const views = rows.reduce((s, r) => s + Number(r.views ?? 0), 0);
  for (const m of metrics) {
    if (!rows.length) out[m] = ADDITIVE.has(m) ? 0 : null;
    else if (ADDITIVE.has(m)) out[m] = rows.reduce((s, r) => s + Number(r[m] ?? 0), 0);
    else out[m] = views ? rows.reduce((s, r) => s + Number(r[m] ?? 0) * Number(r.views ?? 0), 0) / views : null;
  }
  return out;
}

export class AnalyticsQueries {
  constructor(private readonly s: AnalyticsService) {}
  private tx<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.s.tx(a, fn);
  }
  private revenueOn(c: ConnRow) {
    return this.s.revenueAvailability(c).status === "available";
  }
  private ttl(c: ConnRow, r: Range) {
    return c.dataThrough && r.to < addDays(c.dataThrough, -4) ? 7 * 24 * H : 6 * H;
  }

  /** Totais exatos do período, como o YouTube calcula (consulta à Analytics API com cache). */
  async totals(c: ConnRow, r: Range, type: string, videoIds: string[] | null): Promise<Totals> {
    const metrics = [...TOTAL_METRICS, ...(this.revenueOn(c) ? ["estimatedRevenue"] : [])];
    // Canal desconectado (ou aguardando reconexão): usa só o que já foi sincronizado.
    if (c.status !== "active" && !videoIds) {
      const rows = await this.s.tx({ userId: c.connectedBy, workspaceId: c.workspaceId }, (tx) => tx.select().from(ytaDaily).where(and(eq(ytaDaily.connectionId, c.id), eq(ytaDaily.contentType, type), gte(ytaDaily.day, r.from), lte(ytaDaily.day, r.to))));
      return { ...combine(rows.map((x) => x.metrics as Record<string, number>), metrics), _local: 1 };
    }
    const key = `totals:${r.from}:${r.to}:${type}:${videoIds ? sha256(videoIds.join(",")).slice(0, 16) : "-"}:${c.currency}:${metrics.length}`;
    return this.s.cached(c.id, c.workspaceId, key, this.ttl(c, r), async () => {
      const cur = metrics.includes("estimatedRevenue") ? { currency: c.currency } : {};
      if (videoIds) {
        if (!videoIds.length) return combine([], metrics);
        const parts: Record<string, string | number>[] = [];
        for (let i = 0; i < videoIds.length; i += 500) {
          const res = rowsOf(await this.s.query(c, { startDate: r.from, endDate: r.to, metrics, filters: `video==${videoIds.slice(i, i + 500).join(",")}`, ...cur }));
          if (res[0]) parts.push(res[0]);
        }
        return { ...combine(parts, metrics), ...(parts.length > 1 ? { _approx: 1 } : {}) };
      }
      if (type === "ALL") return combine(rowsOf(await this.s.query(c, { startDate: r.from, endDate: r.to, metrics, ...cur })), metrics);
      const rows = rowsOf(await this.s.query(c, { startDate: r.from, endDate: r.to, metrics, dimensions: ["creatorContentType"], ...cur }));
      return combine(rows.filter((x) => x.creatorContentType === type), metrics);
    });
  }

  /** Série diária: dados guardados (sem filtro de vídeo) ou consulta filtrada por vídeos (com cache). */
  async daily(c: ConnRow, r: Range, type: string, videoIds: string[] | null): Promise<Map<string, Partial<DailyMetrics>>> {
    const m = new Map<string, Partial<DailyMetrics>>();
    if (!videoIds) {
      const rows = await this.s.tx({ userId: c.connectedBy, workspaceId: c.workspaceId }, (tx) => tx.select().from(ytaDaily).where(and(eq(ytaDaily.connectionId, c.id), eq(ytaDaily.contentType, type), gte(ytaDaily.day, r.from), lte(ytaDaily.day, r.to))));
      for (const x of rows) m.set(x.day, x.metrics as DailyMetrics);
      return m;
    }
    if (!videoIds.length) return m;
    const metrics = [...TOTAL_METRICS, ...(this.revenueOn(c) ? ["estimatedRevenue"] : [])];
    const rows = await this.s.cached(c.id, c.workspaceId, `daily:${r.from}:${r.to}:${sha256(videoIds.join(",")).slice(0, 16)}:${c.currency}`, this.ttl(c, r), async () => {
      const all: Record<string, string | number>[] = [];
      for (let i = 0; i < videoIds.length; i += 500) all.push(...rowsOf(await this.s.query(c, { startDate: r.from, endDate: r.to, metrics, dimensions: ["day"], sort: "day", filters: `video==${videoIds.slice(i, i + 500).join(",")}`, ...(metrics.includes("estimatedRevenue") ? { currency: c.currency } : {}) })));
      return all;
    });
    const byDay = new Map<string, Record<string, string | number>[]>();
    for (const x of rows) byDay.set(String(x.day), [...(byDay.get(String(x.day)) ?? []), x]);
    for (const [d, xs] of byDay) m.set(d, combine(xs, metrics) as unknown as Partial<DailyMetrics>);
    return m;
  }

  /** Impressões e CTR do período (Reporting API), com cobertura declarada. */
  async reach(tx: Tx, c: ConnRow, r: Range, videoIds: string[] | null) {
    const [cov] = await tx.select({ min: sql<string | null>`min(${ytaReachDaily.day})`, max: sql<string | null>`max(${ytaReachDaily.day})` }).from(ytaReachDaily).where(eq(ytaReachDaily.connectionId, c.id));
    const conds = [eq(ytaReachDaily.connectionId, c.id), gte(ytaReachDaily.day, r.from), lte(ytaReachDaily.day, r.to)];
    if (videoIds) conds.push(videoIds.length ? inArray(ytaReachDaily.youtubeVideoId, videoIds) : sql`false`);
    const rows = await tx.select({ day: ytaReachDaily.day, impressions: ytaReachDaily.impressions, ctr: ytaReachDaily.ctr }).from(ytaReachDaily).where(and(...conds));
    const base = this.s.reachAvailability(c, cov?.min ?? null);
    let availability: Availability = base;
    if (base.status === "available") {
      if (r.to < cov!.min!) availability = { status: "not_covered", reason: `Impressões e CTR só existem a partir de ${cov!.min} (o relatório de alcance do YouTube inclui até 30 dias antes da conexão).` };
      else if (r.from < cov!.min! || r.to > cov!.max!) availability = { status: "partial", reason: `Cobertura parcial: dados de alcance de ${cov!.min} a ${cov!.max}.` };
    }
    const byDay = new Map<string, { impressions: number; ctr: number }[]>();
    for (const x of rows) byDay.set(x.day, [...(byDay.get(x.day) ?? []), { impressions: Number(x.impressions), ctr: Number(x.ctr) }]);
    return { totals: availability.status === "available" || availability.status === "partial" ? reachTotals(rows.map((x) => ({ impressions: Number(x.impressions), ctr: Number(x.ctr) }))) : null, byDay, availability };
  }

  private async videoFilter(tx: Tx, c: ConnRow, q: { content: ContentFilter; videoId?: string; publishedFrom?: string; publishedTo?: string }) {
    if (q.videoId) {
      const [v] = await tx.select({ id: ytaVideos.youtubeVideoId }).from(ytaVideos).where(and(eq(ytaVideos.connectionId, c.id), eq(ytaVideos.youtubeVideoId, q.videoId)));
      if (!v) throw new AnalyticsError("not_found", "Vídeo não encontrado neste canal.");
      return [v.id];
    }
    if (!q.publishedFrom && !q.publishedTo) return null;
    const conds = [eq(ytaVideos.connectionId, c.id)];
    if (q.publishedFrom) conds.push(gte(ytaVideos.publishedAt, new Date(`${q.publishedFrom}T00:00:00Z`)));
    if (q.publishedTo) conds.push(lte(ytaVideos.publishedAt, new Date(`${q.publishedTo}T23:59:59Z`)));
    if (q.content !== "all") conds.push(eq(ytaVideos.contentType, FILTER_TYPE[q.content]));
    return (await tx.select({ id: ytaVideos.youtubeVideoId }).from(ytaVideos).where(and(...conds))).map((x) => x.id);
  }

  /* ---------------- Painel ---------------- */

  async dashboard(a: Actor, id: string, q: DashboardQuery): Promise<DashboardDTO> {
    const c = await this.tx(a, (tx) => this.s.load(tx, a, id));
    const { current, previous } = resolvePeriod(q.period, c.dataThrough);
    const type = FILTER_TYPE[q.content];
    const videoIds = await this.tx(a, (tx) => this.videoFilter(tx, c, q));
    const notes: string[] = [];
    if (!c.dataThrough) notes.push("A primeira sincronização ainda não terminou: os indicadores aparecem quando o YouTube devolver os dados processados.");
    else notes.push(`Métricas da Analytics API processadas até ${c.dataThrough.split("-").reverse().join("/")} (o YouTube leva de 48 a 72 horas para processar).`);
    if (q.content === "all" || q.content === "shorts") notes.push("Desde 31/03/2025, as visualizações de Shorts contam cada início ou repetição; “Visualizações engajadas” mantém o critério anterior.");
    if (q.content === "all") notes.push("“Canal inteiro” soma Shorts, vídeos e lives como o YouTube informa; duração e retenção médias misturam formatos diferentes — compare por tipo.");
    if (videoIds) notes.push("Com filtro de vídeos, inscrições ganhas e perdidas contam só as feitas na página desses vídeos (regra da API).");
    const [cur, prev] = c.dataThrough ? await Promise.all([this.totals(c, current, type, videoIds), this.totals(c, previous, type, videoIds)]) : [null, null];
    if (cur?._local) notes.push("Canal sem autorização ativa: os números vêm dos dados já sincronizados (somas exatas; duração e retenção médias ponderadas pelas visualizações diárias).");
    if (cur?._approx) notes.push("Muitos vídeos no filtro: duração e retenção médias foram combinadas por lote, ponderadas pelas visualizações.");
    const series = c.dataThrough ? await this.daily(c, current, type, videoIds) : new Map();
    const { rc, rp, snaps } = await this.tx(a, async (tx) => ({
      rc: await this.reach(tx, c, current, videoIds ?? (type === "ALL" ? null : await this.typeIds(tx, c, type))),
      rp: await this.reach(tx, c, previous, videoIds ?? (type === "ALL" ? null : await this.typeIds(tx, c, type))),
      snaps: await tx.select().from(ytaSnapshots).where(eq(ytaSnapshots.connectionId, c.id)).orderBy(asc(ytaSnapshots.takenAt)),
    }));
    const days = eachDay(current);
    const pick = (k: keyof DailyMetrics) => days.map((d) => ({ day: d, value: d > (c.dataThrough ?? "") ? null : (series.get(d)?.[k] as number | undefined) ?? (ADDITIVE.has(k) ? 0 : null) }));
    const rev = this.s.revenueAvailability(c);
    const avail: Availability = c.dataThrough ? { status: "available", reason: null } : { status: "pending", reason: "Aguardando a primeira sincronização." };
    const val = (t: Totals | null, k: string) => (t ? (t[k] ?? null) : null);
    const kpi = (key: string, value: number | null, previousV: number | null, s: { day: string; value: number | null }[], availability: Availability): KpiDTO => {
      const def = KPIS.find((k) => k.key === key)!;
      const shown = availability.status === "available" || availability.status === "partial";
      const d = delta(shown ? value : null, shown ? previousV : null);
      return { key, label: def.label, description: def.description, unit: def.unit, source: def.source, sourceLabel: SOURCES[def.source].label, freshness: SOURCES[def.source].freshness, note: def.note ?? null, value: shown ? value : null, previous: shown ? previousV : null, deltaAbs: d.abs, deltaPct: d.pct, higherIsBetter: def.higherIsBetter, availability, series: shown ? s : [] };
    };
    const lastSnap = snaps.at(-1);
    const subsAvail: Availability = q.content !== "all" || videoIds ? { status: "not_applicable", reason: "O total de inscritos é do canal inteiro; não se divide por tipo ou vídeo." } : lastSnap?.subscribers === null || !lastSnap ? { status: "no_data", reason: "O canal oculta o número de inscritos ou ainda não houve sincronização." } : { status: "available", reason: null };
    const prevSnap = [...snaps].reverse().find((x) => isoDay(new Date(x.takenAt)) <= previous.to);
    const kpis: KpiDTO[] = [
      kpi("views", val(cur, "views"), val(prev, "views"), pick("views"), avail),
      kpi("engagedViews", val(cur, "engagedViews"), val(prev, "engagedViews"), pick("engagedViews"), avail),
      kpi("subscribers", lastSnap?.subscribers ?? null, prevSnap?.subscribers ?? null, snaps.filter((x) => isoDay(new Date(x.takenAt)) >= current.from).map((x) => ({ day: isoDay(new Date(x.takenAt)), value: x.subscribers })), subsAvail),
      kpi("netSubscribers", cur ? (cur.subscribersGained ?? 0) - (cur.subscribersLost ?? 0) : null, prev ? (prev.subscribersGained ?? 0) - (prev.subscribersLost ?? 0) : null, days.map((d) => ({ day: d, value: d > (c.dataThrough ?? "") ? null : (series.get(d)?.subscribersGained ?? 0) - (series.get(d)?.subscribersLost ?? 0) })), avail),
      kpi("estimatedMinutesWatched", val(cur, "estimatedMinutesWatched"), val(prev, "estimatedMinutesWatched"), pick("estimatedMinutesWatched"), avail),
      kpi("impressions", rc.totals?.impressions ?? null, rp.totals?.impressions ?? null, days.map((d) => ({ day: d, value: rc.byDay.has(d) ? reachTotals(rc.byDay.get(d)!).impressions : null })), rc.availability),
      kpi("impressionsCtr", rc.totals?.ctr !== undefined && rc.totals?.ctr !== null ? rc.totals.ctr * 100 : null, rp.totals?.ctr !== undefined && rp.totals?.ctr !== null ? rp.totals.ctr * 100 : null, days.map((d) => { const t = rc.byDay.has(d) ? reachTotals(rc.byDay.get(d)!) : null; return { day: d, value: t?.ctr !== null && t?.ctr !== undefined ? t.ctr * 100 : null }; }), rc.availability),
      kpi("averageViewDuration", val(cur, "averageViewDuration"), val(prev, "averageViewDuration"), pick("averageViewDuration"), avail),
      kpi("averageViewPercentage", val(cur, "averageViewPercentage"), val(prev, "averageViewPercentage"), pick("averageViewPercentage"), avail),
      kpi("estimatedRevenue", val(cur, "estimatedRevenue"), val(prev, "estimatedRevenue"), pick("estimatedRevenue"), rev.status === "available" ? avail : rev),
    ];
    if (rp.availability.status === "not_covered" && rc.totals) {
      const k = kpis.find((x) => x.key === "impressions")!;
      k.note = "Sem dados de alcance no período anterior para comparar.";
    }
    const typeRows = c.dataThrough && !videoIds ? await this.tx(a, (tx) => tx.select().from(ytaDaily).where(and(eq(ytaDaily.connectionId, c.id), gte(ytaDaily.day, current.from), lte(ytaDaily.day, current.to)))) : [];
    const byTypeMap = new Map<string, { views: number; minutes: number }>();
    for (const x of typeRows) {
      if (x.contentType === "ALL") continue;
      const m = x.metrics as DailyMetrics;
      const b = byTypeMap.get(x.contentType) ?? { views: 0, minutes: 0 };
      byTypeMap.set(x.contentType, { views: b.views + m.views, minutes: b.minutes + m.estimatedMinutesWatched });
    }
    return {
      connectionId: c.id, period: current, previousPeriod: previous, dataThrough: c.dataThrough, content: q.content, filtered: Boolean(videoIds), currency: c.currency, kpis, notes,
      byType: [...byTypeMap].map(([t, v]) => ({ type: t, label: CONTENT_LABEL[t] ?? t, ...v })).sort((x, y) => y.views - x.views),
    };
  }
  private async typeIds(tx: Tx, c: ConnRow, type: string) {
    return (await tx.select({ id: ytaVideos.youtubeVideoId }).from(ytaVideos).where(and(eq(ytaVideos.connectionId, c.id), eq(ytaVideos.contentType, type)))).map((x) => x.id);
  }

  /* ---------------- Vídeos ---------------- */

  /** Métricas por vídeo no período (relatório de principais vídeos, até 1.000 linhas) + alcance por vídeo. */
  private async perVideo(c: ConnRow, r: Range) {
    const metrics = [...VIDEO_METRICS, ...(this.revenueOn(c) ? ["estimatedRevenue"] : [])];
    return this.s.cached(c.id, c.workspaceId, `videos:${r.from}:${r.to}:${c.currency}:${metrics.length}`, this.ttl(c, r), async () => {
      const out: Record<string, string | number>[] = [];
      for (let start = 1; start <= 801; start += 200) {
        const rows = rowsOf(await this.s.query(c, { startDate: r.from, endDate: r.to, metrics, dimensions: ["video"], sort: "-views", maxResults: 200, startIndex: start, ...(metrics.includes("estimatedRevenue") ? { currency: c.currency } : {}) }));
        out.push(...rows);
        if (rows.length < 200) break;
      }
      return out;
    });
  }

  async videos(a: Actor, id: string, q: { period: PeriodInput; content: ContentFilter; publishedFrom?: string; publishedTo?: string; search?: string }) {
    const c = await this.tx(a, (tx) => this.s.load(tx, a, id));
    const { current } = resolvePeriod(q.period, c.dataThrough);
    const per = c.dataThrough ? await this.perVideo(c, current) : [];
    const by = new Map(per.map((x) => [String(x.video), x]));
    const { vids, reach } = await this.tx(a, async (tx) => ({
      vids: await tx.select().from(ytaVideos).where(eq(ytaVideos.connectionId, c.id)).orderBy(sql`${ytaVideos.publishedAt} desc nulls last`),
      reach: await this.reach(tx, c, current, null),
    }));
    const reachBy = new Map<string, { impressions: number; ctr: number }[]>();
    const rows = await this.tx(a, (tx) => tx.select({ v: ytaReachDaily.youtubeVideoId, impressions: ytaReachDaily.impressions, ctr: ytaReachDaily.ctr }).from(ytaReachDaily).where(and(eq(ytaReachDaily.connectionId, c.id), gte(ytaReachDaily.day, current.from), lte(ytaReachDaily.day, current.to))));
    for (const x of rows) reachBy.set(x.v, [...(reachBy.get(x.v) ?? []), { impressions: Number(x.impressions), ctr: Number(x.ctr) }]);
    const reachOk = reach.availability.status === "available" || reach.availability.status === "partial";
    const s = q.search?.trim().toLowerCase();
    const list = vids
      .filter((v) => q.content === "all" || v.contentType === FILTER_TYPE[q.content])
      .filter((v) => !q.publishedFrom || (v.publishedAt && isoDay(new Date(v.publishedAt)) >= q.publishedFrom))
      .filter((v) => !q.publishedTo || (v.publishedAt && isoDay(new Date(v.publishedAt)) <= q.publishedTo))
      .filter((v) => !s || v.title.toLowerCase().includes(s))
      .map((v) => {
        const m = by.get(v.youtubeVideoId);
        const rt = reachOk && reachBy.has(v.youtubeVideoId) ? reachTotals(reachBy.get(v.youtubeVideoId)!) : null;
        const n = (k: string) => (m ? Number(m[k] ?? 0) : 0);
        return {
          id: v.youtubeVideoId, title: v.title, publishedAt: v.publishedAt ? new Date(v.publishedAt).toISOString() : null, durationSec: v.durationSec, thumbnailUrl: v.thumbnailUrl, privacyStatus: v.privacyStatus,
          contentType: v.contentType, typeLabel: v.contentType ? CONTENT_LABEL[v.contentType] ?? v.contentType : "Sem classificação",
          period: { views: n("views"), engagedViews: n("engagedViews"), minutes: n("estimatedMinutesWatched"), averageViewDuration: m ? Number(m.averageViewDuration) : null, averageViewPercentage: m ? Number(m.averageViewPercentage) : null, subscribersGained: n("subscribersGained"), likes: n("likes"), comments: n("comments"), shares: n("shares"), revenue: this.revenueOn(c) && m ? Number(m.estimatedRevenue ?? 0) : null, impressions: rt?.impressions ?? null, ctr: rt?.ctr !== null && rt?.ctr !== undefined ? rt.ctr * 100 : null },
          lifetime: { views: v.views, likes: v.likes, comments: v.comments, statsAt: v.statsAt ? new Date(v.statsAt).toISOString() : null },
        };
      });
    return { period: current, dataThrough: c.dataThrough, reach: reach.availability, revenue: this.s.revenueAvailability(c), truncated: per.length >= 1000, videos: list };
  }

  async video(a: Actor, id: string, videoId: string, period: PeriodInput) {
    const c = await this.tx(a, (tx) => this.s.load(tx, a, id));
    const [v] = await this.tx(a, (tx) => tx.select().from(ytaVideos).where(and(eq(ytaVideos.connectionId, c.id), eq(ytaVideos.youtubeVideoId, videoId))));
    if (!v) throw new AnalyticsError("not_found", "Vídeo não encontrado neste canal.");
    const dash = await this.dashboard(a, id, { period, content: "all", videoId });
    const pub = v.publishedAt ? isoDay(new Date(v.publishedAt)) : null;
    const lifeRange: Range | null = pub && c.dataThrough && pub <= c.dataThrough ? { from: pub, to: c.dataThrough } : null;
    const lifetime = lifeRange ? await this.totals(c, lifeRange, "ALL", [videoId]) : null;
    const retention = lifeRange
      ? await this.s.cached(c.id, c.workspaceId, `retention:${videoId}:${lifeRange.to}`, 24 * H, async () => rowsOf(await this.s.query(c, { startDate: lifeRange.from, endDate: lifeRange.to, metrics: ["audienceWatchRatio", "relativeRetentionPerformance"], dimensions: ["elapsedVideoTimeRatio"], filters: `video==${videoId}`, sort: "elapsedVideoTimeRatio" })).map((x) => ({ at: Number(x.elapsedVideoTimeRatio), watchRatio: Number(x.audienceWatchRatio), relative: Number(x.relativeRetentionPerformance) }))).catch(() => null)
      : null;
    return {
      video: { id: v.youtubeVideoId, title: v.title, publishedAt: v.publishedAt ? new Date(v.publishedAt).toISOString() : null, durationSec: v.durationSec, thumbnailUrl: v.thumbnailUrl, privacyStatus: v.privacyStatus, contentType: v.contentType, typeLabel: v.contentType ? CONTENT_LABEL[v.contentType] ?? v.contentType : "Sem classificação", views: v.views, likes: v.likes, comments: v.comments, statsAt: v.statsAt ? new Date(v.statsAt).toISOString() : null },
      dashboard: dash,
      lifetime: lifetime && lifeRange ? { range: lifeRange, views: lifetime.views, engagedViews: lifetime.engagedViews, minutes: lifetime.estimatedMinutesWatched, averageViewDuration: lifetime.averageViewDuration, averageViewPercentage: lifetime.averageViewPercentage, subscribersGained: lifetime.subscribersGained, revenue: lifetime.estimatedRevenue ?? null } : null,
      retention: retention?.length ? retention : null,
      retentionNote: retention === null ? "Curva de retenção indisponível (vídeo sem visualizações processadas ou consulta recusada)." : retention.length ? "audienceWatchRatio: fração das visualizações assistindo cada ponto (pode passar de 1 com repetições). Desempenho relativo: 0–1 contra vídeos de duração parecida no YouTube (0,5 = mediana)." : "Ainda sem dados de retenção para este vídeo.",
    };
  }

  /* ---------------- Shorts ---------------- */

  async shorts(a: Actor, id: string, period: PeriodInput) {
    const c = await this.tx(a, (tx) => this.s.load(tx, a, id));
    const dash = await this.dashboard(a, id, { period, content: "shorts" });
    const list = await this.videos(a, id, { period, content: "shorts" });
    const items = list.videos.map((v) => ({ ...v, engagementPct: v.period.views ? ((v.period.likes + v.period.comments + v.period.shares) / v.period.views) * 100 : null }));
    const { current } = resolvePeriod(period, c.dataThrough);
    // Frequência de publicação × resultado, por semana (relação observada, não causa).
    const daily = await this.daily(c, current, "SHORTS", null);
    const weeks = new Map<string, { published: number; views: number; engagedViews: number; subscribersGained: number }>();
    for (const d of eachDay(current)) {
      const w = weekOf(d);
      const m = daily.get(d);
      const b = weeks.get(w) ?? { published: 0, views: 0, engagedViews: 0, subscribersGained: 0 };
      weeks.set(w, { ...b, views: b.views + (m?.views ?? 0), engagedViews: b.engagedViews + (m?.engagedViews ?? 0), subscribersGained: b.subscribersGained + (m?.subscribersGained ?? 0) });
    }
    for (const v of items) if (v.publishedAt) {
      const w = weekOf(isoDay(new Date(v.publishedAt)));
      const b = weeks.get(w);
      if (b) b.published++;
    }
    return {
      dashboard: dash, shorts: items, reach: list.reach,
      frequency: [...weeks].sort((x, y) => x[0].localeCompare(y[0])).map(([week, v]) => ({ week, ...v })),
      frequencyNote: "Semanas começam na segunda-feira. As visualizações de cada semana incluem Shorts publicados antes; a relação com a frequência é observada, não uma causa.",
      medianViews: median(items.filter((x) => x.period.views > 0).map((x) => x.period.views)),
    };
  }

  /* ---------------- Comparações ---------------- */

  private row(label: string, unit: string, x: number | null, y: number | null) {
    const d = delta(y, x);
    return { label, unit, a: x, b: y, deltaAbs: d.abs, deltaPct: d.pct };
  }
  private metricRows(t1: Totals | null, t2: Totals | null, r1: { impressions: number; ctr: number | null } | null, r2: { impressions: number; ctr: number | null } | null, revenue: boolean) {
    const v = (t: Totals | null, k: string) => (t ? (t[k] ?? null) : null);
    return [
      this.row("Visualizações", "count", v(t1, "views"), v(t2, "views")),
      this.row("Visualizações engajadas", "count", v(t1, "engagedViews"), v(t2, "engagedViews")),
      this.row("Tempo de exibição (minutos)", "minutes", v(t1, "estimatedMinutesWatched"), v(t2, "estimatedMinutesWatched")),
      this.row("Duração média (s)", "seconds", v(t1, "averageViewDuration"), v(t2, "averageViewDuration")),
      this.row("Porcentagem média assistida", "percent", v(t1, "averageViewPercentage"), v(t2, "averageViewPercentage")),
      this.row("Inscritos ganhos", "count", v(t1, "subscribersGained"), v(t2, "subscribersGained")),
      this.row("Inscritos perdidos", "count", v(t1, "subscribersLost"), v(t2, "subscribersLost")),
      this.row("Curtidas", "count", v(t1, "likes"), v(t2, "likes")),
      this.row("Comentários", "count", v(t1, "comments"), v(t2, "comments")),
      this.row("Compartilhamentos", "count", v(t1, "shares"), v(t2, "shares")),
      this.row("Impressões", "count", r1?.impressions ?? null, r2?.impressions ?? null),
      this.row("CTR das impressões (%)", "percent", r1?.ctr != null ? r1.ctr * 100 : null, r2?.ctr != null ? r2.ctr * 100 : null),
      ...(revenue ? [this.row("Receita estimada", "currency", v(t1, "estimatedRevenue"), v(t2, "estimatedRevenue"))] : []),
    ];
  }

  async comparePeriods(a: Actor, id: string, q: { content: ContentFilter; a: Range; b: Range }) {
    const c = await this.tx(a, (tx) => this.s.load(tx, a, id));
    if (!c.dataThrough) throw new AnalyticsError("conflict", "Aguarde a primeira sincronização.");
    const type = FILTER_TYPE[q.content];
    const ids = type === "ALL" ? null : await this.tx(a, (tx) => this.typeIds(tx, c, type));
    const [t1, t2] = await Promise.all([this.totals(c, q.a, type, null), this.totals(c, q.b, type, null)]);
    const [r1, r2] = await this.tx(a, async (tx) => [await this.reach(tx, c, q.a, ids), await this.reach(tx, c, q.b, ids)]);
    return { a: q.a, b: q.b, content: q.content, rows: this.metricRows(t1, t2, r1.totals, r2.totals, this.revenueOn(c)), reach: { a: r1.availability, b: r2.availability }, notes: ["Diferenças: período B em relação ao período A.", ...(daysBetween(q.a.from, q.a.to) !== daysBetween(q.b.from, q.b.to) ? ["Os períodos têm tamanhos diferentes: compare totais com cuidado."] : [])] };
  }

  /**
   * Compara vídeos do MESMO tipo (vídeos com vídeos, Shorts com Shorts) numa janela justa:
   * os primeiros N dias depois da publicação de cada um, ou o mesmo período para todos.
   */
  async compareVideos(a: Actor, id: string, q: { videoIds: string[]; window: "first7" | "first28" | "period"; period: PeriodInput }) {
    const c = await this.tx(a, (tx) => this.s.load(tx, a, id));
    if (!c.dataThrough) throw new AnalyticsError("conflict", "Aguarde a primeira sincronização.");
    const vids = await this.tx(a, (tx) => tx.select().from(ytaVideos).where(and(eq(ytaVideos.connectionId, c.id), inArray(ytaVideos.youtubeVideoId, q.videoIds))));
    if (vids.length !== q.videoIds.length) throw new AnalyticsError("not_found", "Vídeo não encontrado neste canal.");
    const types = new Set(vids.map((v) => v.contentType));
    if (types.size > 1) throw new AnalyticsError("validation_error", "Compare vídeos do mesmo tipo: Shorts com Shorts e vídeos longos com vídeos longos (as métricas são medidas de formas diferentes).");
    const { current } = resolvePeriod(q.period, c.dataThrough);
    const out: { id: string; views: number | null; averageViewPercentage: number | null; [k: string]: unknown }[] = [];
    for (const v of q.videoIds.map((x) => vids.find((y) => y.youtubeVideoId === x)!)) {
      const pub = v.publishedAt ? isoDay(new Date(v.publishedAt)) : null;
      let r: Range | null = current;
      let note: string | null = null;
      if (q.window !== "period") {
        const n = q.window === "first7" ? 7 : 28;
        if (!pub || pub > c.dataThrough) { r = null; note = "Ainda sem dias processados após a publicação."; }
        else {
          const end = addDays(pub, n - 1);
          r = { from: pub, to: end > c.dataThrough ? c.dataThrough : end };
          if (end > c.dataThrough) note = `Janela incompleta: ${daysBetween(r.from, r.to)} de ${n} dias processados.`;
        }
      }
      const t = r ? await this.totals(c, r, "ALL", [v.youtubeVideoId]) : null;
      const rr = r ? await this.tx(a, (tx) => this.reach(tx, c, r!, [v.youtubeVideoId])) : null;
      out.push({ id: v.youtubeVideoId, title: v.title, publishedAt: v.publishedAt ? new Date(v.publishedAt).toISOString() : null, typeLabel: v.contentType ? CONTENT_LABEL[v.contentType] ?? v.contentType : "Sem classificação", range: r, note, views: t?.views ?? null, engagedViews: t?.engagedViews ?? null, minutes: t?.estimatedMinutesWatched ?? null, averageViewDuration: t?.averageViewDuration ?? null, averageViewPercentage: t?.averageViewPercentage ?? null, subscribersGained: t?.subscribersGained ?? null, likes: t?.likes ?? null, impressions: rr?.totals?.impressions ?? null, ctr: rr?.totals?.ctr != null ? rr.totals.ctr * 100 : null, reach: rr?.availability ?? null });
    }
    const best = (k: "views" | "averageViewPercentage") => out.reduce<(typeof out)[number] | null>((m, x) => (x[k] !== null && (!m || (x[k] ?? 0) > (m[k] ?? 0)) ? x : m), null)?.id ?? null;
    return { window: q.window, videos: out, best: { views: best("views"), retention: best("averageViewPercentage") }, notes: ["Diferenças em relação ao primeiro vídeo da lista.", "Inscritos ganhos por vídeo contam só os feitos na página do vídeo."] };
  }

  /** Canais conectados pelo mesmo usuário/workspace, no mesmo período (alinhado ao dado processado mais antigo). */
  async compareChannels(a: Actor, q: { connectionIds: string[]; period: PeriodInput; content: ContentFilter }) {
    const cs = await this.tx(a, async (tx) => Promise.all(q.connectionIds.map((cid) => this.s.load(tx, a, cid))));
    const through = cs.map((c) => c.dataThrough).filter((x): x is string => Boolean(x)).sort()[0] ?? null;
    if (!through) throw new AnalyticsError("conflict", "Aguarde a primeira sincronização dos canais.");
    const { current } = resolvePeriod(q.period, through);
    const type = FILTER_TYPE[q.content];
    const out = [];
    for (const c of cs) {
      if (!c.dataThrough) { out.push({ id: c.id, title: c.title, pending: true }); continue; }
      const t = await this.totals(c, current, type, null);
      const ids = type === "ALL" ? null : await this.tx(a, (tx) => this.typeIds(tx, c, type));
      const rr = await this.tx(a, (tx) => this.reach(tx, c, current, ids));
      const [snap] = await this.tx(a, (tx) => tx.select().from(ytaSnapshots).where(eq(ytaSnapshots.connectionId, c.id)).orderBy(sql`${ytaSnapshots.takenAt} desc`).limit(1));
      out.push({ id: c.id, title: c.title, pending: false, subscribers: snap?.subscribers ?? null, views: t.views, engagedViews: t.engagedViews, minutes: t.estimatedMinutesWatched, averageViewDuration: t.averageViewDuration, averageViewPercentage: t.averageViewPercentage, netSubscribers: (t.subscribersGained ?? 0) - (t.subscribersLost ?? 0), impressions: rr.totals?.impressions ?? null, ctr: rr.totals?.ctr != null ? rr.totals.ctr * 100 : null, reach: rr.availability, revenue: this.revenueOn(c) ? t.estimatedRevenue ?? null : null, currency: c.currency });
    }
    return { period: current, content: q.content, channels: out, notes: [`Período alinhado ao último dia já processado em todos os canais (${through}).`, ...(new Set(cs.map((c) => c.currency)).size > 1 ? ["Os canais usam moedas diferentes para receita: não some os valores."] : [])] };
  }

  /* ---------------- Histórico ---------------- */

  async history(a: Actor, id: string) {
    const c = await this.tx(a, (tx) => this.s.load(tx, a, id));
    const { rows, vids, snaps } = await this.tx(a, async (tx) => ({
      rows: await tx.select().from(ytaDaily).where(eq(ytaDaily.connectionId, c.id)).orderBy(asc(ytaDaily.day)),
      vids: await tx.select().from(ytaVideos).where(eq(ytaVideos.connectionId, c.id)),
      snaps: await tx.select().from(ytaSnapshots).where(eq(ytaSnapshots.connectionId, c.id)).orderBy(asc(ytaSnapshots.takenAt)),
    }));
    const all = rows.filter((r) => r.contentType === "ALL").map((r) => ({ day: r.day, m: r.metrics as DailyMetrics }));
    const monthly = (k: keyof DailyMetrics) => byMonth(all, (x) => x.day, (x) => Number(x.m[k] ?? 0));
    const views = monthly("views"), minutes = monthly("estimatedMinutesWatched");
    const gained = monthly("subscribersGained"), lost = monthly("subscribersLost");
    const typeMonthly = ["VIDEO_ON_DEMAND", "SHORTS", "LIVE_STREAM"].map((t) => ({ type: t, label: CONTENT_LABEL[t]!, months: byMonth(rows.filter((r) => r.contentType === t), (x) => x.day, (x) => Number((x.metrics as DailyMetrics).views ?? 0)) }));
    const last = snaps.at(-1);
    const curve = subscriberCurve(last?.subscribers ?? null, all.map((x) => ({ day: x.day, net: x.m.subscribersGained - x.m.subscribersLost })), c.dataThrough ?? isoDay(new Date()));
    const pubs = vids.filter((v) => v.publishedAt).map((v) => ({ day: isoDay(new Date(v.publishedAt!)), type: v.contentType ?? "UNSPECIFIED" }));
    const pubMonthly = [...new Set(pubs.map((p) => p.day.slice(0, 7)))].sort().map((m) => ({ month: m, long: pubs.filter((p) => p.day.startsWith(m) && p.type === "VIDEO_ON_DEMAND").length, shorts: pubs.filter((p) => p.day.startsWith(m) && p.type === "SHORTS").length, other: pubs.filter((p) => p.day.startsWith(m) && p.type !== "VIDEO_ON_DEMAND" && p.type !== "SHORTS").length }));
    // Vídeos antigos × recentes nos últimos 28 dias processados.
    let oldVsRecent: { period: Range; recentViews: number; olderViews: number; recentCount: number } | null = null;
    if (c.dataThrough) {
      const r = { from: addDays(c.dataThrough, -27), to: c.dataThrough };
      const per = await this.perVideo(c, r);
      const pubOf = new Map(vids.map((v) => [v.youtubeVideoId, v.publishedAt ? isoDay(new Date(v.publishedAt)) : null]));
      let recent = 0, older = 0;
      for (const x of per) (pubOf.get(String(x.video)) ?? "0000") >= r.from ? (recent += Number(x.views)) : (older += Number(x.views));
      oldVsRecent = { period: r, recentViews: recent, olderViews: older, recentCount: vids.filter((v) => v.publishedAt && isoDay(new Date(v.publishedAt)) >= r.from).length };
    }
    const bestDay = all.reduce<{ day: string; views: number } | null>((m, x) => (!m || x.m.views > m.views ? { day: x.day, views: x.m.views } : m), null);
    const bestMonth = views.reduce<{ month: string; value: number } | null>((m, x) => (!m || x.value > m.value ? x : m), null);
    const sortedPubs = [...pubs].sort((x, y) => x.day.localeCompare(y.day));
    const top = [...vids].filter((v) => v.views !== null).sort((x, y) => (y.views ?? 0) - (x.views ?? 0))[0];
    const milestones = [
      ...(c.channelPublishedAt ? [{ day: isoDay(new Date(c.channelPublishedAt)), text: "Canal criado", source: "YouTube Data API" }] : []),
      ...(sortedPubs[0] ? [{ day: sortedPubs[0].day, text: "Primeiro vídeo publicado (entre os disponíveis)", source: "YouTube Data API" }] : []),
      ...(sortedPubs.find((p) => p.type === "SHORTS") ? [{ day: sortedPubs.find((p) => p.type === "SHORTS")!.day, text: "Primeiro Short", source: "YouTube Analytics API" }] : []),
      ...subscriberMilestones(curve).map((m) => ({ day: m.day, text: `${m.value.toLocaleString("pt-BR")} inscritos (estimado pelos ganhos diários)`, source: "Calculado pelo SEO Master" })),
      ...(bestDay && bestDay.views > 0 ? [{ day: bestDay.day, text: `Dia com mais visualizações no histórico sincronizado: ${bestDay.views.toLocaleString("pt-BR")}`, source: "YouTube Analytics API" }] : []),
    ].sort((x, y) => x.day.localeCompare(y.day));
    return {
      range: all.length ? { from: all[0]!.day, to: all.at(-1)!.day } : null,
      months: views.map((v, i) => ({ month: v.month, views: v.value, minutes: minutes[i]?.value ?? 0, gained: gained[i]?.value ?? 0, lost: lost[i]?.value ?? 0 })),
      typeMonthly, subscriberCurve: curve.filter((_, i) => i % 7 === 0 || i === curve.length - 1), publications: pubMonthly, oldVsRecent,
      bestMonth, topVideo: top ? { id: top.youtubeVideoId, title: top.title, views: top.views } : null,
      snapshots: snaps.map((x) => ({ takenAt: new Date(x.takenAt).toISOString(), subscribers: x.subscribers, views: x.views, videoCount: x.videoCount })),
      milestones,
      notes: ["Inscritos por dia são DERIVADOS: total atual (Data API) menos os ganhos líquidos diários posteriores (Analytics API).", "O histórico sincronizado cobre até 2 anos; períodos mais antigos podem ser consultados com período personalizado no painel."],
    };
  }
}

