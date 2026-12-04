"use client";
import { useEffect, useState } from "react";
import type { MktCampaignContent, MktCampaignDTO } from "@seo-master/contracts";
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, IconButton, InlineAlert, Input, LoadingState, Spinner, Textarea, errorMessage } from "@seo-master/ui";
import { Megaphone, Plus, Trash2 } from "@seo-master/ui/icons";
import { dt, dtt, mktApi, nf, pollList, pollOne, useMkt, useMktMutation } from "./api";
import { Section, Sel } from "./parts";

const STATUS: Record<MktCampaignDTO["status"], string> = { draft: "Rascunho", ready: "Pronta", active: "Em andamento", finished: "Encerrada", archived: "Arquivada" };

/** Listas da campanha e seus campos (editor estruturado). */
const LISTS: { key: keyof MktCampaignContent; label: string; fields: { key: string; label: string; long?: boolean }[] }[] = [
  { key: "adCopies", label: "Textos de anúncio", fields: [{ key: "headline", label: "Título" }, { key: "body", label: "Texto", long: true }, { key: "cta", label: "Chamada" }] },
  { key: "videoIdeas", label: "Ideias de vídeo", fields: [{ key: "title", label: "Título" }, { key: "description", label: "Descrição", long: true }] },
  { key: "scripts", label: "Roteiros", fields: [{ key: "title", label: "Título" }, { key: "script", label: "Roteiro", long: true }] },
  { key: "socialPosts", label: "Posts para redes sociais", fields: [{ key: "network", label: "Rede" }, { key: "text", label: "Texto", long: true }] },
  { key: "emails", label: "E-mails", fields: [{ key: "subject", label: "Assunto" }, { key: "body", label: "Corpo", long: true }] },
  { key: "calendar", label: "Calendário de publicação", fields: [{ key: "when", label: "Quando" }, { key: "channel", label: "Canal" }, { key: "action", label: "Ação" }] },
  { key: "kpis", label: "Indicadores de acompanhamento", fields: [{ key: "name", label: "Indicador" }, { key: "target", label: "Meta" }, { key: "measurement", label: "Como medir", long: true }] },
];
const TEXTS: { key: "objective" | "audience" | "communicationStrategy" | "valueProposition"; label: string }[] = [
  { key: "objective", label: "Objetivo" }, { key: "audience", label: "Público-alvo" }, { key: "communicationStrategy", label: "Estratégia de comunicação" }, { key: "valueProposition", label: "Proposta de valor" },
];

export function Campaigns({ canEdit }: { canEdit: boolean }) {
  const list = useMkt(["campaigns"], mktApi.campaigns, { poll: pollList });
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  if (open) return <CampaignView id={open} canEdit={canEdit} onBack={() => setOpen(null)} />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-fg-muted">Campanhas com objetivo, público, mensagens, roteiros, posts, e-mails, calendário e indicadores. Enviar ou publicar exige uma integração funcionando e sua aprovação.</p>
        {canEdit && <Button leftIcon={<Plus size={16} />} onClick={() => setCreating(true)}>Nova campanha</Button>}
      </div>
      {list.isLoading && <LoadingState />}
      {list.data?.length === 0 && <EmptyState icon={<Megaphone size={22} />} title="Nenhuma campanha ainda" description="Descreva o objetivo e o Marketing AI monta a campanha com base nos dados e no perfil do negócio." />}
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Campanhas">
        {(list.data ?? []).map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => setOpen(c.id)} className="flex w-full flex-col gap-1 rounded-lg border border-line bg-ink-850 p-3 text-left hover:bg-ink-800" data-testid="campaign-card">
              <div className="flex items-center gap-2"><p className="min-w-0 flex-1 truncate font-medium">{c.name}</p>{c.generating ? <Spinner size={12} /> : <Badge tone="outline">{STATUS[c.status]}</Badge>}</div>
              <p className="line-clamp-2 text-xs text-fg-muted">{c.objective}</p>
              <p className="text-[11px] text-fg-subtle">Versão {c.currentVersion || "—"} · {c.results.length} resultado(s) · atualizada {dtt(c.updatedAt)}</p>
            </button>
          </li>
        ))}
      </ul>
      {creating && <NewCampaign onClose={() => setCreating(false)} onCreated={(id) => (setCreating(false), setOpen(id))} />}
    </div>
  );
}

function NewCampaign({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState({ name: "", objective: "", audience: "", channels: "", generate: true });
  const create = useMktMutation(() => mktApi.createCampaign(f), (r) => onCreated(r.id));
  return (
    <Dialog open onClose={onClose} title="Nova campanha" footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button onClick={() => create.mutate(undefined)} loading={create.isPending} disabled={f.name.trim().length < 2 || f.objective.trim().length < 5}>Criar</Button></>}>
      <div className="flex flex-col gap-3">
        <Field id="c-name" label="Nome"><Input id="c-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={160} /></Field>
        <Field id="c-obj" label="Objetivo"><Textarea id="c-obj" rows={3} value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} /></Field>
        <Field id="c-aud" label="Público (opcional)"><Input id="c-aud" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} /></Field>
        <Field id="c-ch" label="Canais (opcional)" hint="Ex.: Instagram, YouTube, e-mail"><Input id="c-ch" value={f.channels} onChange={(e) => setF({ ...f, channels: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.generate} onChange={(e) => setF({ ...f, generate: e.target.checked })} />Gerar o conteúdo com o Marketing AI agora</label>
        {create.error && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

const empty = (): MktCampaignContent => ({ objective: "", audience: "", communicationStrategy: "", valueProposition: "", adCopies: [], videoIdeas: [], scripts: [], socialPosts: [], emails: [], calendar: [], kpis: [] });

function CampaignView({ id, canEdit, onBack }: { id: string; canEdit: boolean; onBack: () => void }) {
  const q = useMkt(["campaign", id], () => mktApi.campaign(id), { poll: pollOne });
  const [edit, setEdit] = useState<MktCampaignContent | null>(null);
  const [note, setNote] = useState("");
  const [revise, setRevise] = useState("");
  const [launch, setLaunch] = useState<{ kind: "send_campaign" | "publish_content"; details: string } | null>(null);
  const save = useMktMutation(() => mktApi.saveVersion(id, edit!, note), () => (setEdit(null), setNote("")));
  const doRevise = useMktMutation(() => mktApi.reviseCampaign(id, revise), () => setRevise(""));
  const restore = useMktMutation((v: number) => mktApi.restoreVersion(id, v));
  const status = useMktMutation((s: MktCampaignDTO["status"]) => mktApi.updateCampaign(id, { status: s }));
  const ask = useMktMutation(() => mktApi.launch(id, launch!.kind, launch!.details), () => setLaunch(null));
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState title="Campanha não encontrada" description={errorMessage(q.error)} onRetry={onBack} />;
  const c = q.data!;
  const content = edit ?? c.content;
  const err = save.error ?? doRevise.error ?? restore.error ?? status.error;
  return (
    <div className="flex flex-col gap-5" data-testid="campaign">
      <button type="button" onClick={onBack} className="self-start text-xs text-fg-subtle hover:text-fg">← Campanhas</button>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold">{c.name}</h2>
        <Badge tone="outline">Versão {c.currentVersion || "—"}</Badge>
        {c.pendingActions > 0 && <Badge tone="warning">{c.pendingActions} pedido(s) aguardando aprovação</Badge>}
        <div className="ml-auto w-40">
          <Sel aria-label="Situação da campanha" value={c.status} disabled={!canEdit} onChange={(e) => status.mutate(e.target.value as MktCampaignDTO["status"])}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Sel>
        </div>
      </div>
      {c.generating && <div className="flex items-center gap-2 text-sm text-fg-muted"><Spinner size={14} /> O Marketing AI está escrevendo a campanha…</div>}
      {c.error && !c.generating && <InlineAlert>{c.error}</InlineAlert>}
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      {!content && !c.generating && canEdit && <Button variant="secondary" className="self-start" onClick={() => setEdit(empty())}>Escrever manualmente</Button>}
      {content && (
        <Card padding="md" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">Conteúdo</p>
            {canEdit && !edit && <Button size="sm" variant="secondary" className="ml-auto" onClick={() => setEdit(structuredClone(c.content ?? empty()))}>Editar</Button>}
            {edit && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Input aria-label="Nota da versão" placeholder="Nota da versão (opcional)" className="h-9 w-56" value={note} onChange={(e) => setNote(e.target.value)} />
                <Button size="sm" onClick={() => save.mutate(undefined)} loading={save.isPending}>Salvar nova versão</Button>
                <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button>
              </div>
            )}
          </div>
          {TEXTS.map((t) => (
            <div key={t.key}>
              <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{t.label}</p>
              {edit ? <Textarea aria-label={t.label} rows={2} value={edit[t.key]} onChange={(e) => setEdit({ ...edit, [t.key]: e.target.value })} /> : <p className="whitespace-pre-wrap text-sm">{content[t.key] || "—"}</p>}
            </div>
          ))}
          {LISTS.map((l) => <ListBlock key={l.key} def={l} items={(content[l.key] as Record<string, string>[]) ?? []} editing={!!edit} onChange={(items) => edit && setEdit({ ...edit, [l.key]: items })} />)}
        </Card>
      )}
      {canEdit && c.content && !c.generating && (
        <Card padding="md" className="flex flex-col gap-2">
          <p className="font-medium">Revisar com o Marketing AI</p>
          <Textarea aria-label="Instruções de revisão" rows={2} placeholder="Ex.: deixe o tom mais direto e acrescente um e-mail de reengajamento" value={revise} onChange={(e) => setRevise(e.target.value)} />
          <Button size="sm" className="self-start" onClick={() => doRevise.mutate(undefined)} loading={doRevise.isPending} disabled={revise.trim().length < 3}>Gerar nova versão</Button>
        </Card>
      )}
      <Section title="Versões">
        <ul className="flex flex-col gap-1 text-sm" aria-label="Versões">
          {c.versions.map((v) => (
            <li key={v.version} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5">
              <span className="font-medium">v{v.version}</span>
              <Badge tone="outline">{v.source === "ai" ? "Marketing AI" : "Manual"}</Badge>
              <span className="min-w-0 flex-1 text-xs text-fg-muted">{v.note ?? ""}</span>
              <span className="text-xs text-fg-subtle">{v.createdBy ?? ""} · {dtt(v.createdAt)}</span>
              {canEdit && v.version !== c.currentVersion && <Button size="sm" variant="ghost" onClick={() => restore.mutate(v.version)}>Restaurar</Button>}
              {v.version === c.currentVersion && <Badge tone="success">Atual</Badge>}
            </li>
          ))}
          {c.versions.length === 0 && <li className="text-fg-subtle">Nenhuma versão ainda.</li>}
        </ul>
      </Section>
      <Results c={c} canEdit={canEdit} />
      {canEdit && (
        <Section title="Enviar ou publicar">
          <p className="text-xs text-fg-subtle">Não há integração de envio de e-mail ou publicação em redes configurada no SEO Master. O pedido fica registrado para sua aprovação; a execução é feita fora da plataforma.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => setLaunch({ kind: "send_campaign", details: "" })} disabled={!c.content}>Pedir envio da campanha</Button>
            <Button size="sm" variant="secondary" onClick={() => setLaunch({ kind: "publish_content", details: "" })} disabled={!c.content}>Pedir publicação de conteúdo</Button>
          </div>
        </Section>
      )}
      {launch && (
        <Dialog open onClose={() => setLaunch(null)} title={launch.kind === "send_campaign" ? "Pedir envio da campanha" : "Pedir publicação de conteúdo"} footer={<><Button variant="ghost" onClick={() => setLaunch(null)}>Cancelar</Button><Button onClick={() => ask.mutate(undefined)} loading={ask.isPending} disabled={launch.details.trim().length < 3}>Registrar pedido</Button></>}>
          <Field id="l-d" label="O que exatamente será feito" hint="Público, canal, data, peças"><Textarea id="l-d" rows={4} value={launch.details} onChange={(e) => setLaunch({ ...launch, details: e.target.value })} /></Field>
          {ask.error && <InlineAlert className="mt-2">{errorMessage(ask.error)}</InlineAlert>}
        </Dialog>
      )}
    </div>
  );
}

function ListBlock({ def, items, editing, onChange }: { def: (typeof LISTS)[number]; items: Record<string, string>[]; editing: boolean; onChange: (items: Record<string, string>[]) => void }) {
  if (!editing && !items.length) return null;
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{def.label}</p>
      <ul className="mt-1 flex flex-col gap-2">
        {items.map((it, i) => (
          <li key={i} className="rounded-md border border-line p-2 text-sm">
            {editing ? (
              <div className="flex flex-col gap-1.5">
                {def.fields.map((f) => f.long
                  ? <Textarea key={f.key} aria-label={`${def.label} ${i + 1}: ${f.label}`} rows={3} placeholder={f.label} value={it[f.key] ?? ""} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, [f.key]: e.target.value } : x)))} />
                  : <Input key={f.key} aria-label={`${def.label} ${i + 1}: ${f.label}`} placeholder={f.label} value={it[f.key] ?? ""} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, [f.key]: e.target.value } : x)))} />)}
                <IconButton size="icon-sm" label={`Remover item ${i + 1} de ${def.label}`} icon={<Trash2 size={12} />} onClick={() => onChange(items.filter((_, j) => j !== i))} />
              </div>
            ) : (
              def.fields.map((f) => <p key={f.key} className="whitespace-pre-wrap"><span className="text-fg-subtle">{f.label}: </span>{it[f.key]}</p>)
            )}
          </li>
        ))}
      </ul>
      {editing && <Button size="sm" variant="ghost" className="mt-1" onClick={() => onChange([...items, Object.fromEntries(def.fields.map((f) => [f.key, ""]))])}>Adicionar</Button>}
    </div>
  );
}

function Results({ c, canEdit }: { c: MktCampaignDTO; canEdit: boolean }) {
  const today = new Date().toISOString().slice(0, 10);
  const [r, setR] = useState({ date: today, metric: "", value: "", source: "", note: "" });
  useEffect(() => setR((x) => ({ ...x, date: today })), [today]);
  const add = useMktMutation(() => mktApi.addResult(c.id, { ...r, value: Number(r.value) }), () => setR({ date: today, metric: "", value: "", source: "", note: "" }));
  const del = useMktMutation((rid: string) => mktApi.removeResult(c.id, rid));
  const valid = r.metric.trim().length >= 2 && r.source.trim().length >= 2 && r.value.trim() !== "" && Number.isFinite(Number(r.value));
  return (
    <Section title="Resultados">
      <p className="text-xs text-fg-subtle">Sem integração com plataformas de anúncios ou e-mail, os resultados são registrados por você, com a fonte de onde vieram.</p>
      <table className="w-full text-left text-sm" aria-label="Resultados da campanha">
        <thead className="text-xs text-fg-subtle"><tr><th className="py-1">Data</th><th>Indicador</th><th>Valor</th><th>Fonte</th><th /></tr></thead>
        <tbody>
          {c.results.map((x) => (
            <tr key={x.id} className="border-t border-line">
              <td className="py-1">{dt(x.date)}</td><td>{x.metric}</td><td className="tabular-nums">{nf(x.value, 2)}</td><td className="text-xs text-fg-muted">{x.source}{x.note ? ` · ${x.note}` : ""}</td>
              <td>{canEdit && <IconButton size="icon-sm" label={`Remover resultado ${x.metric}`} icon={<Trash2 size={12} />} onClick={() => del.mutate(x.id)} />}</td>
            </tr>
          ))}
          {c.results.length === 0 && <tr><td colSpan={5} className="py-2 text-fg-subtle">Nenhum resultado registrado.</td></tr>}
        </tbody>
      </table>
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2" data-testid="add-result">
          <Input type="date" aria-label="Data do resultado" className="h-9 w-40" value={r.date} onChange={(e) => setR({ ...r, date: e.target.value })} />
          <Input aria-label="Indicador" placeholder="Indicador (ex.: Cadastros)" className="h-9 w-48" value={r.metric} onChange={(e) => setR({ ...r, metric: e.target.value })} />
          <Input aria-label="Valor" placeholder="Valor" inputMode="decimal" className="h-9 w-28" value={r.value} onChange={(e) => setR({ ...r, value: e.target.value.replace(",", ".") })} />
          <Input aria-label="Fonte" placeholder="Fonte (ex.: painel do Meta Ads)" className="h-9 w-60" value={r.source} onChange={(e) => setR({ ...r, source: e.target.value })} />
          <Button size="sm" onClick={() => add.mutate(undefined)} loading={add.isPending} disabled={!valid}>Registrar resultado</Button>
        </div>
      )}
      {(add.error || del.error) && <InlineAlert>{errorMessage(add.error ?? del.error)}</InlineAlert>}
    </Section>
  );
}
