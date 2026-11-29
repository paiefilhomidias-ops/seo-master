"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Badge, Button, Card, ChatComposer, ChatMessage, ConfirmDialog, EmptyState, ErrorState, Field, GenerationIndicator, IconButton, InlineAlert, Input, LoadingState,
  Markdown, SegmentedControl, Textarea, cn, errorMessage, type ComposerSubmit,
} from "@seo-master/ui";
import { Check, Download, Image, Pencil, RotateCw, Sparkles, Upload, X } from "@seo-master/ui/icons";
import {
  CHANNEL_TOPIC_LABEL, ELEMENT_LABEL, TOPIC_FIELDS, topicAnswered,
  type ChannelAssetDTO, type ChannelDetailDTO, type ChannelElement, type ChannelFacts, type ChannelManual, type ChannelSessionDTO, type ChannelTopic, type ElementDecision, type ManualSection,
} from "@seo-master/contracts";
import { chApi, useChannel, useChMutation, useManualText, useSession, useYtStatus, type AssetKind } from "./api";
import { ChannelSwatches, ManualSectionView, type LinkComp } from "./shared";

export const STEPS = [
  { id: "start", label: "Início" },
  { id: "interview", label: "Entrevista" },
  { id: "positioning", label: "Posicionamento" },
  { id: "visual", label: "Identidade visual" },
  { id: "strategy", label: "Conteúdo" },
  { id: "manual", label: "Manual" },
  { id: "review", label: "Revisão" },
  { id: "done", label: "Salvo" },
] as const;
type StepId = (typeof STEPS)[number]["id"];
const stageStep = (stage: string): StepId => (stage === "analysis" ? "positioning" : (STEPS.find((s) => s.id === stage)?.id ?? "interview"));

/** Assistente do Channel Architect: criação ou reformulação em 8 etapas, com retomada. */
export function ArchitectWizard({ channelId, sessionId, Link, onNavigate }: { channelId: string; sessionId: string | null; Link: LinkComp; onNavigate: (h: string) => void }) {
  const channel = useChannel(channelId);
  const sid = sessionId ?? channel.data?.activeSession?.id ?? null;
  const session = useSession(sid);
  const [step, setStep] = useState<StepId | null>(null);
  const s = session.data;
  const c = channel.data;
  useEffect(() => {
    if (!s || step) return;
    setStep(s.status !== "active" ? "done" : s.mode === "reformulate" && !s.snapshot && !c?.approved ? "start" : stageStep(s.stage));
  }, [s, step, c?.approved]);
  const saveStage = useChMutation((stage: string) => chApi.stage(sid!, stage));
  if (channel.isLoading || (sid && session.isLoading)) return <LoadingState label="Carregando o Channel Architect…" />;
  if (channel.isError) return <ErrorState title="Canal não encontrado" description={errorMessage(channel.error)} onRetry={() => onNavigate("/canais")} />;
  if (!sid || !s) {
    return (
      <div className="p-8">
        <EmptyState icon={<Sparkles size={20} />} title="Nenhuma sessão em andamento" description="Inicie uma criação de identidade ou uma reformulação para este canal." action={<Button variant="primary" onClick={() => onNavigate(`/canais/${channelId}`)}>Voltar ao canal</Button>} />
      </div>
    );
  }
  const reached = STEPS.findIndex((x) => x.id === (s.status !== "active" ? "done" : stageStep(s.stage)));
  const go = (id: StepId) => {
    setStep(id);
    const stage = id === "start" ? null : id === "positioning" && s.mode === "reformulate" && !c?.draft?.manual.identity ? "analysis" : id;
    if (stage && s.status === "active" && STEPS.findIndex((x) => x.id === id) > reached) saveStage.mutate(stage);
  };
  const current = step ?? "interview";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line px-4 pt-4 sm:px-8">
        <div className="mx-auto w-full max-w-6xl">
          <Link href={`/canais/${channelId}`} className="text-xs text-fg-subtle hover:text-fg">← {c?.name ?? "Canal"}</Link>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">Channel Architect</h1>
            <Badge tone="brand">{s.mode === "create" ? "Criação" : "Reformulação"}</Badge>
            {s.status !== "active" && <Badge tone="success">Concluída</Badge>}
          </div>
          <ol className="mt-3 flex gap-1 overflow-x-auto pb-3" aria-label="Etapas">
            {STEPS.map((x, i) => {
              const enabled = i <= Math.max(reached, 1) || (x.id === "start");
              return (
                <li key={x.id} className="shrink-0">
                  <button
                    type="button"
                    disabled={!enabled || (x.id === "done" && s.status === "active")}
                    aria-current={current === x.id ? "step" : undefined}
                    onClick={() => go(x.id)}
                    className={cn("flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors focus-visible:focus-ring disabled:opacity-40", current === x.id ? "border-brand bg-brand-soft text-fg" : i < reached ? "border-line text-fg-muted hover:text-fg" : "border-line text-fg-subtle")}
                  >
                    <span className={cn("grid size-4 place-items-center rounded-full text-[10px]", i < reached ? "bg-success text-ink-950" : "bg-ink-800")}>{i < reached ? <Check size={10} /> : i + 1}</span>
                    {x.label}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8">
          {saveStage.isError && <InlineAlert className="mb-4">{errorMessage(saveStage.error)}</InlineAlert>}
          {current === "start" && <StartStep s={s} c={c!} onNext={() => go("interview")} />}
          {current === "interview" && <InterviewStep s={s} onNext={() => go("positioning")} />}
          {current === "positioning" && <PositioningStep s={s} c={c!} onNext={() => go("visual")} />}
          {current === "visual" && <VisualStep s={s} c={c!} onNext={() => go("strategy")} />}
          {current === "strategy" && <StrategyStep s={s} c={c!} onNext={() => go("manual")} />}
          {current === "manual" && <ManualStep c={c!} onNext={() => go("review")} />}
          {current === "review" && <ReviewStep s={s} c={c!} onApproved={() => setStep("done")} onNavigate={onNavigate} />}
          {current === "done" && <DoneStep c={c!} Link={Link} onNavigate={onNavigate} />}
        </div>
      </div>
    </div>
  );
}

/* ---------------- 1. Início (reformulação: dados atuais) ---------------- */

function StartStep({ s, c, onNext }: { s: ChannelSessionDTO; c: ChannelDetailDTO; onNext: () => void }) {
  const yt = useYtStatus();
  const [f, setF] = useState({ handle: s.snapshot?.handle ?? c.handle ?? "", title: s.snapshot?.title ?? (c.name === "Novo canal" ? "" : c.name), description: s.snapshot?.description ?? c.description, titles: s.snapshot?.recentVideos.map((v) => v.title).join("\n") ?? "", notes: s.snapshot?.notes ?? "" });
  const save = useChMutation((fetchPublic: boolean) => chApi.snapshot(s.id, { handle: f.handle.trim() || null, fetchPublic, title: f.title.trim(), description: f.description.trim(), recentTitles: f.titles.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 25), notes: f.notes.trim() }));
  if (s.mode === "create")
    return (
      <Card padding="lg" className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Criação de canal</h2>
        <p className="text-sm text-fg-muted">O Channel Architect vai entrevistar você, construir o posicionamento, a identidade visual, a estratégia e as diretrizes de comunicação, e reunir tudo no Manual de Identidade do Canal. Suas respostas são salvas a cada mensagem — você pode parar e retomar quando quiser.</p>
        <Button variant="primary" className="self-start" onClick={onNext}>Começar a entrevista</Button>
      </Card>
    );
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <h2 className="text-lg font-medium">Canal atual</h2>
        <p className="text-sm text-fg-muted">Para reformular, o Channel Architect precisa conhecer o canal como ele é hoje. Nada é alterado sem a sua aprovação, e o que você decidir preservar fica intacto.</p>
      </div>
      <InlineAlert tone={yt.data?.dataApi ? "neutral" : "warning"}>{yt.data?.note ?? "Verificando integração com o YouTube…"}</InlineAlert>
      <Field id="snap-handle" label="@ do canal, ID (UC…) ou endereço"><Input id="snap-handle" value={f.handle} onChange={(e) => setF({ ...f, handle: e.target.value })} placeholder="@seucanal" /></Field>
      {yt.data?.dataApi && (
        <Button variant="secondary" className="self-start" loading={save.isPending && save.variables === true} disabled={!f.handle.trim()} onClick={() => save.mutate(true)}>Buscar dados públicos pela YouTube Data API</Button>
      )}
      <Card padding="md" className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">{yt.data?.dataApi ? "Ou informe manualmente" : "Informe os dados atuais"}</h3>
        <Field id="snap-title" label="Nome atual"><Input id="snap-title" value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field id="snap-desc" label="Descrição atual (página Sobre)"><Textarea id="snap-desc" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field id="snap-titles" label="Títulos de vídeos recentes" hint="Um por linha (até 25)."><Textarea id="snap-titles" rows={4} value={f.titles} onChange={(e) => setF({ ...f, titles: e.target.value })} /></Field>
        <Field id="snap-notes" label="O que funciona e o que não funciona hoje"><Textarea id="snap-notes" rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <Button variant="primary" className="self-start" loading={save.isPending && save.variables === false} onClick={() => save.mutate(false, { onSuccess: onNext })}>Salvar e seguir para a entrevista</Button>
      </Card>
      {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
      {s.snapshot && (
        <Card padding="md" className="text-sm" data-testid="snapshot">
          <p className="font-medium">{s.snapshot.title} {s.snapshot.handle && <span className="text-fg-subtle">· {s.snapshot.handle}</span>}</p>
          <p className="text-xs text-fg-subtle">{s.snapshot.source === "youtube_data_api" ? "Dados públicos da YouTube Data API" : "Dados informados por você"} · {new Date(s.snapshot.fetchedAt).toLocaleString("pt-BR")}</p>
          {s.snapshot.stats && <p className="mt-1 text-xs text-fg-muted">{s.snapshot.stats.subscribers?.toLocaleString("pt-BR") ?? "inscritos ocultos"} inscritos · {s.snapshot.stats.videos?.toLocaleString("pt-BR")} vídeos · {s.snapshot.stats.views?.toLocaleString("pt-BR")} visualizações</p>}
          <Button variant="ghost" size="sm" className="mt-2" onClick={onNext}>Ir para a entrevista</Button>
        </Card>
      )}
    </div>
  );
}

/* ---------------- 2. Entrevista ---------------- */

const SCALAR_EDIT: { topic: ChannelTopic; key: keyof ChannelFacts }[] = [
  { topic: "name", key: "desiredName" }, { topic: "niche", key: "niche" }, { topic: "theme", key: "mainTheme" }, { topic: "audience", key: "audience" }, { topic: "ageInterests", key: "ageRange" },
  { topic: "goals", key: "goals" }, { topic: "personality", key: "personality" }, { topic: "communication", key: "communicationStyle" }, { topic: "visual", key: "visualIdentity" },
  { topic: "frequency", key: "frequency" }, { topic: "growth", key: "growthGoals" },
];
const LIST_EDIT: { topic: ChannelTopic; key: keyof ChannelFacts }[] = [
  { topic: "differentiators", key: "differentiators" }, { topic: "contentTypes", key: "contentTypes" }, { topic: "formats", key: "videoFormats" },
];

function InterviewStep({ s, onNext }: { s: ChannelSessionDTO; onNext: () => void }) {
  const turn = useChMutation((p: { text: string; attachmentIds: string[] }) => chApi.turn(s.id, p));
  const retry = useChMutation(() => chApi.respond(s.id));
  const [pending, setPending] = useState<ComposerSubmit | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void endRef.current?.scrollIntoView({ block: "end" });
  }, [s.messages.length, pending]);
  const submit = async ({ text, files }: ComposerSubmit) => {
    setErr(null);
    setPending({ text, files });
    try {
      const ids: string[] = [];
      for (const f of files) ids.push((await chApi.upload(f)).id);
      await turn.mutateAsync({ text, attachmentIds: ids });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setPending(null);
    }
  };
  const last = s.messages.at(-1);
  const waiting = last?.role === "user" && !pending;
  const ready = Boolean((last?.role === "assistant" && (last as { content: string }).content && s.canBuild));
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <section className="flex min-w-0 flex-col gap-6" aria-label="Entrevista">
        <div className="flex flex-col gap-6" role="log" aria-live="polite">
          {s.messages.map((m) =>
            m.role === "system" ? (
              <ChatMessage key={m.id} role="system">{m.content}</ChatMessage>
            ) : (
              <ChatMessage key={m.id} role={m.role} author={m.role === "assistant" ? { name: "Channel Architect" } : undefined} attachments={m.attachments.map((a) => ({ id: a.id, name: a.name, size: a.size, type: a.mimeType }))}>
                {m.role === "assistant" ? <Markdown>{m.content}</Markdown> : m.content}
              </ChatMessage>
            ),
          )}
          {pending && (
            <>
              <ChatMessage role="user" attachments={pending.files.map((f, i) => ({ id: String(i), name: f.name, size: f.size, type: f.type }))}>{pending.text}</ChatMessage>
              <GenerationIndicator label="Channel Architect está pensando" className="pl-11 sm:pl-12" />
            </>
          )}
          <div ref={endRef} />
        </div>
        {err && <InlineAlert>{err}</InlineAlert>}
        {waiting && !turn.isPending && (
          <InlineAlert tone="warning" className="flex items-center justify-between gap-2">
            <span>Sua última mensagem ainda não teve resposta.</span>
            <Button size="sm" variant="outline" loading={retry.isPending} onClick={() => retry.mutate(undefined, { onError: (e) => setErr(errorMessage(e)) })}>Tentar novamente</Button>
          </InlineAlert>
        )}
        <ChatComposer
          onSubmit={(p) => void submit(p)}
          isGenerating={Boolean(pending)}
          disabled={s.status !== "active"}
          draftKey={`channel.${s.id}`}
          placeholder="Responda livremente — ou diga “não sei” para pular"
          attachments={{ accept: ".pdf,.txt,.md,.csv,.docx,image/*", maxFiles: 5 }}
        />
        {(s.canBuild || ready) && (
          <Card padding="md" className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">Já há informação suficiente para construir o posicionamento. Você pode continuar respondendo para refinar.</p>
            <Button variant="primary" onClick={onNext}>Construir posicionamento</Button>
          </Card>
        )}
      </section>
      <FactsPanel s={s} />
    </div>
  );
}

/** Painel das respostas: o usuário vê, altera e pula tópicos (salvo na hora). */
function FactsPanel({ s }: { s: ChannelSessionDTO }) {
  const save = useChMutation((p: Partial<ChannelFacts>) => chApi.facts(s.id, p));
  const [editing, setEditing] = useState<ChannelTopic | null>(null);
  const [value, setValue] = useState("");
  const f = s.facts;
  const show = (t: ChannelTopic) => TOPIC_FIELDS[t].map((k) => (Array.isArray(f[k]) ? (f[k] as string[]).join(", ") : (f[k] as string | null))).filter(Boolean).join(" · ");
  const editKey = (t: ChannelTopic) => SCALAR_EDIT.find((x) => x.topic === t)?.key ?? LIST_EDIT.find((x) => x.topic === t)?.key ?? null;
  const isList = (t: ChannelTopic) => LIST_EDIT.some((x) => x.topic === t);
  return (
    <aside aria-label="Respostas da entrevista" className="flex flex-col gap-2 lg:sticky lg:top-0 lg:self-start">
      <h2 className="text-sm font-medium">Respostas ({(Object.keys(CHANNEL_TOPIC_LABEL) as ChannelTopic[]).filter((t) => topicAnswered(f, t)).length}/14)</h2>
      <p className="text-xs text-fg-subtle">Salvas a cada mensagem. Altere ou pule o que quiser.</p>
      <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
        {(Object.keys(CHANNEL_TOPIC_LABEL) as ChannelTopic[]).map((t) => {
          const answered = topicAnswered(f, t);
          const skipped = f.skipped.includes(t);
          const key = editKey(t);
          return (
            <li key={t} className="px-3 py-2 text-sm" data-testid={`topic-${t}`}>
              <div className="flex items-center gap-1.5">
                <span className={cn("size-1.5 shrink-0 rounded-full", answered ? "bg-success" : skipped ? "bg-fg-subtle" : "bg-ink-700")} aria-hidden />
                <span className="min-w-0 flex-1 text-xs font-medium">{CHANNEL_TOPIC_LABEL[t]}</span>
                {key && editing !== t && <IconButton size="icon-sm" label={`Editar ${CHANNEL_TOPIC_LABEL[t]}`} icon={<Pencil size={12} />} onClick={() => { setEditing(t); setValue(isList(t) ? ((f[key] as string[]) ?? []).join("\n") : ((f[key] as string | null) ?? "")); }} />}
                {!answered && (
                  <button type="button" className="text-xs text-fg-subtle hover:text-fg" onClick={() => save.mutate({ skipped: skipped ? f.skipped.filter((x) => x !== t) : [...f.skipped, t] })}>{skipped ? "Retomar" : "Pular"}</button>
                )}
              </div>
              {editing === t && key ? (
                <div className="mt-1.5 flex flex-col gap-1.5">
                  <Textarea aria-label={CHANNEL_TOPIC_LABEL[t]} rows={isList(t) ? 3 : 2} value={value} onChange={(e) => setValue(e.target.value)} />
                  {isList(t) && <span className="text-xs text-fg-subtle">Um item por linha.</span>}
                  <div className="flex gap-1">
                    <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate(isList(t) ? { [key]: value.split("\n").map((x) => x.trim()).filter(Boolean) } : { [key]: value.trim() || null }, { onSuccess: () => setEditing(null) })}>Salvar</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancelar</Button>
                  </div>
                </div>
              ) : (
                <p className={cn("mt-0.5 text-xs", answered ? "text-fg-muted" : "text-fg-subtle")}>{answered ? show(t) : skipped ? "Pulado — a IA vai sugerir" : "Ainda não respondido"}</p>
              )}
            </li>
          );
        })}
      </ul>
      {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
    </aside>
  );
}

/* ---------------- Geração de seção (com pedido de ajuste) ---------------- */

function SectionGenerator({ s, section, has, label, children }: { s: ChannelSessionDTO; section: ManualSection; has: boolean; label: string; children?: React.ReactNode }) {
  const [feedback, setFeedback] = useState("");
  const [open, setOpen] = useState(false);
  const gen = useChMutation((fb: string) => chApi.generate(s.id, section, fb));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {!has ? (
          <Button variant="primary" leftIcon={<Sparkles size={14} />} loading={gen.isPending} onClick={() => gen.mutate("")}>Gerar {label}</Button>
        ) : (
          <Button variant="secondary" leftIcon={<RotateCw size={14} />} onClick={() => setOpen(!open)}>Pedir ajuste em {label}</Button>
        )}
        {children}
      </div>
      {open && (
        <div className="flex flex-col gap-2 rounded-md border border-line p-3">
          <Textarea aria-label={`O que mudar em ${label}`} rows={2} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Ex.: tom mais ousado, menos jargão, foco em Shorts…" />
          <Button size="sm" variant="primary" className="self-start" loading={gen.isPending} onClick={() => gen.mutate(feedback, { onSuccess: () => { setOpen(false); setFeedback(""); } })}>Refazer com este pedido</Button>
        </div>
      )}
      {gen.isPending && <GenerationIndicator label={`Channel Architect está trabalhando em ${label}`} />}
      {gen.isError && <InlineAlert>{errorMessage(gen.error)}</InlineAlert>}
    </div>
  );
}

/* ---------------- 3. Posicionamento (reformulação: análise e decisões antes) ---------------- */

function ReformulationDecisions({ s }: { s: ChannelSessionDTO }) {
  const analyze = useChMutation(() => chApi.analyze(s.id));
  const decide = useChMutation((d: Record<string, ElementDecision>) => chApi.decisions(s.id, d));
  return (
    <Card padding="md" className="flex flex-col gap-3" data-testid="analysis">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Análise do canal atual e o que preservar</h3>
        <Button variant={s.analysis ? "secondary" : "primary"} size="sm" leftIcon={<Sparkles size={14} />} loading={analyze.isPending} onClick={() => analyze.mutate()}>{s.analysis ? "Analisar de novo" : "Analisar canal"}</Button>
      </div>
      {analyze.isError && <InlineAlert>{errorMessage(analyze.error)}</InlineAlert>}
      {!s.analysis ? (
        <p className="text-sm text-fg-subtle">O Channel Architect compara o canal atual com o que você contou na entrevista e recomenda o que preservar, atualizar ou substituir. Você decide; o que for preservado não é alterado.</p>
      ) : (
        <>
          <p className="text-sm text-fg-muted">{s.analysis.summary}</p>
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <p><span className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Pontos fortes</span><br />{s.analysis.strengths.join(" · ")}</p>
            <p><span className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Pontos fracos</span><br />{s.analysis.weaknesses.join(" · ")}</p>
          </div>
          <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
            {s.analysis.elements.map((e) => (
              <li key={e.key} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium">{ELEMENT_LABEL[e.key]}</p>
                  <p className="text-xs text-fg-subtle">Hoje: {e.current}</p>
                  <p className="text-xs text-fg-muted">{e.assessment} — recomendação: {DEC[e.recommendation].toLowerCase()} ({e.reason})</p>
                </div>
                <SegmentedControl label={`Decisão para ${ELEMENT_LABEL[e.key]}`} value={(s.decisions[e.key] ?? e.recommendation) as ElementDecision} onChange={(v) => decide.mutate({ [e.key]: v })} options={(["preserve", "update", "replace"] as const).map((v) => ({ value: v, label: DEC[v] }))} />
              </li>
            ))}
          </ul>
          {decide.isError && <InlineAlert>{errorMessage(decide.error)}</InlineAlert>}
        </>
      )}
    </Card>
  );
}
const DEC: Record<ElementDecision, string> = { preserve: "Preservar", update: "Atualizar", replace: "Substituir" };

function PositioningStep({ s, c, onNext }: { s: ChannelSessionDTO; c: ChannelDetailDTO; onNext: () => void }) {
  const m = c.draft?.manual;
  const preserved = new Set(c.draft?.preserved ?? []);
  return (
    <div className="flex flex-col gap-5">
      {s.mode === "reformulate" && <ReformulationDecisions s={s} />}
      {(s.mode === "create" || s.analysis) && (
        <>
          <SectionGenerator s={s} section="positioning" has={Boolean(m?.identity)} label="posicionamento" />
          {m?.identity && (
            <>
              <IdentityEditor c={c} manual={m} preserved={preserved} />
              <ManualSectionView manual={m} section="positioning" />
              <Button variant="primary" className="self-start" onClick={onNext}>Seguir para identidade visual</Button>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Edição direta dos campos principais (salva no rascunho). */
function IdentityEditor({ c, manual, preserved }: { c: ChannelDetailDTO; manual: ChannelManual; preserved: Set<ChannelElement> }) {
  const i = manual.identity!;
  const [f, setF] = useState({ name: i.name, description: i.description, valueProposition: i.valueProposition, positioning: i.positioning, tone: i.tone });
  useEffect(() => setF({ name: i.name, description: i.description, valueProposition: i.valueProposition, positioning: i.positioning, tone: i.tone }), [i.name, i.description, i.valueProposition, i.positioning, i.tone]);
  const save = useChMutation(() => chApi.editDraft(c.id, { ...manual, identity: { ...i, ...f } }));
  const dirty = JSON.stringify(f) !== JSON.stringify({ name: i.name, description: i.description, valueProposition: i.valueProposition, positioning: i.positioning, tone: i.tone });
  const P = (k: ChannelElement) => (preserved.has(k) ? <Badge tone="success">Preservado</Badge> : null);
  return (
    <Card padding="md" className="flex flex-col gap-3" data-testid="identity-editor">
      <h3 className="font-medium">Identidade (editável)</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="id-name" label="Nome do canal"><Input id="id-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="flex items-end gap-2 pb-2 text-xs text-fg-subtle">{P("name")} {i.alternatives.length > 0 && <>Alternativas: {i.alternatives.join(", ")}</>}</div>
      </div>
      <Field id="id-desc" label="Descrição do canal">{<Textarea id="id-desc" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
      <Field id="id-vp" label="Proposta de valor"><Input id="id-vp" value={f.valueProposition} onChange={(e) => setF({ ...f, valueProposition: e.target.value })} /></Field>
      <Field id="id-pos" label="Posicionamento"><Textarea id="id-pos" rows={2} value={f.positioning} onChange={(e) => setF({ ...f, positioning: e.target.value })} /></Field>
      <Field id="id-tone" label="Tom de comunicação"><Input id="id-tone" value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })} /></Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={!dirty || f.name.trim().length < 2} loading={save.isPending} onClick={() => save.mutate()}>Salvar alterações</Button>
        {preserved.size > 0 && <span className="text-xs text-fg-subtle">Preservados: {[...preserved].map((k) => ELEMENT_LABEL[k]).join(", ")}</span>}
        {save.isSuccess && !dirty && <span className="text-xs text-success">Salvo no rascunho</span>}
      </div>
      {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
    </Card>
  );
}

/* ---------------- 4. Identidade visual ---------------- */

const KIND_LABEL: Record<string, string> = { logo: "Logotipo", profile: "Foto de perfil", banner: "Banner do YouTube", thumbnail_template: "Modelo de thumbnail", element: "Elemento gráfico", reference: "Referência visual" };

function VisualStep({ s, c, onNext }: { s: ChannelSessionDTO; c: ChannelDetailDTO; onNext: () => void }) {
  const m = c.draft?.manual ?? c.approved?.manual;
  return (
    <div className="flex flex-col gap-5">
      <InlineAlert tone="neutral">
        Peças vetoriais (logotipo, foto de perfil, banner e modelo de thumbnail) são desenhadas pelo Channel Architect em SVG e exportadas em PNG nas medidas do YouTube. Geração de imagens com o Gemini e o Visual Production Studio ainda não estão integrados — você também pode enviar suas próprias imagens.
      </InlineAlert>
      <SectionGenerator s={s} section="visual" has={Boolean(m?.visual)} label="direção visual" />
      {m?.visual && (
        <>
          <PaletteEditor c={c} manual={m} />
          <ManualSectionView manual={m} section="visual" />
          <AssetsPanel c={c} />
          <Button variant="primary" className="self-start" onClick={onNext}>Seguir para o planejamento de conteúdo</Button>
        </>
      )}
    </div>
  );
}

function PaletteEditor({ c, manual }: { c: ChannelDetailDTO; manual: ChannelManual }) {
  const v = manual.visual!;
  const [palette, setPalette] = useState(v.palette);
  const [typo, setTypo] = useState(v.typography);
  useEffect(() => {
    setPalette(v.palette);
    setTypo(v.typography);
  }, [v]);
  const save = useChMutation(() => chApi.editDraft(c.id, { ...manual, visual: { ...v, palette, typography: typo } }));
  const valid = palette.every((p) => /^#[0-9a-fA-F]{6}$/.test(p.hex));
  return (
    <Card padding="md" className="flex flex-col gap-3">
      <h3 className="font-medium">Paleta e tipografia (editáveis)</h3>
      <ul className="grid gap-2 sm:grid-cols-2" aria-label="Paleta de cores">
        {palette.map((p, i) => (
          <li key={i} className="flex items-center gap-2">
            <input type="color" aria-label={`Cor ${p.name}`} value={/^#[0-9a-fA-F]{6}$/.test(p.hex) ? p.hex : "#000000"} onChange={(e) => setPalette(palette.map((x, j) => (j === i ? { ...x, hex: e.target.value.toUpperCase() } : x)))} className="h-9 w-10 rounded-sm border border-line bg-transparent" />
            <Input aria-label={`Hex de ${p.name}`} value={p.hex} className="w-28 font-mono" onChange={(e) => setPalette(palette.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)))} />
            <span className="min-w-0 flex-1 truncate text-sm">{p.name}<span className="block truncate text-xs text-fg-subtle">{p.usage}</span></span>
          </li>
        ))}
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="ty-h" label="Fonte dos títulos"><Input id="ty-h" value={typo.headings} onChange={(e) => setTypo({ ...typo, headings: e.target.value })} /></Field>
        <Field id="ty-b" label="Fonte dos textos"><Input id="ty-b" value={typo.body} onChange={(e) => setTypo({ ...typo, body: e.target.value })} /></Field>
      </div>
      <Button size="sm" variant="primary" className="self-start" disabled={!valid || JSON.stringify({ palette, typo }) === JSON.stringify({ palette: v.palette, typo: v.typography })} loading={save.isPending} onClick={() => save.mutate()}>Salvar paleta e tipografia</Button>
      {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
    </Card>
  );
}

/** Propostas por tipo: gerar, variar, comparar lado a lado, aprovar, descartar, baixar SVG/PNG, enviar a própria imagem. */
export function AssetsPanel({ c }: { c: ChannelDetailDTO }) {
  const [kind, setKind] = useState<AssetKind>("logo");
  const [instructions, setInstructions] = useState("");
  const gen = useChMutation((p: { kind: AssetKind; basedOn: string | null }) => chApi.generateAsset(c.id, { ...p, instructions }));
  const status = useChMutation((p: { id: string; st: "approved" | "proposal" | "discarded" }) => chApi.assetStatus(c.id, p.id, p.st));
  const upload = useChMutation(async (f: File) => chApi.addAsset(c.id, { fileId: (await chApi.upload(f)).id, kind, label: "Enviada por você" }));
  const input = useRef<HTMLInputElement>(null);
  const list = c.assets.filter((a) => a.kind === kind);
  const err = gen.error ?? status.error ?? upload.error;
  return (
    <Card padding="md" className="flex flex-col gap-3" data-testid="assets">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Peças da identidade</h3>
        <SegmentedControl label="Tipo de peça" value={kind} onChange={setKind} options={(["logo", "profile", "banner", "thumbnail_template"] as const).map((k) => ({ value: k, label: KIND_LABEL[k]! }))} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input aria-label="Instruções para a proposta" placeholder="Instruções opcionais (ex.: mais minimalista, sem texto)" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        <Button variant="primary" leftIcon={<Sparkles size={14} />} loading={gen.isPending} onClick={() => gen.mutate({ kind, basedOn: null })}>Nova proposta</Button>
        <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
        <Button variant="secondary" leftIcon={<Upload size={14} />} loading={upload.isPending} onClick={() => input.current?.click()}>Enviar imagem</Button>
      </div>
      {gen.isPending && <GenerationIndicator label={`Desenhando ${KIND_LABEL[kind]!.toLowerCase()}`} />}
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      {list.length === 0 ? (
        <p className="text-sm text-fg-subtle">Nenhuma proposta de {KIND_LABEL[kind]!.toLowerCase()} ainda.</p>
      ) : (
        <ul className={cn("grid gap-3", kind === "banner" || kind === "thumbnail_template" ? "sm:grid-cols-2" : "grid-cols-2 sm:grid-cols-3")} aria-label={`Propostas de ${KIND_LABEL[kind]}`}>
          {list.map((a) => <AssetCard key={a.id} c={c} a={a} onStatus={(st) => status.mutate({ id: a.id, st })} onVariation={() => gen.mutate({ kind, basedOn: a.id })} busy={gen.isPending || status.isPending} />)}
        </ul>
      )}
    </Card>
  );
}

function AssetCard({ c, a, onStatus, onVariation, busy }: { c: ChannelDetailDTO; a: ChannelAssetDTO; onStatus: (s: "approved" | "proposal" | "discarded") => void; onVariation: () => void; busy: boolean }) {
  const svg = a.mimeType === "image/svg+xml";
  return (
    <li>
      <Card padding="sm" className={cn("flex flex-col gap-2", a.status === "approved" && "border-success")} data-testid="asset-card">
        <div className={cn("overflow-hidden rounded-md bg-[repeating-conic-gradient(#1a1a1a_0_25%,#222_0_50%)] bg-[length:16px_16px]", a.kind === "profile" && "mx-auto aspect-square w-3/4 rounded-full")}>
          <img src={chApi.fileUrl(c.id, a.fileId)} alt={`${KIND_LABEL[a.kind]} — ${a.label || "proposta"}`} className={cn("w-full object-contain", a.kind === "profile" ? "aspect-square object-cover" : a.kind === "banner" ? "aspect-video" : "aspect-square")} />
        </div>
        <p className="line-clamp-2 text-xs text-fg-muted">{a.label || (a.source === "upload" ? "Enviada por você" : "Proposta")}</p>
        <div className="flex flex-wrap items-center gap-1">
          {a.status === "approved" ? <Badge tone="success"><Check size={11} /> Aprovada</Badge> : <Button size="sm" variant="secondary" disabled={busy} onClick={() => onStatus("approved")}>Aprovar</Button>}
          {svg && <Button size="sm" variant="ghost" disabled={busy} onClick={onVariation}>Variação</Button>}
          <a href={chApi.fileUrl(c.id, a.fileId, true)} className="inline-flex h-8 items-center gap-1 px-2 text-xs text-fg-subtle hover:text-fg" aria-label={`Baixar ${svg ? "SVG" : "imagem"}`}><Download size={12} />{svg ? "SVG" : "Arquivo"}</a>
          {svg && <a href={chApi.pngUrl(c.id, a.id)} className="inline-flex h-8 items-center gap-1 px-2 text-xs text-fg-subtle hover:text-fg" aria-label="Baixar PNG"><Image size={12} />PNG</a>}
          {a.status !== "approved" && <IconButton size="icon-sm" label="Descartar proposta" icon={<X size={13} />} disabled={busy} onClick={() => onStatus("discarded")} />}
        </div>
      </Card>
    </li>
  );
}

/* ---------------- 5. Conteúdo (estratégia + comunicação) ---------------- */

function StrategyStep({ s, c, onNext }: { s: ChannelSessionDTO; c: ChannelDetailDTO; onNext: () => void }) {
  const m = c.draft?.manual;
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Estratégia de conteúdo</h2>
        <SectionGenerator s={s} section="strategy" has={Boolean(m?.strategy)} label="estratégia de conteúdo" />
        {m?.strategy && <ManualSectionView manual={m} section="strategy" />}
      </section>
      {m?.strategy && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-medium">Comunicação e roteiro</h2>
          <p className="text-sm text-fg-muted">Diretrizes compartilhadas com o Script Agent e os demais agentes de produção autorizados no canal.</p>
          <SectionGenerator s={s} section="communication" has={Boolean(m.communication)} label="diretrizes de comunicação" />
          {m.communication && <ManualSectionView manual={m} section="communication" />}
        </section>
      )}
      {m?.communication && <Button variant="primary" className="self-start" onClick={onNext}>Gerar o Manual de Identidade</Button>}
    </div>
  );
}

/* ---------------- 6. Manual ---------------- */

export function ManualStep({ c, onNext }: { c: ChannelDetailDTO; onNext?: () => void }) {
  const v = c.draft ?? c.approved;
  const text = useManualText(c.id, v?.version, Boolean(v));
  if (!v) return <EmptyState icon={<Sparkles size={20} />} title="Manual ainda não iniciado" description="Construa o posicionamento para começar o Manual de Identidade." />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={v.status === "approved" ? "success" : "warning"}>{v.status === "approved" ? `Versão ${v.version} aprovada` : `Rascunho v${v.version}`}</Badge>
        <a href={chApi.manualUrl(c.id, v.version)} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-sm hover:bg-ink-800"><Download size={14} /> Exportar (.md)</a>
        <a href={`/canais/${c.id}/manual?v=${v.version}`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-sm hover:bg-ink-800">Versão para imprimir / PDF</a>
        {onNext && c.draft && <Button variant="primary" size="sm" className="ml-auto" onClick={onNext}>Revisar e aprovar</Button>}
      </div>
      {text.isLoading ? <LoadingState /> : text.isError ? <ErrorState description={errorMessage(text.error)} onRetry={() => void text.refetch()} /> : (
        <Card padding="lg" className="max-w-none" data-testid="manual"><Markdown>{text.data!}</Markdown></Card>
      )}
    </div>
  );
}

/* ---------------- 7. Revisão e aprovação ---------------- */

const SECTIONS: [keyof ChannelManual, string][] = [["identity", "Identidade e posicionamento"], ["contentPillars", "Pilares de conteúdo"], ["narrative", "Diretrizes narrativas"], ["visual", "Identidade visual"], ["strategy", "Estratégia de conteúdo"], ["communication", "Comunicação e roteiro"]];

function ReviewStep({ s, c, onApproved, onNavigate }: { s: ChannelSessionDTO; c: ChannelDetailDTO; onApproved: () => void; onNavigate: (h: string) => void }) {
  const approve = useChMutation(() => chApi.approve(c.id));
  const discard = useChMutation(() => chApi.discardDraft(c.id));
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const d = c.draft;
  const prev = c.approved;
  const rows = useMemo(() => (d ? SECTIONS.map(([k, label]) => ({ k, label, present: Boolean(Array.isArray(d.manual[k]) ? (d.manual[k] as unknown[]).length : d.manual[k]), changed: !prev || JSON.stringify(prev.manual[k]) !== JSON.stringify(d.manual[k]) })) : []), [d, prev]);
  if (!d) return <EmptyState icon={<Check size={20} />} title="Nada aguardando aprovação" description={prev ? `A versão ${prev.version} é a identidade vigente.` : "Gere o manual primeiro."} />;
  const approvedAssets = c.assets.filter((a) => a.status === "approved");
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <div>
        <h2 className="text-lg font-medium">{s.mode === "reformulate" ? "Proposta de reformulação" : "Revisão do Manual de Identidade"}</h2>
        <p className="text-sm text-fg-muted">{prev ? `Compare com a versão vigente (v${prev.version}). Ao aprovar, a v${d.version} passa a valer e a anterior fica no histórico.` : "Ao aprovar, o canal é salvo no SEO Master com esta identidade."} Nada é aplicado sem a sua aprovação.</p>
      </div>
      <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Seções do manual">
        {rows.map((r) => (
          <li key={r.k} className="flex items-center gap-3 px-3 py-2.5 text-sm">
            <span className="min-w-0 flex-1">{r.label}</span>
            {!r.present ? <Badge tone="warning">Não gerada</Badge> : prev ? (r.changed ? <Badge tone="brand">Alterada</Badge> : <Badge tone="neutral">Sem mudanças</Badge>) : <Badge tone="success">Pronta</Badge>}
          </li>
        ))}
      </ul>
      {d.preserved.length > 0 && <InlineAlert tone="success">Preservado por sua decisão (não alterado): {d.preserved.map((k) => ELEMENT_LABEL[k]).join(", ")}.</InlineAlert>}
      <p className="text-sm text-fg-subtle">Peças aprovadas: {approvedAssets.length ? approvedAssets.map((a) => KIND_LABEL[a.kind]).join(", ") : "nenhuma (opcional)"}.</p>
      {prev && d.manual.identity && prev.manual.identity && (
        <div className="grid gap-3 text-sm md:grid-cols-2">
          <Card padding="md"><p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Vigente (v{prev.version})</p><p className="mt-1 font-medium">{prev.manual.identity.name}</p><p className="text-fg-muted">{prev.manual.identity.positioning}</p><p className="mt-1 text-xs text-fg-subtle">Tom: {prev.manual.identity.tone}</p></Card>
          <Card padding="md" className="border-brand-line"><p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Proposta (v{d.version})</p><p className="mt-1 font-medium">{d.manual.identity.name}</p><p className="text-fg-muted">{d.manual.identity.positioning}</p><p className="mt-1 text-xs text-fg-subtle">Tom: {d.manual.identity.tone}</p></Card>
        </div>
      )}
      {(approve.error ?? discard.error) && <InlineAlert>{errorMessage(approve.error ?? discard.error)}</InlineAlert>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" leftIcon={<Check size={14} />} loading={approve.isPending} onClick={() => approve.mutate(undefined, { onSuccess: onApproved })}>Aprovar e salvar o canal</Button>
        <Button variant="ghost" onClick={() => setConfirmDiscard(true)}>Descartar proposta</Button>
      </div>
      <ConfirmDialog open={confirmDiscard} onClose={() => setConfirmDiscard(false)} title="Descartar a proposta?" description={prev ? "A versão vigente continua valendo." : "O rascunho é descartado; a entrevista continua salva."} confirmLabel="Descartar" loading={discard.isPending} onConfirm={() => discard.mutate(undefined, { onSuccess: () => { setConfirmDiscard(false); onNavigate(`/canais/${c.id}`); } })} />
    </div>
  );
}

/* ---------------- 8. Salvo ---------------- */

function DoneStep({ c, Link, onNavigate }: { c: ChannelDetailDTO; Link: LinkComp; onNavigate: (h: string) => void }) {
  return (
    <Card padding="lg" className="flex max-w-2xl flex-col gap-3">
      <h2 className="text-lg font-medium">Canal salvo no SEO Master</h2>
      {c.approved ? (
        <>
          <p className="text-sm text-fg-muted">{c.name} — Manual de Identidade v{c.approved.version} aprovado. As diretrizes vão para o Sigma e para os agentes autorizados no canal, em todos os projetos vinculados a ele.</p>
          <ChannelSwatches palette={c.palette} />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => onNavigate(`/canais/${c.id}`)}>Ver visão geral do canal</Button>
            <Button variant="secondary" onClick={() => onNavigate(`/canais/${c.id}?tab=agentes`)}>Autorizar agentes</Button>
            <Link href={`/canais/${c.id}?tab=projetos`} className="inline-flex h-10 items-center px-3 text-sm text-fg-subtle hover:text-fg">Vincular projetos</Link>
          </div>
        </>
      ) : (
        <p className="text-sm text-fg-muted">Esta sessão foi encerrada sem aprovação.</p>
      )}
    </Card>
  );
}
