import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { TTSError, type STTResult, type TTSModel, type TTSProvider, type TTSRequest, type TTSResult, type TTSVoice } from "@seo-master/ai";

const run = promisify(execFile);

/**
 * Provedor de voz SOMENTE PARA TESTES (unitários e E2E): gera MP3 real com ffmpeg
 * (tom com duração proporcional ao texto) e alinhamento uniforme. Nunca é usado
 * em produção — lá só existe o adaptador oficial da ElevenLabs.
 */
export class FakeTTSProvider implements TTSProvider {
  readonly id = "elevenlabs";
  readonly label = "ElevenLabs (provedor de teste)";
  readonly available = true;
  calls: TTSRequest[] = [];
  private spoken = new Map<string, string>();
  /** Permite simular erros de pronúncia na transcrição (texto ouvido ≠ texto pedido). */
  mishear: (text: string) => string = (t) => t;
  failNext: TTSError | null = null;
  constructor(private readonly opts: { secondsPerChar?: number } = {}) {}

  async voices(): Promise<TTSVoice[]> {
    return [
      { id: "voz-teste-1", name: "[teste] Ana", category: "premade", labels: { gender: "female", accent: "brazilian" }, description: null, previewUrl: null },
      { id: "voz-teste-2", name: "[teste] Bruno", category: "premade", labels: { gender: "male" }, description: null, previewUrl: null },
    ];
  }
  async models(): Promise<TTSModel[]> {
    return [
      { id: "eleven_multilingual_v2", name: "[teste] Multilingual v2", languages: [{ id: "pt", name: "Portuguese" }, { id: "en", name: "English" }], canUseStyle: true, canUseSpeakerBoost: true, maxChars: 10_000, languageEnforcement: false },
      { id: "eleven_flash_v2_5", name: "[teste] Flash v2.5", languages: [{ id: "pt", name: "Portuguese" }, { id: "es", name: "Spanish" }], canUseStyle: false, canUseSpeakerBoost: false, maxChars: 40_000, languageEnforcement: true },
    ];
  }
  async quota() {
    return { tier: "teste", used: this.calls.reduce((s, c) => s + c.text.length, 0), limit: 100_000, resetsAt: null };
  }
  async speak(req: TTSRequest): Promise<TTSResult> {
    this.calls.push(req);
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    if (req.signal?.aborted) throw new TTSError("Geração cancelada.", "cancelled");
    const speech = Math.max(0.5, (req.text.length * (this.opts.secondsPerChar ?? 0.05)) / req.settings.speed);
    const dir = await mkdtemp(join(tmpdir(), "sm-fake-tts-"));
    try {
      const out = join(dir, "a.mp3");
      const f = req.voiceId.endsWith("2") ? 220 : 330;
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `sine=f=${f}:d=${speech.toFixed(3)}`, "-af", "adelay=100,apad=pad_dur=0.12,volume=0.6", "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", out]);
      const audio = await readFile(out);
      this.spoken.set(createHash("sha256").update(audio).digest("hex"), req.text);
      const chars = [...req.text];
      const step = speech / Math.max(1, chars.length);
      return { audio, mimeType: "audio/mpeg", alignment: { characters: chars, starts: chars.map((_, i) => 0.1 + i * step), ends: chars.map((_, i) => 0.1 + (i + 1) * step) }, requestId: `teste-${this.calls.length}`, characters: req.text.length };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  async transcribe(req: { audio: Buffer }): Promise<STTResult> {
    const text = this.spoken.get(createHash("sha256").update(req.audio).digest("hex"));
    if (text === undefined) throw new TTSError("Áudio desconhecido para o provedor de teste.", "invalid_request");
    const heard = this.mishear(text);
    return { text: heard, languageCode: "pt", words: heard.split(/\s+/).map((w, i) => ({ text: w, start: i * 0.3, end: i * 0.3 + 0.25 })), seconds: heard.split(/\s+/).length * 0.3 };
  }
}
