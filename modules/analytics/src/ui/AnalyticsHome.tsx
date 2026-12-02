"use client";
import { useEffect, useState } from "react";
import type { ConnectionDTO } from "@seo-master/contracts";
import { Badge, Button, Card, EmptyState, ErrorState, InlineAlert, LoadingState, cn, errorMessage } from "@seo-master/ui";
import { BarChart3, Plug, ShieldCheck } from "@seo-master/ui/icons";
import { compact, dt, useConnections, useStatus, ytaApi } from "./api";

export const STATUS_LABEL: Record<ConnectionDTO["status"], string> = { active: "Conectado", reauth_required: "Reconexão necessária", disconnected: "Desconectado" };
export const StatusBadge = ({ c }: { c: ConnectionDTO }) => <Badge tone={c.status === "active" ? (c.lastError ? "warning" : "success") : "warning"}>{c.status === "active" && c.lastError ? "Conectado (última sincronização falhou)" : STATUS_LABEL[c.status]}</Badge>;

/** Configuração pendente: o que falta definir no servidor (sem simular conexões). */
function PendingIntegration() {
  const st = useStatus();
  if (!st.data || st.data.configured) return null;
  return (
    <Card padding="md" className="border-warning/40" data-testid="integration-pending">
      <div className="flex items-center gap-2"><Plug size={16} className="text-warning" /><p className="font-medium">Integração com o YouTube pendente de configuração</p></div>
      <p className="mt-1 text-sm text-fg-muted">Ainda não é possível conectar canais neste ambiente: as credenciais OAuth do Google não foram configuradas no servidor. Nenhum dado é simulado.</p>
      <p className="mt-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">Falta definir</p>
      <ul className="mt-1 flex flex-col gap-1 text-sm" aria-label="Configurações pendentes">{st.data.missing.map((m) => <li key={m.key}><code className="rounded bg-ink-800 px-1 text-xs">{m.key}</code> — {m.description}</li>)}</ul>
      <p className="mt-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">Como configurar</p>
      <ol className="mt-1 list-decimal pl-5 text-sm text-fg-muted">{st.data.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      <p className="mt-3 text-xs text-fg-subtle">APIs: {st.data.apis.join(", ")}. Permissões pedidas (somente leitura): {st.data.scopes.map((s) => `${s.label}${s.required ? "" : " (opcional)"}`).join("; ")}.</p>
    </Card>
  );
}

function ConnectCard() {
  const st = useStatus();
  const [revenue, setRevenue] = useState(false);
  if (!st.data?.configured) return null;
  return (
    <Card padding="md" data-testid="connect">
      <div className="flex items-center gap-2"><ShieldCheck size={16} className="text-success" /><p className="font-medium">Conectar um canal do YouTube</p></div>
      <p className="mt-1 text-sm text-fg-muted">Você será levado ao Google para escolher a conta dona do canal e autorizar acesso <b>somente leitura</b> aos dados do canal e do YouTube Analytics. As chaves de acesso ficam criptografadas no servidor e você pode revogar quando quiser.</p>
      <ul className="mt-2 list-disc pl-5 text-xs text-fg-subtle">{st.data.scopes.filter((s) => s.required).map((s) => <li key={s.scope}>{s.label}</li>)}</ul>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={revenue} onChange={(e) => setRevenue(e.target.checked)} />
        <span>Incluir receita estimada <span className="text-fg-subtle">(permissão adicional de relatórios monetários; só funciona em canais com receita no YouTube)</span></span>
      </label>
      <a href={ytaApi.connectUrl(revenue)} className="mt-3 inline-flex h-10 items-center gap-2 rounded-md bg-brand px-4 text-sm font-medium text-white hover:bg-brand-hover">Conectar com o Google</a>
    </Card>
  );
}

export function ConnectionCard({ c, onOpen }: { c: ConnectionDTO; onOpen: () => void }) {
  return (
    <Card variant="interactive" padding="md" role="link" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()} data-testid="connection">
      <div className="flex items-start gap-3">
        {c.thumbnailUrl ? <img src={c.thumbnailUrl} alt="" className="size-11 shrink-0 rounded-full bg-ink-700 object-cover" /> : <div className="size-11 shrink-0 rounded-full bg-ink-700" />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{c.title}</p>
          <p className="truncate text-xs text-fg-subtle">{c.handle ?? c.youtubeChannelId}</p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
            <StatusBadge c={c} />
            {c.syncing && <Badge tone="warning">Sincronizando{c.syncStep ? `: ${c.syncStep}` : "…"}</Badge>}
            {c.capabilities.revenue.status === "available" && <Badge tone="outline">Receita</Badge>}
          </div>
          <p className="mt-2 text-xs text-fg-muted">{c.subscribers === null ? "Inscritos ocultos" : `${compact(c.subscribers)} inscritos`} · {compact(c.views)} visualizações · {c.videoCount ?? "—"} vídeos</p>
          <p className="mt-1 text-[11px] text-fg-subtle">Dados processados até {dt(c.dataThrough)} · sincronizado em {dt(c.lastSyncedAt, true)}</p>
        </div>
      </div>
    </Card>
  );
}

/** YouTube Analytics: canais do próprio usuário conectados por OAuth 2.0. */
export function AnalyticsHome({ onNavigate, query }: { onNavigate: (h: string) => void; query: { conectado?: string | null; erro?: string | null; reconectado?: string | null } }) {
  const list = useConnections();
  const [msg] = useState(query);
  useEffect(() => {
    if (query.conectado) onNavigate(`/metricas/${query.conectado}?novo=1${query.reconectado ? "&reconectado=1" : ""}`);
  }, [query.conectado, query.reconectado, onNavigate]);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <div className="flex items-center gap-2"><BarChart3 size={20} className="text-brand" /><h1 className="text-2xl font-semibold tracking-tight">YouTube Analytics</h1></div>
      <p className="mt-1 max-w-3xl text-sm text-fg-muted">Conecte os seus canais do YouTube e acompanhe visualizações, inscritos, tempo de exibição, impressões, CTR, retenção e receita — sempre com a fonte oficial e o período de cada número. Métricas indisponíveis aparecem como indisponíveis, com o motivo.</p>
      {msg.erro && <InlineAlert className="mt-4">{msg.erro}</InlineAlert>}
      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0">
          {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState description={errorMessage(list.error)} /> : list.data!.length === 0 ? (
            <EmptyState icon={<BarChart3 size={20} />} title="Nenhum canal conectado" description="Conecte um canal pelo Google para ver os dados oficiais do YouTube Analytics." />
          ) : (
            <ul className={cn("grid gap-3", list.data!.length > 1 && "sm:grid-cols-2")} aria-label="Canais conectados">
              {list.data!.map((c) => <li key={c.id}><ConnectionCard c={c} onOpen={() => onNavigate(`/metricas/${c.id}`)} /></li>)}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-4">
          <PendingIntegration />
          <ConnectCard />
        </div>
      </div>
    </div>
  );
}
