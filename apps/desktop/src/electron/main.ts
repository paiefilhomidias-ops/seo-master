import { realpathSync } from "node:fs";
import { homedir, hostname, platform } from "node:os";
import { basename, join } from "node:path";
import { BrowserWindow, Menu, Notification, Tray, app, dialog, ipcMain, nativeImage, safeStorage, shell } from "electron";
import { ConfigStore, DESKTOP_OPS, EncryptedTokenStore, FileTokenStore, type TokenStore } from "../core/config";
import { Runner, type RunnerEvent } from "../core/runner";

/**
 * Processo principal: janela local (sem conteúdo remoto), ícone na bandeja e o laço de execução.
 * A interface só fala com este processo por IPC com canais fixos; o token nunca vai para a interface.
 */
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
const store = new ConfigStore();
let tokens: TokenStore;
let runner: Runner;
const recent: { at: string; text: string; kind: string }[] = [];
let lastStatus: RunnerEvent = { type: "status", status: "idle" };

if (!app.requestSingleInstanceLock()) app.quit();

function push(kind: string, text: string) {
  recent.unshift({ at: new Date().toISOString(), text, kind });
  recent.splice(50);
}

function state() {
  const c = store.load();
  return {
    paired: Boolean(c.server && tokens.get()),
    server: c.server,
    deviceName: c.deviceName,
    roots: c.roots,
    paused: c.paused,
    ops: DESKTOP_OPS.map((o) => ({ op: o, enabled: !c.disabledOps.includes(o) })),
    tokenStorage: { kind: tokens.kind, encrypted: tokens.encrypted },
    current: runner.current ? { title: runner.current.execution.title, agent: runner.current.execution.agentName, step: runner.current.step.idx + 1, op: runner.current.step.op, executionId: runner.current.execution.id } : null,
    status: lastStatus.type === "status" ? lastStatus : null,
    recent,
  };
}

function broadcast() {
  win?.webContents.send("state", state());
  const s = state();
  tray?.setToolTip(`SEO Master Automation — ${s.paused ? "pausado" : s.current ? `executando: ${s.current.title}` : s.paired ? "conectado" : "não conectado"}`);
}

function createWindow() {
  win = new BrowserWindow({
    width: 980,
    height: 720,
    title: "SEO Master Automation",
    backgroundColor: "#0b0b0c",
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
  });
  win.removeMenu();
  // Nada de navegação para fora da interface local; links externos só para o servidor pareado.
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void win.loadFile(join(__dirname, "renderer", "index.html"));
  win.on("closed", () => (win = null));
}

function createTray() {
  try {
    tray = new Tray(nativeImage.createEmpty());
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Abrir", click: () => (win ? win.show() : createWindow()) },
        { label: "Pausar tudo", click: () => void runner.setPaused(true) },
        { label: "Retomar", click: () => void runner.setPaused(false) },
        { type: "separator" },
        { label: "Sair", click: () => app.quit() },
      ]),
    );
  } catch {
    tray = null; // Ambientes sem bandeja (alguns Linux): a janela continua disponível.
  }
}

function handle<A extends unknown[], R>(channel: string, fn: (...a: A) => Promise<R> | R) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...(args as A)) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    } finally {
      broadcast();
    }
  });
}

app.whenReady().then(() => {
  tokens = safeStorage.isEncryptionAvailable()
    ? new EncryptedTokenStore(store.dir, { encrypt: (s) => safeStorage.encryptString(s), decrypt: (b) => safeStorage.decryptString(b) })
    : new FileTokenStore(store.dir);
  runner = new Runner(store, tokens);
  runner.on("event", (e: RunnerEvent) => {
    if (e.type === "status") lastStatus = e;
    if (e.type === "step") {
      push(e.phase, `${e.work.execution.agentName} · ${e.work.execution.title} · etapa ${e.work.step.idx + 1} (${e.work.step.op}): ${e.summary}`);
      if (e.phase === "start" && Notification.isSupported()) new Notification({ title: "Agente operando no computador", body: `${e.work.execution.agentName}: ${e.summary}`, silent: true }).show();
    }
    if (e.type === "control") push("control", `Execução ${e.control === "pause" ? "pausada" : "cancelada"} pelo SEO Master.`);
    if (e.type === "error") push("error", e.message);
    broadcast();
  });

  handle("state", () => state());
  handle("pair", async (server: string, code: string, name: string) => {
    await runner.pair(server, code, name || hostname(), platform());
    runner.start();
  });
  handle("addFolder", async (write: boolean) => {
    const r = await dialog.showOpenDialog(win!, { properties: ["openDirectory", "createDirectory"], title: "Escolha a pasta que os agentes podem usar" });
    if (r.canceled || !r.filePaths[0]) return null;
    const abs = realpathSync(r.filePaths[0]);
    if (abs === "/" || abs === realpathSync(homedir())) throw new Error("Por segurança, escolha uma subpasta (não a raiz nem a pasta pessoal inteira).");
    store.update((c) => {
      if (c.roots.some((x) => x.path === abs)) throw new Error("Pasta já autorizada.");
      let id = basename(abs).normalize("NFD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 30) || "pasta";
      while (c.roots.some((x) => x.id === id)) id = `${id}-${c.roots.length + 1}`;
      c.roots.push({ id, label: basename(abs).slice(0, 80) || abs, path: abs, access: write ? "readwrite" : "read" });
    });
    if (state().paired) await runner.syncState();
    return abs;
  });
  handle("setFolderAccess", async (id: string, access: "read" | "readwrite") => {
    store.update((c) => ({ ...c, roots: c.roots.map((r) => (r.id === id ? { ...r, access } : r)) }));
    if (state().paired) await runner.syncState();
  });
  handle("removeFolder", async (id: string) => {
    store.update((c) => ({ ...c, roots: c.roots.filter((r) => r.id !== id) }));
    if (state().paired) await runner.syncState();
  });
  handle("toggleOp", async (op: string, enabled: boolean) => {
    if (!DESKTOP_OPS.includes(op)) throw new Error("Operação desconhecida.");
    store.update((c) => ({ ...c, disabledOps: enabled ? c.disabledOps.filter((x) => x !== op) : [...new Set([...c.disabledOps, op])] }));
    if (state().paired) await runner.syncState();
  });
  handle("setPaused", (p: boolean) => runner.setPaused(p));
  handle("executions", () => runner.client().executions());
  handle("execution", (id: string) => runner.client().execution(id));
  handle("control", (id: string, action: "pause" | "resume" | "cancel") => runner.client().control(id, action));
  handle("me", () => runner.client().me());
  handle("approvals", () => runner.client().approvals());
  handle("decide", (id: string, d: "approve" | "reject" | "cancel") => runner.client().decide(id, d));
  handle("logout", () => runner.logout());
  handle("openWeb", (path: string) => {
    const c = store.load();
    if (!c.server || !/^\/[\w\-/?=&]*$/.test(path)) throw new Error("Endereço inválido.");
    return shell.openExternal(`${c.server}${path}`);
  });

  createWindow();
  createTray();
  if (state().paired && !store.load().paused) runner.start();
});

app.on("second-instance", () => (win ? win.show() : createWindow()));
app.on("window-all-closed", () => {
  // Continua na bandeja quando existe; sem bandeja, fecha.
  if (!tray) app.quit();
});
app.on("before-quit", () => runner?.stop());
