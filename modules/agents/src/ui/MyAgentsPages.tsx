"use client";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AIChatLayout,
  Badge,
  Button,
  Card,
  ChatComposer,
  ChatHeader,
  ChatHistory,
  ChatMessage,
  ChatSidebar,
  EmptyState,
  ErrorState,
  GenerationIndicator,
  InlineAlert,
  LoadingState,
  Markdown,
  MessageActions,
  Select,
  SegmentedControl,
  Tabs,
  TabPanel,
  Textarea,
  errorMessage,
  groupConversationsByDate,
  useChatLayout,
  type ComposerSubmit,
} from "@seo-master/ui";
import { ArrowRight, Bot, PanelRight, Plus, Trash2 } from "@seo-master/ui/icons";
import type { AttachmentDTO, HireDetailDTO } from "@seo-master/contracts";
import { agentKeys, agentsApi, useAgentsMutation, useConversation, useHireDetail, useHires } from "./api";
import { AgentIcon, AgentsNav, fmtDate, type LinkComp } from "./shared";

/* =====================================================================
 * Meus Agentes
 * ===================================================================== */

export function MyAgentsPage({ Link, onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const hires = useHires();
  const toggle = useAgentsMutation((v: { id: string; status: "active" | "inactive" }) => agentsApi.setStatus(v.id, v.status));
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <AgentsNav current="mine" Link={Link} />
      <header className="mt-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Meus Agentes</h1>
          <p className="mt-1 text-fg-muted">Agentes contratados e criados por você. Controle onde trabalham, quanto consomem e como se comportam.</p>
        </div>
        <Button variant="secondary" leftIcon={<Plus size={16} />} onClick={() => onNavigate("/agentes/marketplace")}>Contratar agentes</Button>
      </header>
      {error && <InlineAlert className="mt-4">{error}</InlineAlert>}

      {hires.isLoading ? (
        <LoadingState label="Carregando seus agentes…" />
      ) : hires.isError ? (
        <ErrorState description={errorMessage(hires.error)} onRetry={() => void hires.refetch()} />
      ) : !hires.data!.length ? (
        <EmptyState
          icon={<Bot size={20} />}
          title="Você ainda não tem agentes"
          description="Contrate especialistas prontos no Marketplace (gratuito) ou crie o seu no AI Agent Studio."
          action={<Button variant="primary" onClick={() => onNavigate("/agentes/marketplace")}>Explorar o Marketplace</Button>}
        />
      ) : (
        <div className="mt-6 flex flex-col gap-3">
          {hires.data!.map((h) => (
            <Card key={h.hireId} padding="md" className="flex flex-col gap-4 md:flex-row md:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <AgentIcon name={h.agent.icon} active={h.status === "active"} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{h.agent.name}</span>
                    <Badge tone={h.status === "active" ? "success" : "outline"}>{h.status === "active" ? "Ativo" : "Desativado"}</Badge>
                    {h.agent.origin === "custom" && <Badge tone="outline">Próprio</Badge>}
                  </div>
                  <div className="mt-0.5 truncate text-sm text-fg-subtle">{h.agent.role}</div>
                  <div className="mt-1 text-xs text-fg-subtle">
                    {h.projects.length ? `Em ${h.projects.length} projeto(s): ${h.projects.map((p) => p.name).join(", ")}` : "Ainda não está em projetos"}
                  </div>
                </div>
              </div>
              <dl className="grid grid-cols-3 gap-4 text-center md:w-80">
                {[
                  ["Créditos (mês)", h.stats.creditsMonth.toLocaleString("pt-BR")],
                  ["Tarefas", String(h.stats.tasksDone)],
                  ["Último uso", h.stats.lastUsedAt ? new Date(h.stats.lastUsedAt).toLocaleDateString("pt-BR") : "—"],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-[11px] text-fg-subtle">{k}</dt>
                    <dd className="text-sm font-medium text-fg">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  loading={toggle.isPending && toggle.variables?.id === h.hireId}
                  onClick={() => {
                    setError(null);
                    toggle.mutate({ id: h.hireId, status: h.status === "active" ? "inactive" : "active" }, { onError: (e) => setError(errorMessage(e)) });
                  }}
                >
                  {h.status === "active" ? "Desativar" : "Ativar"}
                </Button>
                <Button variant="secondary" size="sm" rightIcon={<ArrowRight size={14} />} onClick={() => onNavigate(`/agentes/meus/${h.hireId}`)}>Abrir</Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

/* =====================================================================
 * Espaço do agente: conversa individual + projetos, uso e configurações
 * ===================================================================== */

function AsideToggle() {
  const { setAsideOpen } = useChatLayout();
  return <Button variant="ghost" size="sm" className="xl:hidden" leftIcon={<PanelRight size={16} />} onClick={() => setAsideOpen(true)}>Agente</Button>;
}

function AgentAside({ d, onNavigate }: { d: HireDetailDTO; onNavigate: (href: string) => void }) {
  const [tab, setTab] = useState("about");
  const [project, setProject] = useState("");
  const [extra, setExtra] = useState(d.settings.extraInstructions ?? "");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  useEffect(() => setExtra(d.settings.extraInstructions ?? ""), [d.settings.extraInstructions]);
  const status = useAgentsMutation((s: "active" | "inactive") => agentsApi.setStatus(d.hireId, s));
  const add = useAgentsMutation((pid: string) => agentsApi.addToProject(d.hireId, pid));
  const remove = useAgentsMutation((pid: string) => agentsApi.removeFromProject(d.hireId, pid));
  const save = useAgentsMutation((text: string) => agentsApi.settings(d.hireId, { extraInstructions: text }));
  const done = { onSuccess: () => setMsg({ tone: "success" as const, text: "Atualizado." }), onError: (e: unknown) => setMsg({ tone: "danger" as const, text: errorMessage(e) }) };
  const Label = ({ children }: { children: React.ReactNode }) => <div className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">{children}</div>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Tabs
        className="mr-12 xl:mr-0"
        value={tab}
        onChange={setTab}
        items={[
          { id: "about", label: "Sobre" },
          { id: "projects", label: "Projetos", badge: <span className="text-xs text-fg-subtle">{d.projects.length}</span> },
          { id: "usage", label: "Uso" },
          { id: "settings", label: "Configurações" },
        ]}
      />
      <TabPanel id={tab} className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {msg && <InlineAlert tone={msg.tone} className="mb-4">{msg.text}</InlineAlert>}
        {tab === "about" && (
          <div className="flex flex-col gap-5 text-sm">
            <p className="text-fg-muted">{d.agent.description}</p>
            <div>
              <Label>Capacidades</Label>
              <div className="flex flex-wrap gap-1.5">{d.agent.capabilities.map((c) => <Badge key={c}>{c}</Badge>)}</div>
            </div>
            <div>
              <Label>Ferramentas</Label>
              <ul className="flex flex-col gap-1">{d.agent.tools.map((t) => <li key={t.name} className={t.status === "available" ? "text-fg-muted" : "text-fg-subtle"}>{t.status === "available" ? "●" : "○"} {t.name}{t.status === "planned" ? " (em breve)" : ""}</li>)}</ul>
            </div>
            <div>
              <Label>Limitações</Label>
              <ul className="list-disc pl-5 text-fg-muted">{d.agent.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
            </div>
            {d.agent.origin === "custom" && (
              <Button variant="ghost" size="sm" className="self-start" rightIcon={<ArrowRight size={14} />} onClick={() => onNavigate(`/agentes/studio/${d.agent.slug.replace("custom-", "")}`)}>Editar no AI Agent Studio</Button>
            )}
            {d.agent.origin === "marketplace" && (
              <Button variant="ghost" size="sm" className="self-start" rightIcon={<ArrowRight size={14} />} onClick={() => onNavigate(`/agentes/marketplace/${d.agent.slug}`)}>Página no Marketplace</Button>
            )}
          </div>
        )}
        {tab === "projects" && (
          <div className="flex flex-col gap-5">
            <div>
              <Label>Autorizado em</Label>
              {d.projects.length === 0 ? (
                <p className="text-sm text-fg-subtle">Nenhum projeto. O Sigma só usa este agente nos projetos em que ele estiver autorizado.</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {d.projects.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 rounded-md border border-line bg-ink-850 px-3 py-2 text-sm">
                      <span className="truncate">{p.name}</span>
                      <Button variant="ghost" size="sm" leftIcon={<Trash2 size={14} />} loading={remove.isPending && remove.variables === p.id} onClick={() => remove.mutate(p.id, done)}>Remover</Button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-fg-subtle">Remover do projeto não apaga o histórico, as entregas nem a contratação.</p>
            </div>
            {d.status === "active" && d.availableProjects.some((p) => !p.authorized) && (
              <div className="flex flex-col gap-2">
                <Label>Adicionar a um projeto</Label>
                <Select label="Projeto" placement="bottom" value={project} onChange={setProject} options={d.availableProjects.filter((p) => !p.authorized).map((p) => ({ value: p.id, label: p.name }))} triggerClassName="w-full justify-between border border-line" className="w-full" />
                <Button variant="secondary" size="sm" disabled={!project} loading={add.isPending} onClick={() => add.mutate(project, { ...done, onSuccess: () => { setProject(""); done.onSuccess(); } })}>Autorizar</Button>
              </div>
            )}
            {d.tasks.length > 0 && (
              <div>
                <Label>Tarefas recentes</Label>
                <ul className="flex flex-col gap-1.5 text-sm">{d.tasks.map((t) => <li key={`${t.projectId}${t.key}`} className="text-fg-muted">{t.projectName} · {t.key} {t.title} <span className="text-fg-subtle">({t.status})</span></li>)}</ul>
              </div>
            )}
          </div>
        )}
        {tab === "usage" && (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-3 gap-2 text-center">
              {[["Créditos (mês)", d.stats.creditsMonth], ["Créditos (total)", d.stats.creditsTotal], ["Chamadas de IA", d.stats.aiCalls]].map(([k, v]) => (
                <div key={k} className="rounded-md border border-line bg-ink-850 px-2 py-2">
                  <div className="text-sm font-medium">{Number(v).toLocaleString("pt-BR")}</div>
                  <div className="text-[11px] text-fg-subtle">{k}</div>
                </div>
              ))}
            </div>
            <div>
              <Label>Histórico de utilização</Label>
              {d.usage.length === 0 ? (
                <p className="text-sm text-fg-subtle">Nenhum uso ainda. Contratar não consome créditos — só o uso.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-line text-sm">
                  {d.usage.map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-3 py-2">
                      <span className="min-w-0">
                        <span className="block truncate text-fg-muted">{u.purpose.startsWith("agents.chat") ? "Conversa individual" : `Tarefa no projeto ${u.projectName ?? ""}`}</span>
                        <span className="text-xs text-fg-subtle">{fmtDate(u.createdAt)} · {u.tokens.toLocaleString("pt-BR")} tokens</span>
                      </span>
                      <span className="shrink-0 text-fg">−{u.credits}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
        {tab === "settings" && (
          <div className="flex flex-col gap-6">
            <SegmentedControl
              label="Status"
              value={d.status}
              onChange={(v) => status.mutate(v, done)}
              options={[
                { value: "active", label: "Ativo", description: "Disponível para o Sigma nos projetos autorizados e para conversas." },
                { value: "inactive", label: "Desativado", description: "Não executa tarefas nem conversa. Histórico e contratação preservados." },
              ]}
            />
            <div className="flex flex-col gap-2">
              <Label>Instruções adicionais</Label>
              <Textarea rows={5} aria-label="Instruções adicionais" placeholder="Ex.: Use linguagem informal, trate o público por “você”, evite termos técnicos." value={extra} onChange={(e) => setExtra(e.target.value)} />
              <p className="text-xs text-fg-subtle">Aplicadas em todas as tarefas e conversas deste agente, sem substituir as regras de segurança dele.</p>
              <Button variant="secondary" size="sm" className="self-start" loading={save.isPending} disabled={extra === (d.settings.extraInstructions ?? "")} onClick={() => save.mutate(extra, done)}>Salvar</Button>
            </div>
          </div>
        )}
      </TabPanel>
    </div>
  );
}

export function HireWorkspace({ hireId, conversationId, onNavigate }: { hireId: string; conversationId?: string; onNavigate: (href: string) => void }) {
  const qc = useQueryClient();
  const detail = useHireDetail(hireId);
  const conv = useConversation(conversationId);
  const [pending, setPending] = useState<{ text: string; attachments: AttachmentDTO[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const base = `/agentes/meus/${hireId}`;
  useEffect(() => setError(null), [conversationId]);

  const d = detail.data;
  const history = useMemo(
    () => groupConversationsByDate((d?.conversations ?? []).filter((c) => c.title.toLowerCase().includes(query.toLowerCase())).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt }))),
    [d?.conversations, query],
  );

  if (detail.isLoading) return <LoadingState label="Carregando agente…" />;
  if (detail.isError || !d) return <ErrorState title="Agente não encontrado" description={detail.error ? errorMessage(detail.error) : undefined} onRetry={() => onNavigate("/agentes/meus")} retryLabel="Voltar" />;

  const submit = async ({ text, files }: ComposerSubmit) => {
    setError(null);
    setPending({ text, attachments: [] });
    try {
      const attachments = await Promise.all(files.map((f) => agentsApi.upload(f)));
      setPending({ text, attachments });
      const res = await agentsApi.chat(hireId, text, attachments.map((a) => a.id), conversationId);
      qc.setQueryData(agentKeys.conversation(res.id), res);
      setPending(null);
      if (res.id !== conversationId) onNavigate(`${base}?c=${res.id}`);
    } catch (e) {
      setPending(null);
      setError(errorMessage(e));
      if (conversationId) void qc.invalidateQueries({ queryKey: agentKeys.conversation(conversationId) });
    } finally {
      void qc.invalidateQueries({ queryKey: ["agents"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    }
  };

  const messages = conv.data?.messages ?? [];
  const inactive = d.status !== "active";

  return (
    <AIChatLayout
      history={
        <ChatSidebar title={d.agent.name} newChatLabel="Nova conversa" onNewChat={() => onNavigate(base)} onSearch={setQuery}>
          <ChatHistory groups={history} activeId={conversationId} onSelect={(id) => onNavigate(`${base}?c=${id}`)} emptyLabel="Nenhuma conversa ainda" />
        </ChatSidebar>
      }
      aside={<AgentAside d={d} onNavigate={onNavigate} />}
      isEmpty={!conversationId && !pending}
      scrollKey={`${messages.length}-${pending ? 1 : 0}`}
      composerTop={
        <div className="flex flex-col gap-2">
          {inactive && <InlineAlert tone="warning">Este agente está desativado. Ative-o em Configurações para conversar.</InlineAlert>}
          {error && <InlineAlert>{error}</InlineAlert>}
        </div>
      }
      footnote="Cada resposta consome créditos de IA do seu plano."
      header={<ChatHeader title={conv.data?.title ?? d.agent.name} subtitle={`${d.agent.role}${inactive ? " · desativado" : ""}`} actions={<AsideToggle />} />}
      emptyState={
        <div className="flex flex-col items-center text-center">
          <AgentIcon name={d.agent.icon} size={56} active={!inactive} />
          <h1 className="mt-5 text-2xl font-semibold tracking-tight">Converse com o {d.agent.name}</h1>
          <p className="mt-2 max-w-md text-sm text-fg-muted">{d.agent.description}</p>
          <p className="mt-3 text-xs text-fg-subtle">Para trabalhos com várias etapas, use o Sigma Agent: ele coordena este e outros agentes no projeto.</p>
        </div>
      }
      composer={
        <ChatComposer
          key={conversationId ?? "new"}
          autoFocus
          disabled={inactive}
          draftKey={`agent.${hireId}.${conversationId ?? "new"}`}
          onSubmit={submit}
          isGenerating={Boolean(pending)}
          placeholder={`Peça algo ao ${d.agent.name}…`}
          attachments={{ accept: ".pdf,.txt,.md,.csv,.json,image/*", maxFiles: 5 }}
        />
      }
    >
      {conversationId && conv.isLoading && <LoadingState label="Abrindo conversa…" />}
      {messages.map((m) =>
        m.role === "user" ? (
          <ChatMessage key={m.id} role="user" attachments={m.attachments} actions={<MessageActions copyText={m.content} />}>{m.content}</ChatMessage>
        ) : (
          <ChatMessage key={m.id} role="assistant" author={{ name: d.agent.name }} actions={<MessageActions copyText={m.content} />}>
            <Markdown className="text-base leading-7 text-fg">{m.content}</Markdown>
          </ChatMessage>
        ),
      )}
      {pending && <ChatMessage role="user" attachments={pending.attachments}>{pending.text}</ChatMessage>}
      {pending && <GenerationIndicator label={`${d.agent.name} está trabalhando`} step={d.agent.tools.some((t) => t.name === "Busca na web" && t.status === "available") ? "pesquisando na web" : undefined} className="pl-11 sm:pl-12" />}
      {!pending && messages.at(-1)?.role === "user" && conversationId && (
        <InlineAlert tone="warning" className="flex items-center justify-between gap-3">
          A última mensagem ficou sem resposta.
          <Button size="sm" variant="outline" onClick={() => void agentsApi.retry(conversationId).then((c) => qc.setQueryData(agentKeys.conversation(c.id), c)).catch((e) => setError(errorMessage(e)))}>
            Tentar novamente
          </Button>
        </InlineAlert>
      )}
    </AIChatLayout>
  );
}
