"use client";
import { useState } from "react";
import { MKT_REC_AREA_LABEL, type MktActionDTO, type MktRecommendationDTO } from "@seo-master/contracts";
import { Badge, Button, Card, EmptyState, InlineAlert, Input, LoadingState, SegmentedControl, errorMessage } from "@seo-master/ui";
import { CheckCheck } from "@seo-master/ui/icons";
import { dtt, mktApi, useMkt, useMktMutation } from "./api";
import { PriorityBadge, Section } from "./parts";

const REC_STATUS: Record<MktRecommendationDTO["status"], string> = { open: "Em aberto", accepted: "Aceita", dismissed: "Descartada", done: "Concluída" };
const ACT_STATUS: Record<MktActionDTO["status"], { label: string; tone: "warning" | "success" | "outline" }> = { pending: { label: "Aguardando aprovação", tone: "warning" }, approved: { label: "Aprovada", tone: "success" }, rejected: { label: "Recusada", tone: "outline" }, cancelled: { label: "Cancelada", tone: "outline" } };
const SOURCE: Record<string, string> = { analysis: "Análise", report: "Relatório", competitor: "Concorrentes" };

/** Recomendações (decisão do administrador) e ações que exigem aprovação. */
export function Decisions({ canDecide }: { canDecide: boolean }) {
  const [status, setStatus] = useState<"open" | "accepted" | "done" | "dismissed">("open");
  const recs = useMkt(["recs", status], () => mktApi.recommendations(status));
  const pending = useMkt(["actions", "pending"], () => mktApi.actions("pending"));
  const all = useMkt(["actions", "all"], () => mktApi.actions());
  return (
    <div className="flex flex-col gap-6">
      <Section title="Ações aguardando aprovação">
        <p className="text-xs text-fg-subtle">Alterar preços, planos ou configurações comerciais, criar promoções, enviar campanhas, publicar conteúdo e executar despesas exigem aprovação explícita. Aprovar registra a decisão — nenhuma integração executa a ação automaticamente.</p>
        {!canDecide && <InlineAlert tone="neutral">Seu acesso não inclui a permissão “Decisões e aprovações”: você pode ver, mas não decidir.</InlineAlert>}
        {pending.isLoading && <LoadingState />}
        {pending.data?.length === 0 && <p className="text-sm text-fg-subtle">Nada aguardando aprovação.</p>}
        <ul className="flex flex-col gap-2" aria-label="Ações pendentes">{(pending.data ?? []).map((a) => <ActionCard key={a.id} a={a} canDecide={canDecide} />)}</ul>
      </Section>
      <Section title="Recomendações" actions={<div className="w-full sm:w-[26rem]"><SegmentedControl label="Situação" value={status} onChange={setStatus} options={(["open", "accepted", "done", "dismissed"] as const).map((v) => ({ value: v, label: REC_STATUS[v] }))} /></div>}>
        {recs.isLoading && <LoadingState />}
        {recs.data?.length === 0 && <EmptyState icon={<CheckCheck size={22} />} title="Nenhuma recomendação aqui" description="Análises, relatórios e pesquisas de concorrentes geram recomendações com justificativa, impacto esperado e prioridade." />}
        <ul className="flex flex-col gap-2" aria-label="Recomendações">{(recs.data ?? []).map((r) => <RecCard key={r.id} r={r} canDecide={canDecide} />)}</ul>
      </Section>
      <Section title="Histórico de ações">
        <ul className="flex flex-col gap-1 text-sm" aria-label="Histórico de ações">
          {(all.data ?? []).filter((a) => a.status !== "pending").map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5">
              <Badge tone={ACT_STATUS[a.status].tone}>{ACT_STATUS[a.status].label}</Badge>
              <span className="min-w-0 flex-1">{a.typeLabel}: {a.title}</span>
              <span className="text-xs text-fg-subtle">{a.decidedBy ?? ""} · {dtt(a.decidedAt)}{a.decisionNote ? ` · “${a.decisionNote}”` : ""}</span>
            </li>
          ))}
          {all.data && !all.data.some((a) => a.status !== "pending") && <li className="text-fg-subtle">Nenhuma decisão registrada ainda.</li>}
        </ul>
      </Section>
    </div>
  );
}

function ActionCard({ a, canDecide }: { a: MktActionDTO; canDecide: boolean }) {
  const [note, setNote] = useState("");
  const decide = useMktMutation((d: "approved" | "rejected") => mktApi.decideAction(a.id, d, note));
  const cancel = useMktMutation(() => mktApi.cancelAction(a.id));
  return (
    <li>
      <Card padding="md" data-testid="action-card">
        <div className="flex flex-wrap items-center gap-2"><Badge tone="warning">{a.typeLabel}</Badge><p className="font-medium">{a.title}</p></div>
        <p className="mt-1 text-sm text-fg-muted">{a.rationale}</p>
        {a.details && <p className="mt-1 whitespace-pre-wrap text-sm"><span className="text-fg-subtle">Detalhes: </span>{a.details}</p>}
        <p className="mt-1 text-xs text-fg-subtle">Origem: {a.origin} · solicitado por {a.requestedBy ?? "Marketing AI"} em {dtt(a.createdAt)}</p>
        <p className="mt-1 text-xs text-fg-subtle">{a.execution}</p>
        {canDecide && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Input aria-label="Observação da decisão" placeholder="Observação (opcional)" className="h-9 max-w-sm" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button size="sm" onClick={() => decide.mutate("approved")} loading={decide.isPending && decide.variables === "approved"}>Aprovar</Button>
            <Button size="sm" variant="secondary" onClick={() => decide.mutate("rejected")} loading={decide.isPending && decide.variables === "rejected"}>Recusar</Button>
            <Button size="sm" variant="ghost" onClick={() => cancel.mutate(undefined)} loading={cancel.isPending}>Cancelar pedido</Button>
          </div>
        )}
        {(decide.error || cancel.error) && <InlineAlert className="mt-2">{errorMessage(decide.error ?? cancel.error)}</InlineAlert>}
      </Card>
    </li>
  );
}

function RecCard({ r, canDecide }: { r: MktRecommendationDTO; canDecide: boolean }) {
  const [note, setNote] = useState("");
  const decide = useMktMutation((s: MktRecommendationDTO["status"]) => mktApi.decideRecommendation(r.id, s, note));
  return (
    <li>
      <Card padding="md" data-testid="rec-card">
        <div className="flex flex-wrap items-center gap-2"><p className="font-medium">{r.title}</p><PriorityBadge p={r.priority} /><Badge tone="outline">{MKT_REC_AREA_LABEL[r.area] ?? r.area}</Badge><Badge tone="neutral">{SOURCE[r.sourceType]}</Badge></div>
        <p className="mt-1 text-sm text-fg-muted">{r.rationale}</p>
        <p className="mt-1 text-xs"><span className="text-fg-subtle">Impacto esperado (hipótese):</span> {r.expectedImpact}</p>
        {r.evidence.length > 0 && <p className="mt-1 text-xs text-fg-subtle">Evidências: {r.evidence.join(", ")}</p>}
        {r.decidedAt && <p className="mt-1 text-xs text-fg-subtle">{REC_STATUS[r.status]} por {r.decidedBy} em {dtt(r.decidedAt)}{r.decisionNote ? ` · “${r.decisionNote}”` : ""}</p>}
        {canDecide && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Input aria-label="Observação" placeholder="Observação (opcional)" className="h-9 max-w-sm" value={note} onChange={(e) => setNote(e.target.value)} />
            {r.status !== "accepted" && <Button size="sm" onClick={() => decide.mutate("accepted")}>Aceitar</Button>}
            {r.status !== "done" && <Button size="sm" variant="secondary" onClick={() => decide.mutate("done")}>Marcar como concluída</Button>}
            {r.status !== "dismissed" && <Button size="sm" variant="ghost" onClick={() => decide.mutate("dismissed")}>Descartar</Button>}
            {r.status !== "open" && <Button size="sm" variant="ghost" onClick={() => decide.mutate("open")}>Reabrir</Button>}
          </div>
        )}
        {decide.error && <InlineAlert className="mt-2">{errorMessage(decide.error)}</InlineAlert>}
      </Card>
    </li>
  );
}
