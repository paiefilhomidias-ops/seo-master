"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Card, ConfirmDialog, Dialog, ErrorState, Field, GenerationIndicator, IconButton, InlineAlert, Input, LoadingState, Spinner, TabPanel, Tabs, Textarea, cn, errorMessage } from "@seo-master/ui";
import { ChevronDown, ChevronUp, Download, History, Pencil, Plus, RotateCw, Scissors, Trash2, Wand2, X } from "@seo-master/ui/icons";
import { NARRATION_STYLES, VoiceConfig, type AssemblyResult, type SegmentDTO, type SegmentStatus, type VoiceJobDTO, type VoiceProjectDTO } from "@seo-master/contracts";
import { splitScript } from "../split";
import { useModels, useRefs, useReview, useTakes, useVoiceJobs, useVoiceMutation, useVoiceProject, useVoiceStatus, useVoices, voiceApi } from "./api";
import { PlayButton, ScriptInput, Sel, fmtMs, usePlayer, type LinkComp } from "./shared";

type Tab = "frases" | "roteiro" | "montagem" | "revisao";
const TABS: { id: Tab; label: string }[] = [{ id: "frases", label: "Frases" }, { id: "roteiro", label: "Roteiro e divisão" }, { id: "montagem", label: "Montagem e exportação" }, { id: "revisao", label: "Voiceover Review" }];
const STATUS: Record<SegmentStatus, { label: string; tone: "success" | "warning" | "neutral" | "brand" | "outline" }> = {
  missing: { label: "Sem áudio", tone: "outline" }, queued: { label: "Na fila", tone: "neutral" }, generating: { label: "Gerando", tone: "brand" }, ready: { label: "Pronto", tone: "success" },
  outdated: { label: "Desatualizado", tone: "warning" }, review: { label: "Nova versão para aprovar", tone: "brand" }, error: { label: "Erro", tone: "warning" },
};
type Player = ReturnType<typeof usePlayer>;

/* ---------------- Configuração de voz ---------------- */

function VoiceConfigForm({ value, onChange, idp, disabled }: { value: VoiceConfig; onChange: (v: VoiceConfig) => void; idp: string; disabled?: boolean }) {
  const status = useVoiceStatus();
  const ok = Boolean(status.data?.available);
  const voices = useVoices(ok);
  const models = useModels(ok);
  const player = usePlayer();
  const model = models.data?.find((m) => m.id === value.modelId);
  const voice = voices.data?.find((v) => v.id === value.voiceId);
  const setP = (p: Partial<VoiceConfig["params"]>) => onChange({ ...value, style: "custom", params: { ...value.params, ...p } });
  const off = disabled || !ok;
  return (
    <div className="flex flex-col gap-2">
      {!ok && status.data && <InlineAlert tone="warning">ElevenLabs não configurada (ELEVENLABS_API_KEY). As vozes da conta aparecem aqui quando a chave estiver no servidor.</InlineAlert>}
      {(voices.isError || models.isError) && <InlineAlert>{errorMessage(voices.error ?? models.error)}</InlineAlert>}
      <Field id={`${idp}-voice`} label="Voz (da sua conta ElevenLabs)">
        <div className="flex gap-2">
          <Sel id={`${idp}-voice`} disabled={off} value={value.voiceId ?? ""} onChange={(e) => { const v = voices.data?.find((x) => x.id === e.target.value); onChange({ ...value, voiceId: v?.id ?? null, voiceName: v?.name ?? "" }); }}>
            <option value="">Escolha uma voz…</option>
            {(voices.data ?? []).map((v) => <option key={v.id} value={v.id}>{v.name} · {v.category}{v.labels.accent ? ` · ${v.labels.accent}` : ""}</option>)}
          </Sel>
          {voice?.previewUrl && <PlayButton player={player} url={voice.previewUrl} k="preview" label={`amostra de ${voice.name}`} />}
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field id={`${idp}-model`} label="Modelo"><Sel id={`${idp}-model`} disabled={off} value={value.modelId} onChange={(e) => onChange({ ...value, modelId: e.target.value })}>{(models.data ?? [{ id: value.modelId, name: value.modelId }]).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Sel></Field>
        <Field id={`${idp}-lang`} label="Idioma"><Sel id={`${idp}-lang`} disabled={off} value={value.languageCode ?? ""} onChange={(e) => onChange({ ...value, languageCode: e.target.value || null })}><option value="">Automático</option>{(model?.languages.length ? model.languages : [{ id: value.languageCode ?? "pt", name: value.languageCode ?? "pt" }]).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Sel></Field>
      </div>
      {model && !model.languageEnforcement && <p className="text-[11px] text-fg-subtle">Neste modelo o idioma segue o texto; só os modelos Flash/Turbo v2.5 aceitam impor o idioma.</p>}
      <Field id={`${idp}-style`} label="Estilo de narração"><Sel id={`${idp}-style`} disabled={off} value={value.style} onChange={(e) => { const k = e.target.value as keyof typeof NARRATION_STYLES; if (k in NARRATION_STYLES) onChange({ ...value, style: k, params: { ...value.params, ...NARRATION_STYLES[k].params } }); }}>{Object.entries(NARRATION_STYLES).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}{value.style === "custom" && <option value="custom">Personalizado</option>}</Sel></Field>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        {([["stability", "Estabilidade", 0, 1], ["similarityBoost", "Semelhança", 0, 1], ["style", "Exagero de estilo", 0, 1], ["speed", "Velocidade", 0.7, 1.2]] as const).map(([k, label, min, max]) => (
          <label key={k} className="flex flex-col">
            <span>{label} ({value.params[k].toFixed(2)})</span>
            <input aria-label={`${label} da voz`} type="range" min={min} max={max} step={0.01} disabled={off || (k === "style" && model !== undefined && !model.canUseStyle)} value={value.params[k]} onChange={(e) => setP({ [k]: Number(e.target.value) })} />
          </label>
        ))}
      </div>
      {model && !model.canUseStyle && <p className="text-[11px] text-fg-subtle">Este modelo não usa “exagero de estilo”.</p>}
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={off || (model !== undefined && !model.canUseSpeakerBoost)} checked={value.params.useSpeakerBoost} onChange={(e) => setP({ useSpeakerBoost: e.target.checked })} /> Reforço de semelhança (speaker boost)</label>
    </div>
  );
}

function VoicePanel({ v }: { v: VoiceProjectDTO }) {
  const [cfg, setCfg] = useState(v.settings);
  const save = useVoiceMutation((c: VoiceConfig) => voiceApi.update(v.id, { settings: c }));
  const dirty = JSON.stringify(cfg) !== JSON.stringify(v.settings);
  return (
    <Card padding="sm" className="flex flex-col gap-2" data-testid="voice-panel">
      <h2 className="text-sm font-medium">Voz padrão da narração</h2>
      <VoiceConfigForm idp="pv" value={cfg} onChange={setCfg} />
      {dirty && <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate(cfg)}>Aplicar a todas as frases</Button>}
      {dirty && <p className="text-[11px] text-fg-subtle">Frases com áudio ficam desatualizadas e só são geradas de novo quando você pedir.</p>}
      {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
    </Card>
  );
}

/* ---------------- Regenerar Frase e histórico ---------------- */

function RegenDialog({ v, seg, onClose, player }: { v: VoiceProjectDTO; seg: SegmentDTO; onClose: () => void; player: Player }) {
  const [text, setText] = useState(seg.text);
  const [own, setOwn] = useState(Boolean(seg.override));
  const [cfg, setCfg] = useState<VoiceConfig>(seg.override ?? v.settings);
  const status = useVoiceStatus();
  const takes = useTakes(seg.id);
  const regen = useVoiceMutation(async () => {
    const changed = text.trim() !== seg.text || own !== Boolean(seg.override) || (own && JSON.stringify(cfg) !== JSON.stringify(seg.override));
    if (changed) await voiceApi.patchSegment(seg.id, { text: text.trim(), override: own ? cfg : null });
    return voiceApi.generate(v.id, { segmentIds: [seg.id], force: true });
  });
  const approve = useVoiceMutation((id: string) => voiceApi.approve(id));
  const discard = useVoiceMutation((id: string) => voiceApi.discard(id));
  const busy = seg.status === "queued" || seg.status === "generating";
  const err = regen.error ?? approve.error ?? discard.error;
  return (
    <Dialog open onClose={onClose} title={`Regenerar frase ${seg.number}`}>
      <div className="flex flex-col gap-3" data-testid="regen-dialog">
        <Field id="rg-text" label="Texto"><Textarea id="rg-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} /> Configuração de voz própria nesta frase</label>
        {own && <VoiceConfigForm idp="rg" value={cfg} onChange={setCfg} />}
        <Button variant="primary" leftIcon={<Wand2 size={14} />} disabled={!status.data?.available || !text.trim() || busy} loading={regen.isPending} onClick={() => regen.mutate()}>Gerar nova versão</Button>
        {busy && <GenerationIndicator label="Gerando nova versão" />}
        {seg.candidate && seg.current && (
          <div className="rounded-md border border-brand p-2" data-testid="compare">
            <p className="mb-2 text-sm font-medium">Comparar versões</p>
            <div className="flex flex-col gap-2 text-sm">
              <div className="flex items-center gap-2"><PlayButton player={player} url={voiceApi.fileUrl(seg.current.fileId)} k={`c-${seg.current.id}`} label={`versão atual ${seg.current.version}`} /><span className="flex-1">Atual · v{seg.current.version} · {fmtMs(seg.current.durationMs)}</span></div>
              <div className="flex items-center gap-2"><PlayButton player={player} url={voiceApi.fileUrl(seg.candidate.fileId)} k={`n-${seg.candidate.id}`} label={`nova versão ${seg.candidate.version}`} /><span className="flex-1">Nova · v{seg.candidate.version} · {fmtMs(seg.candidate.durationMs)}</span></div>
              {seg.candidate.text !== seg.current.text && <p className="text-xs text-fg-subtle">Texto da nova versão: “{seg.candidate.text}”</p>}
            </div>
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="primary" loading={approve.isPending} onClick={() => approve.mutate(seg.candidate!.id)}>Aprovar substituição</Button>
              <Button size="sm" variant="ghost" loading={discard.isPending} onClick={() => discard.mutate(seg.candidate!.id)}>Manter a atual</Button>
            </div>
          </div>
        )}
        <div>
          <p className="text-xs uppercase tracking-wide text-fg-subtle">Histórico de versões</p>
          <ul className="mt-1 flex max-h-56 flex-col gap-1 overflow-auto" aria-label="Versões da frase">
            {(takes.data ?? []).map((t) => (
              <li key={t.id} className="flex items-center gap-2 text-sm">
                <PlayButton player={player} url={voiceApi.fileUrl(t.fileId)} k={`h-${t.id}`} label={`versão ${t.version}`} />
                <span className="min-w-0 flex-1 truncate">v{t.version} · {t.config.voiceName || t.config.voiceId} · {fmtMs(t.durationMs)}{t.current ? " · em uso" : t.status === "candidate" ? " · candidata" : t.status === "discarded" ? " · não usada" : ""}<span className="block truncate text-[11px] text-fg-subtle">“{t.text}” · {new Date(t.createdAt).toLocaleString("pt-BR")}</span></span>
                {!t.current && <Button size="sm" variant="ghost" loading={approve.isPending && approve.variables === t.id} onClick={() => approve.mutate(t.id)}>Restaurar</Button>}
              </li>
            ))}
            {takes.data?.length === 0 && <li className="text-xs text-fg-subtle">Ainda sem áudio.</li>}
          </ul>
        </div>
        {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

function SplitDialog({ seg, onClose }: { seg: SegmentDTO; onClose: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [raw, setRaw] = useState(Math.floor(seg.text.length / 2));
  // Mesma regra do servidor: o corte vai para o espaço mais próximo.
  const at = (() => {
    const t = seg.text;
    if (raw <= 0 || raw >= t.length || !/\S/.test(t[raw - 1]!) || !/\S/.test(t[raw]!)) return raw;
    const back = t.lastIndexOf(" ", raw), fwd = t.indexOf(" ", raw);
    return back < 0 ? fwd : fwd < 0 ? back : raw - back <= fwd - raw ? back : fwd;
  })();
  const split = useVoiceMutation(() => voiceApi.splitSegment(seg.id, at));
  return (
    <Dialog open onClose={onClose} title={`Separar frase ${seg.number}`} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={split.isPending} onClick={() => split.mutate(undefined, { onSuccess: onClose })}>Separar aqui</Button></>}>
      <p className="mb-2 text-sm text-fg-muted">Clique no ponto onde a frase deve ser separada (o corte vai para o espaço mais próximo).</p>
      <Textarea ref={ref} aria-label="Texto da frase para separar" readOnly rows={4} value={seg.text} onSelect={() => setRaw(ref.current?.selectionStart ?? raw)} onClick={() => setRaw(ref.current?.selectionStart ?? raw)} />
      <div className="mt-2 grid gap-1 text-sm">
        <p><span className="text-fg-subtle">1ª:</span> {seg.text.slice(0, at).trim() || "—"}</p>
        <p><span className="text-fg-subtle">2ª:</span> {seg.text.slice(at).trim() || "—"}</p>
      </div>
      {split.isError && <InlineAlert className="mt-2">{errorMessage(split.error)}</InlineAlert>}
    </Dialog>
  );
}

/* ---------------- Lista de frases ---------------- */

function SegmentRow({ v, seg, selected, onSelect, player, onRegen, onSplit, available }: { v: VoiceProjectDTO; seg: SegmentDTO; selected: boolean; onSelect: (on: boolean) => void; player: Player; onRegen: () => void; onSplit: () => void; available: boolean }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(seg.text);
  const [insert, setInsert] = useState(false);
  const [newText, setNewText] = useState("");
  const patch = useVoiceMutation((p: { text?: string; pauseAfterMs?: number | null }) => voiceApi.patchSegment(seg.id, p));
  const gen = useVoiceMutation(() => voiceApi.generate(v.id, { segmentIds: [seg.id] }));
  const approve = useVoiceMutation((id: string) => voiceApi.approve(id));
  const discard = useVoiceMutation((id: string) => voiceApi.discard(id));
  const remove = useVoiceMutation(() => voiceApi.removeSegment(seg.id));
  const ins = useVoiceMutation(() => voiceApi.insert(v.id, { afterId: seg.id, text: newText.trim() }));
  const move = useVoiceMutation((dir: -1 | 1) => {
    const ids = v.segments.map((s) => s.id);
    const i = ids.indexOf(seg.id);
    [ids[i], ids[i + dir]] = [ids[i + dir]!, ids[i]!];
    return voiceApi.reorder(v.id, ids);
  });
  const st = STATUS[seg.status];
  const busy = seg.status === "queued" || seg.status === "generating";
  const err = patch.error ?? gen.error ?? approve.error ?? discard.error ?? remove.error ?? ins.error ?? move.error;
  useEffect(() => { if (!edit) setText(seg.text); }, [seg.text, edit]);
  return (
    <li data-testid="segment" data-status={seg.status} className={cn("rounded-lg border bg-ink-900 p-3", selected ? "border-brand" : "border-line", player.playing === `s-${seg.id}` && "ring-1 ring-brand")}>
      <div className="flex items-start gap-2">
        <input type="checkbox" aria-label={`Selecionar frase ${seg.number}`} checked={selected} onChange={(e) => onSelect(e.target.checked)} className="mt-2" />
        <span className="mt-1 w-7 shrink-0 text-right text-sm tabular-nums text-fg-subtle">{seg.number}</span>
        {seg.current ? <PlayButton player={player} url={voiceApi.fileUrl(seg.current.fileId)} k={`s-${seg.id}`} label={`frase ${seg.number}`} /> : <span className="size-8 shrink-0" />}
        <div className="min-w-0 flex-1">
          {edit ? (
            <div className="flex flex-col gap-2">
              <Textarea aria-label={`Texto da frase ${seg.number}`} rows={2} value={text} onChange={(e) => setText(e.target.value)} />
              <div className="flex gap-2">
                <Button size="sm" variant="primary" disabled={!text.trim()} loading={patch.isPending} onClick={() => patch.mutate({ text: text.trim() }, { onSuccess: () => setEdit(false) })}>Salvar texto</Button>
                <Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancelar</Button>
              </div>
            </div>
          ) : (
            <p className="text-sm leading-relaxed">{seg.text}</p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
            <Badge tone={st.tone}>{busy && <Spinner size={10} className="mr-1" />}{st.label}</Badge>
            {seg.current && <span>{fmtMs(seg.current.durationMs)}</span>}
            <span>{seg.voiceName}{seg.override ? " (própria)" : ""}</span>
            {seg.takes > 1 && <span>{seg.takes} versões</span>}
            {seg.edited && <span title={seg.originalText}>texto editado</span>}
            <label className="flex items-center gap-1">pausa depois
              <input aria-label={`Pausa após a frase ${seg.number} (ms)`} type="number" min={0} max={8000} step={50} defaultValue={seg.effectivePauseMs} key={seg.effectivePauseMs} onBlur={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n !== seg.effectivePauseMs) patch.mutate({ pauseAfterMs: n }); }} className="h-6 w-16 rounded border border-line-strong bg-ink-850 px-1 text-fg" /> ms
            </label>
          </div>
          {seg.lastError && <p className="mt-1 text-xs text-warning">{seg.lastError}</p>}
          {seg.status === "review" && seg.candidate && seg.current && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-brand/60 p-2 text-xs" data-testid="inline-compare">
              <span>Nova versão v{seg.candidate.version}:</span>
              <PlayButton player={player} url={voiceApi.fileUrl(seg.current.fileId)} k={`c-${seg.current.id}`} label={`versão atual da frase ${seg.number}`} /><span>atual</span>
              <PlayButton player={player} url={voiceApi.fileUrl(seg.candidate.fileId)} k={`n-${seg.candidate.id}`} label={`nova versão da frase ${seg.number}`} /><span>nova</span>
              <Button size="sm" variant="primary" loading={approve.isPending} onClick={() => approve.mutate(seg.candidate!.id)}>Aprovar</Button>
              <Button size="sm" variant="ghost" loading={discard.isPending} onClick={() => discard.mutate(seg.candidate!.id)}>Manter a atual</Button>
            </div>
          )}
          {insert && (
            <div className="mt-2 flex gap-2">
              <Input aria-label="Nova frase" value={newText} onChange={(e) => setNewText(e.target.value)} placeholder="Texto da nova frase" />
              <Button size="sm" variant="primary" disabled={!newText.trim()} loading={ins.isPending} onClick={() => ins.mutate(undefined, { onSuccess: () => { setInsert(false); setNewText(""); } })}>Inserir</Button>
            </div>
          )}
          {err && <InlineAlert className="mt-2">{errorMessage(err)}</InlineAlert>}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-0.5 sm:w-auto">
          {(seg.status === "missing" || seg.status === "outdated" || seg.status === "error") && <Button size="sm" variant="secondary" disabled={!available} loading={gen.isPending} onClick={() => gen.mutate()}>{seg.status === "error" ? "Tentar de novo" : "Gerar"}</Button>}
          <IconButton size="icon-sm" label={`Editar frase ${seg.number}`} icon={<Pencil size={13} />} onClick={() => setEdit(true)} />
          <IconButton size="icon-sm" label={`Regenerar frase ${seg.number}`} icon={<RotateCw size={13} />} onClick={onRegen} />
          <IconButton size="icon-sm" label={`Histórico da frase ${seg.number}`} icon={<History size={13} />} onClick={onRegen} />
          <IconButton size="icon-sm" label={`Separar frase ${seg.number}`} icon={<Scissors size={13} />} onClick={onSplit} />
          <IconButton size="icon-sm" label={`Inserir frase após a ${seg.number}`} icon={<Plus size={13} />} onClick={() => setInsert(!insert)} />
          <IconButton size="icon-sm" label={`Subir frase ${seg.number}`} icon={<ChevronUp size={13} />} disabled={seg.number === 1} onClick={() => move.mutate(-1)} />
          <IconButton size="icon-sm" label={`Descer frase ${seg.number}`} icon={<ChevronDown size={13} />} disabled={seg.number === v.segments.length} onClick={() => move.mutate(1)} />
          <IconButton size="icon-sm" label={`Remover frase ${seg.number}`} icon={<Trash2 size={13} />} onClick={() => remove.mutate()} />
        </div>
      </div>
    </li>
  );
}

function SegmentsTab({ v, player, available }: { v: VoiceProjectDTO; player: Player; available: boolean }) {
  const [sel, setSel] = useState<string[]>([]);
  const [regen, setRegen] = useState<string | null>(null);
  const [split, setSplit] = useState<string | null>(null);
  const gen = useVoiceMutation(() => voiceApi.generate(v.id, {}));
  const regenSel = useVoiceMutation(() => voiceApi.generate(v.id, { segmentIds: sel, force: true }));
  const merge = useVoiceMutation(() => voiceApi.merge(v.id, sel));
  const pending = v.totals.missing + v.totals.outdated;
  const regSeg = v.segments.find((s) => s.id === regen);
  const splitSeg = v.segments.find((s) => s.id === split);
  const err = gen.error ?? regenSel.error ?? merge.error;
  const audible = v.segments.filter((s) => s.current);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" leftIcon={<Wand2 size={14} />} disabled={!available || !pending} loading={gen.isPending} onClick={() => gen.mutate()}>{pending ? `Gerar ${pending} frase(s) pendente(s)` : "Tudo gerado"}</Button>
        {pending > 0 && <span className="text-xs text-fg-subtle">{v.totals.pendingChars.toLocaleString("pt-BR")} caracteres · ~{v.totals.estimatedCredits} créditos</span>}
        <span className="flex-1" />
        {player.sequence ? <Button size="sm" variant="secondary" onClick={player.stop}>Parar</Button> : <Button size="sm" variant="secondary" disabled={!audible.length} onClick={() => player.playAll(audible.map((s) => ({ url: voiceApi.fileUrl(s.current!.fileId), key: `s-${s.id}`, pauseMs: s.effectivePauseMs })))}>Ouvir tudo em sequência</Button>}
      </div>
      {!available && <InlineAlert tone="warning">A geração de áudio está bloqueada até a ElevenLabs ser configurada no servidor (ELEVENLABS_API_KEY). Dá para preparar o roteiro, a divisão e as pausas.</InlineAlert>}
      {sel.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-ink-900 p-2 text-sm" aria-label="Ações das selecionadas">
          <span>{sel.length} selecionada(s)</span>
          <Button size="sm" variant="secondary" disabled={sel.length < 2} loading={merge.isPending} onClick={() => merge.mutate(undefined, { onSuccess: () => setSel([]) })}>Unir</Button>
          <Button size="sm" variant="secondary" disabled={!available} loading={regenSel.isPending} onClick={() => regenSel.mutate(undefined, { onSuccess: () => setSel([]) })}>Gerar novas versões</Button>
          <IconButton size="icon-sm" label="Limpar seleção" icon={<X size={13} />} onClick={() => setSel([])} />
        </div>
      )}
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      <ol className="flex flex-col gap-2" aria-label="Frases">
        {v.segments.map((s) => <SegmentRow key={s.id} v={v} seg={s} available={available} selected={sel.includes(s.id)} onSelect={(on) => setSel(on ? [...sel, s.id] : sel.filter((x) => x !== s.id))} player={player} onRegen={() => setRegen(s.id)} onSplit={() => setSplit(s.id)} />)}
      </ol>
      {regSeg && <RegenDialog v={v} seg={regSeg} player={player} onClose={() => setRegen(null)} />}
      {splitSeg && <SplitDialog seg={splitSeg} onClose={() => setSplit(null)} />}
    </div>
  );
}

/* ---------------- Roteiro ---------------- */

function ScriptTab({ v }: { v: VoiceProjectDTO }) {
  const [script, setScript] = useState(v.script);
  const [seg, setSeg] = useState(v.segmentation);
  const [src, setSrc] = useState<{ source: string; sourceRef: string | null } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const preview = useMemo(() => (script.trim() ? splitScript(script, seg) : []), [script, seg]);
  const split = useVoiceMutation(() => voiceApi.split(v.id, { script, segmentation: seg, ...(src ?? {}) }));
  const withAudio = v.segments.filter((s) => s.current).length;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      <ScriptInput value={script} onChange={setScript} onSource={setSrc} />
      <Card padding="sm" className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">Divisão</h2>
        <Field id="sg-mode" label="Segmentos"><Sel id="sg-mode" value={seg.mode} onChange={(e) => setSeg({ ...seg, mode: e.target.value as typeof seg.mode })}><option value="sentence">Uma frase por segmento</option><option value="target">Juntar até o tamanho-alvo</option></Sel></Field>
        <Field id="sg-size" label={`Tamanho-alvo (${seg.targetChars} caracteres)`}><input id="sg-size" type="range" min={40} max={600} step={10} value={seg.targetChars} onChange={(e) => setSeg({ ...seg, targetChars: Number(e.target.value) })} /></Field>
        <p className="text-[11px] text-fg-subtle">Frases maiores que {seg.mode === "target" ? Math.round(seg.targetChars * 1.5) : seg.targetChars * 2} caracteres são quebradas em pausas naturais (; : — ,).</p>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={seg.stripMarkdown} onChange={(e) => setSeg({ ...seg, stripMarkdown: e.target.checked })} /> Ignorar títulos e marcações Markdown</label>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={seg.dropBracketed} onChange={(e) => setSeg({ ...seg, dropBracketed: e.target.checked })} /> Ignorar indicações entre [colchetes]</label>
        <p className="text-sm" data-testid="split-preview">{preview.length} segmento(s) · {preview.reduce((n, p) => n + p.text.length, 0).toLocaleString("pt-BR")} caracteres</p>
        <Button variant="primary" disabled={!preview.length} loading={split.isPending} onClick={() => (withAudio ? setConfirm(true) : split.mutate())}>Dividir em frases</Button>
        {split.isError && <InlineAlert>{errorMessage(split.error)}</InlineAlert>}
        {split.isSuccess && <span className="text-xs text-success">Frases atualizadas.</span>}
      </Card>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Dividir o roteiro de novo?" description={`Frases com texto idêntico mantêm o áudio aprovado e as versões. As demais (${withAudio} têm áudio hoje) saem da lista, mas os áudios continuam guardados no histórico.`} confirmLabel="Dividir" loading={split.isPending} onConfirm={() => split.mutate(undefined, { onSuccess: () => setConfirm(false) })} />
    </div>
  );
}

/* ---------------- Montagem ---------------- */

function AssemblyTab({ v, jobs }: { v: VoiceProjectDTO; jobs: VoiceJobDTO[] }) {
  const [asm, setAsm] = useState(v.assembly);
  const [allowOutdated, setAllowOutdated] = useState(false);
  const refs = useRefs();
  const save = useVoiceMutation(() => voiceApi.update(v.id, { assembly: asm }));
  const run = useVoiceMutation(() => voiceApi.assemble(v.id, allowOutdated));
  const [target, setTarget] = useState({ video: "", short: "" });
  const toProj = useVoiceMutation((fileId: string) => voiceApi.toProject(fileId, v.project!.id));
  const toVideo = useVoiceMutation((fileId: string) => voiceApi.toVideo(fileId, target.video));
  const toShort = useVoiceMutation((fileId: string) => voiceApi.toShort(fileId, target.short));
  const done = jobs.filter((j) => j.kind === "assemble" && j.status === "done");
  const last = done[0]?.result as AssemblyResult | undefined;
  const missing = v.segments.filter((s) => !s.current).map((s) => s.number);
  const outdated = v.segments.filter((s) => s.status === "outdated").map((s) => s.number);
  const dirty = JSON.stringify(asm) !== JSON.stringify(v.assembly);
  const err = save.error ?? run.error ?? toProj.error ?? toVideo.error ?? toShort.error;
  return (
    <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <Card padding="sm" className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">Pausas e formato</h2>
        <Field id="as-s" label="Pausa entre frases (ms)"><Input id="as-s" type="number" min={0} max={5000} step={50} value={asm.sentencePauseMs} onChange={(e) => setAsm({ ...asm, sentencePauseMs: Number(e.target.value) || 0 })} /></Field>
        <Field id="as-p" label="Pausa entre parágrafos (ms)"><Input id="as-p" type="number" min={0} max={8000} step={50} value={asm.paragraphPauseMs} onChange={(e) => setAsm({ ...asm, paragraphPauseMs: Number(e.target.value) || 0 })} /></Field>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={asm.trimSilence} onChange={(e) => setAsm({ ...asm, trimSilence: e.target.checked })} /> Aparar silêncios das pontas de cada frase (mantém 40 ms)</label>
        <Field id="as-f" label="Formato"><Sel id="as-f" value={asm.format} onChange={(e) => setAsm({ ...asm, format: e.target.value as typeof asm.format })}><option value="mp3">MP3 (192 kbps)</option><option value="wav">WAV (PCM 16 bits)</option><option value="m4a">M4A (AAC 192 kbps)</option></Sel></Field>
        <p className="text-[11px] text-fg-subtle">Pausas próprias de cada frase (na lista) têm prioridade. Os áudios das frases não são reprocessados além do necessário; micro-fades de 5–10 ms evitam cliques nas emendas.</p>
        {dirty && <Button size="sm" variant="secondary" loading={save.isPending} onClick={() => save.mutate()}>Salvar configurações</Button>}
      </Card>
      <div className="flex flex-col gap-3">
        {missing.length > 0 && <InlineAlert tone="warning">Frases sem áudio: {missing.join(", ")}.</InlineAlert>}
        {outdated.length > 0 && <InlineAlert tone="warning">Frases desatualizadas (o texto ou a voz mudou): {outdated.join(", ")}.<label className="ml-2 inline-flex items-center gap-1"><input type="checkbox" checked={allowOutdated} onChange={(e) => setAllowOutdated(e.target.checked)} /> montar mesmo assim</label></InlineAlert>}
        <Button variant="primary" className="self-start" disabled={missing.length > 0 || dirty || (outdated.length > 0 && !allowOutdated)} loading={run.isPending} onClick={() => run.mutate()}>Montar narração completa</Button>
        {jobs.some((j) => j.kind === "assemble" && ["queued", "running"].includes(j.status)) && <GenerationIndicator label="Montando a narração" />}
        {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
        {last && (
          <Card padding="sm" className="flex flex-col gap-2" data-testid="assembly-result">
            <p className="text-sm font-medium">Narração montada · {fmtMs(last.durationMs)} · {last.format.toUpperCase()} · revisão {last.revision}{last.outdated.length ? ` · com frases desatualizadas (${last.outdated.join(", ")})` : ""}</p>
            <audio controls preload="metadata" src={voiceApi.fileUrl(last.fileId)} className="w-full" aria-label="Narração completa" />
            <div className="flex flex-wrap gap-2 text-xs">
              <a href={voiceApi.fileUrl(last.fileId, true)} className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 hover:bg-ink-800"><Download size={12} />Áudio ({last.format.toUpperCase()})</a>
              <a href={voiceApi.fileUrl(last.srtFileId, true)} className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 hover:bg-ink-800"><Download size={12} />Legendas (SRT)</a>
              {v.project && <Button size="sm" variant="ghost" loading={toProj.isPending} onClick={() => toProj.mutate(last.fileId, { onSuccess: () => toProj.mutate(last.srtFileId) })}>Enviar ao projeto “{v.project.name}”</Button>}
              {toProj.isSuccess && <span className="self-center text-success">Enviado ao projeto.</span>}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="flex gap-2">
                <Sel aria-label="Vídeo do Visual Studio" value={target.video} onChange={(e) => setTarget({ ...target, video: e.target.value })}><option value="">Vídeo do Visual Studio…</option>{(refs.videos.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Sel>
                <Button size="sm" variant="secondary" disabled={!target.video} loading={toVideo.isPending} onClick={() => toVideo.mutate(last.fileId)}>Usar no vídeo</Button>
              </div>
              <div className="flex gap-2">
                <Sel aria-label="Short do Shorts Architect" value={target.short} onChange={(e) => setTarget({ ...target, short: e.target.value })}><option value="">Short…</option>{(refs.shorts.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Sel>
                <Button size="sm" variant="secondary" disabled={!target.short} loading={toShort.isPending} onClick={() => toShort.mutate(last.fileId)}>Usar no Short</Button>
              </div>
              {toVideo.isSuccess && <span className="text-xs text-success">Adicionada como faixa de narração do vídeo.</span>}
              {toShort.isSuccess && <span className="text-xs text-success">Adicionada como narração do Short.</span>}
            </div>
            <details className="text-xs">
              <summary className="cursor-pointer text-fg-subtle">Tempos de cada frase</summary>
              <ol className="mt-1 grid gap-0.5">{last.timings.map((t) => <li key={t.segmentId}>{t.number}. {t.start.toFixed(2)}s – {t.end.toFixed(2)}s</li>)}</ol>
            </details>
          </Card>
        )}
      </div>
    </div>
  );
}

/* ---------------- Voiceover Review ---------------- */

function ReviewTab({ v, available, onRegen }: { v: VoiceProjectDTO; available: boolean; onRegen: (id: string) => void }) {
  const q = useReview(v.id, true);
  const stt = useVoiceMutation(() => voiceApi.transcribe(v.id));
  const r = q.data;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled={!available || !v.segments.some((s) => s.current)} loading={stt.isPending} onClick={() => stt.mutate()}>Conferir pronúncia (Speech-to-Text)</Button>
        <span className="text-xs text-fg-subtle">Transcreve o áudio aprovado de cada frase pela ElevenLabs e compara com o texto. Consome créditos pela duração do áudio.</span>
      </div>
      {stt.isError && <InlineAlert>{errorMessage(stt.error)}</InlineAlert>}
      {!r ? <LoadingState /> : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="review-overall">
            {[["Duração (frases)", fmtMs(r.overall.durationMs)], ["Velocidade", r.overall.wordsPerMinute ? `${r.overall.wordsPerMinute} palavras/min` : "—"], ["Variação de volume", r.overall.loudnessSpreadDb !== null ? `${r.overall.loudnessSpreadDb} dB` : "—"], ["Pronúncia conferida", `${r.overall.checkedPronunciation} de ${r.overall.segments}`]].map(([k, val]) => (
              <Card key={k} padding="sm"><p className="text-[11px] uppercase tracking-wide text-fg-subtle">{k}</p><p className="text-lg font-medium">{val}</p></Card>
            ))}
          </div>
          <Card padding="sm">
            <h2 className="text-sm font-medium">Pontos de atenção (medidos)</h2>
            {r.items.length === 0 ? <p className="mt-1 text-sm text-fg-subtle">Nenhum problema detectado nas medições.</p> : (
              <ul className="mt-2 flex flex-col gap-1.5" aria-label="Pontos de atenção">
                {r.items.map((i, k) => (
                  <li key={k} className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge tone={i.severity === "alta" ? "warning" : "neutral"}>{i.severity}</Badge>
                    <span className="text-fg-subtle">Frase {i.number} · {i.aspect}</span>
                    <span className="min-w-0 flex-1">{i.message}</span>
                    <Button size="sm" variant="ghost" onClick={() => onRegen(i.segmentId)}>Ajustar</Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card padding="sm">
            <h2 className="text-sm font-medium">Não avaliado</h2>
            <ul className="mt-1 list-disc pl-5 text-sm text-fg-muted">{r.notEvaluated.map((n) => <li key={n.aspect}><span className="text-fg">{n.aspect}:</span> {n.reason}</li>)}</ul>
          </Card>
        </>
      )}
    </div>
  );
}

/* ---------------- Página ---------------- */

export const VOICE_TABS = TABS.map((t) => t.id);
export function VoiceEditor({ voiceId, tab, Link, onNavigate }: { voiceId: string; tab: Tab; Link: LinkComp; onNavigate: (h: string) => void }) {
  const q = useVoiceProject(voiceId);
  const status = useVoiceStatus();
  const jobs = useVoiceJobs(voiceId);
  const player = usePlayer();
  const [regen, setRegen] = useState<string | null>(null);
  const rename = useVoiceMutation((name: string) => voiceApi.update(voiceId, { name }));
  const archive = useVoiceMutation(() => voiceApi.update(voiceId, { archived: true }));
  const cancel = useVoiceMutation((id: string) => voiceApi.cancelJob(id));
  const retry = useVoiceMutation((id: string) => voiceApi.retryJob(id));
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <div className="p-8"><ErrorState title="Narração não encontrada" description={errorMessage(q.error)} onRetry={() => onNavigate("/narracao")} /></div>;
  const v = q.data!;
  const available = Boolean(status.data?.available);
  const active = (jobs.data ?? []).filter((j) => ["queued", "running"].includes(j.status));
  const failed = (jobs.data ?? []).filter((j) => j.status === "failed").slice(0, 3);
  const regSeg = v.segments.find((s) => s.id === regen);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/narracao" className="text-xs text-fg-subtle hover:text-fg">← Narrações</Link>
        <Input aria-label="Nome da narração" className="h-9 max-w-xs font-medium" defaultValue={v.name} key={v.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== v.name && rename.mutate(e.target.value.trim())} />
        <Badge tone={available ? "success" : "warning"}>{status.data?.provider ?? "ElevenLabs"}: {available ? "conectada" : "não configurada"}</Badge>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" loading={archive.isPending} onClick={() => archive.mutate(undefined, { onSuccess: () => onNavigate("/narracao") })}>Arquivar</Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm" data-testid="voice-totals">
        <span>{v.totals.segments} frases</span>
        <span className="text-success">{v.totals.ready} prontas</span>
        {v.totals.missing > 0 && <span>{v.totals.missing} sem áudio</span>}
        {v.totals.outdated > 0 && <span className="text-warning">{v.totals.outdated} desatualizadas</span>}
        {v.totals.review > 0 && <span className="text-brand">{v.totals.review} para aprovar</span>}
        <span className="text-fg-subtle">{fmtMs(v.totals.durationMs)} de áudio</span>
        {v.project && <span className="text-fg-subtle">Projeto: {v.project.name}</span>}
      </div>
      <Tabs className="mt-3 px-0" items={TABS} value={tab} onChange={(id) => onNavigate(`/narracao/${voiceId}?tab=${id}`)} />
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <TabPanel id={tab}>
          {tab === "frases" && <SegmentsTab v={v} player={player} available={available} />}
          {tab === "roteiro" && <ScriptTab v={v} />}
          {tab === "montagem" && <AssemblyTab v={v} jobs={jobs.data ?? []} />}
          {tab === "revisao" && <ReviewTab v={v} available={available} onRegen={setRegen} />}
        </TabPanel>
        <div className="flex flex-col gap-3">
          <VoicePanel key={JSON.stringify(v.settings)} v={v} />
          {(active.length > 0 || failed.length > 0) && (
            <Card padding="sm" className="flex flex-col gap-1.5" data-testid="voice-jobs">
              <h2 className="text-sm font-medium">Processamento</h2>
              {active.length > 0 && <GenerationIndicator label={`${active.length} trabalho(s) em andamento`} />}
              <ul className="flex flex-col gap-1 text-xs" aria-label="Trabalhos de voz">
                {[...active, ...failed].map((j) => (
                  <li key={j.id} className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={j.status === "failed" ? "warning" : j.status === "running" ? "brand" : "neutral"}>{{ queued: "Na fila", running: "Processando", failed: "Falhou", done: "Pronto", cancelled: "Cancelado" }[j.status]}</Badge>
                    <span className="min-w-0 flex-1 truncate">{j.label}</span>
                    {["queued", "running"].includes(j.status) && <button type="button" className="text-fg-subtle hover:text-fg" onClick={() => cancel.mutate(j.id)}>Cancelar</button>}
                    {j.status === "failed" && <button type="button" className="text-fg-subtle hover:text-fg" onClick={() => retry.mutate(j.id)}>Tentar de novo</button>}
                    {j.error && j.status === "failed" && <span className="w-full text-warning">{j.error}</span>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      {regSeg && <RegenDialog v={v} seg={regSeg} player={player} onClose={() => setRegen(null)} />}
    </div>
  );
}
