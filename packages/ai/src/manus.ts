import type { z } from "zod";
import { geminiJsonSchema } from "./gemini";
import { modelSpec } from "./models";
import { AIError, type AIContentPart, type AIProvider, type StructuredRequest, type StructuredResult } from "./types";

/*
 * Adaptador Manus AI — API pública oficial v2 (https://open.manus.ai/docs/v2):
 *   base https://api.manus.ai/v2, cabeçalho x-manus-api-key (somente servidor)
 *   POST task.create       → cria a tarefa (sem modo interativo, privada,
 *                            oculta da lista, com structured_output_schema)
 *   GET  task.detail       → estado (running | stopped | waiting | error) e credit_usage
 *   GET  task.listMessages → eventos; o resultado vem em structured_output_result
 *   POST task.stop         → interrompe (cancelamento ou tempo limite)
 * Execução assíncrona (minutos): o adaptador acompanha a tarefa com consultas
 * espaçadas, respeitando os limites documentados (task.create 10/min;
 * task.detail e listMessages 100/min). O consumo é medido em créditos Manus
 * (credit_usage) — não em tokens — e registrado como tal; o custo em dólar é
 * confirmado na conta Manus.
 */

export type ManusProviderConfig = {
  apiKey?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Intervalo entre consultas de estado (padrão 10 s). */
  pollMs?: number;
  /** Tempo máximo de uma tarefa antes de interrompê-la (padrão 20 min). */
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  locale?: string;
};

type ManusError = { ok?: false; request_id?: string; error?: { code?: string; message?: string } };
type ManusEvent = {
  id?: string;
  type: string;
  status_update?: { agent_status?: "running" | "stopped" | "waiting" | "error"; brief?: string; description?: string };
  assistant_message?: { content?: string };
  structured_output_result?: { success: boolean; value: unknown; error?: string | null };
  error_message?: { content?: string; message?: string } | string;
};

/** Limite de texto aceito pela API (~5 mil tokens): margem conservadora em caracteres. */
const MAX_INPUT_CHARS = 14_000;

function flatten(content: string | AIContentPart[]) {
  if (typeof content === "string") return content;
  return content
    .map((p) => {
      if (p.type === "text") return p.text;
      if (p.type === "document") return `<documento titulo="${p.title}">\n${p.text}\n</documento>`;
      throw new AIError("A integração Manus não envia imagens nem PDFs. Use um modelo com leitura de imagens/PDF.", "unavailable");
    })
    .join("\n");
}

export class ManusProvider implements AIProvider {
  readonly id = "manus";
  readonly available: boolean;

  constructor(private readonly config: ManusProviderConfig) {
    this.available = Boolean(config.apiKey);
  }

  private base() {
    return this.config.baseUrl ?? "https://api.manus.ai/v2";
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await (this.config.fetch ?? fetch)(`${this.base()}/${path}`, {
        method,
        headers: { "x-manus-api-key": this.config.apiKey!, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
      });
    } catch (e) {
      if (signal?.aborted) throw new AIError("Execução cancelada.", "cancelled");
      throw new AIError(`Não foi possível contatar a Manus (${(e as Error).message}).`, "provider_error", true);
    }
    let json: (T & { ok?: boolean }) | ManusError;
    try {
      json = (await res.json()) as T & { ok?: boolean };
    } catch {
      throw new AIError(`A Manus retornou uma resposta ilegível (HTTP ${res.status}).`, "provider_error", res.status >= 500);
    }
    if (!res.ok || (json as { ok?: boolean }).ok === false) throw mapManusError(res.status, (json as ManusError).error);
    return json as T;
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    if (!this.available) throw new AIError("Manus não configurada neste ambiente (MANUS_API_KEY ausente).", "unavailable");
    const spec = modelSpec(req.model ?? "manus-standard");
    if (!spec || spec.providerId !== this.id) throw new AIError(`O modelo ${req.model} não pertence à Manus.`, "unavailable");
    const profile = spec.id.replace(/^manus-/, "");

    const conversation = req.messages.map((m) => `${m.role === "user" ? "Usuário" : "Assistente"}:\n${flatten(m.content)}`).join("\n\n");
    const text = `${req.system}\n\n---\n\n${conversation}`;
    if (text.length > MAX_INPUT_CHARS) throw new AIError("A solicitação é longa demais para a Manus (limite de ~5 mil tokens de texto). Resuma o contexto ou use um modelo Claude.", "invalid_output");

    const created = await this.request<{ task_id: string; task_url?: string }>(
      "POST",
      "task.create",
      {
        message: { content: text },
        agent_profile: profile,
        interactive_mode: false,
        hide_in_task_list: true,
        share_visibility: "private",
        locale: this.config.locale ?? "pt-BR",
        title: `SEO Master · ${req.purpose}`.slice(0, 120),
        structured_output_schema: geminiJsonSchema(req.schema as z.ZodType),
      },
      req.signal,
    );
    const taskId = created.task_id;
    const stop = () => this.request("POST", "task.stop", { task_id: taskId }).catch(() => undefined);
    const sleep = this.config.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    const deadline = Date.now() + (this.config.timeoutMs ?? 20 * 60_000);

    let detail: { status?: string; credit_usage?: number; task_url?: string } = {};
    try {
      for (;;) {
        if (req.signal?.aborted) throw new AIError("Execução cancelada.", "cancelled");
        if (Date.now() > deadline) throw new AIError("A tarefa da Manus excedeu o tempo limite e foi interrompida.", "provider_error", false);
        const d = await this.request<{ task?: typeof detail } & typeof detail>("GET", `task.detail?task_id=${encodeURIComponent(taskId)}`, undefined, req.signal);
        detail = d.task ?? d;
        if (detail.status === "stopped") break;
        if (detail.status === "error") throw new AIError("A tarefa da Manus terminou com erro.", "provider_error", false);
        if (detail.status === "deleted") throw new AIError("A tarefa da Manus foi excluída.", "provider_error", false);
        if (detail.status === "waiting") throw new AIError("A Manus pediu uma confirmação ou informação adicional; a plataforma não responde automaticamente e interrompeu a tarefa.", "invalid_output", false);
        await sleep(this.config.pollMs ?? 10_000);
      }
    } catch (e) {
      await stop();
      throw e;
    }

    // Resultado estruturado: percorre os eventos (paginados) até structured_output_result.
    let cursor: string | undefined;
    let result: ManusEvent["structured_output_result"];
    for (let page = 0; page < 20 && !result; page++) {
      const r = await this.request<{ messages?: ManusEvent[]; has_more?: boolean; next_cursor?: string }>(
        "GET",
        `task.listMessages?task_id=${encodeURIComponent(taskId)}&order=desc&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        undefined,
        req.signal,
      );
      result = (r.messages ?? []).find((m) => m.type === "structured_output_result")?.structured_output_result;
      if (!r.has_more || !r.next_cursor) break;
      cursor = r.next_cursor;
    }
    const usage = { provider: this.id, model: spec.id, inputTokens: 0, outputTokens: 0, providerUnits: { unit: "manus_credits", amount: Number(detail.credit_usage ?? 0) } };
    if (!result) throw Object.assign(new AIError("A Manus concluiu a tarefa sem o resultado estruturado.", "invalid_output", false), { usage });
    if (!result.success) throw Object.assign(new AIError(`A Manus não produziu um resultado útil${result.error ? `: ${result.error.slice(0, 200)}` : ""}.`, "invalid_output", false), { usage });
    const parsed = req.schema.safeParse(result.value);
    if (!parsed.success) throw Object.assign(new AIError("O resultado da Manus não segue o formato exigido.", "invalid_output", false), { usage });
    return { data: parsed.data, usage, externalRef: { id: taskId, url: detail.task_url ?? created.task_url ?? null } };
  }

  /** Verificação de credencial (painel de integrações): consulta leve e sem custo. */
  async probe(signal?: AbortSignal) {
    await this.request("GET", "task.list?limit=1", undefined, signal);
  }
}

export function mapManusError(status: number, err?: { code?: string; message?: string }): AIError {
  const msg = err?.message ? `: ${err.message.slice(0, 200)}` : "";
  if (status === 401 || status === 403 || err?.code === "unauthenticated" || err?.code === "permission_denied") return new AIError("Chave da API Manus inválida ou sem permissão.", "unavailable");
  if (status === 429 || err?.code === "rate_limited" || err?.code === "resource_exhausted") return new AIError("Limite de requisições ou créditos da Manus atingido.", "rate_limited", true);
  if (status >= 500) return new AIError(`Falha na Manus (${status}).`, "provider_error", true);
  return new AIError(`A Manus recusou a requisição (${status}${msg}).`, "provider_error", false);
}
