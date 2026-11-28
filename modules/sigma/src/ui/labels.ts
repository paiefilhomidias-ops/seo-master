import type { ProjectStatus, TaskStatus } from "@seo-master/contracts";

export const PROJECT_STATUS: Record<ProjectStatus, { label: string; tone: "neutral" | "brand" | "success" | "warning" | "outline" }> = {
  awaiting_sigma: { label: "Recebido", tone: "outline" },
  draft: { label: "Em conversa", tone: "outline" },
  planning: { label: "Planejando", tone: "neutral" },
  awaiting_plan_approval: { label: "Plano aguardando aprovação", tone: "warning" },
  running: { label: "Em execução", tone: "neutral" },
  paused: { label: "Pausado", tone: "outline" },
  needs_attention: { label: "Requer atenção", tone: "brand" },
  consolidating: { label: "Consolidando", tone: "neutral" },
  awaiting_delivery_approval: { label: "Entrega aguardando aprovação", tone: "warning" },
  delivered: { label: "Entregue", tone: "success" },
  cancelled: { label: "Cancelado", tone: "outline" },
};

export const TASK_STATUS: Record<TaskStatus, { label: string; tone: "neutral" | "brand" | "success" | "warning" | "outline" }> = {
  pending: { label: "Aguardando dependências", tone: "outline" },
  awaiting_approval: { label: "Aguardando autorização", tone: "warning" },
  queued: { label: "Na fila", tone: "outline" },
  running: { label: "Executando", tone: "neutral" },
  reviewing: { label: "Em revisão pelo Sigma", tone: "neutral" },
  needs_user: { label: "Decisão necessária", tone: "brand" },
  done: { label: "Concluída", tone: "success" },
  failed: { label: "Falhou", tone: "brand" },
  blocked: { label: "Bloqueada", tone: "brand" },
  cancelled: { label: "Cancelada", tone: "outline" },
  skipped: { label: "Pulada (caminho alternativo)", tone: "outline" },
};

export const PRIORITY_LABEL = { high: "Alta", medium: "Média", low: "Baixa" } as const;

export const fmtTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : String(n));
