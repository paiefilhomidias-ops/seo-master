"use client";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SpyChannelDTO } from "@seo-master/contracts";
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, Tabs, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Plus, Radar, Search, Send } from "@seo-master/ui/icons";
import { EVENT_LABEL, MONITOR_LABEL, compact, dt, nf, spyApi, useChannels, useEvents, useQuota, useRefs, useReports, useSpyMutation, type Monitor, type Suggestion } from "./api";
import { BarList } from "./charts";
import { REPORT_LABEL, ReportView } from "./ReportView";

export const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn("h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />;

export function QuotaBar() {
  const q = useQuota();
  if (!q.data) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted" data-testid="quota">
      {!q.data.configured && <InlineAlert tone="warning" className="w-full">A YouTube Data API não está configurada neste ambiente (YOUTUBE_API_KEY). Sem ela, não é possível cadastrar nem coletar canais.</InlineAlert>}
      <span>Cota da YouTube Data API hoje: <span className="tabular-nums text-fg">{nf(q.data.used)}</span> de {nf(q.data.limit)} unidades</span>
      <span className="text-fg-subtle">· coleta ≈ 3–5 unidades por canal · busca 100</span>
    </div>
  );
}

function ChannelCard({ c, onOpen }: { c: SpyChannelDTO; onOpen: () => void }) {
  return (
    <Card variant="interactive" padding="md" role="link" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()} data-testid="spy-channel">
      <div className="flex items-start gap-3">
        {c.thumbnailUrl ? <img src={c.thumbnailUrl} alt="" className="size-10 shrink-0 rounded-full bg-ink-700 object-cover" /> : <div className="size-10 shrink-0 rounded-full bg-ink-700" />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{c.title}</p>
          <p className="truncate text-xs text-fg-subtle">{c.handle ?? c.youtubeChannelId}</p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
            {c.role === "protagonist" ? <Badge tone="brand">Seu canal</Badge> : <Badge tone="outline">Concorrente</Badge>}
            {c.category && <Badge tone="neutral">{c.category}</Badge>}
            <Badge tone="neutral">{MONITOR_LABEL[c.monitor]}</Badge>
            {c.syncing && <Badge tone="warning">Coletando…</Badge>}
            {c.lastError && !c.syncing && <Badge tone="warning">Última coleta falhou</Badge>}
          </div>
          {c.metrics && (
            <p className="mt-2 text-xs text-fg-muted">
              {c.metrics.subscribers === null ? "Inscritos ocultos" : `${compact(c.metrics.subscribers)} inscritos`} · {compact(c.metrics.views)} visualizações · {nf(c.metrics.uploadsPerWeek90d, 1)} vídeo(s)/semana
            </p>
          )}
          <p className="mt-1 text-[11px] text-fg-subtle">Coletado em {dt(c.lastSyncedAt, true)}</p>
        </div>
      </div>
    </Card>
  );
}

function AddDialog({ open, onClose, onAdded, hasProtagonist }: { open: boolean; onClose: () => void; onAdded: (c: SpyChannelDTO) => void; hasProtagonist: boolean }) {
  const refs = useRefs();
  const [tab, setTab] = useState("manual");
  const [f, setF] = useState({ ref: "", role: "competitor" as "competitor" | "protagonist", niche: "", category: "", tags: "", monitor: "weekly" as Monitor, channelId: "", projectId: "" });
  const [crit, setCrit] = useState({ niche: "", subniche: "", audience: "", topics: "", formats: "" });
  const [from, setFrom] = useState("");
  const [found, setFound] = useState<{ query: string; units: number; channels: Suggestion[] } | null>(null);
  const add = useSpyMutation((ref?: string) => spyApi.add({ ref: ref ?? f.ref.trim(), role: ref ? "competitor" : f.role, niche: f.niche || crit.niche, category: f.category, tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean), monitor: f.monitor, channelId: f.channelId || null, projectId: f.projectId || null }));
  const suggest = useSpyMutation(() => spyApi.suggest(crit));
  useEffect(() => {
    if (!from) return;
    void spyApi.criteria(from).then((c) => setCrit((x) => ({ ...x, niche: c.niche || x.niche, topics: c.topics || x.topics })));
  }, [from]);
  const err = add.error ?? suggest.error;
  return (
    <Dialog open={open} onClose={onClose} title="Adicionar canal" className="sm:max-w-2xl">
      <div data-testid="add-channel" className="flex flex-col gap-3">
        <Tabs items={[{ id: "manual", label: "Por endereço" }, { id: "suggest", label: "Sugerir por nicho" }]} value={tab} onChange={setTab} />
        {tab === "manual" ? (
          <>
            <Field id="spy-ref" label="Canal do YouTube" hint="@handle, ID (UC…) ou endereço do canal"><Input id="spy-ref" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} placeholder="@canal ou https://www.youtube.com/@canal" /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="spy-role" label="Papel"><Sel id="spy-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as "competitor" })}><option value="competitor">Concorrente</option><option value="protagonist">Meu canal (protagonista)</option></Sel></Field>
              <Field id="spy-mon" label="Monitoramento"><Sel id="spy-mon" value={f.monitor} onChange={(e) => setF({ ...f, monitor: e.target.value as Monitor })}>{(Object.keys(MONITOR_LABEL) as Monitor[]).map((m) => <option key={m} value={m}>{MONITOR_LABEL[m]}</option>)}</Sel></Field>
              <Field id="spy-niche" label="Nicho"><Input id="spy-niche" value={f.niche} onChange={(e) => setF({ ...f, niche: e.target.value })} /></Field>
              <Field id="spy-cat" label="Categoria"><Input id="spy-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="Ex.: Concorrentes diretos" /></Field>
              <Field id="spy-tags" label="Etiquetas (separadas por vírgula)"><Input id="spy-tags" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></Field>
              <Field id="spy-proj" label="Projeto"><Sel id="spy-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
            </div>
            {f.role === "protagonist" && hasProtagonist && <p className="text-xs text-fg-subtle">O canal protagonista atual passa a ser tratado como concorrente.</p>}
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={f.ref.trim().length < 2} loading={add.isPending} onClick={() => add.mutate(undefined, { onSuccess: onAdded })}>Adicionar</Button></div>
          </>
        ) : (
          <>
            <p className="text-xs text-fg-muted">Busca canais na pesquisa oficial do YouTube com os critérios abaixo (custa 101 unidades da cota). A API oficial não oferece “canais relacionados”; confira cada sugestão antes de adicionar.</p>
            {(refs.channels.data ?? []).length > 0 && (
              <Field id="spy-from" label="Preencher a partir do canal (Channel Architect)"><Sel id="spy-from" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">—</option>{refs.channels.data!.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {([["niche", "Nicho"], ["subniche", "Subnicho"], ["audience", "Público"], ["topics", "Temas"], ["formats", "Formatos"]] as const).map(([k, l]) => (
                <Field key={k} id={`crit-${k}`} label={l}><Input id={`crit-${k}`} value={crit[k]} onChange={(e) => setCrit({ ...crit, [k]: e.target.value })} /></Field>
              ))}
            </div>
            <div className="flex justify-end"><Button leftIcon={<Search size={15} />} disabled={!Object.values(crit).some((x) => x.trim().length >= 2)} loading={suggest.isPending} onClick={() => suggest.mutate(undefined, { onSuccess: setFound })}>Buscar canais</Button></div>
            {found && (
              <div>
                <p className="text-xs text-fg-subtle">Busca: “{found.query}” · {found.units} unidades</p>
                {found.channels.length === 0 ? <p className="mt-2 text-sm text-fg-muted">Nenhum canal novo encontrado.</p> : (
                  <ul className="mt-2 flex flex-col gap-2" aria-label="Canais sugeridos">
                    {found.channels.map((c) => (
                      <li key={c.youtubeChannelId} className="flex items-center gap-3 rounded-md border border-line p-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{c.title}</p>
                          <p className="truncate text-xs text-fg-subtle">{c.subscribers === null ? "inscritos ocultos" : `${compact(c.subscribers)} inscritos`} · {nf(c.videoCount)} vídeos · {c.description}</p>
                        </div>
                        <Button size="sm" loading={add.isPending && add.variables === c.youtubeChannelId} onClick={() => add.mutate(c.youtubeChannelId, { onSuccess: () => setFound({ ...found, channels: found.channels.filter((x) => x.youtubeChannelId !== c.youtubeChannelId) }) })}>Adicionar</Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
        {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

/** Comparação: seu canal × concorrentes, uma métrica por gráfico, com tabela. */
export function Comparison({ channels }: { channels: SpyChannelDTO[] }) {
  const ready = channels.filter((c) => c.lastSyncedAt);
  const [sel, setSel] = useState<string[]>([]);
  useEffect(() => {
    if (!sel.length && ready.length) setSel(ready.slice(0, 6).map((c) => c.id));
  }, [ready, sel.length]);
  const cmp = useQuery({ queryKey: ["spy", "compare", sel], queryFn: () => spyApi.compare(sel), enabled: sel.length > 0 });
  const [ask, setAsk] = useState("Quais oportunidades de conteúdo e posicionamento meu canal tem frente a esses concorrentes?");
  const [sigmaOk, setSigmaOk] = useState<string | null>(null);
  const sigma = useSpyMutation(() => spyApi.sigma(sel, ask));
  const [kind, setKind] = useState("strategic");
  const [instr, setInstr] = useState("");
  const [made, setMade] = useState<string | null>(null);
  const create = useSpyMutation(() => spyApi.createReport({ kind, channelIds: sel, instructions: instr, projectId: null }));
  const rep = useQuery({ queryKey: ["spy", "report", made ?? ""], queryFn: () => spyApi.report(made!), enabled: Boolean(made) });
  if (!ready.length) return <EmptyState icon={<Radar size={20} />} title="Nada para comparar ainda" description="Adicione canais e aguarde a primeira coleta." />;
  const rows = cmp.data?.channels ?? [];
  const bar = (title: string, pick: (r: (typeof rows)[number]) => number | null, fmt: (n: number | null) => string, subtitle?: string) => <BarList title={title} subtitle={subtitle} format={fmt} rows={rows.map((r) => ({ label: r.title, value: pick(r), highlight: r.role === "protagonist" }))} />;
  return (
    <div className="flex flex-col gap-4" data-testid="comparison">
      <fieldset className="flex flex-wrap gap-2" aria-label="Canais na comparação">
        {ready.map((c) => (
          <label key={c.id} className={cn("flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-sm", sel.includes(c.id) ? "border-line-focus bg-ink-800" : "border-line text-fg-muted")}>
            <input type="checkbox" checked={sel.includes(c.id)} onChange={(e) => setSel(e.target.checked ? [...sel, c.id].slice(0, 6) : sel.filter((x) => x !== c.id))} />
            {c.title}{c.role === "protagonist" && " (seu canal)"}
          </label>
        ))}
      </fieldset>
      {cmp.isLoading ? <LoadingState /> : cmp.isError ? <ErrorState description={errorMessage(cmp.error)} /> : rows.length > 0 && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {bar("Inscritos", (r) => r.metrics.subscribers, compact, "Público; alguns canais ocultam")}
            {bar("Visualizações totais", (r) => r.metrics.views, compact)}
            {bar("Vídeos por semana (90 dias)", (r) => r.metrics.uploadsPerWeek90d, (n) => nf(n, 1))}
            {bar("Visualizações por dia (mediana dos recentes)", (r) => r.metrics.medianViewsPerDayRecent, (n) => nf(n, 1), "Últimos 30 vídeos coletados")}
            {bar("Mediana de visualizações (recentes)", (r) => r.metrics.medianViewsRecent, compact)}
            {bar("Tamanho médio do título (caracteres)", (r) => r.titles.avgChars, (n) => nf(n))}
          </div>
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-left text-xs" aria-label="Comparação detalhada">
              <thead><tr className="text-fg-subtle">{["Canal", "Vídeos coletados", "Formatos", "Títulos com número", "Perguntas", "Termos mais usados", "Última publicação"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="px-2 py-1.5 font-medium">{r.title}</td>
                    <td className="px-2 py-1.5 tabular-nums">{r.metrics.collectedVideos}</td>
                    <td className="px-2 py-1.5">{Object.entries(r.metrics.formats).map(([k, v]) => `${k} ${v}`).join(" · ")}</td>
                    <td className="px-2 py-1.5 tabular-nums">{r.titles.withNumbers}%</td>
                    <td className="px-2 py-1.5 tabular-nums">{r.titles.questions}%</td>
                    <td className="px-2 py-1.5">{r.titles.topWords.slice(0, 5).map((w) => w.term).join(", ") || "—"}</td>
                    <td className="px-2 py-1.5">{dt(r.metrics.lastUploadAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.some((r) => r.ownerMetrics) && <p className="text-xs text-fg-muted">Métricas privadas (CTR, retenção, impressões) aparecem só para o seu canal, informadas por você, no perfil dele. As dos concorrentes não são públicas.</p>}
          <ul className="list-disc pl-5 text-xs text-fg-subtle">{cmp.data!.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
        </>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card padding="md" data-testid="report-create">
          <p className="font-medium">Gerar relatório com os canais selecionados</p>
          <div className="mt-2 flex flex-col gap-2">
            <Field id="cmp-kind" label="Tipo"><Sel id="cmp-kind" value={kind} onChange={(e) => setKind(e.target.value)}>{["strategic", "comparison", "titles", "thumbnails", "strategy"].map((k) => <option key={k} value={k}>{REPORT_LABEL[k]}{k === "comparison" ? " (sem IA)" : ""}</option>)}</Sel></Field>
            <Field id="cmp-instr" label="Orientações (opcional)"><Input id="cmp-instr" value={instr} onChange={(e) => setInstr(e.target.value)} /></Field>
            <Button variant="primary" disabled={!sel.length} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (r) => setMade(r.id) })}>Gerar relatório</Button>
            {kind !== "comparison" && <p className="text-xs text-fg-subtle">A interpretação usa créditos de IA (Agent Core). Os dados coletados são calculados sem IA.</p>}
            {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
          </div>
        </Card>
        <Card padding="md" data-testid="sigma-ask">
          <p className="font-medium">Pedir análise ao Sigma</p>
          <p className="mt-1 text-xs text-fg-muted">Cria um projeto no Sigma com seu pedido e os dados públicos coletados em anexo; ele distribui o trabalho entre os agentes.</p>
          <Textarea aria-label="Pedido ao Sigma" className="mt-2" rows={3} value={ask} onChange={(e) => setAsk(e.target.value)} />
          <Button className="mt-2" leftIcon={<Send size={15} />} disabled={!sel.length || ask.trim().length < 3} loading={sigma.isPending} onClick={() => sigma.mutate(undefined, { onSuccess: (p) => setSigmaOk(p.id) })}>Enviar ao Sigma</Button>
          {sigmaOk && <InlineAlert tone="success" className="mt-2">Projeto criado no Sigma. <a className="underline" href={`/sigma/${sigmaOk}`}>Abrir projeto</a></InlineAlert>}
          {sigma.isError && <InlineAlert className="mt-2">{errorMessage(sigma.error)}</InlineAlert>}
        </Card>
      </div>
      {rep.data && <ReportView report={rep.data} onDeleted={() => setMade(null)} />}
    </div>
  );
}

export function EventList({ channelId }: { channelId?: string }) {
  const ev = useEvents(channelId);
  if (ev.isLoading) return <LoadingState />;
  if (!ev.data?.length) return <p className="text-sm text-fg-muted">Sem eventos ainda.</p>;
  return (
    <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Histórico de monitoramento">
      {ev.data.map((e) => (
        <li key={e.id} className="flex flex-col gap-0.5 px-3 py-2 text-sm sm:flex-row sm:items-baseline sm:gap-3">
          <span className="shrink-0 text-xs text-fg-subtle">{dt(e.createdAt, true)}</span>
          <Badge tone={e.kind === "sync_failed" ? "warning" : "neutral"} className="shrink-0">{EVENT_LABEL[e.kind] ?? e.kind}</Badge>
          <span className="min-w-0">{!channelId && <span className="font-medium">{e.channel}: </span>}{e.detail}</span>
        </li>
      ))}
    </ul>
  );
}

export function ReportList({ channelId }: { channelId?: string }) {
  const list = useReports(channelId);
  const [open, setOpen] = useState<string | null>(null);
  const cur = list.data?.find((r) => r.id === open);
  if (list.isLoading) return <LoadingState />;
  if (!list.data?.length) return <p className="text-sm text-fg-muted">Nenhum relatório ainda. Gere relatórios na comparação ou no perfil de um canal; resumos do monitoramento aparecem aqui automaticamente.</p>;
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Relatórios">
        {list.data.map((r) => (
          <li key={r.id}>
            <button type="button" className={cn("flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm hover:bg-ink-800", open === r.id && "bg-ink-800")} onClick={() => setOpen(open === r.id ? null : r.id)}>
              <span className="font-medium">{r.title}</span>
              <span className="text-xs text-fg-subtle">{REPORT_LABEL[r.kind]} · {dt(r.createdAt, true)}{r.project ? ` · ${r.project.name}` : ""}</span>
            </button>
          </li>
        ))}
      </ul>
      {cur && <ReportView report={cur} onDeleted={() => setOpen(null)} />}
    </div>
  );
}

/** SpySEO: inteligência competitiva com dados públicos do YouTube. */
export function SpyHome({ onNavigate }: { onNavigate: (h: string) => void }) {
  const list = useChannels();
  const [tab, setTab] = useState("canais");
  const [adding, setAdding] = useState(false);
  const [cat, setCat] = useState("");
  const cats = useMemo(() => [...new Set((list.data ?? []).map((c) => c.category).filter(Boolean))], [list.data]);
  const shown = (list.data ?? []).filter((c) => !cat || c.category === cat);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <h1 className="text-2xl font-semibold tracking-tight">SpySEO</h1>
      <p className="mt-1 max-w-3xl text-sm text-fg-muted">Inteligência competitiva com dados públicos do YouTube: acompanhe concorrentes, compare com o seu canal e transforme padrões observados em oportunidades originais. CTR, retenção, impressões e receita de outros canais não são públicos e nunca são estimados.</p>
      <div className="mt-3"><QuotaBar /></div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => setAdding(true)}>Adicionar canal</Button>
      </div>
      <Tabs className="mt-5" items={[{ id: "canais", label: "Canais" }, { id: "comparacao", label: "Comparação" }, { id: "monitoramento", label: "Monitoramento" }, { id: "relatorios", label: "Relatórios" }]} value={tab} onChange={setTab} />
      <div className="mt-4">
        {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState description={errorMessage(list.error)} /> : tab === "canais" ? (
          list.data!.length === 0 ? (
            <EmptyState icon={<Radar size={20} />} title="Nenhum canal acompanhado" description="Adicione o seu canal (protagonista) e os concorrentes pelo @, ID ou endereço — ou busque sugestões por nicho." />
          ) : (
            <>
              {cats.length > 0 && (
                <div className="mb-3 max-w-56"><Field id="spy-filter" label="Categoria"><Sel id="spy-filter" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas</option>{cats.map((c) => <option key={c} value={c}>{c}</option>)}</Sel></Field></div>
              )}
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Canais acompanhados">
                {shown.map((c) => <li key={c.id}><ChannelCard c={c} onOpen={() => onNavigate(`/spyseo/${c.id}`)} /></li>)}
              </ul>
            </>
          )
        ) : tab === "comparacao" ? <Comparison channels={list.data!} /> : tab === "monitoramento" ? <EventList /> : <ReportList />}
      </div>
      <AddDialog open={adding} onClose={() => setAdding(false)} hasProtagonist={(list.data ?? []).some((c) => c.role === "protagonist")} onAdded={(c) => { setAdding(false); onNavigate(`/spyseo/${c.id}`); }} />
    </div>
  );
}
