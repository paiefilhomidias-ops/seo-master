import type { AutoApprovalDTO, AutoDeviceDTO, AutoExecutionDTO, AutoPolicyDTO, DeviceControl, DeviceRoot, DeviceStepResult, DeviceWorkDTO } from "@seo-master/contracts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Só HTTPS; HTTP apenas para o próprio computador (desenvolvimento). */
export function normalizeServer(raw: string) {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new ApiError(0, "Endereço do servidor inválido.");
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new ApiError(0, "Use um endereço HTTPS (HTTP só é aceito para localhost).");
  if (u.username || u.password) throw new ApiError(0, "O endereço não pode conter usuário ou senha.");
  return u.origin;
}

/** Cliente da API de dispositivos. O token vai só no cabeçalho Authorization; nunca em URLs ou registros. */
export class DeviceClient {
  constructor(
    private readonly server: string,
    private readonly token: () => string | null,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    normalizeServer(server);
  }

  get origin() {
    return normalizeServer(this.server);
  }

  private async req<T>(method: string, path: string, body?: unknown, opts: { timeoutMs?: number; signal?: AbortSignal; auth?: boolean; form?: FormData } = {}): Promise<T> {
    const headers: Record<string, string> = {};
    if (opts.auth !== false) {
      const t = this.token();
      if (!t) throw new ApiError(401, "Dispositivo não pareado.");
      headers.authorization = `Bearer ${t}`;
    }
    if (body !== undefined) headers["content-type"] = "application/json";
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? 30_000);
    opts.signal?.addEventListener("abort", () => ac.abort(), { once: true });
    try {
      const r = await this.fetchImpl(`${this.origin}/api/automation${path}`, { method, headers, body: opts.form ?? (body === undefined ? undefined : JSON.stringify(body)), signal: ac.signal, redirect: "error" });
      if (r.status === 204) return undefined as T;
      const data = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!r.ok) throw new ApiError(r.status, data.error?.message ?? `Erro ${r.status}.`);
      return data as T;
    } finally {
      clearTimeout(timer);
    }
  }

  pair(input: { code: string; name: string; platform: string; appVersion: string; capabilities: string[] }) {
    return this.req<{ token: string; device: AutoDeviceDTO }>("POST", "/pair", { ...input, kind: "desktop" }, { auth: false });
  }
  me() {
    return this.req<{ device: AutoDeviceDTO; policy: AutoPolicyDTO }>("GET", "/device/me");
  }
  setState(s: { roots?: DeviceRoot[]; capabilities?: string[]; paused?: boolean; appVersion?: string }) {
    return this.req<AutoDeviceDTO>("PUT", "/device/state", s);
  }
  next(waitSeconds: number, signal?: AbortSignal) {
    return this.req<{ work: DeviceWorkDTO | null }>("GET", `/device/next?wait=${waitSeconds}`, undefined, { timeoutMs: (waitSeconds + 15) * 1_000, signal });
  }
  result(stepId: string, r: DeviceStepResult) {
    return this.req<DeviceControl>("POST", `/device/steps/${stepId}/result`, r);
  }
  upload(stepId: string, claimId: string, blob: Blob, name: string) {
    const form = new FormData();
    form.append("file", blob, name);
    return this.req<DeviceControl>("POST", `/device/steps/${stepId}/upload?claimId=${encodeURIComponent(claimId)}`, undefined, { form, timeoutMs: 300_000 });
  }
  executions() {
    return this.req<AutoExecutionDTO[]>("GET", "/device/executions");
  }
  execution(id: string) {
    return this.req<AutoExecutionDTO>("GET", `/device/executions/${id}`);
  }
  control(id: string, action: "pause" | "resume" | "cancel") {
    return this.req<void>("POST", `/device/executions/${id}/${action}`);
  }
  approvals() {
    return this.req<AutoApprovalDTO[]>("GET", "/device/approvals");
  }
  decide(id: string, decision: "approve" | "reject" | "cancel", note = "") {
    return this.req<void>("POST", `/device/approvals/${id}/decision`, { decision, note });
  }
  logout() {
    return this.req<void>("POST", "/device/logout");
  }
}
