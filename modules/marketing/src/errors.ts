export type MktErrorCode = "forbidden" | "not_found" | "validation_error" | "conflict" | "unavailable" | "insufficient_credits";
export class MktError extends Error {
  constructor(readonly code: MktErrorCode, message: string) {
    super(message);
  }
}
export const MKT_HTTP: Record<MktErrorCode, number> = { forbidden: 403, not_found: 404, validation_error: 400, conflict: 409, unavailable: 503, insufficient_credits: 402 };
