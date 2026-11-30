/*
 * Voz (TTS) e transcrição (STT): contrato independente de provedor com o
 * adaptador oficial da ElevenLabs (api.elevenlabs.io). A chave fica só no
 * servidor. Nenhum recurso de clonagem de voz é exposto: só as vozes já
 * autorizadas na conta (biblioteca do usuário) podem ser usadas.
 */

export type VoiceSettings = { stability: number; similarityBoost: number; style: number; useSpeakerBoost: boolean; speed: number };
export type TTSVoice = { id: string; name: string; category: string; labels: Record<string, string>; description: string | null; previewUrl: string | null };
export type TTSModel = { id: string; name: string; languages: { id: string; name: string }[]; canUseStyle: boolean; canUseSpeakerBoost: boolean; maxChars: number; languageEnforcement: boolean };
export type TTSAlignment = { characters: string[]; starts: number[]; ends: number[] };
export type TTSRequest = {
  voiceId: string;
  modelId: string;
  text: string;
  languageCode?: string | null;
  settings: VoiceSettings;
  /** Contexto vizinho: melhora a continuidade quando o roteiro é gerado frase a frase. */
  previousText?: string;
  nextText?: string;
  signal?: AbortSignal;
};
export type TTSResult = { audio: Buffer; mimeType: "audio/mpeg"; alignment: TTSAlignment | null; requestId: string | null; characters: number };
export type STTResult = { text: string; languageCode: string | null; words: { text: string; start: number; end: number }[]; seconds: number };
export type TTSQuota = { tier: string; used: number; limit: number; resetsAt: string | null };

export type TTSErrorCode = "unavailable" | "unauthorized" | "quota_exceeded" | "voice_not_found" | "rate_limited" | "invalid_request" | "provider_error" | "cancelled" | "invalid_output";
export class TTSError extends Error {
  constructor(message: string, readonly code: TTSErrorCode, readonly retryable = false) {
    super(message);
    this.name = "TTSError";
  }
}

export interface TTSProvider {
  readonly id: string;
  readonly label: string;
  readonly available: boolean;
  voices(signal?: AbortSignal): Promise<TTSVoice[]>;
  models(signal?: AbortSignal): Promise<TTSModel[]>;
  quota(signal?: AbortSignal): Promise<TTSQuota | null>;
  speak(req: TTSRequest): Promise<TTSResult>;
  transcribe(req: { audio: Buffer; fileName: string; languageCode?: string | null; signal?: AbortSignal }): Promise<STTResult>;
}

/** Modelos que aceitam `language_code` (imposição de idioma) segundo a documentação oficial. */
const LANGUAGE_ENFORCEMENT = new Set(["eleven_flash_v2_5", "eleven_turbo_v2_5"]);
export const enforcesLanguage = (modelId: string) => LANGUAGE_ENFORCEMENT.has(modelId);
export const ELEVEN_STT_MODEL = "scribe_v1";
/**
 * Preço de referência (US$) usado para converter o consumo em créditos da plataforma:
 * por milhão de caracteres (TTS) ou por milhão de segundos de áudio (STT). A fatura
 * real é a da conta ElevenLabs do cliente; aqui só controlamos o gasto interno.
 */
export function ttsPricePerM(model: string) {
  if (model === ELEVEN_STT_MODEL) return 111; // ≈ US$ 0,40 por hora de áudio
  if (/flash|turbo/.test(model)) return 150; // ≈ US$ 0,15 por mil caracteres
  return 300; // ≈ US$ 0,30 por mil caracteres (Multilingual v2, v3)
}

/** ElevenLabs — API oficial (text-to-speech com tempos por caractere, vozes, modelos, assinatura e speech-to-text). */
export class ElevenLabsProvider implements TTSProvider {
  readonly id = "elevenlabs";
  readonly label = "ElevenLabs";
  constructor(private readonly opts: { apiKey?: string; fetch?: typeof fetch; baseUrl?: string } = {}) {}
  get available() {
    return Boolean(this.opts.apiKey);
  }

  private async call(path: string, init: RequestInit & { signal?: AbortSignal }, timeoutMs = 60_000) {
    if (!this.available) throw new TTSError("ElevenLabs não configurado neste ambiente (ELEVENLABS_API_KEY ausente).", "unavailable");
    let res: Response;
    try {
      res = await (this.opts.fetch ?? fetch)(`${this.opts.baseUrl ?? "https://api.elevenlabs.io"}${path}`, { ...init, headers: { "xi-api-key": this.opts.apiKey!, ...(init.headers ?? {}) }, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      if (init.signal?.aborted) throw new TTSError("Geração cancelada.", "cancelled");
      throw new TTSError(`Falha de rede com a ElevenLabs: ${(e as Error).message}`, "provider_error", true);
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { detail?: { status?: string; message?: string } | string } | null;
      const d = typeof body?.detail === "object" ? body.detail : { status: undefined, message: typeof body?.detail === "string" ? body.detail : undefined };
      const msg = d?.message ?? `HTTP ${res.status}`;
      if (res.status === 401) throw new TTSError(`Chave da ElevenLabs recusada: ${msg}`, "unauthorized");
      if (d?.status === "quota_exceeded") throw new TTSError(`Cota de caracteres da ElevenLabs esgotada: ${msg}`, "quota_exceeded");
      if (d?.status === "voice_not_found" || res.status === 404) throw new TTSError(`Voz não encontrada ou sem permissão de uso: ${msg}`, "voice_not_found");
      if (res.status === 429) throw new TTSError(`Limite de requisições da ElevenLabs: ${msg}`, "rate_limited", true);
      if (res.status === 400 || res.status === 422) throw new TTSError(`Pedido recusado pela ElevenLabs: ${msg}`, "invalid_request");
      throw new TTSError(`Erro da ElevenLabs (${res.status}): ${msg}`, "provider_error", res.status >= 500);
    }
    return res;
  }

  async voices(signal?: AbortSignal): Promise<TTSVoice[]> {
    const j = (await (await this.call("/v1/voices", { method: "GET", signal })).json()) as { voices?: { voice_id: string; name: string; category?: string; labels?: Record<string, string>; description?: string | null; preview_url?: string | null }[] };
    return (j.voices ?? []).map((v) => ({ id: v.voice_id, name: v.name, category: v.category ?? "premade", labels: v.labels ?? {}, description: v.description ?? null, previewUrl: v.preview_url ?? null }));
  }

  async models(signal?: AbortSignal): Promise<TTSModel[]> {
    const j = (await (await this.call("/v1/models", { method: "GET", signal })).json()) as { model_id: string; name: string; can_do_text_to_speech?: boolean; can_use_style?: boolean; can_use_speaker_boost?: boolean; languages?: { language_id: string; name: string }[]; max_characters_request_subscribed_user?: number }[];
    return j
      .filter((m) => m.can_do_text_to_speech !== false)
      .map((m) => ({ id: m.model_id, name: m.name, languages: (m.languages ?? []).map((l) => ({ id: l.language_id, name: l.name })), canUseStyle: Boolean(m.can_use_style), canUseSpeakerBoost: Boolean(m.can_use_speaker_boost), maxChars: m.max_characters_request_subscribed_user ?? 5_000, languageEnforcement: LANGUAGE_ENFORCEMENT.has(m.model_id) }));
  }

  async quota(signal?: AbortSignal): Promise<TTSQuota | null> {
    try {
      const j = (await (await this.call("/v1/user/subscription", { method: "GET", signal })).json()) as { tier?: string; character_count?: number; character_limit?: number; next_character_count_reset_unix?: number };
      return { tier: j.tier ?? "", used: j.character_count ?? 0, limit: j.character_limit ?? 0, resetsAt: j.next_character_count_reset_unix ? new Date(j.next_character_count_reset_unix * 1000).toISOString() : null };
    } catch (e) {
      // Chaves com permissões restritas podem não ler a assinatura: a cota fica desconhecida (não inventada).
      if (e instanceof TTSError && (e.code === "unauthorized" || e.code === "invalid_request" || e.code === "voice_not_found")) return null;
      throw e;
    }
  }

  async speak(req: TTSRequest): Promise<TTSResult> {
    const s = req.settings;
    const body: Record<string, unknown> = {
      text: req.text,
      model_id: req.modelId,
      voice_settings: { stability: s.stability, similarity_boost: s.similarityBoost, style: s.style, use_speaker_boost: s.useSpeakerBoost, speed: s.speed },
    };
    if (req.languageCode && LANGUAGE_ENFORCEMENT.has(req.modelId)) body.language_code = req.languageCode;
    if (req.previousText) body.previous_text = req.previousText;
    if (req.nextText) body.next_text = req.nextText;
    const res = await this.call(`/v1/text-to-speech/${encodeURIComponent(req.voiceId)}/with-timestamps?output_format=mp3_44100_128`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: req.signal }, 120_000);
    const j = (await res.json()) as { audio_base64?: string; alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } | null };
    if (!j.audio_base64) throw new TTSError("A ElevenLabs não devolveu áudio.", "invalid_output", true);
    const cost = Number(res.headers.get("character-cost") ?? res.headers.get("x-character-count"));
    return {
      audio: Buffer.from(j.audio_base64, "base64"),
      mimeType: "audio/mpeg",
      alignment: j.alignment ? { characters: j.alignment.characters, starts: j.alignment.character_start_times_seconds, ends: j.alignment.character_end_times_seconds } : null,
      requestId: res.headers.get("request-id"),
      characters: Number.isFinite(cost) && cost > 0 ? cost : req.text.length,
    };
  }

  async transcribe(req: { audio: Buffer; fileName: string; languageCode?: string | null; signal?: AbortSignal }): Promise<STTResult> {
    const form = new FormData();
    form.append("model_id", ELEVEN_STT_MODEL);
    form.append("file", new Blob([new Uint8Array(req.audio)]), req.fileName);
    form.append("timestamps_granularity", "word");
    form.append("tag_audio_events", "false");
    if (req.languageCode) form.append("language_code", req.languageCode);
    const j = (await (await this.call("/v1/speech-to-text", { method: "POST", body: form, signal: req.signal }, 180_000)).json()) as { text?: string; language_code?: string; words?: { text: string; start?: number; end?: number; type?: string }[] };
    const words = (j.words ?? []).filter((w) => (w.type ?? "word") === "word").map((w) => ({ text: w.text, start: w.start ?? 0, end: w.end ?? 0 }));
    return { text: j.text ?? "", languageCode: j.language_code ?? null, words, seconds: words.at(-1)?.end ?? 0 };
  }
}
