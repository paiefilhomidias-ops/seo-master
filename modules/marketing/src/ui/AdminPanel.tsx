"use client";
import { useState } from "react";
import type { MktAuditDTO } from "@seo-master/contracts";
import { Badge, Button, Card, ErrorState, InlineAlert, LoadingState, errorMessage } from "@seo-master/ui";
import { Megaphone, ShieldCheck } from "@seo-master/ui/icons";
import { dtt, mktApi, useMkt } from "./api";
import { AdminGate } from "./MarketingHome";
import { KpiCard, Section } from "./parts";
import { AdminsManager } from "./Settings";

/** Admin Panel: resumo do negócio, pendências, histórico de decisões, administradores e auditoria. */
export function AdminPanel({ Link }: { Link: (p: { href: string; className?: string; children: React.ReactNode }) => React.ReactElement }) {
  return <AdminGate>{(admin) => <Panel owner={admin.role === "owner"} Link={Link} />}</AdminGate>;
}

function Panel({ owner, Link }: { owner: boolean; Link: (p: { href: string; className?: string; children: React.ReactNode }) => React.ReactElement }) {
  const s = useMkt(["summary"], mktApi.summary);
  const decisions = useMkt(["decisions"], mktApi.decisions);
  const [pages, setPages] = useState<MktAuditDTO[][]>([]);
  const first = useMkt(["audit"], () => mktApi.audit());
  const [moreErr, setMoreErr] = useState<string | null>(null);
  const audit = [...(first.data ?? []), ...pages.flat()];
  const more = async () => {
    try {
      const last = audit.at(-1);
      if (last) setPages([...pages, await mktApi.audit(last.createdAt)]);
    } catch (e) {
      setMoreErr(errorMessage(e));
    }
  };
  const link = "inline-flex h-9 items-center gap-2 rounded-md bg-brand px-3 text-sm font-medium text-white hover:bg-brand-hover";
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6" data-testid="admin-panel">
      <header className="flex flex-wrap items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-soft text-brand"><ShieldCheck size={20} /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold">Admin Panel</h1>
          <p className="text-sm text-fg-muted">Administração da plataforma SEO Master. Acesso verificado no servidor a cada requisição.</p>
        </div>
        <Link href="/marketing" className={link}><Megaphone size={16} /> Abrir Marketing AI</Link>
      </header>
      {s.isLoading && <LoadingState />}
      {s.isError && <ErrorState title="Não foi possível carregar o painel" description={errorMessage(s.error)} onRetry={() => void s.refetch()} />}
      {s.data && (
        <>
          {!s.data.aiConfigured && <InlineAlert tone="warning">Nenhum provedor de IA configurado no servidor: indicadores funcionam, mas chat, análises, campanhas, pesquisas e relatórios do Marketing AI ficam indisponíveis.</InlineAlert>}
          <Section title="Indicadores (últimos 30 dias)">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{s.data.kpis.map((k) => <KpiCard key={k.key} k={k} currency="BRL" />)}</div>
          </Section>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5" aria-label="Contagens">
            {([["Ações aguardando aprovação", s.data.counts.pendingActions, "/marketing?aba=recomendacoes"], ["Recomendações em aberto", s.data.counts.openRecommendations, "/marketing?aba=recomendacoes"], ["Relatórios", s.data.counts.reports, "/marketing?aba=relatorios"], ["Campanhas", s.data.counts.campaigns, "/marketing?aba=campanhas"], ["Concorrentes", s.data.counts.competitors, "/marketing?aba=concorrentes"]] as const).map(([label, n, href]) => (
              <Link key={label} href={href} className="rounded-lg border border-line bg-ink-850 p-3 hover:bg-ink-800">
                <p className="text-xs text-fg-muted">{label}</p>
                <p className="text-xl font-semibold tabular-nums" data-testid={`count-${href.split("=")[1]}`}>{n}</p>
              </Link>
            ))}
          </div>
          {s.data.latestReport && (
            <Card padding="md"><p className="text-sm">Último relatório: <Link href="/marketing?aba=relatorios" className="text-brand hover:underline">{s.data.latestReport.title}</Link> <span className="text-xs text-fg-subtle">· {dtt(s.data.latestReport.createdAt)}</span></p></Card>
          )}
        </>
      )}
      <Section title="Histórico de decisões">
        <Card padding="md">
          <ul className="flex flex-col gap-1 text-sm" aria-label="Decisões">
            {(decisions.data ?? []).map((d) => (
              <li key={`${d.kind}-${d.id}`} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5">
                <Badge tone="outline">{d.kind === "action" ? "Ação" : "Recomendação"}</Badge>
                <span className="min-w-0 flex-1">{d.title}</span>
                <Badge tone={/Aprovad|Aceit|Conclu/.test(d.status) ? "success" : "neutral"}>{d.status}</Badge>
                <span className="text-xs text-fg-subtle">{d.decidedBy ?? ""} · {dtt(d.decidedAt)}</span>
              </li>
            ))}
            {decisions.data?.length === 0 && <li className="text-fg-subtle">Nenhuma decisão registrada ainda.</li>}
          </ul>
        </Card>
      </Section>
      <AdminsManager owner={owner} />
      <Section title="Auditoria">
        <p className="text-xs text-fg-subtle">Consultas a dados sensíveis (comportamento, financeiro, relatórios), decisões, campanhas, pesquisas e mudanças de acesso ficam registradas.</p>
        <Card padding="md">
          <ul className="flex flex-col gap-1 text-sm" aria-label="Registro de auditoria">
            {audit.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5" data-testid="audit-row">
                <span className="font-mono text-[11px] text-fg-subtle">{x.action}</span>
                <span className="min-w-0 flex-1">{x.detail}</span>
                <span className="text-xs text-fg-subtle">{x.user ?? "Sistema"} · {dtt(x.createdAt)}</span>
              </li>
            ))}
            {first.data?.length === 0 && <li className="text-fg-subtle">Sem registros.</li>}
          </ul>
          {moreErr && <InlineAlert className="mt-2">{moreErr}</InlineAlert>}
          {(pages.at(-1) ?? first.data ?? []).length >= 100 && <Button size="sm" variant="ghost" className="mt-2" onClick={() => void more()}>Carregar mais</Button>}
        </Card>
      </Section>
    </div>
  );
}
