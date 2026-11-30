"use client";
import { useState } from "react";
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, Field, GenerationIndicator, IconButton, InlineAlert, Input, LoadingState, Textarea, cn, errorMessage } from "@seo-master/ui";
import { AudioLines, Copy, Download, Trash2, Wand2 } from "@seo-master/ui/icons";
import { ADAPT_STYLES, VOICE_LIMITS, type AdaptationDTO, type CompareResultDTO, type VoiceConfig, type VoiceProjectDTO } from "@seo-master/contracts";
import { useAdaptations, useAudios, useFullTakes, useLibrary, usePresets, useRefs, useReviewOutput, useVoiceMutation, useVoiceStatus, useVoices, voiceApi } from "./api";
import { PlayButton, Sel, fmtMs, type usePlayer } from "./shared";

type Player = ReturnType<typeof usePlayer>;

/** Confirma operações caras (acima do limite de confirmação) antes de gastar créditos. */
export function useCostGuard() {
  const [pending, setPending] = useState<{ credits: number; run: () => void; label: string } | null>(null);
  const guard = (credits: number, label: string, run: () => void) => (credits > VOICE_LIMITS.confirmAboveCredits ? setPending({ credits, run, label }) : run());
  const dialog = (
    <ConfirmDialog open={Boolean(pending)} onClose={() => setPending(null)} title="Confirmar custo" description={pending ? `${pending.label}: estimativa de ${pending.credits} créditos (acima de ${VOICE_LIMITS.confirmAboveCredits}). Continuar?` : ""} confirmLabel="Gerar" onConfirm={() => { pending?.run(); setPending(null); }} />
  );
  return { guard, dialog };
}

/* ---------------- Limite de créditos ---------------- */

export function BudgetControl({ v }: { v: VoiceProjectDTO }) {
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(v.budget.limit ? String(v.budget.limit) : "");
  const save = useVoiceMutation((n: number | null) => voiceApi.setBudget(v.id, n));
  const over = v.budget.limit !== null && v.budget.spent >= v.budget.limit;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-testid="budget">
      <span className={cn(over ? "text-warning" : "text-fg-subtle")}>Créditos usados: {v.budget.spent}{v.budget.limit !== null ? ` de ${v.budget.limit}` : " (sem limite próprio)"}</span>
      {edit ? (
        <>
          <Input aria-label="Limite de créditos da narração" type="number" min={1} className="h-7 w-24" value={val} onChange={(e) => setVal(e.target.value)} placeholder="sem limite" />
          <Button size="sm" variant="secondary" loading={save.isPending} onClick={() => save.mutate(val.trim() ? Math.max(1, Math.round(Number(val))) : null, { onSuccess: () => setEdit(false) })}>Salvar</Button>
        </>
      ) : <button type="button" className="text-xs underline hover:text-fg" onClick={() => setEdit(true)}>definir limite</button>}
      {save.isError && <span className="text-xs text-warning">{errorMessage(save.error)}</span>}
    </span>
  );
}

/* ---------------- Adaptação para a fala ---------------- */

function DiffView({ a }: { a: AdaptationDTO }) {
  return (
    <div className="grid gap-2 md:grid-cols-2">
      <div><p className="text-[11px] uppercase tracking-wide text-fg-subtle">Original</p><p className="whitespace-pre-wrap rounded-md border border-line bg-ink-900 p-2 text-sm">{a.sourceText}</p></div>
      <div><p className="text-[11px] uppercase tracking-wide text-fg-subtle">Adaptado para a fala</p><p className="whitespace-pre-wrap rounded-md border border-brand/60 bg-ink-900 p-2 text-sm" data-testid="adapted-text">{a.adaptedText}</p></div>
    </div>
  );
}

export function AdaptPanel({ v }: { v: VoiceProjectDTO }) {
  const list = useAdaptations(v.id);
  const [style, setStyle] = useState<string>("conversacional");
  const [instructions, setInstructions] = useState("");
  const [editText, setEditText] = useState<string | null>(null);
  const run = useVoiceMutation(() => voiceApi.adapt(v.id, { style, instructions }));
  const accept = useVoiceMutation((p: { id: string; text?: string }) => voiceApi.acceptAdaptation(p.id, p.text));
  const reject = useVoiceMutation((id: string) => voiceApi.rejectAdaptation(id));
  const proposed = list.data?.find((x) => x.status === "proposed");
  const err = run.error ?? accept.error ?? reject.error;
  return (
    <Card padding="sm" className="flex flex-col gap-2" data-testid="adapt-panel">
      <h2 className="text-sm font-medium">Adaptação para a fala</h2>
      <p className="text-xs text-fg-subtle">O Voiceover Architect (agente pelo Agent Core) ajusta pontuação, pausas, ritmo, ênfase, transições e pronúncia de números e siglas — sem alterar o significado. Você revisa cada mudança antes de aceitar. Usa créditos de IA.</p>
      <div className="grid gap-2 sm:grid-cols-[200px_minmax(0,1fr)]">
        <Field id="ad-style" label="Estilo"><Sel id="ad-style" value={style} onChange={(e) => setStyle(e.target.value)}>{Object.entries(ADAPT_STYLES).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}<option value="custom">Instruções próprias</option></Sel></Field>
        <Field id="ad-ins" label={style === "custom" ? "Instruções (obrigatórias)" : "Instruções adicionais (opcional)"}><Input id="ad-ins" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Ex.: falar com quem está começando; manter termos em inglês" /></Field>
      </div>
      {style !== "custom" && <p className="text-[11px] text-fg-subtle">{ADAPT_STYLES[style as keyof typeof ADAPT_STYLES].guide}.</p>}
      <Button size="sm" variant="primary" className="self-start" leftIcon={<Wand2 size={13} />} disabled={!v.segments.length || (style === "custom" && !instructions.trim())} loading={run.isPending} onClick={() => run.mutate()}>Adaptar o roteiro</Button>
      {run.isPending && <GenerationIndicator label="Adaptando para a fala" />}
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      {proposed && (
        <div className="flex flex-col gap-2 rounded-md border border-line p-2" data-testid="adaptation-proposal">
          <p className="text-sm font-medium">Proposta ({ADAPT_STYLES[proposed.style as keyof typeof ADAPT_STYLES]?.label ?? "personalizada"})</p>
          {proposed.warnings.map((w) => <InlineAlert key={w} tone="warning">{w}</InlineAlert>)}
          {editText === null ? <DiffView a={proposed} /> : <Field id="ad-edit" label="Texto adaptado (editável)"><Textarea id="ad-edit" rows={8} value={editText} onChange={(e) => setEditText(e.target.value)} /></Field>}
          {proposed.changes.length > 0 && (
            <details open className="text-xs">
              <summary className="cursor-pointer text-fg-subtle">{proposed.changes.length} mudança(s) explicada(s)</summary>
              <ul className="mt-1 flex flex-col gap-1" aria-label="Mudanças da adaptação">
                {proposed.changes.map((c, i) => <li key={i}><Badge tone="outline">{c.kind}</Badge> “{c.original}” → “{c.adapted}” <span className="text-fg-subtle">— {c.reason}</span></li>)}
              </ul>
            </details>
          )}
          {proposed.notes && <p className="text-xs text-fg-subtle">{proposed.notes}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" loading={accept.isPending} onClick={() => accept.mutate({ id: proposed.id, text: editText ?? undefined }, { onSuccess: () => setEditText(null) })}>Aceitar e usar como roteiro</Button>
            {editText === null ? <Button size="sm" variant="secondary" onClick={() => setEditText(proposed.adaptedText)}>Editar antes de aceitar</Button> : <Button size="sm" variant="ghost" onClick={() => setEditText(null)}>Ver comparação</Button>}
            <Button size="sm" variant="ghost" loading={reject.isPending} onClick={() => reject.mutate(proposed.id)}>Descartar</Button>
          </div>
          <p className="text-[11px] text-fg-subtle">Ao aceitar, o roteiro é dividido de novo: frases idênticas mantêm o áudio aprovado.</p>
        </div>
      )}
      {(list.data ?? []).filter((x) => x.status !== "proposed").length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-fg-subtle">Histórico de adaptações</summary>
          <ul className="mt-1 flex flex-col gap-1">{list.data!.filter((x) => x.status !== "proposed").map((x) => <li key={x.id}>{new Date(x.createdAt).toLocaleString("pt-BR")} · {ADAPT_STYLES[x.style as keyof typeof ADAPT_STYLES]?.label ?? "personalizada"} · {x.status === "accepted" ? "aceita" : "descartada"}</li>)}</ul>
        </details>
      )}
    </Card>
  );
}

/* ---------------- Narração inteira ---------------- */

export function FullTab({ v, player, available }: { v: VoiceProjectDTO; player: Player; available: boolean }) {
  const takes = useFullTakes(v.id);
  const gen = useVoiceMutation((force: boolean) => voiceApi.generateFull(v.id, force));
  const approve = useVoiceMutation((id: string) => voiceApi.approveFull(id));
  const discard = useVoiceMutation((id: string) => voiceApi.discardFull(id));
  const { guard, dialog } = useCostGuard();
  const f = v.full;
  const busy = f.status === "queued" || f.status === "generating";
  const tooLong = f.chars > VOICE_LIMITS.fullMaxChars;
  const err = gen.error ?? approve.error ?? discard.error;
  const LABEL = { missing: "Sem áudio", queued: "Na fila", generating: "Gerando", ready: "Pronta", outdated: "Desatualizada", review: "Nova versão para aprovar", error: "Erro" } as const;
  return (
    <div className="flex flex-col gap-3" data-testid="full-tab">
      <p className="text-sm text-fg-muted">Gera o roteiro inteiro de uma vez, para máxima continuidade da voz. Para corrigir trechos sem refazer tudo, use a geração frase a frase (Sentence Sync).</p>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={f.status === "ready" ? "success" : f.status === "outdated" || f.status === "error" ? "warning" : f.status === "review" || busy ? "brand" : "outline"} data-testid="full-status">{LABEL[f.status]}</Badge>
        <span className="text-xs text-fg-subtle">{f.chars.toLocaleString("pt-BR")} caracteres · ~{f.estimatedCredits} créditos por geração · limite {VOICE_LIMITS.fullMaxChars.toLocaleString("pt-BR")} caracteres</span>
      </div>
      {tooLong && <InlineAlert tone="warning">O roteiro passa do limite de uma geração. Use a aba Frases (Sentence Sync) e monte a narração.</InlineAlert>}
      {!available && <InlineAlert tone="warning">ElevenLabs não configurada no servidor (ELEVENLABS_API_KEY).</InlineAlert>}
      <div className="flex flex-wrap gap-2">
        {(!f.current || f.status === "outdated" || f.status === "error") && <Button variant="primary" leftIcon={<Wand2 size={14} />} disabled={!available || tooLong || busy || !f.text} loading={gen.isPending && gen.variables === false} onClick={() => guard(f.estimatedCredits, "Narração inteira", () => gen.mutate(false))}>Gerar narração completa</Button>}
        {f.current && f.status !== "outdated" && <Button variant="secondary" disabled={!available || tooLong || busy} loading={gen.isPending && gen.variables === true} onClick={() => guard(f.estimatedCredits, "Nova versão da narração", () => gen.mutate(true))}>Gerar nova versão</Button>}
      </div>
      {busy && <GenerationIndicator label="Gerando a narração inteira" />}
      {f.lastError && <InlineAlert>{f.lastError}</InlineAlert>}
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      {f.current && (
        <Card padding="sm" className="flex flex-col gap-2">
          <p className="text-sm font-medium">Em uso · v{f.current.version} · {fmtMs(f.current.durationMs)} · {f.current.config.voiceName}</p>
          <audio controls preload="metadata" src={voiceApi.fileUrl(f.current.fileId)} className="w-full" aria-label="Narração inteira em uso" />
        </Card>
      )}
      {f.candidate && f.current && (
        <Card padding="sm" className="flex flex-col gap-2 border-brand" data-testid="full-compare">
          <p className="text-sm font-medium">Comparar: v{f.current.version} (em uso) × v{f.candidate.version} (nova)</p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <PlayButton player={player} url={voiceApi.fileUrl(f.current.fileId)} k={`fc-${f.current.id}`} label="versão em uso" /><span>em uso · {fmtMs(f.current.durationMs)}</span>
            <PlayButton player={player} url={voiceApi.fileUrl(f.candidate.fileId)} k={`fn-${f.candidate.id}`} label="nova versão" /><span>nova · {fmtMs(f.candidate.durationMs)}</span>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="primary" loading={approve.isPending} onClick={() => approve.mutate(f.candidate!.id)}>Aprovar nova versão</Button>
            <Button size="sm" variant="ghost" loading={discard.isPending} onClick={() => discard.mutate(f.candidate!.id)}>Manter a atual</Button>
          </div>
        </Card>
      )}
      <Card padding="sm">
        <h2 className="text-sm font-medium">Histórico de versões</h2>
        <ul className="mt-2 flex flex-col gap-1" aria-label="Versões da narração inteira">
          {(takes.data ?? []).map((t) => (
            <li key={t.id} className="flex items-center gap-2 text-sm">
              <PlayButton player={player} url={voiceApi.fileUrl(t.fileId)} k={`fh-${t.id}`} label={`versão ${t.version}`} />
              <span className="min-w-0 flex-1 truncate">v{t.version} · {t.config.voiceName} · {fmtMs(t.durationMs)} · {t.credits} créditos{t.current ? " · em uso" : t.status === "candidate" ? " · candidata" : ""}<span className="block text-[11px] text-fg-subtle">{new Date(t.createdAt).toLocaleString("pt-BR")}</span></span>
              {!t.current && <Button size="sm" variant="ghost" onClick={() => approve.mutate(t.id)}>Restaurar</Button>}
            </li>
          ))}
          {takes.data?.length === 0 && <li className="text-xs text-fg-subtle">Nenhuma versão ainda.</li>}
        </ul>
      </Card>
      {dialog}
    </div>
  );
}

/* ---------------- Predefinições e comparação ---------------- */

export function PresetsCard({ v, cfg }: { v: VoiceProjectDTO; cfg: VoiceConfig }) {
  const list = usePresets();
  const [name, setName] = useState("");
  const create = useVoiceMutation(() => voiceApi.createPreset({ name: name.trim(), notes: "", config: cfg }));
  const apply = useVoiceMutation((pid: string) => voiceApi.applyPreset(v.id, pid));
  const del = useVoiceMutation((pid: string) => voiceApi.deletePreset(pid));
  return (
    <Card padding="sm" className="flex flex-col gap-2" data-testid="presets">
      <h2 className="text-sm font-medium">Predefinições de voz</h2>
      <ul className="flex flex-col gap-1" aria-label="Predefinições">
        {(list.data ?? []).map((p) => (
          <li key={p.id} className="flex items-center gap-1 text-sm">
            <span className="min-w-0 flex-1 truncate">{p.name}<span className="block truncate text-[11px] text-fg-subtle">{p.config.voiceName || "sem voz"} · {p.config.modelId}</span></span>
            <Button size="sm" variant="ghost" loading={apply.isPending && apply.variables === p.id} onClick={() => apply.mutate(p.id)}>Aplicar</Button>
            <IconButton size="icon-sm" label={`Excluir predefinição ${p.name}`} icon={<Trash2 size={12} />} onClick={() => del.mutate(p.id)} />
          </li>
        ))}
        {list.data?.length === 0 && <li className="text-xs text-fg-subtle">Nenhuma ainda.</li>}
      </ul>
      <div className="flex gap-2">
        <Input aria-label="Nome da predefinição" className="h-8" placeholder="Salvar a voz atual como…" value={name} onChange={(e) => setName(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={!name.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: () => setName("") })}>Salvar</Button>
      </div>
      {(create.error ?? apply.error) && <InlineAlert>{errorMessage(create.error ?? apply.error)}</InlineAlert>}
    </Card>
  );
}

export function CompareVoicesDialog({ v, player, initialVoiceId, onClose, onUse }: { v: VoiceProjectDTO; player: Player; initialVoiceId: string | null; onClose: () => void; onUse: (voiceId: string, name: string) => void }) {
  const status = useVoiceStatus();
  const voices = useVoices(Boolean(status.data?.available));
  const [sel, setSel] = useState<string[]>(initialVoiceId ? [initialVoiceId] : []);
  const [text, setText] = useState((v.segments[0]?.text ?? "Olá! Esta é uma amostra da minha voz.").slice(0, VOICE_LIMITS.sampleMaxChars));
  const [res, setRes] = useState<CompareResultDTO>([]);
  const run = useVoiceMutation(() => voiceApi.compare(v.id, { voiceIds: sel, text }));
  return (
    <Dialog open onClose={onClose} title="Comparar vozes">
      <div className="flex flex-col gap-3" data-testid="compare-voices">
        <p className="text-sm text-fg-muted">Gera a mesma frase em até {VOICE_LIMITS.compareMaxVoices} vozes da sua conta, com o modelo e os parâmetros atuais. Custo real (contado no limite da narração).</p>
        <ul className="flex max-h-56 flex-col gap-1 overflow-auto" aria-label="Vozes para comparar">
          {(voices.data ?? []).map((x) => {
            const on = sel.includes(x.id);
            return (
              <li key={x.id}>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={on} disabled={!on && sel.length >= VOICE_LIMITS.compareMaxVoices} onChange={() => setSel(on ? sel.filter((y) => y !== x.id) : [...sel, x.id])} />
                  <span>{x.name}<span className="block text-[11px] text-fg-subtle">{x.category}{Object.entries(x.labels).map(([k, val]) => ` · ${k}: ${val}`).join("")}{x.description ? ` — ${x.description}` : ""}</span></span>
                </label>
              </li>
            );
          })}
        </ul>
        <Field id="cv-text" label={`Frase de teste (até ${VOICE_LIMITS.sampleMaxChars} caracteres)`}><Input id="cv-text" maxLength={VOICE_LIMITS.sampleMaxChars} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <Button variant="primary" disabled={!sel.length || text.trim().length < 3} loading={run.isPending} onClick={() => run.mutate(undefined, { onSuccess: setRes })}>Gerar amostras</Button>
        {run.isError && <InlineAlert>{errorMessage(run.error)}</InlineAlert>}
        {res.length > 0 && (
          <ul className="flex flex-col gap-2" aria-label="Amostras geradas">
            {res.map((r) => (
              <li key={r.fileId} className="flex items-center gap-2 text-sm">
                <PlayButton player={player} url={voiceApi.fileUrl(r.fileId)} k={`cmp-${r.fileId}`} label={`amostra de ${r.voiceName}`} />
                <span className="flex-1">{r.voiceName} · {fmtMs(r.durationMs)} · {r.credits} crédito(s)</span>
                <Button size="sm" variant="secondary" onClick={() => onUse(r.voiceId, r.voiceName)}>Usar esta voz</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

/* ---------------- Revisão e exportação ---------------- */

export function ReviewExportTab({ v, available, onRegen }: { v: VoiceProjectDTO; available: boolean; onRegen: (segmentId: string) => void }) {
  const [kind, setKind] = useState<"full" | "assembly">(v.outputs[0]?.kind ?? "full");
  const out = v.outputs.find((o) => o.kind === kind);
  const review = useReviewOutput(v.id, kind, Boolean(out));
  const [note, setNote] = useState("");
  const [ack, setAck] = useState(false);
  const refs = useRefs();
  const [target, setTarget] = useState({ video: "", short: "" });
  const stt = useVoiceMutation(() => (kind === "full" ? voiceApi.transcribe(v.id, undefined, true) : voiceApi.transcribe(v.id)));
  const approve = useVoiceMutation(() => voiceApi.approveExport(v.id, { kind, note, acknowledgeIssues: ack }));
  const revoke = useVoiceMutation(() => voiceApi.revokeExport(v.id));
  const toProj = useVoiceMutation(async () => { await voiceApi.toProject(v.exportApproval!.fileId, v.project!.id); if (v.exportApproval!.srtFileId) await voiceApi.toProject(v.exportApproval!.srtFileId, v.project!.id); });
  const toVideo = useVoiceMutation(() => voiceApi.toVideo(v.exportApproval!.fileId, target.video));
  const toShort = useVoiceMutation(() => voiceApi.toShort(v.exportApproval!.fileId, target.short));
  const ap = v.exportApproval;
  const r = review.data;
  const high = r?.items.filter((i) => i.severity === "alta").length ?? 0;
  const err = stt.error ?? approve.error ?? revoke.error ?? toProj.error ?? toVideo.error ?? toShort.error;
  if (!v.outputs.length) return <EmptyState icon={<AudioLines size={20} />} title="Nada para exportar ainda" description="Gere a narração inteira ou monte a narração frase a frase. A exportação só é liberada depois da revisão." />;
  return (
    <div className="flex flex-col gap-3" data-testid="review-export">
      <div className="flex flex-wrap items-end gap-2">
        <Field id="rx-kind" label="Arquivo a exportar"><Sel id="rx-kind" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setAck(false); }}>{v.outputs.map((o) => <option key={o.kind} value={o.kind}>{o.label} · {fmtMs(o.durationMs)}</option>)}</Sel></Field>
        <Button variant="secondary" disabled={!available} loading={stt.isPending} onClick={() => stt.mutate()}>Conferir pronúncia (Speech-to-Text)</Button>
      </div>
      {out && <audio controls preload="metadata" src={voiceApi.fileUrl(out.fileId)} className="w-full" aria-label="Arquivo em revisão" />}
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      {!r ? <LoadingState /> : (
        <Card padding="sm" className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">Revisão antes da exportação</h2>
          <p className="text-xs text-fg-subtle">Duração {fmtMs(r.overall.durationMs)}{r.overall.wordsPerMinute ? ` · ${r.overall.wordsPerMinute} palavras/min` : ""} · pronúncia conferida em {r.overall.checkedPronunciation} de {r.overall.segments}</p>
          {r.items.length === 0 ? <p className="text-sm text-success">Nenhum problema detectado nas medições.</p> : (
            <ul className="flex flex-col gap-1" aria-label="Itens da revisão">
              {r.items.map((i, k) => <li key={k} className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={i.severity === "alta" ? "warning" : "neutral"}>{i.severity}</Badge><span className="min-w-0 flex-1">{i.number ? `Frase ${i.number} · ` : ""}{i.aspect}: {i.message}</span>{i.segmentId && <Button size="sm" variant="ghost" onClick={() => onRegen(i.segmentId)}>Ajustar</Button>}</li>)}
            </ul>
          )}
          <ul className="list-disc pl-5 text-xs text-fg-muted">{r.notEvaluated.map((n) => <li key={n.aspect}><span className="text-fg">{n.aspect} (não avaliado):</span> {n.reason}</li>)}</ul>
        </Card>
      )}
      {ap && out && ap.fileId === out.fileId ? (
        <Card padding="sm" className="flex flex-col gap-2 border-success" data-testid="export-area">
          <p className="text-sm font-medium text-success">Aprovado para exportação em {new Date(ap.at).toLocaleString("pt-BR")}{ap.acknowledged ? ` · com ${ap.highIssues} ponto(s) de alta prioridade confirmados` : ""}</p>
          {ap.note && <p className="text-xs text-fg-subtle">Observação: {ap.note}</p>}
          <div className="flex flex-wrap gap-2 text-xs">
            <a href={voiceApi.fileUrl(ap.fileId, true)} className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 hover:bg-ink-800"><Download size={12} />Baixar áudio</a>
            {ap.srtFileId && <a href={voiceApi.fileUrl(ap.srtFileId, true)} className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 hover:bg-ink-800"><Download size={12} />Baixar legendas (SRT)</a>}
            {v.project && <Button size="sm" variant="ghost" loading={toProj.isPending} onClick={() => toProj.mutate()}>Salvar no projeto “{v.project.name}”</Button>}
            <Button size="sm" variant="ghost" loading={revoke.isPending} onClick={() => revoke.mutate()}>Revogar aprovação</Button>
          </div>
          {toProj.isSuccess && <span className="text-xs text-success">Salvo nos arquivos do projeto.</span>}
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex gap-2">
              <Sel aria-label="Vídeo do Visual Studio" value={target.video} onChange={(e) => setTarget({ ...target, video: e.target.value })}><option value="">Vídeo do Visual Studio…</option>{(refs.videos.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Sel>
              <Button size="sm" variant="secondary" disabled={!target.video} loading={toVideo.isPending} onClick={() => toVideo.mutate()}>Usar no vídeo</Button>
            </div>
            <div className="flex gap-2">
              <Sel aria-label="Short do Shorts Architect" value={target.short} onChange={(e) => setTarget({ ...target, short: e.target.value })}><option value="">Short…</option>{(refs.shorts.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Sel>
              <Button size="sm" variant="secondary" disabled={!target.short} loading={toShort.isPending} onClick={() => toShort.mutate()}>Usar no Short</Button>
            </div>
            {toVideo.isSuccess && <span className="text-xs text-success">Adicionada como faixa de narração do vídeo.</span>}
            {toShort.isSuccess && <span className="text-xs text-success">Adicionada como narração do Short.</span>}
          </div>
        </Card>
      ) : (
        <Card padding="sm" className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">Aprovar para exportação</h2>
          <p className="text-xs text-fg-subtle">Baixar e enviar a projetos, vídeos ou Shorts só é liberado depois desta aprovação. Ouça o arquivo acima antes de aprovar.</p>
          <Field id="rx-note" label={high ? "Justificativa (obrigatória com pontos de alta prioridade)" : "Observação (opcional)"}><Input id="rx-note" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          {high > 0 && <label className="flex items-center gap-2 text-sm text-warning"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Exportar mesmo com {high} ponto(s) de alta prioridade</label>}
          <Button variant="primary" className="self-start" disabled={!r || (high > 0 && (!ack || !note.trim()))} loading={approve.isPending} onClick={() => approve.mutate()}>Aprovar para exportação</Button>
        </Card>
      )}
    </div>
  );
}

/* ---------------- Biblioteca ---------------- */

export function LibraryView({ onNavigate, player }: { onNavigate: (h: string) => void; player: Player }) {
  const [tab, setTab] = useState<"narracoes" | "audios" | "predefinicoes">("narracoes");
  const [q, setQ] = useState("");
  const lib = useLibrary(tab === "narracoes" ? q : "");
  const auds = useAudios(q, tab === "audios");
  const presets = usePresets();
  const dup = useVoiceMutation((id: string) => voiceApi.duplicate(id));
  const rename = useVoiceMutation((p: { id: string; name: string }) => voiceApi.update(p.id, { name: p.name }));
  const remove = useVoiceMutation((id: string) => voiceApi.remove(id));
  const delAudio = useVoiceMutation((p: { kind: "full" | "segment"; id: string }) => voiceApi.deleteAudio(p.kind, p.id));
  const delPreset = useVoiceMutation((id: string) => voiceApi.deletePreset(id));
  const [confirm, setConfirm] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const err = dup.error ?? rename.error ?? remove.error ?? delAudio.error ?? delPreset.error;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Biblioteca">
        {([["narracoes", "Narrações"], ["audios", "Áudios"], ["predefinicoes", "Predefinições de voz"]] as const).map(([k, l]) => <Button key={k} size="sm" role="tab" aria-selected={tab === k} variant={tab === k ? "primary" : "ghost"} onClick={() => setTab(k)}>{l}</Button>)}
        {tab !== "predefinicoes" && <Input aria-label="Pesquisar na biblioteca" placeholder="Pesquisar por nome, texto ou voz…" className="h-9 min-w-52 flex-1" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      {tab === "narracoes" && (lib.isLoading ? <LoadingState /> : (lib.data ?? []).length === 0 ? (
        <EmptyState icon={<AudioLines size={20} />} title={q ? "Nada encontrado" : "Nenhuma narração"} description="Comece com “Nova narração”: cole o roteiro, importe do Script Agent, Shorts ou AI Workspace, ou envie um documento." />
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Narrações">
          {lib.data!.map((n) => {
            const out = n.outputs[0];
            return (
              <li key={n.id} data-testid="library-narration">
                <Card padding="sm" className="flex flex-wrap items-center gap-3">
                  {out ? <PlayButton player={player} url={voiceApi.fileUrl(out.fileId)} k={`lib-${n.id}`} label={`narração ${n.name}`} /> : <span className="size-8" />}
                  <div className="min-w-0 flex-1">
                    {editing?.id === n.id ? (
                      <div className="flex gap-2"><Input aria-label="Novo nome" className="h-8" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /><Button size="sm" variant="primary" disabled={!editing.name.trim()} onClick={() => rename.mutate({ id: n.id, name: editing.name.trim() }, { onSuccess: () => setEditing(null) })}>Salvar</Button></div>
                    ) : (
                      <button type="button" className="text-left font-medium hover:underline" onClick={() => onNavigate(`/narracao/${n.id}`)}>{n.name}</button>
                    )}
                    <p className="truncate text-xs text-fg-subtle">{n.voiceName || "sem voz"} · {n.segments} frase(s){out ? ` · ${fmtMs(out.durationMs)}` : ""}{n.project ? ` · ${n.project.name}` : ""} · {n.spent} créditos{n.approved ? " · aprovada para exportação" : ""}</p>
                    {n.excerpt && <p className="truncate text-xs text-fg-muted">“{n.excerpt}”</p>}
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ id: n.id, name: n.name })}>Renomear</Button>
                    <IconButton size="icon-sm" label={`Duplicar ${n.name}`} icon={<Copy size={13} />} onClick={() => dup.mutate(n.id)} />
                    <IconButton size="icon-sm" label={`Excluir ${n.name}`} icon={<Trash2 size={13} />} onClick={() => setConfirm(n.id)} />
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      ))}
      {tab === "audios" && (auds.isLoading ? <LoadingState /> : (
        <ul className="flex flex-col gap-1" aria-label="Áudios">
          {(auds.data ?? []).map((x) => (
            <li key={`${x.kind}-${x.id}`} className="flex items-center gap-2 rounded-md border border-line p-2 text-sm" data-testid="library-audio">
              <PlayButton player={player} url={voiceApi.fileUrl(x.fileId)} k={`au-${x.id}`} label={`${x.label} de ${x.narrationName}`} />
              <span className="min-w-0 flex-1"><span className="block truncate">{x.narrationName} · {x.label} · {fmtMs(x.durationMs)} · {x.status}</span><span className="block truncate text-xs text-fg-subtle">{x.voiceName}{x.text ? ` — “${x.text}”` : ""}</span></span>
              {x.deletable && x.kind !== "assembly" && <IconButton size="icon-sm" label={`Excluir ${x.label}`} icon={<Trash2 size={12} />} onClick={() => delAudio.mutate({ kind: x.kind as "full" | "segment", id: x.id })} />}
            </li>
          ))}
          {auds.data?.length === 0 && <li className="text-sm text-fg-subtle">Nenhum áudio.</li>}
        </ul>
      ))}
      {tab === "predefinicoes" && (
        <ul className="flex flex-col gap-1" aria-label="Predefinições salvas">
          {(presets.data ?? []).map((p) => <li key={p.id} className="flex items-center gap-2 rounded-md border border-line p-2 text-sm"><span className="flex-1">{p.name}<span className="block text-xs text-fg-subtle">{p.config.voiceName || "sem voz"} · {p.config.modelId} · estabilidade {p.config.params.stability.toFixed(2)} · velocidade {p.config.params.speed.toFixed(2)}</span></span><IconButton size="icon-sm" label={`Excluir predefinição ${p.name}`} icon={<Trash2 size={12} />} onClick={() => delPreset.mutate(p.id)} /></li>)}
          {presets.data?.length === 0 && <li className="text-sm text-fg-subtle">Salve predefinições pelo painel de voz de uma narração.</li>}
        </ul>
      )}
      <ConfirmDialog open={Boolean(confirm)} onClose={() => setConfirm(null)} title="Excluir narração?" description="Remove a narração da biblioteca com frases, versões, adaptações e trabalhos. Arquivos já enviados a projetos, vídeos ou Shorts continuam lá." confirmLabel="Excluir" loading={remove.isPending} onConfirm={() => remove.mutate(confirm!, { onSuccess: () => setConfirm(null) })} />
    </div>
  );
}
