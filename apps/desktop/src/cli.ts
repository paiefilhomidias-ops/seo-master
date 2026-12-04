import { realpathSync, statSync } from "node:fs";
import { hostname, platform } from "node:os";
import { basename, resolve } from "node:path";
import { AUTO_OPS, AUTO_STATUS_LABEL } from "@seo-master/contracts";
import { ConfigStore, DESKTOP_OPS, FileTokenStore } from "./core/config";
import { APP_VERSION, Runner, type RunnerEvent } from "./core/runner";

const HELP = `SEO Master Automation ${APP_VERSION} (linha de comando)

  pair <servidor> <código> [--name "Nome"]   Conecta este computador (código gerado em Automação → Aplicações conectadas)
  status                                     Mostra conexão, pastas e operações
  folders list | add <pasta> [--label X] [--write] | remove <id>
                                             Pastas que os agentes podem usar (somente leitura por padrão)
  ops list | disable <op> | enable <op>      Liga/desliga operações neste computador
  run [--once]                               Executa as etapas liberadas (Ctrl+C para parar)
  pause | resume                             Pausar tudo / retomar
  executions                                 Execuções recentes
  stop <execução> | cancel <execução>        Pausa ou cancela uma execução
  approvals | approve <id> | reject <id>     Aprovações (se permitido em Configurações)
  logout                                     Desconecta e apaga o token deste computador

O token fica em ${"<pasta de configuração>"}/token com permissão 0600 (use o aplicativo desktop para guardá-lo no chaveiro do sistema).`;

function flag(args: string[], name: string) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}
function bool(args: string[], name: string) {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
}
const slug = (s: string) => s.normalize("NFD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 30) || "pasta";

export async function main(argv: string[], out: (s: string) => void = (s) => process.stdout.write(`${s}\n`)) {
  const store = new ConfigStore();
  const tokens = new FileTokenStore(store.dir);
  const runner = new Runner(store, tokens);
  const args = [...argv];
  const cmd = args.shift();
  const log = (e: RunnerEvent) => {
    if (e.type === "step") out(`[${e.phase === "start" ? "→" : e.phase === "done" ? "✓" : "✗"}] ${e.work.execution.title} · etapa ${e.work.step.idx + 1} ${e.work.step.op}: ${e.summary}`);
    if (e.type === "control") out(`Execução ${e.control === "pause" ? "pausada" : "cancelada"} no SEO Master.`);
    if (e.type === "status" && (e.status === "offline" || e.status === "unpaired" || e.status === "paused")) out(`Situação: ${e.status}${e.detail ? ` (${e.detail})` : ""}`);
    if (e.type === "error") out(`Erro: ${e.message}`);
  };
  runner.on("event", log);

  switch (cmd) {
    case "pair": {
      const name = flag(args, "--name") ?? hostname();
      const [server, code] = args;
      if (!server || !code) throw new Error("Uso: pair <servidor> <código>");
      const d = await runner.pair(server, code, name, `${platform()}`);
      out(`Conectado como "${d.name}". Adicione pastas com: folders add <pasta>`);
      return;
    }
    case "status": {
      const c = store.load();
      out(c.server ? `Servidor: ${c.server}\nDispositivo: ${c.deviceName} (${c.deviceId})\nToken: ${tokens.kind}` : "Não pareado.");
      out(`Pausado: ${c.paused ? "sim" : "não"}`);
      out(`Pastas:\n${c.roots.map((r) => `  ${r.id}  ${r.label}  ${r.access === "readwrite" ? "leitura e escrita" : "somente leitura"}  ${r.path}`).join("\n") || "  nenhuma"}`);
      out(`Operações ligadas: ${runner.capabilities().join(", ")}`);
      if (c.server) {
        const me = await runner.client().me();
        out(`Autonomia no SEO Master: ${me.policy.autonomy}`);
      }
      return;
    }
    case "folders": {
      const sub = args.shift();
      if (sub === "list" || !sub) return out(store.load().roots.map((r) => `${r.id}\t${r.label}\t${r.access}\t${r.path}`).join("\n") || "Nenhuma pasta autorizada.");
      if (sub === "add") {
        const label = flag(args, "--label");
        const write = bool(args, "--write");
        const p = args[0];
        if (!p) throw new Error("Uso: folders add <pasta> [--label X] [--write]");
        const abs = realpathSync(resolve(p));
        if (!statSync(abs).isDirectory()) throw new Error("Não é uma pasta.");
        if (abs === "/" || abs === realpathSync(process.env.HOME ?? process.env.USERPROFILE ?? "/")) throw new Error("Por segurança, escolha uma subpasta (não a raiz nem a pasta pessoal inteira).");
        const c = store.update((c) => {
          if (c.roots.some((r) => r.path === abs)) throw new Error("Pasta já autorizada.");
          let id = slug(label ?? basename(abs));
          while (c.roots.some((r) => r.id === id)) id = `${id}-${c.roots.length + 1}`;
          c.roots.push({ id, label: (label ?? basename(abs)).slice(0, 80), path: abs, access: write ? "readwrite" : "read" });
        });
        if (c.server) await runner.syncState();
        return out(`Pasta autorizada: ${abs} (${write ? "leitura e escrita" : "somente leitura"}).`);
      }
      if (sub === "remove") {
        const id = args[0];
        const c = store.update((c) => ({ ...c, roots: c.roots.filter((r) => r.id !== id) }));
        if (c.server) await runner.syncState();
        return out(`Pasta ${id} removida.`);
      }
      throw new Error("Uso: folders list | add | remove");
    }
    case "ops": {
      const sub = args.shift();
      const op = args[0] ?? "";
      if (sub === "disable" || sub === "enable") {
        if (!DESKTOP_OPS.includes(op)) throw new Error(`Operação desconhecida. Use: ${DESKTOP_OPS.join(", ")}`);
        const c = store.update((c) => ({ ...c, disabledOps: sub === "disable" ? [...new Set([...c.disabledOps, op])] : c.disabledOps.filter((x) => x !== op) }));
        if (c.server) await runner.syncState();
        return out(`${op} ${sub === "disable" ? "desligada" : "ligada"}.`);
      }
      const off = store.load().disabledOps;
      return out(DESKTOP_OPS.map((o) => `${off.includes(o) ? "[ ]" : "[x]"} ${o}  ${AUTO_OPS[o as keyof typeof AUTO_OPS].label}`).join("\n"));
    }
    case "run": {
      const once = bool(args, "--once");
      if (once) {
        const w = await runner.runOnce(Number(flag(args, "--wait") ?? 0));
        if (!w) out("Nenhuma etapa liberada.");
        return;
      }
      out("Executando etapas liberadas. Ctrl+C para parar.");
      process.on("SIGINT", () => runner.stop());
      runner.start();
      await runner.stopped();
      return;
    }
    case "pause":
    case "resume":
      await runner.setPaused(cmd === "pause");
      return out(cmd === "pause" ? "Tudo pausado neste computador." : "Retomado.");
    case "executions": {
      const list = await runner.client().executions();
      return out(list.map((e) => `${e.id}  ${AUTO_STATUS_LABEL[e.status]}  ${e.stepsDone}/${e.stepsTotal}  ${e.agentName}: ${e.title}`).join("\n") || "Nenhuma execução.");
    }
    case "stop":
    case "cancel":
      await runner.client().control(args[0] ?? "", cmd === "stop" ? "pause" : "cancel");
      return out(cmd === "stop" ? "Execução pausada." : "Execução cancelada.");
    case "approvals": {
      const list = await runner.client().approvals();
      return out(list.map((a) => `${a.id}  ${a.agentName}: ${a.executionTitle}\n${a.steps.map((s) => `   ${s.idx + 1}. ${s.opLabel}`).join("\n")}\n   Afeta: ${a.affected.join("; ")}`).join("\n") || "Nenhuma aprovação pendente.");
    }
    case "approve":
    case "reject":
      await runner.client().decide(args[0] ?? "", cmd);
      return out(cmd === "approve" ? "Aprovado." : "Recusado.");
    case "logout":
      await runner.logout();
      return out("Desconectado. O token foi apagado deste computador.");
    default:
      return out(HELP);
  }
}

if (require.main === module)
  main(process.argv.slice(2)).catch((e) => {
    process.stderr.write(`${(e as Error).message}\n`);
    process.exit(1);
  });
