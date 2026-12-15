// Desktop Automation: as 8 áreas da interface, pareamento real do aplicativo desktop (linha de
// comando, o mesmo núcleo do app Electron) e da extensão do navegador (carregada no Chromium),
// plano do agente validado pelo servidor, etapas automáticas × aprovação, sandbox de pastas,
// lixeira, preenchimento de formulário sem envio, recusa de páginas com senha, domínio não
// permitido, histórico/auditoria, tarefa do Workspace e painel no Agent Canvas.
// O planejador é o FakeProvider do servidor de teste ("E2E-PASTA" e "E2E-WEB <url>").
const { chromium } = require('playwright');
const { execFileSync, execSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const http = require('node:http');
const SP = process.argv[2];
const B = 'http://localhost:3100';
const API = 'http://localhost:4000';
const ROOT = resolve(__dirname, '..');
const as = (user, path, init = {}) => fetch(API + '/api' + path, { ...init, headers: { ...(init.headers ?? {}), cookie: `sm_dev_user=${user}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } });
const json = async (user, path, init) => {
  const r = await as(user, path, init);
  if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
};
const waitFor = async (fn, what, ms = 30_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('tempo esgotado esperando: ' + what);
    await new Promise((r) => setTimeout(r, 300));
  }
};

// Páginas locais para a extensão (http só é aceito para localhost). Registra qualquer envio de formulário.
const posts = [];
const site = http.createServer((req, res) => {
  if (req.method !== 'GET') { posts.push(req.url); res.writeHead(200); return res.end('enviado'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (req.url.startsWith('/login')) return res.end('<!doctype html><title>Entrar</title><form method="post"><input id="nome"><input id="senha" type="password"><button>Entrar</button></form>');
  res.end('<!doctype html><title>Cadastro de canal</title><main><h1>Cadastro de canal</h1><p>Preencha os dados do canal.</p><form method="post" action="/enviar"><input id="nome" name="nome"><input id="tema" name="tema"><button>Enviar</button></form></main>');
});

(async () => {
  site.listen(4599);
  execSync('node build.mjs', { cwd: join(ROOT, 'apps/desktop'), stdio: 'ignore' });
  execSync('node build.mjs --test', { cwd: join(ROOT, 'apps/extension'), stdio: 'ignore' });
  const cfgDir = mkdtempSync(join(tmpdir(), 'sma-cfg-'));
  const folder = mkdtempSync(join(tmpdir(), 'sma-pasta-'));
  writeFileSync(join(folder, 'notas.txt'), 'orçamento mensal; reserva de emergência; metas do ano');
  writeFileSync(join(folder, 'rascunho.txt'), 'rascunho antigo');
  writeFileSync(join(folder, '.env'), 'SEGREDO=1');
  const cli = (...args) => execFileSync('node', [join(ROOT, 'apps/desktop/dist/cli.cjs'), ...args], { env: { ...process.env, SMA_CONFIG_DIR: cfgDir }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1 });
  await ctx.addCookies([{ name: 'sm_dev_user', value: 'demo-a', url: B }]);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  let ext;
  const done = async (code) => { site.close(); await ext?.close().catch(() => {}); await b.close(); process.exit(code); };
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      if (webExec) { const x = await exec(webExec.id).catch(() => null); console.log('     execução web:', x?.status, x?.statusReason ?? '', x?.error ?? '', JSON.stringify(x?.steps?.map((s) => [s.op, s.status, s.error ?? s.resultSummary]))); }
      await p.screenshot({ path: `${SP}/autofail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await done(1);
    }
  };
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();
  const exec = (id) => json('demo-a', `/automation/executions/${id}`);
  let projectId, taskId, deskExec, webExec;

  await step('preparo: projeto e tarefa no Workspace', async () => {
    projectId = (await json('demo-a', '/workspace/projects', { method: 'POST', body: JSON.stringify({ name: 'Canal Automação' }) })).id;
    taskId = (await json('demo-a', '/workspace/tasks', { method: 'POST', body: JSON.stringify({ title: 'Organizar notas do episódio', projectId }) })).id;
  });

  await step('menu, 8 áreas e estado inicial honesto', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Automação', exact: true }).click();
    await p.waitForURL(/\/automacao/);
    await p.getByRole('heading', { name: 'Automação', exact: true }).waitFor();
    for (const t of ['Visão geral', 'Automações', 'Execuções em andamento', 'Central de aprovações', 'Aplicações conectadas', 'Permissões', 'Histórico', 'Configurações']) await p.getByRole('tab', { name: t, exact: true }).waitFor();
    await tab('Configurações');
    if ((await p.getByRole('radio', { name: /Manual/ }).getAttribute('aria-checked')) !== 'true') throw new Error('autonomia padrão não é Manual');
    await p.getByText('Limites do aplicativo desktop').waitFor();
    await p.getByRole('radio', { name: /Supervisionado/ }).click();
    await waitFor(async () => (await json('demo-a', '/automation/policy')).autonomy === 'supervised', 'autonomia salva');
  });

  await step('permissões: domínio local e agentes com ferramentas próprias', async () => {
    await tab('Permissões');
    await p.getByTestId('agent-perm').first().waitFor();
    await p.getByText(/Publicar/).first().waitFor(); // operações sempre bloqueadas listadas
    await p.getByLabel('Novo domínio').fill('localhost');
    await p.getByRole('button', { name: 'Adicionar' }).click();
    await waitFor(async () => (await json('demo-a', '/automation/policy')).rules.domains.includes('localhost'), 'domínio salvo');
    await p.getByLabel('Remover localhost').waitFor();
  });

  await step('aplicativo desktop: código, pareamento pela linha de comando e pastas', async () => {
    await tab('Aplicações conectadas');
    await p.getByRole('button', { name: 'Gerar código para o desktop' }).click();
    const code = (await p.getByTestId('pair-code').locator('p.font-mono').innerText()).trim();
    if (!/^[A-Z0-9-]{8,9}$/.test(code)) throw new Error('código inválido: ' + code);
    const out = cli('pair', API, code, '--name', 'Notebook E2E');
    if (!/Conectado como "Notebook E2E"/.test(out)) throw new Error(out);
    let reuse = '';
    try { cli('pair', API, code, '--name', 'Outro'); } catch (e) { reuse = String(e.stderr || e.message); }
    if (!reuse) throw new Error('o mesmo código pareou duas vezes');
    if (existsSync(join(cfgDir, 'token')) && (readFileSync(join(cfgDir, 'token'), 'utf8').length < 20)) throw new Error('token não gravado');
    cli('folders', 'add', folder, '--label', 'Notas', '--write');
    let homeErr = '';
    try { cli('folders', 'add', process.env.HOME); } catch (e) { homeErr = String(e.stderr || e.message); }
    if (!/subpasta/.test(homeErr)) throw new Error('pasta pessoal inteira foi aceita');
    await p.getByTestId('device').filter({ hasText: 'Notebook E2E' }).waitFor();
    await p.getByTestId('device').filter({ hasText: 'Notas' }).waitFor();
  });

  await step('pedido a partir da tarefa: plano validado, etapas automáticas e aprovação da exclusão', async () => {
    await p.goto(`${B}/automacao?aba=visao-geral&tarefa=${taskId}`, { waitUntil: 'networkidle' });
    const f = p.getByTestId('new-request');
    await f.getByLabel('Projeto').selectOption(projectId);
    await f.getByLabel('Tarefa').selectOption(taskId);
    await f.getByLabel('Pedido').fill('E2E-PASTA organize as notas da pasta e apague o rascunho');
    await f.getByRole('button', { name: 'Enviar ao agente' }).click();
    await f.getByRole('status').waitFor();
    deskExec = (await waitFor(async () => (await json('demo-a', `/automation/executions?taskId=${taskId}`)).find((e) => e.status !== 'planning'), 'plano pronto'));
    if (deskExec.stepsTotal !== 5) throw new Error('plano com ' + deskExec.stepsTotal + ' etapas');
    // O aplicativo executa só o que está liberado: listar, ler, (resumo no servidor), criar arquivo novo.
    for (let i = 0; i < 6; i++) {
      const e = await exec(deskExec.id);
      if (e.status === 'awaiting_approval') break;
      cli('run', '--once', '--wait', '5');
    }
    const e = await exec(deskExec.id);
    if (e.status !== 'awaiting_approval') throw new Error('esperava aprovação, situação: ' + e.status);
    const resumo = readFileSync(join(folder, 'resumo.txt'), 'utf8');
    if (!/\[teste\] Resumo/.test(resumo)) throw new Error('resumo.txt sem o conteúdo do resumo');
    if (!existsSync(join(folder, 'rascunho.txt'))) throw new Error('rascunho apagado antes da aprovação');
    const list = e.steps.find((s) => s.op === 'fs.list');
    if (/\.env/.test(list.resultSummary ?? '') || /\.env/.test(JSON.stringify(list))) throw new Error('arquivo sensível apareceu na listagem');
  });

  await step('central de aprovações: detalhes, aprovar e lixeira do aplicativo', async () => {
    await p.goto(`${B}/automacao?aba=aprovacoes`, { waitUntil: 'networkidle' });
    const card = p.getByTestId('approval').first();
    await card.getByText('rascunho.txt').first().waitFor();
    await card.getByText('Consequências esperadas').waitFor();
    await card.getByText(/Excluir/).first().waitFor();
    await card.getByRole('button', { name: 'Aprovar' }).click();
    await card.waitFor({ state: 'detached' });
    cli('run', '--once', '--wait', '5');
    const e = await waitFor(async () => { const x = await exec(deskExec.id); return x.status === 'completed' && x; }, 'execução concluída');
    if (existsSync(join(folder, 'rascunho.txt'))) throw new Error('rascunho continua na pasta');
    const trash = join(cfgDir, 'lixeira');
    if (!existsSync(trash) || !JSON.stringify(readdirSync(trash, { recursive: true })).includes('rascunho')) throw new Error('rascunho não foi para a lixeira do aplicativo');
    if (e.approvals.length !== 1 || e.approvals[0].status !== 'approved') throw new Error('aprovação não registrada');
  });

  await step('histórico: detalhe, auditoria, filtros e salvar como automação', async () => {
    await p.goto(`${B}/automacao?aba=historico&execucao=${deskExec.id}`, { waitUntil: 'networkidle' });
    const d = p.getByTestId('execution-detail');
    await d.waitFor();
    if ((await d.getAttribute('data-status')) !== 'completed') throw new Error('detalhe não mostra Concluído');
    await d.getByText('Tarefa: Organizar notas do episódio').waitFor();
    await d.getByPlaceholder('Ex.: Organizar roteiros da semana').fill('Organizar notas');
    await d.getByRole('button', { name: 'Salvar' }).click();
    await d.getByText('Salva em Automações.').waitFor();
    await p.keyboard.press('Escape');
    await p.getByTestId('filters').getByLabel('Filtrar por situação').selectOption('completed');
    await p.getByTestId('execution').first().waitFor();
    const audit = await json('demo-a', `/automation/audit?executionId=${deskExec.id}`);
    for (const k of ['plan_ready', 'approval']) if (!audit.some((a) => a.action.includes(k))) throw new Error('auditoria sem ' + k + ': ' + audit.map((a) => a.action).join(','));
    await tab('Automações');
    await p.getByTestId('automation').filter({ hasText: 'Organizar notas' }).waitFor();
  });

  await step('integração: comentário na tarefa e painel no Agent Canvas', async () => {
    const t = await json('demo-a', `/workspace/tasks/${taskId}`);
    if (!JSON.stringify(t).includes('Automação solicitada')) throw new Error('tarefa sem comentário da automação');
    await p.goto(`${B}/workspace`, { waitUntil: 'networkidle' });
    await p.goto(`${B}/canvas/${projectId}`, { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Automações' }).click();
    const item = p.getByTestId('canvas-automation').first();
    await item.waitFor();
    await item.getByText('Concluído', { exact: true }).waitFor();
    await item.getByText(/5 de 5 passos concluídos/).waitFor();
  });

  await step('isolamento: outro usuário não vê nada e token inválido é recusado', async () => {
    const other = await json('demo-b', '/automation/executions');
    if (other.length) throw new Error('demo-b viu execuções de demo-a');
    if ((await as('demo-b', `/automation/executions/${deskExec.id}`)).status !== 404) throw new Error('demo-b abriu a execução');
    const r = await fetch(API + '/api/automation/device/me', { headers: { authorization: 'Bearer smd_invalido' } });
    if (r.status !== 401) throw new Error('token inválido aceito: ' + r.status);
  });

  await step('extensão: pareamento pelo popup, leitura e preenchimento aprovado sem envio', async () => {
    const dir = join(ROOT, 'apps/extension/dist-test');
    ext = await chromium.launchPersistentContext('', { channel: 'chromium', args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`] });
    let [sw] = ext.serviceWorkers();
    if (!sw) sw = await ext.waitForEvent('serviceworker', { timeout: 15_000 });
    const extId = new URL(sw.url()).host;
    const { code } = await json('demo-a', '/automation/pair-codes', { method: 'POST', body: JSON.stringify({ kind: 'browser' }) });
    const pop = await ext.newPage();
    await pop.goto(`chrome-extension://${extId}/popup.html`);
    await pop.locator('#server').fill(API);
    await pop.locator('#code').fill(code);
    await pop.locator('#name').fill('Chromium E2E');
    await pop.locator('#pair').click();
    await pop.getByText('Acesso concedido.').first().waitFor({ timeout: 15_000 });
    await p.goto(`${B}/automacao?aba=aplicacoes`, { waitUntil: 'networkidle' });
    await p.getByTestId('device').filter({ hasText: 'Chromium E2E' }).waitFor();

    webExec = await json('demo-a', '/automation/executions', { method: 'POST', body: JSON.stringify({ agentSlug: 'sigma', request: 'E2E-WEB http://localhost:4599/form leia e preencha', projectId, idempotencyKey: 'e2e-web-1' }) });
    const again = await json('demo-a', '/automation/executions', { method: 'POST', body: JSON.stringify({ agentSlug: 'sigma', request: 'E2E-WEB http://localhost:4599/form leia e preencha', projectId, idempotencyKey: 'e2e-web-1' }) });
    if (again.id !== webExec.id || !again.reused) throw new Error('pedido repetido criou execução duplicada');
    await sw.evaluate(() => { globalThis.smaTick(); });
    await waitFor(async () => (await exec(webExec.id)).status === 'awaiting_approval', 'leitura da página e pedido de aprovação', 45_000);
    const e1 = await exec(webExec.id);
    const read = e1.steps.find((s) => s.op === 'web.read_page');
    if (read.status !== 'done') throw new Error('leitura não concluída: ' + read.status);
    const ap = (await json('demo-a', '/automation/approvals?status=pending')).find((a) => a.executionId === webExec.id);
    await json('demo-a', `/automation/approvals/${ap.id}/decision`, { method: 'POST', body: JSON.stringify({ decision: 'approve' }) });
    await sw.evaluate(() => { globalThis.smaTick(); });
    await waitFor(async () => (await exec(webExec.id)).status === 'completed', 'preenchimento e resumo', 60_000);
    const form = await waitFor(async () => ext.pages().find((x) => x.url().startsWith('http://localhost:4599/form')), 'aba do formulário');
    if ((await form.locator('#nome').inputValue()) !== 'Canal E2E') throw new Error('campo não preenchido');
    await form.getByText(/está operando nesta aba/).waitFor();
    if (posts.length) throw new Error('a extensão enviou o formulário: ' + posts.join(','));
  });

  await step('segurança na web: página com senha recusada e domínio não permitido barrado no plano', async () => {
    const x = await json('demo-a', '/automation/executions', { method: 'POST', body: JSON.stringify({ agentSlug: 'sigma', request: 'E2E-WEB http://localhost:4599/login preencha', idempotencyKey: 'e2e-web-2' }) });
    const sw = ext.serviceWorkers()[0];
    await sw.evaluate(() => { globalThis.smaTick(); });
    await waitFor(async () => (await exec(x.id)).status === 'awaiting_approval', 'aprovação do login', 45_000);
    const ap = (await json('demo-a', '/automation/approvals?status=pending')).find((a) => a.executionId === x.id);
    await json('demo-a', `/automation/approvals/${ap.id}/decision`, { method: 'POST', body: JSON.stringify({ decision: 'approve' }) });
    await sw.evaluate(() => { globalThis.smaTick(); });
    const fx = await waitFor(async () => { const e = await exec(x.id); return e.status === 'failed' && e; }, 'recusa da página de senha', 60_000);
    if (!/senha/i.test(JSON.stringify(fx))) throw new Error('falha sem motivo de senha: ' + fx.error);
    const y = await json('demo-a', '/automation/executions', { method: 'POST', body: JSON.stringify({ agentSlug: 'sigma', request: 'E2E-WEB https://exemplo-nao-permitido.com/ leia', idempotencyKey: 'e2e-web-3' }) });
    const fy = await waitFor(async () => { const e = await exec(y.id); return e.status === 'failed' && e; }, 'plano recusado');
    if (!/Plano recusado/.test(fy.error ?? '')) throw new Error('motivo inesperado: ' + fy.error);
    if (fy.steps.length) throw new Error('plano recusado criou etapas');
    if (posts.length) throw new Error('algum formulário foi enviado');
  });

  await step('desconectar o desktop invalida o token', async () => {
    await p.goto(`${B}/automacao?aba=aplicacoes`, { waitUntil: 'networkidle' });
    await p.getByTestId('device').filter({ hasText: 'Notebook E2E' }).getByRole('button', { name: 'Desconectar' }).click();
    // Bloco 33: sem confirmação intermediária na interface — o único diálogo é o de aprovação.
    // (A verificação condicional anterior disputava com a abertura desse diálogo.)
    // Bloco 28: remover dispositivo é operação sensível — o servidor descreve e pede aprovação.
    await p.getByTestId('approval-dialog').getByText(/Notebook E2E/).first().waitFor();
    await p.getByTestId('approval-confirm').click();
    await waitFor(async () => (await json('demo-a', '/automation/devices')).find((d) => d.name === 'Notebook E2E')?.revokedAt, 'revogação');
    let err = '';
    try { cli('executions'); } catch (e) { err = String(e.stderr || e.message); }
    if (!err) throw new Error('token revogado ainda funciona');
  });

  if (errors.length) {
    console.log('FAIL erros no console:\n' + errors.join('\n'));
    await done(1);
  }
  await p.goto(`${B}/automacao?aba=visao-geral`, { waitUntil: 'networkidle' });
  await p.screenshot({ path: `${SP}/automation-overview.png`, fullPage: true });
  await p.goto(`${B}/automacao?aba=historico`, { waitUntil: 'networkidle' });
  await p.screenshot({ path: `${SP}/automation-history.png`, fullPage: true });
  console.log('automation: todos os passos ok');
  await done(0);
})().catch(async (e) => { console.log('FAIL ' + e.message); process.exit(1); });
