import { z } from "zod";

/* ---------------- Desktop Automation (Bloco 24) ----------------
 * Catálogo FECHADO de operações. Um agente só pede operações desta lista; o servidor valida cada
 * etapa (agente, permissões, dispositivo, pastas, domínios, limites) e o dispositivo valida de novo
 * antes de executar. Publicar, enviar mensagens, mudar configurações e operações financeiras não
 * existem como operação: ficam bloqueadas por construção.
 */

export const AUTO_CATEGORIES = ["read", "create", "modify", "upload", "destructive"] as const;
export type AutoCategory = (typeof AUTO_CATEGORIES)[number];
export const AUTO_CATEGORY_LABEL: Record<AutoCategory, string> = {
  read: "Leitura",
  create: "Criação",
  modify: "Alteração",
  upload: "Envio ao projeto",
  destructive: "Destrutiva",
};

/** Operações sempre bloqueadas (não implementadas de propósito), mostradas nas permissões. */
export const AUTO_BLOCKED = [
  { key: "publish", label: "Publicar conteúdo", reason: "Nenhuma integração de publicação está ativa; o agente não publica em sites ou redes." },
  { key: "send_message", label: "Enviar mensagens externas", reason: "E-mails, mensagens e formulários enviados exigem ação humana; o agente só preenche e nunca envia." },
  { key: "settings", label: "Alterar configurações do sistema ou de aplicativos", reason: "Fora do escopo do aplicativo desktop." },
  { key: "financial", label: "Operações financeiras", reason: "Pagamentos, compras e transferências nunca são executados por agentes." },
  { key: "credentials", label: "Senhas, captchas e áreas restritas", reason: "O agente não lê nem preenche senhas, não resolve captchas e não contorna login ou bloqueios de sites." },
  { key: "shell", label: "Executar programas ou comandos", reason: "O aplicativo não executa comandos, scripts ou programas no computador." },
] as const;

export const AUTO_TARGETS = ["desktop", "browser", "server"] as const;
export type AutoTarget = (typeof AUTO_TARGETS)[number];
export const AUTO_TARGET_LABEL: Record<AutoTarget, string> = { desktop: "Aplicativo desktop", browser: "Extensão do navegador", server: "SEO Master" };

const relPath = z
  .string()
  .min(1)
  .max(300)
  .refine((p) => !p.includes("\0"), "Caminho inválido.")
  .refine((p) => !/^([a-zA-Z]:|[\\/]|~)/.test(p), "Use um caminho relativo à pasta autorizada.")
  .refine((p) => !p.split(/[\\/]+/).some((s) => s === ".."), "O caminho não pode sair da pasta autorizada.");
const optRelPath = z.union([relPath, z.literal(""), z.literal(".")]).default("");
const rootId = z.string().min(1).max(40);
const text = z.string().max(200_000);
const fromStep = z.number().int().min(0).max(60);
const url = z.string().url().max(2_000);
const selector = z.string().min(1).max(200);

export const AUTO_OPS = {
  "fs.list": { target: "desktop", category: "read", label: "Listar pasta", params: z.object({ root: rootId, path: optRelPath }) },
  "fs.read_text": { target: "desktop", category: "read", label: "Ler arquivo de texto", params: z.object({ root: rootId, path: relPath }) },
  "fs.mkdir": { target: "desktop", category: "create", label: "Criar pasta", params: z.object({ root: rootId, path: relPath }) },
  "fs.write_new": { target: "desktop", category: "create", label: "Criar arquivo novo", params: z.object({ root: rootId, path: relPath, content: text.optional(), fromStep: fromStep.optional() }) },
  "fs.copy": { target: "desktop", category: "create", label: "Copiar arquivo (sem sobrescrever)", params: z.object({ root: rootId, from: relPath, to: relPath }) },
  "fs.move": { target: "desktop", category: "modify", label: "Mover ou renomear", params: z.object({ root: rootId, from: relPath, to: relPath }) },
  "fs.upload_to_project": { target: "desktop", category: "upload", label: "Enviar arquivo ao projeto", params: z.object({ root: rootId, path: relPath }) },
  "fs.overwrite": { target: "desktop", category: "destructive", label: "Sobrescrever arquivo (com cópia de segurança)", params: z.object({ root: rootId, path: relPath, content: text.optional(), fromStep: fromStep.optional() }) },
  "fs.delete": { target: "desktop", category: "destructive", label: "Excluir (mover para a lixeira do aplicativo)", params: z.object({ root: rootId, path: relPath }) },
  "web.read_page": { target: "browser", category: "read", label: "Ler página pública", params: z.object({ url }) },
  "web.extract": { target: "browser", category: "read", label: "Extrair informações da página", params: z.object({ url, selectors: z.array(selector).min(1).max(10) }) },
  "web.fill_form": {
    target: "browser",
    category: "modify",
    label: "Preencher formulário (sem enviar)",
    params: z.object({ url, fields: z.array(z.object({ selector, value: z.string().max(5_000) })).min(1).max(30) }),
  },
  "project.save_note": { target: "server", category: "create", label: "Salvar documento no projeto", params: z.object({ title: z.string().min(1).max(120), content: text.optional(), fromStep: fromStep.optional() }) },
  "agent.summarize": { target: "server", category: "create", label: "Resumir ou organizar resultados (IA)", params: z.object({ fromSteps: z.array(fromStep).min(1).max(10), instructions: z.string().min(1).max(2_000) }) },
} as const satisfies Record<string, { target: AutoTarget; category: AutoCategory; label: string; params: z.ZodType }>;

export type AutoOp = keyof typeof AUTO_OPS;
export const AUTO_OP_KEYS = Object.keys(AUTO_OPS) as AutoOp[];
export const isAutoOp = (s: string): s is AutoOp => Object.hasOwn(AUTO_OPS, s);
/** Operações que produzem texto reaproveitável por `fromStep`. */
export const TEXT_PRODUCERS: AutoOp[] = ["fs.read_text", "fs.list", "web.read_page", "web.extract", "agent.summarize"];

/** Ferramentas que cada agente pode pedir (o agente nunca recebe mais do que isto). */
export const AUTO_AGENT_TOOLS: Record<string, AutoOp[]> = {
  sigma: [...AUTO_OP_KEYS],
  "script-agent": ["fs.list", "fs.read_text", "fs.mkdir", "fs.write_new", "fs.copy", "fs.move", "fs.overwrite", "project.save_note", "agent.summarize", "fs.upload_to_project"],
  "seo-agent": ["fs.list", "fs.read_text", "fs.write_new", "web.read_page", "web.extract", "web.fill_form", "project.save_note", "agent.summarize"],
  "thumbnail-architect": ["fs.list", "fs.mkdir", "fs.copy", "fs.move", "fs.delete", "fs.upload_to_project"],
  "shorts-architect": ["fs.list", "fs.mkdir", "fs.copy", "fs.move", "fs.write_new", "fs.upload_to_project"],
  "research-agent": ["web.read_page", "web.extract", "fs.write_new", "fs.mkdir", "project.save_note", "agent.summarize"],
};
export const AUTO_AGENTS = Object.keys(AUTO_AGENT_TOOLS);

export const AUTO_AUTONOMY = ["manual", "supervised", "limited"] as const;
export type Autonomy = (typeof AUTO_AUTONOMY)[number];
export const AUTO_AUTONOMY_LABEL: Record<Autonomy, { label: string; description: string }> = {
  manual: { label: "Manual", description: "Toda etapa precisa da sua aprovação antes de rodar." },
  supervised: { label: "Supervisionado", description: "Leitura e criação rodam sozinhas; alterações, envios e operações destrutivas pedem aprovação." },
  limited: { label: "Autonomia limitada", description: "Só as operações que você marcou como automáticas rodam sozinhas; operações destrutivas sempre pedem aprovação." },
};

export const OpRule = z.enum(["default", "auto", "approval", "block"]);
export type OpRule = z.infer<typeof OpRule>;

/** Padrões sempre bloqueados no servidor e no dispositivo (segredos, chaves, pastas de sistema). */
export const DEFAULT_BLOCKED_PATTERNS = [".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "*.kdbx", "id_rsa*", "id_ed25519*", ".ssh/**", ".gnupg/**", ".aws/**", ".git/**", "**/credentials*", "**/*secret*", "**/*password*", "**/wallet*"];

const host = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(localhost|127\.0\.0\.1|([a-z0-9-]+\.)+[a-z]{2,})$/, "Informe um domínio (ex.: exemplo.com).");

export const AutoRules = z.object({
  /** Regra por operação (além do nível de autonomia; nunca afrouxa operações destrutivas). */
  ops: z.record(z.string(), OpRule).default({}),
  /** Por agente: habilitado, operações permitidas (subconjunto das ferramentas dele) e ambientes. */
  agents: z.record(z.string(), z.object({ enabled: z.boolean().default(true), ops: z.array(z.string()).optional(), apps: z.array(z.enum(["desktop", "browser"])).default(["desktop", "browser"]) })).default({}),
  /** Domínios em que a extensão pode operar (vazio = nenhum). */
  domains: z.array(host).max(50).default([]),
  /** Padrões extras bloqueados (somam-se aos padrões fixos). */
  blockedPatterns: z.array(z.string().min(1).max(100)).max(50).default([]),
  maxSteps: z.number().int().min(1).max(30).default(20),
  maxExecutionsPerHour: z.number().int().min(1).max(60).default(20),
  /** Permite aprovar pelo aplicativo desktop (a extensão nunca aprova). */
  allowDesktopApprovals: z.boolean().default(false),
});
export type AutoRules = z.infer<typeof AutoRules>;

export const AutoPolicyDTO = z.object({ autonomy: z.enum(AUTO_AUTONOMY), rules: AutoRules });
export type AutoPolicyDTO = z.infer<typeof AutoPolicyDTO>;
/** Alteração parcial: só as chaves enviadas mudam (sem defaults aqui; o servidor mescla e valida com AutoRules). */
export const UpdateAutoPolicy = z.object({ autonomy: z.enum(AUTO_AUTONOMY).optional(), rules: z.record(z.string(), z.unknown()).optional() });
export type UpdateAutoPolicy = { autonomy?: Autonomy; rules?: Partial<AutoRules> };

/* ---------------- Dispositivos ---------------- */

export const DeviceRoot = z.object({ id: rootId, label: z.string().min(1).max(80), path: z.string().max(500), access: z.enum(["read", "readwrite"]) });
export type DeviceRoot = z.infer<typeof DeviceRoot>;

export const PairDeviceInput = z.object({
  code: z.string().min(8).max(12),
  kind: z.enum(["desktop", "browser"]),
  name: z.string().trim().min(1).max(80),
  platform: z.string().max(60).default(""),
  appVersion: z.string().max(30).default(""),
  capabilities: z.array(z.string()).max(30).default([]),
});
export type PairDeviceInput = z.infer<typeof PairDeviceInput>;

export const DeviceStateInput = z.object({
  roots: z.array(DeviceRoot).max(20).optional(),
  capabilities: z.array(z.string()).max(30).optional(),
  paused: z.boolean().optional(),
  appVersion: z.string().max(30).optional(),
});
export type DeviceStateInput = z.infer<typeof DeviceStateInput>;

export type AutoDeviceDTO = {
  id: string;
  kind: "desktop" | "browser";
  name: string;
  platform: string;
  appVersion: string;
  tokenPrefix: string;
  capabilities: string[];
  roots: DeviceRoot[];
  paused: boolean;
  online: boolean;
  lastSeenAt: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
};

/* ---------------- Execuções ---------------- */

export const AUTO_STATUSES = ["planning", "queued", "awaiting_approval", "running", "paused", "completed", "failed", "cancelled"] as const;
export type AutoStatus = (typeof AUTO_STATUSES)[number];
export const AUTO_STATUS_LABEL: Record<AutoStatus, string> = {
  planning: "Aguardando (planejando)",
  queued: "Aguardando",
  awaiting_approval: "Aguardando aprovação",
  running: "Em execução",
  paused: "Pausado",
  completed: "Concluído",
  failed: "Falhou",
  cancelled: "Cancelado",
};
export const AUTO_ACTIVE: AutoStatus[] = ["planning", "queued", "awaiting_approval", "running", "paused"];

export const CreateAutoExecution = z.object({
  agentSlug: z.string().min(1).max(80),
  request: z.string().trim().min(3).max(4_000),
  projectId: z.string().uuid().nullable().default(null),
  taskId: z.string().uuid().nullable().default(null),
  completeTask: z.boolean().default(false),
  desktopDeviceId: z.string().uuid().nullable().default(null),
  browserDeviceId: z.string().uuid().nullable().default(null),
  idempotencyKey: z.string().min(8).max(80),
});
export type CreateAutoExecution = z.infer<typeof CreateAutoExecution>;

export const RunAutomationInput = z.object({
  projectId: z.string().uuid().nullable().optional(),
  taskId: z.string().uuid().nullable().default(null),
  completeTask: z.boolean().default(false),
  desktopDeviceId: z.string().uuid().nullable().default(null),
  browserDeviceId: z.string().uuid().nullable().default(null),
  idempotencyKey: z.string().min(8).max(80),
});
export type RunAutomationInput = z.infer<typeof RunAutomationInput>;

/** Etapa proposta pelo agente (antes da validação). */
export const PlannedStep = z.object({ op: z.string(), params: z.record(z.string(), z.unknown()), why: z.string().max(500).default("") });
export type PlannedStep = z.infer<typeof PlannedStep>;

export type AutoStepDTO = {
  id: string;
  idx: number;
  op: string;
  opLabel: string;
  target: AutoTarget;
  category: AutoCategory;
  params: Record<string, unknown>;
  why: string;
  gate: "auto" | "approval";
  approved: boolean;
  status: "pending" | "running" | "done" | "failed" | "skipped" | "cancelled";
  attempts: number;
  /** Resumo do resultado (texto completo só em `preview`, truncado). */
  resultSummary: string | null;
  preview: string | null;
  fileId: string | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
};

export type AutoExecutionDTO = {
  id: string;
  agentSlug: string;
  agentName: string;
  title: string;
  request: string;
  apps: AutoTarget[];
  status: AutoStatus;
  statusReason: string | null;
  autonomy: Autonomy;
  permissions: string[];
  summary: string;
  error: string | null;
  projectId: string | null;
  projectName: string | null;
  taskId: string | null;
  taskTitle: string | null;
  automationId: string | null;
  completeTask: boolean;
  desktopDevice: { id: string; name: string } | null;
  browserDevice: { id: string; name: string } | null;
  stepsDone: number;
  stepsTotal: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  steps?: AutoStepDTO[];
  approvals?: AutoApprovalDTO[];
  producedFiles?: { id: string; name: string }[];
};

export type AutoApprovalDTO = {
  id: string;
  executionId: string;
  executionTitle: string;
  agentSlug: string;
  agentName: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  steps: { id: string; idx: number; op: string; opLabel: string; target: AutoTarget; category: AutoCategory; params: Record<string, unknown>; why: string }[];
  /** Arquivos, pastas e páginas afetados (derivados dos parâmetros). */
  affected: string[];
  consequences: string[];
  decidedVia: string | null;
  decidedAt: string | null;
  note: string | null;
  createdAt: string;
};
export const ApprovalDecision = z.object({ decision: z.enum(["approve", "reject", "cancel"]), note: z.string().max(500).default("") });
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

export type AutoAutomationDTO = { id: string; name: string; description: string; agentSlug: string; agentName: string; steps: PlannedStep[]; projectId: string | null; lastRunAt: string | null; createdAt: string };
export const SaveAutomationInput = z.object({ name: z.string().trim().min(1).max(80), description: z.string().max(500).default("") });

export type AutoAuditDTO = { id: string; executionId: string | null; deviceId: string | null; agentSlug: string | null; actor: "user" | "agent" | "device" | "system"; action: string; detail: string; createdAt: string };

export type AutoAgentDTO = { slug: string; name: string; available: boolean; reason: string | null; tools: AutoOp[]; enabled: boolean };

export type AutoCatalogDTO = {
  ops: { key: AutoOp; label: string; target: AutoTarget; category: AutoCategory }[];
  blocked: { key: string; label: string; reason: string }[];
  agents: AutoAgentDTO[];
  defaultBlockedPatterns: string[];
  aiConfigured: boolean;
};

export type AutoOverviewDTO = {
  devices: { desktop: number; browser: number; online: number };
  active: number;
  awaitingApproval: number;
  completed7d: number;
  failed7d: number;
  autonomy: Autonomy;
  recent: AutoExecutionDTO[];
};

/** O que o dispositivo recebe para executar uma etapa. */
export type DeviceWorkDTO = {
  step: { id: string; claimId: string; idx: number; op: AutoOp; params: Record<string, unknown>; why: string };
  execution: { id: string; title: string; agentName: string };
  leaseSeconds: number;
};
export const DeviceStepResult = z.object({
  claimId: z.string().min(8).max(80),
  ok: z.boolean(),
  /** Texto produzido (lido do arquivo ou da página): dado NÃO confiável. */
  text: z.string().max(1_000_000).optional(),
  summary: z.string().max(1_000).default(""),
  data: z.record(z.string(), z.unknown()).default({}),
  error: z.string().max(1_000).optional(),
});
export type DeviceStepResult = z.infer<typeof DeviceStepResult>;
export type DeviceControl = { control: "continue" | "pause" | "cancel"; accepted: boolean };

/* ---------------- Utilidades compartilhadas (servidor, desktop e extensão) ---------------- */

/** Converte um padrão simples (`*`, `**`, `?`) em expressão regular aplicada ao caminho relativo. */
export function globToRegExp(glob: string) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
        if (glob[i + 1] === "/") i++;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
}
/** Caminho bloqueado se QUALQUER segmento ou o caminho inteiro casar com um padrão. */
export function isBlockedPath(rel: string, patterns: readonly string[]) {
  const norm = rel.replace(/\\/g, "/").replace(/^\.\/+/, "");
  const parts = norm.split("/").filter(Boolean);
  const regs = patterns.map(globToRegExp);
  for (let i = 0; i < parts.length; i++) {
    const tail = parts.slice(i).join("/");
    const seg = parts[i]!;
    const prefix = parts.slice(0, i + 1).join("/");
    if (regs.some((r) => r.test(seg) || r.test(tail) || r.test(prefix) || r.test(`${prefix}/`) || r.test(`${seg}/`))) return true;
  }
  return false;
}
/** Domínio permitido (igual ou subdomínio de um item da lista). */
export function domainAllowed(href: string, domains: readonly string[]) {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return false;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return false;
  if (u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  return domains.some((d) => h === d || h.endsWith(`.${d}`));
}
