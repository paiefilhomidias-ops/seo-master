"use client";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, InlineAlert, Input, LoadingState, Select, errorMessage } from "@seo-master/ui";
import { Clapperboard, ExternalLink, Plus, Search, Sparkles, Trash2 } from "@seo-master/ui/icons";
import { useSigmaProjects } from "@seo-master/module-sigma/ui";
import { ShortBrief } from "@seo-master/contracts";
import { fmtTime, shortsApi, shortsKeys, useResearchHistory, useShorts, type ResearchDTO } from "./api";
import { BriefFields } from "./ScriptPanel";
import type { LinkComp } from "./ShortStudio";

const STATUS = { draft: ["Rascunho", "outline"], in_review: ["Em revisão", "warning"], approved: ["Aprovado", "success"], rejected: ["Rejeitado", "brand"] } as const;

function Nav({ current, Link }: { current: "library" | "research"; Link: LinkComp }) {
  const item = (href: string, label: string, active: boolean) => (
    <Link href={href} aria-current={active ? "page" : undefined} className={active ? "border-b-2 border-brand pb-2 text-sm font-medium text-fg" : "pb-2 text-sm text-fg-subtle hover:text-fg"}>{label}</Link>
  );
  return (
    <nav className="flex gap-6 border-b border-line" aria-label="Shorts Architect">
      {item("/shorts", "Projetos de Shorts", current === "library")}
      {item("/shorts/pesquisa", "Pesquisa e ideias", current === "research")}
    </nav>
  );
}

/** Biblioteca de projetos de Shorts. Aceita ?projectId&taskKey para criar a partir de uma tarefa do Sigma. */
export function ShortsLibrary({ Link, onNavigate, fromTask }: { Link: LinkComp; onNavigate: (href: string) => void; fromTask?: { projectId: string; taskKey: string } | null }) {
  const qc = useQueryClient();
  const q = useShorts();
  const projects = useSigmaProjects();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [brief, setBrief] = useState<ShortBrief>(ShortBrief.parse({}));
  const [projectId, setProjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [del, setDel] = useState<string | null>(null);
  const started = useRef(false);

  // Delegação do Sigma/Canvas: cria o Short com a entrega da tarefa.
  useEffect(() => {
    if (!fromTask || started.current) return;
    started.current = true;
    setBusy(true);
    shortsApi
      .create({ name: `Short — tarefa ${fromTask.taskKey}`, fromTask })
      .then((s) => onNavigate(`/shorts/${s.id}`), (e) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  }, [fromTask, onNavigate]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const s = await shortsApi.create({ name: name.trim(), brief, projectId: projectId || null });
      await qc.invalidateQueries({ queryKey: shortsKeys.list });
      onNavigate(`/shorts/${s.id}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Shorts Architect</h1>
          <p className="max-w-2xl text-fg-muted">Ideias, roteiros, cortes de vídeos longos, montagem vertical, legendas e SEO — com render real em MP4 9:16 e revisão antes de publicar.</p>
        </div>
        <Button variant="primary" leftIcon={<Plus size={16} />} onClick={() => setOpen(true)}>Novo Short</Button>
      </header>
      <Nav current="library" Link={Link} />
      {fromTask && busy && <p className="mt-4 text-sm text-fg-muted">Criando o Short a partir da entrega da tarefa {fromTask.taskKey} do Sigma…</p>}
      {error && <InlineAlert className="mt-4">{error}</InlineAlert>}
      <div className="mt-6">
        {q.isLoading ? (
          <LoadingState />
        ) : q.isError ? (
          <ErrorState description={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        ) : !q.data!.length ? (
          <EmptyState icon={<Clapperboard size={20} />} title="Nenhum Short ainda" description="Comece do zero, de uma ideia da pesquisa ou de um vídeo longo." action={<Button onClick={() => setOpen(true)}>Criar Short</Button>} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {q.data!.map((s) => (
              <Card key={s.id} variant="interactive" padding="md" role="link" tabIndex={0} onClick={() => onNavigate(`/shorts/${s.id}`)} onKeyDown={(e) => e.key === "Enter" && onNavigate(`/shorts/${s.id}`)} className="flex flex-col gap-2" data-testid={`short-card-${s.id}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-medium">{s.name}</span>
                  <Badge tone={STATUS[s.status][1]}>{STATUS[s.status][0]}</Badge>
                </div>
                <span className="text-xs text-fg-subtle">{s.clips} clipe(s) · {fmtTime(s.seconds)}{s.hasRender ? " · renderizado" : ""}{s.projectName ? ` · ${s.projectName}` : ""}</span>
                <span className="text-xs text-fg-subtle">Atualizado em {new Date(s.updatedAt).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                <Button size="sm" variant="ghost" className="self-end" leftIcon={<Trash2 size={13} />} onClick={(e) => { e.stopPropagation(); setDel(s.id); }}>Excluir</Button>
              </Card>
            ))}
          </div>
        )}
      </div>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Novo Short"
        description="Defina o perfil do canal para a IA adaptar ideias, roteiro e SEO."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void create()}>Criar</Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Input aria-label="Nome do Short" placeholder="Ex.: 3 erros com dinheiro" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          <BriefFields brief={brief} onChange={setBrief} />
          <Select label="Projeto do Sigma" placement="bottom" value={projectId} onChange={setProjectId} options={[{ value: "", label: "Sem projeto vinculado" }, ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))]} triggerClassName="w-full justify-between border border-line" className="w-full" />
        </div>
      </Dialog>
      <ConfirmDialog
        open={Boolean(del)}
        onClose={() => setDel(null)}
        title="Excluir este Short?"
        description="O projeto sai da biblioteca e tarefas em andamento são canceladas. Os arquivos originais enviados são preservados."
        confirmLabel="Excluir"
        onConfirm={async () => {
          await shortsApi.remove(del!);
          setDel(null);
          await qc.invalidateQueries({ queryKey: shortsKeys.list });
        }}
      />
    </div>
  );
}

/* ---------------- Pesquisa e ideias ---------------- */

export function ShortsResearch({ Link, onNavigate }: { Link: LinkComp; onNavigate: (href: string) => void }) {
  const history = useResearchHistory();
  const qc = useQueryClient();
  const [brief, setBrief] = useState<ShortBrief>(ShortBrief.parse({}));
  const [focus, setFocus] = useState("");
  const [current, setCurrent] = useState<ResearchDTO | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!current && history.data?.[0]) {
      setCurrent(history.data[0]);
      setBrief(history.data[0].brief);
    }
  }, [history.data, current]);
  const r = current?.result;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <header className="mb-6 flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Shorts Architect</h1>
        <p className="max-w-2xl text-fg-muted">Pesquisa real na web sobre o seu nicho: oportunidades, ângulos e ideias originais com ganchos.</p>
      </header>
      <Nav current="research" Link={Link} />
      <section className="mt-6 flex flex-col gap-3 rounded-xl border border-line bg-ink-900 p-4">
        <BriefFields brief={brief} onChange={setBrief} />
        <Input aria-label="Foco da pesquisa" placeholder="Foco opcional (ex.: cartão de crédito para iniciantes)" value={focus} maxLength={500} onChange={(e) => setFocus(e.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            leftIcon={<Search size={15} />}
            loading={busy === "research"}
            disabled={!brief.niche.trim()}
            onClick={async () => {
              setBusy("research");
              setError(null);
              try {
                const res = await shortsApi.research(brief, focus.trim());
                setCurrent(res);
                await qc.invalidateQueries({ queryKey: shortsKeys.research });
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(null);
              }
            }}
          >
            Pesquisar oportunidades
          </Button>
          <span className="text-xs text-fg-subtle">Usa o Research Agent (ou o Shorts Architect) com busca na web. Métricas privadas de outros canais não são acessíveis.</span>
        </div>
        {error && <InlineAlert>{error}</InlineAlert>}
      </section>

      {r && current && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[2fr_1fr]" data-testid="research-result">
          <div className="flex flex-col gap-4">
            <p className="text-sm text-fg-muted">{r.summary} <span className="text-fg-subtle">— {r.agent}, {new Date(current.createdAt).toLocaleString("pt-BR")}</span></p>
            <h2 className="text-lg font-semibold">Ideias</h2>
            <div className="grid gap-3 md:grid-cols-2">
              {r.ideas.map((idea, i) => (
                <Card key={i} padding="md" className="flex flex-col gap-2" data-testid={`idea-${i}`}>
                  <span className="font-medium">{idea.title}</span>
                  <span className="text-xs text-fg-subtle">{idea.format} · ~{idea.seconds} s</span>
                  <p className="text-sm text-fg-muted">{idea.angle}</p>
                  <ul className="list-disc pl-5 text-sm">{idea.hooks.map((h, j) => <li key={j}>{h}</li>)}</ul>
                  <p className="text-xs text-fg-subtle">{idea.whyItWorks}</p>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="self-start"
                    leftIcon={<Sparkles size={13} />}
                    loading={busy === `idea-${i}`}
                    onClick={async () => {
                      setBusy(`idea-${i}`);
                      try {
                        const s = await shortsApi.create({ name: idea.title.slice(0, 120), brief: { ...current.brief, targetSeconds: Math.min(180, Math.max(10, Math.round(idea.seconds) || current.brief.targetSeconds)) }, idea: { title: idea.title, angle: idea.angle, hooks: idea.hooks } });
                        onNavigate(`/shorts/${s.id}`);
                      } catch (e) {
                        setError(errorMessage(e));
                        setBusy(null);
                      }
                    }}
                  >
                    Criar Short desta ideia
                  </Button>
                </Card>
              ))}
            </div>
          </div>
          <aside className="flex flex-col gap-4">
            <section>
              <h2 className="mb-2 text-sm font-semibold">Oportunidades</h2>
              <ul className="flex flex-col gap-2">{r.opportunities.map((o, i) => <li key={i} className="rounded-md border border-line p-2.5 text-sm"><span className="font-medium">{o.title}</span><p className="text-fg-muted">{o.why}</p><p className="text-xs text-fg-subtle">Base: {o.evidence}</p></li>)}</ul>
            </section>
            <section>
              <h2 className="mb-2 text-sm font-semibold">Fontes consultadas</h2>
              {r.sources.length ? <ul className="flex flex-col gap-1 text-sm">{r.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-fg-muted hover:text-fg"><ExternalLink size={12} /> {s.title || s.url}</a></li>)}</ul> : <p className="text-sm text-fg-subtle">Nenhuma fonte web foi consultada nesta execução.</p>}
            </section>
            {r.cautions.length > 0 && (
              <section>
                <h2 className="mb-2 text-sm font-semibold">Pontos de atenção</h2>
                <ul className="list-disc pl-5 text-sm text-fg-muted">{r.cautions.map((c, i) => <li key={i}>{c}</li>)}</ul>
              </section>
            )}
            {(history.data?.length ?? 0) > 1 && (
              <section>
                <h2 className="mb-2 text-sm font-semibold">Pesquisas anteriores</h2>
                <ul className="flex flex-col gap-1 text-sm">{history.data!.map((h) => <li key={h.id}><button type="button" className="text-left text-fg-muted hover:text-fg" onClick={() => { setCurrent(h); setBrief(h.brief); }}>{h.brief.niche} · {new Date(h.createdAt).toLocaleDateString("pt-BR")}</button></li>)}</ul>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
