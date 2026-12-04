import { Readable } from "node:stream";

/*
 * Cliente da Telegram Bot API oficial (https://core.telegram.org/bots/api, Bot API 10.5).
 * - Requisições HTTPS para https://api.telegram.org/bot<token>/<método>.
 * - O token nunca aparece em mensagens de erro nem em logs.
 * - Limites documentados: texto até 4096 caracteres; legenda até 1024; callback_data até 64 bytes;
 *   download de arquivos até 20 MB (getFile); envio de arquivos até 50 MB.
 */
export const TG_LIMITS = { text: 4096, caption: 1024, callbackData: 64, downloadBytes: 20 * 1024 * 1024, uploadBytes: 50 * 1024 * 1024 } as const;

export type TgUser = { id: number; is_bot: boolean; first_name: string; last_name?: string; username?: string; language_code?: string };
export type TgChat = { id: number; type: "private" | "group" | "supergroup" | "channel"; username?: string; first_name?: string };
export type TgFileRef = { file_id: string; file_unique_id: string; file_size?: number; file_name?: string; mime_type?: string };
export type TgMessage = {
  message_id: number;
  date: number;
  chat: TgChat;
  from?: TgUser;
  text?: string;
  caption?: string;
  document?: TgFileRef;
  photo?: (TgFileRef & { width: number; height: number })[];
  audio?: TgFileRef & { duration: number };
  voice?: TgFileRef & { duration: number };
  video?: TgFileRef & { duration: number };
  video_note?: TgFileRef & { duration: number };
};
export type TgCallbackQuery = { id: string; from: TgUser; message?: { message_id: number; chat: TgChat }; data?: string };
export type TgUpdate = { update_id: number; message?: TgMessage; edited_message?: TgMessage; callback_query?: TgCallbackQuery };

export type InlineButton = { text: string; callback_data?: string; url?: string; style?: "danger" | "success" | "primary" };
export type InlineKeyboard = { inline_keyboard: InlineButton[][] };
export type ReplyKeyboard = { keyboard: { text: string }[][]; resize_keyboard?: boolean; is_persistent?: boolean; input_field_placeholder?: string };
export type ReplyMarkup = InlineKeyboard | ReplyKeyboard | { remove_keyboard: true };

export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    readonly description: string,
    readonly retryAfter: number | null,
  ) {
    super(`Telegram ${method}: ${code} ${description}`);
  }
  /** Falha temporária (limite de mensagens, servidor do Telegram ou rede): vale tentar de novo. */
  get transient() {
    return this.code === 429 || this.code >= 500 || this.code === 0;
  }
  /** O usuário bloqueou o bot ou a conversa não existe mais. */
  get unreachable() {
    return this.code === 403 || (this.code === 400 && /chat not found|user is deactivated/i.test(this.description));
  }
}

export type TelegramClientOptions = { token: string; fetch?: typeof fetch; baseUrl?: string; timeoutMs?: number };

export class TelegramClient {
  private readonly f: typeof fetch;
  private readonly base: string;
  constructor(private readonly o: TelegramClientOptions) {
    this.f = o.fetch ?? fetch;
    this.base = (o.baseUrl ?? "https://api.telegram.org").replace(/\/$/, "");
  }

  private url(method: string) {
    return `${this.base}/bot${this.o.token}/${method}`;
  }

  private async parse<T>(method: string, res: Response): Promise<T> {
    let body: { ok: boolean; result?: T; error_code?: number; description?: string; parameters?: { retry_after?: number } };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new TelegramApiError(method, res.status || 0, "resposta inválida do Telegram", null);
    }
    if (!body.ok) throw new TelegramApiError(method, body.error_code ?? res.status, body.description ?? "erro", body.parameters?.retry_after ?? null);
    return body.result as T;
  }

  async call<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = this.o.timeoutMs ?? 30_000): Promise<T> {
    let res: Response;
    try {
      res = await this.f(this.url(method), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(params), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      // Sem a URL (contém o token).
      throw new TelegramApiError(method, 0, `falha de rede (${(e as Error).name})`, null);
    }
    return this.parse<T>(method, res);
  }

  /** Envio de arquivo (multipart/form-data). */
  async upload<T = unknown>(method: string, field: string, file: { name: string; data: Buffer; mimeType: string }, params: Record<string, unknown> = {}): Promise<T> {
    if (file.data.length > TG_LIMITS.uploadBytes) throw new TelegramApiError(method, 413, "arquivo acima de 50 MB (limite do Telegram para bots)", null);
    const form = new FormData();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) form.append(k, typeof v === "string" ? v : JSON.stringify(v));
    form.append(field, new Blob([new Uint8Array(file.data)], { type: file.mimeType }), file.name);
    let res: Response;
    try {
      res = await this.f(this.url(method), { method: "POST", body: form, signal: AbortSignal.timeout(120_000) });
    } catch (e) {
      throw new TelegramApiError(method, 0, `falha de rede (${(e as Error).name})`, null);
    }
    return this.parse<T>(method, res);
  }

  /** Baixa um arquivo recebido (getFile + download), recusando o que passar do limite. */
  async download(fileId: string, maxBytes = TG_LIMITS.downloadBytes): Promise<{ stream: Readable; size: number | null; truncated: () => boolean }> {
    const info = await this.call<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId });
    if (!info.file_path) throw new TelegramApiError("getFile", 400, "arquivo indisponível para download", null);
    if (info.file_size && info.file_size > maxBytes) throw new TelegramApiError("getFile", 413, "arquivo acima do limite", null);
    let res: Response;
    try {
      res = await this.f(`${this.base}/file/bot${this.o.token}/${info.file_path}`, { signal: AbortSignal.timeout(120_000) });
    } catch (e) {
      throw new TelegramApiError("download", 0, `falha de rede (${(e as Error).name})`, null);
    }
    if (!res.ok || !res.body) throw new TelegramApiError("download", res.status, "falha ao baixar o arquivo", null);
    let read = 0;
    let cut = false;
    const src = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
    const stream = new Readable({ read() {} });
    src.on("data", (chunk: Buffer) => {
      read += chunk.length;
      if (read > maxBytes) {
        cut = true;
        src.destroy();
        stream.push(null);
        return;
      }
      stream.push(chunk);
    });
    src.on("end", () => stream.push(null));
    src.on("error", (e) => stream.destroy(e));
    return { stream, size: info.file_size ?? null, truncated: () => cut };
  }
}
