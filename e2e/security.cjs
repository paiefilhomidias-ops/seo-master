// Segurança (Bloco 28) com o login por SENHA real (servidor de teste com AUTH_MODE=password):
// cadastro, verificação de e-mail, logout/login, senha errada, recuperação de senha, isolamento
// entre dois usuários, aprovação de operação sensível com senha, Minha conta (sessões, atividade,
// exportação) e exclusão da conta. Os e-mails não saem do servidor: a suíte lê os links pela
// caixa de saída de teste (/test-mail/last), que só existe em apps/api/test/e2e-server.ts.
const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
const API = 'http://localhost:4000';
const stamp = Date.now();
const A = { name: 'Ana Segura', email: `ana.${stamp}@exemplo.test`, password: 'frase longa da ana 2026' };
const Bu = { name: 'Bruno Isolado', email: `bruno.${stamp}@exemplo.test`, password: 'frase longa do bruno 2026' };
const NEWPASS = 'nova frase longa da ana 2027';

const mailLink = async (to, path) => {
  for (let i = 0; i < 40; i++) {
    const r = await fetch(`${API}/test-mail/last?to=${encodeURIComponent(to)}&path=${encodeURIComponent(path)}`);
    if (r.ok) return (await r.json()).url;
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error(`nenhum e-mail com ${path} para ${to}`);
};

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 950 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource|status of 4\d\d/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/secfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }).catch(() => {});
      await b.close(); process.exit(1);
    }
  };
  // fetch dentro da página (mesma origem, cookie HttpOnly e interceptador de aprovações).
  const api = (page, url, init) => page.evaluate(async ([u, i]) => {
    const r = await fetch(u, i ? { ...i, headers: { 'content-type': 'application/json', ...(i.headers || {}) } } : undefined);
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [url, init]);

  let projectId = '';

  await step('sem sessão: a plataforma leva ao login e a API responde 401', async () => {
    await p.goto(B + '/projetos');
    await p.waitForURL(/\/entrar\?next=/, { timeout: 20000 });
    await p.getByTestId('login-form').waitFor();
    const r = await fetch(`${API}/api/workspace/projects`);
    if (r.status !== 401) throw new Error('API sem sessão respondeu ' + r.status);
  });

  await step('cadastro cria a conta e entra', async () => {
    await p.getByRole('link', { name: 'Criar conta' }).click();
    await p.getByTestId('register-form').waitFor();
    await p.fill('#reg-name', A.name);
    await p.fill('#reg-email', A.email);
    await p.fill('#reg-password', 'curta');
    await p.fill('#reg-confirm', 'curta');
    await p.getByRole('checkbox').check();
    await p.getByRole('button', { name: 'Criar conta' }).click();
    // A senha curta é barrada (navegador ou servidor) e a conta não é criada.
    await p.waitForTimeout(500);
    if (!/\/cadastro/.test(p.url())) throw new Error('senha curta foi aceita');
    await p.fill('#reg-password', A.password);
    await p.fill('#reg-confirm', A.password);
    await p.getByRole('button', { name: 'Criar conta' }).click();
    await p.waitForURL(/\/projetos$/, { timeout: 20000 });
    await p.getByTestId('verify-notice').waitFor();
  });

  await step('confirmação de e-mail pelo link enviado', async () => {
    const link = await mailLink(A.email, '/verificar-email');
    await p.goto(link);
    await p.getByText('E-mail confirmado. Obrigado!').waitFor();
    await p.goto(B + '/projetos');
    await p.waitForLoadState('networkidle');
    if (await p.getByTestId('verify-notice').count()) throw new Error('aviso de verificação continua');
  });

  await step('projeto criado pertence só à Ana', async () => {
    const r = await api(p, '/api/workspace/projects', { method: 'POST', body: JSON.stringify({ name: 'Projeto confidencial da Ana' }) });
    if (r.status !== 200 && r.status !== 201) throw new Error('criar projeto: ' + r.status);
    projectId = r.body.id;
  });

  await step('CSRF: escrita vinda de outra origem é recusada', async () => {
    const cookies = await ctx.cookies(B);
    const sid = cookies.find((c) => c.name === 'sm_session');
    if (!sid || !sid.httpOnly) throw new Error('cookie de sessão ausente ou acessível por script');
    const r = await fetch(`${API}/api/workspace/projects`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://site-malicioso.example', cookie: `sm_session=${sid.value}` }, body: JSON.stringify({ name: 'forjado' }) });
    if (r.status !== 403) throw new Error('origem estranha respondeu ' + r.status);
  });

  const ctxB = await b.newContext({ viewport: { width: 1400, height: 950 } });
  const pB = await ctxB.newPage();
  await step('isolamento: Bruno não vê nem apaga dados da Ana', async () => {
    await pB.goto(B + '/cadastro');
    await pB.getByTestId('register-form').waitFor();
    await pB.fill('#reg-name', Bu.name);
    await pB.fill('#reg-email', Bu.email);
    await pB.fill('#reg-password', Bu.password);
    await pB.fill('#reg-confirm', Bu.password);
    await pB.getByRole('checkbox').check();
    await pB.getByRole('button', { name: 'Criar conta' }).click();
    await pB.waitForURL((u) => !/\/cadastro/.test(u.pathname), { timeout: 20000 });
    const list = await api(pB, '/api/workspace/projects');
    if (JSON.stringify(list.body).includes('confidencial da Ana')) throw new Error('Bruno lista o projeto da Ana');
    const get = await api(pB, `/api/workspace/projects/${projectId}`);
    if (get.status !== 404 && get.status !== 403) throw new Error('Bruno abriu o projeto da Ana: ' + get.status);
    const del = await api(pB, `/api/workspace/projects/${projectId}/delete`, { method: 'POST', headers: { 'x-approval-id': '00000000-0000-4000-8000-000000000000' }, body: JSON.stringify({ confirmName: 'Projeto confidencial da Ana' }) });
    if (del.status < 400) throw new Error('Bruno conseguiu apagar: ' + del.status);
    const acct = await api(pB, '/api/account');
    if (acct.body.user.email !== Bu.email) throw new Error('conta errada');
  });

  await step('operação sensível pede aprovação com senha (e cancelar não executa)', async () => {
    await p.goto(B + `/projetos/${projectId}`);
    await p.waitForLoadState('networkidle');
    // Cancelar: nada é apagado.
    const first = p.evaluate((id) => fetch(`/api/workspace/projects/${id}/delete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmName: 'Projeto confidencial da Ana' }) }).then((r) => r.status), projectId);
    await p.getByTestId('approval-dialog').waitFor();
    await p.getByTestId('approval-dialog').getByText('Projeto confidencial da Ana').first().waitFor();
    await p.getByRole('button', { name: 'Cancelar' }).click();
    if ((await first) !== 409) throw new Error('cancelamento não devolveu 409');
    if ((await api(p, `/api/workspace/projects/${projectId}`)).status !== 200) throw new Error('projeto sumiu após cancelar');
    // Aprovar com senha errada, depois certa.
    const second = p.evaluate((id) => fetch(`/api/workspace/projects/${id}/delete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmName: 'Projeto confidencial da Ana' }) }).then((r) => r.status), projectId);
    await p.getByTestId('approval-dialog').waitFor();
    await p.fill('#approval-password', 'senha errada qualquer');
    await p.getByTestId('approval-confirm').click();
    await p.getByText(/senha/i).filter({ hasText: /incorreta|inválid|errad/i }).first().waitFor();
    await p.fill('#approval-password', A.password);
    await p.getByTestId('approval-confirm').click();
    const st = await second;
    if (st < 200 || st > 299) throw new Error('exclusão aprovada respondeu ' + st);
    if ((await api(p, `/api/workspace/projects/${projectId}`)).status !== 404) throw new Error('projeto continua existindo');
  });

  await step('Minha conta: aprovações e atividade registradas', async () => {
    await p.goto(B + '/conta');
    await p.getByRole('tab', { name: 'Segurança' }).click();
    const ap = p.getByTestId('approvals-list');
    await ap.getByText('Executada').first().waitFor();
    await ap.getByText('Recusada').first().waitFor();
    await p.getByTestId('sessions-list').getByText(/esta sessão/i).first().waitFor();
    await p.getByRole('tab', { name: 'Atividade' }).click();
    await p.getByTestId('activity-list').locator('li').first().waitFor();
  });

  await step('logout pelo menu e login com senha errada/certa', async () => {
    await p.getByTestId('profile-button').click();
    await p.getByRole('dialog', { name: 'Perfil' }).getByRole('button', { name: 'Sair' }).click();
    await p.waitForURL(/\/entrar$/);
    if ((await api(p, '/api/account')).status !== 401) throw new Error('sessão continua após sair');
    await p.fill('#login-email', A.email);
    await p.fill('#login-password', 'senha totalmente errada');
    await p.getByRole('button', { name: 'Entrar' }).click();
    await p.getByText(/e-mail ou senha/i).waitFor();
    await p.fill('#login-password', A.password);
    await p.getByRole('button', { name: 'Entrar' }).click();
    await p.waitForURL((u) => !/\/entrar/.test(u.pathname), { timeout: 20000 });
  });

  await step('recuperação de senha encerra as sessões e troca a senha', async () => {
    const ctxR = await b.newContext();
    const r = await ctxR.newPage();
    await r.goto(B + '/recuperar-senha');
    await r.fill('#forgot-email', A.email);
    await r.getByRole('button', { name: 'Enviar link' }).click();
    await r.getByText(/Se existir uma conta/).waitFor();
    await r.goto(await mailLink(A.email, '/redefinir-senha'));
    await r.fill('#reset-password', NEWPASS);
    await r.fill('#reset-confirm', NEWPASS);
    await r.getByRole('button', { name: 'Salvar nova senha' }).click();
    await r.getByText(/Senha alterada/).waitFor();
    await ctxR.close();
    if ((await api(p, '/api/account')).status !== 401) throw new Error('sessão antiga sobreviveu à redefinição');
    // A página aberta percebe a sessão revogada e já vai para o login; a navegação do teste pode ser interrompida.
    await p.goto(B + '/entrar').catch(() => undefined);
    await p.waitForURL(/\/entrar/);
    await p.waitForLoadState('networkidle');
    await p.fill('#login-email', A.email);
    await p.fill('#login-password', NEWPASS);
    await p.getByRole('button', { name: 'Entrar' }).click();
    await p.waitForURL((u) => !/\/entrar/.test(u.pathname), { timeout: 20000 });
  });

  await step('exportação dos dados (com aprovação) e download', async () => {
    await p.goto(B + '/conta#privacidade');
    await p.getByRole('tab', { name: 'Dados e privacidade' }).click();
    await p.getByTestId('export-request').click();
    await p.getByTestId('approval-dialog').waitFor();
    await p.fill('#approval-password', NEWPASS);
    await p.getByTestId('approval-confirm').click();
    const link = p.getByTestId('exports-list').getByRole('link', { name: /Baixar/ });
    for (let i = 0; i < 40 && !(await link.count()); i++) { await p.waitForTimeout(500); await p.reload(); await p.getByRole('tab', { name: 'Dados e privacidade' }).click(); }
    const href = await link.first().getAttribute('href');
    const dl = await p.evaluate(async (u) => { const r = await fetch(u); return { status: r.status, type: r.headers.get('content-type'), size: (await r.arrayBuffer()).byteLength }; }, href);
    if (dl.status !== 200 || dl.size < 50) throw new Error('download falhou: ' + JSON.stringify(dl));
    const other = await api(pB, href);
    if (other.status !== 404 && other.status !== 403) throw new Error('Bruno baixou a exportação da Ana: ' + other.status);
  });

  await step('exclusão da conta com senha e frase; login deixa de funcionar', async () => {
    await p.fill('#del-password', NEWPASS);
    await p.fill('#del-phrase', 'EXCLUIR MINHA CONTA');
    await p.getByRole('button', { name: 'Excluir conta definitivamente' }).click();
    await p.waitForURL(/\/entrar\?conta=excluida/, { timeout: 20000 });
    await p.fill('#login-email', A.email);
    await p.fill('#login-password', NEWPASS);
    await p.getByRole('button', { name: 'Entrar' }).click();
    await p.getByText(/e-mail ou senha/i).waitFor();
    // O Bruno continua com a conta dele intacta.
    if ((await api(pB, '/api/account')).status !== 200) throw new Error('conta do Bruno afetada');
  });

  await step('sem erros no console', async () => {
    if (errors.length) throw new Error(errors.slice(0, 5).join(' || '));
  });

  await b.close();
  console.log('SECURITY E2E OK');
})();
