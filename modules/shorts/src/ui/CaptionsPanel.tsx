"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, InlineAlert, Input, Select, errorMessage } from "@seo-master/ui";
import { Plus, Save, Trash2 } from "@seo-master/ui/icons";
import { CaptionStyle, type ShortDetailDTO, type ShortDoc } from "@seo-master/contracts";
import { shortsApi, shortsKeys, uid, useStyles } from "./api";
import { captionCss } from "./Preview";
import { L } from "./ScriptPanel";
import type { Act } from "./ShortStudio";

const PRESETS: { name: string; style: CaptionStyle }[] = [
  { name: "Padrão SEO Master", style: CaptionStyle.parse({}) },
  { name: "Destaque vermelho", style: CaptionStyle.parse({ color: "#FFFFFF", box: true, boxColor: "#D71920", size: 64, position: "middle", uppercase: true }) },
  { name: "Discreta", style: CaptionStyle.parse({ size: 52, bold: false, outline: 3, marginV: 220 }) },
];

export function CaptionsPanel({ d, doc, updateDoc, act, busy }: { d: ShortDetailDTO; doc: ShortDoc; updateDoc: (fn: (doc: ShortDoc) => ShortDoc) => void; act: Act; busy: string | null }) {
  const qc = useQueryClient();
  const styles = useStyles();
  const [styleName, setStyleName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const c = doc.captions;
  const st = c.style;
  const setStyle = (patch: Partial<CaptionStyle>) => updateDoc((x) => ({ ...x, captions: { ...x.captions, style: { ...x.captions.style, ...patch }, styleId: null } }));
  const setSegs = (fn: (s: ShortDoc["captions"]["segments"]) => ShortDoc["captions"]["segments"]) => updateDoc((x) => ({ ...x, captions: { ...x.captions, segments: fn(x.captions.segments), source: x.captions.source ?? "manual" } }));
  const hasTranscript = doc.timeline.clips.some((cl) => cl.kind === "video" && d.media.find((m) => m.id === cl.mediaId)?.transcript);
  const css = captionCss(st, 270, 120);
  return (
    <div className="flex flex-col gap-5" data-testid="captions-panel">
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={!doc.script.beats.length} loading={busy === "cap-script"} onClick={() => void act("cap-script", () => shortsApi.captions(d.id, "script"), "Legendas criadas a partir do roteiro (tempos estimados).")}>Gerar do roteiro</Button>
          <Button size="sm" variant="secondary" disabled={!hasTranscript} loading={busy === "cap-tr"} title={hasTranscript ? undefined : "Nenhum trecho da montagem tem transcrição"} onClick={() => void act("cap-tr", () => shortsApi.captions(d.id, "transcript"), "Legendas sincronizadas com a fala dos trechos usados.")}>Gerar da transcrição dos trechos</Button>
        </div>
        <p className="text-xs text-fg-subtle">
          {c.source === "transcript" ? "Origem: transcrição enviada — sincronizadas com a fala real." : c.source === "script_estimate" ? "Origem: roteiro — tempos ESTIMADOS; ajuste ouvindo a prévia." : c.source === "manual" ? "Editadas manualmente." : "Sem legendas ainda."}{" "}
          Gerar legendas a partir do áudio e sincronizar frase a frase com o ElevenLabs Sentence Sync ainda não estão integrados.
        </p>
      </section>

      <section>
        <L>Estilo</L>
        <div className="mb-3 grid place-items-center rounded-lg bg-[linear-gradient(135deg,#2e2e2e,#161616)]" style={{ height: 120 }}>
          <div className="relative size-full"><div style={{ ...css.box, bottom: undefined, top: "50%", transform: "translateY(-50%)" }}><span style={css.text}>Exemplo de legenda</span></div></div>
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          <Select
            label="Aplicar estilo"
            value=""
            onChange={(v) => {
              const saved = styles.data?.find((s) => s.id === v);
              const preset = PRESETS.find((p) => p.name === v);
              if (saved) updateDoc((x) => ({ ...x, captions: { ...x.captions, style: saved.style, styleId: saved.id } }));
              else if (preset) updateDoc((x) => ({ ...x, captions: { ...x.captions, style: preset.style, styleId: null } }));
            }}
            options={[{ value: "", label: "Aplicar estilo…" }, ...PRESETS.map((p) => ({ value: p.name, label: p.name, description: "Modelo" })), ...(styles.data ?? []).map((s) => ({ value: s.id, label: s.name, description: "Salvo" }))]}
            triggerClassName="border border-line h-8"
          />
          <Input aria-label="Nome do estilo" placeholder="Nome do estilo" value={styleName} maxLength={60} onChange={(e) => setStyleName(e.target.value)} className="h-8 w-40" />
          <Button
            size="sm"
            variant="ghost"
            leftIcon={<Save size={13} />}
            disabled={!styleName.trim()}
            onClick={async () => {
              setError(null);
              try {
                const s = await shortsApi.createStyle(styleName.trim(), st);
                await qc.invalidateQueries({ queryKey: shortsKeys.styles });
                updateDoc((x) => ({ ...x, captions: { ...x.captions, styleId: s.id } }));
                setStyleName("");
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          >
            Salvar estilo
          </Button>
          {c.styleId && styles.data?.some((s) => s.id === c.styleId) && (
            <Button size="sm" variant="ghost" leftIcon={<Trash2 size={13} />} onClick={async () => { await shortsApi.deleteStyle(c.styleId!); await qc.invalidateQueries({ queryKey: shortsKeys.styles }); updateDoc((x) => ({ ...x, captions: { ...x.captions, styleId: null } })); }}>Excluir estilo salvo</Button>
          )}
        </div>
        {error && <InlineAlert className="mb-2">{error}</InlineAlert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div><L>Fonte</L><Select label="Fonte" placement="bottom" value={st.font} onChange={(v) => setStyle({ font: v as CaptionStyle["font"] })} options={["Inter", "Inter Display", "DejaVu Sans", "Liberation Sans"].map((f) => ({ value: f, label: f }))} triggerClassName="w-full justify-between border border-line" className="w-full" /></div>
          <div><L>Posição</L><Select label="Posição" placement="bottom" value={st.position} onChange={(v) => setStyle({ position: v as CaptionStyle["position"] })} options={[{ value: "bottom", label: "Embaixo" }, { value: "middle", label: "Centro" }, { value: "top", label: "Em cima" }]} triggerClassName="w-full justify-between border border-line" className="w-full" /></div>
          <div><L htmlFor="cs-size">Tamanho ({st.size})</L><input id="cs-size" type="range" min={24} max={160} value={st.size} onChange={(e) => setStyle({ size: Number(e.target.value) })} className="w-full accent-brand" /></div>
          <div><L htmlFor="cs-mv">Distância da borda ({st.marginV})</L><input id="cs-mv" type="range" min={0} max={800} step={10} value={st.marginV} disabled={st.position === "middle"} onChange={(e) => setStyle({ marginV: Number(e.target.value) })} className="w-full accent-brand" /></div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-1.5">Texto <input type="color" aria-label="Cor do texto" value={st.color} onChange={(e) => setStyle({ color: e.target.value.toUpperCase() })} /></label>
            <label className="flex items-center gap-1.5">Contorno <input type="color" aria-label="Cor do contorno" value={st.outlineColor} onChange={(e) => setStyle({ outlineColor: e.target.value.toUpperCase() })} /></label>
            <label className="flex items-center gap-1.5">Fundo <input type="color" aria-label="Cor do fundo" value={st.boxColor} onChange={(e) => setStyle({ boxColor: e.target.value.toUpperCase() })} /></label>
          </div>
          <div><L htmlFor="cs-ol">Espessura do contorno ({st.outline})</L><input id="cs-ol" type="range" min={0} max={12} step={0.5} value={st.outline} onChange={(e) => setStyle({ outline: Number(e.target.value) })} className="w-full accent-brand" /></div>
          <div className="flex flex-wrap gap-4 text-sm sm:col-span-2">
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={st.bold} onChange={(e) => setStyle({ bold: e.target.checked })} /> Negrito</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={st.box} onChange={(e) => setStyle({ box: e.target.checked })} /> Caixa de fundo</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={st.uppercase} onChange={(e) => setStyle({ uppercase: e.target.checked })} /> Maiúsculas</label>
          </div>
        </div>
      </section>

      <section>
        <div className="mb-1 flex items-center justify-between">
          <L>Falas ({c.segments.length})</L>
          <Button size="sm" variant="ghost" leftIcon={<Plus size={13} />} onClick={() => setSegs((s) => { const last = s.at(-1); const start = last ? last.end : 0; return [...s, { id: uid("c"), start, end: start + 2, text: "" }]; })}>Fala</Button>
        </div>
        <ol className="flex max-h-[28rem] flex-col gap-1.5 overflow-y-auto pr-1">
          {c.segments.map((s, i) => (
            <li key={s.id} className="grid grid-cols-[4.5rem_4.5rem_1fr_auto] items-center gap-1.5" data-testid={`caption-${i}`}>
              <Input type="number" aria-label={`Início da fala ${i + 1}`} step={0.1} min={0} value={s.start} onChange={(e) => setSegs((a) => a.map((x) => (x.id === s.id ? { ...x, start: Math.max(0, Number(e.target.value) || 0) } : x)))} className="h-8 text-xs" />
              <Input type="number" aria-label={`Fim da fala ${i + 1}`} step={0.1} min={0} value={s.end} onChange={(e) => setSegs((a) => a.map((x) => (x.id === s.id ? { ...x, end: Math.max(0, Number(e.target.value) || 0) } : x)))} className="h-8 text-xs" />
              <Input aria-label={`Texto da fala ${i + 1}`} value={s.text} maxLength={500} onChange={(e) => setSegs((a) => a.map((x) => (x.id === s.id ? { ...x, text: e.target.value } : x)))} className="h-8" />
              <Button size="icon-sm" variant="ghost" aria-label={`Remover fala ${i + 1}`} onClick={() => setSegs((a) => a.filter((x) => x.id !== s.id))}><Trash2 size={13} /></Button>
            </li>
          ))}
        </ol>
        {c.segments.some((s) => s.end <= s.start) && <p className="mt-1 text-xs text-brand">Há falas com fim antes do início — elas são ignoradas no render.</p>}
      </section>
    </div>
  );
}
