import { ElevenLabsProvider, TTSError, priceOf } from "../src";

/** Requisições capturadas sem rede: confere o formato exato da API oficial da ElevenLabs. */
function fakeFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });
const settings = { stability: 0.4, similarityBoost: 0.8, style: 0.2, useSpeakerBoost: true, speed: 1.05 };

describe("ElevenLabsProvider (API oficial)", () => {
  it("text-to-speech com tempos: endpoint, chave no cabeçalho, contexto vizinho, idioma só onde é aceito, custo", async () => {
    const f = fakeFetch(() => json({ audio_base64: Buffer.from("MP3").toString("base64"), alignment: { characters: ["O", "i"], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.2] } }, 200, { "request-id": "req-1", "character-cost": "2" }));
    const p = new ElevenLabsProvider({ apiKey: "k", fetch: f.fn });
    const r = await p.speak({ voiceId: "v1", modelId: "eleven_multilingual_v2", text: "Oi", languageCode: "pt", settings, previousText: "Antes.", nextText: "Depois." });
    expect(f.calls[0]!.url).toBe("https://api.elevenlabs.io/v1/text-to-speech/v1/with-timestamps?output_format=mp3_44100_128");
    expect((f.calls[0]!.init.headers as Record<string, string>)["xi-api-key"]).toBe("k");
    const body = JSON.parse(String(f.calls[0]!.init.body));
    expect(body).toEqual({ text: "Oi", model_id: "eleven_multilingual_v2", voice_settings: { stability: 0.4, similarity_boost: 0.8, style: 0.2, use_speaker_boost: true, speed: 1.05 }, previous_text: "Antes.", next_text: "Depois." });
    expect(r).toMatchObject({ requestId: "req-1", characters: 2, mimeType: "audio/mpeg", alignment: { characters: ["O", "i"], starts: [0, 0.1], ends: [0.1, 0.2] } });
    expect(r.audio.toString()).toBe("MP3");
    await p.speak({ voiceId: "v1", modelId: "eleven_flash_v2_5", text: "Oi", languageCode: "pt", settings });
    expect(JSON.parse(String(f.calls[1]!.init.body)).language_code).toBe("pt");
  });

  it("erros oficiais viram códigos claros; sem chave fica indisponível; nada de clonagem", async () => {
    const mk = (status: number, detail: unknown) => new ElevenLabsProvider({ apiKey: "k", fetch: fakeFetch(() => json({ detail }, status)).fn });
    await expect(mk(401, { status: "invalid_api_key", message: "bad" }).voices()).rejects.toMatchObject({ code: "unauthorized" });
    await expect(mk(400, { status: "quota_exceeded", message: "sem cota" }).speak({ voiceId: "v", modelId: "m", text: "x", settings })).rejects.toMatchObject({ code: "quota_exceeded" });
    await expect(mk(404, { status: "voice_not_found", message: "x" }).speak({ voiceId: "v", modelId: "m", text: "x", settings })).rejects.toMatchObject({ code: "voice_not_found" });
    await expect(mk(429, { status: "too_many_concurrent_requests", message: "x" }).speak({ voiceId: "v", modelId: "m", text: "x", settings })).rejects.toMatchObject({ code: "rate_limited", retryable: true });
    await expect(new ElevenLabsProvider().speak({ voiceId: "v", modelId: "m", text: "x", settings })).rejects.toBeInstanceOf(TTSError);
    expect(new ElevenLabsProvider().available).toBe(false);
    expect(Object.getOwnPropertyNames(ElevenLabsProvider.prototype).filter((m) => /clone|add_voice|ivc|pvc/i.test(m))).toEqual([]);
  });

  it("vozes, modelos (só TTS), assinatura e speech-to-text", async () => {
    const f = fakeFetch((url) => {
      if (url.endsWith("/v1/voices")) return json({ voices: [{ voice_id: "a", name: "Ana", category: "premade", labels: { gender: "female" }, preview_url: "https://x/p.mp3" }] });
      if (url.endsWith("/v1/models")) return json([{ model_id: "eleven_multilingual_v2", name: "Multilingual v2", can_do_text_to_speech: true, can_use_style: true, can_use_speaker_boost: true, languages: [{ language_id: "pt", name: "Portuguese" }], max_characters_request_subscribed_user: 10000 }, { model_id: "eleven_english_sts_v2", name: "STS", can_do_text_to_speech: false }]);
      if (url.endsWith("/v1/user/subscription")) return json({ tier: "creator", character_count: 1200, character_limit: 100000, next_character_count_reset_unix: 1_800_000_000 });
      if (url.endsWith("/v1/speech-to-text")) return json({ text: "olá mundo", language_code: "por", words: [{ text: "olá", start: 0, end: 0.4, type: "word" }, { text: " ", type: "spacing" }, { text: "mundo", start: 0.5, end: 0.9, type: "word" }] });
      return json({}, 404);
    });
    const p = new ElevenLabsProvider({ apiKey: "k", fetch: f.fn });
    expect(await p.voices()).toEqual([{ id: "a", name: "Ana", category: "premade", labels: { gender: "female" }, description: null, previewUrl: "https://x/p.mp3" }]);
    expect((await p.models()).map((m) => [m.id, m.canUseStyle, m.maxChars, m.languageEnforcement])).toEqual([["eleven_multilingual_v2", true, 10000, false]]);
    expect(await p.quota()).toMatchObject({ tier: "creator", used: 1200, limit: 100000 });
    const t = await p.transcribe({ audio: Buffer.from("x"), fileName: "a.mp3", languageCode: "pt" });
    expect(t).toMatchObject({ text: "olá mundo", words: [{ text: "olá" }, { text: "mundo" }], seconds: 0.9 });
    const form = f.calls.at(-1)!.init.body as FormData;
    expect([form.get("model_id"), form.get("timestamps_granularity"), form.get("language_code")]).toEqual(["scribe_v1", "word", "pt"]);
    // Preço de referência por caractere/segundo para os créditos internos.
    expect(priceOf("eleven_multilingual_v2").inputPerM).toBe(300);
    expect(priceOf("eleven_flash_v2_5").inputPerM).toBe(150);
  });
});
