import { contextBridge, ipcRenderer } from "electron";

/** Canais fixos expostos à interface local (nenhum acesso a Node, arquivos ou token). */
const CHANNELS = ["state", "pair", "addFolder", "setFolderAccess", "removeFolder", "toggleOp", "setPaused", "executions", "execution", "control", "me", "approvals", "decide", "logout", "openWeb"] as const;

contextBridge.exposeInMainWorld("sma", {
  call: (channel: string, ...args: unknown[]) => {
    if (!(CHANNELS as readonly string[]).includes(channel)) return Promise.resolve({ ok: false, error: "Canal não permitido." });
    return ipcRenderer.invoke(channel, ...args);
  },
  onState: (fn: (s: unknown) => void) => {
    ipcRenderer.on("state", (_e, s) => fn(s));
  },
});
