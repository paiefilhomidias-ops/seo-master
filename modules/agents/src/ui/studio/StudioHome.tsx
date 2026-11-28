"use client";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AIChatLayout,
  Badge,
  Button,
  Card,
  ChatComposer,
  ChatHeader,
  ChatMessage,
  EmptyState,
  ErrorState,
  GenerationIndicator,
  InlineAlert,
  LoadingState,
  cn,
  errorMessage,
} from "@seo-master/ui";
import { ArrowRight, Check, Circle, Plus, Sparkles, Wand2, Workflow } from "@seo-master/ui/icons";
import type { CustomAgentConfig, InterviewOutput } from "@seo-master/contracts";
import { AgentIcon, AgentsNav, type LinkComp } from "../shared";
import { fileUrl, studioApi, studioKeys, useStudioAgents } from "./api";
import { defaultAgentConfig } from "./defaults";

/** Avatar do agente: imagem gerada/enviada ou ícone. */
export function StudioAvatar({ avatar, size = 40, active = true }: { avatar: { icon: string; fileId: string | null }; size?: number; active?: boolean }) {
  if (avatar.fileId) {
    return (
      <span className={cn("relative inline-block shrink-0 overflow-hidden rounded-lg border bg-ink-800", active ? "border-line-strong" : "border-line opacity-70")} style={{ width: size, height: size }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={fileUrl(avatar.fileId)} alt="" className="size-full object-cover" />
      </span>
    );
  }
  return <AgentIcon name={avatar.icon} size={size} active={active} />;
}

const STATUS = { draft: { label: "Rascunho", tone: "outline" as const }, active: { label: "Ativo", tone: "success" as const }, inactive: { label: "Desativado", tone: "outline" as const } };

/* =====================================================================
 * Início do Studio: agentes próprios e formas de criação
 * ===================================================================== */

export function StudioHome({ Link, onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const qc = useQueryClient();
  const agents = useStudioAgents();
  const [category, setCategory] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const categories = [...new Set((agents.data ?? []).map((a) => a.category))];
  const list = (agents.data ?? []).filter((a) => category === "all" || a.category === category);

  const createAdvanced = async () => {
    setBusy(true);
    setError(null);
    try {
      const a = await studioApi.create(defaultAgentConfig(), "Criação (configuração avançada)");
      await qc.invalidateQueries({ queryKey: ["agents"] });
      onNavigate(`/agentes/studio/${a.id}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const importFile = async (file: File) => {
    setError(null);
    try {
      const payload = JSON.parse(await file.text());
      const a = await studioApi.importConfig(payload);
      await qc.invalidateQueries({ queryKey: ["agents"] });
      onNavigate(`/agentes/studio/${a.id}`);
    } catch (e) {
      setError(e instanceof SyntaxError ? "Arquivo inválido." : errorMessage(e));
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <AgentsNav current="studio" Link={Link} />
      <header className="mt-8 flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">AI Agent Studio</h1>
        <p className="max-w-2xl text-fg-muted">Crie agentes com identidade, instruções, modelo, ferramentas, memória e autonomia próprios. Teste antes de ativar — agentes ativos trabalham com o Sigma nos seus projetos.</p>
      </header>

      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {[
          { icon: <Sparkles size={22} />, title: "Criador simplificado", text: "Converse com a IA e receba uma configuração pronta.", action: () => onNavigate("/agentes/studio/novo") },
          { icon: <Wand2 size={22} />, title: "Configuração avançada", text: "Controle cada detalhe: identidade, instruções, modelo, ferramentas e permissões.", action: () => void createAdvanced() },
          { icon: <Workflow size={22} />, title: "Workflows", text: "Monte fluxos executáveis com agentes, condições e ramificações.", action: () => onNavigate("/agentes/studio/workflows") },
        ].map((c) => (
          <Card key={c.title} variant="interactive" padding="md" role="button" tabIndex={0} aria-busy={busy || undefined} onClick={c.action} onKeyDown={(e) => e.key === "Enter" && c.action()} className="flex flex-col items-start gap-3 text-left">
            <span className="grid size-11 place-items-center rounded-lg border border-line-strong bg-graphite text-fg">{c.icon}</span>
            <span className="font-medium">{c.title}</span>
            <span className="text-sm text-fg-subtle">{c.text}</span>
          </Card>
        ))}
      </div>
      {error && <InlineAlert className="mt-4">{error}</InlineAlert>}

      <section className="mt-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold tracking-tight">Seus agentes</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {["all", ...categories].map((c) => (
              <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={cn("h-8 rounded-md border px-3 text-sm focus-visible:focus-ring", category === c ? "border-brand-line bg-ink-800 text-fg" : "border-line text-fg-subtle hover:text-fg")}>
                {c === "all" ? "Todas" : c}
              </button>
            ))}
            <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>Importar</Button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden data-testid="import-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
          </div>
        </div>
        {agents.isLoading ? (
          <LoadingState label="Carregando agentes…" />
        ) : agents.isError ? (
          <ErrorState description={errorMessage(agents.error)} onRetry={() => void agents.refetch()} />
        ) : !list.length ? (
          <EmptyState icon={<Wand2 size={20} />} title="Nenhum agente criado ainda" description="Use o criador simplificado ou a configuração avançada para começar." />
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((a) => (
              <Card key={a.id} variant="interactive" padding="md" role="link" tabIndex={0} aria-label={`Editar ${a.name}`} onClick={() => onNavigate(`/agentes/studio/${a.id}`)} onKeyDown={(e) => e.key === "Enter" && onNavigate(`/agentes/studio/${a.id}`)} className="flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <StudioAvatar avatar={a.avatar} active={a.status === "active"} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{a.name}</div>
                    <div className="truncate text-xs text-fg-subtle">{a.category} · v{a.version}</div>
                  </div>
                  <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
                </div>
                <p className="line-clamp-2 text-sm text-fg-muted">{a.role}</p>
                <div className="mt-auto flex items-center justify-between text-xs text-fg-subtle">
                  <span>{a.lastTest ? `Último teste: ${a.lastTest.score.toFixed(1)}/10` : "Ainda não testado"}</span>
                  <ArrowRight size={14} />
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/* =====================================================================
 * Criador simplificado: entrevista conversacional → configuração
 * ===================================================================== */

const TOPICS: { id: InterviewOutput["covered"][number]; label: string }[] = [
  { id: "function", label: "Função" },
  { id: "specialty", label: "Especialidade" },
  { id: "tasks", label: "Tarefas" },
  { id: "personality", label: "Personalidade" },
  { id: "tools", label: "Ferramentas" },
  { id: "limitations", label: "Limitações" },
];

export function SimpleCreator({ onNavigate }: { onNavigate: (href: string) => void }) {
  const qc = useQueryClient();
  const [turns, setTurns] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [state, setState] = useState<InterviewOutput | null>(null);
  const [busy, setBusy] = useState<"chat" | "generate" | "create" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<CustomAgentConfig | null>(null);

  const send = async (text: string) => {
    const next = [...turns, { role: "user" as const, content: text }];
    setTurns(next);
    setBusy("chat");
    setError(null);
    try {
      const out = await studioApi.interview(next);
      setTurns([...next, { role: "assistant", content: out.reply }]);
      setState(out);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const generate = async () => {
    setBusy("generate");
    setError(null);
    try {
      setProposal(await studioApi.generate(turns));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const create = async () => {
    if (!proposal) return;
    setBusy("create");
    setError(null);
    try {
      const a = await studioApi.create(proposal, "Criação (criador simplificado)");
      await qc.invalidateQueries({ queryKey: ["agents"] });
      onNavigate(`/agentes/studio/${a.id}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  };

  const covered = new Set(state?.covered ?? []);
  const aside = (
    <div className="flex h-full flex-col overflow-y-auto p-5">
      <div className="text-xs uppercase tracking-wide text-fg-subtle">Entrevista</div>
      <ul className="mt-3 flex flex-col gap-2">
        {TOPICS.map((t) => (
          <li key={t.id} className={cn("flex items-center gap-2 text-sm", covered.has(t.id) ? "text-fg" : "text-fg-subtle")}>
            {covered.has(t.id) ? <Check size={14} className="text-success" /> : <Circle size={10} />} {t.label}
          </li>
        ))}
      </ul>
      <Button className="mt-6" variant={state?.ready ? "primary" : "secondary"} disabled={turns.length < 2} loading={busy === "generate"} leftIcon={<Sparkles size={16} />} onClick={() => void generate()}>
        Gerar configuração
      </Button>
      {proposal && (
        <Card variant="highlight" padding="md" className="mt-5 flex flex-col gap-3">
          <div className="text-xs uppercase tracking-wide text-fg-subtle">Configuração proposta</div>
          <div className="text-lg font-semibold">{proposal.identity.name}</div>
          <p className="text-sm text-fg-muted">{proposal.identity.description}</p>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <dt className="text-fg-subtle">Especialidade</dt><dd>{proposal.identity.specialty}</dd>
            <dt className="text-fg-subtle">Modelo</dt><dd>{proposal.model.primary}</dd>
            <dt className="text-fg-subtle">Ferramentas</dt><dd>{proposal.tools.join(", ") || "—"}</dd>
            <dt className="text-fg-subtle">Autonomia</dt><dd>{proposal.autonomy}</dd>
          </dl>
          <Button variant="primary" loading={busy === "create"} leftIcon={<Plus size={16} />} onClick={() => void create()}>Criar agente e abrir editor</Button>
          <p className="text-xs text-fg-subtle">O agente é criado como rascunho. Revise, teste e ative no editor.</p>
        </Card>
      )}
    </div>
  );

  return (
    <AIChatLayout
      aside={aside}
      isEmpty={!turns.length}
      scrollKey={turns.length}
      header={<ChatHeader title="Criador simplificado" subtitle="AI Agent Studio" />}
      composerTop={error ? <InlineAlert>{error}</InlineAlert> : undefined}
      emptyState={
        <div className="flex flex-col items-center text-center">
          <span className="mb-5 grid size-12 place-items-center rounded-lg border border-line-strong bg-graphite"><Sparkles size={22} /></span>
          <h1 className="text-3xl font-semibold tracking-tight">Que agente você quer criar?</h1>
          <p className="mt-3 max-w-lg text-fg-muted">Descreva o que ele deve fazer. Vou perguntar o essencial — uma coisa por vez — e montar a configuração inicial para você revisar.</p>
        </div>
      }
      composer={<ChatComposer autoFocus draftKey="studio.creator" attachments={false} onSubmit={({ text }) => void send(text)} isGenerating={busy === "chat"} placeholder="Ex.: um agente que revisa roteiros mantendo o tom do meu canal…" />}
    >
      {turns.map((t, i) => (
        <ChatMessage key={i} role={t.role === "user" ? "user" : "assistant"} author={t.role === "assistant" ? { name: "Assistente do Studio" } : undefined}>{t.content}</ChatMessage>
      ))}
      {busy === "chat" && <GenerationIndicator label="Pensando na próxima pergunta" className="pl-11 sm:pl-12" />}
      {busy === "generate" && <GenerationIndicator label="Montando a configuração do agente" className="pl-11 sm:pl-12" />}
    </AIChatLayout>
  );
}

export const studioListKey = studioKeys.list;
