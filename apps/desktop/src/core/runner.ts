import { EventEmitter } from "node:events";
import { AUTO_OPS, type DeviceWorkDTO } from "@seo-master/contracts";
import { ApiError, DeviceClient } from "./client";
import { DESKTOP_OPS, type ConfigStore, type TokenStore } from "./config";
import { Executor, StepRefused } from "./executor";

export const APP_VERSION = "0.1.0";

export type RunnerEvent =
  | { type: "status"; status: "idle" | "polling" | "working" | "paused" | "offline" | "unpaired"; detail?: string }
  | { type: "step"; phase: "start" | "done" | "failed"; work: DeviceWorkDTO; summary: string }
  | { type: "control"; control: "pause" | "cancel"; executionId: string }
  | { type: "error"; message: string };

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((r) => {
    const t = setTimeout(r, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true });
  });

/**
 * Laço do aplicativo: busca a próxima etapa liberada (long polling), executa localmente e devolve o
 * resultado. Uma etapa por vez; "Pausar tudo" interrompe a busca imediatamente; o servidor pode pausar
 * ou cancelar a execução a cada resultado.
 */
export class Runner extends EventEmitter {
  private ac: AbortController | null = null;
  private loop: Promise<void> | null = null;
  current: DeviceWorkDTO | null = null;

  constructor(
    private readonly config: ConfigStore,
    private readonly tokens: TokenStore,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    super();
  }

  emitEvent(e: RunnerEvent) {
    this.emit("event", e);
  }

  client() {
    const c = this.config.load();
    if (!c.server) throw new ApiError(401, "Dispositivo não pareado.");
    return new DeviceClient(c.server, () => this.tokens.get(), this.fetchImpl);
  }

  capabilities() {
    const c = this.config.load();
    return DESKTOP_OPS.filter((o) => !c.disabledOps.includes(o));
  }

  async pair(server: string, code: string, name: string, platform: string) {
    const client = new DeviceClient(server, () => null, this.fetchImpl);
    const r = await client.pair({ code, name, platform, appVersion: APP_VERSION, capabilities: this.capabilities() });
    this.tokens.set(r.token);
    this.config.update((c) => ({ ...c, server: client.origin, deviceId: r.device.id, deviceName: r.device.name }));
    await this.syncState();
    return r.device;
  }

  /** Informa ao servidor as pastas, operações ligadas e pausa (o servidor valida planos com isso). */
  async syncState() {
    const c = this.config.load();
    return this.client().setState({ roots: c.roots, capabilities: this.capabilities(), paused: c.paused, appVersion: APP_VERSION });
  }

  async setPaused(paused: boolean) {
    this.config.update((c) => ({ ...c, paused }));
    if (paused) this.ac?.abort();
    await this.syncState().catch((e) => this.emitEvent({ type: "error", message: (e as Error).message }));
    if (!paused && !this.loop) this.start();
    this.emitEvent({ type: "status", status: paused ? "paused" : "idle" });
  }

  async logout() {
    this.stop();
    await this.client().logout().catch(() => {});
    this.tokens.clear();
    this.config.update((c) => ({ ...c, server: "", deviceId: "", deviceName: "" }));
    this.emitEvent({ type: "status", status: "unpaired" });
  }

  /** Executa uma etapa recebida e devolve o resultado (exposto para testes). */
  async handle(work: DeviceWorkDTO) {
    const c = this.config.load();
    const ex = new Executor({ roots: c.roots, disabledOps: c.disabledOps, blockedPatterns: c.blockedPatterns, trashDir: this.config.trashDir });
    const client = this.client();
    this.current = work;
    this.emitEvent({ type: "step", phase: "start", work, summary: AUTO_OPS[work.step.op]?.label ?? work.step.op });
    let control: "continue" | "pause" | "cancel" = "continue";
    try {
      const out = await ex.run(work.step.op, work.step.params);
      if (out.upload) control = (await client.upload(work.step.id, work.step.claimId, out.upload.blob, out.upload.name)).control;
      else control = (await client.result(work.step.id, { claimId: work.step.claimId, ok: true, text: out.text, summary: out.summary, data: out.data ?? {} })).control;
      this.emitEvent({ type: "step", phase: "done", work, summary: out.summary });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      const msg = e instanceof StepRefused ? e.message : `Erro ao executar: ${(e as NodeJS.ErrnoException).code ?? ""} ${(e as Error).message}`.trim();
      control = (await client.result(work.step.id, { claimId: work.step.claimId, ok: false, error: msg.slice(0, 1_000), summary: "", data: {} })).control;
      this.emitEvent({ type: "step", phase: "failed", work, summary: msg });
    } finally {
      this.current = null;
    }
    if (control !== "continue") this.emitEvent({ type: "control", control, executionId: work.execution.id });
    return control;
  }

  /** Uma rodada: busca e executa no máximo uma etapa. */
  async runOnce(waitSeconds = 0, signal?: AbortSignal) {
    const r = await this.client().next(waitSeconds, signal);
    if (!r.work) return null;
    await this.handle(r.work);
    return r.work;
  }

  start() {
    if (this.loop) return;
    this.ac = new AbortController();
    const signal = this.ac.signal;
    this.loop = (async () => {
      let backoff = 1_000;
      await this.syncState().catch(() => {});
      while (!signal.aborted) {
        const c = this.config.load();
        if (!this.tokens.get() || !c.server) {
          this.emitEvent({ type: "status", status: "unpaired" });
          break;
        }
        if (c.paused) {
          this.emitEvent({ type: "status", status: "paused" });
          break;
        }
        try {
          this.emitEvent({ type: "status", status: "polling" });
          const r = await this.client().next(20, signal);
          backoff = 1_000;
          if (r.work) {
            this.emitEvent({ type: "status", status: "working", detail: r.work.execution.title });
            await this.handle(r.work);
          }
        } catch (e) {
          if (signal.aborted) break;
          if (e instanceof ApiError && e.status === 401) {
            this.emitEvent({ type: "status", status: "unpaired", detail: e.message });
            break;
          }
          this.emitEvent({ type: "status", status: "offline", detail: (e as Error).message });
          await sleep(backoff, signal);
          backoff = Math.min(backoff * 2, 30_000);
        }
      }
      this.loop = null;
      this.ac = null;
    })();
  }

  stop() {
    this.ac?.abort();
  }
  async stopped() {
    await this.loop;
  }
}
