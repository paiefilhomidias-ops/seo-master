"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KPIS } from "@seo-master/contracts";
import { Badge, Card, ErrorState, LineChart, LoadingState, errorMessage } from "@seo-master/ui";
import { ChevronLeft, ExternalLink } from "@seo-master/ui/icons";
import { dt, duration, fmtUnit, nf, ytaApi, type Filters } from "./api";
import { FilterBar, KpiCard, periodReady } from "./parts";

/** Página individual do vídeo: período × anterior, evolução, total desde a publicação e retenção. */
export function VideoPage({ connectionId, videoId, onNavigate }: { connectionId: string; videoId: string; onNavigate: (h: string) => void }) {
  const [f, setF] = useState<Filters>({ period: { preset: "28" }, content: "all" });
  const [focus, setFocus] = useState("views");
  const q = useQuery({ queryKey: ["yta", "video", connectionId, videoId, f.period], queryFn: () => ytaApi.video(connectionId, videoId, f.period), enabled: periodReady(f.period) });
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-8 sm:py-8">
      <button type="button" className="inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg" onClick={() => onNavigate(`/metricas/${connectionId}`)}><ChevronLeft size={15} />Voltar ao canal</button>
      {q.isLoading ? <LoadingState label="Consultando o YouTube Analytics…" /> : q.isError ? <ErrorState description={errorMessage(q.error)} /> : (() => {
        const d = q.data!;
        const v = d.video;
        const kpis = d.dashboard.kpis.filter((k) => k.availability.status !== "not_applicable");
        const k = kpis.find((x) => x.key === focus) ?? kpis[0]!;
        return (
          <div className="mt-3 flex flex-col gap-4" data-testid="video-page">
            <div className="flex flex-wrap items-start gap-4">
              {v.thumbnailUrl && <img src={v.thumbnailUrl} alt="" className="aspect-video w-56 max-w-full rounded-lg bg-ink-700 object-cover" />}
              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-semibold tracking-tight">{v.title}</h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                  <Badge tone="neutral">{v.typeLabel}</Badge>
                  <span>Publicado em {dt(v.publishedAt)}</span>
                  <span>· duração {duration(v.durationSec)}</span>
                  <a className="inline-flex items-center gap-1 hover:text-fg" href={`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noreferrer noopener">Abrir no YouTube <ExternalLink size={12} /></a>
                </div>
                <p className="mt-1 text-xs text-fg-subtle">Contagem atual (YouTube Data API, {dt(v.statsAt, true)}): {nf(v.views)} visualizações · {nf(v.likes)} curtidas · {nf(v.comments)} comentários</p>
              </div>
            </div>
            {d.lifetime && (
              <Card padding="md" data-testid="lifetime">
                <p className="font-medium">Desde a publicação <span className="text-xs font-normal text-fg-subtle">({dt(d.lifetime.range.from)} a {dt(d.lifetime.range.to)}, YouTube Analytics API)</span></p>
                <div className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
                  <span>Visualizações<b className="block tabular-nums">{nf(d.lifetime.views)}</b></span>
                  <span>Engajadas<b className="block tabular-nums">{nf(d.lifetime.engagedViews)}</b></span>
                  <span>Horas assistidas<b className="block tabular-nums">{nf((d.lifetime.minutes ?? 0) / 60, 1)}</b></span>
                  <span>Duração média<b className="block tabular-nums">{duration(d.lifetime.averageViewDuration)}</b></span>
                  <span>% assistido<b className="block tabular-nums">{d.lifetime.averageViewPercentage === null ? "—" : `${nf(d.lifetime.averageViewPercentage, 1)}%`}</b></span>
                  <span>Inscritos (página)<b className="block tabular-nums">{nf(d.lifetime.subscribersGained)}</b></span>
                </div>
              </Card>
            )}
            <FilterBar f={f} onChange={setF} showContent={false} showPublished={false} />
            <p className="text-xs text-fg-subtle">Período: {dt(d.dashboard.period.from)} a {dt(d.dashboard.period.to)} · comparado com {dt(d.dashboard.previousPeriod.from)} a {dt(d.dashboard.previousPeriod.to)}. Inscritos ganhos/perdidos contam só os feitos na página deste vídeo.</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Indicadores do vídeo">{kpis.map((x) => <KpiCard key={x.key} k={x} currency={d.dashboard.currency} period={d.dashboard.period} selected={x.key === k.key} onSelect={() => setFocus(x.key)} />)}</div>
            {(k.availability.status === "available" || k.availability.status === "partial") && <LineChart title={`${k.label} — evolução diária do vídeo`} subtitle={k.sourceLabel} height={200} points={k.series.map((s) => ({ t: `${s.day}T12:00:00`, v: s.value }))} format={(n) => fmtUnit(n, KPIS.find((x) => x.key === k.key)?.unit ?? "count", d.dashboard.currency)} />}
            <div className="grid gap-3 md:grid-cols-2" data-testid="retention">
              {d.retention ? (
                <>
                  <LineChart title="Retenção de público" subtitle="Fração das visualizações assistindo cada ponto do vídeo (0–100% da duração)" xKind="ratio" points={d.retention.map((p) => ({ t: String(p.at), v: Math.round(p.watchRatio * 1000) / 10 }))} format={(n) => `${nf(n, 1)}%`} />
                  <LineChart title="Retenção relativa" subtitle="0–1 contra vídeos de duração parecida no YouTube (0,5 = mediana)" xKind="ratio" points={d.retention.map((p) => ({ t: String(p.at), v: p.relative }))} format={(n) => nf(n, 2)} />
                </>
              ) : null}
              <p className="text-xs text-fg-subtle md:col-span-2">{d.retentionNote} O eixo horizontal das curvas é a posição no vídeo (0% = início, 100% = fim).</p>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
