"use client";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Copy, FileText, PanelRight, Trash2 } from "@seo-master/ui/icons";
import {
  AIChatLayout,
  ActionMenu,
  Badge,
  Button,
  Card,
  ChatComposer,
  ChatHeader,
  ChatHistory,
  ChatMessage,
  ChatSidebar,
  ConfirmDialog,
  ErrorState,
  GenerationIndicator,
  InlineAlert,
  LoadingState,
  LogoMark,
  MessageActions,
  groupConversationsByDate,
  useChatLayout,
  type ComposerSubmit,
} from "@seo-master/ui";
import type { AttachmentDTO, IdeaDetailDTO, IdeaStatus } from "@seo-master/contracts";
import { ApiRequestError, ideasApi } from "./api";
import { BriefingPanel, BriefingStatusBadge } from "./BriefingPanel";
import { InterviewProgress } from "./InterviewProgress";
import { ideaKeys, useIdea, useIdeaMutation, useIdeas, useSession } from "./hooks";

export const STATUS_LABELS: Record<IdeaStatus, string> = {
  interviewing: "Entrevista em andamento",
  briefing_review: "Briefing em revisão",
  confirmed: "Briefing confirmado",
  sent_to_sigma: "Enviado ao Sigma Agent",
};

const EXAMPLES = [
  { title: "Série de Shorts", text: "Quero criar uma série de Shorts explicando conceitos de finanças pessoais para iniciantes." },
  { title: "Novo canal", text: "Estou pensando em abrir um canal sobre receitas rápidas para quem trabalha o dia todo." },
  { title: "Vídeo longo", text: "Quero um vídeo de 15 minutos analisando os erros mais comuns de quem começa a investir." },
  { title: "Série documental", text: "Tenho a ideia de uma série documental curta sobre pequenos negócios do meu bairro." },
];

const errorMessage = (e: unknown) => (e instanceof ApiRequestError || e instanceof Error ? e.message : "Algo deu errado.");

type Pending = { text: string; attachments: AttachmentDTO[]; phase: "uploading" | "thinking" };

function AsideToggle({ label }: { label: string }) {
  const { setAsideOpen } = useChatLayout();
  return (
    <Button variant="ghost" size="sm" className="xl:hidden" leftIcon={<PanelRight size={16} />} onClick={() => setAsideOpen(true)}>
      {label}
    </Button>
  );
}

function OpenBriefingButton() {
  const { setAsideOpen } = useChatLayout();
  return (
    <Button variant="secondary" size="sm" className="xl:hidden" rightIcon={<ArrowRight size={14} />} onClick={() => setAsideOpen(true)}>
      Abrir briefing
    </Button>
  );
}

export type IdeaStudioProps = {
  /** Ideia aberta (da URL). */
  ideaId?: string;
  /** Navegação controlada pelo app (ex.: router.push). */
  onOpen: (ideaId: string | null) => void;
  /** Abre o projeto criado no Sigma Agent. */
  onOpenProject?: (projectId: string) => void;
};

/**
 * Idea Studio: entrevista conversacional -> briefing -> Sigma Agent.
 * Usa a estrutura universal de chat (AIChatLayout) do Design System.
 */
export function IdeaStudio({ ideaId, onOpen, onOpenProject }: IdeaStudioProps) {
  const qc = useQueryClient();
  const session = useSession();
  const ideas = useIdeas();
  const detail = useIdea(ideaId);
  const idea = detail.data;

  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<{ message: string; retry: boolean } | null>(null);
  const [query, setQuery] = useState("");
  const [toDelete, setToDelete] = useState<{ id: string; title: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setActionError(null);
  }, [ideaId]);

  const handleFailure = async (e: unknown, id?: string) => {
    if (id) await qc.invalidateQueries({ queryKey: ideaKeys.detail(id) });
    const retry = e instanceof ApiRequestError && e.code !== "validation_error";
    setError({ message: errorMessage(e), retry });
  };

  /* ---------------- Mutações ---------------- */

  const retry = useIdeaMutation((id: string) => ideasApi.retry(id));
  const regenerate = useIdeaMutation((id: string) => ideasApi.generateBriefing(id));
  const confirm = useIdeaMutation((id: string) => ideasApi.confirm(id));
  const saveBriefing = useIdeaMutation((v: { id: string; data: Parameters<typeof ideasApi.updateBriefing>[1]; baseVersion: number }) =>
    ideasApi.updateBriefing(v.id, v.data, v.baseVersion),
  );
  const duplicate = useIdeaMutation((id: string) => ideasApi.duplicate(id));
  const sigma = useIdeaMutation(async (id: string) => (await ideasApi.sendToSigma(id)).idea);

  const submit = async ({ text, files }: ComposerSubmit) => {
    setError(null);
    setPending({ text, attachments: [], phase: files.length ? "uploading" : "thinking" });
    let attachments: AttachmentDTO[] = [];
    try {
      attachments = await Promise.all(files.map((f) => ideasApi.upload(f)));
    } catch (e) {
      setPending(null);
      setError({ message: `Não foi possível enviar o anexo: ${errorMessage(e)}`, retry: false });
      return;
    }
    setPending({ text, attachments, phase: "thinking" });

    let id = ideaId;
    try {
      if (!id) {
        const created = await ideasApi.createEmpty();
        qc.setQueryData(ideaKeys.detail(created.id), created);
        id = created.id;
        onOpen(id);
      }
      const updated = await ideasApi.send(id, text, attachments.map((a) => a.id));
      setPending(null);
      qc.setQueryData(ideaKeys.detail(id), updated);
    } catch (e) {
      setPending(null);
      await handleFailure(e, id);
    } finally {
      void qc.invalidateQueries({ queryKey: ideaKeys.list, exact: true });
    }
  };

  const runAction = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      setActionError(errorMessage(e));
    }
  };

  /* ---------------- Histórico ---------------- */

  const history = useMemo(() => {
    const items = (ideas.data ?? [])
      .filter((i) => i.title.toLowerCase().includes(query.trim().toLowerCase()))
      .map((i) => ({ id: i.id, title: i.title, subtitle: STATUS_LABELS[i.status], updatedAt: i.updatedAt }));
    return groupConversationsByDate(items);
  }, [ideas.data, query]);

  const sidebar = (
    <ChatSidebar title="Ideias" newChatLabel="Nova ideia" onNewChat={() => onOpen(null)} onSearch={setQuery}>
      {ideas.isLoading ? (
        <LoadingState label="Carregando ideias…" />
      ) : ideas.isError ? (
        <ErrorState title="Não foi possível carregar" description={errorMessage(ideas.error)} onRetry={() => void ideas.refetch()} />
      ) : (
        <ChatHistory
          groups={history}
          activeId={ideaId}
          onSelect={(id) => onOpen(id)}
          emptyLabel={query ? "Nenhuma ideia encontrada" : "Suas ideias aparecerão aqui"}
          renderActions={(item) => (
            <ActionMenu
              label={`Ações de ${item.title}`}
              items={[
                {
                  label: "Duplicar",
                  icon: <Copy size={15} />,
                  onSelect: () => void runAction(async () => onOpen((await duplicate.mutateAsync(item.id)).id)),
                },
                { label: "Excluir", icon: <Trash2 size={15} />, danger: true, onSelect: () => setToDelete({ id: item.id, title: item.title }) },
              ]}
            />
          )}
        />
      )}
    </ChatSidebar>
  );

  /* ---------------- Conteúdo ---------------- */

  const generating = pending?.phase === "thinking" || retry.isPending || regenerate.isPending;
  const generatingLabel = regenerate.isPending
    ? "Organizando o briefing"
    : idea?.briefing
      ? "Revisando o briefing"
      : "Pensando na próxima pergunta";

  const aiOff = session.data && !session.data.aiConfigured;
  const composerTop = (
    <div className="flex flex-col gap-2">
      {aiOff && (
        <InlineAlert tone="warning">
          A IA ainda não está configurada neste ambiente (chave da API ausente). Suas mensagens ficam salvas e serão respondidas quando ela for configurada.
        </InlineAlert>
      )}
      {error && (
        <InlineAlert className="flex items-center justify-between gap-3">
          <span>{error.message}</span>
          {error.retry && ideaId && (
            <Button
              variant="outline"
              size="sm"
              loading={retry.isPending}
              onClick={() => {
                setError(null);
                retry.mutate(ideaId, { onError: (e) => void handleFailure(e, ideaId) });
              }}
            >
              Tentar novamente
            </Button>
          )}
        </InlineAlert>
      )}
    </div>
  );

  const composer = (
    <ChatComposer
      key={ideaId ?? "new"}
      autoFocus
      draftKey={`idea.${ideaId ?? "new"}`}
      onSubmit={submit}
      isGenerating={Boolean(pending) || retry.isPending || regenerate.isPending}
      placeholder={
        !idea
          ? "Descreva sua ideia de vídeo, canal ou série…"
          : idea.briefing
            ? "Peça ajustes no briefing ou tire dúvidas…"
            : "Responda ou acrescente detalhes…"
      }
      attachments={{ accept: ".pdf,.txt,.md,.csv,.json,.docx,image/*,audio/*,video/*", maxFiles: 10 }}
    />
  );

  const aside = idea ? (
    idea.briefing ? (
      <BriefingPanel
        key={idea.id}
        idea={idea}
        briefing={idea.briefing}
        onSave={(data, baseVersion) => saveBriefing.mutateAsync({ id: idea.id, data, baseVersion })}
        onConflict={() => void qc.invalidateQueries({ queryKey: ideaKeys.detail(idea.id) })}
        onConfirm={() => void runAction(() => confirm.mutateAsync(idea.id))}
        onSendToSigma={() => void runAction(() => sigma.mutateAsync(idea.id))}
        onRegenerate={() => void runAction(() => regenerate.mutateAsync(idea.id))}
        busy={confirm.isPending ? "confirm" : sigma.isPending ? "sigma" : regenerate.isPending ? "regenerate" : null}
        error={actionError}
      />
    ) : (
      <InterviewProgress
        idea={idea}
        generating={regenerate.isPending}
        onGenerate={() => {
          setError(null);
          regenerate.mutate(idea.id, { onError: (e) => void handleFailure(e, idea.id) });
        }}
      />
    )
  ) : undefined;

  const showLoading = Boolean(ideaId) && detail.isLoading;
  const notFound = detail.isError;
  const isEmpty = !ideaId && !pending;

  return (
    <>
      <AIChatLayout
        history={sidebar}
        aside={aside}
        isEmpty={isEmpty}
        scrollKey={`${idea?.messages.length ?? 0}-${pending ? 1 : 0}-${generating}`}
        composerTop={composerTop}
        footnote="O Idea Studio salva cada mensagem automaticamente."
        header={
          <ChatHeader
            title={idea?.title ?? (ideaId ? "" : "Idea Studio")}
            subtitle={idea ? STATUS_LABELS[idea.status] : "Transforme ideias em projetos"}
            actions={
              idea && (
                <>
                  {idea.projectId && onOpenProject && (
                    <Button variant="secondary" size="sm" rightIcon={<ArrowRight size={14} />} onClick={() => onOpenProject(idea.projectId!)}>
                      Abrir no Sigma
                    </Button>
                  )}
                  <AsideToggle label={idea.briefing ? "Briefing" : "Progresso"} />
                </>
              )
            }
          />
        }
        emptyState={
          <div className="flex flex-col items-center text-center">
            <LogoMark size={36} className="mb-6 animate-scale-in" />
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Qual é a sua próxima ideia?</h1>
            <p className="mt-3 max-w-lg text-fg-muted">
              Conte do seu jeito. Vou fazer algumas perguntas, uma de cada vez, e organizar tudo em um briefing pronto para o Sigma Agent.
            </p>
            {aiOff && <InlineAlert tone="warning" className="mt-6 text-left">A IA ainda não está configurada neste ambiente. Você pode registrar a ideia; ela será respondida quando a IA for configurada.</InlineAlert>}
            <div className="mt-8 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
              {EXAMPLES.map((ex) => (
                <Card
                  key={ex.title}
                  variant="interactive"
                  padding="sm"
                  role="button"
                  tabIndex={0}
                  onClick={() => void submit({ text: ex.text, files: [] })}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), void submit({ text: ex.text, files: [] }))}
                  className="px-4 py-3.5 text-left"
                >
                  <div className="text-sm font-medium text-fg">{ex.title}</div>
                  <div className="mt-0.5 line-clamp-2 text-xs text-fg-subtle">{ex.text}</div>
                </Card>
              ))}
            </div>
          </div>
        }
        composer={composer}
      >
        {showLoading && <LoadingState label="Abrindo ideia…" />}
        {notFound && <ErrorState title="Ideia não encontrada" description="Ela pode ter sido excluída." onRetry={() => onOpen(null)} retryLabel="Voltar ao início" />}

        {idea?.messages.map((m) => {
          if (m.kind === "event" || m.role === "system") {
            return (
              <ChatMessage key={m.id} role="system">
                <span className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1">{m.content}</span>
              </ChatMessage>
            );
          }
          if (m.role === "user") {
            return (
              <ChatMessage key={m.id} role="user" attachments={m.attachments} actions={m.content && <MessageActions copyText={m.content} />}>
                {m.content}
              </ChatMessage>
            );
          }
          return (
            <ChatMessage key={m.id} role="assistant" author={{ name: "Idea Studio" }} actions={<MessageActions copyText={m.content} />}>
              {m.content}
              {m.kind === "briefing" && idea.briefing && (
                <Card variant="highlight" padding="sm" className="mt-4 whitespace-normal px-4 py-3.5">
                  <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-fg-subtle">
                    <FileText size={14} /> Briefing v{m.briefingVersion}
                    {m.briefingVersion === idea.briefing.version ? (
                      <BriefingStatusBadge briefing={idea.briefing} ideaStatus={idea.status} />
                    ) : (
                      <Badge tone="outline">Versão anterior</Badge>
                    )}
                  </div>
                  {m.briefingVersion === idea.briefing.version && (
                    <>
                      <div className="mt-2 text-base font-medium">{idea.briefing.data.projectName}</div>
                      <p className="mt-1 text-sm text-fg-muted">{idea.briefing.data.coreIdea}</p>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {[idea.briefing.data.format, idea.briefing.data.estimatedDuration, idea.briefing.data.targetAudience]
                          .filter(Boolean)
                          .map((x) => (
                            <Badge key={x} className="max-w-full truncate">{x}</Badge>
                          ))}
                      </div>
                      <div className="mt-3">
                        <OpenBriefingButton />
                      </div>
                    </>
                  )}
                </Card>
              )}
            </ChatMessage>
          );
        })}

        {pending && (pending.text || pending.attachments.length > 0) && (
          <ChatMessage role="user" attachments={pending.attachments}>
            {pending.text}
          </ChatMessage>
        )}
        {pending?.phase === "uploading" && <GenerationIndicator label="Enviando anexos" className="pl-11 sm:pl-12" />}
        {generating && <GenerationIndicator label={generatingLabel} className="pl-11 sm:pl-12" />}
      </AIChatLayout>

      <ConfirmDialog
        open={Boolean(toDelete)}
        onClose={() => setToDelete(null)}
        title="Excluir ideia?"
        description={<>“{toDelete?.title}” e sua conversa deixarão de aparecer no histórico. Projetos já enviados ao Sigma Agent não são afetados.</>}
        confirmLabel="Excluir"
        onConfirm={() =>
          void runAction(async () => {
            const id = toDelete!.id;
            await ideasApi.remove(id);
            setToDelete(null);
            if (id === ideaId) onOpen(null);
            await qc.invalidateQueries({ queryKey: ideaKeys.list, exact: true });
            // Após sair da tela da ideia, para não buscá-la de novo.
            setTimeout(() => qc.removeQueries({ queryKey: ideaKeys.detail(id) }), 0);
          })
        }
      />
    </>
  );
}
