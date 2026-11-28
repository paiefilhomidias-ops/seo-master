"use client";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, InlineAlert, Input, LoadingState, Textarea, errorMessage } from "@seo-master/ui";
import { ArrowRight, Copy, LayoutTemplate, Pencil, Trash2, Workflow } from "@seo-master/ui/icons";
import { PROJECT_STATUS, useSigmaProjects } from "@seo-master/module-sigma/ui";
import type { FlowTemplateData } from "@seo-master/contracts";
import { canvasApi, canvasKeys, useTemplate, useTemplates } from "./api";
import { EditorToolbar, FlowGraphEditor, TaskEditor, type AgentOption } from "./FlowEditor";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { AgentInfoDTO } from "@seo-master/contracts";

export type LinkComp = ComponentType<{ href: string; className?: string; children: ReactNode; "aria-current"?: "page" }>;

function Nav({ current, Link }: { current: "projects" | "templates"; Link: LinkComp }) {
  const item = (href: string, label: string, active: boolean) => (
    <Link href={href} aria-current={active ? "page" : undefined} className={active ? "border-b-2 border-brand pb-2 text-sm font-medium text-fg" : "pb-2 text-sm text-fg-subtle hover:text-fg"}>
      {label}
    </Link>
  );
  return (
    <nav className="flex gap-6 border-b border-line" aria-label="Agent Canvas">
      {item("/canvas", "Projetos", current === "projects")}
      {item("/canvas/modelos", "Modelos de fluxo", current === "templates")}
    </nav>
  );
}

/** Lista de projetos do Sigma para abrir no Canvas. */
export function CanvasHome({ Link, onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const list = useSigmaProjects();
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <header className="mb-6 flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Agent Canvas</h1>
        <p className="max-w-2xl text-fg-muted">Central visual de operações: acompanhe o Sigma e os agentes trabalhando em cada projeto, organize o espaço, edite o fluxo com validação do Sigma e consulte o histórico de execuções.</p>
      </header>
      <Nav current="projects" Link={Link} />
      <div className="mt-6">
        {list.isLoading ? (
          <LoadingState />
        ) : list.isError ? (
          <ErrorState description={errorMessage(list.error)} onRetry={() => void list.refetch()} />
        ) : !list.data!.length ? (
          <EmptyState icon={<Workflow size={20} />} title="Nenhum projeto ainda" description="Projetos nascem no Idea Studio ou em uma conversa com o Sigma." action={<Button onClick={() => onNavigate("/sigma")}>Abrir o Sigma</Button>} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {list.data!.map((p) => {
              const st = PROJECT_STATUS[p.status];
              return (
                <Card key={p.id} variant="interactive" padding="md" role="link" tabIndex={0} onClick={() => onNavigate(`/canvas/${p.id}`)} onKeyDown={(e) => e.key === "Enter" && onNavigate(`/canvas/${p.id}`)} className="flex flex-col gap-2" data-testid={`canvas-project-${p.id}`}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{p.name}</span>
                    <ArrowRight size={16} className="mt-0.5 shrink-0 text-fg-subtle" />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={st.tone}>{st.label}</Badge>
                    {p.progress.total > 0 && <span className="text-xs text-fg-subtle">{p.progress.done}/{p.progress.total} tarefas</span>}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------- Modelos de fluxo ---------------- */

export function TemplatesPage({ Link, onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const qc = useQueryClient();
  const list = useTemplates();
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: canvasKeys.templates });
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <header className="mb-6 flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Modelos de fluxo</h1>
        <p className="max-w-2xl text-fg-muted">Fluxos reutilizáveis de etapas, tarefas, dependências, condições e equipe. Salve um a partir do Canvas de um projeto e aplique em outros — o Sigma valida os agentes e ferramentas antes.</p>
      </header>
      <Nav current="templates" Link={Link} />
      {error && <InlineAlert className="mt-4">{error}</InlineAlert>}
      <div className="mt-6">
        {list.isLoading ? (
          <LoadingState />
        ) : list.isError ? (
          <ErrorState description={errorMessage(list.error)} onRetry={() => void list.refetch()} />
        ) : !list.data!.length ? (
          <EmptyState icon={<LayoutTemplate size={20} />} title="Nenhum modelo salvo" description="No Canvas de um projeto com plano, use Modelos → “Salvar este fluxo como modelo”." />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {list.data!.map((t) => (
              <Card key={t.id} padding="md" className="flex flex-col gap-2" data-testid={`template-${t.id}`}>
                <span className="font-medium">{t.name}</span>
                {t.description && <p className="text-sm text-fg-muted">{t.description}</p>}
                <span className="text-xs text-fg-subtle">{t.data.stages.length} etapas · {t.data.tasks.length} tarefas · v{t.version}</span>
                <div className="flex flex-wrap gap-1">{t.agents.map((a) => <Badge key={a.slug} tone="outline">{a.name}</Badge>)}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" leftIcon={<Pencil size={14} />} onClick={() => onNavigate(`/canvas/modelos/${t.id}`)}>Editar</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    leftIcon={<Copy size={14} />}
                    onClick={async () => {
                      setError(null);
                      try {
                        await canvasApi.duplicateTemplate(t.id);
                        await refresh();
                      } catch (e) {
                        setError(errorMessage(e));
                      }
                    }}
                  >
                    Duplicar
                  </Button>
                  <Button size="sm" variant="ghost" leftIcon={<Trash2 size={14} />} onClick={() => setToDelete(t.id)}>Excluir</Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(toDelete)}
        onClose={() => setToDelete(null)}
        title="Excluir modelo?"
        description="Projetos que já usaram o modelo não são alterados."
        confirmLabel="Excluir"
        loading={busy}
        onConfirm={async () => {
          setBusy(true);
          try {
            await canvasApi.deleteTemplate(toDelete!);
            await refresh();
            setToDelete(null);
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

/** Editor de um modelo (mesmo editor visual do fluxo real). */
export function TemplateEditorPage({ templateId, Link }: { templateId: string; Link: LinkComp }) {
  const qc = useQueryClient();
  const q = useTemplate(templateId);
  const agentsQ = useQuery({ queryKey: ["agents", "hires-for-canvas"], queryFn: () => apiRequest<{ status: string; agent: AgentInfoDTO }[]>("/agents/hires") });
  const agents: AgentOption[] = (agentsQ.data ?? []).filter((h) => h.status === "active").map((h) => ({ slug: h.agent.slug, name: h.agent.name, icon: h.agent.icon, role: h.agent.specialty }));
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [data, setData] = useState<FlowTemplateData | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data) {
      setName(q.data.name);
      setDescription(q.data.description);
      setData(q.data.data);
    }
  }, [q.data]);
  if (q.isLoading || !data) return q.isError ? <ErrorState description={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <LoadingState className="h-full" />;
  // Inclui agentes do modelo que não estão mais contratados (aparecem como tal).
  const options = [...agents, ...q.data!.agents.filter((a) => !agents.some((x) => x.slug === a.slug)).map((a) => ({ slug: a.slug, name: `${a.name} (não contratado)`, icon: "Bot" }))];
  const task = selected ? data.tasks.find((t) => t.key === selected) : undefined;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-col gap-2 border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/canvas/modelos" className="text-xs text-fg-subtle hover:text-fg">Modelos de fluxo</Link>
          <span className="text-fg-subtle" aria-hidden>/</span>
          <Input aria-label="Nome do modelo" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="h-8 max-w-xs text-sm" />
          <Input aria-label="Descrição do modelo" placeholder="Descrição" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} className="h-8 max-w-md text-sm" />
          <span className="flex-1" />
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            disabled={name.trim().length < 2}
            onClick={async () => {
              setBusy(true);
              setMsg(null);
              try {
                const clean = { ...data, tasks: data.tasks.map((t) => ({ ...t, qualityCriteria: t.qualityCriteria.map((c) => c.trim()).filter(Boolean) })) };
                await canvasApi.updateTemplate(templateId, { name: name.trim(), description: description.trim(), data: clean, baseVersion: q.data!.version });
                await qc.invalidateQueries({ queryKey: canvasKeys.templates });
                setMsg({ tone: "success", text: "Modelo salvo." });
              } catch (e) {
                setMsg({ tone: "danger", text: errorMessage(e) });
              } finally {
                setBusy(false);
              }
            }}
          >
            Salvar modelo
          </Button>
        </div>
        <EditorToolbar value={data} agents={agents} onChange={(v) => setData({ ...data, ...v })} onSelect={setSelected} />
        {msg && <InlineAlert tone={msg.tone === "success" ? "success" : "danger"}>{msg.text}</InlineAlert>}
        <Textarea aria-label="Resumo da estratégia" rows={1} value={data.summary} onChange={(e) => setData({ ...data, summary: e.target.value })} className="min-h-0 text-sm" placeholder="Resumo da estratégia" />
      </header>
      <div className="relative flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <FlowGraphEditor value={data} onChange={(v) => setData({ ...data, ...v })} agents={options} selected={selected} onSelect={setSelected} />
        </div>
        {task && (
          <aside className="absolute inset-y-0 right-0 z-10 w-full overflow-y-auto border-l border-line bg-ink-900 p-4 sm:static sm:w-[380px]">
            <TaskEditor
              task={task}
              value={data}
              agents={options}
              onChange={(t) => setData({ ...data, tasks: data.tasks.map((x) => (x.key === t.key ? t : x)) })}
              onDelete={() => {
                setData({ ...data, tasks: data.tasks.filter((x) => x.key !== task.key).map((x) => ({ ...x, dependsOn: x.dependsOn.filter((d) => d !== task.key) })) });
                setSelected(null);
              }}
              onClose={() => setSelected(null)}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
