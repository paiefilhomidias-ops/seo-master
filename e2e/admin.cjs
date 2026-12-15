// Admin Panel: autorização no backend (usuário comum recebe 403 e vira evento de segurança),
// visão geral com dados reais, usuários (detalhe sem conteúdo privado, suspensão/reativação com
// motivo), níveis de acesso sem promoção pela interface, financeiro (estimado × confirmado),
// agentes (desativar bloqueia contratação no servidor), integrações (verificação real; Manus
// não integrada), configurações críticas com confirmação, versões e reversão, manutenção,
// logs/auditoria encadeada, incidentes e recuperação (execução manual e cópia do banco).
// O servidor de teste define PLATFORM_ADMIN_EMAILS=demo-a@seomaster.local; demo-b é usuário comum.
const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
const API = 'http://localhost:4000';
const as = (user, path, init = {}) => fetch(API + path, { ...init, headers: { ...(init.headers ?? {}), cookie: `sm_dev_user=${user}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } });

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  // 403/503 esperados (usuário comum, manutenção) aparecem como "Failed to load resource".
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/adminfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const asUser = (key) => ctx.addCookies([{ name: 'sm_dev_user', value: key, url: B }]);
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();
  const confirm = async (reason) => {
    const d = p.getByRole('dialog');
    await d.waitFor();
    if (reason) await d.getByTestId('confirm-reason').fill(reason);
    await d.getByTestId('confirm-action').click();
    await d.waitFor({ state: 'detached' });
  };

  await step('usuário comum: sem menu, página bloqueada e 403 no servidor', async () => {
    await as('demo-a', '/api/session');
    await asUser('demo-b');
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Telegram AI' }).waitFor();
    if (await p.getByRole('link', { name: 'Admin Panel' }).count()) throw new Error('menu do Admin Panel visível para usuário comum');
    await p.goto(B + '/admin', { waitUntil: 'networkidle' });
    await p.getByTestId('admin-denied').waitFor();
    for (const path of ['/api/admin/overview', '/api/admin/users', '/api/admin/finance', '/api/admin/settings', '/api/admin/recovery', '/api/admin/logs/audit']) {
      const r = await as('demo-b', path);
      if (r.status !== 403) throw new Error(`${path} deu ${r.status} para usuário comum`);
    }
    const put = await as('demo-b', '/api/admin/settings', { method: 'PUT', body: JSON.stringify({ settings: {}, reason: 'x', confirm: true }) });
    if (put.status !== 403) throw new Error('usuário comum alterou configurações: ' + put.status);
    const me = await (await as('demo-b', '/api/session')).json();
    const promote = await as('demo-b', `/api/admin/admins/${me.user.id}`, { method: 'PUT', body: JSON.stringify({ role: 'admin', permissions: {}, reason: 'autopromoção', confirm: true }) });
    if (promote.status !== 403) throw new Error('usuário comum conseguiu se promover: ' + promote.status);
  });

  await step('proprietário: visão geral com dados reais', async () => {
    await asUser('demo-a');
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Admin Panel' }).click();
    await p.waitForURL(/\/admin/);
    await p.getByTestId('admin-home').waitFor();
    await p.getByTestId('admin-role').getByText(/Proprietário/).waitFor();
    const users = p.getByTestId('stat-users-total');
    await users.waitFor();
    if (!/\d/.test(await users.innerText())) throw new Error('total de usuários sem número');
    await p.getByTestId('stat-incidents').waitFor();
    if (await p.getByRole('tab').count() !== 10) throw new Error('proprietário deveria ver as 10 seções');
  });

  await step('usuários: detalhe sem conteúdo privado, suspensão e reativação com motivo', async () => {
    await tab('Usuários');
    await p.getByTestId('section-users').waitFor();
    await p.getByRole('textbox', { name: 'Buscar usuários' }).fill('demo-b');
    await p.getByRole('button', { name: 'Buscar', exact: true }).click();
    const row = p.locator('[data-testid="user-row"][data-email="demo-b@seomaster.local"]');
    await row.getByRole('button', { name: 'Detalhes' }).click();
    const det = p.getByTestId('user-detail');
    await det.waitFor();
    await det.getByTestId('suspend').click();
    // Sem motivo o botão de confirmação fica desabilitado.
    if (!(await p.getByRole('dialog').getByTestId('confirm-action').isDisabled())) throw new Error('suspensão sem motivo permitida');
    await confirm('[teste] Violação dos termos de uso');
    await row.getByTestId('user-status').getByText(/Suspens/).waitFor();
    const r = await as('demo-b', '/api/spyseo/channels');
    const j = await r.json();
    if (r.status !== 403 || j.error?.code !== 'account_suspended') throw new Error('conta suspensa ainda acessa a API: ' + r.status);
    await det.getByTestId('reactivate').click();
    await confirm('[teste] Situação resolvida');
    await row.getByTestId('user-status').getByText(/Ativ/).waitFor();
    if ((await as('demo-b', '/api/spyseo/channels')).status !== 200) throw new Error('conta reativada continua bloqueada');
    const hist = det.getByTestId('user-history');
    await hist.getByText(/Violação dos termos/).waitFor();
    // O proprietário não pode ser suspenso por ninguém (nem por si mesmo).
    const owner = await (await as('demo-a', '/api/session')).json();
    const self = await as('demo-a', `/api/admin/users/${owner.user.id}/suspend`, { method: 'POST', body: JSON.stringify({ reason: 'teste', confirm: true }) });
    if (self.status < 400) throw new Error('proprietário suspendeu a si mesmo');
  });

  await step('níveis de acesso: definidos e sem promoção pela interface', async () => {
    for (const role of ['owner', 'admin', 'operator', 'analyst']) await p.getByTestId(`level-${role}`).waitFor();
    await p.getByTestId('grant-admin-note').getByText(/admin:grant/).waitFor();
    if (await p.getByRole('button', { name: /Conceder|Tornar administrador|Promover/ }).count()) throw new Error('existe botão de promoção na interface');
  });

  await step('financeiro: receita confirmada separada de custos estimados', async () => {
    await tab('Financeiro e custos');
    await p.getByTestId('section-finance').waitFor();
    await p.getByTestId('finance-revenue').waitFor();
    await p.getByTestId('finance-credits').waitFor();
    await p.getByTestId('finance-infra').waitFor();
    await p.getByTestId('section-finance').getByText(/estimad/i).first().waitFor();
  });

  await step('agentes: desativar bloqueia a contratação no servidor', async () => {
    await tab('Agentes e equipes');
    const row = p.locator('[data-testid="agent-row"][data-slug="seo-agent"]');
    await row.waitFor();
    await row.getByTestId('agent-toggle').click();
    await confirm('[teste] Agente em revisão');
    await row.getByTestId('agent-enabled').getByText('Desativado').waitFor();
    const hire = await as('demo-b', '/api/agents/catalog/seo-agent/hire', { method: 'POST', body: '{}' });
    if (hire.status !== 403) throw new Error('agente desativado foi contratado: ' + hire.status);
    await row.getByTestId('agent-toggle').click();
    await confirm('[teste] Revisão concluída');
    await row.getByTestId('agent-enabled').getByText('Ativo').waitFor();
    if (await p.locator('[data-testid="agent-row"][data-slug="sigma"]').getByTestId('agent-toggle').count()) throw new Error('Sigma pode ser desativado');
  });

  await step('integrações: verificação real, credenciais mascaradas, NotebookLM pendente, modelos e ativar/desativar', async () => {
    await tab('Integrações');
    await p.locator('[data-testid="integration"][data-id="notebooklm"][data-state="not_integrated"]').waitFor();
    // Manus tem adaptador oficial (API v2), mas sem MANUS_API_KEY aparece como não configurada — nunca simulada.
    await p.locator('[data-testid="integration"][data-id="manus"][data-state="not_configured"]').waitFor();
    const gem = p.locator('[data-testid="integration"][data-id="gemini"]');
    await gem.locator('[data-testid="integration-model"][data-id="gemini-2.5-flash-image"]').getByText(/gera imagens/).waitFor();
    if (await gem.locator('[data-testid="integration-model"][data-id="gemini-3.8-flash"]').getByText(/gera imagens/).count()) throw new Error('modelo de texto Gemini anunciado como gerador de imagens');
    await gem.getByTestId('integration-toggle').click();
    await confirm('[teste] Gemini em revisão de custos');
    await p.locator('[data-testid="integration"][data-id="gemini"][data-state="disabled"]').waitFor();
    const models = await (await as('demo-a', '/api/studio/models')).json();
    const g = models.find((m) => m.id === 'gemini-3.8-flash');
    if (!g || g.available || !/desativada/i.test(g.unavailableReason ?? '')) throw new Error('modelo de integração desativada continua disponível: ' + JSON.stringify(g));
    const audit = await (await as('demo-a', '/api/admin/logs/audit?action=integration.disable')).json();
    if (!JSON.stringify(audit).includes('gemini')) throw new Error('desativação sem auditoria');
    await gem.getByTestId('integration-toggle').click();
    await confirm('');
    await p.locator('[data-testid="integration"][data-id="gemini"]:not([data-state="disabled"])').waitFor();
    const st = p.locator('[data-testid="integration"][data-id="storage"]');
    await st.getByTestId('integration-check').click();
    await p.locator('[data-testid="integration"][data-id="storage"][data-state="ok"]').waitFor();
    const list = await (await as('demo-a', '/api/admin/integrations')).json();
    for (const i of list) if (i.credential && !/^•+.{0,4}$/.test(i.credential) && !/…|\*/.test(i.credential)) throw new Error(`credencial de ${i.id} exposta: ${i.credential}`);
  });

  await step('Marketing AI: só agregados, com link para o módulo', async () => {
    await tab('Marketing AI');
    await p.getByTestId('section-marketing').getByText(/não consulta conversas/).waitFor();
  });

  await step('configurações: mudança crítica pede confirmação; versões e reversão', async () => {
    await tab('Configurações');
    const sec = p.getByTestId('section-settings');
    await sec.waitFor();
    await sec.getByLabel('Nome da plataforma').fill('SEO Master Pro');
    await sec.getByTestId('settings-modules').getByLabel('SpySEO', { exact: true }).uncheck();
    await sec.getByTestId('save-settings').click();
    await p.getByRole('dialog').getByRole('list', { name: 'O que vai mudar' }).getByText(/Desativar módulos: SpySEO/).waitFor();
    await confirm('[teste] SpySEO em manutenção');
    await sec.getByText(/Configurações salvas \(versão \d+\)/).waitFor();
    // Servidor bloqueia o módulo para usuário comum; o administrador continua com acesso.
    const r = await as('demo-b', '/api/spyseo/channels');
    if (r.status !== 403) throw new Error('módulo desativado continua acessível: ' + r.status);
    if ((await as('demo-a', '/api/spyseo/channels')).status !== 200) throw new Error('administrador bloqueado no módulo desativado');
    const s = await (await as('demo-b', '/api/session')).json();
    if (s.platform.name !== 'SEO Master Pro' || !s.platform.disabledModules.includes('spyseo')) throw new Error('sessão não reflete as configurações');
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByText('SEO Master Pro').first().waitFor();
    if (await sec.getByTestId('settings-modules').getByLabel('SpySEO', { exact: true }).isChecked()) throw new Error('formulário não mostra o módulo desativado');
    // Reverte para a versão anterior (também crítica? não: reativar módulo não é crítico).
    await tab('Configurações');
    const versions = p.getByTestId('settings-version');
    await versions.first().waitFor();
    await versions.filter({ hasText: /Configuração inicial|padrões/ }).getByTestId('restore-version').click();
    const dlg = p.getByRole('dialog');
    if (await dlg.count()) await confirm('[teste] Volta ao padrão');
    await sec.getByText(/Configurações salvas/).waitFor();
    if ((await as('demo-b', '/api/spyseo/channels')).status !== 200) throw new Error('reversão não reativou o módulo');
    // O formulário passa a mostrar a versão revertida (sem cache antigo).
    await p.waitForFunction(() => document.querySelector('input[aria-label="Nome da plataforma"]')?.value === 'SEO Master');
    if (!(await sec.getByTestId('settings-modules').getByLabel('SpySEO', { exact: true }).isChecked())) throw new Error('formulário com estado anterior à reversão');
  });

  await step('manutenção: usuário comum recebe 503 e aviso; administrador entra', async () => {
    const sec = p.getByTestId('section-settings');
    await sec.getByRole('checkbox', { name: /Modo de manutenção/ }).click();
    await sec.getByLabel('Mensagem de manutenção').fill('[teste] Voltamos às 14h');
    await sec.getByTestId('save-settings').click();
    await confirm('[teste] Atualização do banco');
    await sec.getByText(/Configurações salvas/).waitFor();
    const r = await as('demo-b', '/api/spyseo/channels');
    if (r.status !== 503) throw new Error('manutenção não bloqueou usuário comum: ' + r.status);
    if ((await as('demo-a', '/api/spyseo/channels')).status !== 200) throw new Error('manutenção bloqueou o administrador');
    await asUser('demo-b');
    await p.goto(B + '/spyseo', { waitUntil: 'networkidle' });
    await p.getByTestId('platform-notice').getByText(/Voltamos às 14h/).waitFor();
    await asUser('demo-a');
    await p.goto(B + '/admin?aba=configuracoes', { waitUntil: 'networkidle' });
    await sec.waitFor();
    await sec.getByRole('checkbox', { name: /Modo de manutenção/ }).click();
    await sec.getByTestId('save-settings').click();
    await confirm('[teste] Atualização concluída');
    await sec.getByText(/Configurações salvas/).waitFor();
    if ((await as('demo-b', '/api/spyseo/channels')).status !== 200) throw new Error('manutenção continua após desligar');
  });

  await step('logs: auditoria encadeada íntegra e eventos de segurança', async () => {
    await tab('Logs e segurança');
    await p.getByTestId('section-logs').waitFor();
    await p.getByRole('tab', { name: 'Auditoria' }).click();
    await p.getByText(/Cadeia íntegra/).waitFor();
    const audit = p.getByRole('list', { name: 'Registro de auditoria' });
    for (const a of ['user.suspend', 'user.reactivate', 'agent.disable', 'settings.update', 'settings.restore']) await audit.locator(`[data-action="${a}"]`).first().waitFor();
    await p.getByRole('tab', { name: 'Eventos de segurança' }).click();
    await p.getByTestId('security-row').filter({ hasText: 'unauthorized_admin_access' }).first().waitFor();
    // Auditoria não aceita alteração por rota alguma.
    const del = await as('demo-a', '/api/admin/logs/audit', { method: 'DELETE' });
    if (del.status < 400) throw new Error('auditoria aceitou DELETE');
    const raw = JSON.stringify(await (await as('demo-a', '/api/admin/logs/audit')).json());
    if (/sk_test_e2e|999:e2e-token|e2e_webhook_secret/.test(raw)) throw new Error('segredo em texto aberto na auditoria');
  });

  await step('recuperação: execução manual e cópia de segurança verificável', async () => {
    await p.getByRole('tab', { name: 'Recuperação e cópias' }).click();
    await p.getByTestId('recovery-run').first().waitFor();
    const before = await p.getByTestId('recovery-run').count();
    await p.getByTestId('run-recovery').click();
    await p.waitForFunction((n) => document.querySelectorAll('[data-testid="recovery-run"]').length > n, before);
    const pre = await (await as('demo-a', '/api/admin/recovery')).json();
    if (!pre.backups.supported) {
      // Postgres externo (produção): as cópias são do provedor do banco; o painel diz isso e não oferece o botão.
      await p.getByText(/as cópias são feitas pelo provedor do banco/).waitFor();
      if (await p.getByTestId('create-backup').count()) throw new Error('botão de cópia exibido sem suporte no banco em uso');
      return;
    }
    await p.getByTestId('create-backup').click();
    await p.getByTestId('backup-row').first().waitFor();
    const rec = await (await as('demo-a', '/api/admin/recovery')).json();
    const id = rec.backups.items[0].id;
    const dl = await as('demo-a', `/api/admin/backups/${id}/download`);
    if (dl.status !== 200 || (await dl.arrayBuffer()).byteLength !== rec.backups.items[0].sizeBytes) throw new Error('download da cópia falhou');
    if ((await as('demo-b', `/api/admin/backups/${id}/download`)).status !== 403) throw new Error('usuário comum baixou a cópia do banco');
  });

  await step('desempenho: métricas medidas, filas reais e 403 para usuário comum', async () => {
    await tab('Desempenho');
    await p.getByTestId('admin-performance').waitFor();
    if (!/MB/.test(await p.getByTestId('perf-rss').innerText())) throw new Error('memória sem valor medido');
    if (!/\d/.test(await p.getByTestId('perf-requests').innerText())) throw new Error('total de requisições sem número');
    await p.locator('[data-queue="agent_tasks"]').waitFor();
    const perf = await (await as('demo-a', '/api/admin/performance')).json();
    if (!(perf.process.memory.rssMb > 0) || !(perf.requests.total > 0) || !(perf.database.total > 0)) throw new Error('painel sem medições reais');
    if (JSON.stringify(perf.database).includes('demo-a@')) throw new Error('valores de parâmetros vazaram no monitor de consultas');
    if ((await as('demo-b', '/api/admin/performance')).status !== 403) throw new Error('usuário comum viu o desempenho');
    if ((await as('demo-b', '/api/admin/performance/reset', { method: 'POST', body: '{}' })).status !== 403) throw new Error('usuário comum zerou estatísticas');
    await p.getByTestId('perf-reset').click();
    await p.getByTestId('confirm-action').click();
    await p.getByRole('dialog').waitFor({ state: 'detached' });
    const audit = await (await as('demo-a', '/api/admin/logs/audit?action=performance.reset')).json();
    if (!JSON.stringify(audit).includes('performance.reset')) throw new Error('zerar estatísticas não foi auditado');
  });

  if (errors.length) {
    console.log('FAIL erros no console:\n' + errors.join('\n'));
    await b.close(); process.exit(1);
  }
  await p.screenshot({ path: `${SP}/admin-panel.png`, fullPage: true });
  await b.close();
  console.log('admin: todos os passos ok');
})();
