"use client";
import { useState } from "react";
import { Badge, Button, ErrorState, InlineAlert, LoadingState, errorMessage } from "@seo-master/ui";
import { RotateCw } from "@seo-master/ui/icons";
import { adminApi, useAdmin, useAdminMutation, type PerformanceDTO, type QueueStateKey } from "./api";
import { ConfirmAction, Section, Stat, StateBadge, Table, Td } from "./parts";

const QUEUE_COLS: { key: QueueStateKey; label: string }[] = [
  { key: "waiting", label: "Aguardando" },
  { key: "queued", label: "Na fila" },
  { key: "running", label: "Em processamento" },
  { key: "done", label: "Concluídas (24 h)" },
  { key: "failed", label: "Falharam (24 h)" },
  { key: "cancelled", label: "Canceladas (24 h)" },
];

const dur = (sec: number) => (sec < 60 ? `${sec}s` : sec < 3600 ? `${Math.floor(sec / 60)} min` : `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} min`);
const time = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Volume real de requisições por minuto (última hora), barras simples com o valor no título. */
function MinuteBars({ data }: { data: PerformanceDTO["requests"]["perMinute"] }) {
  if (!data.length) return <p className="text-sm text-fg-subtle">Ainda não há requisições registradas desde que o servidor iniciou.</p>;
  const max = Math.max(...data.map((d) => d.count), 1);
  const w = 8;
  const gap = 2;
  const h = 64;
  return (
    <figure className="flex flex-col gap-1">
      <svg role="img" aria-label="Requisições por minuto na última hora" width={data.length * (w + gap)} height={h} className="max-w-full">
        {data.map((d, i) => {
          const bh = Math.max(1, Math.round((d.count / max) * (h - 2)));
          return (
            <rect key={d.at} x={i * (w + gap)} y={h - bh} width={w} height={bh} rx={2} className={d.errors ? "fill-warning" : "fill-brand"}>
              <title>{`${time(d.at)}: ${d.count} requisições, ${d.errors} com erro, média ${d.avgMs} ms`}</title>
            </rect>
          );
        })}
      </svg>
      <figcaption className="text-[11px] text-fg-subtle">Máximo no período: {max} req/min. Barras amarelas tiveram erros 5xx.</figcaption>
    </figure>
  );
}

/**
 * Admin → Desempenho (Bloco 32). Exibe apenas medições do servidor; sem valor disponível,
 * mostra "—" e o motivo. Atualiza a cada 15 s enquanto a aba está aberta.
 */
export function PerformanceSection() {
  const q = useAdmin(["performance"], adminApi.performance, { refetchMs: 15_000 });
  const [resetOpen, setResetOpen] = useState(false);
  const reset = useAdminMutation(adminApi.resetPerformance, () => setResetOpen(false));

  if (q.isLoading) return <LoadingState />;
  if (q.isError || !q.data) return <ErrorState title="Não foi possível carregar o desempenho" description={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const p = d.process;
  const db = d.database;
  const disk = d.storage.dataDir.disk;
  const activeQueues = d.queues.queues.reduce((a, x) => a + x.counts.waiting + x.counts.queued + x.counts.running, 0);
  const slowQueues = d.queues.queues.reduce((a, x) => a + x.slow, 0);

  return (
    <div className="flex flex-col gap-8" data-testid="admin-performance">
      <div className="flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
        <span>Medido em {time(d.at)} · servidor ativo há {dur(p.uptimeSec)} · Node {p.node}</span>
        <Button variant="ghost" size="sm" leftIcon={<RotateCw size={13} />} loading={q.isFetching} onClick={() => void q.refetch()}>Atualizar</Button>
      </div>

      <Section title="Servidor" description="Processo da API: memória, CPU (percentual de um núcleo desde a leitura anterior) e atraso do event loop.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Memória (RSS)" value={`${p.memory.rssMb} MB`} hint={`heap ${p.memory.heapUsedMb}/${p.memory.heapTotalMb} MB`} testid="perf-rss" />
          <Stat label="CPU" value={`${p.cpuPercent}%`} />
          <Stat label="Atraso do event loop (p99)" value={`${p.eventLoop.p99Ms} ms`} hint={`média ${p.eventLoop.meanMs} ms · máx ${p.eventLoop.maxMs} ms`} tone={p.eventLoop.p99Ms > 200 ? "warning" : undefined} />
          <Stat label="Requisições em andamento" value={p.inFlight} />
        </div>
      </Section>

      <Section title="Requisições" description={`Contadas desde ${time(d.startedAt)}. Lenta = acima de ${d.requests.slowRequestMs} ms.`}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Total" value={d.requests.total.toLocaleString("pt-BR")} testid="perf-requests" />
          <Stat label="Erros do servidor (5xx)" value={d.requests.errors} hint={`${d.requests.errorRate}% do total`} tone={d.requests.errors ? "danger" : undefined} />
          <Stat label="Lentas recentes" value={d.requests.recentSlow.length} />
          <Stat label="Rotas medidas" value={d.requests.busiest.length} />
        </div>
        <MinuteBars data={d.requests.perMinute} />
        <Table head={["Rota (mais lentas por p95)", "Chamadas", "p50", "p95", "p99", "Máx", "5xx"]} label="Rotas mais lentas">
          {d.requests.slowest.map((r) => (
            <tr key={r.route}>
              <Td className="font-mono text-xs">{r.route}</Td>
              <Td>{r.count}</Td>
              <Td>{r.p50Ms} ms</Td>
              <Td>{r.p95Ms} ms</Td>
              <Td>{r.p99Ms} ms</Td>
              <Td>{r.maxMs} ms</Td>
              <Td className={r.errors ? "text-danger" : undefined}>{r.errors}</Td>
            </tr>
          ))}
        </Table>
        {d.requests.failing.length > 0 && (
          <Table head={["Rota com erros", "Chamadas", "5xx", "4xx"]} label="Rotas com erros">
            {d.requests.failing.map((r) => (
              <tr key={r.route}><Td className="font-mono text-xs">{r.route}</Td><Td>{r.count}</Td><Td className="text-danger">{r.errors}</Td><Td>{r.clientErrors}</Td></tr>
            ))}
          </Table>
        )}
      </Section>

      <Section
        title="Banco de dados"
        description={`${d.storage.database.kind} · ${d.storage.database.sizeMb} MB. Consultas lentas: acima de ${db.thresholdMs} ms. Só o texto parametrizado é registrado — nunca os valores.`}
        actions={<Button variant="secondary" size="sm" onClick={() => setResetOpen(true)} data-testid="perf-reset">Zerar estatísticas de consultas</Button>}
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Consultas medidas" value={db.total.toLocaleString("pt-BR")} hint={`desde ${time(db.since)}`} />
          <Stat label="Tempo médio" value={db.total ? `${Math.round((db.totalMs / db.total) * 10) / 10} ms` : "—"} hint={db.total ? undefined : "sem consultas ainda"} />
          <Stat label="Lentas" value={db.slow} tone={db.slow ? "warning" : undefined} />
          <Stat label="Conexões" value={db.pool ? `${db.pool.total - db.pool.idle}/${db.pool.max} em uso` : "—"} hint={db.pool ? `${db.pool.waiting} aguardando` : "banco embarcado: uma conexão no processo"} />
        </div>
        <Table head={["Consulta (maior tempo total)", "Vezes", "Total", "Máx", "Lentas"]} label="Consultas com maior tempo total">
          {db.topByTotal.map((s) => (
            <tr key={s.sql}>
              <Td className="max-w-[520px] break-all font-mono text-[11px]">{s.sql}</Td>
              <Td>{s.count}</Td>
              <Td>{s.totalMs} ms</Td>
              <Td>{s.maxMs} ms</Td>
              <Td className={s.slow ? "text-warning" : undefined}>{s.slow}</Td>
            </tr>
          ))}
        </Table>
        <Table head={["Maiores tabelas", "Tamanho"]} label="Maiores tabelas">
          {d.storage.database.largestTables.map((t) => <tr key={t.name}><Td className="font-mono text-xs">{t.name}</Td><Td>{t.sizeMb} MB</Td></tr>)}
        </Table>
      </Section>

      <Section title="Filas e tarefas assíncronas" description={`Estados reais lidos das tabelas de trabalho. Lenta = em andamento há mais de ${dur(d.queues.slowAfterSec)}.`}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Itens ativos" value={activeQueues} testid="perf-active" />
          <Stat label="Lentos" value={slowQueues} tone={slowQueues ? "warning" : undefined} />
          <Stat label="Eventos não publicados" value={d.queues.outbox.pending} hint={d.queues.outbox.pending ? `mais antigo há ${dur(d.queues.outbox.oldestSec)}` : undefined} />
          <Stat label="Execuções de agentes (24 h)" value={d.costs.agentRuns.last24h} hint={`${d.costs.agentRuns.running} em andamento · p95 ${d.costs.agentRuns.p95Ms24h} ms`} />
        </div>
        <Table head={["Fila", ...QUEUE_COLS.map((c) => c.label), "Mais antigo ativo"]} label="Filas">
          {d.queues.queues.map((x) => (
            <tr key={x.key} data-queue={x.key}>
              <Td>{x.label}{x.slow > 0 && <Badge tone="warning" className="ml-2">{x.slow} lenta(s)</Badge>}</Td>
              {QUEUE_COLS.map((c) => <Td key={c.key} className={c.key === "failed" && x.counts.failed ? "text-danger" : undefined}>{x.counts[c.key]}</Td>)}
              <Td>{x.oldestActiveSec ? dur(x.oldestActiveSec) : "—"}</Td>
            </tr>
          ))}
        </Table>
      </Section>

      <Section title="Armazenamento" description="Disco do diretório de dados da plataforma e arquivos enviados (inclui lixeira).">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Disco usado" value={disk ? `${disk.usedPercent}%` : "—"} hint={disk ? `${disk.freeGb} GB livres de ${disk.totalGb} GB` : "não foi possível ler o sistema de arquivos"} tone={disk && disk.usedPercent > 90 ? "danger" : disk && disk.usedPercent > 80 ? "warning" : undefined} />
          <Stat label="Banco de dados" value={`${d.storage.database.sizeMb} MB`} />
          <Stat label="Arquivos" value={d.storage.files.count.toLocaleString("pt-BR")} hint={`${d.storage.files.sizeMb} MB`} />
          <Stat label="Na lixeira" value={d.storage.files.inTrash} hint={`${d.storage.files.inTrashMb} MB`} />
        </div>
      </Section>

      <Section title="Integrações e custos externos" description="Custos registrados por chamada aos provedores (separados dos créditos internos). O uso do proprietário não consome créditos, mas o custo do provedor continua contando.">
        <Table head={["Provedor", "Chamadas 24 h", "Custo 24 h", "Chamadas 30 d", "Custo 30 d", "Do proprietário (30 d)"]} label="Custos por provedor">
          {d.costs.byProvider.length === 0 ? (
            <tr><Td className="text-fg-subtle">Nenhuma chamada registrada nos últimos 30 dias.</Td></tr>
          ) : (
            d.costs.byProvider.map((c) => (
              <tr key={c.provider}><Td>{c.provider}</Td><Td>{c.calls24h}</Td><Td>{usd(c.usd24h)}</Td><Td>{c.calls30d}</Td><Td>{usd(c.usd30d)}</Td><Td>{usd(c.ownerUsd30d)}</Td></tr>
            ))
          )}
        </Table>
        {d.costs.failures24h.length > 0 && (
          <Table head={["Falhas de execução (24 h)", "Código", "Vezes"]} label="Falhas de integração">
            {d.costs.failures24h.map((f) => <tr key={`${f.provider}:${f.code}`}><Td>{f.provider}</Td><Td className="font-mono text-xs">{f.code}</Td><Td className="text-danger">{f.count}</Td></tr>)}
          </Table>
        )}
        <Table head={["Integração", "Estado", "Última verificação", "Latência", "Erros recentes", "Circuito"]} label="Disponibilidade das integrações">
          {d.integrations.map((i) => (
            <tr key={i.id}>
              <Td>{i.name}</Td>
              <Td><StateBadge s={i.state} /></Td>
              <Td>{i.lastCheckAt ? new Date(i.lastCheckAt).toLocaleString("pt-BR") : "nunca verificada"}</Td>
              <Td>{i.latencyMs !== null ? `${i.latencyMs} ms` : "—"}</Td>
              <Td className={i.recentErrors ? "text-danger" : undefined}><span title={i.lastError ?? undefined}>{i.recentErrors}</span></Td>
              <Td>{i.circuit ? `${i.circuit.state}${i.circuit.consecutiveFailures ? ` (${i.circuit.consecutiveFailures} falhas seguidas)` : ""}` : "—"}</Td>
            </tr>
          ))}
        </Table>
      </Section>

      {reset.isError && <InlineAlert>{errorMessage(reset.error)}</InlineAlert>}
      <ConfirmAction
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Zerar estatísticas de consultas?"
        description="Útil para medir de novo depois de uma mudança. A ação fica registrada na auditoria."
        changes={["As estatísticas de consultas ao banco voltam a zero.", "Métricas de requisições, filas e custos não são alteradas."]}
        confirmLabel="Zerar"
        tone="primary"
        reasonRequired={false}
        loading={reset.isPending}
        error={reset.error}
        onConfirm={() => reset.mutate(undefined)}
      />
    </div>
  );
}
