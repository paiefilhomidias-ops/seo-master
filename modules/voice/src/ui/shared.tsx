"use client";
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Button, Field, InlineAlert, Textarea, cn, errorMessage } from "@seo-master/ui";
import { FileText, Pause, Play, Upload } from "@seo-master/ui/icons";
import { useQuery } from "@tanstack/react-query";
import { voiceApi } from "./api";

export type LinkComp = ComponentType<{ href: string; className?: string; children: ReactNode }>;
export const fmtMs = (ms: number) => {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}:${Math.round(s % 60).toString().padStart(2, "0")}`;
};
export const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn("h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />;

/** Um único reprodutor para a página: tocar uma frase, comparar versões ou ouvir tudo em sequência (com as pausas). */
export function usePlayer() {
  const el = useRef<HTMLAudioElement | null>(null);
  const seq = useRef<{ items: { url: string; key: string; pauseMs: number }[]; i: number; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [sequence, setSequence] = useState(false);
  useEffect(() => {
    const a = new Audio();
    el.current = a;
    return () => {
      a.pause();
      if (seq.current?.timer) clearTimeout(seq.current.timer);
    };
  }, []);
  const stop = useCallback(() => {
    el.current?.pause();
    if (seq.current?.timer) clearTimeout(seq.current.timer);
    seq.current = null;
    setPlaying(null);
    setSequence(false);
  }, []);
  const start = useCallback((url: string, key: string, onEnd: () => void) => {
    const a = el.current!;
    a.onended = onEnd;
    a.onerror = () => stop();
    a.src = url;
    setPlaying(key);
    void a.play().catch(() => stop());
  }, [stop]);
  const toggle = useCallback((url: string, key: string) => {
    if (playing === key) return stop();
    stop();
    start(url, key, () => setPlaying(null));
  }, [playing, start, stop]);
  const playAll = useCallback((items: { url: string; key: string; pauseMs: number }[]) => {
    stop();
    if (!items.length) return;
    seq.current = { items, i: 0, timer: null };
    setSequence(true);
    const next = () => {
      const s = seq.current;
      if (!s) return;
      const it = s.items[s.i];
      if (!it) return stop();
      start(it.url, it.key, () => {
        if (!seq.current) return;
        seq.current.i++;
        setPlaying(null);
        seq.current.timer = setTimeout(next, it.pauseMs);
      });
    };
    next();
  }, [start, stop]);
  return { playing, sequence, toggle, playAll, stop };
}

export function PlayButton({ player, url, k, label }: { player: ReturnType<typeof usePlayer>; url: string; k: string; label: string }) {
  const on = player.playing === k;
  return (
    <button type="button" aria-label={on ? `Pausar ${label}` : `Ouvir ${label}`} onClick={() => player.toggle(url, k)} className={cn("grid size-8 shrink-0 place-items-center rounded-full border transition-colors focus-visible:focus-ring", on ? "border-brand bg-brand text-white" : "border-line-strong hover:border-fg-subtle")}>
      {on ? <Pause size={13} /> : <Play size={13} />}
    </button>
  );
}

/** Editor do roteiro com importação real: Script Agent, Shorts Architect e documentos (TXT, MD, SRT, VTT, DOCX). */
export type ScriptSourcesApi = {
  key: string;
  sources: () => Promise<{ ref: string; title: string; detail: string }[]>;
  importSource: (ref: string) => Promise<{ text: string; source: string; sourceRef: string } & Record<string, unknown>>;
  importDocument: (f: File) => Promise<{ text: string; name: string }>;
  empty: string;
};
const VOICE_SOURCES_API: ScriptSourcesApi = { key: "voice", sources: voiceApi.sources, importSource: voiceApi.importSource, importDocument: voiceApi.importDocument, empty: "Nenhum roteiro do Script Agent, do Shorts Architect ou do AI Workspace neste workspace. Roteiros preparados no VoiceScript Architect são enviados de lá para a narração." };

export function ScriptInput({ value, onChange, onSource, api = VOICE_SOURCES_API, label = "Roteiro", rows = 10 }: { value: string; onChange: (v: string) => void; onSource: (s: { source: string; sourceRef: string | null } & Record<string, unknown>) => void; api?: ScriptSourcesApi; label?: string; rows?: number }) {
  const [open, setOpen] = useState(false);
  const sources = useQuery({ queryKey: [api.key, "sources"], queryFn: api.sources, enabled: open });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const run = async (fn: () => Promise<void>) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" leftIcon={<FileText size={13} />} onClick={() => setOpen(!open)} aria-expanded={open}>Importar roteiro</Button>
        <input ref={file} type="file" hidden accept=".txt,.md,.markdown,.srt,.vtt,.docx,text/plain,text/markdown" aria-label="Documento do roteiro" onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void run(async () => { const r = await api.importDocument(f); onChange(r.text); onSource({ source: "document", sourceRef: r.name, name: r.name.replace(/\.[^.]+$/, "") }); });
        }} />
        <Button size="sm" variant="secondary" leftIcon={<Upload size={13} />} loading={busy} onClick={() => file.current?.click()}>Enviar documento</Button>
        <span className="self-center text-xs text-fg-subtle">TXT, Markdown, SRT/VTT ou DOCX</span>
      </div>
      {open && (
        <div className="rounded-md border border-line p-2">
          {sources.isLoading ? <p className="text-xs text-fg-subtle">Carregando…</p> : (sources.data ?? []).length === 0 ? (
            <p className="text-xs text-fg-subtle">{api.empty}</p>
          ) : (
            <ul className="flex max-h-56 flex-col gap-1 overflow-auto" aria-label="Roteiros disponíveis">
              {sources.data!.map((s) => (
                <li key={s.ref}><button type="button" className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-ink-850" onClick={() => void run(async () => { const r = await api.importSource(s.ref); onChange(r.text); onSource(r); setOpen(false); })}>{s.title}<span className="block truncate text-xs text-fg-subtle">{s.detail}</span></button></li>
              ))}
            </ul>
          )}
        </div>
      )}
      {err && <InlineAlert>{err}</InlineAlert>}
      <Field id="script" label={label}><Textarea id="script" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Cole ou escreva o roteiro. Indicações entre colchetes, títulos e marcações Markdown podem ser ignorados na divisão." /></Field>
    </div>
  );
}
