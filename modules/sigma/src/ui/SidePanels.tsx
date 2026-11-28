"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Badge, Button, InlineAlert, Input, Markdown, SegmentedControl, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Check, Plus } from "@seo-master/ui/icons";
import type { AgentInfoDTO, ProjectSettings, SigmaProjectDetailDTO } from "@seo-master/contracts";
import { fmtTokens } from "./labels";
import { sigmaApi, useHires } from "./api";

const Label = ({ children }: { children: React.ReactNode }) => <div className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{children}</div>;

/* ---------------- Entrega ---------------- */

export function DeliveryPanel({ project, onAccept, busy }: { project: SigmaProjectDetailDTO; onAccept: () => Promise<unknown>; busy: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const d = project.delivery;
  if (!d || d.status === "superseded") {
    return <div className="p-5 text-sm text-fg-subtle">A entrega consolidada aparece aqui quando todas as tarefas forem concluídas e revisadas pelo Sigma.</div>;
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-fg-subtle">
          Entrega consolidada
          <Badge tone={d.status === "accepted" ? "success" : "warning"}>{d.status === "accepted" ? "Aprovada" : "Aguardando aprovação"}</Badge>
        </div>
        <h3 className="mt-2 text-lg font-semibold tracking-tight">{d.data.title}</h3>
        <p className="mt-2 text-sm text-fg-muted">{d.data.summary}</p>

        <div className="mt-6 flex flex-col gap-3">
          {d.data.sections.map((s, i) => (
            <details key={i} open={i === 0} className="rounded-md border border-line bg-ink-850">
              <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium text-fg">
                {s.title} <span className="text-xs font-normal text-fg-subtle">· {s.sourceTaskKeys.join(", ")}</span>
              </summary>
              <Markdown className="px-3 pb-3">{s.content}</Markdown>
            </details>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-1.5">
          <Label>Avaliação de qualidade</Label>
          <ul className="flex flex-col gap-1 text-sm">
            {d.data.qualityAssessment.map((q, i) => (
              <li key={i} className={q.met ? "text-fg-muted" : "text-brand"}>{q.met ? "✓" : "✗"} {q.criterion}{q.note ? ` — ${q.note}` : ""}</li>
            ))}
          </ul>
        </div>
        {d.data.resolvedContradictions.length > 0 && (
          <div className="mt-5 flex flex-col gap-1.5">
            <Label>Contradições resolvidas</Label>
            <ul className="list-disc pl-5 text-sm text-fg-muted">{d.data.resolvedContradictions.map((c, i) => <li key={i}>{c}</li>)}</ul>
          </div>
        )}
        {d.data.pendingItems.length > 0 && (
          <div className="mt-5 flex flex-col gap-1.5">
            <Label>Pendências</Label>
            <ul className="list-disc pl-5 text-sm text-fg-muted">{d.data.pendingItems.map((c, i) => <li key={i}>{c}</li>)}</ul>
          </div>
        )}
      </div>
      {d.status === "awaiting_approval" && (
        <div className="flex flex-col gap-2 border-t border-line p-4">
          {error && <InlineAlert>{error}</InlineAlert>}
          <Button variant="primary" loading={busy} leftIcon={<Check size={16} />} onClick={() => void onAccept().catch((e) => setError(errorMessage(e)))}>Aprovar entrega</Button>
          <p className="text-center text-xs text-fg-subtle">Para ajustes, peça ao Sigma pelo chat ou refaça tarefas na aba Execução.</p>
        </div>
      )}
    </div>
  );
}

/* ---------------- Memória ---------------- */

export function MemoryPanel({ project, agents, onAddShared }: { project: SigmaProjectDetailDTO; agents: AgentInfoDTO[]; onAddShared: (content: string) => Promise<unknown> }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const groups = [
    { title: "Memória do projeto", hint: "Objetivos, briefing, decisões, preferências, restrições e pendências.", items: project.memory.filter((m) => m.scope === "project") },
    { title: "Memória individual dos agentes", hint: "Lições aprendidas por cada agente neste projeto — só o próprio agente as recebe.", items: project.memory.filter((m) => m.scope === "agent") },
    { title: "Conhecimento compartilhado", hint: "Vale para todos os projetos do workspace (ex.: identidade do canal).", items: project.memory.filter((m) => m.scope === "shared") },
  ];
  const kind: Record<string, string> = { objective: "Objetivo", briefing: "Briefing", decision: "Decisão", preference: "Preferência", constraint: "Restrição", fact: "Fato", pending: "Pendência", change: "Alteração", lesson: "Lição" };
  return (
    <div className="h-full overflow-y-auto px-5 py-5">
      <div className="flex flex-col gap-6">
        {groups.map((g) => (
          <section key={g.title}>
            <Label>{g.title}</Label>
            <p className="mb-2 text-xs text-fg-subtle">{g.hint}</p>
            {g.items.length === 0 ? (
              <p className="text-sm text-fg-subtle">Nada registrado.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {g.items.map((m) => (
                  <li key={m.id} className="rounded-md border border-line bg-ink-850 px-3 py-2 text-sm">
                    <div className="flex items-center gap-2 text-xs text-fg-subtle">
                      <Badge tone="outline">{kind[m.kind] ?? m.kind}</Badge>
                      {m.agentSlug && <span>{agents.find((a) => a.slug === m.agentSlug)?.name ?? m.agentSlug}</span>}
                      <span className="ml-auto">{m.source}</span>
                    </div>
                    <div className="mt-1 text-fg-muted">{m.content}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
        <form
          className="flex flex-col gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!text.trim()) return;
            setError(null);
            try {
              await onAddShared(text.trim());
              setText("");
            } catch (err) {
              setError(errorMessage(err));
            }
          }}
        >
          <Textarea aria-label="Novo conhecimento compartilhado" rows={2} placeholder="Ex.: O canal usa linguagem informal e evita gírias." value={text} onChange={(e) => setText(e.target.value)} className="min-h-0" />
          {error && <InlineAlert>{error}</InlineAlert>}
          <Button type="submit" variant="secondary" size="sm" className="self-start" leftIcon={<Plus size={14} />} disabled={!text.trim()}>Adicionar ao conhecimento compartilhado</Button>
        </form>
      </div>
    </div>
  );
}

/* ---------------- Ajustes ---------------- */

/** Agentes contratados autorizados neste projeto (Marketplace). */
function ProjectAgents({ project }: { project: SigmaProjectDetailDTO }) {
  const qc = useQueryClient();
  const hires = useHires();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await Promise.all([qc.invalidateQueries({ queryKey: ["sigma"] }), qc.invalidateQueries({ queryKey: ["agents"] })]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const authorized = new Set(project.authorizedAgents.map((a) => a.hireId));
  const available = (hires.data ?? []).filter((h) => h.status === "active" && !authorized.has(h.hireId));
  return (
    <div className="flex flex-col gap-2">
      <Label>Agentes neste projeto</Label>
      {error && <InlineAlert>{error}</InlineAlert>}
      {project.authorizedAgents.length === 0 ? (
        <p className="text-sm text-fg-subtle">Nenhum agente autorizado. O Sigma só distribui tarefas para agentes contratados e autorizados aqui.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {project.authorizedAgents.map((a) => (
            <li key={a.hireId} className="flex items-center justify-between gap-2 rounded-md border border-line bg-ink-850 px-3 py-2 text-sm">
              <span className="truncate">{a.name}</span>
              <Button variant="ghost" size="sm" loading={busy === a.hireId} onClick={() => void run(a.hireId, () => sigmaApi.unauthorize(a.hireId, project.id))}>Remover</Button>
            </li>
          ))}
        </ul>
      )}
      {available.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {available.map((h) => (
            <Button key={h.hireId} variant="secondary" size="sm" leftIcon={<Plus size={14} />} loading={busy === h.hireId} onClick={() => void run(h.hireId, () => sigmaApi.authorize(h.hireId, project.id))}>
              {h.agent.name}
            </Button>
          ))}
        </div>
      )}
      <p className="text-xs text-fg-subtle">Contrate novos especialistas no Marketplace (gratuito). Remover não apaga o histórico do agente.</p>
    </div>
  );
}

export function SettingsPanel({ project, agents, onChange }: { project: SigmaProjectDetailDTO; agents: AgentInfoDTO[]; onChange: (patch: Partial<ProjectSettings>) => Promise<unknown> }) {
  const s = project.settings;
  const authorizedSlugs = new Set(project.authorizedAgents.map((a) => a.slug));
  const teamOptions = agents.filter((a) => authorizedSlugs.has(a.slug));
  const [error, setError] = useState<string | null>(null);
  const [budget, setBudget] = useState(String(s.tokenBudget));
  const apply = (patch: Partial<ProjectSettings>) => {
    setError(null);
    void onChange(patch).catch((e) => setError(errorMessage(e)));
  };
  const mode = s.autonomyLevel === "autonomous" ? "automatic" : "approval";
  const used = project.cost.inputTokens + project.cost.outputTokens;

  return (
    <div className="h-full overflow-y-auto px-5 py-5">
      <div className="flex flex-col gap-6">
        {error && <InlineAlert>{error}</InlineAlert>}
        <ProjectAgents project={project} />
        <SegmentedControl
          label="Seleção de agentes"
          value={s.selectionMode}
          onChange={(v) => apply({ selectionMode: v })}
          options={[
            { value: "auto", label: "Automática", description: "O Sigma analisa o objetivo, escolhe os especialistas e justifica cada escolha." },
            { value: "manual", label: "Manual", description: "Você escolhe a equipe; o Sigma organiza o trabalho apenas com esses agentes." },
          ]}
        />
        {s.selectionMode === "manual" && (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">Equipe</legend>
            {teamOptions.length === 0 && <p className="text-sm text-fg-subtle">Autorize agentes neste projeto para montar a equipe.</p>}
            {teamOptions.map((a) => {
              const on = s.manualAgents.includes(a.slug);
              return (
                <label key={a.slug} className={cn("flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5", on ? "border-brand-line bg-ink-800" : "border-line bg-ink-850")}>
                  <input
                    type="checkbox"
                    className="mt-1 size-4 accent-brand"
                    checked={on}
                    onChange={() => apply({ manualAgents: on ? s.manualAgents.filter((x) => x !== a.slug) : [...s.manualAgents, a.slug] })}
                  />
                  <span>
                    <span className="block text-sm text-fg">{a.name}</span>
                    <span className="block text-xs text-fg-subtle">{a.role}</span>
                    <span className="mt-1 block text-[11px] text-fg-subtle">Limites: {a.limitations.join("; ")}</span>
                  </span>
                </label>
              );
            })}
            <p className="text-xs text-fg-subtle">Vale para o próximo plano. Peça ao Sigma para revisar o plano após mudar a equipe.</p>
          </fieldset>
        )}

        <SegmentedControl
          label="Execução"
          value={mode}
          onChange={(v) => apply({ autonomyLevel: v === "automatic" ? "autonomous" : "semi" })}
          options={[
            { value: "automatic", label: "Automática", description: "Autônomo dentro das permissões: o Sigma planeja, executa e entrega. Ações externas importantes continuam exigindo sua autorização." },
            { value: "approval", label: "Com aprovação", description: "Você aprova o plano e a entrega final antes de concluir." },
          ]}
        />
        {mode === "approval" && (
          <SegmentedControl
            label="Nível de autonomia"
            value={s.autonomyLevel === "assisted" ? "assisted" : "semi"}
            onChange={(v) => apply({ autonomyLevel: v })}
            options={[
              { value: "semi", label: "Semiautônomo", description: "Você aprova plano e entrega; as tarefas rodam sozinhas." },
              { value: "assisted", label: "Assistido", description: "Você autoriza também cada tarefa antes de ela rodar." },
            ]}
          />
        )}

        <div className="flex flex-col gap-1.5">
          <Label>Orçamento de tokens</Label>
          <div className="flex gap-2">
            <Input aria-label="Orçamento de tokens" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, ""))} className="h-9" />
            <Button variant="secondary" size="sm" className="h-9" disabled={!budget || Number(budget) === s.tokenBudget} onClick={() => apply({ tokenBudget: Number(budget) })}>Salvar</Button>
          </div>
          <p className="text-xs text-fg-subtle">Ao atingir o teto, o Sigma pausa e pede sua decisão.</p>
        </div>

        <div className="flex flex-col gap-2">
          <Label>Consumo real</Label>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              ["Créditos usados", project.cost.credits.toLocaleString("pt-BR")],
              ["Tokens", fmtTokens(used)],
              ["Chamadas de IA", String(project.cost.aiCalls)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md border border-line bg-ink-850 px-2 py-2">
                <div className="text-sm font-medium text-fg">{v}</div>
                <div className="text-[11px] text-fg-subtle">{k}</div>
              </div>
            ))}
          </div>
          <p className="text-xs text-fg-subtle">{Math.round((used / s.tokenBudget) * 100)}% do orçamento de {fmtTokens(s.tokenBudget)} tokens.</p>
        </div>
      </div>
    </div>
  );
}
