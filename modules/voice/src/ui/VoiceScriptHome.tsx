"use client";
import { useState } from "react";
import { Badge, Button, Dialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, errorMessage } from "@seo-master/ui";
import { Plus, ScrollText, Search } from "@seo-master/ui/icons";
import { VOICESCRIPT_LANGUAGES, VOICESCRIPT_STYLES, type VoiceScriptLanguage, type VoiceScriptStyle } from "@seo-master/contracts";
import { ScriptInput, Sel, type LinkComp } from "./shared";
import { VS_SOURCES_API, useScripts, useVsMutation, useVsProjects, vsApi } from "./voicescript-api";

export const fmtSec = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`);
type Draft = { name: string; text: string; projectId: string; ideaId: string | null; language: VoiceScriptLanguage; style: VoiceScriptStyle; source: string; sourceRef: string | null };
const EMPTY: Draft = { name: "", text: "", projectId: "", ideaId: null, language: "pt", style: "documental", source: "manual", sourceRef: null };

/** VoiceScript Architect: biblioteca de roteiros preparados para narração e criação a partir de qualquer origem. */
export function VoiceScriptHome({ Link, onNavigate, projectId }: { Link: LinkComp; onNavigate: (h: string) => void; projectId?: string }) {
  const [q, setQ] = useState("");
  const [archived, setArchived] = useState(false);
  const [filterProject, setFilterProject] = useState(projectId ?? "");
  const list = useScripts({ q: q.trim() || undefined, projectId: filterProject || undefined, archived });
  const projects = useVsProjects();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Draft>({ ...EMPTY, projectId: projectId ?? "" });
  const create = useVsMutation(() => vsApi.create({ name: f.name.trim(), text: f.text, language: f.language, style: f.style, projectId: f.projectId || null, ideaId: f.ideaId, source: f.source as never, sourceRef: f.sourceRef }));
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-8">
      <h1 className="text-2xl font-semibold tracking-tight">VoiceScript Architect</h1>
      <p className="mt-1 max-w-3xl text-sm text-fg-muted">Prepare roteiros para a narração: o agente analisa ritmo, fluidez, transições, repetições e pronúncia e propõe alterações por trecho — você aceita ou rejeita cada uma. O original fica guardado, cada mudança vira uma versão e o resultado segue para o Voiceover Architect ou o Sentence Sync com as pausas já configuradas.</p>
      <div className="mt-5 flex flex-wrap items-end gap-2">
        <Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => { setF({ ...EMPTY, projectId: filterProject }); setOpen(true); }}>Novo roteiro</Button>
        <span className="flex-1" />
        <div className="relative w-full sm:w-64">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <Input aria-label="Pesquisar roteiros" placeholder="Pesquisar por nome ou texto" className="h-9 pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="w-full sm:w-52"><Sel aria-label="Filtrar por projeto" value={filterProject} onChange={(e) => setFilterProject(e.target.value)}><option value="">Todos os projetos</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></div>
        <label className="flex h-9 items-center gap-2 text-xs text-fg-muted"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Arquivados</label>
      </div>
      <div className="mt-5">
        {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState title="Não foi possível carregar os roteiros" description={errorMessage(list.error)} onRetry={() => void list.refetch()} /> : (list.data ?? []).length === 0 ? (
          <EmptyState icon={<ScrollText size={20} />} title={q || filterProject || archived ? "Nada encontrado" : "Nenhum roteiro ainda"} description="Comece com “Novo roteiro”: cole o texto, envie um documento ou importe do Script Agent, Shorts Architect, AI Workspace, Sigma ou Idea Studio." />
        ) : (
          <ul className="grid gap-2" aria-label="Roteiros de narração">
            {list.data!.map((s) => (
              <li key={s.id}>
                <Link href={`/voicescript/${s.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-ink-900 px-4 py-3 transition-colors hover:border-line-strong focus-visible:focus-ring">
                  <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                  {s.pendingProposal && <Badge tone="brand">Proposta para revisar</Badge>}
                  {s.voiceProjectId && <Badge tone="success">Enviado à narração</Badge>}
                  <Badge tone="outline">{VOICESCRIPT_STYLES[s.style as VoiceScriptStyle]?.label ?? s.style}</Badge>
                  <span className="text-xs text-fg-subtle">v{s.currentVersion} · {s.words} palavras · ~{fmtSec(s.estimatedSec)}{s.project ? ` · ${s.project.name}` : ""} · {new Date(s.updatedAt).toLocaleDateString("pt-BR")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Novo roteiro de narração" className="max-w-2xl" footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button><Button variant="primary" disabled={!f.name.trim() || !f.text.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (s) => onNavigate(`/voicescript/${s.id}`) })}>Criar roteiro</Button></>}>
        <div className="flex flex-col gap-3">
          <Field id="vs-name" label="Nome do vídeo"><Input id="vs-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <div className="grid gap-2 sm:grid-cols-3">
            <Field id="vs-proj" label="Projeto"><Sel id="vs-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
            <Field id="vs-lang" label="Idioma"><Sel id="vs-lang" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value as VoiceScriptLanguage })}>{Object.entries(VOICESCRIPT_LANGUAGES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Sel></Field>
            <Field id="vs-style" label="Estilo de narração"><Sel id="vs-style" value={f.style} onChange={(e) => setF({ ...f, style: e.target.value as VoiceScriptStyle })}>{Object.entries(VOICESCRIPT_STYLES).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</Sel></Field>
          </div>
          <ScriptInput api={VS_SOURCES_API} label="Roteiro original" value={f.text} onChange={(text) => setF((x) => ({ ...x, text }))} onSource={(r) => setF((x) => ({
            ...x, source: r.source, sourceRef: r.sourceRef,
            name: x.name || (typeof r.name === "string" ? r.name : ""),
            projectId: x.projectId || (typeof r.projectId === "string" ? r.projectId : ""),
            ideaId: typeof r.ideaId === "string" ? r.ideaId : x.ideaId,
          }))} />
          {f.ideaId && <p className="text-xs text-fg-subtle">Vinculado à ideia do Idea Studio: tema, público, duração e estilo narrativo do briefing entram no contexto da adaptação.</p>}
          {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
        </div>
      </Dialog>
    </div>
  );
}
