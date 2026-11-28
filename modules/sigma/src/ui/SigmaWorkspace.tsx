"use client";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AIChatLayout,
  ApiRequestError,
  Badge,
  Button,
  Card,
  ChatComposer,
  ChatHeader,
  ChatHistory,
  ChatMessage,
  ChatSidebar,
  ErrorState,
  GenerationIndicator,
  InlineAlert,
  LoadingState,
  MessageActions,
  Tabs,
  TabPanel,
  errorMessage,
  groupConversationsByDate,
  useChatLayout,
  type ComposerSubmit,
} from "@seo-master/ui";
import { ArrowRight, PanelRight, Pause, Play } from "@seo-master/ui/icons";
import type { AttachmentDTO, SigmaProjectDetailDTO } from "@seo-master/contracts";
import { sigmaApi, sigmaKeys, useAgents, useProjectMutation, useSigmaProject, useSigmaProjects } from "./api";
import { ExecutionPanel } from "./ExecutionPanel";
import { PROJECT_STATUS, fmtTokens } from "./labels";
import { PlanPanel } from "./PlanPanel";
import { DeliveryPanel, MemoryPanel, SettingsPanel } from "./SidePanels";

type Tab = "plan" | "execution" | "delivery" | "memory" | "settings";

const SUGGESTIONS = [
  "Quero planejar o lançamento de uma série de Shorts sobre produtividade.",
  "Preciso de roteiro, títulos e thumbnail para um vídeo sobre viagens baratas.",
  "Organize uma equipe para criar 4 vídeos de receitas para o próximo mês.",
];

function OpenTab({ tab, setTab, children }: { tab: Tab; setTab: (t: Tab) => void; children: React.ReactNode }) {
  const { setAsideOpen } = useChatLayout();
  return (
    <Button
      variant="secondary"
      size="sm"
      rightIcon={<ArrowRight size={14} />}
      onClick={() => {
        setTab(tab);
        setAsideOpen(true);
      }}
    >
      {children}
    </Button>
  );
}

function AsideToggle() {
  const { setAsideOpen } = useChatLayout();
  return <Button variant="ghost" size="sm" className="xl:hidden" leftIcon={<PanelRight size={16} />} onClick={() => setAsideOpen(true)}>Projeto</Button>;
}

/** Tab padrão conforme o momento do projeto. */
function defaultTab(p: SigmaProjectDetailDTO): Tab {
  if (p.delivery && p.delivery.status !== "superseded" && ["awaiting_delivery_approval", "delivered"].includes(p.status)) return "delivery";
  if (p.tasks.length) return "execution";
  return "plan";
}

export type SigmaWorkspaceProps = {
  projectId?: string;
  onOpen: (projectId: string | null) => void;
  /** Navegação para outras áreas (ex.: Marketplace). */
  onNavigate?: (href: string) => void;
};

/**
 * Centro de comando do Sigma: conversa, plano, execução, entrega,
 * memória e ajustes de cada projeto — no layout universal de chat.
 */
export function SigmaWorkspace({ projectId, onOpen, onNavigate }: SigmaWorkspaceProps) {
  const qc = useQueryClient();
  const projects = useSigmaProjects();
  const detail = useSigmaProject(projectId);
  const agents = useAgents();
  const p = detail.data;
  const agentList = agents.data ?? [];

  const [tab, setTab] = useState<Tab>("plan");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<{ text: string; attachments: AttachmentDTO[] } | null>(null);
  const [error, setError] = useState<{ message: string; retry: boolean } | null>(null);

  // Ao abrir um projeto (ou mudar de fase), mostra a aba mais útil.
  const phase = p ? `${p.id}:${defaultTab(p)}` : "";
  useEffect(() => {
    if (p) setTab(defaultTab(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  useEffect(() => setError(null), [projectId]);

  const mutate = useProjectMutation((fn: () => Promise<SigmaProjectDetailDTO>) => fn());
  const run = (fn: () => Promise<SigmaProjectDetailDTO>) => mutate.mutateAsync(fn);

  const submit = async ({ text, files }: ComposerSubmit) => {
    setError(null);
    setPending({ text, attachments: [] });
    let id = projectId;
    try {
      const attachments = await Promise.all(files.map((f) => sigmaApi.upload(f)));
      setPending({ text, attachments });
      if (!id) {
        const created = await sigmaApi.create();
        qc.setQueryData(sigmaKeys.detail(created.id), created);
        id = created.id;
        onOpen(id);
      }
      const updated = await sigmaApi.send(id, text, attachments.map((a) => a.id));
      setPending(null);
      qc.setQueryData(sigmaKeys.detail(id), updated);
    } catch (e) {
      setPending(null);
      if (id) await qc.invalidateQueries({ queryKey: sigmaKeys.detail(id) });
      setError({ message: errorMessage(e), retry: e instanceof ApiRequestError && e.code !== "validation_error" && Boolean(id) });
    } finally {
      void qc.invalidateQueries({ queryKey: sigmaKeys.list, exact: true });
    }
  };

  const history = useMemo(
    () =>
      groupConversationsByDate(
        (projects.data ?? [])
          .filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase()))
          .map((x) => ({
            id: x.id,
            title: x.name,
            subtitle: `${PROJECT_STATUS[x.status].label}${x.progress.total ? ` · ${x.progress.done}/${x.progress.total}` : ""}`,
            updatedAt: x.updatedAt,
          })),
      ),
    [projects.data, query],
  );

  const sidebar = (
    <ChatSidebar title="Projetos" newChatLabel="Novo projeto" onNewChat={() => onOpen(null)} onSearch={setQuery}>
      {projects.isLoading ? (
        <LoadingState label="Carregando projetos…" />
      ) : projects.isError ? (
        <ErrorState title="Não foi possível carregar" description={errorMessage(projects.error)} onRetry={() => void projects.refetch()} />
      ) : (
        <ChatHistory groups={history} activeId={projectId} onSelect={(id) => onOpen(id)} emptyLabel={query ? "Nenhum projeto encontrado" : "Seus projetos aparecerão aqui"} />
      )}
    </ChatSidebar>
  );

  const thinking = Boolean(pending) || (mutate.isPending && !p) || p?.status === "planning";
  const live = p && ["running", "consolidating"].includes(p.status);

  const tabs = p
    ? [
        { id: "plan", label: "Plano", badge: p.pending.some((x) => x.type === "plan") ? <Badge tone="warning">1</Badge> : undefined },
        { id: "execution", label: "Execução", badge: p.tasks.length ? <span className="text-xs text-fg-subtle">{p.progress.done}/{p.progress.total}</span> : undefined },
        { id: "delivery", label: "Entrega", badge: p.pending.some((x) => x.type === "delivery") ? <Badge tone="warning">1</Badge> : undefined },
        { id: "memory", label: "Memória" },
        { id: "settings", label: "Ajustes" },
      ]
    : [];

  const aside = p ? (
    <div className="flex h-full min-h-0 flex-col">
      <Tabs items={tabs} value={tab} onChange={(t) => setTab(t as Tab)} className="mr-12 xl:mr-0" />
      <TabPanel id={tab} className="min-h-0 flex-1">
        {tab === "plan" && (
          <PlanPanel
            project={p}
            agents={agentList}
            busy={mutate.isPending}
            onApprove={() => run(() => sigmaApi.approvePlan(p.id))}
            onSave={(data, v) => run(() => sigmaApi.updatePlan(p.id, data, v))}
          />
        )}
        {tab === "execution" && <ExecutionPanel project={p} agents={agentList} onAction={(key, action, body) => run(() => sigmaApi.task(p.id, key, action, body))} />}
        {tab === "delivery" && <DeliveryPanel project={p} busy={mutate.isPending} onAccept={() => run(() => sigmaApi.acceptDelivery(p.id))} />}
        {tab === "memory" && <MemoryPanel project={p} agents={agentList} onAddShared={(c) => run(() => sigmaApi.addShared(p.id, c))} />}
        {tab === "settings" && <SettingsPanel project={p} agents={agentList} onChange={(patch) => run(() => sigmaApi.settings(p.id, patch))} />}
      </TabPanel>
    </div>
  ) : undefined;

  const composerTop = (
    <div className="flex flex-col gap-2">
      {p && p.authorizedAgents.length === 0 && (
        <InlineAlert tone="warning" className="flex items-center justify-between gap-3">
          <span>Nenhum agente está autorizado neste projeto. Contrate especialistas no Marketplace (gratuito) e adicione-os em Ajustes.</span>
          {onNavigate && <Button size="sm" variant="outline" onClick={() => onNavigate("/agentes/marketplace")}>Abrir Marketplace</Button>}
        </InlineAlert>
      )}
      {p && p.pending.length > 0 && (
        <InlineAlert tone="warning" className="flex flex-col gap-1">
          <span className="font-medium">Aguardando você</span>
          {p.pending.slice(0, 3).map((x, i) => <span key={i} className="text-fg-muted">• {x.label}</span>)}
        </InlineAlert>
      )}
      {error && (
        <InlineAlert className="flex items-center justify-between gap-3">
          <span>{error.message}</span>
          {error.retry && projectId && (
            <Button variant="outline" size="sm" onClick={() => { setError(null); void run(() => sigmaApi.retry(projectId)).catch((e) => setError({ message: errorMessage(e), retry: true })); }}>
              Tentar novamente
            </Button>
          )}
        </InlineAlert>
      )}
    </div>
  );

  const headerActions = p && (
    <>
      <span className="hidden text-xs text-fg-subtle sm:inline" title="Consumo real do projeto">
        {p.cost.credits.toLocaleString("pt-BR")} créditos · {fmtTokens(p.cost.inputTokens + p.cost.outputTokens)} tokens
      </span>
      {p.status === "running" && <Button variant="ghost" size="sm" leftIcon={<Pause size={16} />} loading={mutate.isPending} onClick={() => void run(() => sigmaApi.pause(p.id)).catch((e) => setError({ message: errorMessage(e), retry: false }))}>Pausar</Button>}
      {["paused", "needs_attention"].includes(p.status) && p.plan?.status === "approved" && (
        <Button variant="ghost" size="sm" leftIcon={<Play size={16} />} loading={mutate.isPending} onClick={() => void run(() => sigmaApi.resume(p.id)).catch((e) => setError({ message: errorMessage(e), retry: false }))}>Retomar</Button>
      )}
      <AsideToggle />
    </>
  );

  return (
    <AIChatLayout
      history={sidebar}
      aside={aside}
      isEmpty={!projectId && !pending}
      scrollKey={`${p?.messages.length ?? 0}-${pending ? 1 : 0}-${thinking}`}
      composerTop={composerTop}
      footnote="O Sigma registra decisões, atividades e consumo de cada projeto."
      header={
        <ChatHeader
          title={p ? p.name : projectId ? "" : "Sigma Agent"}
          subtitle={
            p ? (
              <span className={p.pending.length ? "text-warning" : undefined}>
                {PROJECT_STATUS[p.status].label} · {p.sourceIdeaId ? "briefing do Idea Studio" : "iniciado na conversa"}
              </span>
            ) : (
              "Coordenador central da sua equipe de agentes"
            )
          }
          actions={headerActions}
        />
      }
      emptyState={
        <div className="flex flex-col items-center text-center">
          <span className="mb-6 grid size-12 place-items-center rounded-lg border border-brand-line bg-ink-950 font-display text-3xl italic text-brand animate-scale-in">Σ</span>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">O que vamos construir?</h1>
          <p className="mt-3 max-w-lg text-fg-muted">
            Descreva o objetivo. O Sigma monta o plano, escolhe os especialistas, acompanha cada entrega e consolida o resultado — com você no controle das aprovações.
          </p>
          <div className="mt-8 flex w-full flex-col gap-2">
            {SUGGESTIONS.map((s) => (
              <Card key={s} variant="interactive" padding="sm" role="button" tabIndex={0} onClick={() => void submit({ text: s, files: [] })} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), void submit({ text: s, files: [] }))} className="px-4 py-3 text-left text-sm text-fg-muted">
                {s}
              </Card>
            ))}
          </div>
        </div>
      }
      composer={
        <ChatComposer
          key={projectId ?? "new"}
          autoFocus
          draftKey={`sigma.${projectId ?? "new"}`}
          onSubmit={submit}
          isGenerating={thinking}
          placeholder={p ? "Pergunte sobre o andamento, peça mudanças ou explicações…" : "Descreva o objetivo do projeto…"}
          attachments={{ accept: ".pdf,.txt,.md,.csv,.json,.docx,image/*,audio/*,video/*", maxFiles: 10 }}
        />
      }
    >
      {projectId && detail.isLoading && <LoadingState label="Abrindo projeto…" />}
      {detail.isError && <ErrorState title="Projeto não encontrado" description="Ele pode não pertencer a este workspace." onRetry={() => onOpen(null)} retryLabel="Voltar" />}

      {p?.messages.map((m) => {
        if (m.role === "system" || m.kind === "event") {
          return (
            <ChatMessage key={m.id} role="system">
              <span className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1">{m.content}</span>
            </ChatMessage>
          );
        }
        if (m.role === "user") {
          return <ChatMessage key={m.id} role="user" attachments={m.attachments} actions={m.content && <MessageActions copyText={m.content} />}>{m.content}</ChatMessage>;
        }
        return (
          <ChatMessage key={m.id} role="assistant" author={{ name: "Sigma Agent", kind: "sigma" }} actions={<MessageActions copyText={m.content} />}>
            {m.content}
            {m.kind === "plan" && p.plan?.version === m.ref && (
              <div className="mt-3">
                <OpenTab tab="plan" setTab={setTab}>{p.plan.status === "draft" ? "Revisar e aprovar o plano" : "Ver plano"}</OpenTab>
              </div>
            )}
            {m.kind === "delivery" && p.delivery && p.delivery.status !== "superseded" && (
              <div className="mt-3">
                <OpenTab tab="delivery" setTab={setTab}>Abrir entrega</OpenTab>
              </div>
            )}
          </ChatMessage>
        );
      })}

      {pending && (pending.text || pending.attachments.length > 0) && <ChatMessage role="user" attachments={pending.attachments}>{pending.text}</ChatMessage>}
      {thinking && <GenerationIndicator label={p?.status === "planning" ? "Sigma está elaborando o plano" : "Sigma está pensando"} className="pl-11 sm:pl-12" />}
      {live && !thinking && (
        <GenerationIndicator
          label={p!.status === "consolidating" ? "Sigma está consolidando a entrega" : "Equipe trabalhando"}
          step={p!.tasks.filter((t) => t.status === "running" || t.status === "reviewing").map((t) => `${t.key} ${t.status === "reviewing" ? "em revisão" : "em execução"}`).join(", ") || undefined}
          className="pl-11 sm:pl-12"
        />
      )}
    </AIChatLayout>
  );
}
