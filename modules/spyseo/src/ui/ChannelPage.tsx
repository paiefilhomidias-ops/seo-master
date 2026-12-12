"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SpyChannelDTO } from "@seo-master/contracts";
import { Badge, Button, Card, ConfirmDialog, ErrorState, Field, InlineAlert, Input, LoadingState, Tabs, Textarea, errorMessage } from "@seo-master/ui";
import { Archive, ArchiveRestore, ChevronLeft, ExternalLink, RotateCw, Search, Sparkles, Trash2 } from "@seo-master/ui/icons";
import { MONITOR_LABEL, compact, dt, nf, spyApi, useChannel, useRefs, useSpyMutation, type Monitor } from "./api";
import { BarList, Columns, LineChart } from "./charts";
import { REPORT_LABEL, ReportView } from "./ReportView";
import { EventList, QuotaBar, ReportList, Sel } from "./SpyHome";

const WEEK = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-line bg-ink-850 p-3">
      <p className="text-xs text-fg-subtle">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-fg-subtle">{hint}</p>}
    </div>
  );
}

function Overview({ c }: { c: SpyChannelDTO }) {
  const m = c.metrics;
  if (!m) return <p className="text-sm text-fg-muted">{c.syncing ? "Primeira coleta em andamento…" : "Ainda sem coleta concluída."}</p>;
  const formats = Object.entries(m.formats).sort((a, b) => b[1] - a[1]);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Indicadores públicos">
        <Stat label="Inscritos" value={m.subscribers === null ? "Oculto" : compact(m.subscribers)} hint={m.subscribers === null ? "O canal não exibe" : undefined} />
        <Stat label="Visualizações totais" value={compact(m.views)} />
        <Stat label="Vídeos publicados" value={nf(m.videoCount)} hint={`${m.collectedVideos} coletados`} />
        <Stat label="Vídeos por semana (90 dias)" value={nf(m.uploadsPerWeek90d, 1)} hint={m.medianDaysBetweenUploads !== null ? `mediana de ${nf(m.medianDaysBetweenUploads, 1)} dia(s) entre vídeos` : undefined} />
        <Stat label="Mediana de visualizações" value={compact(m.medianViewsRecent)} hint="últimos 30 vídeos" />
        <Stat label="Visualizações/dia (mediana)" value={nf(m.medianViewsPerDayRecent, 1)} hint="desde a publicação" />
        <Stat label="Último vídeo" value={dt(m.lastUploadAt)} />
        <Stat label="Título médio" value={`${nf(m.avgTitleChars)} caracteres`} />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <BarList title="Formatos (pela duração pública)" subtitle="curto ≤ 3 min · médio ≤ 20 min · longo > 20 min" rows={formats.map(([k, v]) => ({ label: k, value: v }))} format={(n) => nf(n)} />
        <Columns title="Publicações por dia da semana" subtitle="Vídeos coletados (UTC)" data={m.weekdays.map((v, i) => ({ label: WEEK[i]!, value: v }))} />
      </div>
      {m.topWords.length > 0 && (
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Termos mais frequentes em títulos e tags</p>
          <div className="mt-1 flex flex-wrap gap-1.5">{m.topWords.map((w) => <Badge key={w.term} tone="neutral">{w.term} · {w.count}</Badge>)}</div>
        </div>
      )}
    </div>
  );
}

function Videos({ c }: { c: SpyChannelDTO }) {
  const [sort, setSort] = useState("recent");
  const vids = useQuery({ queryKey: ["spy", "videos", c.id, sort], queryFn: () => spyApi.videos(c.id, sort), enabled: Boolean(c.lastSyncedAt) });
  const [hist, setHist] = useState<string | null>(null);
  const h = useQuery({ queryKey: ["spy", "vhist", hist ?? ""], queryFn: () => spyApi.videoHistory(hist!), enabled: Boolean(hist) });
  const top = useSpyMutation(() => spyApi.topVideos(c.id));
  if (!c.lastSyncedAt) return <p className="text-sm text-fg-muted">Aguardando a primeira coleta.</p>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field id="v-sort" label="Ordenar" className="w-56"><Sel id="v-sort" value={sort} onChange={(e) => setSort(e.target.value)}><option value="recent">Mais recentes</option><option value="views">Mais visualizações</option><option value="perDay">Visualizações por dia</option></Sel></Field>
        <Button leftIcon={<Search size={15} />} loading={top.isPending} onClick={() => top.mutate(undefined, { onSuccess: () => setSort("views") })}>Buscar os mais vistos de todos os tempos (101 unidades)</Button>
      </div>
      {top.isError && <InlineAlert>{errorMessage(top.error)}</InlineAlert>}
      {vids.isLoading ? <LoadingState /> : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-xs" aria-label="Vídeos coletados">
            <thead><tr className="text-fg-subtle">{["", "Título", "Publicado", "Formato", "Visualizações", "Por dia", "Curtidas", "Comentários", ""].map((x, i) => <th key={i} className="px-2 py-1.5 font-medium">{x}</th>)}</tr></thead>
            <tbody>
              {(vids.data ?? []).map((v) => (
                <tr key={v.id} className="border-t border-line align-middle" data-testid="video-row">
                  <td className="px-2 py-1.5">{v.thumbnailUrl && <img src={v.thumbnailUrl} alt="" className="h-9 w-16 rounded object-cover" loading="lazy" />}</td>
                  <td className="max-w-80 px-2 py-1.5"><a href={`https://www.youtube.com/watch?v=${v.youtubeVideoId}`} target="_blank" rel="noreferrer noopener" className="hover:underline">{v.title}</a>{v.isNew && <Badge tone="brand" className="ml-1">novo</Badge>}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{dt(v.publishedAt)}</td>
                  <td className="px-2 py-1.5">{v.format}</td>
                  <td className="px-2 py-1.5 tabular-nums">{nf(v.views)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{nf(v.viewsPerDay, 1)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{v.likes === null ? "oculto" : nf(v.likes)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{v.comments === null ? "desativado" : nf(v.comments)}</td>
                  <td className="px-2 py-1.5"><button type="button" className="text-fg-muted underline-offset-2 hover:underline" onClick={() => setHist(hist === v.id ? null : v.id)}>Histórico</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hist && h.data && <LineChart title="Visualizações do vídeo por coleta" subtitle={vids.data?.find((v) => v.id === hist)?.title} points={h.data.map((p) => ({ t: p.takenAt, v: p.views }))} format={(n) => nf(n)} />}
    </div>
  );
}

function Evolution({ c }: { c: SpyChannelDTO }) {
  const snaps = useQuery({ queryKey: ["spy", "snaps", c.id], queryFn: () => spyApi.snapshots(c.id) });
  const [days, setDays] = useState(30);
  const per = useQuery({ queryKey: ["spy", "periods", c.id, days], queryFn: () => spyApi.periods(c.id, days) });
  const pts = snaps.data ?? [];
  const sign = (n: number | null) => (n === null ? "sem histórico" : `${n >= 0 ? "+" : ""}${nf(n)}`);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 md:grid-cols-3">
        <LineChart title="Inscritos" subtitle="Por coleta" points={pts.map((s) => ({ t: s.takenAt, v: s.subscribers }))} format={compact} />
        <LineChart title="Visualizações totais" subtitle="Por coleta" points={pts.map((s) => ({ t: s.takenAt, v: s.views }))} format={compact} />
        <LineChart title="Vídeos publicados" subtitle="Por coleta" points={pts.map((s) => ({ t: s.takenAt, v: s.videoCount }))} format={(n) => nf(n)} />
      </div>
      <Card padding="md" data-testid="periods">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <p className="font-medium">Comparação entre períodos</p>
          <Field id="per-days" label="Período" className="w-44"><Sel id="per-days" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={1}>Último dia</option><option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option><option value={90}>Últimos 90 dias</option></Sel></Field>
        </div>
        {per.data && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label="Comparação entre períodos">
              <thead><tr className="text-xs text-fg-subtle"><th className="py-1 font-medium" />{[`Últimos ${days} dia(s)`, `${days} dia(s) anteriores`].map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                <tr className="border-t border-line"><td className="py-1.5">Vídeos publicados</td><td className="px-2 tabular-nums">{per.data.current.uploads}</td><td className="px-2 tabular-nums">{per.data.previous.uploads}</td></tr>
                <tr className="border-t border-line"><td className="py-1.5">Mediana de visualizações</td><td className="px-2 tabular-nums">{nf(per.data.current.medianViews)}</td><td className="px-2 tabular-nums">{nf(per.data.previous.medianViews)}</td></tr>
              </tbody>
            </table>
            <p className="mt-2 text-sm">Crescimento no período: inscritos {sign(per.data.growth.subscribers)} · visualizações {sign(per.data.growth.views)}</p>
            {per.data.note && <p className="mt-1 text-xs text-fg-subtle">{per.data.note}</p>}
          </div>
        )}
      </Card>
    </div>
  );
}

function Analyses({ c }: { c: SpyChannelDTO }) {
  const local = useQuery({ queryKey: ["spy", "compare", [c.id]], queryFn: () => spyApi.compare([c.id]), enabled: Boolean(c.lastSyncedAt) });
  const vids = useQuery({ queryKey: ["spy", "videos", c.id, "perDay"], queryFn: () => spyApi.videos(c.id, "perDay"), enabled: Boolean(c.lastSyncedAt) });
  const [instr, setInstr] = useState("");
  const [made, setMade] = useState<string | null>(null);
  const create = useSpyMutation((kind: string) => spyApi.createReport({ kind, channelIds: [c.id], instructions: instr, projectId: c.project?.id ?? null }));
  const rep = useQuery({ queryKey: ["spy", "report", made ?? ""], queryFn: () => spyApi.report(made!), enabled: Boolean(made) });
  if (!c.lastSyncedAt) return <p className="text-sm text-fg-muted">Aguardando a primeira coleta.</p>;
  const t = local.data?.channels[0]?.titles;
  return (
    <div className="flex flex-col gap-4">
      {t && (
        <Card padding="md" data-testid="title-stats">
          <p className="font-medium">Títulos — padrões objetivos (sem IA)</p>
          <div className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <span>Média: <b className="tabular-nums">{nf(t.avgChars)}</b> caracteres</span>
            <span>Acima de 70: <b className="tabular-nums">{t.over70Chars}%</b></span>
            <span>Com números: <b className="tabular-nums">{t.withNumbers}%</b></span>
            <span>Perguntas: <b className="tabular-nums">{t.questions}%</b></span>
            <span>Parênteses/colchetes: <b className="tabular-nums">{t.brackets}%</b></span>
            <span>Palavra em CAIXA ALTA: <b className="tabular-nums">{t.allCapsWord}%</b></span>
            <span>Emoji: <b className="tabular-nums">{t.emoji}%</b></span>
            <span>Mais vistos × menos vistos: <b className="tabular-nums">{nf(t.avgCharsTop)}</b> × <b className="tabular-nums">{nf(t.avgCharsBottom)}</b> caracteres</span>
          </div>
          {t.topBigrams.length > 0 && <p className="mt-2 text-xs text-fg-muted">Expressões recorrentes: {t.topBigrams.map((b) => `${b.term} (${b.count})`).join(", ")}</p>}
          {t.mostViewedPerDay.length > 0 && (
            <div className="mt-2"><p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Mais visualizações por dia</p><ol className="mt-1 list-decimal pl-5 text-sm">{t.mostViewedPerDay.slice(0, 5).map((v) => <li key={v.title}>{v.title} <span className="text-xs text-fg-subtle">({nf(v.viewsPerDay, 1)}/dia)</span></li>)}</ol></div>
          )}
        </Card>
      )}
      {vids.data && vids.data.some((v) => v.thumbnailUrl) && (
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Miniaturas com mais visualizações por dia</p>
          <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Miniaturas">
            {vids.data.filter((v) => v.thumbnailUrl).slice(0, 8).map((v) => <li key={v.id}><img src={v.thumbnailUrl!} alt={v.title} className="aspect-video w-full rounded-md bg-ink-700 object-cover" loading="lazy" /><p className="mt-1 line-clamp-2 text-xs text-fg-muted">{v.title}</p></li>)}
          </ul>
        </div>
      )}
      <Card padding="md">
        <p className="font-medium">Análises com IA</p>
        <p className="mt-1 text-xs text-fg-muted">A IA (Agent Core) interpreta os dados coletados e recomenda caminhos originais. Títulos sugeridos parecidos demais com os do concorrente ou longos demais são descartados automaticamente. A análise de thumbnails envia as miniaturas públicas ao modelo de visão; o relatório pode ir para o Knowledge Studio, onde o Thumbnail Architect e os demais agentes autorizados o consultam.</p>
        <Field id="an-instr" label="Orientações (opcional)" className="mt-2"><Input id="an-instr" value={instr} onChange={(e) => setInstr(e.target.value)} placeholder="Ex.: foco em iniciantes" /></Field>
        <div className="mt-2 flex flex-wrap gap-2">
          {(["titles", "thumbnails", "strategy"] as const).map((k) => <Button key={k} leftIcon={<Sparkles size={15} />} loading={create.isPending && create.variables === k} disabled={create.isPending} onClick={() => create.mutate(k, { onSuccess: (r) => setMade(r.id) })}>{REPORT_LABEL[k]}</Button>)}
        </div>
        {create.isError && <InlineAlert className="mt-2">{errorMessage(create.error)}</InlineAlert>}
      </Card>
      {rep.data && <ReportView report={rep.data} onDeleted={() => setMade(null)} />}
    </div>
  );
}

function OwnerMetricsPanel({ c }: { c: SpyChannelDTO }) {
  const [f, setF] = useState({ period: "Últimos 28 dias", ctrPct: "", avgViewDurationSec: "", avgViewPct: "", impressions: "", notes: "" });
  const n = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")));
  const save = useSpyMutation(() => spyApi.ownerMetrics(c.id, { period: f.period, ctrPct: n(f.ctrPct), avgViewDurationSec: n(f.avgViewDurationSec), avgViewPct: n(f.avgViewPct), impressions: n(f.impressions), notes: f.notes }));
  const imp = useSpyMutation(() => spyApi.importOwnerMetrics(c.id));
  return (
    <div className="flex flex-col gap-3" data-testid="owner-metrics">
      <p className="text-sm text-fg-muted">Estas métricas não são públicas e nunca são atribuídas aos concorrentes. Importe do YouTube Analytics (se o canal estiver conectado e o compartilhamento com o SpySEO liberado) ou informe a partir do YouTube Studio. Cada registro mostra a fonte.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button loading={imp.isPending} onClick={() => imp.mutate(undefined)}>Importar do YouTube Analytics (últimos 28 dias)</Button>
        {imp.isError && <InlineAlert className="w-full">{errorMessage(imp.error)}</InlineAlert>}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="om-period" label="Período"><Input id="om-period" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} /></Field>
        <Field id="om-ctr" label="CTR (%)"><Input id="om-ctr" inputMode="decimal" value={f.ctrPct} onChange={(e) => setF({ ...f, ctrPct: e.target.value })} /></Field>
        <Field id="om-imp" label="Impressões"><Input id="om-imp" inputMode="numeric" value={f.impressions} onChange={(e) => setF({ ...f, impressions: e.target.value })} /></Field>
        <Field id="om-avd" label="Duração média (segundos)"><Input id="om-avd" inputMode="numeric" value={f.avgViewDurationSec} onChange={(e) => setF({ ...f, avgViewDurationSec: e.target.value })} /></Field>
        <Field id="om-avp" label="Porcentagem média assistida (%)"><Input id="om-avp" inputMode="decimal" value={f.avgViewPct} onChange={(e) => setF({ ...f, avgViewPct: e.target.value })} /></Field>
        <Field id="om-notes" label="Observações"><Input id="om-notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <div><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Registrar métricas</Button></div>
      {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
      {c.ownerMetrics.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-xs" aria-label="Métricas informadas por você">
            <thead><tr className="text-fg-subtle">{["Registrado em", "Fonte", "Período", "CTR", "Impressões", "Duração média", "% assistida"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>{[...c.ownerMetrics].reverse().map((m) => <tr key={m.informedAt} className="border-t border-line"><td className="px-2 py-1.5">{dt(m.informedAt, true)}</td><td className="px-2">{m.source === "youtube_analytics" ? "YouTube Analytics (autorizado)" : "Informado por você"}</td><td className="px-2">{m.period}</td><td className="px-2 tabular-nums">{m.ctrPct === null ? "—" : `${nf(m.ctrPct, 1)}%`}</td><td className="px-2 tabular-nums">{nf(m.impressions)}</td><td className="px-2 tabular-nums">{m.avgViewDurationSec === null ? "—" : `${nf(m.avgViewDurationSec)} s`}</td><td className="px-2 tabular-nums">{m.avgViewPct === null ? "—" : `${nf(m.avgViewPct, 1)}%`}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Settings({ c, onRemoved }: { c: SpyChannelDTO; onRemoved: () => void }) {
  const refs = useRefs();
  const [f, setF] = useState({ category: c.category, niche: c.niche, notes: c.notes, tags: c.tags.join(", "), monitor: c.monitor, role: c.role, projectId: c.project?.id ?? "", channelId: c.channel?.id ?? "" });
  const [confirm, setConfirm] = useState(false);
  const save = useSpyMutation(() => spyApi.update(c.id, { ...f, tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean), projectId: f.projectId || null, channelId: f.channelId || null }));
  const arch = useSpyMutation(() => spyApi.update(c.id, { archived: !c.archived }));
  const del = useSpyMutation(() => spyApi.remove(c.id));
  return (
    <div className="flex flex-col gap-3" data-testid="settings">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="st-mon" label="Monitoramento"><Sel id="st-mon" value={f.monitor} onChange={(e) => setF({ ...f, monitor: e.target.value as Monitor })}>{(Object.keys(MONITOR_LABEL) as Monitor[]).map((m) => <option key={m} value={m}>{MONITOR_LABEL[m]}</option>)}</Sel></Field>
        <Field id="st-role" label="Papel"><Sel id="st-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as "competitor" })}><option value="competitor">Concorrente</option><option value="protagonist">Meu canal (protagonista)</option></Sel></Field>
        <Field id="st-cat" label="Categoria"><Input id="st-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
        <Field id="st-niche" label="Nicho"><Input id="st-niche" value={f.niche} onChange={(e) => setF({ ...f, niche: e.target.value })} /></Field>
        <Field id="st-tags" label="Etiquetas"><Input id="st-tags" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></Field>
        <Field id="st-proj" label="Projeto"><Sel id="st-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
        <Field id="st-ch" label="Canal da plataforma (Channel Architect)"><Sel id="st-ch" value={f.channelId} onChange={(e) => setF({ ...f, channelId: e.target.value })}><option value="">Nenhum</option>{(refs.channels.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
      </div>
      <Field id="st-notes" label="Anotações"><Textarea id="st-notes" rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Salvar</Button>
        <Button leftIcon={c.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />} loading={arch.isPending} onClick={() => arch.mutate(undefined)}>{c.archived ? "Reativar" : "Arquivar"}</Button>
        <Button variant="ghost" leftIcon={<Trash2 size={15} />} onClick={() => setConfirm(true)}>Excluir</Button>
      </div>
      {save.isSuccess && <InlineAlert tone="success">Alterações salvas.</InlineAlert>}
      {(save.error ?? arch.error ?? del.error) && <InlineAlert>{errorMessage(save.error ?? arch.error ?? del.error)}</InlineAlert>}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Excluir canal?" description="Remove o canal, o histórico de coletas e os eventos. Relatórios já gerados continuam." confirmLabel="Excluir" onConfirm={() => del.mutate(undefined, { onSuccess: onRemoved })} />
    </div>
  );
}

/** Perfil de um canal acompanhado. */
export function ChannelPage({ id, onNavigate, initialTab }: { id: string; onNavigate: (h: string) => void; initialTab?: string | null }) {
  const q = useChannel(id);
  const [tab, setTab] = useState(initialTab || "geral");
  const sync = useSpyMutation(() => spyApi.sync(id));
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  const c = q.data!;
  const tabs = [{ id: "geral", label: "Visão geral" }, { id: "videos", label: "Vídeos" }, { id: "evolucao", label: "Evolução" }, { id: "analises", label: "Análises" }, { id: "historico", label: "Histórico" }, { id: "relatorios", label: "Relatórios" }, ...(c.role === "protagonist" ? [{ id: "metricas", label: "Métricas do seu canal" }] : []), { id: "ajustes", label: "Ajustes" }];
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <button type="button" className="inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg" onClick={() => onNavigate("/spyseo")}><ChevronLeft size={15} />SpySEO</button>
      <div className="mt-3 flex flex-wrap items-start gap-4">
        {c.thumbnailUrl ? <img src={c.thumbnailUrl} alt="" className="size-14 rounded-full bg-ink-700 object-cover" /> : <div className="size-14 rounded-full bg-ink-700" />}
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">{c.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            {c.role === "protagonist" ? <Badge tone="brand">Seu canal</Badge> : <Badge tone="outline">Concorrente</Badge>}
            {c.category && <Badge tone="neutral">{c.category}</Badge>}
            {c.niche && <Badge tone="neutral">{c.niche}</Badge>}
            {c.tags.map((t) => <Badge key={t} tone="outline">{t}</Badge>)}
            {c.archived && <Badge tone="warning">Arquivado</Badge>}
            <a href={c.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-fg-muted hover:text-fg">{c.handle ?? "YouTube"}<ExternalLink size={12} /></a>
          </div>
          <p className="mt-1 text-xs text-fg-subtle" data-testid="sync-status">
            {c.syncing ? "Coletando dados públicos…" : `Última coleta: ${dt(c.lastSyncedAt, true)}`} · Monitoramento: {MONITOR_LABEL[c.monitor]}{c.nextSyncAt && c.monitor !== "none" ? ` · próxima coleta: ${dt(c.nextSyncAt, true)}` : ""} · Fonte: YouTube Data API
          </p>
        </div>
        <Button leftIcon={<RotateCw size={15} />} loading={sync.isPending || c.syncing} disabled={c.syncing} onClick={() => sync.mutate(undefined)}>Atualizar agora</Button>
      </div>
      {c.lastError && !c.syncing && <InlineAlert tone="warning" className="mt-3">{c.lastError}</InlineAlert>}
      {sync.isError && <InlineAlert className="mt-3">{errorMessage(sync.error)}</InlineAlert>}
      <div className="mt-3"><QuotaBar /></div>
      <Tabs className="mt-4" items={tabs} value={tab} onChange={setTab} />
      <div className="mt-4">
        {tab === "geral" ? <Overview c={c} /> : tab === "videos" ? <Videos c={c} /> : tab === "evolucao" ? <Evolution c={c} /> : tab === "analises" ? <Analyses c={c} /> : tab === "historico" ? <EventList channelId={c.id} /> : tab === "relatorios" ? <ReportList channelId={c.id} /> : tab === "metricas" ? <OwnerMetricsPanel c={c} /> : <Settings key={c.id} c={c} onRemoved={() => onNavigate("/spyseo")} />}
      </div>
    </div>
  );
}
