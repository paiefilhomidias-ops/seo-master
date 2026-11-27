"use client";
import { Sparkles } from "lucide-react";
import { Select } from "../components/Select";
import { Avatar, Badge } from "../components/Primitives";

/* ---------------- ModelSelector ---------------- */

export type ModelOption = {
  id: string;
  name: string;
  /** Provedor exibido como contexto (ex.: "Anthropic"). */
  provider: string;
  description?: string;
  /** Custo relativo em créditos, quando aplicável. */
  cost?: string;
  disabled?: boolean;
};

export function ModelSelector({
  models,
  value,
  onChange,
  placement = "top",
}: {
  models: ModelOption[];
  value: string;
  onChange: (id: string) => void;
  placement?: "top" | "bottom";
}) {
  return (
    <Select
      label="Modelo"
      heading="Modelo"
      align="end"
      placement={placement}
      value={value}
      onChange={onChange}
      options={models.map((m) => ({
        value: m.id,
        label: m.name,
        description: [m.provider, m.description].filter(Boolean).join(" · "),
        meta: m.cost ? <Badge tone="outline">{m.cost}</Badge> : undefined,
        disabled: m.disabled,
      }))}
      renderTrigger={(sel) => (
        <>
          <Sparkles size={15} />
          <span className="hidden max-w-36 truncate sm:inline">{sel?.label ?? "Modelo"}</span>
        </>
      )}
    />
  );
}

/* ---------------- AgentSelector ---------------- */

export type AgentOption = {
  id: string;
  name: string;
  role: string;
  kind?: "agent" | "sigma";
  disabled?: boolean;
};

export function AgentSelector({
  agents,
  value,
  onChange,
  placement = "top",
}: {
  agents: AgentOption[];
  value: string;
  onChange: (id: string) => void;
  placement?: "top" | "bottom";
}) {
  return (
    <Select
      label="Agente"
      heading="Conversar com"
      placement={placement}
      value={value}
      onChange={onChange}
      options={agents.map((a) => ({
        value: a.id,
        label: a.name,
        description: a.role,
        icon: <Avatar name={a.name} kind={a.kind ?? "agent"} size={22} />,
        disabled: a.disabled,
      }))}
      renderTrigger={(sel) => {
        const agent = agents.find((a) => a.id === sel?.value);
        return (
          <>
            <Avatar name={agent?.name ?? "Agente"} kind={agent?.kind ?? "agent"} size={18} />
            <span className="hidden max-w-36 truncate sm:inline">{agent?.name ?? "Agente"}</span>
          </>
        );
      }}
    />
  );
}
