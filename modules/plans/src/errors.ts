export type PlansErrorCode = "validation_error" | "not_found" | "forbidden" | "conflict" | "unavailable" | "insufficient_credits" | "payment_error";

export class PlansError extends Error {
  constructor(readonly code: PlansErrorCode, message: string) {
    super(message);
    this.name = "PlansError";
  }
}

export const PLANS_HTTP: Record<PlansErrorCode, number> = {
  validation_error: 400,
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  unavailable: 503,
  insufficient_credits: 402,
  payment_error: 502,
};
