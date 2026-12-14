"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Card, ConfirmDialog, ErrorState, GenerationIndicator, InlineAlert, LoadingState, TabPanel, Tabs, cn, errorMessage, usePageMeta } from "@seo-master/ui";
import { Check, Download, ExternalLink, Pause, Play, RotateCcw, Save, ScrollText, Trash2, Wand2, X } from "@seo-master/ui/icons";
import { REVIEW_CRITERIA, type CriterionStatus, type ReviewCriterion, type ReviewIssue, type VoiceoverReviewDTO } from "@seo-master/contracts";
import { voiceApi } from "./api";
import { PlayButton, Sel, usePlayer, type LinkComp } from "./shared";
import { STATUS, fmtT } from "./ReviewHome";
import { reviewApi, useVoiceReview, useReviewMutation, useReviewSync, useReviews } from "./review-api";

export const REVIEW_TABS = ["trechos", "texto", "relatorio", "historico"] as const;
type Tab = (typeof REVIEW_TABS)[number];
const TABS: { id: Tab; label: string }[] = [{ id: "trechos", label: "Trechos" }, { id: "texto", label: "Texto × narração" }, { id: "relatorio", label: "Relatório" }, { id: "historico", label: "Histórico" }];
const SEV: Record<ReviewIssue["severity"], { label: string; tone: "brand" | "warning" | "outline"; bar: string }> = {
  alta: { label: "Alta", tone: "brand", bar: "bg-brand" }, média: { label: "Média", tone: "warning", bar: "bg-warning" }, baixa: { label: "Baixa", tone: "outline", bar: "bg-fg-subtle" },
};
const STATE: Record<CriterionStatus["state"], { label: string; cls: string }> = {
  ok: { label: "ok", cls: "border-success/40 bg-success-soft text-success" },
  atencao: { label: "atenção", cls: "border-warning/40 bg-warning-soft text-warning" },
  problema: { label: "problema", cls: "border-brand-line bg-brand-soft text-fg" },
  nao_avaliado: { label: "não avaliado", cls: "border-line text-fg-subtle" },
};
const ISSUE_STATUS: Record<ReviewIssue["status"], string> = { open: "Em aberto", resolved: "Resolvido", ignored: "Ignorado" };

/** Reprodutor da revisão: um único <audio>; tocar um trecho para sozinho no fim dele. */
function useReviewAudio() {
  const el = useRef<HTMLAudioElement | null>(null);
  const stopAt = useRef<number | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [range, setRange] = useState<string | null>(null);
  const bind = useCallback((a: HTMLAudioElement | null) => {
    el.current = a;
    if (!a) return;
    a.ontimeupdate = () => {
      setT(a.currentTime);
      if (stopAt.current !== null && a.currentTime >= stopAt.current) {
        a.pause();
        stopAt.current = null;
        setRange(null);
      }
    };
    a.onplay = () => setPlaying(true);
    a.onpause = () => setPlaying(false);
  }, []);
  const seek = (s: number) => {
    if (!el.current) return;
    stopAt.current = null;
    setRange(null);
    el.current.currentTime = s;
  };
  const playRange = (key: string, start: number, end: number) => {
    const a = el.current;
    if (!a) return;
    if (range === key && !a.paused) {
      a.pause();
      setRange(null);
      return;
    }
    a.currentTime = Math.max(0, start - 0.15);
    stopAt.current = end + 0.15;
    setRange(key);
    void a.play().catch(() => setRange(null));
  };
  return { bind, t, playing, range, seek, playRange };
}
type Audio = ReturnType<typeof useReviewAudio>;

function Timeline({ r, audio, issues, selected, onSelect }: { r: VoiceoverReviewDTO; audio: Audio; issues: ReviewIssue[]; selected: string | null; onSelect: (id: string) => void }) {
  const dur = r.metrics!.durationSec;
  const env = r.envelope;
  const pct = (s: number) => `${Math.min(100, Math.max(0, (s / dur) * 100))}%`;
  const local = issues.filter((i) => !i.global);
  // Faixas para marcações sobrepostas não se esconderem.
  const lanes: number[] = [];
  const laneOf = new Map<string, number>();
  for (const i of [...local].sort((a, b) => a.start - b.start)) {
    let l = lanes.findIndex((end) => end <= i.start);
    if (l < 0) l = lanes.push(0) - 1;
    lanes[l] = i.end;
    laneOf.set(i.id, l);
  }
  const ticks = Array.from({ length: Math.floor(dur / (dur > 120 ? 30 : dur > 30 ? 10 : 2)) + 1 }, (_, k) => k * (dur > 120 ? 30 : dur > 30 ? 10 : 2));
  return (
    <div className="select-none" data-testid="rv-timeline">
      <div className="relative h-24 cursor-pointer overflow-hidden rounded-md border border-line bg-ink-850" role="slider" tabIndex={0} aria-label="Posição no áudio" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(audio.t)} aria-valuetext={fmtT(audio.t)}
        onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); audio.seek(((e.clientX - b.left) / b.width) * dur); }}
        onKeyDown={(e) => { if (e.key === "ArrowRight") audio.seek(Math.min(dur, audio.t + 2)); if (e.key === "ArrowLeft") audio.seek(Math.max(0, audio.t - 2)); }}>
        {r.silences.map((s, k) => <div key={k} className="absolute inset-y-0 bg-ink-700/50" style={{ left: pct(s.start), width: pct(s.end - s.start) }} aria-hidden />)}
        <svg viewBox={`0 0 ${Math.max(1, env.length)} 100`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full text-fg-muted" aria-hidden>
          <path d={env.map((v, k) => `M${k + 0.5} ${50 - v * 46}V${50 + v * 46}`).join("")} stroke="currentColor" strokeWidth={0.7} vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="absolute inset-y-0 w-0.5 bg-fg" style={{ left: pct(audio.t) }} aria-hidden />
      </div>
      <div className="relative mt-1" style={{ height: `${Math.max(1, lanes.length) * 14 + 4}px` }}>
        {local.map((i) => (
          <button key={i.id} type="button" title={`${fmtT(i.start)}–${fmtT(i.end)} · ${REVIEW_CRITERIA[i.category]} · ${i.title}`} aria-label={`Trecho ${fmtT(i.start)}: ${i.title}`}
            onClick={() => { onSelect(i.id); audio.playRange(i.id, i.start, i.end); }}
            className={cn("absolute h-2.5 min-w-1.5 rounded-sm focus-visible:focus-ring", SEV[i.severity].bar, i.status !== "open" && "opacity-35", selected === i.id && "ring-2 ring-fg")}
            style={{ left: pct(i.start), width: pct(Math.max(0.05, i.end - i.start)), top: `${laneOf.get(i.id)! * 14 + 2}px` }} />
        ))}
      </div>
      <div className="relative h-4 text-[10px] text-fg-subtle" aria-hidden>{ticks.map((s) => <span key={s} className="absolute -translate-x-1/2" style={{ left: pct(s) }}>{fmtT(s).replace(/\.\d$/, "")}</span>)}</div>
    </div>
  );
}

function IssueCard({ r, i, audio, selected, onSelect, checked, onCheck }: { r: VoiceoverReviewDTO; i: ReviewIssue; audio: Audio; selected: boolean; onSelect: () => void; checked: boolean; onCheck: (v: boolean) => void }) {
  const status = useReviewMutation((s: ReviewIssue["status"]) => reviewApi.setIssue(r.id, i.id, s));
  const regen = useReviewMutation(() => reviewApi.regenerate(r.id, i.id), r.id);
  const apply = useReviewMutation(() => reviewApi.applyText(r.id, i.id), r.id);
  const [confirm, setConfirm] = useState<"regen" | "apply" | null>(null);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => { if (selected) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [selected]);
  const sentence = i.sentence !== null ? r.sentences[i.sentence] : null;
  const canRegen = (r.source.kind === "voice_assembly" && i.segmentId) || r.source.kind === "voice_full";
  const err = status.error ?? regen.error ?? apply.error;
  return (
    <li ref={ref} className={cn("rounded-lg border bg-ink-900 p-3", selected ? "border-fg-subtle" : "border-line", i.status !== "open" && "opacity-70")} data-testid="rv-issue">
      <div className="flex flex-wrap items-center gap-2">
        {i.sentence !== null && <input type="checkbox" aria-label={`Selecionar “${i.title}” para o VoiceScript`} checked={checked} onChange={(e) => onCheck(e.target.checked)} />}
        {!i.global ? (
          <button type="button" onClick={() => { onSelect(); audio.playRange(i.id, i.start, i.end); }} aria-label={audio.range === i.id ? "Pausar trecho" : `Ouvir trecho ${fmtT(i.start)}–${fmtT(i.end)}`} className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs tabular-nums focus-visible:focus-ring", audio.range === i.id ? "border-brand bg-brand text-white" : "border-line-strong hover:border-fg-subtle")}>
            {audio.range === i.id ? <Pause size={11} /> : <Play size={11} />} {fmtT(i.start)}–{fmtT(i.end)}
          </button>
        ) : <Badge tone="outline">Arquivo inteiro</Badge>}
        <Badge tone={SEV[i.severity].tone}>{SEV[i.severity].label}</Badge>
        <Badge tone="neutral">{REVIEW_CRITERIA[i.category]}</Badge>
        {i.status !== "open" && <Badge tone="success">{ISSUE_STATUS[i.status]}</Badge>}
        <span className="min-w-0 flex-1 font-medium">{i.title}</span>
      </div>
      <p className="mt-2 text-sm text-fg-muted">{i.explanation}</p>
      {Object.keys(i.evidence).length > 0 && <p className="mt-1 text-xs text-fg-subtle">Medido: {Object.entries(i.evidence).map(([k, v]) => `${k} ${v}`).join(" · ")}</p>}
      {sentence && <p className="mt-2 rounded-md bg-ink-850 px-2 py-1.5 text-sm"><span className="text-xs text-fg-subtle">{sentence.segmentNumber ? `Frase ${sentence.segmentNumber}` : "Frase"}: </span>{sentence.text}</p>}
      <p className="mt-2 text-sm"><span className="font-medium">Sugestão: </span>{i.aiSuggestion ?? i.suggestion}</p>
      {i.alternativeText && <p className="mt-1 rounded-md border border-success/30 bg-success-soft px-2 py-1.5 text-sm"><span className="text-xs text-fg-subtle">Versão alternativa: </span>{i.alternativeText}</p>}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {i.status === "open" ? (
          <>
            <Button size="sm" variant="secondary" leftIcon={<Check size={13} />} loading={status.isPending && status.variables === "resolved"} onClick={() => status.mutate("resolved")}>Resolvido</Button>
            <Button size="sm" variant="ghost" leftIcon={<X size={13} />} loading={status.isPending && status.variables === "ignored"} onClick={() => status.mutate("ignored")}>Ignorar</Button>
          </>
        ) : <Button size="sm" variant="ghost" leftIcon={<RotateCcw size={13} />} onClick={() => status.mutate("open")}>Reabrir</Button>}
        {canRegen && <Button size="sm" variant="secondary" leftIcon={<Wand2 size={13} />} loading={regen.isPending} onClick={() => setConfirm("regen")}>{r.source.kind === "voice_full" ? "Gerar nova narração inteira" : "Regenerar esta frase"}</Button>}
        {i.alternativeText && i.segmentId && <Button size="sm" variant="ghost" loading={apply.isPending} onClick={() => setConfirm("apply")}>Usar versão alternativa na frase</Button>}
      </div>
      {regen.isSuccess && <p className="mt-2 text-xs text-success">Nova versão pedida. Ela aparece em “Frases no Sentence Sync” para você ouvir e aprovar; a atual continua em uso até lá.</p>}
      {apply.isSuccess && <p className="mt-2 text-xs text-success">Texto da frase alterado no Sentence Sync (a frase fica desatualizada até você regenerá-la).</p>}
      {err && <InlineAlert className="mt-2">{errorMessage(err)}</InlineAlert>}
      <ConfirmDialog open={confirm === "regen"} onClose={() => setConfirm(null)} title={r.source.kind === "voice_full" ? "Gerar nova narração inteira?" : `Regenerar a frase${sentence?.segmentNumber ? ` ${sentence.segmentNumber}` : ""}?`}
        description="Uma nova versão será gerada na ElevenLabs (consome créditos). A versão atual continua em uso e preservada até você aprovar a nova; as demais frases não mudam."
        confirmLabel="Gerar nova versão" tone="primary" onConfirm={() => { setConfirm(null); regen.mutate(undefined); }} />
      <ConfirmDialog open={confirm === "apply"} onClose={() => setConfirm(null)} title="Usar a versão alternativa?"
        description={`O texto da frase no Sentence Sync passa a ser: “${i.alternativeText ?? ""}”. O áudio não muda até você regenerar a frase.`}
        confirmLabel="Alterar texto" tone="primary" onConfirm={() => { setConfirm(null); apply.mutate(undefined); }} />
    </li>
  );
}

function SyncPanel({ r, Link }: { r: VoiceoverReviewDTO; Link: LinkComp }) {
  const sync = useReviewSync(r.id, Boolean(r.source.voiceProjectId));
  const decide = useReviewMutation((p: { takeId: string; decision: "approve" | "discard"; full: boolean }) => reviewApi.decideTake(r.id, p), r.id);
  const player = usePlayer();
  if (!r.source.voiceProjectId) return null;
  const d = sync.data;
  const pending = (d?.segments ?? []).filter((s) => s.candidate || s.status === "queued" || s.status === "generating" || (s.analyzedTakeId && s.current && s.current.takeId !== s.analyzedTakeId));
  const fullPending = d?.full && (d.full.candidate || ["queued", "generating"].includes(d.full.status));
  return (
    <Card padding="md" className="flex flex-col gap-2" data-testid="rv-sync">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Frases no Sentence Sync</h3>
        <span className="flex-1" />
        <Link href={`/narracao/${r.source.voiceProjectId}`} className="inline-flex items-center gap-1 text-xs text-brand underline">Abrir narração <ExternalLink size={11} /></Link>
      </div>
      {sync.isLoading ? <LoadingState /> : sync.isError ? <InlineAlert>{errorMessage(sync.error)}</InlineAlert> : !pending.length && !fullPending ? (
        <p className="text-xs text-fg-subtle">Nenhuma nova versão aguardando aprovação. Use “Regenerar esta frase” em um trecho para gerar outra versão só daquela frase.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {pending.map((s) => (
            <li key={s.segmentId} className="rounded-md border border-line p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Frase {s.number}</span>
                {(s.status === "queued" || s.status === "generating") && <GenerationIndicator label="Gerando nova versão" />}
                {s.analyzedTakeId && s.current && s.current.takeId !== s.analyzedTakeId && !s.candidate && <Badge tone="success">Versão nova em uso (analise de novo para comparar)</Badge>}
              </div>
              <p className="mt-1 text-fg-muted">{s.text}</p>
              {s.candidate && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {s.current && <><PlayButton player={player} url={voiceApi.fileUrl(s.current.fileId)} k={`c${s.segmentId}`} label={`versão em uso da frase ${s.number}`} /><span className="text-xs text-fg-subtle">em uso</span></>}
                  <PlayButton player={player} url={voiceApi.fileUrl(s.candidate.fileId)} k={`n${s.segmentId}`} label={`nova versão da frase ${s.number}`} /><span className="text-xs text-fg-subtle">nova</span>
                  <span className="flex-1" />
                  <Button size="sm" variant="primary" leftIcon={<Check size={13} />} loading={decide.isPending && decide.variables?.takeId === s.candidate.takeId && decide.variables.decision === "approve"} onClick={() => decide.mutate({ takeId: s.candidate!.takeId, decision: "approve", full: false })}>Aprovar e substituir</Button>
                  <Button size="sm" variant="ghost" leftIcon={<X size={13} />} onClick={() => decide.mutate({ takeId: s.candidate!.takeId, decision: "discard", full: false })}>Descartar</Button>
                </div>
              )}
            </li>
          ))}
          {fullPending && (
            <li className="rounded-md border border-line p-2 text-sm">
              <span className="font-medium">Narração inteira</span>{" "}
              {!d!.full!.candidate ? <GenerationIndicator label="Gerando nova versão" /> : (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {d!.full!.current && <PlayButton player={player} url={voiceApi.fileUrl(d!.full!.current.fileId)} k="fc" label="narração em uso" />}
                  <PlayButton player={player} url={voiceApi.fileUrl(d!.full!.candidate.fileId)} k="fn" label="nova narração" />
                  <span className="flex-1" />
                  <Button size="sm" variant="primary" onClick={() => decide.mutate({ takeId: d!.full!.candidate!.takeId, decision: "approve", full: true })}>Aprovar e substituir</Button>
                  <Button size="sm" variant="ghost" onClick={() => decide.mutate({ takeId: d!.full!.candidate!.takeId, decision: "discard", full: true })}>Descartar</Button>
                </div>
              )}
            </li>
          )}
        </ul>
      )}
      {decide.isError && <InlineAlert>{errorMessage(decide.error)}</InlineAlert>}
      {pending.some((s) => s.analyzedTakeId && s.current && s.current.takeId !== s.analyzedTakeId) && <p className="text-xs text-fg-subtle">Para ouvir o resultado na montagem, monte a narração de novo no Sentence Sync e use “Nova análise”.</p>}
    </Card>
  );
}

function TextTab({ r, audio }: { r: VoiceoverReviewDTO; audio: Audio }) {
  if (!r.sentences.length) return <p className="text-sm text-fg-muted">Sem roteiro associado e sem transcrição: não há texto para comparar.</p>;
  return (
    <div className="flex flex-col gap-2">
      {!r.transcript && <InlineAlert tone="neutral">Sem transcrição nesta análise: o texto aparece para consulta, sem comparação palavra a palavra.</InlineAlert>}
      <ol className="flex flex-col gap-2" aria-label="Frases: roteiro e narração">
        {r.sentences.map((s) => (
          <li key={s.index} className="rounded-md border border-line bg-ink-900 p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              {s.start !== null && s.end !== null ? (
                <button type="button" onClick={() => audio.playRange(`s${s.index}`, s.start!, s.end!)} aria-label={`Ouvir frase ${s.index + 1}`} className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs tabular-nums focus-visible:focus-ring", audio.range === `s${s.index}` ? "border-brand bg-brand text-white" : "border-line-strong")}>
                  {audio.range === `s${s.index}` ? <Pause size={11} /> : <Play size={11} />} {fmtT(s.start)}
                </button>
              ) : <span className="text-xs text-fg-subtle">sem tempo</span>}
              <span className="text-xs text-fg-subtle">{s.segmentNumber ? `Frase ${s.segmentNumber}` : `Frase ${s.index + 1}`}{s.wpm ? ` · ${s.wpm} palavras/min` : ""}{s.f0Hz ? ` · ${s.f0Hz} Hz` : ""}</span>
            </div>
            <p className="mt-1"><span className="text-xs text-fg-subtle">Roteiro: </span>{s.text}</p>
            {r.transcript && <p className="mt-0.5 text-fg-muted"><span className="text-xs text-fg-subtle">Ouvido: </span>{s.heard || "—"}</p>}
            {(s.substituted.length > 0 || s.missing.length > 0 || s.extra.length > 0) && (
              <p className="mt-1 text-xs">
                {s.substituted.map((x, k) => <span key={k} className="mr-2"><del className="text-brand">{x.expected}</del> → <ins className="text-success no-underline">{x.heard}</ins></span>)}
                {s.missing.length > 0 && <span className="mr-2 text-warning">faltou: {s.missing.join(", ")}</span>}
                {s.extra.length > 0 && <span className="text-fg-subtle">a mais: {s.extra.join(", ")}</span>}
              </p>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function ReportTab({ r }: { r: VoiceoverReviewDTO }) {
  const m = r.metrics!;
  const row = (label: string, v: string | number | null, unit = "") => <tr key={label}><td className="py-1 pr-4 text-fg-subtle">{label}</td><td className="py-1 tabular-nums">{v === null ? "—" : `${v}${unit ? ` ${unit}` : ""}`}</td></tr>;
  return (
    <div className="flex flex-col gap-4">
      <InlineAlert tone="neutral">Indicadores práticos calculados a partir das medições do áudio; não são notas científicas ou absolutas. Ouça os trechos antes de decidir.</InlineAlert>
      <div className="grid gap-4 md:grid-cols-2">
        <Card padding="md">
          <h3 className="mb-2 text-sm font-semibold">Medições</h3>
          <table className="text-sm"><tbody>
            {row("Duração", fmtT(m.durationSec))}
            {row("Formato", `${m.codec} · ${m.sampleRate} Hz · ${m.channels} canal(is)${m.bitRate ? ` · ${Math.round(m.bitRate / 1000)} kbps` : ""}`)}
            {row("Loudness integrado", m.integratedLufs, "LUFS")}
            {row("True peak", m.truePeakDbtp, "dBTP")}
            {row("Faixa de loudness", m.lraLu, "LU")}
            {row("Ruído de fundo", m.noiseFloorDb, "dBFS")}
            {row("Fala / ruído", m.snrDb, "dB")}
            {row("Tempo de fala", m.speechSec, "s")}
            {row("Pausas (longas)", `${m.pauses} (${m.longPauses})`)}
            {row("Velocidade", m.wpm, "palavras/min")}
            {row("Altura média da voz", m.f0Hz, "Hz")}
            {row("Variação da voz", m.pitchSpreadSemis, "semitons")}
            {row("Roteiro reconhecido", m.scriptMatch === null ? null : Math.round(m.scriptMatch * 100), "%")}
          </tbody></table>
        </Card>
        <Card padding="md">
          <h3 className="mb-2 text-sm font-semibold">Critérios</h3>
          <ul className="flex flex-col gap-1.5 text-sm">
            {r.criteria.map((c) => <li key={c.key} className="flex items-start gap-2"><span className={cn("mt-0.5 shrink-0 rounded border px-1.5 text-[11px]", STATE[c.state].cls)}>{STATE[c.state].label}</span><span><span className="font-medium">{c.label}</span> <span className="text-xs text-fg-subtle">— {c.basis}</span></span></li>)}
          </ul>
        </Card>
      </div>
      {r.notEvaluated.length > 0 && (
        <Card padding="md">
          <h3 className="mb-2 text-sm font-semibold">Não avaliado</h3>
          <ul className="list-disc pl-5 text-sm text-fg-muted">{r.notEvaluated.map((n) => <li key={n.aspect}><span className="text-fg">{n.aspect}:</span> {n.reason}</li>)}</ul>
        </Card>
      )}
      {r.comparison && (
        <Card padding="md" data-testid="rv-comparison">
          <h3 className="mb-1 text-sm font-semibold">Comparação com a análise anterior</h3>
          <p className="mb-2 text-xs text-fg-subtle">“{r.comparison.previousName}” · {new Date(r.comparison.previousAt).toLocaleString("pt-BR")} · pontos de atenção {r.comparison.issues.before} → {r.comparison.issues.after} (alta: {r.comparison.issues.highBefore} → {r.comparison.issues.highAfter})</p>
          <table className="w-full text-sm"><thead><tr className="text-left text-xs text-fg-subtle"><th className="font-normal">Medição</th><th className="font-normal">Antes</th><th className="font-normal">Agora</th><th /></tr></thead><tbody>
            {r.comparison.metrics.map((x) => <tr key={x.label}><td className="py-0.5">{x.label}</td><td className="tabular-nums">{x.before ?? "—"} {x.unit}</td><td className="tabular-nums">{x.after ?? "—"} {x.unit}</td><td className="text-xs">{x.better === true ? <span className="text-success">melhorou</span> : x.better === false ? <span className="text-warning">piorou</span> : ""}</td></tr>)}
            {r.comparison.categories.map((c) => <tr key={c.key}><td className="py-0.5">{c.label} (apontamentos)</td><td className="tabular-nums">{c.before}</td><td className="tabular-nums">{c.after}</td><td className="text-xs">{c.after < c.before ? <span className="text-success">menos</span> : c.after > c.before ? <span className="text-warning">mais</span> : ""}</td></tr>)}
          </tbody></table>
        </Card>
      )}
    </div>
  );
}

function HistoryTab({ r, Link }: { r: VoiceoverReviewDTO; Link: LinkComp }) {
  const others = useReviews(r.source.voiceProjectId ? { voiceProjectId: r.source.voiceProjectId } : {});
  const same = (others.data ?? []).filter((x) => x.id !== r.id && (r.source.voiceProjectId ? true : x.sourceLabel === r.source.label));
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card padding="md">
        <h3 className="mb-2 text-sm font-semibold">Ações nesta revisão</h3>
        {r.actions.length ? <ol className="flex flex-col gap-1 text-sm">{[...r.actions].reverse().map((a, k) => <li key={k}><span className="text-xs text-fg-subtle">{new Date(a.at).toLocaleString("pt-BR")} · </span>{a.label}{a.type === "to_voicescript" && a.ref && <> · <Link href={`/voicescript/${a.ref}`} className="text-brand underline">abrir roteiro</Link></>}</li>)}</ol> : <p className="text-sm text-fg-subtle">Nenhuma ação ainda.</p>}
        <p className="mt-3 text-xs text-fg-subtle">Analisada em {new Date(r.finishedAt ?? r.createdAt).toLocaleString("pt-BR")}{r.credits ? ` · ${r.credits} créditos` : ""}. <a href={reviewApi.audioUrl(r.id, true)} className="text-brand underline">Baixar o áudio original</a></p>
      </Card>
      <Card padding="md">
        <h3 className="mb-2 text-sm font-semibold">Outras análises deste áudio</h3>
        {r.previousId && <p className="mb-2 text-sm">Anterior: <Link href={`/revisao-narracao/${r.previousId}`} className="text-brand underline">abrir</Link></p>}
        {same.length ? <ul className="flex flex-col gap-1 text-sm">{same.map((x) => <li key={x.id}><Link href={`/revisao-narracao/${x.id}`} className="text-brand underline">{x.name}</Link> <span className="text-xs text-fg-subtle">· {new Date(x.createdAt).toLocaleString("pt-BR")} · {x.issues} em aberto</span></li>)}</ul> : <p className="text-sm text-fg-subtle">Nenhuma outra análise.</p>}
      </Card>
    </div>
  );
}

/** Revisão de uma narração: player, linha do tempo com os trechos, recomendações e ações. */
export function ReviewEditor({ reviewId, tab: initialTab = "trechos", Link, onNavigate }: { reviewId: string; tab?: Tab; Link: LinkComp; onNavigate: (h: string) => void }) {
  const q = useVoiceReview(reviewId);
  const r = q.data;
  usePageMeta(r ? { title: r.name, breadcrumbs: [{ label: "Voiceover Review", href: "/revisao-narracao" }, { label: r.name }] } : null);
  const [tab, setTab] = useState<Tab>(initialTab);
  const audio = useReviewAudio();
  const [selected, setSelected] = useState<string | null>(null);
  const [cat, setCat] = useState<ReviewCriterion | "">("");
  const [show, setShow] = useState<"open" | "all">("open");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [del, setDel] = useState(false);
  const reanalyze = useReviewMutation(() => reviewApi.reanalyze(reviewId));
  const save = useReviewMutation(() => reviewApi.saveReport(reviewId));
  const toScript = useReviewMutation(() => reviewApi.toScript(reviewId, [...checked]));
  const remove = useReviewMutation(() => reviewApi.remove(reviewId));
  const issues = useMemo(() => (r?.issues ?? []).filter((i) => (!cat || i.category === cat) && (show === "all" || i.status === "open")), [r?.issues, cat, show]);
  useEffect(() => { void q.refetch(); }, [save.isSuccess, toScript.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <LoadingState />;
  if (q.isError || !r) return <ErrorState title="Não foi possível abrir a revisão" description={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const done = r.status === "done" && r.metrics;
  const err = reanalyze.error ?? save.error ?? toScript.error ?? remove.error;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
          <h1 className="truncate text-xl font-semibold">{r.name}</h1>
          <p className="text-xs text-fg-subtle">{r.source.label}{r.project ? ` · projeto ${r.project.name}` : ""}{r.script ? ` · roteiro: ${r.script.origin}` : ""}{r.requestedBy === "sigma" ? " · pedida pelo Sigma" : ""}</p>
        </div>
        <Badge tone={STATUS[r.status]!.tone}>{STATUS[r.status]!.label}</Badge>
        {done && <>
          <Button size="sm" variant="secondary" leftIcon={<RotateCcw size={13} />} loading={reanalyze.isPending} onClick={() => reanalyze.mutate(undefined, { onSuccess: (n) => onNavigate(`/revisao-narracao/${n.id}`) })}>Nova análise</Button>
          <a href={reviewApi.reportUrl(r.id)} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-sm hover:border-fg-subtle focus-visible:focus-ring"><Download size={13} /> Relatório (.md)</a>
          {r.project && <Button size="sm" variant="ghost" leftIcon={<Save size={13} />} loading={save.isPending} onClick={() => save.mutate(undefined)}>Salvar no projeto</Button>}
        </>}
        {r.status !== "processing" && <Button size="sm" variant="ghost" aria-label="Excluir revisão" leftIcon={<Trash2 size={13} />} onClick={() => setDel(true)}>Excluir</Button>}
      </div>
      {save.isSuccess && <InlineAlert tone="success" className="mt-3">Relatório salvo no projeto como “{save.data.name}”.</InlineAlert>}
      {err && <InlineAlert className="mt-3">{errorMessage(err)}</InlineAlert>}
      {(r.status === "queued" || r.status === "processing") && (
        <Card padding="md" className="mt-5"><GenerationIndicator label={r.stage || "Na fila"} /><p className="mt-2 text-sm text-fg-muted">O áudio está sendo processado no servidor. Você pode sair desta página; a análise continua e fica no histórico.</p></Card>
      )}
      {r.status === "failed" && <InlineAlert className="mt-5">A análise não foi concluída: {r.error}</InlineAlert>}
      {done && (
        <>
          <Card padding="md" className="mt-5 flex flex-col gap-3">
            <audio ref={audio.bind} src={reviewApi.audioUrl(r.id)} controls preload="metadata" className="w-full" aria-label="Narração analisada" />
            <Timeline r={r} audio={audio} issues={r.issues} selected={selected} onSelect={(id) => { setSelected(id); setTab("trechos"); }} />
            <div className="flex flex-wrap gap-1.5" aria-label="Critérios">
              {r.criteria.map((c) => <button key={c.key} type="button" title={c.basis} onClick={() => setCat(cat === c.key ? "" : c.key)} aria-pressed={cat === c.key} className={cn("rounded-full border px-2 py-0.5 text-xs focus-visible:focus-ring", STATE[c.state].cls, cat === c.key && "ring-2 ring-fg")}>{c.label}: {STATE[c.state].label}</button>)}
            </div>
          </Card>
          {r.report && (
            <Card padding="md" className="mt-4" data-testid="rv-report">
              <div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-semibold">Avaliação geral</h2><Badge tone="outline">{r.report.ai ? "Agente Voiceover Review" : "Resumo automático"}</Badge></div>
              <p className="mt-2 text-sm">{r.report.overview}</p>
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                <div><h3 className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Pontos positivos</h3>{r.report.positives.length ? <ul className="mt-1 list-disc pl-5 text-sm">{r.report.positives.map((p, k) => <li key={k}>{p.text} <span className="text-xs text-fg-subtle">({p.basis})</span></li>)}</ul> : <p className="mt-1 text-sm text-fg-subtle">Nenhum destacado.</p>}</div>
                <div><h3 className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Prioridades</h3>{r.report.priorities.length ? <ol className="mt-1 list-decimal pl-5 text-sm">{r.report.priorities.map((p, k) => <li key={k}>{p.text} {p.issueIds.map((id) => { const i = r.issues.find((x) => x.id === id); return i ? <button key={id} type="button" className="ml-1 text-xs text-brand underline" onClick={() => { setSelected(id); setShow("all"); setCat(""); setTab("trechos"); if (!i.global) audio.playRange(id, i.start, i.end); }}>{i.global ? "ver" : fmtT(i.start)}</button> : null; })}</li>)}</ol> : <p className="mt-1 text-sm text-fg-subtle">Nenhuma.</p>}</div>
              </div>
              <p className="mt-3 text-xs text-fg-subtle">{r.report.note}</p>
            </Card>
          )}
          <Tabs className="mt-5" items={TABS.map((t) => ({ ...t, badge: t.id === "trechos" ? <span className="text-xs text-fg-subtle">{r.issues.filter((i) => i.status === "open").length}</span> : undefined }))} value={tab} onChange={(v) => setTab(v as Tab)} />
          <TabPanel id="trechos" className={cn("mt-4", tab !== "trechos" && "hidden")}>
            <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-48"><Sel aria-label="Filtrar por critério" value={cat} onChange={(e) => setCat(e.target.value as ReviewCriterion | "")}><option value="">Todos os critérios</option>{Object.entries(REVIEW_CRITERIA).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Sel></div>
                  <div className="w-40"><Sel aria-label="Mostrar" value={show} onChange={(e) => setShow(e.target.value as "open" | "all")}><option value="open">Em aberto</option><option value="all">Todos</option></Sel></div>
                  <span className="flex-1" />
                  <Button size="sm" variant="secondary" leftIcon={<ScrollText size={13} />} disabled={!checked.size} loading={toScript.isPending} onClick={() => toScript.mutate(undefined)}>Enviar {checked.size || ""} ao VoiceScript</Button>
                </div>
                {toScript.isSuccess && (
                  <InlineAlert tone="success">
                    {toScript.data.edits ? `${toScript.data.edits} versão(ões) alternativa(s) enviadas como proposta — aprove cada uma no VoiceScript antes de gerar o áudio de novo.` : toScript.data.adapted ? "O VoiceScript preparou uma proposta de reescrita desses trechos para você aprovar." : "Os trechos foram registrados como notas da próxima adaptação no VoiceScript."}{" "}
                    <Link href={`/voicescript/${toScript.data.scriptId}`} className="underline">Abrir no VoiceScript</Link>
                  </InlineAlert>
                )}
                {issues.length === 0 ? <p className="text-sm text-fg-muted">{r.issues.length ? "Nenhum ponto com esses filtros." : "Nenhum ponto de atenção encontrado nas medições realizadas."}</p> : (
                  <ul className="flex flex-col gap-2" aria-label="Pontos de atenção">
                    {issues.map((i) => <IssueCard key={i.id} r={r} i={i} audio={audio} selected={selected === i.id} onSelect={() => setSelected(i.id)} checked={checked.has(i.id)} onCheck={(v) => setChecked((s) => { const n = new Set(s); if (v) n.add(i.id); else n.delete(i.id); return n; })} />)}
                  </ul>
                )}
              </div>
              <div className="flex flex-col gap-3"><SyncPanel r={r} Link={Link} /></div>
            </div>
          </TabPanel>
          <TabPanel id="texto" className={cn("mt-4", tab !== "texto" && "hidden")}><TextTab r={r} audio={audio} /></TabPanel>
          <TabPanel id="relatorio" className={cn("mt-4", tab !== "relatorio" && "hidden")}><ReportTab r={r} /></TabPanel>
          <TabPanel id="historico" className={cn("mt-4", tab !== "historico" && "hidden")}><HistoryTab r={r} Link={Link} /></TabPanel>
        </>
      )}
      <ConfirmDialog open={del} onClose={() => setDel(false)} title="Excluir esta revisão?" description="Os resultados desta análise serão apagados. O arquivo de áudio original continua nos arquivos." confirmLabel="Excluir" loading={remove.isPending} onConfirm={() => remove.mutate(undefined, { onSuccess: () => onNavigate("/revisao-narracao") })} />
    </div>
  );
}
