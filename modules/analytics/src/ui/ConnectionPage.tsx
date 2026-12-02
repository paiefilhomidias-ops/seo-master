"use client";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AGENT_ACCESS_LABEL, FILTER_LABEL, KPIS, type ConnectionDTO, type Range } from "@seo-master/contracts";
import { BarList, Badge, Button, Card, Columns, ConfirmDialog, DataTable, EmptyState, ErrorState, Field, InlineAlert, Input, LineChart, LoadingState, Tabs, cn, errorMessage } from "@seo-master/ui";
import { BarChart3, ChevronLeft, ExternalLink, FileDown, RotateCw, Search, Unlink } from "@seo-master/ui/icons";
import { compact, dt, duration, fmtUnit, nf, useConnection, useConnections, useDashboard, useYtaMutation, ytaApi, type Filters, type VideoRow } from "./api";
import { StatusBadge } from "./AnalyticsHome";
import { AvailabilityBadge, DeltaCell, FilterBar, KpiCard, Sel, periodReady } from "./parts";
import { ReportsTab } from "./ReportsTab";

const DEFAULT: Filters = { period: { preset: "28" }, content: "all" };
const fmtFor = (key: string, currency: string) => (n: number | null) => fmtUnit(n, KPIS.find((k) => k.key === key)?.unit ?? "count", currency);

/* ---------------- Painel ---------------- */
function DashboardTab({ c, f }: { c: ConnectionDTO; f: Filters }) {
  const [focus, setFocus] = useState("views");
  const [videoId, setVideoId] = useState("");
  const vids = useQuery({ queryKey: ["yta", "videos", c.id, f.period, f.content, "filter"], queryFn: () => ytaApi.videos(c.id, { period: f.period, content: f.content }), enabled: periodReady(f.period) && Boolean(c.dataThrough) });
  const d = useDashboard(c.id, { period: f.period, content: f.content, publishedFrom: f.publishedFrom, publishedTo: f.publishedTo, videoId: videoId || undefined }, periodReady(f.period));
  if (!periodReady(f.period)) return null;
  if (d.isLoading) return <LoadingState label="Consultando o YouTube Analytics…" />;
  if (d.isError) return <ErrorState description={errorMessage(d.error)} />;
  const data = d.data!;
  const k = data.kpis.find((x) => x.key === focus) ?? data.kpis[0]!;
  const showable = k.availability.status === "available" || k.availability.status === "partial";
  return (
    <div className="flex flex-col gap-4" data-testid="dashboard">
      <div className="flex flex-wrap items-end gap-3">
        <Field id="dash-video" label="Vídeo" className="min-w-0 flex-1 sm:max-w-md">
          <Sel id="dash-video" value={videoId} onChange={(e) => setVideoId(e.target.value)}>
            <option value="">Todos os vídeos</option>
            {(vids.data?.videos ?? []).filter((v) => v.period.views > 0).map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
          </Sel>
        </Field>
        <Field id="dash-kpi" label="Indicador analisado" className="w-60">
          <Sel id="dash-kpi" value={focus} onChange={(e) => setFocus(e.target.value)}>{data.kpis.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Sel>
        </Field>
        <a href={ytaApi.dashboardCsvUrl(c.id, f)} download className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line-strong px-3 text-sm hover:bg-ink-700"><FileDown size={15} />Exportar CSV</a>
      </div>
      <p className="text-xs text-fg-subtle" data-testid="period">Período analisado: {dt(data.period.from)} a {dt(data.period.to)} · comparado com {dt(data.previousPeriod.from)} a {dt(data.previousPeriod.to)} · {FILTER_LABEL[data.content]}{data.filtered ? " · filtrado por vídeos" : ""}</p>
      {data.notes.length > 0 && <ul className="flex flex-col gap-1 rounded-lg border border-line bg-ink-900 p-3 text-xs text-fg-muted" aria-label="Observações sobre os dados">{data.notes.map((n) => <li key={n}>• {n}</li>)}</ul>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" aria-label="Indicadores">
        {data.kpis.map((x) => <KpiCard key={x.key} k={x} currency={data.currency} period={data.period} selected={x.key === k.key} onSelect={() => setFocus(x.key)} />)}
      </div>
      {showable ? (
        <LineChart title={`${k.label} — evolução diária`} subtitle={`${k.sourceLabel} · ${k.freshness}`} height={220} points={k.series.map((s) => ({ t: `${s.day}T12:00:00`, v: s.value }))} format={fmtFor(k.key, data.currency)} />
      ) : (
        <Card padding="md"><p className="text-sm font-medium">{k.label}</p><p className="mt-1 text-sm text-fg-muted">{k.availability.reason}</p></Card>
      )}
      {data.content === "all" && data.byType.length > 0 && <BarList title="Visualizações por tipo de conteúdo" subtitle="As visualizações de Shorts são medidas de forma diferente (contam inícios e repetições)" rows={data.byType.map((t) => ({ label: t.label, value: t.views }))} format={(n) => nf(n)} />}
    </div>
  );
}

/* ---------------- Vídeos ---------------- */
const SORTS: { key: keyof VideoRow["period"] | "published"; label: string }[] = [
  { key: "views", label: "Visualizações" }, { key: "minutes", label: "Tempo de exibição" }, { key: "averageViewPercentage", label: "% assistido" }, { key: "subscribersGained", label: "Inscritos" }, { key: "impressions", label: "Impressões" }, { key: "ctr", label: "CTR" }, { key: "published", label: "Publicação" },
];
function VideoTable({ rows, currency, onOpen, selected, onToggle, revenue, extra }: { rows: (VideoRow & { engagementPct?: number | null })[]; currency: string; onOpen: (id: string) => void; selected: string[]; onToggle: (v: VideoRow) => void; revenue: boolean; extra?: "engagement" }) {
  const [sort, setSort] = useState<(typeof SORTS)[number]["key"]>("views");
  const sorted = useMemo(() => [...rows].sort((a, b) => (sort === "published" ? (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "") : ((b.period[sort] as number | null) ?? -1) - ((a.period[sort] as number | null) ?? -1))), [rows, sort]);
  const firstType = rows.find((r) => r.id === selected[0])?.contentType;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2"><Field id="v-sort" label="Ordenar por" className="w-52"><Sel id="v-sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>{SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Sel></Field></div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-left text-xs" aria-label="Vídeos">
          <thead><tr className="text-fg-subtle">{["", "", "Título", "Tipo", "Publicado", "Visualizações", "Engajadas", "Horas", "Duração média", "% assistido", "Inscritos (página)", ...(extra ? ["Engajamento"] : []), "Impressões", "CTR", ...(revenue ? ["Receita"] : [])].map((h, i) => <th key={i} className="whitespace-nowrap px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {sorted.map((v) => (
              <tr key={v.id} className="border-t border-line align-middle" data-testid="video-row">
                <td className="px-2"><input type="checkbox" aria-label={`Selecionar ${v.title} para comparar`} checked={selected.includes(v.id)} disabled={!selected.includes(v.id) && ((firstType !== undefined && v.contentType !== firstType) || selected.length >= 6)} onChange={() => onToggle(v)} /></td>
                <td className="px-2 py-1.5">{v.thumbnailUrl && <img src={v.thumbnailUrl} alt="" className="h-9 w-16 rounded object-cover" loading="lazy" />}</td>
                <td className="max-w-72 px-2 py-1.5"><button type="button" className="text-left hover:underline" onClick={() => onOpen(v.id)}>{v.title}</button></td>
                <td className="px-2 whitespace-nowrap">{v.typeLabel}</td>
                <td className="px-2 whitespace-nowrap">{dt(v.publishedAt)}</td>
                <td className="px-2 tabular-nums">{nf(v.period.views)}</td>
                <td className="px-2 tabular-nums">{nf(v.period.engagedViews)}</td>
                <td className="px-2 tabular-nums">{nf(v.period.minutes / 60, 1)}</td>
                <td className="px-2 tabular-nums">{duration(v.period.averageViewDuration)}</td>
                <td className="px-2 tabular-nums">{v.period.averageViewPercentage === null ? "—" : `${nf(v.period.averageViewPercentage, 1)}%`}</td>
                <td className="px-2 tabular-nums">{nf(v.period.subscribersGained)}</td>
                {extra && <td className="px-2 tabular-nums">{v.engagementPct == null ? "—" : `${nf(v.engagementPct, 1)}%`}</td>}
                <td className="px-2 tabular-nums">{nf(v.period.impressions)}</td>
                <td className="px-2 tabular-nums">{v.period.ctr === null ? "—" : `${nf(v.period.ctr, 1)}%`}</td>
                {revenue && <td className="px-2 tabular-nums">{fmtUnit(v.period.revenue, "currency", currency)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
function VideosTab({ c, f, onOpen, selected, onToggle, onCompare }: { c: ConnectionDTO; f: Filters; onOpen: (id: string) => void; selected: string[]; onToggle: (v: VideoRow) => void; onCompare: () => void }) {
  const [search, setSearch] = useState("");
  const q = useQuery({ queryKey: ["yta", "videos", c.id, f, search], queryFn: () => ytaApi.videos(c.id, { ...f, search: search || undefined }), enabled: periodReady(f.period) });
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  const d = q.data!;
  return (
    <div className="flex flex-col gap-3" data-testid="videos">
      <div className="flex flex-wrap items-end gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-sm"><Search size={14} className="absolute left-2.5 top-3 text-fg-subtle" /><Input aria-label="Buscar vídeos" placeholder="Buscar pelo título…" className="h-9 pl-8" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Button disabled={selected.length < 2} onClick={onCompare}>Comparar selecionados ({selected.length})</Button>
      </div>
      <p className="text-xs text-fg-subtle">Métricas do período {dt(d.period.from)} a {dt(d.period.to)} (YouTube Analytics API; impressões e CTR pela Reporting API). Selecione vídeos do mesmo tipo para comparar.</p>
      {d.reach.status !== "available" && <p className="text-xs text-warning">Impressões e CTR: {d.reach.reason}</p>}
      {d.truncated && <p className="text-xs text-warning">Mostrando os 1.000 vídeos com mais visualizações no período.</p>}
      {d.videos.length === 0 ? <EmptyState icon={<BarChart3 size={20} />} title="Nenhum vídeo com estes filtros" description="Mude o tipo de conteúdo ou o período." /> : <VideoTable rows={d.videos} currency={c.currency} onOpen={onOpen} selected={selected} onToggle={onToggle} revenue={d.revenue.status === "available"} />}
    </div>
  );
}

/* ---------------- Shorts ---------------- */
function ShortsTab({ c, f, onOpen, selected, onToggle, onCompare }: { c: ConnectionDTO; f: Filters; onOpen: (id: string) => void; selected: string[]; onToggle: (v: VideoRow) => void; onCompare: () => void }) {
  const q = useQuery({ queryKey: ["yta", "shorts", c.id, f.period], queryFn: () => ytaApi.shorts(c.id, f.period), enabled: periodReady(f.period) });
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  const d = q.data!;
  const keys = ["views", "engagedViews", "netSubscribers", "estimatedMinutesWatched", "averageViewPercentage", "impressions", "impressionsCtr"];
  return (
    <div className="flex flex-col gap-4" data-testid="shorts">
      <p className="text-xs text-fg-subtle">Somente Shorts (dimensão de conteúdo da Analytics API). Visualizações de Shorts contam cada início ou repetição; “engajadas” mantém o critério anterior. Não são somadas às de vídeos longos aqui.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{d.dashboard.kpis.filter((k) => keys.includes(k.key)).map((k) => <KpiCard key={k.key} k={k} currency={d.dashboard.currency} period={d.dashboard.period} />)}</div>
      <div className="grid gap-3 md:grid-cols-2">
        <Columns title="Shorts publicados por semana" subtitle="Semanas a partir de segunda-feira" data={d.frequency.map((w) => ({ label: dt(w.week).slice(0, 5), value: w.published }))} />
        <Columns title="Visualizações de Shorts por semana" subtitle="Inclui Shorts publicados antes" data={d.frequency.map((w) => ({ label: dt(w.week).slice(0, 5), value: w.views }))} />
      </div>
      <p className="text-xs text-fg-subtle">{d.frequencyNote}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Shorts no período {d.medianViews !== null && <span className="text-xs font-normal text-fg-subtle">· mediana de {nf(d.medianViews)} visualizações</span>}</p>
        <Button disabled={selected.length < 2} onClick={onCompare}>Comparar Shorts selecionados ({selected.length})</Button>
      </div>
      {d.shorts.length === 0 ? <EmptyState icon={<BarChart3 size={20} />} title="Nenhum Short no canal" description="Quando houver Shorts com visualizações, eles aparecem aqui." /> : <VideoTable rows={d.shorts} currency={c.currency} onOpen={onOpen} selected={selected} onToggle={onToggle} revenue={false} extra="engagement" />}
    </div>
  );
}

/* ---------------- Comparar ---------------- */
function CompareTab({ c, f, selected, setSelected }: { c: ConnectionDTO; f: Filters; selected: string[]; setSelected: (ids: string[]) => void }) {
  const dash = useDashboard(c.id, { period: f.period, content: f.content }, periodReady(f.period));
  const [a, setA] = useState<Range | null>(null);
  const [b, setB] = useState<Range | null>(null);
  useEffect(() => {
    if (dash.data && !a) { setA(dash.data.previousPeriod); setB(dash.data.period); }
  }, [dash.data, a]);
  const per = useYtaMutation(() => ytaApi.comparePeriods(c.id, { content: f.content, a: a!, b: b! }));
  const [win, setWin] = useState("first28");
  const vids = useYtaMutation(() => ytaApi.compareVideos(c.id, { videoIds: selected, window: win, period: f.period }));
  const conns = useConnections();
  const [chs, setChs] = useState<string[]>([c.id]);
  const chans = useYtaMutation(() => ytaApi.compareChannels({ connectionIds: chs, period: f.period, content: f.content }));
  const dateIn = (r: Range | null, set: (r: Range) => void, label: string) => (
    <div className="flex flex-wrap items-end gap-2">
      <span className="w-20 text-sm font-medium">{label}</span>
      <Input type="date" aria-label={`${label}: início`} className="h-9 w-40" value={r?.from ?? ""} onChange={(e) => set({ from: e.target.value, to: r?.to ?? e.target.value })} />
      <Input type="date" aria-label={`${label}: fim`} className="h-9 w-40" value={r?.to ?? ""} onChange={(e) => set({ from: r?.from ?? e.target.value, to: e.target.value })} />
    </div>
  );
  return (
    <div className="flex flex-col gap-4" data-testid="compare">
      <Card padding="md">
        <p className="font-medium">Período × período <span className="text-xs font-normal text-fg-subtle">({FILTER_LABEL[f.content]})</span></p>
        <div className="mt-2 flex flex-col gap-2">{dateIn(a, setA, "Período A")}{dateIn(b, setB, "Período B")}</div>
        <Button className="mt-2" disabled={!a || !b || a.from > a.to || b.from > b.to} loading={per.isPending} onClick={() => per.mutate(undefined)}>Comparar períodos</Button>
        {per.isError && <InlineAlert className="mt-2">{errorMessage(per.error)}</InlineAlert>}
        {per.data && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label="Comparação de períodos">
              <thead><tr className="text-xs text-fg-subtle"><th className="py-1 font-medium">Indicador</th><th className="px-2 font-medium">A</th><th className="px-2 font-medium">B</th><th className="px-2 font-medium">Diferença (B − A)</th></tr></thead>
              <tbody>{per.data.rows.map((r) => <tr key={r.label} className="border-t border-line"><td className="py-1.5">{r.label}</td><td className="px-2 tabular-nums">{fmtUnit(r.a, r.unit, c.currency)}</td><td className="px-2 tabular-nums">{fmtUnit(r.b, r.unit, c.currency)}</td><td className="px-2"><DeltaCell abs={r.deltaAbs} pct={r.deltaPct} unit={r.unit} currency={c.currency} /></td></tr>)}</tbody>
            </table>
            {per.data.reach.a.status !== "available" && <p className="mt-1 text-xs text-fg-subtle">Impressões/CTR no período A: {per.data.reach.a.reason}</p>}
            <ul className="mt-1 text-xs text-fg-subtle">{per.data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        )}
      </Card>

      <Card padding="md">
        <p className="font-medium">Vídeo × vídeo</p>
        <p className="mt-1 text-xs text-fg-muted">Selecione de 2 a 6 vídeos do mesmo tipo nas abas Vídeos ou Shorts (longos com longos, Shorts com Shorts). Para ser justo, compare os primeiros dias de cada um após a publicação.</p>
        {selected.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{selected.map((id) => <Badge key={id} tone="neutral">{id}<button type="button" aria-label="Remover" className="ml-1" onClick={() => setSelected(selected.filter((x) => x !== id))}>×</button></Badge>)}</div>}
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <Field id="cmp-win" label="Janela" className="w-64"><Sel id="cmp-win" value={win} onChange={(e) => setWin(e.target.value)}><option value="first7">Primeiros 7 dias após publicar</option><option value="first28">Primeiros 28 dias após publicar</option><option value="period">Período selecionado nos filtros</option></Sel></Field>
          <Button disabled={selected.length < 2} loading={vids.isPending} onClick={() => vids.mutate(undefined)}>Comparar vídeos</Button>
        </div>
        {vids.isError && <InlineAlert className="mt-2">{errorMessage(vids.error)}</InlineAlert>}
        {vids.data && (
          <div className="mt-3 flex flex-col gap-3">
            <BarList title="Visualizações na janela" rows={vids.data.videos.map((v) => ({ label: v.title, value: v.views }))} format={(n) => nf(n)} />
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs" aria-label="Comparação de vídeos">
                <thead><tr className="text-fg-subtle">{["Vídeo", "Janela", "Visualizações", "Dif. vs. 1º", "% assistido", "Duração média", "Inscritos (página)", "Impressões", "CTR"].map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
                <tbody>{vids.data.videos.map((v, i) => { const base = vids.data!.videos[0]!; const abs = i && v.views !== null && base.views !== null ? v.views - base.views : null; return (
                  <tr key={v.id} className="border-t border-line">
                    <td className="max-w-64 px-2 py-1.5">{v.title}{vids.data!.best.views === v.id && <Badge tone="success" className="ml-1">mais vistos</Badge>}{vids.data!.best.retention === v.id && <Badge tone="outline" className="ml-1">maior retenção</Badge>}</td>
                    <td className="px-2">{v.range ? `${dt(v.range.from)}–${dt(v.range.to)}` : "—"}{v.note && <span className="block text-warning">{v.note}</span>}</td>
                    <td className="px-2 tabular-nums">{nf(v.views)}</td>
                    <td className="px-2">{i ? <DeltaCell abs={abs} pct={abs !== null && base.views ? (abs / base.views) * 100 : null} unit="count" /> : "—"}</td>
                    <td className="px-2 tabular-nums">{v.averageViewPercentage === null ? "—" : `${nf(v.averageViewPercentage, 1)}%`}</td>
                    <td className="px-2 tabular-nums">{duration(v.averageViewDuration)}</td>
                    <td className="px-2 tabular-nums">{nf(v.subscribersGained)}</td>
                    <td className="px-2 tabular-nums">{nf(v.impressions)}</td>
                    <td className="px-2 tabular-nums">{v.ctr === null ? "—" : `${nf(v.ctr, 1)}%`}</td>
                  </tr>); })}</tbody>
              </table>
              <ul className="mt-1 text-xs text-fg-subtle">{vids.data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          </div>
        )}
      </Card>

      <Card padding="md">
        <p className="font-medium">Canal × canal</p>
        {(conns.data ?? []).length < 2 ? <p className="mt-1 text-sm text-fg-muted">Conecte outro canal seu para comparar canais.</p> : (
          <>
            <fieldset className="mt-2 flex flex-wrap gap-2" aria-label="Canais na comparação">
              {conns.data!.map((x) => <label key={x.id} className={cn("flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm", chs.includes(x.id) ? "border-line-focus bg-ink-800" : "border-line text-fg-muted")}><input type="checkbox" checked={chs.includes(x.id)} onChange={(e) => setChs(e.target.checked ? [...chs, x.id] : chs.filter((y) => y !== x.id))} />{x.title}</label>)}
            </fieldset>
            <Button className="mt-2" disabled={chs.length < 2} loading={chans.isPending} onClick={() => chans.mutate(undefined)}>Comparar canais</Button>
            {chans.isError && <InlineAlert className="mt-2">{errorMessage(chans.error)}</InlineAlert>}
            {chans.data && (
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <BarList title="Visualizações" subtitle={`${dt(chans.data.period.from)} a ${dt(chans.data.period.to)} · ${FILTER_LABEL[f.content]}`} rows={chans.data.channels.map((x) => ({ label: x.title, value: x.views ?? null }))} format={(n) => nf(n)} />
                <BarList title="Horas assistidas" rows={chans.data.channels.map((x) => ({ label: x.title, value: x.minutes == null ? null : x.minutes / 60 }))} format={(n) => nf(n, 1)} />
                <BarList title="Saldo de inscritos" rows={chans.data.channels.map((x) => ({ label: x.title, value: x.netSubscribers ?? null }))} format={(n) => nf(n)} />
                <BarList title="CTR das impressões (%)" rows={chans.data.channels.map((x) => ({ label: x.title, value: x.ctr ?? null }))} format={(n) => `${nf(n, 1)}%`} />
                <ul className="text-xs text-fg-subtle md:col-span-2">{chans.data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

/* ---------------- Histórico ---------------- */
function HistoryTab({ c }: { c: ConnectionDTO }) {
  const q = useQuery({ queryKey: ["yta", "history", c.id], queryFn: () => ytaApi.history(c.id) });
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  const h = q.data!;
  if (!h.range) return <EmptyState icon={<BarChart3 size={20} />} title="Histórico ainda vazio" description="Aguarde a primeira sincronização." />;
  const mlabel = (m: string) => `${m.slice(5, 7)}/${m.slice(2, 4)}`;
  return (
    <div className="flex flex-col gap-4" data-testid="history">
      <p className="text-xs text-fg-subtle">Histórico sincronizado de {dt(h.range.from)} a {dt(h.range.to)}.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <LineChart title="Inscritos (estimado)" subtitle="Total atual menos os ganhos líquidos diários posteriores" points={h.subscriberCurve.map((p) => ({ t: `${p.day}T12:00:00`, v: p.value }))} format={(n) => nf(n)} />
        <Columns title="Visualizações por mês" subtitle="YouTube Analytics API" data={h.months.map((m) => ({ label: mlabel(m.month), value: m.views }))} />
        <Columns title="Horas assistidas por mês" data={h.months.map((m) => ({ label: mlabel(m.month), value: Math.round(m.minutes / 60) }))} />
        <Columns title="Saldo de inscritos por mês" data={h.months.map((m) => ({ label: mlabel(m.month), value: m.gained - m.lost }))} />
      </div>
      {h.oldVsRecent && <BarList title="De onde vieram as visualizações recentes" subtitle={`${dt(h.oldVsRecent.period.from)} a ${dt(h.oldVsRecent.period.to)}`} rows={[{ label: `Publicados no período (${h.oldVsRecent.recentCount})`, value: h.oldVsRecent.recentViews, highlight: true }, { label: "Publicados antes", value: h.oldVsRecent.olderViews }]} highlightLabel="Recentes" format={(n) => nf(n)} />}
      <div className="grid gap-3 md:grid-cols-2">
        <Card padding="md">
          <p className="font-medium">Marcos do canal</p>
          <ul className="mt-2 flex flex-col gap-1.5 text-sm" aria-label="Marcos">{h.milestones.map((m, i) => <li key={i} className="flex gap-2"><span className="w-20 shrink-0 text-xs text-fg-subtle">{dt(m.day)}</span><span>{m.text} <span className="text-[11px] text-fg-subtle">· {m.source}</span></span></li>)}</ul>
          {h.topVideo && <p className="mt-2 text-xs text-fg-muted">Vídeo mais visto: “{h.topVideo.title}” ({nf(h.topVideo.views)} visualizações, contagem atual da Data API)</p>}
        </Card>
        <Card padding="md">
          <p className="font-medium">Publicações por mês</p>
          <div className="mt-2 max-h-72 overflow-auto"><DataTable label="Publicações por mês" head={["Mês", "Vídeos", "Shorts", "Outros"]} rows={[...h.publications].reverse().slice(0, 24).map((p) => [mlabel(p.month), p.long, p.shorts, p.other])} /></div>
        </Card>
      </div>
      <Card padding="md">
        <p className="font-medium">Contagens registradas a cada sincronização</p>
        <div className="mt-2 max-h-60 overflow-auto"><DataTable label="Contagens registradas" head={["Data", "Inscritos", "Visualizações", "Vídeos"]} rows={[...h.snapshots].reverse().map((s) => [dt(s.takenAt, true), nf(s.subscribers), nf(s.views), nf(s.videoCount)])} /></div>
      </Card>
      <ul className="text-xs text-fg-subtle">{h.notes.map((n) => <li key={n}>{n}</li>)}</ul>
    </div>
  );
}

/* ---------------- Conexão e permissões ---------------- */
function ConnectionTab({ c, onRemoved }: { c: ConnectionDTO; onRemoved: () => void }) {
  const chans = useQuery({ queryKey: ["yta", "platform-channels"], queryFn: ytaApi.platformChannels });
  const ev = useQuery({ queryKey: ["yta", "events", c.id], queryFn: () => ytaApi.events(c.id) });
  const save = useYtaMutation((p: Record<string, unknown>) => ytaApi.update(c.id, p));
  const disc = useYtaMutation((del: boolean) => ytaApi.disconnect(c.id, del));
  const [confirm, setConfirm] = useState<null | "keep" | "delete">(null);
  return (
    <div className="flex flex-col gap-4" data-testid="connection-tab">
      <div className="grid gap-3 md:grid-cols-2">
        <Card padding="md">
          <p className="font-medium">Permissões concedidas pelo dono do canal</p>
          <ul className="mt-2 list-disc pl-5 text-sm" aria-label="Permissões concedidas">{c.scopes.map((s) => <li key={s.scope}>{s.label}</li>)}</ul>
          <p className="mt-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">Disponibilidade por fonte</p>
          <ul className="mt-1 flex flex-col gap-1.5 text-sm">
            <li className="flex flex-wrap items-center gap-2">YouTube Data API (canal e vídeos) <AvailabilityBadge a={{ status: c.capabilities.channelData ? "available" : "no_permission", reason: null }} /></li>
            <li className="flex flex-wrap items-center gap-2">YouTube Analytics API (métricas processadas) <AvailabilityBadge a={{ status: c.capabilities.analytics ? "available" : "no_permission", reason: null }} /></li>
            <li className="flex flex-col gap-0.5"><span className="flex flex-wrap items-center gap-2">YouTube Reporting API (impressões e CTR) <AvailabilityBadge a={c.capabilities.reach} /></span>{c.capabilities.reach.reason && <span className="text-xs text-fg-subtle">{c.capabilities.reach.reason}</span>}</li>
            <li className="flex flex-col gap-0.5"><span className="flex flex-wrap items-center gap-2">Receita estimada <AvailabilityBadge a={c.capabilities.revenue} /></span>{c.capabilities.revenue.reason && <span className="text-xs text-fg-subtle">{c.capabilities.revenue.reason}</span>}</li>
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href={ytaApi.connectUrl(c.capabilities.revenue.status !== "no_permission")} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line-strong px-3 text-sm hover:bg-ink-700"><RotateCw size={14} />Reconectar</a>
            {c.capabilities.revenue.status === "no_permission" && <a href={ytaApi.connectUrl(true)} className="inline-flex h-9 items-center rounded-md border border-line-strong px-3 text-sm hover:bg-ink-700">Reconectar incluindo receita</a>}
          </div>
        </Card>
        <Card padding="md">
          <p className="font-medium">Ajustes</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Field id="cn-ch" label="Canal da plataforma (Channel Architect)"><Sel id="cn-ch" value={c.channel?.id ?? ""} onChange={(e) => save.mutate({ channelId: e.target.value || null })}><option value="">Nenhum</option>{(chans.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Sel></Field>
            <Field id="cn-cur" label="Moeda da receita"><Sel id="cn-cur" value={c.currency} onChange={(e) => save.mutate({ currency: e.target.value })}>{["BRL", "USD", "EUR", "GBP", "MXN", "ARS", "CLP", "COP", "PEN"].map((x) => <option key={x}>{x}</option>)}</Sel></Field>
          </div>
          <p className="mt-1 text-xs text-fg-subtle">Os agentes só recebem os dados nos projetos ligados ao canal da plataforma escolhido acima.</p>
          <p className="mt-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">Compartilhar com</p>
          <ul className="mt-1 flex flex-col gap-1.5" aria-label="Compartilhamento com agentes">
            {Object.entries(AGENT_ACCESS_LABEL).map(([k, v]) => (
              <li key={k}><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={Boolean(c.agentAccess[k])} onChange={(e) => save.mutate({ agentAccess: { [k]: e.target.checked } })} /><span>{v.name}<span className="block text-xs text-fg-subtle">{v.uses}</span></span></label></li>
            ))}
            <li><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={c.shareRevenue} disabled={c.capabilities.revenue.status !== "available"} onChange={(e) => save.mutate({ shareRevenue: e.target.checked })} /><span>Incluir receita estimada no que os agentes recebem</span></label></li>
          </ul>
          {save.isError && <InlineAlert className="mt-2">{errorMessage(save.error)}</InlineAlert>}
        </Card>
      </div>
      <Card padding="md">
        <p className="font-medium">Histórico da integração</p>
        <ul className="mt-2 flex flex-col divide-y divide-line text-sm" aria-label="Histórico da integração">{(ev.data ?? []).map((e) => <li key={e.id} className="flex flex-col gap-0.5 py-1.5 sm:flex-row sm:gap-3"><span className="shrink-0 text-xs text-fg-subtle">{dt(e.createdAt, true)}</span><span>{e.detail}</span></li>)}</ul>
      </Card>
      <Card padding="md" className="border-danger/30">
        <p className="font-medium">Desconectar</p>
        <p className="mt-1 text-sm text-fg-muted">Revoga a autorização no Google e apaga as chaves de acesso. Você pode manter os dados já coletados ou excluí-los.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button leftIcon={<Unlink size={15} />} disabled={c.status === "disconnected"} onClick={() => setConfirm("keep")}>Desconectar e manter dados</Button>
          <Button variant="ghost" onClick={() => setConfirm("delete")}>Desconectar e excluir dados</Button>
        </div>
        {disc.isError && <InlineAlert className="mt-2">{errorMessage(disc.error)}</InlineAlert>}
      </Card>
      <ConfirmDialog open={confirm !== null} onClose={() => setConfirm(null)} title={confirm === "delete" ? "Desconectar e excluir os dados?" : "Desconectar o canal?"} description={confirm === "delete" ? "A autorização é revogada no Google e todos os dados deste canal são excluídos do SEO Master." : "A autorização é revogada no Google. Os dados já coletados continuam disponíveis; para atualizar, reconecte."} confirmLabel={confirm === "delete" ? "Excluir" : "Desconectar"} loading={disc.isPending} onConfirm={() => disc.mutate(confirm === "delete", { onSuccess: () => { setConfirm(null); if (confirm === "delete") onRemoved(); } })} />
    </div>
  );
}

/** Canal conectado: painel, vídeos, Shorts, comparações, histórico, relatórios e conexão. */
export function ConnectionPage({ id, onNavigate, initialTab }: { id: string; onNavigate: (h: string) => void; initialTab?: string }) {
  const q = useConnection(id);
  const conns = useConnections();
  const [tab, setTab] = useState(initialTab ?? "painel");
  const [f, setF] = useState<Filters>(DEFAULT);
  const [selected, setSelected] = useState<string[]>([]);
  const sync = useYtaMutation(() => ytaApi.sync(id));
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  const c = q.data!;
  const toggle = (v: VideoRow) => setSelected((s) => (s.includes(v.id) ? s.filter((x) => x !== v.id) : [...s, v.id]));
  const openVideo = (vid: string) => onNavigate(`/metricas/${id}/videos/${vid}`);
  const tabs = [{ id: "painel", label: "Painel" }, { id: "videos", label: "Vídeos" }, { id: "shorts", label: "Shorts" }, { id: "comparar", label: "Comparar" }, { id: "historico", label: "Histórico" }, { id: "relatorios", label: "Relatórios" }, { id: "conexao", label: "Conexão e permissões" }];
  const needsData = ["painel", "videos", "shorts", "comparar", "historico", "relatorios"].includes(tab);
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-8 sm:py-8">
      <button type="button" className="inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg" onClick={() => onNavigate("/metricas")}><ChevronLeft size={15} />YouTube Analytics</button>
      <div className="mt-3 flex flex-wrap items-start gap-4">
        {c.thumbnailUrl ? <img src={c.thumbnailUrl} alt="" className="size-14 rounded-full bg-ink-700 object-cover" /> : <div className="size-14 rounded-full bg-ink-700" />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{c.title}</h1>
            {(conns.data ?? []).length > 1 && <Sel aria-label="Canal analisado" className="h-8 w-auto" value={id} onChange={(e) => onNavigate(`/metricas/${e.target.value}`)}>{conns.data!.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</Sel>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
            <StatusBadge c={c} />
            <a href={c.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-fg-muted hover:text-fg">{c.handle ?? "YouTube"}<ExternalLink size={12} /></a>
            <span className="text-fg-subtle">{c.subscribers === null ? "inscritos ocultos" : `${compact(c.subscribers)} inscritos`} · {c.videoCount ?? "—"} vídeos</span>
          </div>
          <p className="mt-1 text-xs text-fg-subtle" data-testid="sync-status">{c.syncing ? `Sincronizando: ${c.syncStep ?? "na fila"}…` : `Sincronizado em ${dt(c.lastSyncedAt, true)} · métricas processadas até ${dt(c.dataThrough)}${c.nextSyncAt ? ` · próxima atualização automática ${dt(c.nextSyncAt, true)}` : ""}`}</p>
        </div>
        <Button leftIcon={<RotateCw size={15} />} disabled={c.status !== "active" || c.syncing} loading={sync.isPending || c.syncing} onClick={() => sync.mutate(undefined)}>Atualizar agora</Button>
      </div>
      {c.status === "reauth_required" && <InlineAlert tone="warning" className="mt-3">A autorização foi revogada ou expirou no Google. <a className="underline" href={ytaApi.connectUrl(c.capabilities.revenue.status !== "no_permission")}>Reconectar</a> para voltar a receber dados; os dados já coletados continuam aqui.</InlineAlert>}
      {c.status === "disconnected" && <InlineAlert tone="neutral" className="mt-3">Canal desconectado: mostrando os dados já coletados. <a className="underline" href={ytaApi.connectUrl(false)}>Reconectar</a></InlineAlert>}
      {c.lastError && c.status === "active" && !c.syncing && <InlineAlert tone="warning" className="mt-3">{c.lastError}</InlineAlert>}
      {sync.isError && <InlineAlert className="mt-3">{errorMessage(sync.error)}</InlineAlert>}
      <Tabs className="mt-4" items={tabs} value={tab} onChange={setTab} />
      <div className="mt-4 flex flex-col gap-4">
        {needsData && !c.dataThrough ? (
          c.syncing ? <LoadingState label="Primeira sincronização em andamento: buscando os dados oficiais do canal…" /> : <EmptyState icon={<BarChart3 size={20} />} title="Ainda sem métricas" description={c.lastError ?? "Os dados aparecem depois da primeira sincronização."} />
        ) : (
          <>
            {["painel", "videos", "comparar"].includes(tab) && <FilterBar f={f} onChange={setF} showPublished={tab !== "comparar"} />}
            {tab === "shorts" && <FilterBar f={f} onChange={setF} showContent={false} showPublished={false} />}
            {tab === "painel" && <DashboardTab c={c} f={f} />}
            {tab === "videos" && <VideosTab c={c} f={f} onOpen={openVideo} selected={selected} onToggle={toggle} onCompare={() => setTab("comparar")} />}
            {tab === "shorts" && <ShortsTab c={c} f={f} onOpen={openVideo} selected={selected} onToggle={toggle} onCompare={() => setTab("comparar")} />}
            {tab === "comparar" && <CompareTab c={c} f={f} selected={selected} setSelected={setSelected} />}
            {tab === "historico" && <HistoryTab c={c} />}
            {tab === "relatorios" && <ReportsTab c={c} />}
            {tab === "conexao" && <ConnectionTab c={c} onRemoved={() => onNavigate("/metricas")} />}
          </>
        )}
      </div>
    </div>
  );
}
