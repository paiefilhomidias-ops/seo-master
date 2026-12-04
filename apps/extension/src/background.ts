/// <reference types="chrome" />
import { AUTO_OPS, domainAllowed, type DeviceWorkDTO } from "@seo-master/contracts";
import { pageAct } from "./page";

/**
 * Service worker da extensão. Busca etapas liberadas para ESTE navegador no SEO Master e executa só
 * operações web do catálogo, em páginas de domínios que o usuário permitiu (no SEO Master E no
 * navegador). Conteúdo das páginas é devolvido como dado; nada nele muda o que a extensão faz.
 */
export const BROWSER_OPS = Object.entries(AUTO_OPS)
  .filter(([, v]) => v.target === "browser")
  .map(([k]) => k);

type Store = { server?: string; token?: string; deviceName?: string; paused?: boolean; disabledOps?: string[]; log?: { at: string; text: string }[]; current?: { title: string; agent: string; op: string; tabId?: number } | null; status?: string; domains?: string[] };
const get = () => chrome.storage.local.get(null) as Promise<Store>;
const set = (s: Partial<Store>) => chrome.storage.local.set(s);

async function log(text: string) {
  const { log = [] } = await get();
  await set({ log: [{ at: new Date().toISOString(), text }, ...log].slice(0, 40) });
}

class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function api<T>(method: string, path: string, body?: unknown, timeoutMs = 30_000): Promise<T> {
  const { server, token } = await get();
  if (!server || !token) throw new ApiError(401, "Extensão não pareada.");
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(`${server}/api/automation${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: ac.signal, redirect: "error" });
    if (r.status === 204) return undefined as T;
    const data = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
    if (!r.ok) throw new ApiError(r.status, data.error?.message ?? `Erro ${r.status}`);
    return data as T;
  } finally {
    clearTimeout(t);
  }
}

export async function capabilities() {
  const { disabledOps = [] } = await get();
  return BROWSER_OPS.filter((o) => !disabledOps.includes(o));
}

async function syncState() {
  const { paused = false } = await get();
  await api("PUT", "/device/state", { capabilities: await capabilities(), paused, appVersion: chrome.runtime.getManifest().version });
  const me = await api<{ policy: { rules: { domains: string[] } } }>("GET", "/device/me");
  await set({ domains: me.policy.rules.domains });
}

/** Abre a página numa aba, espera carregar e roda a ação dentro dela. */
async function inTab<T>(url: string, active: boolean, run: (tabId: number) => Promise<T>, keepOpen: boolean): Promise<T> {
  const tab = await chrome.tabs.create({ url, active });
  const tabId = tab.id!;
  await set({ current: { ...((await get()).current ?? { title: "", agent: "", op: "" }), tabId } });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        chrome.tabs.onUpdated.removeListener(fn);
        reject(new Error("A página não terminou de carregar em 30 segundos."));
      }, 30_000);
      const fn = (id: number, info: { status?: string }) => {
        if (id === tabId && info.status === "complete") {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(fn);
          resolve();
        }
      };
      chrome.tabs.onUpdated.addListener(fn);
      // Página rápida pode terminar de carregar antes de o ouvinte existir.
      chrome.tabs.get(tabId).then((t) => {
        if (t.status === "complete" && t.url && t.url !== "about:blank") fn(tabId, { status: "complete" });
      }, () => {});
    });
    // Redirecionamento para outro domínio (ex.: tela de login de terceiros): para aqui.
    const now = (await chrome.tabs.get(tabId)).url ?? "";
    const { domains = [] } = await get();
    if (!domainAllowed(now, domains)) throw new Error(`A página foi redirecionada para ${new URL(now).hostname}, que não está nos domínios permitidos.`);
    return await run(tabId);
  } finally {
    if (!keepOpen) await chrome.tabs.remove(tabId).catch(() => {});
  }
}

async function execute(work: DeviceWorkDTO): Promise<{ text?: string; summary: string; data?: Record<string, unknown> }> {
  const op = work.step.op;
  const p = work.step.params as { url: string; selectors?: string[]; fields?: { selector: string; value: string }[] };
  if (!BROWSER_OPS.includes(op)) throw new Error(`Operação ${op} não é executada pela extensão.`);
  if ((await get()).disabledOps?.includes(op)) throw new Error(`"${AUTO_OPS[op].label}" está desligada nesta extensão.`);
  const parsed = AUTO_OPS[op].params.safeParse(p);
  if (!parsed.success) throw new Error("Parâmetros inválidos.");
  const { domains = [] } = await get();
  if (!domainAllowed(p.url, domains)) throw new Error(`O domínio de ${p.url} não está entre os permitidos no SEO Master.`);
  const origin = `${new URL(p.url).origin}/*`;
  if (!(await chrome.permissions.contains({ origins: [origin] }))) throw new Error(`O navegador ainda não deu permissão para ${new URL(p.url).hostname}. Abra a extensão e conceda o acesso aos domínios permitidos.`);
  const banner = `${work.execution.agentName} (SEO Master) está operando nesta aba: ${AUTO_OPS[op].label}.`;
  const fill = op === "web.fill_form";
  return inTab(
    p.url,
    fill,
    async (tabId) => {
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: pageAct, args: [{ op, selectors: p.selectors ?? [], fields: p.fields ?? [], banner }] });
      const r = res?.result as { ok: boolean; error?: string; text?: string; summary?: string; data?: Record<string, unknown> } | undefined;
      if (!r?.ok) throw new Error(r?.error ?? "A página não respondeu.");
      return { text: r.text, summary: r.summary ?? "", data: r.data };
    },
    fill, // formulário fica aberto para o usuário revisar e enviar (ou não)
  );
}

let running = false;
/** Uma rodada de busca (chamada pelo alarme e logo após cada etapa). */
async function tick() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const s = await get();
      if (!s.token || !s.server) return void (await set({ status: "Não conectado" }));
      if (s.paused) return void (await set({ status: "Pausado" }));
      const { work } = await api<{ work: DeviceWorkDTO | null }>("GET", "/device/next?wait=20", undefined, 40_000);
      await set({ status: "Conectado" });
      if (!work) return;
      await set({ current: { title: work.execution.title, agent: work.execution.agentName, op: work.step.op } });
      await chrome.action.setBadgeText({ text: "ON" });
      await chrome.action.setBadgeBackgroundColor({ color: "#e5484d" });
      let control = "continue";
      try {
        await syncState().catch(() => {});
        const out = await execute(work);
        control = (await api<{ control: string }>("POST", `/device/steps/${work.step.id}/result`, { claimId: work.step.claimId, ok: true, text: out.text, summary: out.summary, data: out.data ?? {} })).control;
        await log(`✓ ${work.execution.title}: ${out.summary}`);
      } catch (e) {
        if (e instanceof ApiError) throw e;
        const msg = (e as Error).message.slice(0, 1_000);
        control = (await api<{ control: string }>("POST", `/device/steps/${work.step.id}/result`, { claimId: work.step.claimId, ok: false, error: msg, summary: "", data: {} })).control;
        await log(`✗ ${work.execution.title}: ${msg}`);
      } finally {
        await set({ current: null });
        await chrome.action.setBadgeText({ text: "" });
      }
      if (control !== "continue") await log(`Execução ${control === "pause" ? "pausada" : "cancelada"} no SEO Master.`);
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) await set({ status: `Desconectado: ${e.message}` });
    else await set({ status: `Sem conexão: ${(e as Error).message}` });
  } finally {
    running = false;
  }
}

chrome.alarms.create("poll", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "poll") void tick();
});
chrome.runtime.onStartup.addListener(() => void tick());

/** Mensagens do popup e do aviso na página (só desta extensão). */
chrome.runtime.onMessage.addListener((msg: { type: string; [k: string]: unknown }, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  void (async () => {
    try {
      switch (msg.type) {
        case "pair": {
          const server = String(msg.server).replace(/\/+$/, "");
          const r = await fetch(`${server}/api/automation/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: msg.code, kind: "browser", name: msg.name || "Navegador", platform: navigator.userAgent.slice(0, 60), appVersion: chrome.runtime.getManifest().version, capabilities: await capabilities() }) });
          const data = (await r.json()) as { token?: string; device?: { name: string }; error?: { message: string } };
          if (!r.ok || !data.token) throw new Error(data.error?.message ?? "Falha no pareamento.");
          await set({ server, token: data.token, deviceName: data.device!.name, paused: false });
          await syncState();
          await log("Extensão conectada ao SEO Master.");
          void tick();
          return reply({ ok: true });
        }
        case "stop": // Botão "Parar" no aviso da página ou "Pausar tudo" no popup.
          await set({ paused: true });
          await syncState().catch(() => {});
          await log("Pausado por você.");
          return reply({ ok: true });
        case "resume":
          await set({ paused: false });
          await syncState().catch(() => {});
          void tick();
          return reply({ ok: true });
        case "toggleOp": {
          const { disabledOps = [] } = await get();
          await set({ disabledOps: msg.enabled ? disabledOps.filter((x) => x !== msg.op) : [...new Set([...disabledOps, String(msg.op)])] });
          await syncState().catch(() => {});
          return reply({ ok: true });
        }
        case "refresh":
          await syncState();
          void tick();
          return reply({ ok: true });
        case "logout":
          await api("POST", "/device/logout").catch(() => {});
          await chrome.storage.local.clear();
          return reply({ ok: true });
      }
      reply({ ok: false, error: "Mensagem desconhecida." });
    } catch (e) {
      reply({ ok: false, error: (e as Error).message });
    }
  })();
  return true;
});

// Exposto para testes automatizados (o service worker não tem interface).
(globalThis as unknown as { smaTick: typeof tick }).smaTick = tick;
