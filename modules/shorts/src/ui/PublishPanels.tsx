"use client";
import { useEffect, useState } from "react";
import { Badge, Button, InlineAlert, Input, Select, Textarea, cn, errorMessage, ApiRequestError } from "@seo-master/ui";
import { AlertTriangle, Check, Download, GitCompare, RotateCcw, Sparkles, X } from "@seo-master/ui/icons";
import type { ShortDetailDTO, ShortDoc, ShortSeo } from "@seo-master/contracts";
import { fmtMB, fmtTime, shortsApi, totalSeconds, type VersionDTO } from "./api";
import { L } from "./ScriptPanel";
import type { Act } from "./ShortStudio";

const list = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

/* ---------------- SEO ---------------- */

export function SeoPanel({ d, doc, updateDoc, act, busy }: { d: ShortDetailDTO; doc: ShortDoc; updateDoc: (fn: (doc: ShortDoc) => ShortDoc) => void; act: Act; busy: string | null }) {
  const seo = doc.seo;
  const set = (patch: Partial<ShortSeo>) => updateDoc((x) => ({ ...x, seo: { ...x.seo, ...patch } }));
  const [checking, setChecking] = useState(false);
  const aiOff = !d.capabilities.ai || d.agents.every((a) => (a.slug === "shorts-architect" || a.slug === "seo-agent" ? !a.available : true));
  const seoAgent = d.agents.find((a) => a.slug === "seo-agent")?.available ? "SEO Agent" : "Shorts Architect";
  return (
    <div className="flex flex-col gap-4" data-testid="seo-panel">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" leftIcon={<Sparkles size={14} />} disabled={aiOff} loading={busy === "seo"} onClick={() => void act("seo", () => shortsApi.seo(d.id), "SEO gerado a partir do conteúdo real do Short.")}>{seo.titles.length ? "Gerar de novo" : "Gerar SEO"}</Button>
        <span className="text-xs text-fg-subtle">por {seoAgent}, com base no roteiro e nas legendas</span>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          loading={checking}
          onClick={async () => {
            setChecking(true);
            try {
              const r = await shortsApi.checkSeo(doc);
              set({ warnings: r.warnings, hashtags: r.hashtags, titles: r.titles.length ? r.titles : seo.titles });
            } finally {
              setChecking(false);
            }
          }}
        >
          Verificar
        </Button>
      </div>
      {seo.warnings.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning-soft p-3 text-sm" data-testid="seo-warnings">
          {seo.warnings.map((w, i) => <li key={i} className="flex gap-2"><AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" /> {w}</li>)}
        </ul>
      )}
      <section>
        <L>Títulos (máx. 100 caracteres)</L>
        <div className="flex flex-col gap-1.5">
          {seo.titles.map((t, i) => (
            <div key={i} className="flex items-center gap-2">
              <input type="radio" name="title" aria-label={`Usar título ${i + 1}`} checked={seo.selectedTitle === i} onChange={() => set({ selectedTitle: i })} className="accent-brand" />
              <Input aria-label={`Título ${i + 1}`} value={t} maxLength={100} onChange={(e) => set({ titles: seo.titles.map((x, j) => (j === i ? e.target.value : x)) })} />
              <span className="w-8 text-right text-[10px] text-fg-subtle">{t.length}</span>
            </div>
          ))}
          <Button size="sm" variant="ghost" className="self-start" disabled={seo.titles.length >= 10} onClick={() => set({ titles: [...seo.titles, ""] })}>Adicionar título</Button>
        </div>
      </section>
      <div><L htmlFor="seo-desc">Descrição</L><Textarea id="seo-desc" rows={4} maxLength={5000} value={seo.description} onChange={(e) => set({ description: e.target.value })} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><L htmlFor="seo-tags">Hashtags (separadas por vírgula)</L><Input id="seo-tags" value={seo.hashtags.join(", ")} onChange={(e) => set({ hashtags: list(e.target.value) })} /></div>
        <div><L htmlFor="seo-kw">Palavras-chave</L><Input id="seo-kw" value={seo.keywords.join(", ")} onChange={(e) => set({ keywords: list(e.target.value) })} /></div>
      </div>
      <div><L htmlFor="seo-cta">Chamadas para ação (uma por linha)</L><Textarea id="seo-cta" rows={2} value={seo.ctas.join("\n")} onChange={(e) => set({ ctas: e.target.value.split("\n").filter((x, i, a) => x.trim() || i === a.length - 1) })} className="min-h-0" /></div>
      {seo.publishing.length > 0 && (
        <section>
          <L>Recomendações de publicação</L>
          <ul className="list-disc pl-5 text-sm text-fg-muted">{seo.publishing.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

/* ---------------- Revisão e aprovação ---------------- */

const STATUS = { draft: ["Rascunho", "outline"], in_review: ["Em revisão", "warning"], approved: ["Aprovado", "success"], rejected: ["Rejeitado", "brand"] } as const;

export function ReviewPanel({ d, doc, act, busy, onRender }: { d: ShortDetailDTO; doc: ShortDoc; act: Act; busy: string | null; onRender: () => void }) {
  const [notes, setNotes] = useState("");
  const [target, setTarget] = useState<"script" | "seo">("script");
  const [correction, setCorrection] = useState("");
  const r = d.currentRender;
  const seo = doc.seo;
  return (
    <div className="flex flex-col gap-5" data-testid="review-panel">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATUS[d.status][1]}>{STATUS[d.status][0]}</Badge>
        {d.review && <span className="text-sm text-fg-muted">{d.review.decision === "approved" ? "Aprovado" : "Rejeitado"} em {new Date(d.review.at).toLocaleString("pt-BR")}{d.review.notes ? `: ${d.review.notes}` : ""}</span>}
      </div>
      {r?.output?.mediaId ? (
        <section className="flex flex-col items-center gap-2">
          <video src={`/api/shorts/media/${r.output.mediaId}/content`} controls playsInline className="max-h-[70vh] rounded-lg border border-line bg-black" style={{ aspectRatio: "9 / 16" }} data-testid="review-video" />
          <span className="text-xs text-fg-subtle">Render da versão {r.output.versionNumber} · {r.output.seconds} s · {fmtMB(r.output.sizeBytes ?? 0)}</span>
        </section>
      ) : (
        <InlineAlert tone="warning">
          A versão atual ainda não foi renderizada{d.hasRender ? " (houve mudanças depois do último render)" : ""}. Assista ao resultado final antes de aprovar.{" "}
          <Button size="sm" variant="ghost" onClick={onRender}>Ir para Exportar</Button>
        </InlineAlert>
      )}
      <section className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-lg border border-line p-3">
          <h3 className="mb-1 text-sm font-semibold">Roteiro</h3>
          {doc.script.hooks[doc.script.selectedHook] && <p className="text-sm text-fg">Gancho: {doc.script.hooks[doc.script.selectedHook]}</p>}
          <ol className="mt-1 list-decimal pl-5 text-sm text-fg-muted">{doc.script.beats.map((b) => <li key={b.id}>{b.narration}</li>)}</ol>
        </div>
        <div className="rounded-lg border border-line p-3">
          <h3 className="mb-1 text-sm font-semibold">Metadados</h3>
          <p className="text-sm">{seo.titles[seo.selectedTitle] ?? <span className="text-fg-subtle">Sem título</span>}</p>
          <p className="mt-1 line-clamp-4 text-sm text-fg-muted">{seo.description}</p>
          <p className="mt-1 text-xs text-fg-subtle">{seo.hashtags.join(" ")}</p>
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <L>Pedir correção a um agente</L>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select label="O que corrigir" value={target} onChange={(v) => setTarget(v as "script" | "seo")} options={[{ value: "script", label: "Roteiro (Shorts Architect)" }, { value: "seo", label: "Título e descrição (SEO)" }]} triggerClassName="border border-line h-10" />
          <Input aria-label="Correção pedida" value={correction} maxLength={2000} onChange={(e) => setCorrection(e.target.value)} placeholder="Ex.: o segundo bloco promete demais; suavize" />
          <Button size="md" variant="secondary" disabled={correction.trim().length < 3 || !d.capabilities.ai} loading={busy === "corr"} onClick={() => void act("corr", () => shortsApi.correction(d.id, target, correction.trim()), "Correção aplicada pelo agente. A versão anterior ficou no histórico.").then(() => setCorrection(""))}>Pedir</Button>
        </div>
      </section>
      <section className="flex flex-col gap-2 rounded-lg border border-line p-3">
        {d.status === "approved" ? (
          <p className="flex items-center gap-2 text-sm"><Check size={14} className="text-success" /> Versão final aprovada. Exporte o MP4 e os metadados na aba Exportar para publicar manualmente. Qualquer mudança no vídeo volta o Short a rascunho.</p>
        ) : d.status === "draft" || d.status === "rejected" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" disabled={!r} loading={busy === "submit"} onClick={() => void act("submit", () => shortsApi.submit(d.id), "Enviado para revisão.")}>Enviar para revisão</Button>
            <span className="text-xs text-fg-subtle">Exige o render da versão atual.</span>
          </div>
        ) : (
          <>
            <Textarea aria-label="Observações da revisão" rows={2} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} placeholder="Observações (obrigatório para rejeitar)" />
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="sm" leftIcon={<Check size={14} />} disabled={!r} loading={busy === "approve"} onClick={() => void act("approve", () => shortsApi.review(d.id, "approved", notes.trim()), "Versão final aprovada. Nada foi publicado: use a exportação.").then(() => setNotes(""))}>Aprovar versão final</Button>
              <Button variant="danger" size="sm" leftIcon={<X size={14} />} disabled={!notes.trim()} loading={busy === "reject"} onClick={() => void act("reject", () => shortsApi.review(d.id, "rejected", notes.trim()), "Rejeitado com observações.").then(() => setNotes(""))}>Rejeitar</Button>
            </div>
          </>
        )}
        <p className="text-xs text-fg-subtle">Nenhum vídeo é publicado automaticamente. A publicação depende da sua autorização explícita.</p>
      </section>
    </div>
  );
}

/* ---------------- Exportação ---------------- */

const JOB_LABEL = { queued: "Na fila", running: "Em andamento", done: "Concluído", failed: "Falhou", cancelled: "Cancelado" } as const;

export function ExportPanel({ d, doc, updateDoc, act, busy, flush }: { d: ShortDetailDTO; doc: ShortDoc; updateDoc: (fn: (doc: ShortDoc) => ShortDoc) => void; act: Act; busy: string | null; flush: () => Promise<void> }) {
  const e = doc.export;
  const set = (patch: Partial<ShortDoc["export"]>) => updateDoc((x) => ({ ...x, export: { ...x.export, ...patch } }));
  const [problems, setProblems] = useState<string[] | null>(null);
  const renders = d.jobs.filter((j) => j.type === "render");
  const running = renders.find((j) => j.status === "queued" || j.status === "running");
  const total = totalSeconds(doc.timeline);
  return (
    <div className="flex flex-col gap-5" data-testid="export-panel">
      <section className="grid gap-3 sm:grid-cols-2">
        <div><L>Resolução vertical</L><Select label="Resolução" placement="bottom" value={e.resolution} onChange={(v) => set({ resolution: v as typeof e.resolution })} options={[{ value: "1080x1920", label: "1080 × 1920 (recomendado)" }, { value: "720x1280", label: "720 × 1280 (mais rápido)" }]} triggerClassName="w-full justify-between border border-line" className="w-full" /></div>
        <div><L>Quadros por segundo</L><Select label="FPS" placement="bottom" value={String(e.fps)} onChange={(v) => set({ fps: Number(v) as 30 | 60 })} options={[{ value: "30", label: "30 fps" }, { value: "60", label: "60 fps" }]} triggerClassName="w-full justify-between border border-line" className="w-full" /></div>
        <div><L>Qualidade</L><Select label="Qualidade" placement="bottom" value={e.quality} onChange={(v) => set({ quality: v as typeof e.quality })} options={[{ value: "standard", label: "Padrão (arquivo menor)" }, { value: "high", label: "Alta" }]} triggerClassName="w-full justify-between border border-line" className="w-full" /></div>
        <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={e.burnCaptions} onChange={(ev) => set({ burnCaptions: ev.target.checked })} /> Legendas gravadas no vídeo</label>
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          disabled={Boolean(running) || !d.capabilities.rendering}
          loading={busy === "render"}
          onClick={async () => {
            setProblems(null);
            await flush();
            await act("render", () => shortsApi.render(d.id), "Render na fila. Você pode continuar editando; o resultado vale para a versão enviada.", (err) => {
              if (err instanceof ApiRequestError && Array.isArray(err.details)) setProblems(err.details as string[]);
            });
          }}
        >
          Renderizar MP4 vertical ({fmtTime(total)})
        </Button>
        {!d.capabilities.rendering && <span className="text-sm text-brand">Processamento de vídeo indisponível neste servidor (ffmpeg).</span>}
        {d.currentRender && <Badge tone="success">Versão atual renderizada</Badge>}
      </div>
      {problems && <InlineAlert><ul className="list-disc pl-4">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul></InlineAlert>}

      <section>
        <L>Renders e tarefas</L>
        {d.jobs.length ? (
          <ul className="flex flex-col gap-2" data-testid="jobs">
            {d.jobs.map((j) => (
              <li key={j.id} className="rounded-md border border-line p-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{j.type === "render" ? `Render${j.output?.versionNumber ? ` · versão ${j.output.versionNumber}` : ""}` : "Análise de cortes"}</span>
                  <Badge tone={j.status === "done" ? "success" : j.status === "failed" ? "brand" : "outline"}>{JOB_LABEL[j.status]}</Badge>
                  <span className="text-xs text-fg-subtle">{new Date(j.createdAt).toLocaleString("pt-BR")}</span>
                  <span className="ml-auto flex gap-1">
                    {(j.status === "queued" || j.status === "running") && <Button size="sm" variant="ghost" loading={busy === `cancel-${j.id}`} onClick={() => void act(`cancel-${j.id}`, () => shortsApi.cancelJob(j.id), "Tarefa cancelada.")}>Cancelar</Button>}
                    {(j.status === "failed" || j.status === "cancelled") && <Button size="sm" variant="ghost" leftIcon={<RotateCcw size={13} />} loading={busy === `retry-${j.id}`} onClick={() => void act(`retry-${j.id}`, () => shortsApi.retryJob(j.id), "Tarefa retomada.")}>Tentar de novo</Button>}
                    {j.type === "render" && j.status === "done" && j.output?.mediaId && (
                      <a className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm text-fg-muted hover:bg-ink-800 hover:text-fg" href={`/api/shorts/media/${j.output.mediaId}/content?download=1`} data-testid="download-mp4"><Download size={13} /> MP4</a>
                    )}
                  </span>
                </div>
                {(j.status === "running" || j.status === "queued") && (
                  <div className="mt-2 flex items-center gap-2 text-xs text-fg-subtle">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-600" role="progressbar" aria-label="Progresso" aria-valuenow={j.progress} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-fg transition-[width]" style={{ width: `${j.progress}%` }} /></div>
                    <span>{j.progress}% · {j.step}</span>
                  </div>
                )}
                {j.status === "done" && j.output?.seconds !== undefined && <p className="mt-1 text-xs text-fg-subtle">{j.output.seconds} s · {fmtMB(j.output.sizeBytes ?? 0)} · processado em {((j.output.processingMs ?? 0) / 1000).toFixed(1)} s</p>}
                {j.error && <p className="mt-1 text-xs text-brand">{j.error}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-subtle">Nenhum render ainda.</p>
        )}
      </section>

      <section className="flex flex-col gap-2 rounded-lg border border-line p-3">
        <h3 className="text-sm font-semibold">Publicação</h3>
        <p className="text-sm text-fg-muted">A publicação e o agendamento direto no YouTube dependem da integração oficial com a YouTube Data API (ainda não implementada). Exporte os arquivos e publique manualmente no YouTube Studio.</p>
        <div className="flex flex-wrap gap-2">
          <a className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-sm hover:bg-ink-800" href={`/api/shorts/${d.id}/export/metadata.txt`}><Download size={13} /> Título, descrição e tags (.txt)</a>
          {doc.captions.segments.length > 0 && <a className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-sm hover:bg-ink-800" href={`/api/shorts/${d.id}/export/captions.srt`}><Download size={13} /> Legendas (.srt)</a>}
        </div>
        {d.status !== "approved" && <p className="text-xs text-warning">Esta versão ainda não foi aprovada na revisão.</p>}
      </section>
    </div>
  );
}

/* ---------------- Versões ---------------- */

export function VersionsPanel({ d, act, busy }: { d: ShortDetailDTO; act: Act; busy: string | null }) {
  const [label, setLabel] = useState("");
  const [a, setA] = useState<number | null>(d.versions[1]?.number ?? null);
  const [b, setB] = useState<number | null>(d.versions[0]?.number ?? null);
  const [va, setVa] = useState<VersionDTO | null>(null);
  const [vb, setVb] = useState<VersionDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    if (a) shortsApi.version(d.id, a).then(setVa, (e) => setError(errorMessage(e)));
    if (b) shortsApi.version(d.id, b).then(setVb, (e) => setError(errorMessage(e)));
  }, [a, b, d.id]);
  const opts = d.versions.map((v) => ({ value: String(v.number), label: `v${v.number} · ${v.label}` }));
  return (
    <div className="flex flex-col gap-5" data-testid="versions-panel">
      <div className="flex gap-2">
        <Input aria-label="Nome da versão" placeholder="Nome da versão (opcional)" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
        <Button size="md" variant="secondary" loading={busy === "ver"} onClick={() => void act("ver", () => shortsApi.saveVersion(d.id, label.trim()), "Versão salva.").then(() => setLabel(""))}>Salvar versão</Button>
      </div>
      <section>
        <L>Comparar versões</L>
        <div className="grid gap-2 sm:grid-cols-2">
          <Select label="Versão A" placement="bottom" value={String(a ?? "")} onChange={(v) => setA(Number(v))} options={opts} triggerClassName="w-full justify-between border border-line" className="w-full" />
          <Select label="Versão B" placement="bottom" value={String(b ?? "")} onChange={(v) => setB(Number(v))} options={opts} triggerClassName="w-full justify-between border border-line" className="w-full" />
        </div>
        {error && <InlineAlert className="mt-2">{error}</InlineAlert>}
        {va && vb && <Compare a={va} b={vb} />}
      </section>
      <section>
        <L>Histórico</L>
        <ol className="flex flex-col gap-1.5">
          {d.versions.map((v) => (
            <li key={v.number} className="flex items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
              <Badge tone="outline">v{v.number}</Badge>
              <span className="min-w-0 flex-1 truncate">{v.label}</span>
              <span className="text-xs text-fg-subtle">{v.source === "ai" ? "IA" : v.source === "user" ? "você" : "sistema"} · {new Date(v.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
              <Button size="sm" variant="ghost" loading={busy === `restore-${v.number}`} onClick={() => void act(`restore-${v.number}`, () => shortsApi.restore(d.id, v.number), `Versão ${v.number} restaurada (o estado anterior foi guardado).`)}>Restaurar</Button>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <L>Atividade</L>
        <ol className="flex flex-col gap-1.5">
          {d.events.map((e) => <li key={e.id} className="border-l-2 border-line pl-3 text-sm text-fg-muted">{e.summary}<span className="block text-[11px] text-fg-subtle">{new Date(e.createdAt).toLocaleString("pt-BR")}</span></li>)}
        </ol>
      </section>
    </div>
  );
}

function Compare({ a, b }: { a: VersionDTO; b: VersionDTO }) {
  const rows: [string, string, string][] = [
    ["Título", a.doc.script.title, b.doc.script.title],
    ["Gancho", a.doc.script.hooks[a.doc.script.selectedHook] ?? "", b.doc.script.hooks[b.doc.script.selectedHook] ?? ""],
    ...Array.from({ length: Math.max(a.doc.script.beats.length, b.doc.script.beats.length) }, (_, i): [string, string, string] => [`Bloco ${i + 1}`, a.doc.script.beats[i]?.narration ?? "—", b.doc.script.beats[i]?.narration ?? "—"]),
    ["CTA", a.doc.script.cta, b.doc.script.cta],
    ["Duração da montagem", fmtTime(totalSeconds(a.doc.timeline)), fmtTime(totalSeconds(b.doc.timeline))],
    ["Legendas", String(a.doc.captions.segments.length), String(b.doc.captions.segments.length)],
    ["Título SEO", a.doc.seo.titles[a.doc.seo.selectedTitle] ?? "—", b.doc.seo.titles[b.doc.seo.selectedTitle] ?? "—"],
  ];
  return (
    <div className="mt-3 overflow-x-auto rounded-lg border border-line" data-testid="version-compare">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-fg-subtle"><tr><th className="p-2"><GitCompare size={13} /></th><th className="p-2">v{a.number}</th><th className="p-2">v{b.number}</th></tr></thead>
        <tbody>
          {rows.map(([k, x, y]) => (
            <tr key={k} className={cn("border-t border-line align-top", x !== y && "bg-warning-soft/40")}>
              <td className="w-32 p-2 text-xs text-fg-subtle">{k}</td>
              <td className="p-2">{x || "—"}</td>
              <td className="p-2">{y || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
