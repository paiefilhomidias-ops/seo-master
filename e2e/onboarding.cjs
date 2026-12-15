// Primeiro uso (Bloco 34): visitante na raiz vai para a apresentação pública; termos, privacidade
// (marcados como rascunho) e central de ajuda abrem sem login; nenhum preço é publicado; o
// cadastro liga os termos e leva aos Primeiros passos; a lista reflete dados reais da conta
// (criar um projeto conclui o passo) e a API do onboarding exige sessão.
// Roda com AUTH_MODE=password (contas reais com senha), como a suíte de segurança.
const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
const API = 'http://localhost:4000';
const stamp = Date.now().toString(36);
const U = { name: 'Clara Inicial', email: `clara.${stamp}@exemplo.test`, password: 'frase longa da clara 2026' };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/onbfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }).catch(() => {});
      await b.close(); process.exit(1);
    }
  };
  const call = (path, init) => p.evaluate(async ([u, i]) => {
    const r = await fetch(u, i ? { ...i, headers: { 'content-type': 'application/json' } } : undefined);
    return { status: r.status, body: await r.json().catch(() => null) };
  }, ['/api' + path, init]);
  const noPrices = async () => {
    const text = await p.locator('body').innerText();
    if (/R\$\s?\d|US\$\s?\d|\$\s?\d+[.,]\d{2}|\/m[eê]s\b/i.test(text)) throw new Error('página pública mostra preço: ' + text.match(/.{0,30}(R\$|US\$|\$)\s?\d.{0,20}/)?.[0]);
  };

  await step('visitante na raiz vai para a apresentação pública', async () => {
    await p.goto(B + '/');
    await p.waitForURL(/\/bem-vindo$/, { timeout: 20000 });
    await p.getByRole('heading', { level: 1 }).waitFor();
    const mods = await p.getByTestId('welcome-module').count();
    if (mods < 10) throw new Error('módulos apresentados: ' + mods);
    await noPrices();
    for (const href of ['/termos', '/privacidade', '/ajuda']) {
      if (!(await p.locator(`footer a[href="${href}"]`).count())) throw new Error('rodapé sem ' + href);
    }
  });

  await step('termos e privacidade abrem sem login e estão marcados como rascunho', async () => {
    for (const path of ['/termos', '/privacidade']) {
      await p.goto(B + path);
      await p.getByTestId('draft-notice').waitFor();
      if (!/Rascunho/.test(await p.getByTestId('draft-notice').innerText())) throw new Error(path + ' sem aviso de rascunho');
      await noPrices();
    }
  });

  await step('central de ajuda: perguntas frequentes e canal de suporte honesto', async () => {
    await p.goto(B + '/ajuda');
    const faq = await p.getByTestId('help-faq').count();
    if (faq < 5) throw new Error('perguntas: ' + faq);
    await p.getByTestId('help-faq').first().locator('summary').click();
    const support = await p.getByTestId('help-support').innerText();
    if (!/suporte/i.test(support)) throw new Error('seção de suporte vazia');
  });

  await step('API do onboarding exige sessão', async () => {
    const r = await fetch(`${API}/api/nav/onboarding`);
    if (r.status !== 401) throw new Error('sem sessão respondeu ' + r.status);
  });

  await step('cadastro a partir da apresentação liga os termos e leva aos primeiros passos', async () => {
    await p.goto(B + '/bem-vindo');
    await p.getByRole('link', { name: 'Criar conta' }).first().click();
    await p.waitForURL(/\/cadastro\?next=%2Fcomecar/);
    await p.getByTestId('register-form').waitFor();
    if (!(await p.locator('[data-testid="register-form"] a[href="/termos"]').count())) throw new Error('cadastro sem link para os termos');
    if (!(await p.locator('[data-testid="register-form"] a[href="/privacidade"]').count())) throw new Error('cadastro sem link para a privacidade');
    await p.fill('#reg-name', U.name);
    await p.fill('#reg-email', U.email);
    await p.fill('#reg-password', U.password);
    await p.fill('#reg-confirm', U.password);
    await p.getByRole('checkbox').check();
    await p.getByRole('button', { name: 'Criar conta' }).click();
    await p.waitForURL(/\/comecar$/, { timeout: 20000 });
    await p.getByRole('heading', { name: 'Primeiros passos' }).waitFor();
  });

  let required = 0;
  await step('conta nova: nenhum passo concluído e integrações configuradas disponíveis', async () => {
    const r = await call('/nav/onboarding');
    if (r.status !== 200) throw new Error('onboarding ' + r.status);
    required = r.body.required;
    if (r.body.completed !== 0) throw new Error('conta nova com passos concluídos: ' + r.body.completed);
    const ids = r.body.steps.map((s) => s.id).join(',');
    if (ids !== 'channel,project,agent,conversation,analytics,knowledge,telegram') throw new Error('passos: ' + ids);
    for (const s of r.body.steps) if (s.done) throw new Error('passo concluído sem dados: ' + s.id);
    // O servidor de teste tem Google OAuth e bot do Telegram configurados.
    if (!r.body.steps.find((s) => s.id === 'analytics').available) throw new Error('analytics indisponível');
    if (!r.body.steps.find((s) => s.id === 'telegram').available) throw new Error('telegram indisponível');
    await p.getByTestId('onboarding-progress').filter({ hasText: `0 de ${required}` }).waitFor();
    const n = await p.getByTestId('onboarding-step').count();
    if (n !== 7) throw new Error('passos na tela: ' + n);
    if ((await p.locator('[data-testid="onboarding-step"][data-done="true"]').count()) !== 0) throw new Error('passo marcado sem dados');
  });

  await step('criar um projeto conclui o passo (dado real, não clique)', async () => {
    const r = await call('/workspace/projects', { method: 'POST', body: JSON.stringify({ name: `Primeiro projeto ${stamp}` }) });
    if (r.status !== 201 && r.status !== 200) throw new Error('criar projeto ' + r.status + ' ' + JSON.stringify(r.body));
    await p.reload();
    await p.locator('[data-testid="onboarding-step"][data-step="project"][data-done="true"]').waitFor();
    await p.getByTestId('onboarding-progress').filter({ hasText: `1 de ${required}` }).waitFor();
    await p.locator('[data-step="project"] a[href="/projetos"]').waitFor();
  });

  await step('primeiros passos aparecem na navegação', async () => {
    await p.goto(B + '/projetos');
    await p.locator('nav a[href="/comecar"]').first().waitFor();
  });

  if (errors.length) { console.log('ERROS NO NAVEGADOR:\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('primeiro uso: tudo ok');
  await b.close();
})();
