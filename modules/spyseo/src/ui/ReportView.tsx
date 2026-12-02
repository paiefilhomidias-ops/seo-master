"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SpyReportDTO } from "@seo-master/contracts";
import { Badge, Button, ConfirmDialog, Field, InlineAlert, cn, errorMessage } from "@seo-master/ui";
import { Download, Trash2 } from "@seo-master/ui/icons";
import { compact, dt, nf, spyApi, useRefs, useSpyMutation } from "./api";

export const REPORT_LABEL: Record<string, string> = { titles: "Análise de títulos", thumbnails: "Análise de thumbnails", strategy: "Estratégia de conteúdo", strategic: "Relatório estratégico", comparison: "Comparação de canais", digest: "Resumo do monitoramento" };
const KEY_LABEL: Record<string, string> = {
  structures: "Estruturas recorrentes", recurringThemes: "Temas recorrentes", keywordUse: "Uso de palavras-chave", clarity: "Clareza", curiosity: "Curiosidade", valuePropositions: "Promessas de valor",
  communicationPatterns: "Padrões de comunicação", popularTraits: "O que os títulos mais vistos têm em comum", opportunities: "Oportunidades", originalTitles: "Títulos originais sugeridos",
  composition: "Composição", colors: "Cores", typography: "Tipografia", contrast: "Contraste", elements: "Elementos", informationDensity: "Densidade de informação", visualIdentity: "Identidade visual",
  recurringPatterns: "Padrões recorrentes", perChannel: "Coerência por canal", originalIdeas: "Ideias originais", avoid: "Evitar",
  topics: "Temas", series: "Séries", formats: "Formatos", approaches: "Abordagens", highInterestThemes: "Temas com mais visualizações públicas", cadence: "Frequência", strategyChanges: "Mudanças de estratégia",
  gaps: "Lacunas de conteúdo", videoIdeas: "Ideias de vídeo", summary: "Resumo", patterns: "Padrões", strategies: "Estratégias observadas", evolution: "Evolução",
  thumbnailRecommendations: "Recomendações de thumbnail", differentials: "Diferenciais",
};

function Item({ v }: { v: unknown }) {
  if (typeof v === "string") return <>{v}</>;
  const o = v as Record<string, string>;
  if ("text" in o) return <>{o.text}{o.basedOn && <span className="block text-xs text-fg-subtle">Base: {o.basedOn}</span>}</>;
  if ("title" in o) return <><span className="font-medium">{o.title}</span>{(o.rationale || o.angle) && <span className="block text-xs text-fg-muted">{o.rationale || o.angle}</span>}</>;
  if ("idea" in o) return <><span className="font-medium">{o.idea}</span><span className="block text-xs text-fg-muted">{o.how}</span></>;
  if ("topic" in o) return <><span className="font-medium">{o.topic}</span><span className="block text-xs text-fg-muted">{o.why}</span></>;
  if ("channel" in o) return <><span className="font-medium">{o.channel}: </span>{o.coherence || o.observation}</>;
  return <>{Object.values(o).join(" — ")}</>;
}
/** Renderiza a saída estruturada da IA (interpretação ou recomendações). */
export function Structured({ data }: { data: Record<string, unknown> }) {
  return (
    <div className="flex flex-col gap-3">
      {Object.entries(data).map(([k, v]) => {
        if (Array.isArray(v) && !v.length) return null;
        return (
          <div key={k}>
            <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{KEY_LABEL[k] ?? k}</p>
            {Array.isArray(v) ? <ul className="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm" aria-label={KEY_LABEL[k] ?? k}>{v.map((x, i) => <li key={i}><Item v={x} /></li>)}</ul> : <p className="mt-1 text-sm">{String(v)}</p>}
          </div>
        );
      })}
    </div>
  );
}

type Collected = { collectedAt?: string; channels?: { title: string; role: string; metrics: { subscribers: number | null; views: number | null; videoCount: number | null; collectedVideos: number; uploadsPerWeek90d: number | null; medianViewsRecent: number | null; medianViewsPerDayRecent: number | null; avgTitleChars: number | null }; ownerMetrics: { period: string; ctrPct: number | null; avgViewPct: number | null; source?: string } | null }[]; thumbnails?: string[]; channel?: string; events?: { detail: string; at: string }[]; newVideos?: { title: string; views: number | null }[]; period?: { days: number; current: { uploads: number }; previous: { uploads: number }; growth: { subscribers: number | null; views: number | null } } };

function CollectedView({ c }: { c: Collected }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      {c.collectedAt && <p className="text-xs text-fg-subtle">Calculado pelo servidor em {dt(c.collectedAt, true)} a partir da YouTube Data API.</p>}
      {c.channels && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs" aria-label="Dados coletados por canal">
            <thead><tr className="text-fg-subtle">{["Canal", "Inscritos", "Visualizações", "Vídeos", "Coletados", "Vídeos/semana (90d)", "Mediana de visualizações", "Visualizações/dia (mediana)", "Título (média de caracteres)"].map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {c.channels.map((x) => (
                <tr key={x.title} className="border-t border-line">
                  <td className="px-2 py-1.5">{x.title}{x.role === "protagonist" && <Badge tone="outline" className="ml-1">seu canal</Badge>}</td>
                  <td className="px-2 tabular-nums">{x.metrics.subscribers === null ? "oculto" : compact(x.metrics.subscribers)}</td>
                  <td className="px-2 tabular-nums">{compact(x.metrics.views)}</td>
                  <td className="px-2 tabular-nums">{nf(x.metrics.videoCount)}</td>
                  <td className="px-2 tabular-nums">{x.metrics.collectedVideos}</td>
                  <td className="px-2 tabular-nums">{nf(x.metrics.uploadsPerWeek90d, 1)}</td>
                  <td className="px-2 tabular-nums">{compact(x.metrics.medianViewsRecent)}</td>
                  <td className="px-2 tabular-nums">{nf(x.metrics.medianViewsPerDayRecent, 1)}</td>
                  <td className="px-2 tabular-nums">{nf(x.metrics.avgTitleChars)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {c.channels?.some((x) => x.ownerMetrics) && (
        <p className="text-xs text-fg-muted">{c.channels.find((x) => x.ownerMetrics)!.ownerMetrics!.source === "youtube_analytics" ? "Importado do YouTube Analytics" : "Informado por você"} ({c.channels.find((x) => x.ownerMetrics)!.ownerMetrics!.period}): CTR {nf(c.channels.find((x) => x.ownerMetrics)!.ownerMetrics!.ctrPct, 1)}% · porcentagem média assistida {nf(c.channels.find((x) => x.ownerMetrics)!.ownerMetrics!.avgViewPct, 1)}%</p>
      )}
      {c.thumbnails && <p className="text-xs text-fg-muted">Miniaturas analisadas: {c.thumbnails.join("; ")}</p>}
      {c.period && (
        <p>Últimos {c.period.days} dia(s): {c.period.current.uploads} vídeo(s) publicados (antes: {c.period.previous.uploads}). Inscritos: {c.period.growth.subscribers === null ? "sem histórico suficiente ou oculto" : `${c.period.growth.subscribers >= 0 ? "+" : ""}${nf(c.period.growth.subscribers)}`}; visualizações: {c.period.growth.views === null ? "sem histórico suficiente" : `${c.period.growth.views >= 0 ? "+" : ""}${nf(c.period.growth.views)}`}.</p>
      )}
      {c.newVideos && <div><p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Vídeos novos no período</p>{c.newVideos.length ? <ul className="mt-1 list-disc pl-5">{c.newVideos.map((v) => <li key={v.title}>{v.title} — {nf(v.views)} visualizações</li>)}</ul> : <p className="text-fg-muted">Nenhum.</p>}</div>}
      {c.events && c.events.length > 0 && <div><p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Eventos do período</p><ul className="mt-1 list-disc pl-5">{c.events.map((e, i) => <li key={i}>{e.detail}</li>)}</ul></div>}
    </div>
  );
}

const Section = ({ title, tone, children }: { title: string; tone: string; children: React.ReactNode }) => (
  <section className={cn("rounded-lg border p-4", tone)} aria-label={title}>
    <h3 className="mb-3 text-sm font-semibold">{title}</h3>
    {children}
  </section>
);

/** Relatório: dados coletados × interpretação da IA × recomendações, sempre separados. */
export function ReportView({ report: r, onDeleted }: { report: SpyReportDTO; onDeleted?: () => void }) {
  const refs = useRefs();
  const libs = useQuery({ queryKey: ["spy", "ref-libraries"], queryFn: spyApi.libraries });
  const [projectId, setProjectId] = useState("");
  const [libraryId, setLibraryId] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const toProject = useSpyMutation(() => spyApi.toProject(r.id, projectId));
  const toKb = useSpyMutation(() => spyApi.toKnowledge(r.id, libraryId));
  const del = useSpyMutation(() => spyApi.deleteReport(r.id));
  const err = toProject.error ?? toKb.error ?? del.error;
  return (
    <article className="flex flex-col gap-4" data-testid="report">
      <header>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral">{REPORT_LABEL[r.kind]}</Badge>
          {r.project && <Badge tone="outline">Projeto: {r.project.name}</Badge>}
          <span className="text-xs text-fg-subtle">{dt(r.createdAt, true)}{r.period ? ` · período ${r.period}` : ""}</span>
        </div>
        <h2 className="mt-1 text-lg font-semibold">{r.title}</h2>
      </header>
      <Section title="Dados coletados" tone="border-line bg-ink-850"><CollectedView c={r.data.collected as Collected} /></Section>
      {r.data.interpretation ? <Section title="Interpretação da IA" tone="border-line bg-ink-900"><Structured data={r.data.interpretation as Record<string, unknown>} /></Section> : null}
      {r.data.recommendations ? <Section title="Recomendações estratégicas" tone="border-line bg-ink-900"><Structured data={r.data.recommendations as Record<string, unknown>} /></Section> : null}
      {r.data.discarded.length > 0 && (
        <Section title="Sugestões descartadas automaticamente" tone="border-line bg-ink-900">
          <ul className="list-disc pl-5 text-sm text-fg-muted" aria-label="Sugestões descartadas">{r.data.discarded.map((d) => <li key={d}>{d}</li>)}</ul>
        </Section>
      )}
      <Section title="Limitações" tone="border-line bg-ink-900">
        <ul className="list-disc pl-5 text-xs text-fg-muted">{r.data.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
      </Section>
      <div className="flex flex-col gap-3 rounded-lg border border-line p-4">
        <p className="text-sm font-semibold">Exportar e integrar</p>
        <div className="flex flex-wrap items-end gap-2">
          <a href={spyApi.markdownUrl(r.id)} download className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line-strong px-3 text-sm hover:bg-ink-700"><Download size={15} />Baixar Markdown</a>
          <Field id={`proj-${r.id}`} label="Salvar no projeto" className="min-w-44">
            <select id={`proj-${r.id}`} value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm">
              <option value="">Escolha…</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Button disabled={!projectId} loading={toProject.isPending} onClick={() => toProject.mutate(undefined, { onSuccess: () => setDone("Relatório salvo nos arquivos do projeto.") })}>Salvar</Button>
          <Field id={`kb-${r.id}`} label="Enviar ao Knowledge Studio" className="min-w-44">
            <select id={`kb-${r.id}`} value={libraryId} onChange={(e) => setLibraryId(e.target.value)} className="h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm">
              <option value="">Escolha a biblioteca…</option>{(libs.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
          <Button disabled={!libraryId} loading={toKb.isPending} onClick={() => toKb.mutate(undefined, { onSuccess: () => setDone("Relatório enviado como fonte da biblioteca. Os agentes autorizados nela (Thumbnail, Script, SEO…) passam a consultá-lo.") })}>Enviar</Button>
          <Button variant="ghost" leftIcon={<Trash2 size={15} />} onClick={() => setConfirm(true)}>Excluir</Button>
        </div>
        {done && <InlineAlert tone="success">{done}</InlineAlert>}
        {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Excluir relatório?" description="O relatório sai do histórico. Cópias salvas em projetos continuam lá." confirmLabel="Excluir" onConfirm={() => del.mutate(undefined, { onSuccess: () => { setConfirm(false); onDeleted?.(); } })} />
    </article>
  );
}
