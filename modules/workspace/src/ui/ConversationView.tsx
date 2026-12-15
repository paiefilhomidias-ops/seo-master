"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AIChatLayout, ActionMenu, AgentSelector, Badge, Button, ChatComposer, ChatHeader, ChatHistory, ChatMessage, ChatSidebar, ErrorState, GenerationIndicator,
  IconButton, InlineAlert, LoadingState, Markdown, MessageActions, ModelSelector, groupConversationsByDate, errorMessage, useChatLayout, type ComposerSubmit,
} from "@seo-master/ui";
import { Archive, ArchiveRestore, ArrowRight, FileText, FolderKanban, Link2, PanelRight, Pencil, Play, Unlink, UserPlus, X } from "@seo-master/ui/icons";
import type { ConversationAgentDTO, ConversationDTO, MessageDTO } from "@seo-master/contracts";
import { useAgentOptions, useConversation, useConversations, useModels, useProject, useProjects, useWsMutation, wsApi } from "./api";
import { AddAgentDialog, ConvertDialog, LinkDialog, RenameDialog } from "./ConversationDialogs";
import { fmtBytes, fmtDate, NativeSelect } from "./shared";

type Pending = { text: string; files: File[]; phase: "uploading" | "sending" };

export type ConversationViewProps = {
  conversationId: string | null;
  /** Fixa o espaço de um projeto (aba Chats do projeto): histórico e novas conversas do projeto. */
  projectId?: string | null;
  onOpen: (id: string | null) => void;
  onOpenProject: (projectId: string) => void;
};

function useElapsed(since?: string) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [since]);
  return since ? Math.max(0, Math.round((Date.now() - new Date(since).getTime()) / 1000)) : 0;
}

function Generating({ m }: { m: MessageDTO }) {
  const s = useElapsed(m.createdAt);
  return <GenerationIndicator label={`${m.agentName ?? "Agente"} está respondendo`} step={`${s}s`} className="pl-11 sm:pl-12" />;
}

const toAgentOption = (a: ConversationAgentDTO) => ({ id: a.slug, name: a.name, role: ({ assistant: "Conversa livre com o modelo escolhido", sigma: "Coordenador: organiza tarefas e indica agentes", module: "Agente da plataforma (dados do módulo)" } as Record<string, string>)[a.kind] ?? (a.kind === "custom" ? "Agente próprio" : "Agente do Marketplace"), kind: a.kind === "sigma" ? ("sigma" as const) : ("agent" as const), disabled: !a.available });

/**
 * Conversa do AI Workspace — componente único usado no Workspace e dentro dos
 * projetos: histórico, mensagens em Markdown, anexos, modelo, agente,
 * colaboradores, interrupção, continuação e transferência para projetos.
 */
export function ConversationView({ conversationId, projectId = null, onOpen, onOpenProject }: ConversationViewProps) {
  const inProject = Boolean(projectId);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);
  const list = useConversations(inProject ? { projectId: projectId!, q: debounced || undefined } : { q: debounced || undefined });
  // O servidor sempre renderiza o estado de carregamento; a primeira renderização no cliente precisa ser igual
  // (a lista pode já estar no cache quando este trecho é hidratado, dentro do Suspense).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const archivedList = useConversations(inProject ? { projectId: projectId!, archived: "only" } : { archived: "only" });
  const [showArchived, setShowArchived] = useState(false);
  const conv = useConversation(conversationId);
  const c = conv.data;
  const models = useModels();
  const project = useProject(projectId ?? c?.project?.id ?? "");

  // Nova conversa: agente, modelo, colaboradores e projeto escolhidos antes do envio.
  const [newProject, setNewProject] = useState<string>(projectId ?? "");
  const scopeProject = c ? (c.project?.id ?? null) : newProject || null;
  const options = useAgentOptions(scopeProject);
  const [agent, setAgent] = useState("assistant");
  const [model, setModel] = useState<string>("");
  const [respondAs, setRespondAs] = useState<string>("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [older, setOlder] = useState<MessageDTO[]>([]);
  const [hasOlder, setHasOlder] = useState<boolean | null>(null);
  const [dialog, setDialog] = useState<null | "rename" | "agents" | "link" | "convert">(null);

  useEffect(() => {
    setOlder([]);
    setHasOlder(null);
    setError(null);
    setRespondAs("");
  }, [conversationId]);
  useEffect(() => {
    if (c) setModel(c.model ?? "");
  }, [c?.id, c?.model]);
  useEffect(() => {
    if (!c && project.data?.preferences.defaultModel) setModel(project.data.preferences.defaultModel);
  }, [c, project.data?.preferences.defaultModel]);

  const create = useWsMutation(wsApi.createConversation);
  const send = useWsMutation((v: { id: string; text: string; attachmentIds: string[]; respondAs?: string }) => wsApi.send(v.id, v));
  const stop = useWsMutation((id: string) => wsApi.stop(id));
  const cont = useWsMutation((id: string) => wsApi.continueReply(id));
  const retry = useWsMutation((v: { id: string; mid: string }) => wsApi.retry(v.id, v.mid));
  const update = useWsMutation((v: { id: string; p: Parameters<typeof wsApi.updateConversation>[1] }) => wsApi.updateConversation(v.id, v.p));
  const unlink = useWsMutation((id: string) => wsApi.unlink(id));
  const removePart = useWsMutation((v: { id: string; slug: string }) => wsApi.removeParticipant(v.id, v.slug));
  const loadOlder = useWsMutation(async (before: number) => wsApi.conversation(conversationId!, before));

  const generating = Boolean(c?.messages.some((m) => m.status === "generating"));
  // Quando a resposta termina, listas e painéis (histórico, chats recentes, créditos) refletem o novo estado.
  const qc = useQueryClient();
  const wasGenerating = useRef(false);
  useEffect(() => {
    if (wasGenerating.current && !generating) {
      void qc.invalidateQueries({ queryKey: ["workspace", "conversations"] });
      void qc.invalidateQueries({ queryKey: ["workspace", "home"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    }
    wasGenerating.current = generating;
  }, [generating, qc]);
  const [details, setDetails] = useState(false);
  const messages = [...older, ...(c?.messages ?? [])];
  const lastChat = [...messages].reverse().find((m) => m.kind !== "event");

  const submit = async ({ text, files }: ComposerSubmit) => {
    setError(null);
    setPending({ text, files, phase: files.length ? "uploading" : "sending" });
    try {
      const ids: string[] = [];
      for (const f of files) ids.push((await wsApi.uploadAttachment(f)).id);
      setPending({ text, files, phase: "sending" });
      if (c) await send.mutateAsync({ id: c.id, text, attachmentIds: ids, respondAs: respondAs || undefined });
      else {
        const r = await create.mutateAsync({ text, attachmentIds: ids, agentSlug: agent, model: model || null, participants: [], projectId: scopeProject });
        onOpen(r.id);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(null);
    }
  };
  const run = (p: Promise<unknown>) => p.catch((e) => setError(errorMessage(e)));

  /* ---------------- Histórico ---------------- */
  const history = useMemo(() => {
    const src = showArchived ? (archivedList.data ?? []) : (list.data ?? []);
    return groupConversationsByDate(src.map((x) => ({ id: x.id, title: x.title, subtitle: [x.agent.name, !inProject && x.project?.name].filter(Boolean).join(" · ") + (x.generating ? " · respondendo…" : ""), updatedAt: x.updatedAt })));
  }, [list.data, archivedList.data, showArchived, inProject]);

  const sidebar = (
    <ChatSidebar title={inProject ? "Chats do projeto" : "Conversas"} newChatLabel="Novo chat" onNewChat={() => onOpen(null)} onSearch={setQuery}>
      {!mounted || list.isLoading ? (
        <LoadingState label="Carregando conversas…" />
      ) : list.isError ? (
        <ErrorState title="Não foi possível carregar" description={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : (
        <>
          <ChatHistory
            groups={history}
            activeId={conversationId ?? undefined}
            onSelect={(id) => onOpen(id)}
            emptyLabel={showArchived ? "Nenhuma conversa arquivada" : query ? "Nada encontrado nas conversas" : "Suas conversas aparecerão aqui"}
            renderActions={(item) => (
              <ActionMenu
                label={`Ações de ${item.title}`}
                items={[
                  showArchived
                    ? { label: "Desarquivar", icon: <ArchiveRestore size={15} />, onSelect: () => void run(update.mutateAsync({ id: item.id, p: { archived: false } })) }
                    : { label: "Arquivar", icon: <Archive size={15} />, onSelect: () => void run(update.mutateAsync({ id: item.id, p: { archived: true } }).then(() => item.id === conversationId && onOpen(null))) },
                ]}
              />
            )}
          />
          <button type="button" onClick={() => setShowArchived(!showArchived)} className="mx-2.5 mt-3 self-start text-xs text-fg-subtle hover:text-fg focus-visible:focus-ring">
            {showArchived ? "← Conversas ativas" : `Arquivadas (${archivedList.data?.length ?? 0})`}
          </button>
        </>
      )}
    </ChatSidebar>
  );

  /* ---------------- Seletores ---------------- */
  const modelOptions = [
    { id: "", name: "Padrão", provider: "SEO Master", description: c?.agent.kind === "marketplace" || c?.agent.kind === "custom" ? "Modelo configurado para o agente" : "Modelo padrão da plataforma" },
    ...(models.data ?? []).map((m) => ({ id: m.id, name: m.label, provider: m.provider, description: m.available ? m.strengths : (m.unavailableReason ?? "Indisponível"), disabled: !m.available })),
  ];
  const chooseModel = (v: string) => {
    setModel(v);
    if (c) void run(update.mutateAsync({ id: c.id, p: { model: v || null } }));
  };
  const responders = c ? [c.agent, ...c.participants] : (options.data ?? []);
  const agentSelector = (
    <AgentSelector
      agents={responders.map(toAgentOption)}
      value={c ? respondAs || c.agent.slug : agent}
      onChange={(v) => (c ? setRespondAs(v) : setAgent(v))}
    />
  );

  /* ---------------- Cabeçalho e painel lateral ---------------- */
  const header = c ? (
    <ChatHeader
      title={c.title}
      subtitle={
        <span className="flex flex-wrap items-center gap-1.5">
          {[c.agent, ...c.participants].map((a) => a.name).join(" · ")}
          {c.project && !inProject && (
            <button type="button" onClick={() => onOpenProject(c.project!.id)} className="inline-flex items-center gap-1 rounded-sm border border-line px-1.5 text-xs hover:text-fg focus-visible:focus-ring">
              <FolderKanban size={12} /> {c.project.name}
            </button>
          )}
          {c.archived && <Badge tone="neutral">Arquivada</Badge>}
        </span>
      }
      actions={<HeaderActions c={c} inProject={inProject} details={details} onDetails={setDetails} onDialog={setDialog} onUnlink={() => void run(unlink.mutateAsync(c.id))} onArchive={(a) => void run(update.mutateAsync({ id: c.id, p: { archived: a } }))} />}
    />
  ) : (
    <ChatHeader title={inProject ? "Novo chat do projeto" : "Novo chat"} subtitle={inProject ? project.data?.name : "AI Workspace"} />
  );

  const aside = c && details ? (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 text-sm">
      <section>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Agentes na conversa</h3>
        <ul className="flex flex-col gap-2">
          {[c.agent, ...c.participants].map((a, i) => (
            <li key={a.slug} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{a.name}{i === 0 && <span className="text-fg-subtle"> · responsável</span>}{!a.available && <span className="text-warning"> · indisponível</span>}</span>
              {i > 0 && <IconButton size="icon-sm" variant="ghost" label={`Remover ${a.name}`} icon={<X size={14} />} onClick={() => void run(removePart.mutateAsync({ id: c.id, slug: a.slug }))} />}
            </li>
          ))}
        </ul>
        <Button variant="outline" size="sm" className="mt-2" leftIcon={<UserPlus size={14} />} onClick={() => setDialog("agents")}>Adicionar agente ou equipe</Button>
      </section>
      <section>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Projeto</h3>
        {c.project ? (
          <p>{c.project.name}{project.data && !project.data.preferences.aiContext[c.agent.kind === "sigma" ? "sigma" : "assistant"] && (c.agent.kind === "assistant" || c.agent.kind === "sigma") ? <span className="block text-xs text-fg-subtle">Acesso da IA ao contexto do projeto desligado nas configurações.</span> : <span className="block text-xs text-fg-subtle">Os agentes autorizados recebem o contexto do projeto.</span>}</p>
        ) : (
          <p className="text-fg-subtle">Conversa independente. Vincule a um projeto ou transforme-a em projeto para levar o trabalho adiante.</p>
        )}
      </section>
      <section>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Arquivos da conversa</h3>
        {c.files.length ? (
          <ul className="flex flex-col gap-1.5">
            {c.files.map((f) => (
              <li key={f.id}>
                <a href={wsApi.fileUrl(f.id)} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-sm hover:text-fg focus-visible:focus-ring">
                  <FileText size={14} className="shrink-0 text-fg-subtle" />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="text-xs text-fg-subtle">{fmtBytes(f.size)}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-subtle">Nenhum anexo ainda.</p>
        )}
      </section>
    </div>
  ) : undefined;

  /* ---------------- Composer ---------------- */
  const composer = (
    <ChatComposer
      key={conversationId ?? `new-${projectId ?? ""}`}
      autoFocus
      draftKey={`ws.${conversationId ?? `new.${projectId ?? ""}`}`}
      onSubmit={(p) => void submit(p)}
      isGenerating={generating || Boolean(pending)}
      onStop={() => c && void run(stop.mutateAsync(c.id))}
      disabled={Boolean(conversationId && !c)}
      placeholder={c ? `Mensagem para ${responders.find((a) => a.slug === (respondAs || c.agent.slug))?.name ?? c.agent.name}…` : "Pergunte, peça um roteiro, analise um arquivo…"}
      attachments={{ accept: ".pdf,.txt,.md,.csv,.json,.docx,.xlsx,image/*,audio/*,video/*", maxFiles: 10 }}
      leftControls={agentSelector}
      rightControls={<ModelSelector models={modelOptions} value={model} onChange={chooseModel} />}
    />
  );

  const composerTop = (
    <div className="flex flex-col gap-2">
      {!c && !inProject && (
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor="new-chat-project" className="shrink-0 text-fg-subtle">Projeto</label>
          <ProjectPicker id="new-chat-project" value={newProject} onChange={(v) => { setNewProject(v); setAgent("assistant"); }} />
        </div>
      )}
      {error && <InlineAlert className="flex items-center justify-between gap-3"><span>{error}</span><IconButton size="icon-sm" variant="ghost" label="Fechar aviso" icon={<X size={14} />} onClick={() => setError(null)} /></InlineAlert>}
    </div>
  );

  const notFound = Boolean(conversationId) && conv.isError;
  return (
    <>
      <AIChatLayout
        history={sidebar}
        aside={aside}
        header={header}
        isEmpty={!conversationId && !pending}
        scrollKey={`${messages.length}-${messages.at(-1)?.status}-${pending?.phase ?? ""}`}
        composer={composer}
        composerTop={composerTop}
        footnote="As conversas são salvas automaticamente. A IA pode errar: confira informações importantes."
        emptyState={<EmptyIntro agent={(options.data ?? []).find((a) => a.slug === agent)} projectName={project.data?.name} />}
      >
        {conversationId && conv.isLoading && <LoadingState label="Carregando conversa…" />}
        {notFound && <ErrorState title="Conversa não encontrada" description={errorMessage(conv.error)} onRetry={() => onOpen(null)} />}
        {(hasOlder ?? c?.hasMore) && (
          <Button
            variant="ghost"
            size="sm"
            className="self-center"
            loading={loadOlder.isPending}
            onClick={() => loadOlder.mutate(messages[0]!.seq, { onSuccess: (r) => { setOlder([...r.messages, ...older]); setHasOlder(r.hasMore); } })}
          >
            Carregar mensagens anteriores
          </Button>
        )}
        {messages.map((m) => (
          <Message
            key={m.id}
            m={m}
            isLast={m.id === lastChat?.id}
            onRetry={() => c && void run(retry.mutateAsync({ id: c.id, mid: m.id }))}
            onContinue={() => c && void run(cont.mutateAsync(c.id))}
            busy={generating || cont.isPending}
          />
        ))}
        {pending && (
          <>
            <ChatMessage role="user" attachments={pending.files.map((f, i) => ({ id: String(i), name: f.name, size: f.size, type: f.type }))}>{pending.text}</ChatMessage>
            <GenerationIndicator label={pending.phase === "uploading" ? "Enviando anexos" : "Enviando"} className="pl-11 sm:pl-12" />
          </>
        )}
      </AIChatLayout>
      {c && dialog === "rename" && <RenameDialog conv={c} open onClose={() => setDialog(null)} />}
      {c && dialog === "agents" && <AddAgentDialog conv={c} open onClose={() => setDialog(null)} />}
      {c && dialog === "link" && <LinkDialog conv={c} open onClose={() => setDialog(null)} />}
      {c && dialog === "convert" && <ConvertDialog conv={c} open onClose={() => setDialog(null)} onDone={(pid) => onOpenProject(pid)} />}
    </>
  );
}

function ProjectPicker({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const projects = useProjects({ sort: "recent" });
  // A lista pode já estar no cache (barra lateral) quando este trecho hidrata depois do HTML do
  // servidor, que não tem projetos: só exibe as opções após montar, evitando divergência (Bloco 33).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-8 max-w-72">
      <option value="">Sem projeto (conversa independente)</option>
      {(mounted ? (projects.data ?? []) : []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </NativeSelect>
  );
}

function HeaderActions({ c, inProject, details, onDetails, onDialog, onUnlink, onArchive }: { c: ConversationDTO; inProject: boolean; details: boolean; onDetails: (v: boolean) => void; onDialog: (d: "rename" | "agents" | "link" | "convert") => void; onUnlink: () => void; onArchive: (a: boolean) => void }) {
  const { setAsideOpen } = useChatLayout();
  return (
    <>
      <IconButton
        label={details ? "Ocultar detalhes da conversa" : "Detalhes da conversa"}
        aria-pressed={details}
        icon={<PanelRight size={18} />}
        onClick={() => {
          onDetails(!details);
          // Telas largas mostram o painel ao lado; nas menores ele abre como gaveta.
          setAsideOpen(!details && !window.matchMedia("(min-width: 1280px)").matches);
        }}
      />
      <ActionMenu
        label="Ações da conversa"
        items={[
          { label: "Renomear", icon: <Pencil size={15} />, onSelect: () => onDialog("rename") },
          { label: "Adicionar agente ou equipe", icon: <UserPlus size={15} />, onSelect: () => onDialog("agents") },
          ...(c.project
            ? [
                ...(inProject ? [] : [{ label: "Mover para outro projeto", icon: <Link2 size={15} />, onSelect: () => onDialog("link") }]),
                { label: "Desvincular do projeto", icon: <Unlink size={15} />, onSelect: onUnlink },
              ]
            : [
                { label: "Vincular a um projeto", icon: <Link2 size={15} />, onSelect: () => onDialog("link") },
                { label: "Transformar em projeto", icon: <FolderKanban size={15} />, onSelect: () => onDialog("convert") },
              ]),
          c.archived ? { label: "Desarquivar", icon: <ArchiveRestore size={15} />, onSelect: () => onArchive(false) } : { label: "Arquivar", icon: <Archive size={15} />, onSelect: () => onArchive(true) },
        ]}
      />
    </>
  );
}

function Message({ m, isLast, onRetry, onContinue, busy }: { m: MessageDTO; isLast: boolean; onRetry: () => void; onContinue: () => void; busy: boolean }) {
  if (m.kind === "event") return <ChatMessage role="system">{m.content}</ChatMessage>;
  if (m.kind === "continue") return <ChatMessage role="system">Pedido para continuar a resposta</ChatMessage>;
  if (m.role === "user")
    return (
      <ChatMessage role="user" attachments={m.attachments.map((a) => ({ id: a.id, name: a.name, size: a.size, type: a.mimeType }))} actions={m.content ? <MessageActions copyText={m.content} /> : undefined}>
        {m.content || undefined}
      </ChatMessage>
    );
  const author = { name: m.agentName ?? "Agente", kind: m.agentSlug === "sigma" ? ("sigma" as const) : ("agent" as const), detail: m.model ? `${m.model}${m.credits ? ` · ${m.credits} créditos` : ""}` : undefined };
  if (m.status === "generating") {
    // Texto parcial real, recebido por streaming do provedor e salvo no servidor durante a geração.
    if (!m.content) return <Generating m={m} />;
    return (
      <>
        <ChatMessage role="assistant" author={author}>
          <Markdown>{m.content}</Markdown>
        </ChatMessage>
        <Generating m={m} />
      </>
    );
  }
  if (m.status === "error" || m.status === "stopped")
    return <ChatMessage role="assistant" author={author} status="error" errorMessage={m.error ?? "A geração foi interrompida."} onRetry={isLast ? onRetry : undefined} />;
  return (
    <ChatMessage
      role="assistant"
      author={author}
      actions={
        <MessageActions
          copyText={m.content}
          extra={isLast && !busy ? <Button variant="ghost" size="sm" leftIcon={<Play size={13} />} onClick={onContinue}>Continuar</Button> : undefined}
        />
      }
    >
      <Markdown>{m.content}</Markdown>
      <span className="sr-only">{fmtDate(m.createdAt)}</span>
    </ChatMessage>
  );
}

function EmptyIntro({ agent, projectName }: { agent?: ConversationAgentDTO; projectName?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Como posso ajudar?</h1>
      <p className="max-w-lg text-fg-muted">
        {agent ? (agent.kind === "assistant" ? "Converse com o modelo escolhido" : `Converse com ${agent.name}`) : "Escolha um agente ou modelo"}
        {projectName ? ` no projeto “${projectName}”, com o contexto que ele autoriza.` : ". Anexe arquivos, troque de modelo e adicione agentes quando quiser."}
      </p>
      <p className="flex items-center gap-1 text-xs text-fg-subtle"><ArrowRight size={12} /> Depois, vincule a conversa a um projeto ou transforme-a em projeto sem perder nada.</p>
    </div>
  );
}
