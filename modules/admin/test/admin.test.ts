import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { CreditService } from "@seo-master/billing";
import { adminAudit, agentRuns, asSystem, createDb, creditHolds, mktAdmins, projects, usageEvents, users, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { PlatformSettings } from "@seo-master/contracts";
import { PlatformAdmins, type VerifiedAdmin } from "@seo-master/module-marketing";
import { PlansService, StripeGateway } from "@seo-master/module-plans";
import {
  AdminAuditLog, AdminError, AdminService, Incidents, IntegrationMonitor, PlatformPolicy, Recovery, SecurityLog, SettingsService, SuspensionCache, criticalChanges, mask, redactText, sanitize,
} from "../src";

let h: DbHandle;
let manusProbes = 0;
let dir: string;
let admins: PlatformAdmins;
let audit: AdminAuditLog;
let incidents: Incidents;
let settings: SettingsService;
let suspensions: SuspensionCache;
let security: SecurityLog;
let policy: PlatformPolicy;
let recovery: Recovery;
let svc: AdminService;
let credits: CreditService;
const notified: string[] = [];

const OWNER = randomUUID();
const OWNER_EMAIL = `owner-${OWNER.slice(0, 6)}@t.dev`;

async function makeUser(name = "u") {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${userId.slice(0, 8)}@t.dev`, name }));
  const workspaceId = await asSystem(h.db, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name: `WS ${name}`, createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  return { userId, workspaceId, email: `${userId.slice(0, 8)}@t.dev` };
}
const as = (userId: string, perm?: Parameters<AdminService["require"]>[1]) => svc.require(userId, perm);

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
  dir = mkdtempSync(join(tmpdir(), "admin-test-"));
  await asSystem(h.db, async (tx) => {
    await tx.insert(users).values({ id: OWNER, email: OWNER_EMAIL, name: "Proprietário" });
    const [ws] = await tx.insert(workspaces).values({ name: "WS dono", createdBy: OWNER }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId: OWNER, role: "owner" });
  });
  audit = new AdminAuditLog(h.db);
  incidents = new Incidents(h.db);
  settings = new SettingsService(h.db, { maxUploadMb: 25 });
  await settings.load();
  suspensions = new SuspensionCache(h.db);
  security = new SecurityLog(h.db, incidents, () => settings.current.notifications.unauthorizedAlertThreshold);
  incidents.setNotifier(async (n) => void notified.push(n.title), () => true);
  policy = new PlatformPolicy({ db: h.db, settings, suspensions, security, ownerUserId: OWNER });
  admins = new PlatformAdmins(h.db, [OWNER_EMAIL], OWNER);
  admins.setAuditHook((e) => audit.append({ ...e, actorLabel: e.actorUserId && e.actorLabel === e.actorUserId ? undefined : e.actorLabel }));
  await admins.sync();
  credits = new CreditService(h.db, { ownerUserId: OWNER });
  const plans = new PlansService({ db: h.db, credits, stripe: new StripeGateway({ appUrl: "https://app.test" }) });
  recovery = new Recovery({ db: h.db, dataDir: dir, audit, incidents, settings, expireHolds: () => credits.expireHolds(), dump: h.dump, bootAt: new Date() });
  manusProbes = 0;
  const integrations = new IntegrationMonitor(h.db, {
    anthropic: { configured: true, secret: "sk-ant-api03-SECRETSECRETSECRET-abcd", probe: async () => { throw new Error("HTTP 401 (credencial recusada) key=sk-ant-api03-SECRETSECRETSECRET-abcd"); } }, // qa-allow: chave fictícia para testar a ocultação
    gemini: { configured: false },
    manus: { configured: true, secret: "manus-key-0000-wxyz", probe: async () => { manusProbes++; return { detail: "Chave aceita pela API Manus v2 (task.list)." }; } },
    storage: { configured: true, probe: async () => ({ detail: "ok" }) },
  }, incidents, undefined, { disabled: () => new Set(settings.current.integrations.disabled), isModelAvailable: (m) => m.startsWith("manus") });
  svc = new AdminService({ db: h.db, admins, audit, incidents, security, settings, suspensions, integrations, recovery, plans, ownerUserId: OWNER, startedAt: new Date() });
});
afterAll(async () => {
  await h.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("Admin Panel", () => {
  let owner: VerifiedAdmin;
  const staff: Record<"admin" | "operator" | "analyst", { userId: string; email: string }> = {} as never;

  test("níveis: promoção só pelo servidor; permissões verificadas no backend", async () => {
    owner = await as(OWNER);
    expect(owner).toMatchObject({ role: "owner", principal: true });
    for (const role of ["admin", "operator", "analyst"] as const) {
      const u = await makeUser(role);
      staff[role] = u;
      // Não existe método para promover pela API/interface; só a linha de comando do servidor.
      expect((admins as unknown as Record<string, unknown>).grant).toBeUndefined();
      await expect(admins.updateAccess(owner, u.userId, role, {}, "")).rejects.toThrow(/não é administradora/);
      await admins.grantFromServer(u.email, role);
    }
    // Analista: sem permissões por padrão.
    await expect(as(staff.analyst.userId, "users")).rejects.toBeInstanceOf(AdminError);
    // Operador: usuários e recuperação, sem finanças nem configurações.
    await as(staff.operator.userId, "users_manage");
    await as(staff.operator.userId, "recovery");
    await expect(as(staff.operator.userId, "financial")).rejects.toThrow(/permissão/);
    await expect(as(staff.operator.userId, "settings")).rejects.toThrow(/permissão/);
    // Administrador: tudo, menos gerenciar administradores.
    const adm = await as(staff.admin.userId, "settings");
    await expect(admins.updateAccess(adm, staff.analyst.userId, "operator", {}, "")).rejects.toThrow(/proprietário/);
    // Dono altera o nível de quem já é administrador; nunca o próprio.
    await admins.updateAccess(owner, staff.analyst.userId, "analyst", { users: true }, "suporte de leitura");
    await as(staff.analyst.userId, "users");
    await expect(admins.updateAccess(owner, OWNER, "admin", {}, "")).rejects.toThrow(/próprio/);
    // Conta comum continua sem acesso.
    const common = await makeUser("comum");
    await expect(as(common.userId)).rejects.toThrow(/exclusiva/);
    const log = await audit.list({ source: "admin" });
    expect(log.some((l) => l.action === "admin.grant" && l.actor.includes("linha de comando"))).toBe(true);
    expect(log.some((l) => l.action === "admin.update_access" && l.actor.includes("Proprietário"))).toBe(true);
  });

  test("auditoria: somente inclusão, encadeada por hash, sem segredos", async () => {
    await audit.append({ actorUserId: OWNER, action: "test.secret", summary: "chave sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV usada", before: { apiKey: "sk-live-123", nested: { token: "abc", ok: 1 } }, after: { password: "x" } }); // qa-allow: chave fictícia para testar a ocultação
    const [row] = await asSystem(h.db, (tx) => tx.select().from(adminAudit).where(eq(adminAudit.action, "test.secret")));
    expect(JSON.stringify(row)).not.toMatch(/sk-ant-api03-ABCDEF|sk-live-123|"abc"|"x"/);
    expect((row!.before as { nested: { ok: number } }).nested.ok).toBe(1);
    expect((await audit.verify()).ok).toBe(true);
    // O banco recusa alteração e remoção, mesmo pelo sistema.
    await expect(asSystem(h.db, (tx) => tx.execute(sql`update admin_audit set summary = 'forjado' where action = 'test.secret'`))).rejects.toThrow();
    await expect(asSystem(h.db, (tx) => tx.execute(sql`delete from admin_audit`))).rejects.toThrow();
    // Inclusão forjada fora do servidor quebra a cadeia e é detectada.
    await asSystem(h.db, (tx) => tx.insert(adminAudit).values({ actorUserId: null, actorLabel: "intruso", action: "forged", summary: "x", prevHash: "f".repeat(64), hash: "0".repeat(64) }));
    const v = await audit.verify();
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/Elo anterior/);
    // A recuperação acusa a quebra como incidente crítico.
    const r = await recovery.run("manual", OWNER);
    expect(r!.results.find((s) => s.step === "audit_chain")!.ok).toBe(false);
    expect((await incidents.list()).some((i) => i.code === "audit_chain_broken" && i.severity === "critical")).toBe(true);
  });

  test("higienização e máscara de segredos", () => {
    expect(redactText("Bearer abc.def.ghi e AIzaSyA1234567890123456789012345678901 e 123456789:AAAbbbCCCdddEEEfffGGGhhhIIIjjjKKKlll")).not.toMatch(/abc\.def|AIzaSy|AAAbbb/);
    expect(sanitize({ secretKey: "s", list: [{ token: "t" }], name: "ok" })).toEqual({ secretKey: "[removido]", list: [{ token: "[removido]" }], name: "ok" });
    expect(mask("sk-ant-api03-abcdWXYZ")).toBe("••••WXYZ");
    expect(mask(null)).toBeNull();
  });

  test("usuários: só contagens (sem conteúdo privado) e consulta auditada", async () => {
    const u = await makeUser("Cliente Privado");
    await asSystem(h.db, (tx) => tx.insert(projects).values({ workspaceId: u.workspaceId, name: "Projeto Secreto Do Cliente", createdBy: u.userId } as never));
    const op = await as(staff.operator.userId, "users");
    const list = await svc.users(op, { q: u.email, status: "all", page: 1, pageSize: 25 });
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ status: "inactive", adminRole: null, exempt: false });
    const d = await svc.user(op, u.userId);
    expect(d.counts.projects).toBe(1);
    expect(JSON.stringify(d)).not.toContain("Projeto Secreto");
    expect((await audit.list({ targetId: u.userId })).some((l) => l.action === "user.view")).toBe(true);
    const ownerRow = (await svc.users(op, { q: OWNER_EMAIL, status: "all", page: 1, pageSize: 25 })).items[0]!;
    expect(ownerRow).toMatchObject({ exempt: true, adminRole: "owner" });
  });

  test("suspensão: regras de nível, confirmação, política e reativação auditada", async () => {
    const u = await makeUser("alvo");
    const op = await as(staff.operator.userId, "users_manage");
    await expect(svc.suspend(op, op.userId, { reason: "teste" })).rejects.toThrow(/própria/);
    await expect(svc.suspend(op, OWNER, { reason: "teste" })).rejects.toThrow(/proprietário/);
    await expect(svc.suspend(op, staff.admin.userId, { reason: "teste" })).rejects.toThrow(/inferior/);
    await expect(svc.suspend(op, u.userId, { reason: "" })).rejects.toThrow(/motivo/);
    await svc.suspend(op, u.userId, { reason: "abuso de recursos" });
    expect(policy.check({ userId: u.userId, method: "GET", path: "/workspace/projects" })).toMatchObject({ status: 403, code: "account_suspended" });
    await expect(svc.suspend(op, u.userId, { reason: "de novo" })).rejects.toThrow(/já está suspensa/);
    await svc.reactivate(op, u.userId, { reason: "resolvido" });
    expect(policy.check({ userId: u.userId, method: "GET", path: "/workspace/projects" })).toBeNull();
    const hist = (await svc.user(op, u.userId)).history.map((x) => x.action);
    expect(hist).toEqual(expect.arrayContaining(["user.suspend", "user.reactivate"]));
  });

  test("configurações: confirmação nas críticas, versões e reversão", async () => {
    const adm = await as(staff.admin.userId, "settings");
    const cur = settings.current;
    const next = PlatformSettings.parse({ ...cur, maintenance: { enabled: true, message: "Atualização às 22h" }, modules: { disabled: ["spyseo"] } });
    expect(criticalChanges(cur, next).length).toBe(2);
    await expect(svc.updateSettings(adm, { settings: next, reason: "janela", confirm: false })).rejects.toMatchObject({ code: "confirmation_required" });
    await expect(svc.updateSettings(adm, { settings: { ...next, usage: { maxUploadMb: 500 } }, reason: "x", confirm: true })).rejects.toThrow(/limite técnico/);
    await expect(svc.updateSettings(adm, { settings: next, reason: "", confirm: true })).rejects.toThrow(/motivo/);
    const r = await svc.updateSettings(adm, { settings: next, reason: "janela de manutenção", confirm: true });
    expect(r.version).toBeGreaterThan(1);
    // Política: manutenção e módulo desativado valem no servidor.
    const common = await makeUser("c2");
    expect(policy.check({ userId: common.userId, method: "GET", path: "/ideas" })).toMatchObject({ status: 503, code: "maintenance" });
    expect(policy.check({ userId: common.userId, method: "GET", path: "/session" })).toBeNull();
    const versions = await settings.versions();
    const restored = await svc.restoreSettings(adm, versions.at(-1)!.version, { reason: "fim da manutenção", confirm: true });
    expect(settings.current.maintenance.enabled).toBe(false);
    expect((await settings.versions())[0]).toMatchObject({ version: restored.version, restoredFrom: versions.at(-1)!.version });
    const log = await audit.list({ source: "admin", action: "settings" });
    expect(log[0]!.before).toBeTruthy();
    expect(log[0]!.after).toBeTruthy();
  });

  test("módulos e agentes desativados; proprietário nunca é bloqueado", async () => {
    const adm = await as(staff.admin.userId, "agents");
    await expect(svc.setAgentEnabled(adm, "sigma", { enabled: false, reason: "x", confirm: true })).rejects.toThrow(/Sigma/);
    await expect(svc.setAgentEnabled(adm, "script-writer-x", { enabled: false, reason: "x", confirm: true })).rejects.toThrow(/não encontrado/);
    const slug = (await svc.agents(adm)).agents.find((a) => a.origin === "marketplace")!.slug;
    await expect(svc.setAgentEnabled(adm, slug, { enabled: false, reason: "custo alto", confirm: false })).rejects.toMatchObject({ code: "confirmation_required" });
    await svc.setAgentEnabled(adm, slug, { enabled: false, reason: "custo alto", confirm: true });
    const common = await makeUser("c3");
    expect(policy.check({ userId: common.userId, method: "POST", path: `/agents/catalog/${slug}/hire` })).toMatchObject({ code: "agent_disabled" });
    expect(policy.agentBlocked(common.userId, slug, "marketplace")).toMatch(/desativado/);
    expect(policy.agentBlocked(OWNER, slug, "marketplace")).toBeNull();
    expect(policy.agentBlocked(common.userId, slug, "custom")).toBeNull();
    expect((await svc.agents(adm)).agents.find((a) => a.slug === slug)!.enabled).toBe(false);
    await svc.setAgentEnabled(adm, slug, { enabled: true, reason: "ok", confirm: false });
    // Limite de envio da administração (abaixo do técnico).
    await svc.updateSettings(adm as VerifiedAdmin, { settings: { ...settings.current, usage: { maxUploadMb: 2 } }, reason: "", confirm: false });
    expect(policy.check({ userId: common.userId, method: "POST", path: "/files", contentType: "multipart/form-data; boundary=x", contentLength: 5 * 1_048_576 })).toMatchObject({ status: 413 });
  });

  test("proprietário: sem créditos, plano ou limites — custo registrado", async () => {
    const [ws] = await asSystem(h.db, (tx) => tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.createdBy, OWNER)));
    const actor = { userId: OWNER, workspaceId: ws!.id };
    const hold = await asSystem(h.db, (tx) => credits.reserve(tx, actor, { resource: "text", estimate: 1_000_000, purpose: "teste" }));
    expect(hold).toBeNull();
    const charged = await asSystem(h.db, (tx) => credits.charge(tx, actor, { provider: "anthropic", model: "claude-opus-5-5", inputTokens: 10_000, outputTokens: 5_000 }, { purpose: "teste" }));
    expect(charged).toBe(0);
    const [ev] = await asSystem(h.db, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.workspaceId, ws!.id)));
    expect(ev).toMatchObject({ credits: 0, exempt: true });
    expect(ev!.costMicroUsd).toBeGreaterThan(0);
  });

  test("recuperação: execuções presas, reservas e cópias de segurança", async () => {
    const u = await makeUser("run");
    const [run] = await asSystem(h.db, (tx) => tx.insert(agentRuns).values({ workspaceId: u.workspaceId, userId: u.userId, agentSlug: "sigma", agentKind: "system", module: "sigma", purpose: "x", status: "running", createdAt: new Date(Date.now() - 3_600_000) }).returning());
    await asSystem(h.db, (tx) => tx.insert(creditHolds).values({ workspaceId: u.workspaceId, userId: u.userId, amount: 50, resource: "text", purpose: "x", key: `run:${run!.id}`, expiresAt: new Date(Date.now() + 3_600_000) }));
    const op = await as(staff.operator.userId, "recovery");
    expect((await recovery.dto()).pending.staleRuns).toBe(1);
    const r = await svc.runRecovery(op);
    expect(r!.results.find((s) => s.step === "stale_runs")!.affected).toBe(1);
    const [after] = await asSystem(h.db, (tx) => tx.select().from(agentRuns).where(eq(agentRuns.id, run!.id)));
    expect(after).toMatchObject({ status: "failed", errorCode: "interrupted" });
    const [hold] = await asSystem(h.db, (tx) => tx.select().from(creditHolds).where(eq(creditHolds.key, `run:${run!.id}`)));
    expect(hold!.status).toBe("released");
    // A execução periódica continua acusando o que segue quebrado (a cadeia forjada no teste anterior).
    expect((await recovery.run("scheduled"))!.results.filter((s) => !s.ok).map((s) => s.step)).toEqual(["audit_chain"]);
    // Cópia de segurança real (dumpDataDir), com hash conferido; download só do proprietário.
    const b = await svc.createBackup(op);
    expect(existsSync(join(dir, "backups", b.fileName))).toBe(true);
    expect(b.sizeBytes).toBeGreaterThan(1000);
    await expect(svc.downloadBackup(op, b.id)).rejects.toThrow(/proprietário/);
    const f = await svc.downloadBackup(owner, b.id);
    expect(f.bytes.length).toBe(b.sizeBytes);
    // Cópia adulterada no disco é recusada.
    const path = join(dir, "backups", b.fileName);
    const bytes = readFileSync(path);
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    (await import("node:fs")).writeFileSync(path, bytes);
    await expect(svc.downloadBackup(owner, b.id)).rejects.toThrow(/hash/);
    // Restauração real: a cópia abre num banco novo com os mesmos dados.
    const b2 = await svc.createBackup(op);
    const restoreDir = mkdtempSync(join(tmpdir(), "admin-restore-"));
    const h2 = await createDb({ kind: "pglite", dataDir: join(restoreDir, "pg"), restoreFrom: join(dir, "backups", b2.fileName) });
    const [cnt] = await asSystem(h2.db, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(users).where(eq(users.id, u.userId)));
    expect(cnt!.n).toBe(1);
    await h2.close();
    await expect(createDb({ kind: "pglite", dataDir: join(restoreDir, "pg"), restoreFrom: join(dir, "backups", b2.fileName) })).rejects.toThrow(/não está vazio/);
    rmSync(restoreDir, { recursive: true, force: true });
  });

  test("integrações: estado real, segredo mascarado, NotebookLM pendente, falha vira incidente", async () => {
    const op = await as(staff.operator.userId, "integrations");
    const r = await svc.checkIntegration(op, "anthropic");
    expect(r.state).toBe("down");
    expect(r.error).not.toContain("SECRETSECRET");
    await svc.checkIntegration(op, "storage");
    const list = await svc.integrationsList(op);
    const by = Object.fromEntries(list.map((i) => [i.id, i]));
    expect(by.anthropic).toMatchObject({ state: "down", credential: "••••abcd" });
    expect(JSON.stringify(list)).not.toContain("SECRETSECRET");
    expect(by.gemini).toMatchObject({ state: "not_configured", credential: null });
    expect(by.notebooklm).toMatchObject({ state: "not_integrated", configured: false, toggleable: false, models: [] });
    expect(by.notebooklm!.notes).toMatch(/Knowledge Studio/);
    expect(by.storage!.state).toBe("ok");
    // Manus: verificação real pela API oficial (sondagem injetada), modelos com capacidades, ativar/desativar auditado.
    expect((await svc.checkIntegration(op, "manus")).state).toBe("ok");
    const manus = (await svc.integrationsList(op)).find((i) => i.id === "manus")!;
    expect(manus).toMatchObject({ state: "ok", credential: "••••wxyz", enabled: true, toggleable: true, category: "ai" });
    expect(manus.models[0]).toMatchObject({ id: "manus-standard", available: true, capabilities: expect.arrayContaining(["web_research"]) });
    expect(manus.api).toMatch(/v2/);
    await expect(svc.setIntegrationEnabled(op, "storage", { enabled: false, reason: "teste", confirm: true })).rejects.toMatchObject({ code: "validation_error" });
    await svc.setIntegrationEnabled(op, "manus", { enabled: false, reason: "custo em revisão", confirm: true });
    expect(settings.current.integrations.disabled).toContain("manus");
    const before = manusProbes;
    expect((await svc.checkIntegration(op, "manus")).state).toBe("disabled");
    expect(manusProbes).toBe(before); // desativada: nenhuma chamada ao provedor
    const off = (await svc.integrationsList(op)).find((i) => i.id === "manus")!;
    expect(off).toMatchObject({ state: "disabled", enabled: false });
    expect(off.models.every((m) => !m.available)).toBe(true);
    expect((await audit.list({ action: "integration.disable" })).length).toBeGreaterThan(0);
    await svc.setIntegrationEnabled(op, "manus", { enabled: true, reason: "", confirm: true });
    expect(settings.current.integrations.disabled).not.toContain("manus");
    const gem = (await svc.integrationsList(op)).find((i) => i.id === "gemini")!;
    expect(gem.models.map((m) => m.id)).toEqual(["gemini-3.8-flash", "gemini-3.1-flash-lite", "gemini-2.5-flash-image"]);
    expect(gem.models.find((m) => m.id === "gemini-3.8-flash")!.capabilities).not.toContain("image_generation");
    expect(gem.models.find((m) => m.id === "gemini-2.5-flash-image")!.capabilities).toContain("image_generation");
    expect(by.stripe!.state).toBe("not_integrated"); // sem definição injetada = não verificado aqui
    expect((await incidents.list()).some((i) => i.source === "integration:anthropic")).toBe(true);
  });

  test("incidentes agrupados e tentativas não autorizadas repetidas", async () => {
    await incidents.record({ severity: "error", source: "api", code: "x", message: "Falha 123 no pedido" });
    const again = await incidents.record({ severity: "critical", source: "api", code: "x", message: "Falha 456 no pedido" });
    expect(again!.isNew).toBe(false);
    const inc = (await incidents.list()).find((i) => i.id === again!.id)!;
    expect(inc).toMatchObject({ occurrences: 2, severity: "critical" });
    expect(notified).toContain("Falha crítica na plataforma");
    const common = await makeUser("curioso");
    for (let i = 0; i < settings.current.notifications.unauthorizedAlertThreshold; i++) await security.record({ kind: "unauthorized_admin_access", severity: "warning", userId: common.userId, method: "GET", path: "/api/admin/users", status: 403 });
    expect((await incidents.list()).some((i) => i.code === "repeated_unauthorized")).toBe(true);
    const sec = await as(OWNER, "security");
    await svc.resolveIncident(sec, inc.id, "corrigido na versão 1.2");
    expect((await incidents.list({ status: "resolved" })).find((i) => i.id === inc.id)).toMatchObject({ status: "resolved", resolvedBy: "Proprietário" });
  });

  test("visão geral e financeiro: números do banco, estimativa separada de confirmado", async () => {
    const an = await as(staff.analyst.userId);
    const o = await svc.overview(an);
    expect(o.users.total).toBeGreaterThan(5);
    expect(o.revenue).toMatchObject({ available: false, paidCents: null }); // analista sem permissão financeira
    expect(o.costs.estimatedUsd30d).toBeNull();
    const ow = await svc.overview(owner);
    expect(ow.revenue.paidCents).toBe(0);
    expect(ow.revenue.reason).toMatch(/Stripe|Pagamentos/);
    expect(ow.costs.estimatedUsd30d).toBeGreaterThan(0);
    const f = await svc.finance(owner, {});
    expect(f.providers.find((p) => p.provider === "anthropic")!.estimatedUsd).toBeGreaterThan(0);
    expect(f.providers.find((p) => p.provider === "anthropic")!.confirmed).toEqual([]);
    expect(f.estimates.note).toMatch(/NÃO são cobranças confirmadas/);
    expect(f.revenue.paidCents).toBe(0);
    // mkt_admins: o painel nunca cria administradores sozinho.
    const [n] = await asSystem(h.db, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(mktAdmins));
    expect(n!.n).toBe(4);
  });
});
