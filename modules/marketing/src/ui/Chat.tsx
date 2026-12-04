"use client";
import { useEffect, useState } from "react";
import { AIChatLayout, Badge, ChatComposer, ChatHeader, ChatMessage, ChatSidebar, EmptyState, GenerationIndicator, IconButton, InlineAlert, Markdown, cn, errorMessage } from "@seo-master/ui";
import { Megaphone, Trash2 } from "@seo-master/ui/icons";
import { mktApi, pollList, useMkt, useMktMutation } from "./api";

const SUGGESTIONS = ["Como está o crescimento de usuários neste mês?", "Quais funcionalidades têm pouco uso e por quê?", "Onde estamos gastando mais com IA?", "Sugira uma campanha para converter usuários gratuitos."];

/** Chat exclusivo do administrador, no padrão de chat do SEO Master. */
export function MarketingChat({ onOpen }: { onOpen: (tab: string) => void }) {
  const convs = useMkt(["conversations"], mktApi.conversations, { poll: pollList });
  const [convId, setConvId] = useState<string | null>(null);
  const msgs = useMkt(["messages", convId], () => mktApi.messages(convId!), { enabled: !!convId, poll: (d) => !!d?.some((m) => m.status === "pending") });
  const [err, setErr] = useState<string | null>(null);
  const create = useMktMutation(() => mktApi.createConversation());
  const send = useMktMutation((a: { id: string; text: string }) => mktApi.send(a.id, a.text));
  const archive = useMktMutation((id: string) => mktApi.archiveConversation(id));
  useEffect(() => {
    if (!convId && convs.data?.[0]) setConvId(convs.data[0].id);
  }, [convs.data, convId]);
  const submit = async (text: string) => {
    setErr(null);
    try {
      const id = convId ?? (await create.mutateAsync(undefined)).id;
      setConvId(id);
      await send.mutateAsync({ id, text });
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  const newChat = async () => setConvId((await create.mutateAsync(undefined)).id);
  const messages = msgs.data ?? [];
  const generating = messages.some((m) => m.status === "pending");
  const current = convs.data?.find((c) => c.id === convId);
  return (
    <div className="h-[calc(100dvh-12rem)] min-h-[32rem] overflow-hidden rounded-lg border border-line" data-testid="mkt-chat">
      <AIChatLayout
        history={
          <ChatSidebar title="Conversas do Marketing AI" newChatLabel="Nova conversa" onNewChat={() => void newChat()}>
            <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3" aria-label="Conversas">
              {(convs.data ?? []).map((c) => (
                <li key={c.id} className="flex items-center gap-1">
                  <button type="button" onClick={() => setConvId(c.id)} className={cn("min-w-0 flex-1 truncate rounded px-2 py-1 text-left text-sm hover:bg-ink-850", convId === c.id && "bg-ink-850")}>{c.title}</button>
                  <IconButton size="icon-sm" label={`Arquivar conversa ${c.title}`} icon={<Trash2 size={12} />} onClick={() => archive.mutate(c.id, { onSuccess: () => convId === c.id && setConvId(null) })} />
                </li>
              ))}
              {convs.data?.length === 0 && <li className="px-2 text-xs text-fg-subtle">Nenhuma conversa ainda.</li>}
            </ul>
          </ChatSidebar>
        }
        header={<ChatHeader title={current?.title ?? "Marketing AI"} subtitle="Consultor do negócio · dados agregados da plataforma" actions={<Badge tone="outline">Ações só com sua aprovação</Badge>} />}
        isEmpty={!messages.length}
        emptyState={
          <div className="flex flex-col items-center gap-4">
            <EmptyState icon={<Megaphone size={22} />} title="Marketing AI" description="Pergunte sobre crescimento, uso das funcionalidades, custos, campanhas e concorrentes. As respostas usam apenas indicadores agregados e separam fatos de hipóteses." />
            <div className="flex max-w-2xl flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => void submit(s)} className="rounded-full border border-line px-3 py-1 text-xs text-fg-muted hover:bg-ink-850">{s}</button>)}
            </div>
          </div>
        }
        scrollKey={`${convId}-${messages.length}-${messages.at(-1)?.status}`}
        composer={<ChatComposer attachments={false} onSubmit={({ text }) => text.trim() && void submit(text.trim())} isGenerating={generating || send.isPending} placeholder="Pergunte ao Marketing AI…" />}
        footnote="Respostas baseadas em indicadores agregados (sem conversas, arquivos ou dados pessoais dos usuários). O uso de IA é registrado como custo interno."
      >
        {messages.map((m) =>
          m.role === "user" ? (
            <ChatMessage key={m.id} role="user">{m.content}</ChatMessage>
          ) : m.status === "pending" ? (
            <GenerationIndicator key={m.id} label="Consultando os indicadores e respondendo" />
          ) : (
            <ChatMessage key={m.id} role="assistant" author={{ name: "Marketing AI" }} status={m.status === "failed" ? "error" : "complete"} errorMessage={m.error ?? undefined}>
              {m.status === "done" && (
                <div data-testid="mkt-answer">
                  <Markdown>{m.content}</Markdown>
                  {m.facts.length > 0 && (
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer text-fg-subtle">Dados usados ({m.facts.length})</summary>
                      <ul className="mt-1 flex flex-col gap-0.5">{m.facts.map((f) => <li key={f.id}><span className="font-mono text-fg-subtle">{f.id}</span> {f.text}</li>)}</ul>
                    </details>
                  )}
                  {m.actions.length > 0 && (
                    <div className="mt-2 rounded-md border border-warning/40 p-2 text-xs" data-testid="proposed-actions">
                      <p className="font-medium text-warning">Ações propostas — aguardam sua aprovação</p>
                      <ul className="mt-1 flex flex-col gap-0.5">{m.actions.map((a) => <li key={a.id}>{a.title} <Badge tone={a.status === "pending" ? "warning" : "outline"}>{a.status === "pending" ? "Pendente" : a.status === "approved" ? "Aprovada" : a.status === "rejected" ? "Recusada" : "Cancelada"}</Badge></li>)}</ul>
                      <button type="button" className="mt-1 text-brand hover:underline" onClick={() => onOpen("recomendacoes")}>Revisar em Recomendações</button>
                    </div>
                  )}
                </div>
              )}
            </ChatMessage>
          ),
        )}
        {err && <InlineAlert>{err}</InlineAlert>}
      </AIChatLayout>
    </div>
  );
}
