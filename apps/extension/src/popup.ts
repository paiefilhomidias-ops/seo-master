/// <reference types="chrome" />
/* Popup: parear, conceder acesso aos domínios permitidos, pausar e ver a atividade. */
type Store = { server?: string; token?: string; deviceName?: string; paused?: boolean; disabledOps?: string[]; log?: { at: string; text: string }[]; current?: { title: string; agent: string; op: string } | null; status?: string; domains?: string[] };
const OPS: Record<string, string> = { "web.read_page": "Ler páginas públicas", "web.extract": "Extrair informações", "web.fill_form": "Preencher formulários (sem enviar)" };
const app = document.getElementById("app")!;
let error = "";

const send = (msg: Record<string, unknown>) => chrome.runtime.sendMessage(msg) as Promise<{ ok: boolean; error?: string }>;
const h = (html: string) => {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d;
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const originsFor = (domains: string[]) => domains.flatMap((d) => (d === "localhost" || d === "127.0.0.1" ? [`http://${d}/*`] : [`https://${d}/*`, `https://*.${d}/*`]));

let gen = 0;
async function render() {
  // Várias renderizações podem começar juntas (mudanças no armazenamento); só a mais recente desenha.
  const my = ++gen;
  const s = (await chrome.storage.local.get(null)) as Store;
  if (my !== gen) return;
  app.replaceChildren();
  app.append(h(`<h1>SEO Master Automation</h1><div class="muted">${esc(s.status ?? "")}</div>`));
  if (error) app.append(h(`<div class="err" role="alert">${esc(error)}</div>`));
  if (!s.token) {
    const f = h(`<div class="box"><p class="muted">Gere um código em Automação → Aplicações conectadas (extensão do navegador).</p>
      <label>Servidor<input id="server" placeholder="https://seu-servidor" /></label>
      <label>Código<input id="code" placeholder="ABCD-2345" autocomplete="off" /></label>
      <label>Nome<input id="name" placeholder="Chrome do trabalho" /></label>
      <button class="primary" id="pair">Conectar</button></div>`);
    app.append(f);
    f.querySelector("#pair")!.addEventListener("click", async () => {
      const server = (f.querySelector("#server") as HTMLInputElement).value.trim().replace(/\/+$/, "");
      try {
        const u = new URL(server);
        const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
        if (u.protocol !== "https:" && !(local && u.protocol === "http:")) throw new Error("Use HTTPS.");
        // Acesso ao servidor do SEO Master (pedido ao navegador, com confirmação sua).
        if (!(await chrome.permissions.request({ origins: [`${u.origin}/*`] }))) throw new Error("Permissão para o servidor negada.");
        const r = await send({ type: "pair", server: u.origin, code: (f.querySelector("#code") as HTMLInputElement).value, name: (f.querySelector("#name") as HTMLInputElement).value });
        error = r.ok ? "" : (r.error ?? "Falha.");
      } catch (e) {
        error = (e as Error).message;
      }
      void render();
    });
    return;
  }
  const domains = s.domains ?? [];
  const granted = domains.length ? await chrome.permissions.contains({ origins: originsFor(domains) }).catch(() => false) : true;
  if (my !== gen) return;
  const cur = s.current;
  app.append(h(`<div class="box ${cur ? "on" : ""}" role="status">${cur ? `<strong>Agente operando:</strong> ${esc(cur.agent)} · ${esc(cur.title)} (${esc(OPS[cur.op] ?? cur.op)})` : s.paused ? "Pausado." : "Aguardando etapas do SEO Master."}</div>`));
  const ctl = h(`<div class="row">${s.paused ? '<button class="primary" id="resume">Retomar</button>' : '<button class="primary" id="stop">Pausar tudo</button>'}<button id="refresh">Atualizar</button><button id="logout">Desconectar</button></div>`);
  app.append(ctl);
  ctl.querySelector("#stop")?.addEventListener("click", () => void send({ type: "stop" }).then(render));
  ctl.querySelector("#resume")?.addEventListener("click", () => void send({ type: "resume" }).then(render));
  ctl.querySelector("#refresh")?.addEventListener("click", () => void send({ type: "refresh" }).then((r) => ((error = r.ok ? "" : (r.error ?? "")), render())));
  ctl.querySelector("#logout")?.addEventListener("click", () => void send({ type: "logout" }).then(render));

  const dom = h(`<div class="box"><strong>Domínios permitidos (SEO Master → Permissões)</strong><ul>${domains.map((d) => `<li>${esc(d)}</li>`).join("") || "<li class='muted'>nenhum</li>"}</ul>
    ${domains.length && !granted ? '<p class="err">O navegador ainda não deu acesso a esses domínios.</p><button class="primary" id="grant">Conceder acesso</button>' : domains.length ? '<p class="muted">Acesso concedido.</p>' : ""}</div>`);
  app.append(dom);
  dom.querySelector("#grant")?.addEventListener("click", async () => {
    await chrome.permissions.request({ origins: originsFor(domains) });
    void render();
  });

  const ops = h(`<div class="box"><strong>Operações neste navegador</strong>${Object.entries(OPS).map(([k, v]) => `<label style="display:flex;gap:6px"><input type="checkbox" style="width:auto" data-op="${k}" ${(s.disabledOps ?? []).includes(k) ? "" : "checked"} />${v}</label>`).join("")}
    <p class="muted">Nunca: enviar formulários, ler ou preencher senhas e cartões, resolver captchas, contornar logins.</p></div>`);
  app.append(ops);
  ops.querySelectorAll<HTMLInputElement>("input[data-op]").forEach((cb) => cb.addEventListener("change", () => void send({ type: "toggleOp", op: cb.dataset.op, enabled: cb.checked })));
  app.append(h(`<div class="box"><strong>Atividade</strong><ul>${(s.log ?? []).slice(0, 10).map((l) => `<li>${esc(l.text)}</li>`).join("") || "<li class='muted'>nada ainda</li>"}</ul></div>`));
}
chrome.storage.onChanged.addListener(() => void render());
void render();
