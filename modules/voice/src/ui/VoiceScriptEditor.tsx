"use client";
import { useMemo, useState } from "react";
import { Badge, Button, Card, ConfirmDialog, Dialog, ErrorState, Field, GenerationIndicator, InlineAlert, Input, LoadingState, TabPanel, Tabs, Textarea, cn, errorMessage, usePageMeta } from "@seo-master/ui";
import { Check, Copy, Download, GitCompare, Pencil, RotateCcw, Send, Wand2, X } from "@seo-master/ui/icons";
import { VOICESCRIPT_LANGUAGES, VOICESCRIPT_STYLES, type Decision, type ProposalDTO, type ScriptDoc, type VoiceScriptDTO, type VoiceScriptLanguage, type VoiceScriptSettings, type VoiceScriptStyle } from "@seo-master/contracts";
import { applyProposal, diffTexts, diffWords, docText, narratorScript, type DiffPart } from "../scriptdoc";
import { Sel, type LinkComp } from "./shared";
import { fmtSec } from "./VoiceScriptHome";
import { useProposals, useScript, useVersion, useVsMutation, useVsProjects, vsApi } from "./voicescript-api";

export const VS_TABS = ["adaptacao", "roteiro", "comparar", "historico"] as const;
type Tab = (typeof VS_TABS)[number];
const TABS: { id: Tab; label: string }[] = [{ id: "adaptacao", label: "Adaptação" }, { id: "roteiro", label: "Roteiro preparado" }, { id: "comparar", label: "Comparar" }, { id: "historico", label: "Histórico" }];
const KIND_LABEL: Record<string, string> = { original: "Original", adaptation: "Adaptação", manual: "Edição manual", restore: "Restauração", voiceover: "Da narração" };
const DEC: Record<Decision, { label: string; tone: "outline" | "success" | "warning" }> = { pending: { label: "Pendente", tone: "outline" }, accepted: { label: "Aceita", tone: "success" }, rejected: { label: "Rejeitada", tone: "warning" } };

function download(name: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80);

export function Diff({ parts }: { parts: DiffPart[] }) {
  return (
    <span>
      {parts.map((p, i) =>
        p.type === "same" ? <span key={i}>{p.text}</span> : p.type === "del" ? <del key={i} className="rounded-sm bg-danger-soft px-0.5 text-danger decoration-danger/60">{p.text}</del> : <ins key={i} className="rounded-sm bg-success-soft px-0.5 text-success no-underline">{p.text}</ins>,
      )}
    </span>
  );
}

function DecisionButtons({ id, decision, label, onDecide, disabled }: { id: string; decision: Decision; label: string; onDecide: (id: string, d: Decision) => void; disabled?: boolean }) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Badge tone={DEC[decision].tone}>{DEC[decision].label}</Badge>
      <Button size="sm" variant={decision === "accepted" ? "primary" : "secondary"} aria-label={`Aceitar ${label}`} aria-pressed={decision === "accepted"} disabled={disabled} onClick={() => onDecide(id, decision === "accepted" ? "pending" : "accepted")} leftIcon={<Check size={13} />}>Aceitar</Button>
      <Button size="sm" variant={decision === "rejected" ? "danger" : "ghost"} aria-label={`Rejeitar ${label}`} aria-pressed={decision === "rejected"} disabled={disabled} onClick={() => onDecide(id, decision === "rejected" ? "pending" : "rejected")} leftIcon={<X size={13} />}>Rejeitar</Button>
    </div>
  );
}

/* ---------------- Proposta (aceitar/rejeitar) ---------------- */

function ProposalView({ s, p }: { s: VoiceScriptDTO; p: ProposalDTO }) {
  const decide = useVsMutation((d: Record<string, Decision>) => vsApi.decide(p.id, d));
  const apply = useVsMutation(() => vsApi.apply(p.id));
  const discard = useVsMutation(() => vsApi.discard(p.id));
  const [preview, setPreview] = useState(false);
  const onDecide = (id: string, d: Decision) => decide.mutate({ [id]: d });
  const all = [...p.edits, ...p.annotations.pauses, ...p.annotations.emphasis, ...p.annotations.intonation, ...p.annotations.pronunciation];
  const setAll = (d: Decision) => decide.mutate(Object.fromEntries(all.map((x) => [x.id, d])));
  const accepted = all.filter((x) => x.decision === "accepted").length;
  const outdated = p.baseVersion !== s.currentVersion;
  const result = useMemo(() => {
    if (!preview || outdated) return null;
    const base: ScriptDoc = { paragraphs: [], pronunciation: s.current.doc.pronunciation };
    for (const u of p.units) {
      (base.paragraphs[u.paragraph] ??= { sentences: [] }).sentences.push(s.current.doc.paragraphs[u.paragraph]?.sentences.find((x) => x.text === u.text) ?? { text: u.text, pauseAfterMs: null, emphasis: [], intonation: null });
    }
    return docText(applyProposal(base, p.edits, p.annotations).doc);
  }, [preview, outdated, p, s.current.doc]);
  const unitText = (n: number) => p.units.find((u) => u.n === n)?.text ?? "";
  const paragraphs = [...new Set(p.units.map((u) => u.paragraph))];
  const busy = decide.isPending;
  return (
    <div className="flex flex-col gap-4" data-testid="vs-proposal">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="brand">Proposta · {VOICESCRIPT_STYLES[p.style as VoiceScriptStyle]?.label ?? p.style}</Badge>
        <span className="text-xs text-fg-subtle">sobre a versão {p.baseVersion}{p.scope.kind === "paragraphs" ? ` · parágrafos ${p.scope.indexes.map((i) => i + 1).join(", ")}` : " · roteiro inteiro"} · {p.edits.length} alterações · {accepted} de {all.length} itens aceitos</span>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" disabled={busy || outdated} onClick={() => setAll("accepted")}>Aceitar todas</Button>
        <Button size="sm" variant="ghost" disabled={busy || outdated} onClick={() => setAll("rejected")}>Rejeitar todas</Button>
      </div>
      {outdated && <InlineAlert tone="warning">O roteiro mudou depois desta proposta (versão {p.baseVersion} → {s.currentVersion}). Descarte-a e peça uma nova adaptação.</InlineAlert>}
      {p.warnings.map((w) => <InlineAlert key={w} tone="warning">{w}</InlineAlert>)}
      {p.notes && <p className="rounded-md border border-line bg-ink-850 px-3 py-2 text-sm text-fg-muted"><span className="font-medium text-fg">Observações do agente: </span>{p.notes}</p>}
      {(decide.isError || apply.isError || discard.isError) && <InlineAlert>{errorMessage(decide.error ?? apply.error ?? discard.error)}</InlineAlert>}

      <section aria-label="Alterações propostas" className="flex flex-col gap-3">
        <h2 className="text-sm font-medium">Alterações no texto</h2>
        {p.edits.length === 0 && <p className="text-sm text-fg-subtle">O agente não propôs mudanças no texto{all.length ? "; veja as indicações abaixo" : ""}.</p>}
        {paragraphs.map((pi) => {
          const edits = p.edits.filter((e) => e.paragraph === pi);
          if (!edits.length) return null;
          return (
            <div key={pi} className="flex flex-col gap-2">
              <p className="text-[11px] uppercase tracking-wide text-fg-subtle">Parágrafo {pi + 1}</p>
              {edits.map((e, i) => (
                <div key={e.id} className={cn("rounded-lg border p-3", e.decision === "accepted" ? "border-success/40" : e.decision === "rejected" ? "border-line opacity-70" : "border-line-strong")} data-testid={`vs-edit-${e.id}`}>
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-fg-subtle">Frase{e.from === e.to ? ` ${e.from}` : `s ${e.from}–${e.to}`} · <span className="text-fg-muted">{e.kind}</span></p>
                      <p className="mt-1 text-sm leading-relaxed"><Diff parts={diffWords(e.original, e.text || "")} /></p>
                      {!e.text && <p className="mt-1 text-xs text-warning">Remove o trecho.</p>}
                      <p className="mt-1 text-xs text-fg-muted">Motivo: {e.reason}</p>
                    </div>
                    <DecisionButtons id={e.id} decision={e.decision} label={`alteração ${p.edits.indexOf(e) + 1 || i + 1}`} onDecide={onDecide} disabled={busy || outdated} />
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </section>

      {(p.annotations.pauses.length + p.annotations.emphasis.length + p.annotations.intonation.length + p.annotations.pronunciation.length > 0) && (
        <section aria-label="Indicações de narração" className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">Pausas, ênfases, entonação e pronúncia</h2>
          <p className="text-xs text-fg-subtle">As pausas viram a configuração de pausa das frases no Sentence Sync; ênfase, entonação e pronúncia ficam como orientação no roteiro (não são inseridas como marcação no texto enviado à voz).</p>
          <ul className="flex flex-col gap-1.5">
            {p.annotations.pauses.map((x, i) => <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-sm"><span className="min-w-0 flex-1"><b>Pausa de {x.ms} ms</b> depois de “{unitText(x.after).slice(0, 80)}” <span className="text-xs text-fg-muted">— {x.reason}</span></span><DecisionButtons id={x.id} decision={x.decision} label={`pausa ${i + 1}`} onDecide={onDecide} disabled={busy || outdated} /></li>)}
            {p.annotations.emphasis.map((x, i) => <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-sm"><span className="min-w-0 flex-1"><b>Ênfase</b> em “{x.words}” (frase {x.unit}) <span className="text-xs text-fg-muted">— {x.reason}</span></span><DecisionButtons id={x.id} decision={x.decision} label={`ênfase ${i + 1}`} onDecide={onDecide} disabled={busy || outdated} /></li>)}
            {p.annotations.intonation.map((x, i) => <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-sm"><span className="min-w-0 flex-1"><b>Entonação: {x.tone}</b> (frase {x.unit}) <span className="text-xs text-fg-muted">— {x.reason}</span></span><DecisionButtons id={x.id} decision={x.decision} label={`entonação ${i + 1}`} onDecide={onDecide} disabled={busy || outdated} /></li>)}
            {p.annotations.pronunciation.map((x, i) => <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-sm"><span className="min-w-0 flex-1"><b>Pronúncia</b>: {x.term} → “{x.spoken}” <span className="text-xs text-fg-muted">— {x.reason}</span></span><DecisionButtons id={x.id} decision={x.decision} label={`pronúncia ${i + 1}`} onDecide={onDecide} disabled={busy || outdated} /></li>)}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <Button variant="primary" disabled={!accepted || outdated} loading={apply.isPending} onClick={() => apply.mutate(undefined)}>Aplicar aceitas (nova versão)</Button>
        <Button variant="ghost" loading={discard.isPending} onClick={() => discard.mutate(undefined)}>Descartar proposta</Button>
        <span className="flex-1" />
        {!outdated && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={preview} onChange={(e) => setPreview(e.target.checked)} /> Prévia com o que foi aceito</label>}
      </div>
      {apply.data?.skipped.length ? <InlineAlert tone="warning">{apply.data.skipped.join(" ")}</InlineAlert> : null}
      {result !== null && <pre className="whitespace-pre-wrap rounded-lg border border-line bg-ink-850 p-3 font-sans text-sm leading-relaxed" aria-label="Prévia do roteiro com as alterações aceitas">{result}</pre>}
    </div>
  );
}

/* ---------------- Roteiro preparado (indicações e edição manual) ---------------- */

function SentenceDialog({ s, at, onClose }: { s: VoiceScriptDTO; at: { p: number; i: number }; onClose: () => void }) {
  const sent = s.current.doc.paragraphs[at.p]!.sentences[at.i]!;
  const [pause, setPause] = useState(sent.pauseAfterMs?.toString() ?? "");
  const [emph, setEmph] = useState(sent.emphasis.join(", "));
  const [tone, setTone] = useState(sent.intonation ?? "");
  const save = useVsMutation(() => vsApi.patchSentence(s.id, { paragraph: at.p, sentence: at.i, pauseAfterMs: pause.trim() ? Number(pause) : null, emphasis: emph.split(",").map((x) => x.trim()).filter(Boolean), intonation: tone.trim() || null }));
  return (
    <Dialog open onClose={onClose} title="Indicações da frase" description={sent.text} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Salvar (nova versão)</Button></>}>
      <div className="flex flex-col gap-3">
        <Field id="vs-pause" label="Pausa depois da frase (ms)" hint="Vira a pausa desta frase no Sentence Sync. Vazio = pausa padrão."><Input id="vs-pause" type="number" min={0} max={8000} step={50} value={pause} onChange={(e) => setPause(e.target.value)} /></Field>
        <Field id="vs-emph" label="Ênfase (expressões da frase, separadas por vírgula)"><Input id="vs-emph" value={emph} onChange={(e) => setEmph(e.target.value)} /></Field>
        <Field id="vs-tone" label="Entonação"><Input id="vs-tone" placeholder="Ex.: curiosidade, firmeza, suspense" value={tone} onChange={(e) => setTone(e.target.value)} /></Field>
        {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

function ScriptView({ s }: { s: VoiceScriptDTO }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(s.current.text);
  const [label, setLabel] = useState("");
  const [sel, setSel] = useState<{ p: number; i: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const save = useVsMutation(() => vsApi.saveVersion(s.id, { text, label }));
  const target = s.settings.targetDurationSec;
  const highlight = (t: string, words: string[]) => {
    if (!words.length) return t;
    const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
    return t.split(re).map((part, k) => (k % 2 ? <mark key={k} className="rounded-sm bg-brand-soft px-0.5 text-fg">{part}</mark> : part));
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="vs-metrics">
        <Badge tone="outline">Versão {s.currentVersion} · {KIND_LABEL[s.current.kind] ?? s.current.kind}</Badge>
        <span>{s.current.words} palavras</span>
        <span className="text-fg-subtle">~{fmtSec(s.current.estimatedSec)} de narração (estimativa a 150 palavras/min)</span>
        {target && <span className={cn("text-xs", Math.abs(s.current.estimatedSec - target) > target * 0.2 ? "text-warning" : "text-success")}>meta: {fmtSec(target)}</span>}
        <span className="flex-1" />
        {!editing && <>
          <Button size="sm" variant="ghost" leftIcon={<Copy size={13} />} onClick={() => void navigator.clipboard.writeText(s.current.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1_500); })}>{copied ? "Copiado" : "Copiar"}</Button>
          <Button size="sm" variant="secondary" leftIcon={<Pencil size={13} />} onClick={() => { setText(s.current.text); setLabel(""); setEditing(true); }}>Editar texto</Button>
        </>}
      </div>
      {editing ? (
        <div className="flex flex-col gap-2">
          <Field id="vs-edit" label="Roteiro adaptado (parágrafos separados por linha em branco)"><Textarea id="vs-edit" rows={16} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <Field id="vs-edit-label" label="Descrição da versão (opcional)"><Input id="vs-edit-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex.: ajustes de ritmo no final" /></Field>
          {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
          <div className="flex gap-2"><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => setEditing(false) })}>Salvar como nova versão</Button><Button variant="ghost" onClick={() => setEditing(false)}>Cancelar</Button></div>
          <p className="text-xs text-fg-subtle">Frases que continuarem idênticas mantêm pausas, ênfases e entonação.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border border-line bg-ink-900 p-4" aria-label="Roteiro preparado">
          {s.current.doc.paragraphs.map((p, pi) => (
            <p key={pi} className="text-[15px] leading-relaxed">
              {p.sentences.map((x, i) => (
                <span key={i}>
                  <button type="button" className="rounded-sm text-left hover:bg-ink-850 focus-visible:focus-ring" title="Pausa, ênfase e entonação" onClick={() => setSel({ p: pi, i })}>
                    {x.intonation && <span className="mr-1 rounded-sm border border-line px-1 text-[10px] uppercase tracking-wide text-fg-subtle">{x.intonation}</span>}
                    {highlight(x.text, x.emphasis)}
                  </button>
                  {x.pauseAfterMs ? <span className="mx-1 rounded-sm bg-ink-800 px-1 text-[11px] text-fg-muted" aria-label={`pausa de ${x.pauseAfterMs} ms`}>⏸ {x.pauseAfterMs} ms</span> : " "}
                </span>
              ))}
            </p>
          ))}
          {s.current.doc.pronunciation.length > 0 && (
            <div className="border-t border-line pt-2 text-xs text-fg-muted"><span className="font-medium text-fg">Pronúncia: </span>{s.current.doc.pronunciation.map((x) => `${x.term} → ${x.spoken}`).join(" · ")}</div>
          )}
        </div>
      )}
      {!editing && <p className="text-xs text-fg-subtle">Clique numa frase para ajustar pausa, ênfase ou entonação. Cada ajuste vira uma versão.</p>}
      {sel && <SentenceDialog s={s} at={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

/* ---------------- Comparar e histórico ---------------- */

function CompareView({ s, initial }: { s: VoiceScriptDTO; initial: { a: number; b: number } }) {
  const [a, setA] = useState(initial.a);
  const [b, setB] = useState(initial.b);
  const va = useVersion(s.id, a), vb = useVersion(s.id, b);
  const rows = useMemo(() => (va.data && vb.data ? diffTexts(va.data.text, vb.data.text) : []), [va.data, vb.data]);
  const changed = rows.filter((r) => r.type !== "same").length;
  const opt = s.versions.map((v) => <option key={v.number} value={v.number}>v{v.number} · {KIND_LABEL[v.kind] ?? v.kind}{v.label && v.label !== KIND_LABEL[v.kind] ? ` — ${v.label.slice(0, 50)}` : ""}</option>);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Field id="vs-ca" label="Antes"><Sel id="vs-ca" value={a} onChange={(e) => setA(Number(e.target.value))}>{opt}</Sel></Field>
        <Field id="vs-cb" label="Depois"><Sel id="vs-cb" value={b} onChange={(e) => setB(Number(e.target.value))}>{opt}</Sel></Field>
      </div>
      {va.isLoading || vb.isLoading ? <LoadingState /> : (
        <>
          <p className="text-xs text-fg-subtle" data-testid="vs-compare-summary">{changed === 0 ? "As duas versões têm o mesmo texto." : `${changed} frase(s) diferente(s)`} · {va.data?.words ?? 0} → {vb.data?.words ?? 0} palavras · ~{fmtSec(va.data?.estimatedSec ?? 0)} → ~{fmtSec(vb.data?.estimatedSec ?? 0)}</p>
          <ol className="flex flex-col gap-1 text-sm leading-relaxed" aria-label="Diferenças entre as versões">
            {rows.map((r, i) =>
              r.type === "same" ? <li key={i} className="px-2 text-fg-muted">{r.a}</li>
                : r.type === "changed" ? <li key={i} className="rounded-md border border-line-strong px-2 py-1"><Diff parts={r.parts} /></li>
                : r.type === "add" ? <li key={i} className="rounded-md bg-success-soft px-2 py-1 text-success"><span className="sr-only">Adicionada: </span>+ {r.b}</li>
                : <li key={i} className="rounded-md bg-danger-soft px-2 py-1 text-danger line-through"><span className="sr-only">Removida: </span>{r.a}</li>,
            )}
          </ol>
        </>
      )}
    </div>
  );
}

function HistoryView({ s, onCompare }: { s: VoiceScriptDTO; onCompare: (a: number, b: number) => void }) {
  const [view, setView] = useState<number | null>(null);
  const v = useVersion(s.id, view);
  const restore = useVsMutation((n: number) => vsApi.restore(s.id, n));
  const props = useProposals(s.id);
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-1.5" aria-label="Versões do roteiro">
        {s.versions.map((x) => (
          <li key={x.number} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
            <Badge tone={x.number === s.currentVersion ? "success" : "outline"}>v{x.number}{x.number === s.currentVersion ? " · atual" : ""}</Badge>
            <span className="min-w-0 flex-1 truncate">{x.label || KIND_LABEL[x.kind]}</span>
            <span className="text-xs text-fg-subtle">{x.words} palavras · {new Date(x.createdAt).toLocaleString("pt-BR")}</span>
            <Button size="sm" variant="ghost" onClick={() => setView(view === x.number ? null : x.number)}>{view === x.number ? "Fechar" : "Ver"}</Button>
            {x.number !== s.currentVersion && <Button size="sm" variant="ghost" leftIcon={<GitCompare size={13} />} onClick={() => onCompare(x.number, s.currentVersion)}>Comparar com a atual</Button>}
            {x.number !== s.currentVersion && <Button size="sm" variant="secondary" leftIcon={<RotateCcw size={13} />} loading={restore.isPending && restore.variables === x.number} aria-label={`Restaurar versão ${x.number}`} onClick={() => restore.mutate(x.number)}>Restaurar</Button>}
            {view === x.number && <pre className="mt-1 w-full whitespace-pre-wrap rounded-md bg-ink-850 p-2 font-sans text-sm">{v.data?.text ?? "Carregando…"}</pre>}
          </li>
        ))}
      </ul>
      {restore.isError && <InlineAlert>{errorMessage(restore.error)}</InlineAlert>}
      {(props.data ?? []).length > 0 && (
        <section aria-label="Adaptações solicitadas">
          <h2 className="mb-1.5 text-sm font-medium">Adaptações solicitadas</h2>
          <ul className="flex flex-col gap-1 text-xs text-fg-muted">
            {props.data!.map((p) => <li key={p.id}>{new Date(p.createdAt).toLocaleString("pt-BR")} · {VOICESCRIPT_STYLES[p.style as VoiceScriptStyle]?.label ?? p.style} · sobre v{p.baseVersion} · {p.accepted}/{p.edits} alterações aceitas · {{ proposed: "em revisão", applied: `aplicada (v${p.resultVersion})`, discarded: "descartada" }[p.status]}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

/* ---------------- Painel lateral ---------------- */

function SettingsCard({ s }: { s: VoiceScriptDTO }) {
  const [f, setF] = useState({ language: s.language, style: s.style, ...s.settings, duration: s.settings.targetDurationSec ? String(Math.round(s.settings.targetDurationSec / 60 * 10) / 10) : "" });
  const save = useVsMutation(() => vsApi.update(s.id, { language: f.language, style: f.style, settings: { intensity: f.intensity, expressiveness: f.expressiveness, audience: f.audience, instructions: f.instructions, targetDurationSec: f.duration.trim() ? Math.round(Number(f.duration.replace(",", ".")) * 60) : null } as Partial<VoiceScriptSettings> }));
  const fromCtx = (key: string) => s.context.find((c) => c.key === key && c.source !== "roteiro");
  return (
    <Card padding="sm" className="flex flex-col gap-2" aria-label="Configurações da adaptação">
      <h2 className="text-sm font-medium">Configurações</h2>
      <div className="grid grid-cols-2 gap-2">
        <Field id="vs-s-lang" label="Idioma"><Sel id="vs-s-lang" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value as VoiceScriptLanguage })}>{Object.entries(VOICESCRIPT_LANGUAGES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Sel></Field>
        <Field id="vs-s-style" label="Estilo"><Sel id="vs-s-style" value={f.style} onChange={(e) => setF({ ...f, style: e.target.value as VoiceScriptStyle })}>{Object.entries(VOICESCRIPT_STYLES).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</Sel></Field>
      </div>
      <p className="text-[11px] text-fg-subtle">{VOICESCRIPT_STYLES[f.style].guide}.</p>
      {([["intensity", "Intensidade das mudanças"], ["expressiveness", "Expressividade"]] as const).map(([k, label]) => (
        <label key={k} className="flex flex-col text-xs">
          <span>{label}: {f[k]}/5</span>
          <input type="range" aria-label={label} min={1} max={5} step={1} value={f[k]} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} />
        </label>
      ))}
      <Field id="vs-s-aud" label="Público-alvo" hint={!f.audience && fromCtx("audience") ? `Do ${fromCtx("audience")!.source}: ${fromCtx("audience")!.value}` : undefined}><Input id="vs-s-aud" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} /></Field>
      <Field id="vs-s-dur" label="Duração desejada (min)" hint={!f.duration && fromCtx("duration") ? `Do ${fromCtx("duration")!.source}: ${fromCtx("duration")!.value}` : undefined}><Input id="vs-s-dur" inputMode="decimal" value={f.duration} onChange={(e) => setF({ ...f, duration: e.target.value })} /></Field>
      <Field id="vs-s-ins" label="Instruções permanentes"><Textarea id="vs-s-ins" rows={2} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} /></Field>
      {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
      <Button size="sm" variant="secondary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Salvar configurações</Button>
    </Card>
  );
}

function AdaptCard({ s }: { s: VoiceScriptDTO }) {
  const [mode, setMode] = useState<"full" | "paragraphs">("full");
  const [sel, setSel] = useState<number[]>([]);
  const [instructions, setInstructions] = useState("");
  const adapt = useVsMutation(() => vsApi.adapt(s.id, { scope: mode === "full" ? { kind: "full" } : { kind: "paragraphs", indexes: sel }, instructions }));
  return (
    <Card padding="sm" className="flex flex-col gap-2" aria-label="Adaptar roteiro">
      <h2 className="text-sm font-medium">{s.proposal ? "Pedir nova versão" : "Adaptar para narração"}</h2>
      <div className="flex gap-3 text-xs" role="radiogroup" aria-label="Trecho a adaptar">
        <label className="flex items-center gap-1.5"><input type="radio" name="vs-scope" checked={mode === "full"} onChange={() => setMode("full")} /> Roteiro inteiro</label>
        <label className="flex items-center gap-1.5"><input type="radio" name="vs-scope" checked={mode === "paragraphs"} onChange={() => setMode("paragraphs")} /> Parágrafos escolhidos</label>
      </div>
      {mode === "paragraphs" && (
        <ul className="flex max-h-48 flex-col gap-1 overflow-auto rounded-md border border-line p-1.5 text-xs" aria-label="Parágrafos">
          {s.current.doc.paragraphs.map((p, i) => (
            <li key={i}><label className="flex items-start gap-1.5"><input type="checkbox" checked={sel.includes(i)} onChange={(e) => setSel(e.target.checked ? [...sel, i] : sel.filter((x) => x !== i))} aria-label={`Parágrafo ${i + 1}`} /><span className="line-clamp-2">{i + 1}. {p.sentences.map((x) => x.text).join(" ")}</span></label></li>
          ))}
        </ul>
      )}
      <Field id="vs-ad-ins" label="Instruções para esta adaptação (opcional)"><Textarea id="vs-ad-ins" rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Ex.: mais suspense na abertura" /></Field>
      {s.proposal && <p className="text-[11px] text-fg-subtle">A proposta atual será substituída pela nova.</p>}
      {adapt.isPending && <GenerationIndicator label="O VoiceScript Architect está analisando o roteiro" />}
      {adapt.isError && <InlineAlert>{errorMessage(adapt.error)}</InlineAlert>}
      <Button variant="primary" leftIcon={<Wand2 size={14} />} loading={adapt.isPending} disabled={mode === "paragraphs" && !sel.length} onClick={() => adapt.mutate(undefined)}>{s.proposal ? "Gerar nova proposta" : "Adaptar roteiro"}</Button>
      <p className="text-[11px] text-fg-subtle">Executado pelo Agent Core (consome créditos de IA). Nada muda no roteiro até você aceitar e aplicar.</p>
    </Card>
  );
}

function OutputCard({ s, onNavigate }: { s: VoiceScriptDTO; onNavigate: (h: string) => void }) {
  const [applyPauses, setApplyPauses] = useState(true);
  const [target, setTarget] = useState<"linked" | "new">("linked");
  const toVoice = useVsMutation((goto: "roteiro" | "frases") => vsApi.toVoice(s.id, { target: s.voiceProject ? target : "new", applyPauses }).then((r) => ({ ...r, goto })));
  const toProject = useVsMutation((f: "txt" | "md") => vsApi.toProject(s.id, f));
  const toSigma = useVsMutation(() => vsApi.toSigma(s.id));
  const base = `${safeName(s.name)} — v${s.currentVersion}`;
  const pauses = s.current.doc.paragraphs.flatMap((p) => p.sentences).filter((x) => x.pauseAfterMs).length;
  return (
    <Card padding="sm" className="flex flex-col gap-2" aria-label="Usar o roteiro">
      <h2 className="text-sm font-medium">Usar o roteiro (versão {s.currentVersion})</h2>
      <div className="flex flex-col gap-1.5 rounded-md border border-line p-2">
        <p className="text-xs font-medium">Narração (Voiceover Architect / Sentence Sync)</p>
        {s.voiceProject && (
          <Sel aria-label="Destino da narração" value={target} onChange={(e) => setTarget(e.target.value as "linked" | "new")}>
            <option value="linked">Atualizar “{s.voiceProject.name}” (frases iguais mantêm o áudio)</option>
            <option value="new">Criar uma nova narração</option>
          </Sel>
        )}
        <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={applyPauses} onChange={(e) => setApplyPauses(e.target.checked)} /> Aplicar as {pauses} pausa(s) nas frases</label>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="primary" leftIcon={<Send size={13} />} loading={toVoice.isPending && toVoice.variables === "roteiro"} onClick={() => toVoice.mutate("roteiro", { onSuccess: (r) => onNavigate(`/narracao/${r.voiceProjectId}?tab=roteiro`) })}>Enviar ao Voiceover</Button>
          <Button size="sm" variant="secondary" loading={toVoice.isPending && toVoice.variables === "frases"} onClick={() => toVoice.mutate("frases", { onSuccess: (r) => onNavigate(`/narracao/${r.voiceProjectId}?tab=frases`) })}>Gerar por frases (Sentence Sync)</Button>
        </div>
        {toVoice.data && toVoice.data.pausesSkipped > 0 && <p className="text-[11px] text-warning">{toVoice.data.pausesSkipped} pausa(s) não coincidiram com o fim de uma frase da narração.</p>}
        {toVoice.isError && <InlineAlert>{errorMessage(toVoice.error)}</InlineAlert>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="ghost" leftIcon={<Download size={13} />} onClick={() => download(`${base}.txt`, s.current.text)}>Texto (.txt)</Button>
        <Button size="sm" variant="ghost" leftIcon={<Download size={13} />} onClick={() => download(`${base}.md`, `# ${s.name}\n\n${s.current.text}\n`, "text/markdown")}>Markdown</Button>
        <Button size="sm" variant="ghost" leftIcon={<Download size={13} />} onClick={() => download(`${base} — roteiro do narrador.txt`, narratorScript(s.current.doc))}>Roteiro do narrador</Button>
      </div>
      <p className="text-[11px] text-fg-subtle">“Roteiro do narrador” traz pausas, ênfases e entonação entre colchetes para leitura humana — não use esse arquivo na voz sintética.</p>
      {s.project ? (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="secondary" loading={toProject.isPending} onClick={() => toProject.mutate("md")}>Salvar no projeto</Button>
          <Button size="sm" variant="secondary" loading={toSigma.isPending} onClick={() => toSigma.mutate(undefined)}>Entregar ao Sigma</Button>
        </div>
      ) : <p className="text-[11px] text-fg-subtle">Vincule um projeto (acima) para salvar o roteiro nos arquivos dele e entregá-lo ao Sigma.</p>}
      {toProject.data && <p className="text-xs text-success" role="status">Salvo nos arquivos do projeto: {toProject.data.name}</p>}
      {toSigma.data && <p className="text-xs text-success" role="status">Entregue ao Sigma e salvo no projeto: {toSigma.data.name}</p>}
      {(toProject.isError || toSigma.isError) && <InlineAlert>{errorMessage(toProject.error ?? toSigma.error)}</InlineAlert>}
    </Card>
  );
}

/* ---------------- Página ---------------- */

export function VoiceScriptEditor({ scriptId, tab, Link, onNavigate }: { scriptId: string; tab: Tab; Link: LinkComp; onNavigate: (h: string) => void }) {
  const q = useScript(scriptId);
  const projects = useVsProjects();
  const [cmp, setCmp] = useState<{ a: number; b: number } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const rename = useVsMutation((name: string) => vsApi.update(scriptId, { name }));
  const link = useVsMutation((projectId: string | null) => vsApi.update(scriptId, { projectId }));
  const archive = useVsMutation((archived: boolean) => vsApi.update(scriptId, { archived }));
  const dup = useVsMutation(() => vsApi.duplicate(scriptId));
  const del = useVsMutation(() => vsApi.remove(scriptId));
  const s = q.data;
  usePageMeta(s ? { title: s.name, breadcrumbs: [{ label: "VoiceScript Architect", href: "/voicescript" }, ...(s.project ? [{ label: s.project.name, href: `/projetos/${s.project.id}` }] : []), { label: s.name }] } : null);
  if (q.isLoading) return <LoadingState />;
  if (q.isError || !s) return <div className="p-8"><ErrorState title="Roteiro não encontrado" description={errorMessage(q.error)} onRetry={() => onNavigate("/voicescript")} /></div>;
  const go = (t: Tab) => onNavigate(`/voicescript/${scriptId}?tab=${t}`);
  const issues = [...s.issues, ...(s.proposal?.analysis ?? [])];
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/voicescript" className="text-xs text-fg-subtle hover:text-fg">← Roteiros</Link>
        <Input aria-label="Nome do vídeo" className="h-9 max-w-xs font-medium" defaultValue={s.name} key={s.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== s.name && rename.mutate(e.target.value.trim())} />
        <Badge tone="outline">{VOICESCRIPT_STYLES[s.style].label}</Badge>
        <Badge tone="outline">{VOICESCRIPT_LANGUAGES[s.language]}</Badge>
        {s.archived && <Badge tone="warning">Arquivado</Badge>}
        <span className="flex-1" />
        <Button size="sm" variant="ghost" loading={dup.isPending} onClick={() => dup.mutate(undefined, { onSuccess: (d) => onNavigate(`/voicescript/${d.id}`) })}>Duplicar</Button>
        <Button size="sm" variant="ghost" loading={archive.isPending} onClick={() => archive.mutate(!s.archived)}>{s.archived ? "Desarquivar" : "Arquivar"}</Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirmDel(true)}>Excluir</Button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-subtle">
        <label className="flex items-center gap-1.5">Projeto:
          <Sel aria-label="Projeto do roteiro" className="h-7 w-auto text-xs" value={s.project?.id ?? ""} onChange={(e) => link.mutate(e.target.value || null)}><option value="">Nenhum</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel>
        </label>
        {s.idea && <span>Ideia: {s.idea.title}</span>}
        {s.channel && <span>Canal: {s.channel.name}</span>}
        {s.voiceProject && <Link href={`/narracao/${s.voiceProject.id}`} className="underline hover:text-fg">Narração: {s.voiceProject.name}</Link>}
        <span>Origem: {{ manual: "texto colado", document: "documento", script_agent: "Script Agent", shorts: "Shorts Architect", workspace: "AI Workspace", sigma: "Sigma", idea: "Idea Studio", voiceover: "Voiceover Architect" }[s.source]}</span>
      </div>
      {s.settings.reviewNotes.length > 0 && (
        <InlineAlert tone="warning" className="mt-3">
          <span className="font-medium">Pontos da revisão da narração</span> (serão considerados na próxima adaptação): {s.settings.reviewNotes.slice(0, 3).join(" · ")}{s.settings.reviewNotes.length > 3 ? ` · +${s.settings.reviewNotes.length - 3}` : ""}
          <button type="button" className="ml-2 underline" onClick={() => void vsApi.update(s.id, { settings: { reviewNotes: [] } }).then(() => q.refetch())}>Limpar</button>
        </InlineAlert>
      )}
      <Tabs className="mt-3 px-0" items={TABS.map((t) => (t.id === "adaptacao" && s.proposal ? { ...t, label: "Adaptação •" } : t))} value={tab} onChange={(id) => go(id as Tab)} />
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <TabPanel id={tab}>
          {tab === "adaptacao" && (s.proposal ? <ProposalView key={s.proposal.id} s={s} p={s.proposal} /> : (
            <div className="flex flex-col gap-3">
              <div className="rounded-lg border border-dashed border-line-strong p-4 text-sm text-fg-muted">
                <p className="font-medium text-fg">Nenhuma proposta em revisão.</p>
                <p className="mt-1">Use “Adaptar roteiro” ao lado. O agente propõe alterações por trecho, pausas, ênfases, entonação e pronúncia; você decide cada uma e só então uma nova versão é criada.</p>
              </div>
              <h2 className="text-sm font-medium">Original</h2>
              <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-ink-900 p-3 font-sans text-sm leading-relaxed" aria-label="Roteiro original">{s.originalText}</pre>
            </div>
          ))}
          {tab === "roteiro" && <ScriptView key={s.currentVersion} s={s} />}
          {tab === "comparar" && <CompareView key={cmp ? `${cmp.a}-${cmp.b}` : "x"} s={s} initial={cmp ?? { a: 1, b: s.currentVersion }} />}
          {tab === "historico" && <HistoryView s={s} onCompare={(a, b) => { setCmp({ a, b }); go("comparar"); }} />}
        </TabPanel>
        <div className="flex flex-col gap-3">
          <AdaptCard key={`adapt-${s.currentVersion}`} s={s} />
          <OutputCard s={s} onNavigate={onNavigate} />
          <Card padding="sm" className="flex flex-col gap-1.5" aria-label="Análise do roteiro">
            <h2 className="text-sm font-medium">Análise ({issues.length})</h2>
            {issues.length === 0 ? <p className="text-xs text-fg-subtle">Nenhum ponto encontrado na verificação automática.</p> : (
              <ul className="flex max-h-64 flex-col gap-1 overflow-auto text-xs">
                {issues.slice(0, 60).map((i, k) => <li key={k}><Badge tone={i.source === "agente" ? "brand" : "neutral"}>{i.aspect}</Badge> <span className="text-fg-subtle">frase {i.unit}{i.source === "agente" ? " · agente" : ""}:</span> {i.note}</li>)}
              </ul>
            )}
            <p className="text-[11px] text-fg-subtle">“verificação” = regras locais, sem IA; “agente” = análise da última proposta.</p>
          </Card>
          {s.context.length > 0 && (
            <Card padding="sm" className="flex flex-col gap-1" aria-label="Contexto usado">
              <h2 className="text-sm font-medium">Contexto usado automaticamente</h2>
              <ul className="flex flex-col gap-1 text-xs">{s.context.map((c) => <li key={c.key + c.source}><span className="text-fg-subtle">{c.label} ({c.source}):</span> {c.value.slice(0, 160)}</li>)}</ul>
            </Card>
          )}
          <SettingsCard key={JSON.stringify([s.language, s.style, s.settings])} s={s} />
        </div>
      </div>
      <ConfirmDialog open={confirmDel} onClose={() => setConfirmDel(false)} title="Excluir roteiro?" description="O roteiro, todas as versões e propostas serão apagados. Narrações já criadas a partir dele continuam no Voiceover Architect." confirmLabel="Excluir" loading={del.isPending} onConfirm={() => del.mutate(undefined, { onSuccess: () => onNavigate("/voicescript") })} />
    </div>
  );
}
