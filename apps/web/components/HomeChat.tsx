"use client";
import { useEffect, useRef, useState } from "react";
import {
  AIChatLayout, AgentSelector, Card, ChatComposer, ChatHeader, ChatHistory, ChatMessage, ChatSidebar, GenerationIndicator,
  IconButton, LogoMark, MessageActions, ModelSelector, Slogan, VoiceControls, groupConversationsByDate,
  type AttachmentInfo, type ComposerSubmit, type Feedback,
} from "@seo-master/ui";
import { ArrowRight, Plus } from "@seo-master/ui/icons";
import { demoAgents, demoHistory, demoModels, suggestions } from "@/lib/demo-data";

type Msg = {
  id: string;
  role: "user" | "assistant";
  text: string;
  status?: "complete" | "streaming" | "error";
  attachments?: AttachmentInfo[];
  feedback?: Feedback;
  agentId?: string;
};

const DEMO_REPLY =
  "Esta é uma resposta de demonstração do Design System.\n\nQuando o motor de agentes for conectado, o Sigma Agent vai entender o seu objetivo, montar um plano e distribuir as tarefas entre os agentes da equipe — e você acompanha cada etapa por aqui e no Agent Canvas.";

let seq = 0;
const uid = () => `m${++seq}`;

export function HomeChat() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [phase, setPhase] = useState<"idle" | "thinking" | "streaming">("idle");
  const [agent, setAgent] = useState("sigma");
  const [model, setModel] = useState("auto");
  const [voice, setVoice] = useState<"idle" | "listening">("idle");
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string>();
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const currentAgent = demoAgents.find((a) => a.id === agent)!;

  const stop = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setPhase("idle");
    setMessages((m) => m.map((x) => (x.status === "streaming" ? { ...x, status: "complete" } : x)));
  };

  const respond = () => {
    setPhase("thinking");
    timers.current.push(
      setTimeout(() => {
        const id = uid();
        setPhase("streaming");
        setMessages((m) => [...m, { id, role: "assistant", text: "", status: "streaming", agentId: agent }]);
        const words = DEMO_REPLY.split(/(\s+)/);
        words.forEach((_, i) =>
          timers.current.push(
            setTimeout(() => {
              const done = i === words.length - 1;
              setMessages((m) =>
                m.map((x) => (x.id === id ? { ...x, text: words.slice(0, i + 1).join(""), status: done ? "complete" : "streaming" } : x)),
              );
              if (done) setPhase("idle");
            }, i * 28),
          ),
        );
      }, 1100),
    );
  };

  const send = ({ text, files }: ComposerSubmit) => {
    setMessages((m) => [
      ...m,
      { id: uid(), role: "user", text, attachments: files.map((f, i) => ({ id: String(i), name: f.name, size: f.size, type: f.type })) },
    ]);
    respond();
  };

  const newChat = () => {
    stop();
    setMessages([]);
    setActiveId(undefined);
  };

  const history = groupConversationsByDate(demoHistory.filter((c) => c.title.toLowerCase().includes(query.toLowerCase())));

  const composer = (
    <ChatComposer
      autoFocus
      onSubmit={send}
      isGenerating={phase !== "idle"}
      onStop={stop}
      placeholder={`Fale com ${currentAgent.name}…`}
      leftControls={<AgentSelector agents={demoAgents} value={agent} onChange={setAgent} />}
      rightControls={
        <>
          <ModelSelector models={demoModels} value={model} onChange={setModel} />
          <VoiceControls status={voice} onStart={() => setVoice("listening")} onStop={() => setVoice("idle")} />
        </>
      }
    />
  );

  return (
    <AIChatLayout
      history={
        <ChatSidebar onNewChat={newChat} onSearch={setQuery}>
          <ChatHistory groups={history} activeId={activeId} onSelect={setActiveId} />
        </ChatSidebar>
      }
      header={
        <ChatHeader
          title={messages.length ? "Nova conversa" : undefined}
          subtitle={messages.length ? `${currentAgent.name} · demonstração` : undefined}
          actions={<IconButton label="Nova conversa" icon={<Plus size={18} />} onClick={newChat} />}
        />
      }
      isEmpty={messages.length === 0}
      scrollKey={messages.map((m) => m.text.length).join()}
      footnote="Ambiente de demonstração — a IA ainda não está conectada."
      emptyState={
        <div className="flex flex-col items-center text-center">
          <LogoMark size={44} className="mb-8 animate-scale-in" />
          <Slogan />
          <p className="mt-6 max-w-md text-fg-muted">Apresente uma ideia. Sua equipe de agentes transforma em projeto, conteúdo e crescimento.</p>
          <div className="mt-10 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
            {suggestions.map((s) => (
              <Card
                key={s.title}
                variant="interactive"
                padding="sm"
                role="button"
                tabIndex={0}
                onClick={() => send({ text: s.title, files: [] })}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), send({ text: s.title, files: [] }))}
                className="group flex items-center gap-3 px-4 py-3.5 text-left"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-fg">{s.title}</div>
                  <div className="mt-0.5 text-xs text-fg-subtle">{s.description}</div>
                </div>
                <ArrowRight size={16} className="text-fg-subtle transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-fg" />
              </Card>
            ))}
          </div>
        </div>
      }
      composer={composer}
    >
      {messages.map((m) => {
        if (m.role === "user") {
          return (
            <ChatMessage key={m.id} role="user" attachments={m.attachments} actions={<MessageActions copyText={m.text} />}>
              {m.text}
            </ChatMessage>
          );
        }
        const a = demoAgents.find((x) => x.id === m.agentId) ?? currentAgent;
        return (
          <ChatMessage
            key={m.id}
            role="assistant"
            author={{ name: a.name, kind: a.kind, detail: demoModels.find((x) => x.id === model)?.name }}
            status={m.status}
            actions={
              <MessageActions
                copyText={m.text}
                onRegenerate={respond}
                feedback={m.feedback ?? null}
                onFeedback={(f) => setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, feedback: f } : x)))}
              />
            }
          >
            {m.text}
          </ChatMessage>
        );
      })}
      {phase === "thinking" && <GenerationIndicator label={`${currentAgent.name} está pensando`} step="Organizando o plano" className="pl-11 sm:pl-12" />}
    </AIChatLayout>
  );
}
