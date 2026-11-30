"use client";
import { useState } from "react";
import { Badge, Button, Input, Select, Textarea, cn } from "@seo-master/ui";
import { ChevronDown, ChevronUp, Plus, Sparkles, Trash2 } from "@seo-master/ui/icons";
import { useSigmaProjects } from "@seo-master/module-sigma/ui";
import type { ShortBrief, ShortDetailDTO, ShortDoc, ShortScript } from "@seo-master/contracts";
import { shortsApi, uid } from "./api";
import type { Act, Draft } from "./ShortStudio";

export const L = ({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) => (
  <label htmlFor={htmlFor} className="mb-1 block text-xs font-medium uppercase tracking-wide text-fg-subtle">{children}</label>
);

export function AgentNotice({ d }: { d: ShortDetailDTO }) {
  const missing = d.agents.find((a) => a.slug === "shorts-architect" && !a.available);
  if (!d.capabilities.ai) return <p className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm">A IA ainda não está configurada neste ambiente: geração de ideias, roteiros, cortes e SEO ficam indisponíveis. A edição manual e o render funcionam.</p>;
  if (missing) return <p className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm">Contrate o <strong>Shorts Architect</strong> no Marketplace (gratuito; o uso consome créditos) para gerar roteiros e analisar vídeos.</p>;
  return null;
}

export function BriefFields({ brief, onChange }: { brief: ShortBrief; onChange: (b: ShortBrief) => void }) {
  const set = <K extends keyof ShortBrief>(k: K, v: ShortBrief[K]) => onChange({ ...brief, [k]: v });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div><L htmlFor="b-niche">Nicho</L><Input id="b-niche" value={brief.niche} maxLength={200} onChange={(e) => set("niche", e.target.value)} placeholder="Ex.: finanças pessoais" /></div>
      <div><L htmlFor="b-aud">Público-alvo</L><Input id="b-aud" value={brief.audience} maxLength={300} onChange={(e) => set("audience", e.target.value)} placeholder="Ex.: jovens de 18 a 25 anos" /></div>
      <div><L htmlFor="b-goal">Objetivo</L><Input id="b-goal" value={brief.goal} maxLength={300} onChange={(e) => set("goal", e.target.value)} placeholder="Ex.: ganhar inscritos" /></div>
      <div><L htmlFor="b-tone">Tom e identidade do canal</L><Input id="b-tone" value={brief.tone} maxLength={200} onChange={(e) => set("tone", e.target.value)} placeholder="Ex.: direto, bem-humorado" /></div>
      <div><L htmlFor="b-lang">Idioma</L><Input id="b-lang" value={brief.language} maxLength={20} onChange={(e) => set("language", e.target.value)} /></div>
      <div><L htmlFor="b-sec">Duração-alvo (s)</L><Input id="b-sec" type="number" min={10} max={180} value={brief.targetSeconds} onChange={(e) => set("targetSeconds", Math.min(180, Math.max(10, Number(e.target.value) || 30)))} /></div>
    </div>
  );
}

export function ScriptPanel({ d, draft, setDraft, updateDoc, act, busy }: { d: ShortDetailDTO; draft: Draft; setDraft: (fn: (x: Draft) => Draft) => void; updateDoc: (fn: (doc: ShortDoc) => ShortDoc) => void; act: Act; busy: string | null }) {
  const projects = useSigmaProjects();
  const [instructions, setInstructions] = useState("");
  const [briefOpen, setBriefOpen] = useState(!draft.brief.niche);
  const s = draft.doc.script;
  const setScript = (fn: (s: ShortScript) => ShortScript) => updateDoc((doc) => ({ ...doc, script: fn(doc.script) }));
  const totalBeats = s.beats.reduce((n, b) => n + b.seconds, 0);
  const aiOff = !d.capabilities.ai || d.agents.some((a) => a.slug === "shorts-architect" && !a.available);
  return (
    <div className="flex flex-col gap-5" data-testid="script-panel">
      <AgentNotice d={d} />
      <section className="rounded-lg border border-line">
        <button type="button" className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-medium" onClick={() => setBriefOpen((o) => !o)} aria-expanded={briefOpen}>
          Perfil do canal e projeto
          <span className="text-xs text-fg-subtle">{draft.brief.niche || "não definido"} · {draft.brief.targetSeconds} s</span>
        </button>
        {briefOpen && (
          <div className="flex flex-col gap-3 border-t border-line p-3">
            <BriefFields brief={draft.brief} onChange={(brief) => setDraft((x) => ({ ...x, brief }))} />
            <div>
              <L>Projeto do Sigma (contexto e arquivos autorizados)</L>
              <Select label="Projeto vinculado" placement="bottom" value={draft.projectId ?? ""} onChange={(v) => setDraft((x) => ({ ...x, projectId: v || null }))} options={[{ value: "", label: "Nenhum" }, ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))]} triggerClassName="w-full justify-between border border-line" className="w-full" />
            </div>
            <p className="text-xs text-fg-subtle">Canais do YouTube e histórico de métricas ainda não estão integrados; a IA usa este perfil e o projeto vinculado.</p>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <L htmlFor="instr">Pedido ao Shorts Architect</L>
            <Input id="instr" value={instructions} maxLength={2000} onChange={(e) => setInstructions(e.target.value)} placeholder={s.beats.length ? "Ex.: gancho mais forte, linguagem mais simples" : "Opcional: orientações para o roteiro"} />
          </div>
          <Button variant="primary" size="sm" leftIcon={<Sparkles size={14} />} loading={busy === "script"} disabled={aiOff} onClick={() => void act("script", () => shortsApi.script(d.id, { instructions: instructions.trim() }), "Roteiro atualizado pela IA. A versão anterior ficou no histórico.").then(() => setInstructions(""))}>
            {s.beats.length ? (instructions.trim() ? "Aplicar alterações" : "Melhorar roteiro") : "Gerar roteiro"}
          </Button>
          {s.beats.length > 0 && (
            <Select
              label="Ajustar duração"
              value=""
              onChange={(v) => v && void act("script", () => shortsApi.script(d.id, { targetSeconds: Number(v) }), `Roteiro ajustado para ${v} s.`)}
              options={[{ value: "", label: "Ajustar duração…" }, ...[15, 30, 45, 60, 90].map((x) => ({ value: String(x), label: `${x} segundos` }))]}
              triggerClassName="border border-line h-8"
            />
          )}
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        <div><L htmlFor="s-title">Título de trabalho</L><Input id="s-title" value={s.title} maxLength={200} onChange={(e) => setScript((x) => ({ ...x, title: e.target.value }))} /></div>
        <div><L htmlFor="s-angle">Ângulo / abordagem</L><Input id="s-angle" value={s.angle} maxLength={500} onChange={(e) => setScript((x) => ({ ...x, angle: e.target.value }))} /></div>
      </section>

      <section>
        <L>Ganchos (primeiro segundo)</L>
        <div className="flex flex-col gap-1.5">
          {s.hooks.map((h, i) => (
            <div key={i} className="flex items-center gap-2">
              <input type="radio" name="hook" aria-label={`Usar gancho ${i + 1}`} checked={s.selectedHook === i} onChange={() => setScript((x) => ({ ...x, selectedHook: i }))} className="accent-brand" />
              <Input aria-label={`Gancho ${i + 1}`} value={h} maxLength={300} onChange={(e) => setScript((x) => ({ ...x, hooks: x.hooks.map((y, j) => (j === i ? e.target.value : y)) }))} />
              <Button size="icon-sm" variant="ghost" aria-label={`Remover gancho ${i + 1}`} onClick={() => setScript((x) => ({ ...x, hooks: x.hooks.filter((_, j) => j !== i), selectedHook: 0 }))}><Trash2 size={13} /></Button>
            </div>
          ))}
          {s.hooks.length < 6 && <Button size="sm" variant="ghost" className="self-start" leftIcon={<Plus size={13} />} onClick={() => setScript((x) => ({ ...x, hooks: [...x.hooks, ""] }))}>Gancho</Button>}
        </div>
      </section>

      <section>
        <div className="mb-1 flex items-center justify-between">
          <L>Roteiro em blocos</L>
          <span className={cn("text-xs", totalBeats > 180 ? "text-brand" : totalBeats > 60 ? "text-warning" : "text-fg-subtle")}>{totalBeats.toFixed(1)} s{totalBeats > 60 ? " (acima de 60 s)" : ""}</span>
        </div>
        <ol className="flex flex-col gap-2">
          {s.beats.map((b, i) => (
            <li key={b.id} className="rounded-lg border border-line bg-ink-850 p-3" data-testid={`beat-${i}`}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <Badge tone="outline">Bloco {i + 1}</Badge>
                <div className="flex items-center gap-1">
                  <Input type="number" aria-label={`Segundos do bloco ${i + 1}`} min={0.5} max={60} step={0.5} value={b.seconds} onChange={(e) => setScript((x) => ({ ...x, beats: x.beats.map((y) => (y.id === b.id ? { ...y, seconds: Math.min(60, Math.max(0.5, Number(e.target.value) || 1)) } : y)) }))} className="h-7 w-20 text-xs" />
                  <span className="text-xs text-fg-subtle">s</span>
                  <Button size="icon-sm" variant="ghost" aria-label="Subir bloco" disabled={i === 0} onClick={() => setScript((x) => { const a = [...x.beats]; [a[i - 1], a[i]] = [a[i]!, a[i - 1]!]; return { ...x, beats: a }; })}><ChevronUp size={13} /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Descer bloco" disabled={i === s.beats.length - 1} onClick={() => setScript((x) => { const a = [...x.beats]; [a[i + 1], a[i]] = [a[i]!, a[i + 1]!]; return { ...x, beats: a }; })}><ChevronDown size={13} /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Remover bloco" onClick={() => setScript((x) => ({ ...x, beats: x.beats.filter((y) => y.id !== b.id) }))}><Trash2 size={13} /></Button>
                </div>
              </div>
              <Textarea aria-label={`Narração do bloco ${i + 1}`} rows={2} value={b.narration} maxLength={2000} placeholder="Fala / narração" onChange={(e) => setScript((x) => ({ ...x, beats: x.beats.map((y) => (y.id === b.id ? { ...y, narration: e.target.value } : y)) }))} className="min-h-0" />
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Input aria-label={`Visual do bloco ${i + 1}`} value={b.visual} maxLength={1000} placeholder="Cena / imagem sugerida" onChange={(e) => setScript((x) => ({ ...x, beats: x.beats.map((y) => (y.id === b.id ? { ...y, visual: e.target.value } : y)) }))} />
                <Input aria-label={`Texto na tela do bloco ${i + 1}`} value={b.onScreenText} maxLength={300} placeholder="Texto na tela" onChange={(e) => setScript((x) => ({ ...x, beats: x.beats.map((y) => (y.id === b.id ? { ...y, onScreenText: e.target.value } : y)) }))} />
              </div>
            </li>
          ))}
        </ol>
        <Button size="sm" variant="ghost" className="mt-2" leftIcon={<Plus size={13} />} onClick={() => setScript((x) => ({ ...x, beats: [...x.beats, { id: uid("b"), narration: "", visual: "", onScreenText: "", seconds: 3 }] }))}>Bloco</Button>
      </section>

      <section className="grid gap-3">
        <div><L htmlFor="s-cta">Chamada para ação</L><Input id="s-cta" value={s.cta} maxLength={300} onChange={(e) => setScript((x) => ({ ...x, cta: e.target.value }))} /></div>
        <div><L htmlFor="s-notes">Notas de produção</L><Textarea id="s-notes" rows={2} value={s.notes} maxLength={2000} onChange={(e) => setScript((x) => ({ ...x, notes: e.target.value }))} className="min-h-0" /></div>
      </section>
      <p className="text-xs text-fg-subtle">Para narração por voz sintética, use o ElevenLabs Sentence Sync (importa este roteiro, gera frase a frase e envia a narração a este Short). Também dá para enviar uma gravação própria na aba Áudio.</p>
    </div>
  );
}
