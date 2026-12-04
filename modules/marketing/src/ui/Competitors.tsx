"use client";
import { useState } from "react";
import { MKT_COMPETITOR_CATEGORIES, MKT_COMPETITOR_CATEGORY_LABEL, type MktCompetitorAnalysisDTO, type MktCompetitorDTO } from "@seo-master/contracts";
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, Field, InlineAlert, Input, LoadingState, Markdown, Spinner, Textarea, errorMessage } from "@seo-master/ui";
import { Plus, Swords } from "@seo-master/ui/icons";
import { dtt, mktApi, pollList, useMkt, useMktMutation } from "./api";
import { KindBadge, Section } from "./parts";

/** Inteligência competitiva com páginas públicas: verificado (trecho conferido no servidor) × hipótese. */
export function Competitors({ canEdit }: { canEdit: boolean }) {
  const list = useMkt(["competitors"], mktApi.competitors, { poll: (d) => !!d?.some((c) => c.latest?.status === "running") });
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-3xl text-sm text-fg-muted">O servidor lê apenas páginas públicas que você cadastrar (site, preços, novidades). Uma afirmação só aparece como “verificada” quando o trecho citado existe na página lida; o resto é hipótese.</p>
        {canEdit && <Button leftIcon={<Plus size={16} />} onClick={() => setAdding(true)}>Adicionar concorrente</Button>}
      </div>
      {list.isLoading && <LoadingState />}
      {list.data?.length === 0 && <EmptyState icon={<Swords size={22} />} title="Nenhum concorrente cadastrado" description="Cadastre o site e as páginas públicas (preços, recursos, blog) de cada concorrente." />}
      <ul className="flex flex-col gap-4" aria-label="Concorrentes">{(list.data ?? []).map((c) => <CompetitorCard key={c.id} c={c} canEdit={canEdit} />)}</ul>
      {adding && <AddCompetitor onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddCompetitor({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ name: "", website: "", urls: "", notes: "" });
  const urls = f.urls.split(/\s+/).map((u) => u.trim()).filter(Boolean);
  const add = useMktMutation(() => mktApi.addCompetitor({ name: f.name, website: f.website, urls, notes: f.notes }), onClose);
  return (
    <Dialog open onClose={onClose} title="Adicionar concorrente" footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button onClick={() => add.mutate(undefined)} loading={add.isPending} disabled={f.name.trim().length < 2 || !/^https?:\/\//.test(f.website)}>Adicionar</Button></>}>
      <div className="flex flex-col gap-3">
        <Field id="cp-n" label="Nome"><Input id="cp-n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field id="cp-w" label="Site" hint="https://…"><Input id="cp-w" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></Field>
        <Field id="cp-u" label="Outras páginas públicas (uma por linha, até 8)"><Textarea id="cp-u" rows={3} value={f.urls} onChange={(e) => setF({ ...f, urls: e.target.value })} /></Field>
        <Field id="cp-o" label="Observações (opcional)"><Textarea id="cp-o" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {add.error && <InlineAlert>{errorMessage(add.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

function CompetitorCard({ c, canEdit }: { c: MktCompetitorDTO; canEdit: boolean }) {
  const research = useMktMutation(() => mktApi.research(c.id));
  const remove = useMktMutation(() => mktApi.removeCompetitor(c.id));
  const [confirm, setConfirm] = useState(false);
  const [history, setHistory] = useState(false);
  const hist = useMkt(["competitor-history", c.id], () => mktApi.competitorHistory(c.id), { enabled: history });
  const running = c.latest?.status === "running";
  return (
    <li>
      <Card padding="md" className="flex flex-col gap-3" data-testid="competitor">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-lg font-semibold">{c.name}</p>
          <a href={c.website} target="_blank" rel="noreferrer noopener" className="text-xs text-fg-subtle hover:text-fg">{c.website}</a>
          <div className="ml-auto flex gap-2">
            {canEdit && <Button size="sm" onClick={() => research.mutate(undefined)} loading={research.isPending} disabled={running}>{c.latest ? "Pesquisar de novo" : "Pesquisar"}</Button>}
            <Button size="sm" variant="ghost" onClick={() => setHistory((h) => !h)}>{history ? "Ocultar histórico" : "Histórico"}</Button>
            {canEdit && <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>Remover</Button>}
          </div>
        </div>
        {c.notes && <p className="text-sm text-fg-muted">{c.notes}</p>}
        {research.error && <InlineAlert>{errorMessage(research.error)}</InlineAlert>}
        {running && <div className="flex items-center gap-2 text-sm text-fg-muted"><Spinner size={14} /> Lendo as páginas públicas e analisando…</div>}
        {c.latest && c.latest.status !== "running" && <AnalysisBody a={c.latest} />}
        {!c.latest && <p className="text-sm text-fg-subtle">Ainda não pesquisado.</p>}
        {history && (
          <Section title="Pesquisas anteriores">
            {hist.isLoading && <LoadingState />}
            <ul className="flex flex-col gap-3">{(hist.data ?? []).slice(1).map((a) => <li key={a.id} className="rounded-md border border-line p-3"><AnalysisBody a={a} /></li>)}</ul>
            {hist.data && hist.data.length <= 1 && <p className="text-sm text-fg-subtle">Sem pesquisas anteriores.</p>}
          </Section>
        )}
      </Card>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => remove.mutate(undefined)} title={`Remover ${c.name}?`} description="As pesquisas deixam de aparecer na lista." confirmLabel="Remover" loading={remove.isPending} />
    </li>
  );
}

function AnalysisBody({ a }: { a: MktCompetitorAnalysisDTO }) {
  return (
    <div className="flex flex-col gap-3" data-testid="competitor-analysis">
      <p className="text-xs text-fg-subtle">Pesquisa de {dtt(a.finishedAt ?? a.createdAt)}</p>
      {a.status === "failed" && <InlineAlert>{a.error ?? "A pesquisa falhou."}</InlineAlert>}
      <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Páginas lidas">
        {a.pages.map((p) => <li key={p.id}><Badge tone={p.ok ? "success" : "neutral"}>{p.id}</Badge> <span className="text-fg-muted">{p.title ?? p.url}</span>{p.error ? <span className="text-danger"> — {p.error}</span> : null}</li>)}
      </ul>
      {a.data && (
        <>
          <Markdown>{a.data.summary}</Markdown>
          {a.data.downgraded > 0 && <p className="text-xs text-warning">{a.data.downgraded} afirmação(ões) marcadas como verificadas pela IA não tinham o trecho nas páginas e foram rebaixadas para hipótese.</p>}
          {MKT_COMPETITOR_CATEGORIES.map((cat) => {
            const items = a.data!.items.filter((i) => i.category === cat);
            if (!items.length) return null;
            return (
              <div key={cat}>
                <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{MKT_COMPETITOR_CATEGORY_LABEL[cat]}</p>
                <ul className="mt-1 flex flex-col gap-1.5 text-sm">
                  {items.map((i, n) => (
                    <li key={n} className="flex flex-wrap items-start gap-2" data-kind={i.kind}>
                      <KindBadge kind={i.kind} />
                      <span className="min-w-0 flex-1">{i.statement}{i.kind === "verificado" && i.quote && <span className="block text-xs text-fg-subtle">“{i.quote}” — <a href={i.sourceUrl ?? "#"} target="_blank" rel="noreferrer noopener" className="hover:text-fg">{i.sourceUrl}</a></span>}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
