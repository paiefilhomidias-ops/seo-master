import { z } from "zod";

/** Erro padronizado retornado pela API. */
export const ApiError = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});
export type ApiError = z.infer<typeof ApiError>;

export const ErrorCode = {
  Unauthorized: "unauthorized",
  Forbidden: "forbidden",
  NotFound: "not_found",
  Validation: "validation_error",
  Conflict: "conflict",
  AiUnavailable: "ai_unavailable",
  AiRefused: "ai_refused",
  Internal: "internal_error",
} as const;

export const SessionDTO = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  workspace: z.object({ id: z.string(), name: z.string() }),
  aiConfigured: z.boolean(),
  credits: z.object({ balance: z.number(), plan: z.string() }),
  /** Administrador da plataforma (Marketing AI / Admin Panel); null para usuários comuns. */
  platformAdmin: z.object({ role: z.enum(["owner", "analyst"]), permissions: z.record(z.string(), z.boolean()) }).nullable().default(null),
});
export type SessionDTO = z.infer<typeof SessionDTO>;
