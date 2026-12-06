export type SecurityCode =
  | "unauthorized" | "invalid_credentials" | "locked" | "rate_limited" | "validation_error" | "conflict" | "not_found"
  | "forbidden" | "reauth_required" | "approval_required" | "email_unavailable" | "invalid_token" | "csrf_rejected";

const STATUS: Record<SecurityCode, number> = {
  unauthorized: 401, invalid_credentials: 401, locked: 429, rate_limited: 429, validation_error: 400, conflict: 409, not_found: 404,
  forbidden: 403, reauth_required: 401, approval_required: 428, email_unavailable: 503, invalid_token: 400, csrf_rejected: 403,
};

export class SecurityError extends Error {
  readonly status: number;
  constructor(readonly code: SecurityCode, message: string, readonly details?: unknown, readonly retryAfterSec?: number) {
    super(message);
    this.status = STATUS[code];
  }
}
