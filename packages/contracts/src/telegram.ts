import { z } from "zod";

/* ---------------- Telegram AI (Bloco 22) ---------------- */

/** O que a conta vinculada pode fazer pelo Telegram (além das permissões normais do usuário no SEO Master). */
export const TELEGRAM_PERMISSIONS = ["chat", "projects", "tasks", "files", "approvals", "destructive"] as const;
export type TelegramPermission = (typeof TELEGRAM_PERMISSIONS)[number];
export const TELEGRAM_PERMISSION_LABEL: Record<TelegramPermission, { label: string; description: string }> = {
  chat: { label: "Conversar com agentes", description: "Perguntas, planejamentos e pedidos ao Sigma e aos agentes (consome créditos como na plataforma)." },
  projects: { label: "Projetos", description: "Listar, consultar, criar projetos e pedir análises." },
  tasks: { label: "Tarefas", description: "Consultar, criar tarefas e alterar status no Workspace." },
  files: { label: "Arquivos", description: "Enviar arquivos para projetos e conversas e receber arquivos produzidos." },
  approvals: { label: "Aprovações", description: "Aprovar planos, entregas e ações de agentes pelos botões do bot." },
  destructive: { label: "Excluir e arquivar", description: "Excluir projetos e arquivos ou arquivar projetos (sempre com confirmação)." },
};
export const TelegramPermissions = z.object({
  chat: z.boolean().default(true),
  projects: z.boolean().default(true),
  tasks: z.boolean().default(true),
  files: z.boolean().default(true),
  approvals: z.boolean().default(true),
  destructive: z.boolean().default(false),
});
export type TelegramPermissions = z.infer<typeof TelegramPermissions>;

/** Tipos de notificação enviados pelo Telegram. */
export const TELEGRAM_NOTIFY = ["tasks_done", "due_soon", "overdue", "agent_results", "approvals", "failures", "project_updates"] as const;
export type TelegramNotifyCategory = (typeof TELEGRAM_NOTIFY)[number];
export const TELEGRAM_NOTIFY_LABEL: Record<TelegramNotifyCategory, string> = {
  tasks_done: "Tarefas concluídas",
  due_soon: "Prazos próximos e lembretes",
  overdue: "Tarefas atrasadas",
  agent_results: "Resultados entregues pelos agentes",
  approvals: "Solicitações de aprovação",
  failures: "Falhas em execuções",
  project_updates: "Atualizações importantes dos projetos",
};

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM.");
export const TelegramPrefs = z
  .object({
    categories: z.object(Object.fromEntries(TELEGRAM_NOTIFY.map((k) => [k, z.boolean().default(true)])) as Record<TelegramNotifyCategory, z.ZodDefault<z.ZodBoolean>>).prefault({}),
    /** Máximo de notificações individuais por hora; o excedente vira um único resumo. */
    maxPerHour: z.number().int().min(1).max(60).default(10),
    /** Horário de silêncio (fuso do workspace): notificações esperam até o fim. */
    quietStart: hhmm.nullable().default(null),
    quietEnd: hhmm.nullable().default(null),
  })
  .refine((p) => (p.quietStart === null) === (p.quietEnd === null), { message: "Informe início e fim do horário de silêncio.", path: ["quietEnd"] });
export type TelegramPrefs = z.infer<typeof TelegramPrefs>;

export const UpdateTelegramLinkInput = z.object({
  permissions: TelegramPermissions.partial().optional(),
  prefs: z
    .object({
      categories: z.partialRecord(z.enum(TELEGRAM_NOTIFY), z.boolean()).optional(),
      maxPerHour: z.number().int().min(1).max(60).optional(),
      quietStart: hhmm.nullable().optional(),
      quietEnd: hhmm.nullable().optional(),
    })
    .optional(),
});
export type UpdateTelegramLinkInput = z.infer<typeof UpdateTelegramLinkInput>;

export type TelegramBotDTO = {
  configured: boolean;
  /** Motivo quando não configurado (o que falta no servidor). */
  reason: string | null;
  username: string | null;
  mode: "webhook" | "polling" | "off";
  webhook: { url: string; pendingUpdates: number; lastError: string | null; lastErrorAt: string | null } | null;
  /** Link "Abrir no SEO Master" nas mensagens (APP_PUBLIC_URL). */
  appLinks: boolean;
};

export type TelegramLinkDTO = {
  id: string;
  username: string | null;
  firstName: string;
  linkedAt: string;
  lastSeenAt: string | null;
  permissions: TelegramPermissions;
  prefs: TelegramPrefs;
};

export type TelegramStatusDTO = {
  bot: TelegramBotDTO;
  link: TelegramLinkDTO | null;
  /** Código ativo (o valor só é mostrado uma vez, ao gerar). */
  pendingCode: { expiresAt: string } | null;
};

export type TelegramCodeDTO = { code: string; expiresAt: string; deepLink: string | null };

export type TelegramHistoryItemDTO = { id: string; direction: "in" | "out"; kind: string; text: string; createdAt: string };
export type TelegramAuditItemDTO = { id: string; action: string; detail: string; createdAt: string };
export type TelegramApprovalDTO = { id: string; action: string; summary: string; status: string; result: string | null; createdAt: string; decidedAt: string | null };
export type TelegramActivityDTO = { history: TelegramHistoryItemDTO[]; audit: TelegramAuditItemDTO[]; approvals: TelegramApprovalDTO[]; hasMore: boolean };
