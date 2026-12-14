"use client";
import { useEffect, useState } from "react";
import { Badge, Button, Dialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, ProgressBar, SegmentedControl, cn, errorMessage } from "@seo-master/ui";
import { AudioLines, Plus, Upload } from "@seo-master/ui/icons";
import { REVIEW_LANGUAGES, REVIEW_LIMITS, VOICESCRIPT_STYLES, type ReviewAudioSourceDTO, type ReviewLanguage, type ReviewStyle } from "@seo-master/contracts";
import { ScriptInput, Sel, type LinkComp } from "./shared";
import { VS_SOURCES_API } from "./voicescript-api";
import { reviewApi, useReviewMutation, useReviewProjects, useReviewSources, useReviews } from "./review-api";

export const fmtT = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
export const STATUS: Record<string, { label: string; tone: "outline" | "brand" | "success" | "warning" }> = {
  queued: { label: "Na fila", tone: "outline" }, processing: { label: "Analisando", tone: "brand" }, done: { label: "Concluída", tone: "success" }, failed: { label: "Falhou", tone: "warning" },
};
const KIND: Record<string, string> = { upload: "Arquivo enviado", file: "Arquivo do projeto", voice_assembly: "Sentence Sync (por frase)", voice_full: "Voiceover Architect" };
type Mode = "upload" | "existing";
const ACCEPT = ".mp3,.wav,.m4a,.aac,.ogg,.opus,.webm,.flac,audio/*";

/** Voiceover Review: histórico de revisões e criação a partir de upload, arquivo do projeto ou narração. */
export function ReviewHome({ Link, onNavigate, projectId, voiceProjectId }: { Link: LinkComp; onNavigate: (h: string) => void; projectId?: string; voiceProjectId?: string }) {
  const [filterProject, setFilterProject] = useState(projectId ?? "");
  const list = useReviews({ projectId: filterProject || undefined, voiceProjectId });
  const projects = useReviewProjects();
  const [open, setOpen] = useState(Boolean(voiceProjectId));
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Voiceover Review</h1>
      <p className="mt-1 max-w-3xl text-sm text-fg-muted">Revisão real de narrações: o áudio é medido (volume, ruído, pausas, cortes, altura e variação da voz), transcrito pela ElevenLabs quando você autoriza e comparado com o roteiro. Cada ponto de atenção tem tempo, evidência medida e sugestão — e você pode ouvir o trecho, regenerar só a frase no Sentence Sync ou reescrever o texto no VoiceScript.</p>
      <div className="mt-5 flex flex-wrap items-end gap-2">
        <Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => setOpen(true)}>Nova revisão</Button>
        <span className="flex-1" />
        <div className="w-full sm:w-56"><Sel aria-label="Filtrar por projeto" value={filterProject} onChange={(e) => setFilterProject(e.target.value)}><option value="">Todos os projetos</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></div>
      </div>
      {voiceProjectId && <p className="mt-3 text-xs text-fg-subtle">Mostrando as revisões desta narração. <Link href="/revisao-narracao" className="text-brand underline">Ver todas</Link></p>}
      <div className="mt-5">
        {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState title="Não foi possível carregar as revisões" description={errorMessage(list.error)} onRetry={() => void list.refetch()} /> : (list.data ?? []).length === 0 ? (
          <EmptyState icon={<AudioLines size={20} />} title="Nenhuma revisão ainda" description="Envie um áudio ou escolha uma narração do projeto em “Nova revisão”." />
        ) : (
          <ul className="grid gap-2" aria-label="Revisões de narração">
            {list.data!.map((r) => (
              <li key={r.id}>
                <Link href={`/revisao-narracao/${r.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-ink-900 px-4 py-3 transition-colors hover:border-line-strong focus-visible:focus-ring">
                  <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                  <Badge tone={STATUS[r.status]!.tone}>{r.status === "processing" ? r.stage || "Analisando" : STATUS[r.status]!.label}</Badge>
                  {r.status === "done" && <Badge tone={r.high ? "brand" : r.issues ? "warning" : "success"}>{r.issues} ponto(s) em aberto{r.high ? ` · ${r.high} alta` : ""}</Badge>}
                  {r.requestedBy === "sigma" && <Badge tone="outline">Pedida pelo Sigma</Badge>}
                  <span className="text-xs text-fg-subtle">{KIND[r.sourceKind]} · {r.sourceLabel}{r.durationSec ? ` · ${fmtT(r.durationSec)}` : ""}{r.project ? ` · ${r.project.name}` : ""} · {new Date(r.createdAt).toLocaleString("pt-BR")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <NewReviewDialog open={open} onClose={() => setOpen(false)} projectId={filterProject} voiceProjectId={voiceProjectId} onCreated={(id) => onNavigate(`/revisao-narracao/${id}`)} />
    </div>
  );
}

function NewReviewDialog({ open, onClose, projectId, voiceProjectId, onCreated }: { open: boolean; onClose: () => void; projectId: string; voiceProjectId?: string; onCreated: (id: string) => void }) {
  const projects = useReviewProjects();
  const [mode, setMode] = useState<Mode>(voiceProjectId ? "existing" : "upload");
  const [file, setFile] = useState<File | null>(null);
  const [src, setSrc] = useState<ReviewAudioSourceDTO | null>(null);
  const [name, setName] = useState("");
  const [proj, setProj] = useState(projectId);
  const [style, setStyle] = useState<ReviewStyle>("nao_definido");
  const [language, setLanguage] = useState<ReviewLanguage>("pt");
  const [transcribe, setTranscribe] = useState(true);
  const [script, setScript] = useState("");
  const [origin, setOrigin] = useState("texto informado");
  const [pct, setPct] = useState<number | null>(null);
  const sources = useReviewSources(proj || undefined, open && mode === "existing");
  useEffect(() => {
    if (!voiceProjectId || src || !sources.data) return;
    const s = sources.data.find((x) => x.voiceProjectId === voiceProjectId && x.kind === "voice_assembly") ?? sources.data.find((x) => x.voiceProjectId === voiceProjectId);
    if (s) {
      setSrc(s);
      setName((n) => n || s.label);
    }
  }, [voiceProjectId, sources.data, src]);
  const isVoice = src && src.kind !== "file";
  const opts = () => ({ name: name.trim(), projectId: proj || null, style, language, transcribe, script: script.trim() ? { text: script.trim(), origin, voiceScriptId: null } : null });
  const create = useReviewMutation(async () => {
    if (mode === "upload") {
      if (!file) throw new Error("Escolha um arquivo de áudio.");
      setPct(0);
      try {
        return await reviewApi.upload(file, opts(), setPct);
      } finally {
        setPct(null);
      }
    }
    if (!src) throw new Error("Escolha um áudio.");
    return src.kind === "file" ? reviewApi.create({ kind: "file", fileId: src.id, ...opts() }) : reviewApi.create({ kind: "voice", voiceProjectId: src.id, output: src.kind === "voice_full" ? "full" : "assembly", ...opts(), projectId: proj || src.project?.id || null });
  });
  const ready = name.trim() && (mode === "upload" ? file : src);
  return (
    <Dialog open={open} onClose={onClose} title="Nova revisão de narração" className="max-w-2xl" footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!ready} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (r) => onCreated(r.id) })}>Iniciar análise</Button></>}>
      <div className="flex flex-col gap-3">
        <SegmentedControl<Mode> label="Origem do áudio" value={mode} onChange={(m) => { setMode(m); setSrc(null); setFile(null); }} options={[{ value: "upload", label: "Enviar arquivo" }, { value: "existing", label: "Áudio do projeto" }]} />
        {mode === "upload" ? (
          <Field id="rv-file" label="Arquivo de áudio" hint={`MP3, WAV, M4A/AAC, OGG/Opus, WebM ou FLAC · até ${REVIEW_LIMITS.maxSeconds / 60} min e ${REVIEW_LIMITS.maxBytes / 1024 / 1024} MB. O original é guardado sem alteração.`}>
            <label htmlFor="rv-file" className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-line-strong px-3 py-3 text-sm hover:border-fg-subtle">
              <Upload size={15} aria-hidden /> {file ? `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)` : "Escolher arquivo"}
              <input id="rv-file" type="file" accept={ACCEPT} className="sr-only" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !name) setName(f.name.replace(/\.[^.]+$/, "")); }} />
            </label>
          </Field>
        ) : sources.isLoading ? <LoadingState label="Carregando áudios…" /> : sources.isError ? <InlineAlert>{errorMessage(sources.error)}</InlineAlert> : (sources.data ?? []).length === 0 ? (
          <InlineAlert tone="neutral">Nenhum áudio disponível{proj ? " neste projeto" : ""}. Gere uma narração no Voiceover Studio ou envie um arquivo.</InlineAlert>
        ) : (
          <ul className="max-h-60 overflow-y-auto rounded-md border border-line" role="listbox" aria-label="Áudios disponíveis">
            {sources.data!.map((s) => {
              const on = src?.kind === s.kind && src.id === s.id;
              return (
                <li key={`${s.kind}:${s.id}`}>
                  <button type="button" role="option" aria-selected={on} onClick={() => { setSrc(s); if (!name) setName(s.label.slice(0, 160)); if (!proj && s.project) setProj(s.project.id); }} className={cn("flex w-full flex-col items-start gap-0.5 border-b border-line px-3 py-2 text-left text-sm last:border-0 hover:bg-ink-850 focus-visible:focus-ring", on && "bg-brand-soft")}>
                    <span className="font-medium">{s.label}</span>
                    <span className="text-xs text-fg-subtle">{s.detail}{s.durationSec ? ` · ${fmtT(s.durationSec)}` : ""}{s.project ? ` · ${s.project.name}` : ""}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <Field id="rv-name" label="Nome da revisão"><Input id="rv-name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid gap-2 sm:grid-cols-3">
          <Field id="rv-proj" label="Projeto"><Sel id="rv-proj" value={proj} onChange={(e) => setProj(e.target.value)}><option value="">Nenhum</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
          <Field id="rv-style" label="Estilo pretendido"><Sel id="rv-style" value={style} onChange={(e) => setStyle(e.target.value as ReviewStyle)}><option value="nao_definido">Não definido</option>{Object.entries(VOICESCRIPT_STYLES).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</Sel></Field>
          <Field id="rv-lang" label="Idioma da fala"><Sel id="rv-lang" value={language} onChange={(e) => setLanguage(e.target.value as ReviewLanguage)}>{Object.entries(REVIEW_LANGUAGES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Sel></Field>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={transcribe} onChange={(e) => setTranscribe(e.target.checked)} />
          <span>Transcrever com a ElevenLabs (Speech-to-Text) <span className="block text-xs text-fg-subtle">Necessário para avaliar pronúncia, velocidade por frase e comparar com o roteiro. Consome créditos de áudio por segundo transcrito. Sem transcrição, só o sinal é analisado.</span></span>
        </label>
        {isVoice ? (
          <p className="rounded-md border border-line bg-ink-850 px-3 py-2 text-xs text-fg-muted">O texto da narração vem junto{src!.kind === "voice_assembly" ? " — cada frase do Sentence Sync é analisada com o tempo exato dela na montagem" : ""}.</p>
        ) : (
          <ScriptInput api={VS_SOURCES_API} label="Roteiro (opcional — para comparar com a narração)" rows={5} value={script} onChange={setScript} onSource={(r) => setOrigin(r.source === "document" ? "documento enviado" : `importado (${r.source})`)} />
        )}
        {pct !== null && <ProgressBar value={pct} max={100} label={`Enviando ${pct}%`} />}
        {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}
