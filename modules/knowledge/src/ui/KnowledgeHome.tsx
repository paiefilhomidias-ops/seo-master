"use client";
import { useState } from "react";
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Brain, Plus } from "@seo-master/ui/icons";
import { kbApi, useKbMutation, useLibraries, useRefs } from "./api";

export const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn("h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />;

/** SEO Knowledge Studio: bibliotecas de conhecimento do workspace. */
export function KnowledgeHome({ onNavigate }: { onNavigate: (h: string) => void }) {
  const [q, setQ] = useState("");
  const list = useLibraries(q);
  const refs = useRefs();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", description: "", objective: "", category: "", projectId: "", channelId: "" });
  const create = useKbMutation(() => kbApi.create({ ...f, name: f.name.trim(), projectId: f.projectId || null, channelId: f.channelId || null }));
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-8">
      <h1 className="text-2xl font-semibold tracking-tight">SEO Knowledge Studio</h1>
      <p className="mt-1 max-w-3xl text-sm text-fg-muted">Monte bibliotecas de conhecimento com suas fontes (documentos, planilhas, links, transcrições), converse com elas com citações verificáveis, gere materiais de estudo e libere o conhecimento para os agentes autorizados.</p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => setOpen(true)}>Nova biblioteca</Button>
        <Input aria-label="Pesquisar bibliotecas" placeholder="Pesquisar bibliotecas…" className="h-10 min-w-52 flex-1" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="mt-5">
        {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState description={errorMessage(list.error)} /> : list.data!.length === 0 ? (
          <EmptyState icon={<Brain size={20} />} title={q ? "Nada encontrado" : "Nenhuma biblioteca"} description="Crie uma biblioteca por assunto, canal ou projeto e adicione as fontes." />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="Bibliotecas">
            {list.data!.map((l) => (
              <li key={l.id}>
                <Card variant="interactive" padding="md" role="link" tabIndex={0} onClick={() => onNavigate(`/conhecimento/${l.id}`)} onKeyDown={(e) => e.key === "Enter" && onNavigate(`/conhecimento/${l.id}`)}>
                  <p className="font-medium">{l.name}</p>
                  {l.description && <p className="mt-0.5 line-clamp-2 text-sm text-fg-muted">{l.description}</p>}
                  <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                    {l.category && <Badge tone="outline">{l.category}</Badge>}
                    <Badge tone="neutral">{l.ready} de {l.sources} fonte(s) prontas</Badge>
                    {l.failed > 0 && <Badge tone="warning">{l.failed} com falha</Badge>}
                    <Badge tone="neutral">{l.agents} agente(s) autorizado(s)</Badge>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Nova biblioteca" footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button><Button variant="primary" disabled={!f.name.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (l) => onNavigate(`/conhecimento/${l.id}`) })}>Criar</Button></>}>
        <div className="flex flex-col gap-3">
          <Field id="kb-name" label="Nome"><Input id="kb-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field id="kb-desc" label="Descrição"><Textarea id="kb-desc" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field id="kb-obj" label="Objetivo"><Input id="kb-obj" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} placeholder="Ex.: fundamentar roteiros de finanças pessoais" /></Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="kb-cat" label="Categoria"><Input id="kb-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
            <Field id="kb-proj" label="Projeto"><Sel id="kb-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
            <Field id="kb-ch" label="Canal"><Sel id="kb-ch" value={f.channelId} onChange={(e) => setF({ ...f, channelId: e.target.value })}><option value="">Nenhum</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
          </div>
          <p className="text-xs text-fg-subtle">Com projeto ou canal associado, os agentes autorizados só consultam esta biblioteca no contexto deles.</p>
          {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
        </div>
      </Dialog>
    </div>
  );
}
