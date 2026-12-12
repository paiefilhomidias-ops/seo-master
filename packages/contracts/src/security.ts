import { z } from "zod";

/** Política de senha (NIST 800-63B): comprimento mínimo, máximo e lista de senhas comuns; sem regras de composição forçadas. */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
export const Password = z.string().min(PASSWORD_MIN, `A senha precisa de pelo menos ${PASSWORD_MIN} caracteres.`).max(PASSWORD_MAX, `A senha pode ter no máximo ${PASSWORD_MAX} caracteres.`);
export const Email = z.string().trim().toLowerCase().max(254).email("E-mail inválido.");

export const RegisterInput = z.object({ name: z.string().trim().min(2, "Informe seu nome.").max(80), email: Email, password: Password, acceptTerms: z.literal(true, { error: "É preciso aceitar os termos e a política de privacidade." }) });
export const LoginInput = z.object({ email: Email, password: z.string().min(1).max(PASSWORD_MAX) });
export const ForgotInput = z.object({ email: Email });
export const ResetInput = z.object({ token: z.string().min(20).max(200), password: Password });
export const VerifyInput = z.object({ token: z.string().min(20).max(200) });
export const ChangePasswordInput = z.object({ current: z.string().min(1).max(PASSWORD_MAX), next: Password });
export const ReauthInput = z.object({ password: z.string().min(1).max(PASSWORD_MAX) });
export const DeleteAccountInput = z.object({ password: z.string().min(1).max(PASSWORD_MAX), confirmation: z.literal("EXCLUIR MINHA CONTA", { error: 'Digite exatamente "EXCLUIR MINHA CONTA".' }) });
export const ProfileInput = z.object({ name: z.string().trim().min(2).max(80) });

export type SessionInfoDTO = { id: string; current: boolean; userAgent: string; device: string; createdAt: string; lastUsedAt: string; expiresAt: string };
export type AccountActivityDTO = { id: number; kind: string; label: string; detail: string; userAgent: string | null; at: string };
export type ApprovalDTO = {
  id: string; action: string; targetType: string; targetId: string; summary: string; details: string[];
  status: "pending" | "approved" | "executed" | "failed" | "rejected" | "expired"; requiresPassword: boolean; expiresAt: string; createdAt: string; decidedAt: string | null; executedAt: string | null; result: string | null;
};
export type DataExportDTO = { id: string; status: "pending" | "ready" | "failed" | "expired"; sizeBytes: number | null; error: string | null; expiresAt: string | null; createdAt: string; finishedAt: string | null };
export type ConnectedIntegrationDTO = { id: string; kind: "youtube" | "telegram" | "device"; name: string; detail: string; connectedAt: string | null; revokeHref: string };
export type AccountDTO = {
  user: { id: string; name: string; email: string; emailVerified: boolean; createdAt: string };
  mode: "password" | "dev";
  emailAvailable: boolean;
  owner: boolean;
  passwordChangedAt: string | null;
  workspaces: { id: string; name: string; role: string; members: number }[];
  counts: { projects: number; conversations: number; files: number; filesBytes: number; channels: number; tasks: number };
  retention: { item: string; period: string }[];
};

/** Ações que pedem aprovação explícita (o servidor descreve antes de executar). */
export const SENSITIVE_ACTIONS = {
  "project.delete": "Excluir projeto",
  "file.delete": "Excluir arquivo",
  "file.purge": "Excluir arquivo definitivamente",
  "file.link": "Criar link de compartilhamento",
  "conversation.delete": "Excluir conversa",
  "channel.disconnect": "Desconectar canal do YouTube",
  "telegram.unlink": "Desconectar o Telegram",
  "device.revoke": "Revogar dispositivo da automação",
  "sessions.revoke_all": "Encerrar todas as outras sessões",
  "account.export": "Exportar meus dados",
  "admin.update_access": "Alterar permissões administrativas",
  "admin.revoke": "Remover acesso administrativo",
} as const;
export type SensitiveAction = keyof typeof SENSITIVE_ACTIONS;
