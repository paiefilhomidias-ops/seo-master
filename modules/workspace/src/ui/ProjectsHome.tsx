"use client";
import { useEffect, useState } from "react";
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, IconButton, InlineAlert, Input, LoadingState, SegmentedControl, cn, errorMessage } from "@seo-master/ui";
import { FolderKanban, MessageSquare, Plus, Search, Trash2 } from "@seo-master/ui/icons";
import type { ProjectSummaryDTO } from "@seo-master/contracts";
import { useAgentOptions, useChannels, useHome, useProjects, useWsMutation, wsApi, type ProjectFilters } from "./api";
import { ProjectFields, emptyProjectForm, toProjectInput } from "./ConversationDialogs";
import { CalendarView, TasksPanel } from "./TasksPanel";
import { HistoryTab } from "./ProjectPage";
import { NativeSelect, Page, SIGMA_STATUS, fmtDate, fmtDay, type LinkComp } from "./shared";

function NewProjectDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const [form, setForm] = useState(emptyProjectForm());
  const create = useWsMutation(() => wsApi.createProject(toProjectInput(form)));
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Novo projeto"
      description="Os agentes contratados e ativos são autorizados por padrão; ajuste depois na aba Agentes."
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={create.isPending} disabled={form.name.trim().length < 2} onClick={() => create.mutate(undefined, { onSuccess: (p) => onCreated(p.id) })}>Criar projeto</Button></>}
    >
      <ProjectFields form={form} set={setForm} idPrefix="np" />
      {create.isError && <InlineAlert className="mt-3">{errorMessage(create.error)}</InlineAlert>}
    </Dialog>
  );
}

function ChannelsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const channels = useChannels();
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const add = useWsMutation(() => wsApi.createChannel({ name: name.trim(), handle: handle.trim() || null }));
  const remove = useWsMutation((id: string) => wsApi.removeChannel(id));
  return (
    <Dialog open={open} onClose={onClose} title="Canais do YouTube" description="Cadastre os canais para organizar projetos por canal. Métricas e publicação dependem da conexão com a API do YouTube (módulo Canais, ainda não disponível).">
      <div className="flex flex-col gap-3">
        <ul className="flex flex-col divide-y divide-line rounded-md border border-line" aria-label="Canais cadastrados">
          {(channels.data ?? []).map((c) => (
            <li key={c.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{c.name}{c.handle && <span className="text-fg-subtle"> · {c.handle}</span>}</span>
              <span className="text-xs text-fg-subtle">{c.projects} projeto(s)</span>
              <IconButton size="icon-sm" label={`Remover ${c.name}`} icon={<Trash2 size={14} />} onClick={() => remove.mutate(c.id)} />
            </li>
          ))}
          {channels.data?.length === 0 && <li className="px-3 py-2 text-sm text-fg-subtle">Nenhum canal cadastrado.</li>}
        </ul>
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field id="ch-name" label="Nome do canal"><Input id="ch-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
          <Field id="ch-handle" label="@ ou endereço (opcional)"><Input id="ch-handle" value={handle} maxLength={120} onChange={(e) => setHandle(e.target.value)} /></Field>
          <Button variant="primary" loading={add.isPending} disabled={name.trim().length < 2} onClick={() => add.mutate(undefined, { onSuccess: () => { setName(""); setHandle(""); } })}>Adicionar</Button>
        </div>
        {(add.error ?? remove.error) && <InlineAlert>{errorMessage(add.error ?? remove.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

function ProjectCard({ p, onOpen }: { p: ProjectSummaryDTO; onOpen: () => void }) {
  return (
    <Card variant="interactive" padding="md" role="link" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()} className="flex flex-col gap-2" data-testid="project-card">
      <div className="flex items-start gap-2">
        <FolderKanban size={18} className="mt-0.5 shrink-0 text-fg-subtle" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium">{p.name}</h3>
          <p className="line-clamp-2 text-sm text-fg-muted">{p.description || "Sem descrição"}</p>
        </div>
        {p.archived && <Badge tone="warning">Arquivado</Badge>}
      </div>
      <div className="flex flex-wrap gap-1 text-xs">
        {p.category && <Badge tone="outline">{p.category}</Badge>}
        {p.channel && <Badge tone="neutral">{p.channel.name}</Badge>}
        {p.tags.slice(0, 3).map((t) => <Badge key={t} tone="neutral">#{t}</Badge>)}
      </div>
      <p className="text-xs text-fg-subtle">
        {p.counts.conversations} conversa(s) · {p.counts.files} arquivo(s) · {p.counts.openTasks} tarefa(s) aberta(s) · {p.counts.agents} agente(s)
      </p>
      <p className="text-xs text-fg-subtle">{SIGMA_STATUS[p.sigmaStatus]}{p.dueDate ? ` · prazo ${fmtDay(p.dueDate)}` : ""} · atualizado {fmtDate(p.updatedAt)}</p>
    </Card>
  );
}

export type HomeView = "projetos" | "tarefas" | "agenda" | "atividade";

/** Projects & AI Workspace: projetos, chats em andamento, prazos, tarefas, agenda e atividade. */
export function ProjectsHome({ Link, onNavigate, view = "projetos" }: { Link: LinkComp; onNavigate: (href: string) => void; view?: HomeView }) {
  const [f, setF] = useState<ProjectFilters>({ sort: "updated", archived: "exclude" });
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setF((x) => ({ ...x, q: q.trim() || undefined })), 300);
    return () => clearTimeout(t);
  }, [q]);
  const projects = useProjects(f);
  const home = useHome();
  const channels = useChannels();
  const agents = useAgentOptions(null);
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const categories = [...new Set((projects.data ?? []).map((p) => p.category).filter((c): c is string => Boolean(c)))];
  return (
    <Page>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Projetos</h1>
          <p className="mt-1 text-sm text-fg-muted">Cada projeto reúne conversas, agentes, equipes, arquivos, tarefas e prazos.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" leftIcon={<MessageSquare size={15} />} onClick={() => onNavigate("/")}>Novo chat</Button>
          <Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => setCreating(true)}>Novo projeto</Button>
        </div>
      </div>
      <SegmentedControl
        className="mt-5"
        label="Ver"
        value={view}
        onChange={(v) => onNavigate(v === "projetos" ? "/projetos" : `/projetos?view=${v}`)}
        options={[{ value: "projetos", label: "Projetos" }, { value: "tarefas", label: "Tarefas" }, { value: "agenda", label: "Agenda" }, { value: "atividade", label: "Atividade" }]}
      />

      {view === "tarefas" && <div className="mt-5"><TasksPanel projectId={null} Link={Link} /></div>}
      {view === "agenda" && <div className="mt-5"><CalendarView Link={Link} /></div>}
      {view === "atividade" && <div className="mt-5"><HistoryTab projectId={null} /></div>}

      {view === "projetos" && (
        <>
          {home.data && (home.data.activeConversations.length > 0 || home.data.upcoming.length > 0) && (
            <div className="mt-5 grid gap-4 lg:grid-cols-2">
              <Card padding="md">
                <h2 className="text-sm font-medium">Chats em andamento</h2>
                <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                  {home.data.activeConversations.slice(0, 5).map((c) => (
                    <li key={c.id}>
                      <Link href={c.project ? `/projetos/${c.project.id}?tab=chats&c=${c.id}` : `/chat/${c.id}`} className="flex justify-between gap-2 hover:text-fg">
                        <span className="truncate">{c.generating && <span className="mr-1 inline-block size-1.5 animate-pulse rounded-full bg-brand align-middle" aria-label="respondendo" />}{c.title}</span>
                        <span className="shrink-0 text-xs text-fg-subtle">{c.project?.name ?? c.agent.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card padding="md">
                <h2 className="text-sm font-medium">Próximos prazos</h2>
                <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                  {home.data.upcoming.slice(0, 5).map((i) => (
                    <li key={i.id}><Link href={i.href} className="flex justify-between gap-2 hover:text-fg"><span className="truncate">{i.title}</span><span className="shrink-0 text-xs text-fg-subtle">{fmtDay(i.date)}{i.time ? ` ${i.time}` : ""}</span></Link></li>
                  ))}
                  {home.data.upcoming.length === 0 && <li className="text-fg-subtle">Nenhum prazo nos próximos dias.</li>}
                </ul>
              </Card>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
              <Input aria-label="Pesquisar projetos" placeholder="Pesquisar projetos…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
            </div>
            <NativeSelect aria-label="Canal" className="w-auto" value={f.channelId ?? ""} onChange={(e) => setF({ ...f, channelId: e.target.value || undefined })}>
              <option value="">Todos os canais</option>
              {(channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
            <NativeSelect aria-label="Categoria" className="w-auto" value={f.category ?? ""} onChange={(e) => setF({ ...f, category: e.target.value || undefined })}>
              <option value="">Todas as categorias</option>
              {[...new Set([...categories, ...(f.category ? [f.category] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
            </NativeSelect>
            <NativeSelect aria-label="Agente" className="w-auto" value={f.agentSlug ?? ""} onChange={(e) => setF({ ...f, agentSlug: e.target.value || undefined })}>
              <option value="">Todos os agentes</option>
              {(agents.data ?? []).filter((a) => a.kind === "marketplace" || a.kind === "custom").map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
            </NativeSelect>
            <NativeSelect aria-label="Ordenar" className="w-auto" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value as ProjectFilters["sort"] })}>
              <option value="updated">Atualizados recentemente</option>
              <option value="recent">Abertos recentemente</option>
              <option value="due">Prazo mais próximo</option>
              <option value="name">Nome</option>
            </NativeSelect>
            <NativeSelect aria-label="Arquivados" className="w-auto" value={f.archived} onChange={(e) => setF({ ...f, archived: e.target.value as ProjectFilters["archived"] })}>
              <option value="exclude">Ativos</option>
              <option value="only">Arquivados</option>
              <option value="include">Todos</option>
            </NativeSelect>
            <Button variant="ghost" size="sm" onClick={() => setManaging(true)}>Canais</Button>
          </div>

          <div className="mt-4">
            {projects.isLoading ? <LoadingState /> : projects.isError ? <ErrorState description={errorMessage(projects.error)} onRetry={() => void projects.refetch()} /> : projects.data!.length === 0 ? (
              <EmptyState
                icon={<FolderKanban size={20} />}
                title={f.q || f.channelId || f.category || f.agentSlug || f.archived !== "exclude" ? "Nenhum projeto encontrado" : "Nenhum projeto ainda"}
                description="Crie um projeto ou transforme uma conversa do AI Workspace em projeto."
                action={<Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => setCreating(true)}>Novo projeto</Button>}
              />
            ) : (
              <div className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-3", projects.isFetching && "opacity-70")}>
                {projects.data!.map((p) => <ProjectCard key={p.id} p={p} onOpen={() => onNavigate(`/projetos/${p.id}`)} />)}
              </div>
            )}
          </div>
        </>
      )}
      {creating && <NewProjectDialog open onClose={() => setCreating(false)} onCreated={(id) => onNavigate(`/projetos/${id}`)} />}
      {managing && <ChannelsDialog open onClose={() => setManaging(false)} />}
    </Page>
  );
}
