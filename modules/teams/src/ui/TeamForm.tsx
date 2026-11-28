"use client";
import { useState, type ComponentType } from "react";
import { Badge, Button, InlineAlert, Input, LoadingState, Select, Textarea, cn, errorMessage } from "@seo-master/ui";
import { ChevronDown, ChevronUp, Clapperboard, Crown, FileText, Palette, Search, Sparkles, Target, Trash2, TrendingUp, Users } from "@seo-master/ui/icons";
import { AgentIcon } from "@seo-master/module-agents/ui";
import { useSigmaProjects } from "@seo-master/module-sigma/ui";
import { TEAM_ICONS, type TeamCoordination, type TeamSuggestionDTO } from "@seo-master/contracts";
import { teamsApi, useHires, type MemberDraft, type TeamSettings } from "./api";

export const TEAM_ICON: Record<(typeof TEAM_ICONS)[number], ComponentType<{ size?: number }>> = { Users, Clapperboard, FileText, TrendingUp, Search, Palette, Sparkles, Target };
export const TEAM_COLOR = {
  neutral: { chip: "bg-ink-700 text-fg", ring: "border-line-strong", name: "Grafite" },
  red: { chip: "bg-brand-soft text-brand", ring: "border-brand-line", name: "Vermelho" },
  green: { chip: "bg-success-soft text-success", ring: "border-success/40", name: "Verde" },
  amber: { chip: "bg-warning-soft text-warning", ring: "border-warning/40", name: "Âmbar" },
} as const;
export const COORDINATION: Record<TeamCoordination, { label: string; description: string }> = {
  automatic: { label: "Automática", description: "O Sigma planeja, executa e entrega sem pedir aprovação (ações externas sempre exigem aprovação)." },
  approve_plan: { label: "Aprovar plano", description: "Você aprova o plano e a entrega final; as tarefas rodam automaticamente." },
  approve_each: { label: "Aprovar cada etapa", description: "Você autoriza cada tarefa antes de ela rodar." },
};

export function TeamBadge({ icon, color, size = 40 }: { icon: string; color: keyof typeof TEAM_COLOR; size?: number }) {
  const Icon = TEAM_ICON[icon as keyof typeof TEAM_ICON] ?? Users;
  return (
    <span className={cn("grid shrink-0 place-items-center rounded-xl", TEAM_COLOR[color].chip)} style={{ width: size, height: size }} aria-hidden>
      <Icon size={Math.round(size * 0.48)} />
    </span>
  );
}

const Label = ({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) => (
  <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-fg-subtle">{children}</label>
);

/** Nome, descrição, objetivo, identidade visual, escopo e coordenação. */
export function SettingsFields({ value, onChange }: { value: TeamSettings; onChange: (v: TeamSettings) => void }) {
  const projects = useSigmaProjects();
  const set = <K extends keyof TeamSettings>(k: K, v: TeamSettings[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div>
        <Label htmlFor="team-name">Nome</Label>
        <Input id="team-name" value={value.name} maxLength={80} onChange={(e) => set("name", e.target.value)} placeholder="Ex.: Produção de Shorts" />
      </div>
      <div>
        <Label>Identidade visual</Label>
        <div className="flex flex-wrap items-center gap-2">
          <TeamBadge icon={value.icon} color={value.color} size={36} />
          <div className="flex gap-1" role="radiogroup" aria-label="Ícone da equipe">
            {TEAM_ICONS.map((i) => {
              const Icon = TEAM_ICON[i];
              return (
                <button key={i} type="button" role="radio" aria-checked={value.icon === i} aria-label={`Ícone ${i}`} onClick={() => set("icon", i)} className={cn("grid size-8 place-items-center rounded-md border", value.icon === i ? "border-brand-line bg-ink-700 text-fg" : "border-line text-fg-subtle hover:text-fg")}>
                  <Icon size={15} />
                </button>
              );
            })}
          </div>
          <div className="flex gap-1" role="radiogroup" aria-label="Cor da equipe">
            {(Object.keys(TEAM_COLOR) as (keyof typeof TEAM_COLOR)[]).map((c) => (
              <button key={c} type="button" role="radio" aria-checked={value.color === c} aria-label={`Cor ${TEAM_COLOR[c].name}`} onClick={() => set("color", c)} className={cn("size-8 rounded-md border-2", TEAM_COLOR[c].chip, value.color === c ? "border-fg" : "border-transparent")} />
            ))}
          </div>
        </div>
      </div>
      <div className="md:col-span-2">
        <Label htmlFor="team-objective">Objetivo da equipe</Label>
        <Textarea id="team-objective" rows={2} value={value.objective} maxLength={2000} onChange={(e) => set("objective", e.target.value)} placeholder="O que esta equipe entrega? Ex.: séries semanais de Shorts de finanças, do roteiro aos metadados." />
      </div>
      <div className="md:col-span-2">
        <Label htmlFor="team-description">Descrição</Label>
        <Textarea id="team-description" rows={2} value={value.description} maxLength={1000} onChange={(e) => set("description", e.target.value)} />
      </div>
      <div className="md:col-span-2">
        <Label htmlFor="team-norms">Acordos de trabalho (opcional)</Label>
        <Textarea id="team-norms" rows={2} value={value.norms} maxLength={2000} onChange={(e) => set("norms", e.target.value)} placeholder="Ex.: linguagem simples; nunca recomendar investimentos; sempre citar fontes." />
        <p className="mt-1 text-xs text-fg-subtle">Enviados ao Sigma no planejamento e a cada agente da equipe na execução.</p>
      </div>
      <div>
        <Label>Tipo</Label>
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-ink-850 p-1" role="radiogroup" aria-label="Tipo da equipe">
          {(
            [
              ["shared", "Compartilhada", "Reutilizável em vários projetos"],
              ["exclusive", "Exclusiva", "Vinculada a um projeto"],
            ] as const
          ).map(([v, l, d]) => (
            <button key={v} type="button" role="radio" aria-checked={value.scope === v} onClick={() => onChange({ ...value, scope: v, projectId: v === "shared" ? null : value.projectId })} className={cn("rounded-md px-3 py-2 text-left", value.scope === v ? "bg-ink-700 text-fg" : "text-fg-subtle hover:text-fg")}>
              <span className="block text-sm font-medium">{l}</span>
              <span className="block text-xs text-fg-subtle">{d}</span>
            </button>
          ))}
        </div>
        {value.scope === "exclusive" && (
          <div className="mt-2">
            <Select
              label="Projeto da equipe"
              placement="bottom"
              value={value.projectId ?? ""}
              onChange={(v) => set("projectId", v || null)}
              options={[{ value: "", label: "Escolha o projeto" }, ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))]}
              triggerClassName="w-full justify-between border border-line"
              className="w-full"
            />
            <p className="mt-1 text-xs text-fg-subtle">Canais do YouTube ainda não existem na plataforma; por enquanto a vinculação é a um projeto.</p>
          </div>
        )}
      </div>
      <div>
        <Label>Coordenação pelo Sigma</Label>
        <div className="flex flex-col gap-1" role="radiogroup" aria-label="Coordenação pelo Sigma">
          {(Object.keys(COORDINATION) as TeamCoordination[]).map((c) => (
            <button key={c} type="button" role="radio" aria-checked={value.coordination === c} onClick={() => set("coordination", c)} className={cn("rounded-md border px-3 py-2 text-left", value.coordination === c ? "border-brand-line bg-ink-800" : "border-line hover:bg-ink-850")}>
              <span className="block text-sm font-medium">{COORDINATION[c].label}</span>
              <span className="block text-xs text-fg-subtle">{COORDINATION[c].description}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Escolha de membros: agentes contratados (Marketplace e AI Agent Studio),
 * responsabilidade de cada um, ordem e líder. Opcionalmente, sugestão do Sigma.
 */
export function MembersEditor({
  members,
  leaderSlug,
  onChange,
  objective,
  teamName,
  removedWithReplacement,
}: {
  members: MemberDraft[];
  leaderSlug: string | null;
  onChange: (members: MemberDraft[], leaderSlug: string | null) => void;
  objective?: string;
  teamName?: string;
  removedWithReplacement?: React.ReactNode;
}) {
  const hires = useHires();
  const [suggestion, setSuggestion] = useState<TeamSuggestionDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (hires.isLoading) return <LoadingState />;
  const all = hires.data ?? [];
  const info = (slug: string) => all.find((h) => h.agent.slug === slug);
  const available = all.filter((h) => !members.some((m) => m.agentSlug === h.agent.slug));
  const move = (i: number, d: -1 | 1) => {
    const next = [...members];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x!);
    onChange(next, leaderSlug);
  };
  return (
    <div className="flex flex-col gap-4" data-testid="members-editor">
      {objective !== undefined && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-ink-850 p-3">
          <Sparkles size={16} className="text-fg-subtle" />
          <span className="min-w-0 flex-1 text-sm text-fg-muted">O Sigma pode analisar o objetivo e propor membros, responsabilidades e líder entre os agentes contratados.</span>
          <Button
            size="sm"
            variant="secondary"
            loading={busy}
            disabled={(objective ?? "").trim().length < 5}
            title={(objective ?? "").trim().length < 5 ? "Descreva o objetivo da equipe primeiro" : undefined}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const s = await teamsApi.suggest(objective!.trim(), teamName);
                setSuggestion(s);
                onChange(s.members.map((m) => ({ agentSlug: m.agentSlug, responsibility: m.responsibility })), s.leaderSlug);
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Sugerir com o Sigma
          </Button>
        </div>
      )}
      {error && <InlineAlert>{error}</InlineAlert>}
      {suggestion && (
        <InlineAlert tone="neutral">
          <span className="block text-fg">Sugestão do Sigma: {suggestion.rationale}</span>
          {suggestion.recommendedHires.length > 0 && (
            <span className="mt-1 block">
              Também ajudariam (contrate no Marketplace): {suggestion.recommendedHires.map((r) => `${r.name} — ${r.reason}`).join("; ")}
            </span>
          )}
        </InlineAlert>
      )}
      {members.length ? (
        <ol className="flex flex-col gap-2">
          {members.map((m, i) => {
            const h = info(m.agentSlug);
            return (
              <li key={m.agentSlug} className="flex flex-col gap-2 rounded-lg border border-line bg-ink-850 p-3 sm:flex-row sm:items-center" data-testid={`member-${m.agentSlug}`}>
                <div className="flex min-w-0 items-center gap-2.5 sm:w-56">
                  <AgentIcon name={h?.agent.icon ?? "Bot"} size={36} active={h?.status === "active"} />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{h?.agent.name ?? m.agentSlug}</div>
                    <div className="truncate text-xs text-fg-subtle">{h ? (h.agent.origin === "custom" ? "AI Agent Studio" : "Marketplace") : "não contratado"}{h?.status === "inactive" ? " · desativado" : ""}</div>
                  </div>
                </div>
                <Input aria-label={`Responsabilidade de ${h?.agent.name ?? m.agentSlug}`} value={m.responsibility} maxLength={500} placeholder="Responsabilidade nesta equipe" onChange={(e) => onChange(members.map((x, j) => (j === i ? { ...x, responsibility: e.target.value } : x)), leaderSlug)} className="flex-1" />
                <div className="flex items-center gap-1">
                  <Button size="sm" variant={leaderSlug === m.agentSlug ? "secondary" : "ghost"} aria-pressed={leaderSlug === m.agentSlug} leftIcon={<Crown size={14} />} onClick={() => onChange(members, leaderSlug === m.agentSlug ? null : m.agentSlug)}>
                    {leaderSlug === m.agentSlug ? "Líder" : "Tornar líder"}
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Subir" disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp size={14} /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Descer" disabled={i === members.length - 1} onClick={() => move(i, 1)}><ChevronDown size={14} /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Remover ${h?.agent.name ?? m.agentSlug}`} onClick={() => onChange(members.filter((_, j) => j !== i), leaderSlug === m.agentSlug ? null : leaderSlug)}><Trash2 size={14} /></Button>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-sm text-fg-subtle">Nenhum agente na equipe ainda.</p>
      )}
      {removedWithReplacement}
      <div>
        <Label>Adicionar agente</Label>
        {available.length ? (
          <div className="flex flex-wrap gap-2">
            {available.map((h) => (
              <button key={h.hireId} type="button" onClick={() => onChange([...members, { agentSlug: h.agent.slug, responsibility: "" }], leaderSlug)} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm hover:border-line-strong hover:bg-ink-850" data-testid={`add-${h.agent.slug}`}>
                <AgentIcon name={h.agent.icon} size={22} active={h.status === "active"} />
                {h.agent.name}
                {h.agent.origin === "custom" && <Badge tone="outline">Studio</Badge>}
                {h.status === "inactive" && <Badge tone="outline">desativado</Badge>}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-fg-subtle">{all.length ? "Todos os agentes contratados já estão na equipe." : "Nenhum agente contratado. Contrate no Marketplace ou crie no AI Agent Studio."}</p>
        )}
      </div>
    </div>
  );
}
