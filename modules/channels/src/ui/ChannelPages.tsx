"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ActionMenu, Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, Markdown, TabPanel, Tabs, cn, errorMessage } from "@seo-master/ui";
import { Archive, ArchiveRestore, Download, FolderKanban, Plus, Radio, RotateCw, Sparkles, Trash2 } from "@seo-master/ui/icons";
import type { ChannelDetailDTO, ChannelSummaryDTO } from "@seo-master/contracts";
import { chApi, useChMutation, useChannel, useChannels, useEvents, useManualText, useYtStatus } from "./api";
import { AssetsPanel, ManualStep, STEPS } from "./ArchitectWizard";
import { ChannelSwatches, ManualSectionView, type LinkComp } from "./shared";

const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const STATUS: Record<string, string> = { draft: "Em construção", active: "Ativo", archived: "Arquivado" };
const stepLabel = (stage: string) => STEPS.find((s) => s.id === (stage === "analysis" ? "positioning" : stage))?.label ?? stage;

function StartDialog({ mode, open, onClose, onStarted }: { mode: "create" | "reformulate"; open: boolean; onClose: () => void; onStarted: (channelId: string, sessionId: string) => void }) {
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const start = useChMutation(() => chApi.start({ mode, name: name.trim(), handle: handle.trim() || null }));
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={mode === "create" ? "Criar canal" : "Reformular canal"}
      description={mode === "create" ? "O nome pode ficar em branco — o Channel Architect ajuda a escolher." : "Cadastre o canal existente; na próxima etapa você informa (ou busca) os dados atuais."}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={start.isPending} disabled={mode === "reformulate" && !name.trim() && !handle.trim()} onClick={() => start.mutate(undefined, { onSuccess: (s) => onStarted(s.channelId, s.id) })}>{mode === "create" ? "Iniciar entrevista" : "Iniciar reformulação"}</Button></>}
    >
      <div className="flex flex-col gap-3">
        <Field id="st-name" label={mode === "create" ? "Nome desejado (opcional)" : "Nome do canal"}><Input id="st-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
        {mode === "reformulate" && <Field id="st-handle" label="@ do canal ou endereço (opcional)"><Input id="st-handle" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@seucanal" /></Field>}
        {start.isError && <InlineAlert>{errorMessage(start.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

function ChannelCard({ c, onOpen }: { c: ChannelSummaryDTO; onOpen: () => void }) {
  return (
    <Card variant="interactive" padding="md" role="link" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()} className="flex flex-col gap-2" data-testid="channel-card">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full border border-line bg-ink-800">
          {c.profileFileId ? <img src={chApi.fileUrl(c.id, c.profileFileId)} alt="" className="size-full object-cover" /> : <Radio size={18} className="text-fg-subtle" />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium">{c.name}</h3>
          <p className="truncate text-xs text-fg-subtle">{c.handle ?? "sem @"}{c.niche ? ` · ${c.niche}` : ""}</p>
        </div>
        <Badge tone={c.status === "active" ? "success" : c.status === "draft" ? "warning" : "neutral"}>{STATUS[c.status]}</Badge>
      </div>
      {c.description && <p className="line-clamp-2 text-sm text-fg-muted">{c.description}</p>}
      <ChannelSwatches palette={c.palette} size={14} />
      <p className="text-xs text-fg-subtle">
        {c.currentVersion ? `Manual v${c.currentVersion}` : "Sem manual aprovado"}{c.hasDraft ? " · proposta em revisão" : ""}{c.activeSession ? ` · ${c.activeSession.mode === "create" ? "criação" : "reformulação"} em andamento (${stepLabel(c.activeSession.stage)})` : ""} · {c.projects} projeto(s)
      </p>
    </Card>
  );
}

/** Channel Architect: canais do usuário, criação e reformulação. */
export function ChannelsHome({ onNavigate }: { onNavigate: (h: string) => void }) {
  const [archived, setArchived] = useState(false);
  const list = useChannels(archived);
  const yt = useYtStatus();
  const [dialog, setDialog] = useState<null | "create" | "reformulate">(null);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Channel Architect</h1>
          <p className="mt-1 max-w-2xl text-sm text-fg-muted">Construa um canal do zero ou reformule um canal existente: entrevista inteligente, posicionamento, identidade visual, estratégia, diretrizes de roteiro e o Manual de Identidade do Canal.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" leftIcon={<RotateCw size={15} />} onClick={() => setDialog("reformulate")}>Reformular canal</Button>
          <Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => setDialog("create")}>Criar canal</Button>
        </div>
      </div>
      {yt.data && <p className="mt-3 text-xs text-fg-subtle">{yt.data.note}</p>}
      <div className="mt-5 flex items-center gap-3">
        <button type="button" className={cn("text-sm", !archived ? "text-fg" : "text-fg-subtle hover:text-fg")} onClick={() => setArchived(false)}>Canais</button>
        <button type="button" className={cn("text-sm", archived ? "text-fg" : "text-fg-subtle hover:text-fg")} onClick={() => setArchived(true)}>Arquivados</button>
      </div>
      <div className="mt-3">
        {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState description={errorMessage(list.error)} onRetry={() => void list.refetch()} /> : list.data!.length === 0 ? (
          <EmptyState icon={<Radio size={20} />} title={archived ? "Nenhum canal arquivado" : "Nenhum canal ainda"} description="Comece pela entrevista: em poucos minutos você tem o posicionamento e o caminho do canal." action={!archived && <Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => setDialog("create")}>Criar canal</Button>} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{list.data!.map((c) => <ChannelCard key={c.id} c={c} onOpen={() => onNavigate(`/canais/${c.id}`)} />)}</div>
        )}
      </div>
      {dialog && <StartDialog mode={dialog} open onClose={() => setDialog(null)} onStarted={(cid, sid) => onNavigate(`/canais/${cid}/arquiteto?s=${sid}`)} />}
    </div>
  );
}

/* ---------------- Visão do canal ---------------- */

export type ChannelTab = "visao" | "manual" | "visual" | "estrategia" | "comunicacao" | "agentes" | "projetos" | "versoes" | "historico";
const TABS: { id: ChannelTab; label: string }[] = [
  { id: "visao", label: "Visão geral" }, { id: "manual", label: "Manual" }, { id: "visual", label: "Identidade visual" }, { id: "estrategia", label: "Estratégia" },
  { id: "comunicacao", label: "Comunicação" }, { id: "agentes", label: "Agentes e equipes" }, { id: "projetos", label: "Projetos" }, { id: "versoes", label: "Versões" }, { id: "historico", label: "Histórico" },
];
export const CHANNEL_TABS = TABS.map((t) => t.id);

export function ChannelPage({ channelId, tab, Link, onNavigate }: { channelId: string; tab: ChannelTab; Link: LinkComp; onNavigate: (h: string) => void }) {
  const ch = useChannel(channelId);
  const all = useChannels();
  const start = useChMutation((mode: "create" | "reformulate") => chApi.start({ mode, channelId }));
  const arch = useChMutation((a: boolean) => chApi.archive(channelId, a));
  const [del, setDel] = useState(false);
  const [typed, setTyped] = useState("");
  const remove = useChMutation(() => chApi.remove(channelId, typed));
  useEffect(() => {
    void document.getElementById(`tab-${tab}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);
  if (ch.isLoading) return <LoadingState label="Carregando canal…" />;
  if (ch.isError) return <div className="p-8"><ErrorState title="Canal não encontrado" description={errorMessage(ch.error)} onRetry={() => onNavigate("/canais")} /></div>;
  const c = ch.data!;
  const m = c.approved?.manual ?? c.draft?.manual ?? null;
  const go = (t: ChannelTab) => onNavigate(`/canais/${channelId}?tab=${t}`);
  const startOr = (mode: "create" | "reformulate") => (c.activeSession ? onNavigate(`/canais/${c.id}/arquiteto?s=${c.activeSession.id}`) : start.mutate(mode, { onSuccess: (s) => onNavigate(`/canais/${c.id}/arquiteto?s=${s.id}`) }));
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line px-4 pt-4 sm:px-8">
        <div className="mx-auto w-full max-w-6xl">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link href="/canais" className="text-fg-subtle hover:text-fg">← Canais</Link>
            {(all.data?.length ?? 0) > 1 && (
              <select aria-label="Trocar de canal" value={c.id} onChange={(e) => onNavigate(`/canais/${e.target.value}?tab=${tab}`)} className="ml-auto h-8 rounded-md border border-line bg-ink-850 px-2 text-xs text-fg">
                {all.data!.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-start gap-3">
            <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-full border border-line bg-ink-800">
              {c.profileFileId ? <img src={chApi.fileUrl(c.id, c.profileFileId)} alt="Foto de perfil" className="size-full object-cover" /> : <Radio size={20} className="text-fg-subtle" />}
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-2xl font-semibold tracking-tight">{c.name}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                <Badge tone={c.status === "active" ? "success" : c.status === "draft" ? "warning" : "neutral"}>{STATUS[c.status]}</Badge>
                {c.handle && <span className="text-fg-subtle">{c.handle}</span>}
                {c.niche && <span className="text-fg-subtle">· {c.niche}</span>}
                {c.approved && <Badge tone="outline">Manual v{c.approved.version}</Badge>}
                {c.draft && <Badge tone="warning">Proposta v{c.draft.version} em revisão</Badge>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {c.activeSession ? (
                <Button variant="primary" size="sm" leftIcon={<Sparkles size={14} />} onClick={() => onNavigate(`/canais/${c.id}/arquiteto?s=${c.activeSession!.id}`)}>Continuar {c.activeSession.mode === "create" ? "criação" : "reformulação"}</Button>
              ) : !c.approved ? (
                <Button variant="primary" size="sm" leftIcon={<Sparkles size={14} />} loading={start.isPending} onClick={() => startOr("create")}>Construir identidade</Button>
              ) : (
                <Button variant="secondary" size="sm" leftIcon={<RotateCw size={14} />} loading={start.isPending} onClick={() => startOr("reformulate")}>Reformular canal</Button>
              )}
              <ActionMenu
                label="Ações do canal"
                items={[
                  ...(c.approved || c.draft ? [{ label: "Exportar manual (.md)", icon: <Download size={15} />, onSelect: () => window.location.assign(chApi.manualUrl(c.id)) }] : []),
                  c.status === "archived" ? { label: "Restaurar", icon: <ArchiveRestore size={15} />, onSelect: () => arch.mutate(false) } : { label: "Arquivar", icon: <Archive size={15} />, onSelect: () => arch.mutate(true) },
                  { label: "Excluir…", icon: <Trash2 size={15} />, danger: true, onSelect: () => setDel(true) },
                ]}
              />
            </div>
          </div>
          {(start.error ?? arch.error) && <InlineAlert className="mt-2">{errorMessage(start.error ?? arch.error)}</InlineAlert>}
          <Tabs className="mt-3 px-0" items={TABS} value={tab} onChange={(id) => go(id as ChannelTab)} />
        </div>
      </header>
      <TabPanel id={tab} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8">
          {c.status === "archived" && <InlineAlert tone="warning" className="mb-4">Canal arquivado: as diretrizes não são enviadas aos agentes.</InlineAlert>}
          {tab === "visao" && <Overview c={c} go={go} Link={Link} />}
          {tab === "manual" && <ManualStep c={c} />}
          {tab === "visual" && (m?.visual ? <div className="flex flex-col gap-4"><ManualSectionView manual={m} section="visual" /><AssetsPanel c={c} /></div> : <Pending what="a identidade visual" />)}
          {tab === "estrategia" && (m?.strategy ? <ManualSectionView manual={m} section="strategy" /> : <Pending what="a estratégia de conteúdo" />)}
          {tab === "comunicacao" && (m?.communication ? <ManualSectionView manual={m} section="communication" /> : <Pending what="as diretrizes de comunicação" />)}
          {tab === "agentes" && <AgentsTab c={c} Link={Link} />}
          {tab === "projetos" && <ProjectsTab c={c} Link={Link} />}
          {tab === "versoes" && <VersionsTab c={c} />}
          {tab === "historico" && <HistoryTab c={c} />}
        </div>
      </TabPanel>
      <Dialog open={del} onClose={() => setDel(false)} title="Excluir canal definitivamente?" description={`Manual, versões, peças e histórico do canal são apagados; projetos vinculados continuam (sem canal). Digite “${c.name}” para confirmar.`} footer={<><Button variant="ghost" onClick={() => setDel(false)}>Cancelar</Button><Button variant="danger" disabled={typed !== c.name} loading={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: () => onNavigate("/canais") })}>Excluir</Button></>}>
        <Field id="del-name" label="Nome do canal"><Input id="del-name" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
        {remove.isError && <InlineAlert className="mt-3">{errorMessage(remove.error)}</InlineAlert>}
      </Dialog>
    </div>
  );
}

const Pending = ({ what }: { what: string }) => <EmptyState icon={<Sparkles size={20} />} title="Ainda não definido" description={`Use o Channel Architect para construir ${what} deste canal.`} />;

function Overview({ c, go, Link }: { c: ChannelDetailDTO; go: (t: ChannelTab) => void; Link: LinkComp }) {
  const m = c.approved?.manual ?? c.draft?.manual;
  const i = m?.identity;
  return (
    <div className="flex flex-col gap-4">
      {!c.approved && <InlineAlert tone="warning">{c.draft ? `Há uma proposta (v${c.draft.version}) aguardando sua aprovação — ela ainda não vale para os agentes.` : "Este canal ainda não tem Manual de Identidade aprovado."}</InlineAlert>}
      {i ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card padding="md" className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">Identidade</h2>
            <p className="text-sm text-fg-muted">{i.description}</p>
            <p className="text-sm"><span className="text-fg-subtle">Proposta de valor:</span> {i.valueProposition}</p>
            <p className="text-sm"><span className="text-fg-subtle">Posicionamento:</span> {i.positioning}</p>
            <p className="text-sm"><span className="text-fg-subtle">Público:</span> {i.audience.primary} ({i.audience.ageRange})</p>
            <p className="text-sm"><span className="text-fg-subtle">Tom:</span> {i.tone}</p>
          </Card>
          <Card padding="md" className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">Pilares de conteúdo</h2>
            <ul className="flex flex-col gap-1 text-sm">{m!.contentPillars.map((p) => <li key={p.name}><span className="font-medium">{p.name}</span> <span className="text-fg-muted">— {p.description}</span></li>)}</ul>
            {m!.visual && <><h2 className="mt-2 text-sm font-medium">Paleta</h2><ChannelSwatches palette={m!.visual.palette.map((p) => p.hex)} size={22} /></>}
          </Card>
          <Card padding="md" className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">Estratégia</h2>
            {m!.strategy ? <><p className="text-sm text-fg-muted">{m!.strategy.frequency}</p><p className="text-sm">Séries: {m!.strategy.series.map((s) => s.name).join(", ") || "—"}</p><Button variant="ghost" size="sm" className="self-start" onClick={() => go("estrategia")}>Ver estratégia</Button></> : <p className="text-sm text-fg-subtle">Ainda não definida.</p>}
          </Card>
          <Card padding="md" className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">Projetos e agentes</h2>
            <p className="text-sm text-fg-muted">{c.linkedProjects.length} projeto(s) vinculado(s) · {c.agents.length} agente(s) e {c.teams.length} equipe(s) autorizados a consultar as diretrizes.</p>
            <ul className="flex flex-col gap-1 text-sm">{c.linkedProjects.slice(0, 4).map((p) => <li key={p.id}><Link href={`/projetos/${p.id}`} className="hover:underline">{p.name}</Link></li>)}</ul>
            <Button variant="ghost" size="sm" className="self-start" onClick={() => go("projetos")}>Gerenciar projetos</Button>
          </Card>
        </div>
      ) : (
        <Pending what="a identidade" />
      )}
      {c.assets.some((a) => a.status === "approved") && (
        <Card padding="md">
          <h2 className="text-sm font-medium">Peças aprovadas</h2>
          <div className="mt-2 flex flex-wrap gap-3">{c.assets.filter((a) => a.status === "approved").map((a) => <img key={a.id} src={chApi.fileUrl(c.id, a.fileId)} alt={a.kind} className={cn("h-24 rounded-md border border-line object-contain", a.kind === "profile" && "w-24 rounded-full object-cover")} />)}</div>
        </Card>
      )}
    </div>
  );
}

function AgentsTab({ c, Link }: { c: ChannelDetailDTO; Link: LinkComp }) {
  const hires = useQuery({ queryKey: ["agents", "hires"], queryFn: chApi.hires });
  const teams = useQuery({ queryKey: ["teams", "list-for-channel"], queryFn: chApi.teams });
  const add = useChMutation((h: string) => chApi.authorize(c.id, h));
  const rm = useChMutation((h: string) => chApi.deauthorize(c.id, h));
  const at = useChMutation((t: string) => chApi.attachTeam(c.id, t));
  const dt = useChMutation((t: string) => chApi.detachTeam(c.id, t));
  const authorized = new Set(c.agents.map((a) => a.hireId));
  const err = add.error ?? rm.error ?? at.error ?? dt.error;
  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-3xl text-sm text-fg-muted">Agentes e equipes autorizados recebem as diretrizes aprovadas do canal (tom, estrutura dos vídeos, títulos, thumbnails, chamadas para ação) pelo Agent Core, em todos os projetos vinculados ao canal — no Sigma, nas tarefas, nos chats dos projetos e no Shorts Architect. O Sigma sempre as recebe.</p>
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      <section>
        <h2 className="mb-2 text-sm font-medium">Agentes</h2>
        <ul className="grid gap-2 sm:grid-cols-2" aria-label="Agentes do canal">
          {(hires.data ?? []).filter((h) => h.status === "active").map((h) => (
            <li key={h.hireId}>
              <Card padding="md" className="flex items-center gap-3">
                <div className="min-w-0 flex-1"><p className="font-medium">{h.agent.name}</p><p className="truncate text-xs text-fg-subtle">{h.agent.role}</p></div>
                {authorized.has(h.hireId) ? <Button size="sm" variant="ghost" onClick={() => rm.mutate(h.hireId)}>Remover</Button> : <Button size="sm" variant="secondary" onClick={() => add.mutate(h.hireId)}>Autorizar</Button>}
              </Card>
            </li>
          ))}
        </ul>
        {hires.data?.length === 0 && <p className="text-sm text-fg-subtle">Nenhum agente contratado. <Link href="/agentes/marketplace" className="underline-offset-2 hover:underline">Ir ao Marketplace</Link></p>}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-medium">Equipes</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {(teams.data ?? []).filter((t) => t.status !== "archived").map((t) => {
            const on = c.teams.some((x) => x.id === t.id);
            return (
              <li key={t.id}>
                <Card padding="md" className="flex items-center gap-3">
                  <p className="min-w-0 flex-1 font-medium">{t.name}{on && <span className="block truncate text-xs font-normal text-fg-subtle">{c.teams.find((x) => x.id === t.id)?.members.join(", ")}</span>}</p>
                  {on ? <Button size="sm" variant="ghost" onClick={() => dt.mutate(t.id)}>Desassociar</Button> : <Button size="sm" variant="secondary" onClick={() => at.mutate(t.id)}>Associar</Button>}
                </Card>
              </li>
            );
          })}
        </ul>
        {teams.data?.length === 0 && <p className="text-sm text-fg-subtle">Nenhuma equipe. <Link href="/equipes/nova" className="underline-offset-2 hover:underline">Criar equipe</Link></p>}
      </section>
    </div>
  );
}

function ProjectsTab({ c, Link }: { c: ChannelDetailDTO; Link: LinkComp }) {
  const projects = useQuery({ queryKey: ["workspace", "projects", "for-channel"], queryFn: chApi.projects });
  const link = useChMutation((p: { id: string; linked: boolean }) => chApi.linkProject(c.id, p.id, p.linked));
  const create = useChMutation((name: string) => chApi.createProject({ name, channelId: c.id, description: `Projeto do canal ${c.name}.` }));
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const free = (projects.data ?? []).filter((p) => p.channel?.id !== c.id);
  return (
    <div className="flex flex-col gap-5">
      <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Projetos do canal">
        {c.linkedProjects.map((p) => (
          <li key={p.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
            <FolderKanban size={15} className="text-fg-subtle" />
            <Link href={`/projetos/${p.id}`} className="min-w-0 flex-1 truncate hover:underline">{p.name}</Link>
            <span className="text-xs text-fg-subtle">{fmt(p.updatedAt)}</span>
            <Button size="sm" variant="ghost" onClick={() => link.mutate({ id: p.id, linked: false })}>Desvincular</Button>
          </li>
        ))}
        {c.linkedProjects.length === 0 && <li className="px-3 py-4 text-sm text-fg-subtle">Nenhum projeto vinculado.</li>}
      </ul>
      <div className="grid gap-3 md:grid-cols-2">
        <Card padding="md" className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Vincular projeto existente</h3>
          <select aria-label="Projeto para vincular" value={pick} onChange={(e) => setPick(e.target.value)} className="h-10 rounded-md border border-line-strong bg-ink-850 px-3 text-sm">
            <option value="">Escolha…</option>
            {free.map((p) => <option key={p.id} value={p.id}>{p.name}{p.channel ? ` (em ${p.channel.name})` : ""}</option>)}
          </select>
          <Button size="sm" variant="secondary" className="self-start" disabled={!pick} loading={link.isPending} onClick={() => link.mutate({ id: pick, linked: true }, { onSuccess: () => setPick("") })}>Vincular</Button>
        </Card>
        <Card padding="md" className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Novo projeto para este canal</h3>
          <Input aria-label="Nome do novo projeto" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Série de lançamento" />
          <Button size="sm" variant="primary" className="self-start" disabled={name.trim().length < 2} loading={create.isPending} onClick={() => create.mutate(name.trim(), { onSuccess: () => setName("") })}>Criar projeto</Button>
        </Card>
      </div>
      {(link.error ?? create.error) && <InlineAlert>{errorMessage(link.error ?? create.error)}</InlineAlert>}
    </div>
  );
}

function VersionsTab({ c }: { c: ChannelDetailDTO }) {
  const [view, setView] = useState<number | null>(null);
  const text = useManualText(c.id, view ?? undefined, view !== null);
  const restore = useChMutation((v: number) => chApi.restore(c.id, v));
  const LABEL: Record<string, string> = { draft: "Rascunho", approved: "Vigente", superseded: "Anterior", discarded: "Descartada" };
  const SRC: Record<string, string> = { architect: "Channel Architect", reformulation: "Reformulação", user_edit: "Edição" };
  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <ul className="flex flex-col divide-y divide-line self-start rounded-lg border border-line" aria-label="Versões do manual">
        {c.versions.map((v) => (
          <li key={v.id} className={cn("flex flex-col gap-1 px-3 py-2.5 text-sm", view === v.version && "bg-ink-850")}>
            <div className="flex items-center gap-2">
              <button type="button" className="font-medium hover:underline" onClick={() => setView(v.version)}>Versão {v.version}</button>
              <Badge tone={v.status === "approved" ? "success" : v.status === "draft" ? "warning" : "neutral"}>{LABEL[v.status]}</Badge>
            </div>
            <span className="text-xs text-fg-subtle">{SRC[v.source]} · {fmt(v.approvedAt ?? v.createdAt)}{v.changeSummary ? ` · ${v.changeSummary}` : ""}</span>
            {["approved", "superseded"].includes(v.status) && !c.draft && <Button size="sm" variant="ghost" className="self-start" loading={restore.isPending} onClick={() => restore.mutate(v.version)}>Usar como base de nova proposta</Button>}
          </li>
        ))}
        {c.versions.length === 0 && <li className="px-3 py-4 text-sm text-fg-subtle">Nenhuma versão.</li>}
      </ul>
      <div>
        {restore.isError && <InlineAlert className="mb-3">{errorMessage(restore.error)}</InlineAlert>}
        {view === null ? <p className="text-sm text-fg-subtle">Escolha uma versão para ler.</p> : text.isLoading ? <LoadingState /> : text.isError ? <ErrorState description={errorMessage(text.error)} /> : <Card padding="lg"><Markdown>{text.data!}</Markdown></Card>}
      </div>
    </div>
  );
}

function HistoryTab({ c }: { c: ChannelDetailDTO }) {
  const ev = useEvents(c.id);
  if (ev.isLoading) return <LoadingState />;
  if (ev.isError) return <ErrorState description={errorMessage(ev.error)} onRetry={() => void ev.refetch()} />;
  return (
    <ol className="flex flex-col gap-3 border-l border-line pl-4" aria-label="Histórico do canal">
      {ev.data!.map((e) => <li key={e.id} className="text-sm"><span>{e.summary}</span><span className="block text-xs text-fg-subtle">{e.actor === "user" ? "Você" : e.actor === "channel-architect" ? "Channel Architect" : e.actor} · {fmt(e.createdAt)}</span></li>)}
    </ol>
  );
}

/** Manual para impressão / PDF (pelo diálogo de impressão do navegador). */
export function ManualPrintPage({ channelId, version }: { channelId: string; version?: number }) {
  const text = useManualText(channelId, version);
  return (
    <div className="mx-auto max-w-3xl bg-ink-950 px-6 py-8 print:bg-white print:text-black">
      <div className="mb-6 flex gap-2 print:hidden">
        <Button variant="primary" onClick={() => window.print()}>Imprimir / salvar como PDF</Button>
        <a href={chApi.manualUrl(channelId, version)} className="inline-flex h-10 items-center gap-1.5 rounded-md border border-line px-4 text-sm"><Download size={14} /> Baixar .md</a>
      </div>
      {text.isLoading ? <LoadingState /> : text.isError ? <ErrorState description={errorMessage(text.error)} /> : <Markdown className="print:[&_*]:!text-black">{text.data!}</Markdown>}
    </div>
  );
}
