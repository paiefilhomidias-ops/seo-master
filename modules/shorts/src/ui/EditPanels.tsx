"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, Input, InlineAlert, Select, cn, errorMessage } from "@seo-master/ui";
import { ChevronLeft, ChevronRight, Copy, FileText, Film, Image as ImageIcon, Mic, Plus, Sparkles, Trash2 } from "@seo-master/ui/icons";
import type { ShortDetailDTO, ShortDoc, ShortMediaDTO, TimelineClip } from "@seo-master/contracts";
import { clipSeconds, fmtMB, fmtTime, shortsApi, starts, totalSeconds, uid } from "./api";
import { L } from "./ScriptPanel";
import type { Act } from "./ShortStudio";

type Props = { d: ShortDetailDTO; doc: ShortDoc; updateDoc: (fn: (doc: ShortDoc) => ShortDoc) => void; act: Act; busy: string | null; onApply: (d: ShortDetailDTO) => void };

const RIGHTS = [
  ["own", "Material próprio"],
  ["licensed", "Licenciado (com licença de uso)"],
  ["authorized", "Autorizado pelo titular"],
] as const;

/* ---------------- Envio de arquivos ---------------- */

function Uploader({ d, onApply, roles }: { d: ShortDetailDTO; onApply: (d: ShortDetailDTO) => void; roles: { value: string; label: string; accept: string }[] }) {
  const [role, setRole] = useState(roles[0]!.value);
  const [rights, setRights] = useState("own");
  const [confirmed, setConfirmed] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const r = roles.find((x) => x.value === role)!;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-dashed border-line-strong p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Select label="Uso do arquivo" placement="bottom" value={role} onChange={setRole} options={roles.map((x) => ({ value: x.value, label: x.label }))} triggerClassName="w-full justify-between border border-line" className="w-full" />
        <Select label="Direitos de uso" placement="bottom" value={rights} onChange={setRights} options={RIGHTS.map(([v, l]) => ({ value: v, label: l }))} triggerClassName="w-full justify-between border border-line" className="w-full" />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>Confirmo que tenho os direitos ou a autorização para usar este material no meu canal.</span>
      </label>
      <div className="flex items-center gap-2">
        <input
          ref={input}
          type="file"
          accept={r.accept}
          className="hidden"
          data-testid={`upload-${role}`}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setError(null);
            setPct(0);
            try {
              onApply(await shortsApi.upload(d.id, file, role, rights, setPct));
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setPct(null);
            }
          }}
        />
        <Button size="sm" variant="secondary" disabled={!confirmed || pct !== null} onClick={() => input.current?.click()} leftIcon={<Plus size={14} />}>Enviar arquivo</Button>
        {pct !== null && (
          <div className="flex flex-1 items-center gap-2 text-xs text-fg-subtle">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-600"><div className="h-full bg-fg" style={{ width: `${pct}%` }} /></div>
            {pct < 100 ? `${pct}%` : "Medindo o arquivo…"}
          </div>
        )}
      </div>
      <p className="text-xs text-fg-subtle">O original é guardado intacto. Limites: vídeo 1 GB e 3 h; áudio 100 MB; imagem 20 MB. Links de vídeos de terceiros (YouTube etc.) não são baixados.</p>
      {error && <InlineAlert>{error}</InlineAlert>}
    </div>
  );
}

const probeLine = (m: ShortMediaDTO) =>
  m.probe ? [m.probe.width && `${m.probe.width}×${m.probe.height}`, m.kind !== "image" && fmtTime(m.probe.duration), m.probe.fps && `${m.probe.fps} fps`, m.kind === "video" && (m.probe.hasAudio ? "com áudio" : "sem áudio"), fmtMB(m.size)].filter(Boolean).join(" · ") : fmtMB(m.size);

/* ---------------- Mídia e vídeos longos ---------------- */

export function MediaPanel({ d, doc, updateDoc, act, busy, onApply }: Props) {
  const sources = d.media.filter((m) => m.role !== "render" && m.kind !== "audio");
  const [selected, setSelected] = useState<string | null>(sources.find((m) => m.kind === "video")?.id ?? null);
  // Seleciona automaticamente a mídia recém-enviada.
  const newest = sources[0]?.id ?? null;
  useEffect(() => {
    if (newest) setSelected(newest);
  }, [newest]);
  const sel = d.media.find((m) => m.id === selected);
  const projectFiles = useQuery({ queryKey: ["shorts", d.id, "project-files", d.projectId], queryFn: () => shortsApi.projectFiles(d.id), enabled: Boolean(d.projectId) });
  const jobFor = (mediaId: string) => d.jobs.find((j) => j.type === "analyze" && (j.status === "queued" || j.status === "running") && d.media.some((m) => m.id === mediaId));
  const aiOff = !d.capabilities.ai || d.agents.some((a) => a.slug === "shorts-architect" && !a.available);
  const addClip = (c: Omit<TimelineClip, "id" | "zoom" | "transition" | "cropX" | "duration" | "label"> & Partial<TimelineClip>) =>
    updateDoc((x) => ({ ...x, timeline: { ...x.timeline, clips: [...x.timeline.clips, { id: uid("c"), cropX: 0.5, zoom: false, transition: "cut", duration: 3, label: "", ...c }] } }));
  return (
    <div className="flex flex-col gap-5" data-testid="media-panel">
      <Uploader d={d} onApply={onApply} roles={[{ value: "source", label: "Vídeo (longo ou trecho)", accept: "video/mp4,video/quicktime,video/webm" }, { value: "asset", label: "Imagem de apoio", accept: "image/png,image/jpeg,image/webp" }]} />
      {d.projectId && (projectFiles.data?.length ?? 0) > 0 && (
        <section>
          <L>Arquivos do projeto vinculado</L>
          <ul className="flex flex-col gap-1">
            {projectFiles.data!.filter((f) => !d.media.some((m) => m.fileId === f.id) && !f.mimeType.startsWith("audio")).map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-1.5 text-sm">
                <span className="truncate">{f.name}</span>
                <Button size="sm" variant="ghost" loading={busy === `pf-${f.id}`} onClick={() => void act(`pf-${f.id}`, () => shortsApi.addProjectFile(d.id, f.id, f.mimeType.startsWith("video") ? "source" : "asset", "authorized"))}>Usar</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <L>Mídia do Short</L>
        {sources.length ? (
          <ul className="flex flex-col gap-1.5">
            {sources.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => setSelected(m.id)} className={cn("flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm", selected === m.id ? "border-brand-line bg-ink-800" : "border-line hover:bg-ink-850")} data-testid={`media-${m.name}`}>
                  {m.kind === "video" ? <Film size={15} /> : <ImageIcon size={15} />}
                  <span className="min-w-0 flex-1 truncate">{m.name}</span>
                  {m.status === "ready" ? <span className="text-xs text-fg-subtle">{probeLine(m)}</span> : <Badge tone={m.status === "failed" ? "brand" : "outline"}>{m.status === "failed" ? "Falhou" : "Processando"}</Badge>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-subtle">Nenhum vídeo ou imagem ainda.</p>
        )}
      </section>

      {sel && <MediaDetail key={sel.id} d={d} m={sel} addClip={addClip} act={act} busy={busy} aiOff={aiOff} analyzing={Boolean(jobFor(sel.id))} doc={doc} />}
    </div>
  );
}

function MediaDetail({ d, m, addClip, act, busy, aiOff, analyzing, doc }: { d: ShortDetailDTO; m: ShortMediaDTO; addClip: (c: Omit<TimelineClip, "id" | "zoom" | "transition" | "cropX" | "duration" | "label"> & Partial<TimelineClip>) => void; act: Act; busy: string | null; aiOff: boolean; analyzing: boolean; doc: ShortDoc }) {
  const video = useRef<HTMLVideoElement>(null);
  const [inT, setIn] = useState(0);
  const [outT, setOut] = useState(Math.min(30, m.probe?.duration ?? 0));
  const srt = useRef<HTMLInputElement>(null);
  const used = doc.timeline.clips.some((c) => c.mediaId === m.id);
  if (m.status === "failed") return <InlineAlert>{m.error}</InlineAlert>;
  if (m.kind === "image")
    return (
      <section className="flex flex-col gap-2 rounded-lg border border-line p-3">
        <img src={m.url} alt={m.name} className="max-h-60 self-start rounded-md" />
        <div className="flex gap-2">
          <Button size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={() => addClip({ kind: "image", mediaId: m.id, in: 0, out: 0, duration: 3, label: m.name })}>Adicionar à montagem</Button>
          {!used && <Button size="sm" variant="ghost" leftIcon={<Trash2 size={14} />} loading={busy === `rm-${m.id}`} onClick={() => void act(`rm-${m.id}`, () => shortsApi.removeMedia(m.id), "Mídia removida do Short (original preservado).")}>Remover do Short</Button>}
        </div>
      </section>
    );
  const dur = m.probe?.duration ?? 0;
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line p-3" data-testid="media-detail">
      <video ref={video} src={m.url} controls playsInline preload="metadata" className="max-h-72 w-full rounded-md bg-black" />
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div>
          <L htmlFor="in">Início (s)</L>
          <div className="flex gap-1">
            <Input id="in" type="number" step={0.1} min={0} max={dur} value={inT} onChange={(e) => setIn(Math.max(0, Number(e.target.value) || 0))} />
            <Button size="sm" variant="ghost" onClick={() => setIn(Math.round((video.current?.currentTime ?? 0) * 10) / 10)}>Marcar</Button>
          </div>
        </div>
        <div>
          <L htmlFor="out">Fim (s)</L>
          <div className="flex gap-1">
            <Input id="out" type="number" step={0.1} min={0} max={dur} value={outT} onChange={(e) => setOut(Math.min(dur, Number(e.target.value) || 0))} />
            <Button size="sm" variant="ghost" onClick={() => setOut(Math.round((video.current?.currentTime ?? 0) * 10) / 10)}>Marcar</Button>
          </div>
        </div>
        <Button size="sm" variant="primary" disabled={outT - inT < 1} leftIcon={<Plus size={14} />} onClick={() => addClip({ kind: "video", mediaId: m.id, in: inT, out: outT, label: `${m.name} ${fmtTime(inT)}–${fmtTime(outT)}` })}>Adicionar trecho ({(outT - inT).toFixed(1)} s)</Button>
      </div>

      <div className="flex flex-col gap-2 rounded-md bg-ink-850 p-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <FileText size={14} />
          {m.transcript ? <span>Transcrição: {m.transcript.name} · {m.transcript.segments.length} falas</span> : <span className="text-fg-subtle">Sem transcrição. Envie o SRT/VTT do vídeo para legendas sincronizadas e análise da fala.</span>}
          <input
            ref={srt}
            type="file"
            accept=".srt,.vtt,text/vtt,application/x-subrip"
            className="hidden"
            data-testid="transcript-input"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) await act("srt", async () => shortsApi.transcript(m.id, file.name, await file.text()), "Transcrição anexada.");
            }}
          />
          <Button size="sm" variant="ghost" loading={busy === "srt"} onClick={() => srt.current?.click()}>{m.transcript ? "Trocar SRT/VTT" : "Enviar SRT/VTT"}</Button>
        </div>
        <p className="text-xs text-fg-subtle">Transcrição automática do áudio ainda não está integrada (requer provedor de voz para texto).</p>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" leftIcon={<Sparkles size={14} />} disabled={aiOff || analyzing} loading={busy === `an-${m.id}`} onClick={() => void act(`an-${m.id}`, () => shortsApi.analyze(m.id), "Análise enviada para a fila.")}>
            {analyzing ? "Analisando…" : m.analysis ? "Analisar de novo" : "Sugerir cortes com IA"}
          </Button>
          <span className="text-xs text-fg-subtle">Usa quadros reais do vídeo{m.transcript ? " e a transcrição enviada" : ""}; o áudio não é analisado.</span>
          {!used && <Button size="sm" variant="ghost" className="ml-auto" leftIcon={<Trash2 size={14} />} loading={busy === `rm-${m.id}`} onClick={() => void act(`rm-${m.id}`, () => shortsApi.removeMedia(m.id), "Mídia removida do Short (original preservado).")}>Remover do Short</Button>}
        </div>
        {m.analysis && (
          <div className="flex flex-col gap-2" data-testid="cut-suggestions">
            <p className="text-xs text-fg-subtle">Analisado em {new Date(m.analysis.analyzedAt).toLocaleString("pt-BR")}: {m.analysis.inputs.frames} quadros{m.analysis.inputs.transcriptSegments ? ` + ${m.analysis.inputs.transcriptSegments} falas da transcrição` : " (sem transcrição: fala não analisada)"}. {m.analysis.notes}</p>
            {m.analysis.clips.map((c) => (
              <div key={c.id} className="rounded-md border border-line p-2.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{c.title}</span>
                  <span className="text-xs text-fg-subtle">{fmtTime(c.start)}–{fmtTime(c.end)} · nota {c.score}/10</span>
                </div>
                {c.hook && <p className="mt-1 text-fg-muted">Gancho: {c.hook}</p>}
                <p className="mt-1 text-xs text-fg-subtle">{c.reason}</p>
                <div className="mt-2 flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => { if (video.current) { video.current.currentTime = c.start; void video.current.play(); } }}>Assistir</Button>
                  <Button size="sm" variant="ghost" leftIcon={<Plus size={13} />} onClick={() => addClip({ kind: "video", mediaId: m.id, in: c.start, out: c.end, label: c.title })}>Adicionar à montagem</Button>
                </div>
              </div>
            ))}
            {!m.analysis.clips.length && <p className="text-sm text-fg-subtle">Nenhum trecho adequado encontrado.</p>}
          </div>
        )}
      </div>
      <p className="text-xs text-fg-subtle">{probeLine(m)} · direitos: {RIGHTS.find((r) => r[0] === m.rights)?.[1] ?? m.rights}</p>
    </section>
  );
}

/* ---------------- Linha do tempo ---------------- */

export function TimelinePanel({ d, doc, updateDoc }: Props) {
  const [sel, setSel] = useState<string | null>(doc.timeline.clips[0]?.id ?? null);
  const total = totalSeconds(doc.timeline);
  const items = starts(doc.timeline);
  const clip = doc.timeline.clips.find((c) => c.id === sel);
  const media = (id: string) => d.media.find((m) => m.id === id);
  const setClip = (fn: (c: TimelineClip) => TimelineClip) => updateDoc((x) => ({ ...x, timeline: { ...x.timeline, clips: x.timeline.clips.map((c) => (c.id === sel ? fn(c) : c)) } }));
  const move = (dir: -1 | 1) =>
    updateDoc((x) => {
      const a = [...x.timeline.clips];
      const i = a.findIndex((c) => c.id === sel);
      if (i < 0 || i + dir < 0 || i + dir >= a.length) return x;
      [a[i], a[i + dir]] = [a[i + dir]!, a[i]!];
      return { ...x, timeline: { ...x.timeline, clips: a } };
    });
  return (
    <div className="flex flex-col gap-4" data-testid="timeline-panel">
      <div className="flex items-center justify-between text-sm">
        <span>{doc.timeline.clips.length} clipe(s)</span>
        <span className={cn("tabular-nums", total > 180 ? "text-brand" : total > 60 ? "text-warning" : "text-fg-muted")} data-testid="timeline-total">
          {fmtTime(total)} {total > 180 ? "· acima do limite de 3 min" : total > 60 ? "· acima de 60 s (permitido até 3 min)" : ""}
        </span>
      </div>
      {/* Trilhas: vídeo/imagem, áudio e legendas, proporcionais ao tempo. */}
      <div className="overflow-x-auto rounded-lg border border-line bg-ink-900 p-2">
        <div className="flex min-w-full flex-col gap-1.5" style={{ width: Math.max(100, total * 18) + "%" }}>
          <div className="flex h-14 gap-0.5">
            {items.map(({ clip: c }) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSel(c.id)}
                title={c.label}
                className={cn("flex min-w-10 flex-col justify-between overflow-hidden rounded-md border px-1.5 py-1 text-left text-[10px]", c.id === sel ? "border-brand bg-brand-soft" : "border-line-strong bg-ink-800 hover:bg-ink-700")}
                style={{ flexGrow: clipSeconds(c), flexBasis: 0 }}
                data-testid={`clip-${c.id}`}
              >
                <span className="flex items-center gap-1 truncate">{c.kind === "video" ? <Film size={10} /> : <ImageIcon size={10} />} {c.label || media(c.mediaId)?.name}</span>
                <span className="text-fg-subtle">{clipSeconds(c).toFixed(1)} s{c.transition === "fade" ? " · fade" : ""}</span>
              </button>
            ))}
            {!items.length && <span className="self-center px-2 text-xs text-fg-subtle">Adicione trechos na aba Mídia.</span>}
          </div>
          {doc.timeline.audio.length > 0 && (
            <div className="relative h-5 rounded bg-ink-800" aria-label="Trilha de áudio">
              {doc.timeline.audio.map((a) => {
                const m = media(a.mediaId);
                const len = m?.probe?.duration ?? 1;
                return <span key={a.id} className="absolute top-0.5 h-4 truncate rounded bg-success-soft px-1 text-[9px] text-success" style={{ left: `${(a.start / Math.max(total, 0.1)) * 100}%`, width: `${(Math.min(len, Math.max(0, total - a.start)) / Math.max(total, 0.1)) * 100}%` }}>{a.role === "narration" ? "Narração" : "Música"}</span>;
              })}
            </div>
          )}
          {doc.captions.segments.length > 0 && (
            <div className="relative h-4 rounded bg-ink-800" aria-label="Trilha de legendas">
              {doc.captions.segments.map((s) => <span key={s.id} className="absolute top-0.5 h-3 rounded-sm bg-fg-subtle/60" style={{ left: `${(s.start / Math.max(total, 0.1)) * 100}%`, width: `${((s.end - s.start) / Math.max(total, 0.1)) * 100}%` }} />)}
            </div>
          )}
        </div>
      </div>

      {clip && (
        <section className="flex flex-col gap-3 rounded-lg border border-line p-3" data-testid="clip-editor">
          <div className="flex flex-wrap items-center gap-1">
            <Badge tone="outline">{clip.kind === "video" ? "Trecho de vídeo" : "Imagem"}</Badge>
            <span className="ml-auto" />
            <Button size="icon-sm" variant="ghost" aria-label="Mover para a esquerda" onClick={() => move(-1)}><ChevronLeft size={14} /></Button>
            <Button size="icon-sm" variant="ghost" aria-label="Mover para a direita" onClick={() => move(1)}><ChevronRight size={14} /></Button>
            <Button size="icon-sm" variant="ghost" aria-label="Duplicar clipe" onClick={() => updateDoc((x) => { const i = x.timeline.clips.findIndex((c) => c.id === sel); const a = [...x.timeline.clips]; a.splice(i + 1, 0, { ...clip, id: uid("c") }); return { ...x, timeline: { ...x.timeline, clips: a } }; })}><Copy size={14} /></Button>
            <Button size="icon-sm" variant="ghost" aria-label="Remover clipe" onClick={() => { updateDoc((x) => ({ ...x, timeline: { ...x.timeline, clips: x.timeline.clips.filter((c) => c.id !== sel) } })); setSel(null); }}><Trash2 size={14} /></Button>
          </div>
          <div><L htmlFor="clabel">Nome</L><Input id="clabel" value={clip.label} maxLength={120} onChange={(e) => setClip((c) => ({ ...c, label: e.target.value }))} /></div>
          {clip.kind === "video" ? (
            <div className="grid grid-cols-2 gap-2">
              <div><L htmlFor="cin">Início no original (s)</L><Input id="cin" type="number" step={0.1} min={0} value={clip.in} onChange={(e) => setClip((c) => ({ ...c, in: Math.max(0, Number(e.target.value) || 0) }))} /></div>
              <div><L htmlFor="cout">Fim no original (s)</L><Input id="cout" type="number" step={0.1} min={0} max={media(clip.mediaId)?.probe?.duration} value={clip.out} onChange={(e) => setClip((c) => ({ ...c, out: Math.min(media(c.mediaId)?.probe?.duration ?? 1e9, Number(e.target.value) || 0) }))} /></div>
            </div>
          ) : (
            <div className="grid grid-cols-2 items-end gap-2">
              <div><L htmlFor="cdur">Duração (s)</L><Input id="cdur" type="number" step={0.5} min={0.5} max={60} value={clip.duration} onChange={(e) => setClip((c) => ({ ...c, duration: Math.min(60, Math.max(0.5, Number(e.target.value) || 1)) }))} /></div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={clip.zoom} onChange={(e) => setClip((c) => ({ ...c, zoom: e.target.checked }))} /> Zoom lento</label>
            </div>
          )}
          <div>
            <L htmlFor="crop">Enquadramento vertical (posição do recorte 9:16)</L>
            <input id="crop" type="range" min={0} max={1} step={0.01} value={clip.cropX} onChange={(e) => setClip((c) => ({ ...c, cropX: Number(e.target.value) }))} className="w-full accent-brand" />
            <div className="flex justify-between text-[10px] text-fg-subtle"><span>Esquerda</span><span>Centro</span><span>Direita</span></div>
          </div>
          <div>
            <L>Transição</L>
            <Select label="Transição" placement="bottom" value={clip.transition} onChange={(v) => setClip((c) => ({ ...c, transition: v as "cut" | "fade" }))} options={[{ value: "cut", label: "Corte seco" }, { value: "fade", label: "Esmaecer (entrada e saída)" }]} triggerClassName="w-full justify-between border border-line" className="w-full" />
          </div>
        </section>
      )}
      <p className="text-xs text-fg-subtle">Efeitos disponíveis no render: corte, esmaecer, zoom lento em imagens, recorte vertical e legendas. Velocidade, máscaras e efeitos avançados chegam com o Visual Production Studio (Bloco 11).</p>
    </div>
  );
}

/* ---------------- Áudio ---------------- */

export function AudioPanel({ d, doc, updateDoc, onApply }: Props) {
  const audios = d.media.filter((m) => m.kind === "audio");
  const setTL = (fn: (t: ShortDoc["timeline"]) => ShortDoc["timeline"]) => updateDoc((x) => ({ ...x, timeline: fn(x.timeline) }));
  return (
    <div className="flex flex-col gap-5" data-testid="audio-panel">
      <section className="flex flex-col gap-2 rounded-lg border border-line p-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={doc.timeline.sourceAudio.enabled} onChange={(e) => setTL((t) => ({ ...t, sourceAudio: { ...t.sourceAudio, enabled: e.target.checked } }))} /> Manter o áudio original dos vídeos</label>
        <div className="flex items-center gap-2 text-sm">
          <span className="w-32 text-fg-subtle">Volume original</span>
          <input type="range" aria-label="Volume do áudio original" min={0} max={2} step={0.05} value={doc.timeline.sourceAudio.volume} disabled={!doc.timeline.sourceAudio.enabled} onChange={(e) => setTL((t) => ({ ...t, sourceAudio: { ...t.sourceAudio, volume: Number(e.target.value) } }))} className="flex-1 accent-brand" />
          <span className="w-10 text-right tabular-nums text-xs">{Math.round(doc.timeline.sourceAudio.volume * 100)}%</span>
        </div>
      </section>
      <Uploader d={d} onApply={onApply} roles={[{ value: "narration", label: "Narração (sua voz ou voz autorizada)", accept: "audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,.m4a" }, { value: "music", label: "Música / trilha licenciada", accept: "audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,.m4a" }]} />
      <InlineAlert tone="neutral">Narração com voz sintética: gere no ElevenLabs Sentence Sync e use “Usar no Short” — ela chega aqui como narração. Também dá para enviar gravações próprias ou vozes autorizadas.</InlineAlert>
      <section>
        <L>Arquivos de áudio</L>
        {audios.length ? (
          <ul className="flex flex-col gap-1.5">
            {audios.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
                <Mic size={14} />
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                <span className="text-xs text-fg-subtle">{m.status === "ready" ? probeLine(m) : m.status === "failed" ? m.error : "Processando"}</span>
                {m.status === "ready" && <Button size="sm" variant="ghost" leftIcon={<Plus size={13} />} onClick={() => setTL((t) => ({ ...t, audio: [...t.audio, { id: uid("a"), mediaId: m.id, role: m.role === "music" ? "music" : "narration", start: 0, volume: m.role === "music" ? 0.35 : 1 }] }))}>Adicionar à montagem</Button>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-subtle">Nenhum áudio enviado.</p>
        )}
      </section>
      <section>
        <L>Trilhas na montagem</L>
        {doc.timeline.audio.length ? (
          <ul className="flex flex-col gap-2">
            {doc.timeline.audio.map((a) => (
              <li key={a.id} className="grid gap-2 rounded-md border border-line p-2.5 text-sm sm:grid-cols-[1fr_7rem_1fr_auto] sm:items-center">
                <span className="truncate">{a.role === "narration" ? "Narração" : "Música"} · {d.media.find((m) => m.id === a.mediaId)?.name}</span>
                <Input type="number" aria-label="Início (s)" step={0.1} min={0} value={a.start} onChange={(e) => setTL((t) => ({ ...t, audio: t.audio.map((x) => (x.id === a.id ? { ...x, start: Math.max(0, Number(e.target.value) || 0) } : x)) }))} className="h-8" />
                <input type="range" aria-label="Volume" min={0} max={2} step={0.05} value={a.volume} onChange={(e) => setTL((t) => ({ ...t, audio: t.audio.map((x) => (x.id === a.id ? { ...x, volume: Number(e.target.value) } : x)) }))} className="accent-brand" />
                <Button size="icon-sm" variant="ghost" aria-label="Remover trilha" onClick={() => setTL((t) => ({ ...t, audio: t.audio.filter((x) => x.id !== a.id) }))}><Trash2 size={13} /></Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-subtle">Sem narração ou música na montagem.</p>
        )}
      </section>
    </div>
  );
}
