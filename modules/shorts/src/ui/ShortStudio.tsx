"use client";
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge, ErrorState, InlineAlert, Input, LoadingState, Tabs, errorMessage } from "@seo-master/ui";
import type { ShortBrief, ShortDetailDTO, ShortDoc } from "@seo-master/contracts";
import { shortsApi, shortsKeys, useShort } from "./api";
import { CaptionsPanel } from "./CaptionsPanel";
import { AudioPanel, MediaPanel, TimelinePanel } from "./EditPanels";
import { Preview } from "./Preview";
import { ExportPanel, ReviewPanel, SeoPanel, VersionsPanel } from "./PublishPanels";
import { ScriptPanel } from "./ScriptPanel";

export type LinkComp = ComponentType<{ href: string; className?: string; children: ReactNode; "aria-current"?: "page" }>;
export type Draft = { name: string; brief: ShortBrief; doc: ShortDoc; projectId: string | null };
export type Act = (label: string, fn: () => Promise<ShortDetailDTO>, ok?: string, onError?: (e: unknown) => void) => Promise<ShortDetailDTO | null>;

const STATUS = { draft: ["Rascunho", "outline"], in_review: ["Em revisão", "warning"], approved: ["Aprovado", "success"], rejected: ["Rejeitado", "brand"] } as const;
const toDraft = (d: ShortDetailDTO): Draft => ({ name: d.name, brief: d.brief, doc: d.doc, projectId: d.projectId });

/**
 * Estúdio do Short: painéis de roteiro, mídia, montagem, áudio, legendas, SEO,
 * revisão, exportação e versões, com prévia vertical sempre visível.
 * Salvamento automático com controle de versão (sem sobrescrever outra janela).
 */
export function ShortStudio({ shortId, Link }: { shortId: string; Link: LinkComp }) {
  const qc = useQueryClient();
  const q = useShort(shortId);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [tab, setTab] = useState("script");
  const [save, setSave] = useState<"idle" | "pending" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const base = useRef(0);
  const edits = useRef(0);
  const saving = useRef<Promise<void> | null>(null);
  const latest = useRef<Draft | null>(null);
  latest.current = draft;

  const applyServer = useCallback(
    (d: ShortDetailDTO) => {
      base.current = d.version;
      edits.current = 0;
      setDraftState(toDraft(d));
      qc.setQueryData(shortsKeys.detail(d.id), d);
      void qc.invalidateQueries({ queryKey: shortsKeys.list, exact: true });
      setSave("idle");
    },
    [qc],
  );

  useEffect(() => {
    if (q.data && !draft) applyServer(q.data);
  }, [q.data, draft, applyServer]);

  const doSave = useCallback(async () => {
    const d = latest.current;
    if (!d || !edits.current) return;
    const sent = edits.current;
    setSave("saving");
    try {
      const r = await shortsApi.save(shortId, { ...d, name: d.name.trim() || "Sem nome", baseVersion: base.current });
      base.current = r.version;
      qc.setQueryData(shortsKeys.detail(r.id), r);
      if (edits.current === sent) {
        edits.current = 0;
        setSave("saved");
      } else setSave("pending");
      setSaveError(null);
    } catch (e) {
      setSave("error");
      setSaveError(errorMessage(e));
    }
  }, [shortId, qc]);

  const flush = useCallback(async () => {
    if (saving.current) await saving.current;
    if (edits.current) {
      saving.current = doSave();
      await saving.current;
      saving.current = null;
    }
  }, [doSave]);

  // Salvamento automático 1 s após a última edição.
  useEffect(() => {
    if (save !== "pending") return;
    const t = setTimeout(() => void flush(), 1000);
    return () => clearTimeout(t);
  }, [save, draft, flush]);

  const setDraft = useCallback((fn: (x: Draft) => Draft) => {
    setDraftState((x) => (x ? fn(x) : x));
    edits.current++;
    setSave("pending");
  }, []);
  const updateDoc = useCallback((fn: (doc: ShortDoc) => ShortDoc) => setDraft((x) => ({ ...x, doc: fn(x.doc) })), [setDraft]);

  const act: Act = async (label, fn, ok, onError) => {
    setBusy(label);
    setMsg(null);
    try {
      await flush();
      const r = await fn();
      applyServer(r);
      if (ok) setMsg({ tone: "success", text: ok });
      return r;
    } catch (e) {
      setMsg({ tone: "danger", text: errorMessage(e) });
      onError?.(e);
      return null;
    } finally {
      setBusy(null);
    }
  };
  const onApply = (d: ShortDetailDTO) => {
    // Uploads devolvem o estado do servidor; preserva edições locais ainda não salvas.
    if (edits.current) qc.setQueryData(shortsKeys.detail(d.id), d);
    else applyServer(d);
  };

  if (q.isLoading || (!draft && !q.isError)) return <LoadingState className="h-full" />;
  if (q.isError || !draft || !q.data) return <ErrorState className="m-8" description={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  // Mídia/tarefas/eventos vêm do servidor (atualizados por consulta); o documento é o rascunho local.
  const d = { ...q.data, doc: draft.doc, brief: draft.brief, name: draft.name, projectId: draft.projectId };
  const st = STATUS[d.status];
  const running = d.jobs.filter((j) => j.status === "queued" || j.status === "running");

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="short-studio">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <Link href="/shorts" className="text-xs text-fg-subtle hover:text-fg">Shorts</Link>
        <span className="text-fg-subtle" aria-hidden>/</span>
        <Input aria-label="Nome do Short" value={draft.name} maxLength={120} onChange={(e) => setDraft((x) => ({ ...x, name: e.target.value }))} className="h-8 max-w-xs text-sm font-semibold" />
        <Badge tone={st[1]}>{st[0]}</Badge>
        {running.length > 0 && <Badge tone="neutral">{running[0]!.type === "render" ? "Renderizando" : "Analisando"} {running[0]!.progress}%</Badge>}
        <span className="ml-auto text-xs text-fg-subtle" data-testid="save-status" data-state={save}>
          {save === "saving" ? "Salvando…" : save === "pending" ? "Alterações não salvas" : save === "error" ? "Erro ao salvar" : save === "saved" ? "Salvo" : `${d.usage.credits} créditos usados`}
        </span>
      </header>
      {saveError && <InlineAlert className="mx-4 mt-2">{saveError}</InlineAlert>}
      {msg && <InlineAlert className="mx-4 mt-2" tone={msg.tone === "success" ? "success" : "danger"}>{msg.text}</InlineAlert>}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="flex shrink-0 justify-center border-b border-line p-4 lg:w-[360px] lg:border-b-0 lg:border-r">
          <Preview doc={draft.doc} media={d.media} width={300} />
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Tabs
            items={[
              { id: "script", label: "Roteiro" },
              { id: "media", label: "Mídia" },
              { id: "timeline", label: "Montagem" },
              { id: "audio", label: "Áudio" },
              { id: "captions", label: "Legendas" },
              { id: "seo", label: "SEO" },
              { id: "review", label: "Revisão" },
              { id: "export", label: "Exportar" },
              { id: "versions", label: "Versões" },
            ]}
            value={tab}
            onChange={setTab}
          />
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {tab === "script" && <ScriptPanel d={d} draft={draft} setDraft={setDraft} updateDoc={updateDoc} act={act} busy={busy} />}
            {tab === "media" && <MediaPanel d={d} doc={draft.doc} updateDoc={updateDoc} act={act} busy={busy} onApply={onApply} />}
            {tab === "timeline" && <TimelinePanel d={d} doc={draft.doc} updateDoc={updateDoc} act={act} busy={busy} onApply={onApply} />}
            {tab === "audio" && <AudioPanel d={d} doc={draft.doc} updateDoc={updateDoc} act={act} busy={busy} onApply={onApply} />}
            {tab === "captions" && <CaptionsPanel d={d} doc={draft.doc} updateDoc={updateDoc} act={act} busy={busy} />}
            {tab === "seo" && <SeoPanel d={d} doc={draft.doc} updateDoc={updateDoc} act={act} busy={busy} />}
            {tab === "review" && <ReviewPanel d={d} doc={draft.doc} act={act} busy={busy} onRender={() => setTab("export")} />}
            {tab === "export" && <ExportPanel d={d} doc={draft.doc} updateDoc={updateDoc} act={act} busy={busy} flush={flush} />}
            {tab === "versions" && <VersionsPanel d={d} act={act} busy={busy} />}
          </div>
        </div>
      </div>
    </div>
  );
}
