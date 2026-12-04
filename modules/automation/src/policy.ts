import {
  AUTO_AGENT_TOOLS,
  AUTO_OPS,
  AutoRules,
  DEFAULT_BLOCKED_PATTERNS,
  TEXT_PRODUCERS,
  domainAllowed,
  isAutoOp,
  isBlockedPath,
  type AutoCategory,
  type AutoOp,
  type AutoTarget,
  type Autonomy,
  type DeviceRoot,
  type PlannedStep,
} from "@seo-master/contracts";

/** Etapa já validada, pronta para gravar. */
export type ValidStep = { idx: number; op: AutoOp; target: AutoTarget; category: AutoCategory; params: Record<string, unknown>; why: string; gate: "auto" | "approval" };

export type DeviceView = { id: string; kind: "desktop" | "browser"; capabilities: string[]; roots: DeviceRoot[] } | null;

export type ValidationContext = {
  agentSlug: string;
  autonomy: Autonomy;
  rules: AutoRules;
  desktop: DeviceView;
  browser: DeviceView;
  hasProject: boolean;
};

/**
 * Nível de aprovação de uma operação. A autonomia NUNCA ultrapassa as permissões:
 * - manual: tudo pede aprovação;
 * - supervised: leitura e criação automáticas; o resto pede aprovação; regras só podem endurecer;
 * - limited: só o que o usuário marcou como "auto" roda sozinho;
 * - destrutivas sempre pedem aprovação; "block" recusa a etapa.
 */
export function gateFor(op: AutoOp, autonomy: Autonomy, rules: Pick<AutoRules, "ops">): "auto" | "approval" | "block" {
  const rule = rules.ops[op] ?? "default";
  if (rule === "block") return "block";
  const cat = AUTO_OPS[op].category;
  if (cat === "destructive" || autonomy === "manual") return "approval";
  if (rule === "approval") return "approval";
  if (autonomy === "supervised") return cat === "read" || cat === "create" ? "auto" : "approval";
  return rule === "auto" ? "auto" : "approval";
}

/** Ferramentas efetivas do agente: catálogo do agente ∩ restrição do usuário (nunca mais). */
export function agentTools(slug: string, rules: AutoRules): AutoOp[] {
  const base = AUTO_AGENT_TOOLS[slug] ?? [];
  const cfg = rules.agents[slug];
  if (cfg && cfg.enabled === false) return [];
  const allowed = cfg?.ops ? base.filter((o) => cfg.ops!.includes(o)) : base;
  const apps = cfg?.apps ?? ["desktop", "browser"];
  return allowed.filter((o) => {
    const t = AUTO_OPS[o].target;
    return t === "server" || apps.includes(t);
  });
}

const pathKeys = ["path", "from", "to"] as const;

/** Valida o plano inteiro. Qualquer etapa inválida reprova o plano (nada roda). */
export function validatePlan(steps: PlannedStep[], ctx: ValidationContext): { ok: true; steps: ValidStep[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const out: ValidStep[] = [];
  const tools = new Set(agentTools(ctx.agentSlug, ctx.rules));
  const patterns = [...DEFAULT_BLOCKED_PATTERNS, ...ctx.rules.blockedPatterns];
  if (!steps.length) errors.push("O plano não tem etapas.");
  if (steps.length > ctx.rules.maxSteps) errors.push(`O plano tem ${steps.length} etapas; o limite configurado é ${ctx.rules.maxSteps}.`);

  steps.slice(0, 30).forEach((s, idx) => {
    const n = `Etapa ${idx + 1}`;
    if (!isAutoOp(s.op)) return void errors.push(`${n}: operação "${String(s.op).slice(0, 40)}" não existe no catálogo (bloqueada).`);
    const op = s.op;
    const spec = AUTO_OPS[op];
    if (!tools.has(op)) return void errors.push(`${n}: o agente não tem permissão para "${spec.label}".`);
    const gate = gateFor(op, ctx.autonomy, ctx.rules);
    if (gate === "block") return void errors.push(`${n}: "${spec.label}" está bloqueada nas suas permissões.`);
    const parsed = spec.params.safeParse(s.params);
    if (!parsed.success) return void errors.push(`${n}: parâmetros inválidos (${parsed.error.issues[0]?.message ?? "formato"}).`);
    const p = parsed.data as Record<string, unknown>;

    if (spec.target === "desktop") {
      const dev = ctx.desktop;
      if (!dev) return void errors.push(`${n}: nenhum aplicativo desktop pareado e ativo.`);
      if (!dev.capabilities.includes(op)) return void errors.push(`${n}: o aplicativo desktop desativou "${spec.label}".`);
      const root = dev.roots.find((r) => r.id === p.root);
      if (!root) return void errors.push(`${n}: a pasta "${String(p.root)}" não foi autorizada no aplicativo desktop.`);
      if (spec.category !== "read" && spec.category !== "upload" && root.access !== "readwrite") return void errors.push(`${n}: a pasta "${root.label}" é somente leitura.`);
      for (const k of pathKeys) {
        const v = p[k];
        if (typeof v === "string" && v && v !== "." && isBlockedPath(v, patterns)) return void errors.push(`${n}: o caminho "${v}" está bloqueado (arquivos sensíveis).`);
      }
      if (errors.some((e) => e.startsWith(`${n}:`))) return;
    }
    if (spec.target === "browser") {
      const dev = ctx.browser;
      if (!dev) return void errors.push(`${n}: nenhuma extensão do navegador pareada e ativa.`);
      if (!dev.capabilities.includes(op)) return void errors.push(`${n}: a extensão desativou "${spec.label}".`);
      if (!domainAllowed(String(p.url), ctx.rules.domains)) return void errors.push(`${n}: o endereço ${String(p.url).slice(0, 120)} não está nos domínios permitidos (HTTPS).`);
      if (op === "web.fill_form") {
        const bad = (p.fields as { selector: string }[]).find((f) => /password|passwd|senha|card|cartao|cvv|cvc|token|secret|captcha|otp/i.test(f.selector));
        if (bad) return void errors.push(`${n}: campo "${bad.selector}" parece sensível (senha, cartão, token ou captcha) e não pode ser preenchido.`);
      }
    }
    if ((op === "project.save_note" || op === "fs.upload_to_project") && !ctx.hasProject) return void errors.push(`${n}: escolha um projeto para salvar resultados.`);

    // Referências a resultados anteriores: só etapas anteriores que produzem texto.
    const refs = [...(typeof p.fromStep === "number" ? [p.fromStep] : []), ...((p.fromSteps as number[] | undefined) ?? [])];
    for (const r of refs) {
      const prev = out[r];
      if (r >= idx || !prev || !TEXT_PRODUCERS.includes(prev.op)) return void errors.push(`${n}: referência inválida à etapa ${r + 1} (precisa ser anterior e produzir texto).`);
    }
    if ((op === "fs.write_new" || op === "fs.overwrite" || op === "project.save_note") && p.content === undefined && p.fromStep === undefined) return void errors.push(`${n}: informe o conteúdo ou a etapa de origem.`);
    out.push({ idx, op, target: spec.target, category: spec.category, params: p, why: s.why.slice(0, 500), gate });
  });
  return errors.length ? { ok: false, errors } : { ok: true, steps: out };
}

/** Arquivos, pastas e páginas afetados por uma etapa (para a central de aprovações). */
export function affectedOf(op: string, params: Record<string, unknown>, roots: DeviceRoot[] = []): string[] {
  const root = roots.find((r) => r.id === params.root);
  const where = (p: unknown) => `${root?.label ?? String(params.root ?? "")}/${String(p ?? "").replace(/^\.?\/?/, "")}`;
  if (op.startsWith("fs.")) {
    if (params.from) return [`${where(params.from)} → ${where(params.to)}`];
    return [where(params.path)];
  }
  if (op.startsWith("web.")) return [String(params.url)];
  if (op === "project.save_note") return [`Projeto: ${String(params.title)}.md`];
  return [];
}

/** Consequência esperada, em linguagem simples. */
export function consequenceOf(op: string): string {
  switch (op) {
    case "fs.list":
      return "Lê a lista de arquivos da pasta; nada é alterado.";
    case "fs.read_text":
      return "Lê o conteúdo do arquivo; nada é alterado.";
    case "fs.mkdir":
      return "Cria uma pasta nova (se já existir, nada muda).";
    case "fs.write_new":
      return "Cria um arquivo novo; falha se já existir um arquivo com esse nome.";
    case "fs.copy":
      return "Cria uma cópia; não sobrescreve arquivos existentes.";
    case "fs.move":
      return "Muda o arquivo de lugar ou de nome; não sobrescreve o destino.";
    case "fs.upload_to_project":
      return "Envia uma cópia do arquivo para o projeto no SEO Master.";
    case "fs.overwrite":
      return "Substitui o conteúdo do arquivo. Uma cópia de segurança é guardada na lixeira do aplicativo.";
    case "fs.delete":
      return "Remove o arquivo ou a pasta do lugar original e guarda na lixeira do aplicativo (pode ser restaurado manualmente).";
    case "web.read_page":
    case "web.extract":
      return "Abre a página e lê o conteúdo público; nada é enviado.";
    case "web.fill_form":
      return "Preenche os campos indicados na página. O formulário NÃO é enviado: você revisa e envia se quiser.";
    case "project.save_note":
      return "Cria um documento Markdown no projeto.";
    case "agent.summarize":
      return "A IA organiza os resultados anteriores (consome créditos).";
    default:
      return "";
  }
}
