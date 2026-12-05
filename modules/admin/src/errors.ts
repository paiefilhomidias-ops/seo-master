export type AdminErrorCode = "forbidden" | "not_found" | "validation_error" | "conflict" | "confirmation_required" | "unavailable";
export class AdminError extends Error {
  constructor(readonly code: AdminErrorCode, message: string, readonly detail?: unknown) {
    super(message);
  }
}
export const ADMIN_HTTP: Record<AdminErrorCode, number> = { forbidden: 403, not_found: 404, validation_error: 400, conflict: 409, confirmation_required: 428, unavailable: 503 };
