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
  platformAdmin: z.object({ role: z.enum(["owner", "admin", "operator", "analyst"]), permissions: z.record(z.string(), z.boolean()), principal: z.boolean().optional() }).nullable().default(null),
  /** Estado público da plataforma (Admin Panel): identidade, módulos desativados e manutenção. Sem segredos. */
  platform: z
    .object({ name: z.string(), tagline: z.string(), disabledModules: z.array(z.string()), maintenance: z.object({ enabled: z.boolean(), message: z.string() }) })
    .optional(),
  /** Segurança (Bloco 28): modo de autenticação e estado da conta. Sem segredos. */
  account: z
    .object({ mode: z.enum(["password", "dev"]), emailVerified: z.boolean(), emailAvailable: z.boolean(), owner: z.boolean() })
    .optional(),
});
export type SessionDTO = z.infer<typeof SessionDTO>;
