/* Interface local do aplicativo desktop. Fala só com o processo principal (window.sma). */
type Res<T> = { ok: true; data: T } | { ok: false; error: string };
type State = {
  paired: boolean; server: string; deviceName: string; paused: boolean;
  roots: { id: string; label: string; path: string; access: "read" | "readwrite" }[];
  ops: { op: string; enabled: boolean }[];
  tokenStorage: { kind: string; encrypted: boolean };
  current: { title: string; agent: string; step: number; op: string; executionId: string } | null;
  status: { status: string; detail?: string } | null;
  recent: { at: string; text: string; kind: string }[];
};
type Exec = { id: string; title: string; agentName: string; status: string; stepsDone: number; stepsTotal: number; statusReason: string | null };
type Approval = { id: string; agentName: string; executionTitle: string; steps: { idx: number; opLabel: string }[]; affected: string[]; consequences: string[] };
declare global {
  interface Window { sma: { call: <T>(c: string, ...a: unknown[]) => Promise<Res<T>>; onState: (fn: (s: State) => void) => void } }
}

const STATUS: Record<string, string> = { planning: "Aguardando (planejando)", queued: "Aguardando", awaiting_approval: "Aguardando aprovação", running: "Em execução", paused: "Pausado", completed: "Concluído", failed: "Falhou", cancelled: "Cancelado" };
const OPS: Record<string, string> = { "fs.list": "Listar pastas", "fs.read_text": "Ler arquivos de texto", "fs.mkdir": "Criar pastas", "fs.write_new": "Criar arquivos novos", "fs.copy": "Copiar arquivos", "fs.move": "Mover/renomear", "fs.upload_to_project": "Enviar arquivos ao projeto", "fs.overwrite": "Sobrescrever (com cópia de segurança)", "fs.delete": "Excluir (para a lixeira do app)" };

let state: State | null = null;
let execs: Exec[] = [];
let approvals: Approval[] = [];
let allowApprovals = false;
let error = "";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string | null | false)[]) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k) e.append(k);
  return e;
};
const btn = (text: string, fn: () => void, cls = "") => {
  const b = el("button", { type: "button", class: cls }, text);
  b.addEventListener("click", fn);
  return b;
};
async function call<T>(c: string, ...a: unknown[]) {
  const r = await window.sma.call<T>(c, ...a);
  if (!r.ok) {
    error = r.error;
    render();
    throw new Error(r.error);
  }
  error = "";
  return r.data;
}
async function refreshRemote() {
  if (!state?.paired) return;
  try {
    execs = await call<Exec[]>("executions");
    const me = await call<{ policy: { rules: { allowDesktopApprovals: boolean } } }>("me");
    allowApprovals = me.policy.rules.allowDesktopApprovals;
    approvals = allowApprovals ? await call<Approval[]>("approvals") : [];
  } catch {
    /* erro já exibido */
  }
  render();
}

function render() {
  const root = document.getElementById("app")!;
  const badge = document.getElementById("badge")!;
  root.replaceChildren();
  if (!state) return;
  const s = state;
  badge.textContent = !s.paired ? "Não conectado" : s.paused ? "Pausado" : s.current ? "Agente operando" : s.status?.status === "offline" ? "Sem conexão" : "Conectado";
  badge.className = `badge ${s.current ? "on" : s.paused || s.status?.status === "offline" ? "warn" : s.paired ? "ok" : ""}`;
  if (error) root.append(el("div", { class: "banner", role: "alert" }, error));
  if (s.current)
    root.append(
      el("div", { class: "banner", role: "status" },
        el("strong", {}, "Um agente está operando neste computador: "), `${s.current.agent} · ${s.current.title} · etapa ${s.current.step} (${OPS[s.current.op] ?? s.current.op}) `,
        btn("Pausar execução", () => void call("control", s.current!.executionId, "pause")), " ",
        btn("Pausar tudo", () => void call("setPaused", true), "primary")),
    );

  if (!s.paired) {
    const server = el("input", { id: "server", placeholder: "https://seu-servidor", value: s.server || "" }) as HTMLInputElement;
    const code = el("input", { id: "code", placeholder: "ABCD-2345", autocomplete: "off" }) as HTMLInputElement;
    const name = el("input", { id: "name", placeholder: "Nome deste computador" }) as HTMLInputElement;
    root.append(
      el("section", { class: "wide" }, el("h2", {}, "Conectar ao SEO Master"),
        el("p", { class: "muted" }, "Gere um código em Automação → Aplicações conectadas, no SEO Master. O código vale 10 minutos e só pode ser usado uma vez."),
        el("label", {}, "Endereço do servidor", server), el("label", {}, "Código de pareamento", code), el("label", {}, "Nome do dispositivo", name),
        btn("Conectar", () => void call("pair", server.value, code.value, name.value), "primary")),
    );
  } else {
    root.append(
      el("section", {}, el("h2", {}, "Conexão"),
        el("p", {}, `${s.deviceName} → `, el("code", {}, s.server)),
        el("p", { class: s.tokenStorage.encrypted ? "muted" : "err" }, `Token guardado em: ${s.tokenStorage.kind}${s.tokenStorage.encrypted ? "" : " (o sistema não oferece chaveiro; o arquivo é privado do usuário)"}.`),
        el("div", { class: "row" },
          s.paused ? btn("Retomar", () => void call("setPaused", false), "primary") : btn("Pausar tudo", () => void call("setPaused", true), "primary"),
          btn("Abrir no SEO Master", () => void call("openWeb", "/automacao")),
          btn("Desconectar", () => { if (confirm("Desconectar este computador? O token será apagado e as execuções ativas canceladas.")) void call("logout"); }))),
    );
  }

  root.append(
    el("section", {}, el("h2", {}, "Pastas autorizadas"),
      el("p", { class: "muted" }, "Os agentes só enxergam estas pastas. Somente leitura por padrão."),
      el("ul", {}, ...s.roots.map((r) => el("li", {}, el("div", {}, el("strong", {}, r.label), el("br"), el("code", {}, r.path)),
        el("div", { class: "row" },
          btn(r.access === "readwrite" ? "Leitura e escrita" : "Somente leitura", () => void call("setFolderAccess", r.id, r.access === "readwrite" ? "read" : "readwrite")),
          btn("Remover", () => void call("removeFolder", r.id)))))),
      el("div", { class: "row" }, btn("Adicionar pasta (leitura)", () => void call("addFolder", false)), btn("Adicionar pasta (leitura e escrita)", () => void call("addFolder", true)))),
    el("section", {}, el("h2", {}, "Operações permitidas neste computador"),
      el("ul", {}, ...s.ops.map((o) => {
        const cb = el("input", { type: "checkbox", style: "width:auto" }) as HTMLInputElement;
        cb.checked = o.enabled;
        cb.addEventListener("change", () => void call("toggleOp", o.op, cb.checked));
        return el("li", {}, el("label", { style: "display:flex;gap:8px;margin:0;color:inherit" }, cb, OPS[o.op] ?? o.op));
      })),
      el("p", { class: "muted" }, "Nunca disponível: executar programas, alterar configurações do sistema, publicar, enviar mensagens, pagamentos.")),
  );

  if (s.paired) {
    root.append(
      el("section", {}, el("h2", {}, "Execuções"),
        execs.length ? el("ul", {}, ...execs.slice(0, 15).map((e) => el("li", {},
          el("div", {}, el("strong", {}, e.title), el("br"), el("span", { class: "muted" }, `${e.agentName} · ${STATUS[e.status] ?? e.status} · ${e.stepsDone}/${e.stepsTotal} etapas${e.statusReason ? ` · ${e.statusReason}` : ""}`)),
          el("div", { class: "row" },
            ["queued", "running", "awaiting_approval"].includes(e.status) && btn("Pausar", () => void call("control", e.id, "pause").then(refreshRemote)),
            e.status === "paused" && btn("Retomar", () => void call("control", e.id, "resume").then(refreshRemote)),
            ["planning", "queued", "running", "awaiting_approval", "paused"].includes(e.status) && btn("Cancelar", () => void call("control", e.id, "cancel").then(refreshRemote)))))) : el("p", { class: "muted" }, "Nenhuma execução ainda."),
        btn("Atualizar", () => void refreshRemote())),
      el("section", {}, el("h2", {}, "Aprovações"),
        !allowApprovals ? el("p", { class: "muted" }, "Aprovações pelo aplicativo estão desligadas. Aprove no SEO Master (Automação → Central de aprovações) ou ligue em Configurações.") :
        approvals.length ? el("ul", {}, ...approvals.map((a) => el("li", {},
          el("div", {}, el("strong", {}, `${a.agentName}: ${a.executionTitle}`), el("br"), ...a.steps.map((x) => el("div", {}, `${x.idx + 1}. ${x.opLabel}`)), el("div", { class: "muted" }, `Afeta: ${a.affected.join("; ")}`), el("div", { class: "muted" }, a.consequences.join(" "))),
          el("div", { class: "row" }, btn("Aprovar", () => void call("decide", a.id, "approve").then(refreshRemote), "primary"), btn("Recusar", () => void call("decide", a.id, "reject").then(refreshRemote)), btn("Cancelar execução", () => void call("decide", a.id, "cancel").then(refreshRemote)))))) : el("p", { class: "muted" }, "Nada aguardando.")),
    );
  }
  root.append(el("section", { class: "wide" }, el("h2", {}, "Atividade neste computador"),
    s.recent.length ? el("ul", {}, ...s.recent.slice(0, 20).map((r) => el("li", {}, el("span", {}, r.text), el("span", { class: "muted" }, new Date(r.at).toLocaleTimeString("pt-BR"))))) : el("p", { class: "muted" }, "Nenhuma etapa executada nesta sessão.")));
}

window.sma.onState((s) => {
  const wasPaired = state?.paired;
  state = s;
  if (s.paired && !wasPaired) void refreshRemote();
  render();
});
void call<State>("state").then((s) => {
  state = s;
  render();
  void refreshRemote();
});
setInterval(() => void refreshRemote(), 10_000);
export {};
