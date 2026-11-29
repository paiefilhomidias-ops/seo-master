import { CoreError } from "@seo-master/agent-core";

export type ChannelErrorCode = "not_found" | "conflict" | "validation_error" | "forbidden" | "ai_unavailable" | "ai_refused" | "insufficient_credits" | "agent_unavailable" | "integration_unavailable";

export class ChannelError extends Error {
  constructor(readonly code: ChannelErrorCode, message: string) {
    super(message);
    this.name = "ChannelError";
  }
}

export const CHANNEL_HTTP: Record<ChannelErrorCode, number> = {
  not_found: 404, conflict: 409, validation_error: 400, forbidden: 403, ai_unavailable: 503, ai_refused: 422, insufficient_credits: 402, agent_unavailable: 409, integration_unavailable: 503,
};

export function toChannelError(e: unknown): unknown {
  if (e instanceof ChannelError) return e;
  if (e instanceof CoreError) {
    const map: Partial<Record<CoreError["code"], ChannelErrorCode>> = { insufficient_credits: "insufficient_credits", ai_refused: "ai_refused", permission_denied: "forbidden", not_found: "not_found", conflict: "conflict", validation_error: "validation_error", agent_unavailable: "agent_unavailable" };
    return new ChannelError(map[e.code] ?? "ai_unavailable", e.message);
  }
  const err = e as { code?: string; message?: string } | null;
  if (err && typeof err.code === "string" && ["not_found", "conflict", "validation_error"].includes(err.code) && err.message) return new ChannelError(err.code as ChannelErrorCode, err.message);
  return e;
}
