// UX e navegação global (Bloco 31): Dashboard com dados reais, cabeçalho (título da página,
// favorito, pesquisa Ctrl+K, atividades, notificações, perfil), barra lateral por categorias
// (recolher/expandir salvo no servidor, favoritos, projetos recentes, página atual), pesquisa
// global com filtro por categoria e ordenação, central de notificações com evento real
// (agente aguardando aprovação), preferências por usuário, módulos de admin ocultos para quem
// não é admin, isolamento da pesquisa entre contas, 404 e responsividade (sem rolagem horizontal).
const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await ctx.addCookies([{ name: 'sm_dev_user', value: 'demo-a', url: B }]);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/navfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data, page = p) => {
    const r = await page.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const stamp = Date.now().toString(36);
  const projName = `Império nav ${stamp}`;
  let projectId;

  await step('dados reais: projeto, agente e tarefa', async () => {
    await api('PUT', '/preferences', { favorites: [], sidebar: { collapsedGroups: [] }, notifications: { muted: [] }, view: { reduceMotion: false, density: 'comfortable' } });
    await api('POST', '/agents/catalog/research-agent/hire').catch(() => undefined);
    projectId = (await api('POST', '/workspace/projects', { name: projName, description: 'Projeto do teste de navegação global' })).id;
    const due = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    await api('POST', '/workspace/tasks', { projectId, title: `Roteiro ${stamp}`, dueDate: due });
  });

  await step('dashboard com dados reais', async () => {
    await p.goto(B + '/painel', { waitUntil: 'networkidle' });
    await p.getByTestId('page-title').filter({ hasText: 'Dashboard' }).waitFor();
    await p.getByText('Cresça o seu Império.').waitFor();
    await p.getByRole('link', { name: new RegExp(projName) }).first().waitFor();
    await p.getByText(`Roteiro ${stamp}`).waitFor();
    const tiles = await p.getByTestId('dashboard-tile').count();
    if (tiles !== 6) throw new Error('tiles ' + tiles);
    await p.screenshot({ path: `${SP}/nav-dashboard.png` });
  });

  await step('barra lateral: categorias, página atual e admin visível ao admin', async () => {
    for (const g of ['inicio', 'criar', 'agentes', 'crescer', 'operacao', 'admin']) await p.getByTestId(`nav-group-${g}`).waitFor();
    const cur = p.locator('nav a[aria-current="page"]');
    if (!(await cur.first().textContent()).includes('Dashboard')) throw new Error('página atual não marcada');
    await p.getByRole('link', { name: 'Admin Panel' }).waitFor();
    for (const m of ['Idea Studio', 'Sigma Agent', 'Agent Marketplace', 'AI Agent Studio', 'Agent Canvas', 'Teams', 'Projects & AI Workspace', 'SEO Master Workspace', 'Visual Production Studio', 'Voiceover Studio', 'Channel Architect', 'SEO Knowledge Studio', 'SpySEO', 'YouTube Analytics', 'File Manager']) {
      await p.locator('nav').getByRole('link', { name: m, exact: true }).first().waitFor();
    }
    await p.locator('nav').getByRole('link', { name: projName }).waitFor();
  });

  await step('recolher categoria (salvo no servidor)', async () => {
    await p.getByRole('button', { name: 'Crescimento' }).click();
    await p.locator('nav').getByRole('link', { name: 'SpySEO', exact: true }).waitFor({ state: 'detached' });
    await p.waitForTimeout(400);
    await p.reload({ waitUntil: 'networkidle' });
    const exp = await p.getByRole('button', { name: 'Crescimento' }).getAttribute('aria-expanded');
    if (exp !== 'false') throw new Error('não persistiu: ' + exp);
    const prefs = await api('GET', '/preferences');
    if (!prefs.sidebar.collapsedGroups.includes('crescer')) throw new Error('servidor sem o grupo recolhido');
    await p.getByRole('button', { name: 'Crescimento' }).click();
    await p.locator('nav').getByRole('link', { name: 'SpySEO', exact: true }).waitFor();
  });

  await step('pesquisa Ctrl+K abre projeto', async () => {
    await p.keyboard.press('Control+k');
    const pal = p.getByTestId('command-palette');
    await pal.waitFor();
    await p.keyboard.type(`nav ${stamp}`);
    await pal.getByTestId('palette-option').filter({ hasText: projName }).first().waitFor({ timeout: 10000 });
    await p.screenshot({ path: `${SP}/nav-palette.png` });
    await pal.getByTestId('palette-option').filter({ hasText: projName }).first().click();
    await p.waitForURL(new RegExp(`/projetos/${projectId}`));
  });

  await step('favorito pelo cabeçalho aparece na barra lateral', async () => {
    await p.getByTestId('favorite-toggle').click();
    const fav = p.locator('nav').getByText('Favoritos');
    await fav.waitFor();
    await p.waitForTimeout(400);
    await p.goto(B + '/arquivos', { waitUntil: 'networkidle' });
    await p.getByTestId('page-title').filter({ hasText: 'File Manager' }).waitFor();
    await fav.waitFor();
    const prefs = await api('GET', '/preferences');
    if (!prefs.favorites.includes('projetos')) throw new Error('favorito não salvo');
    if (!prefs.recentModules.includes('arquivos')) throw new Error('recentes não registrados');
  });

  await step('notificação real: agente aguardando aprovação', async () => {
    const t = await api('POST', '/workspace/tasks', { projectId, title: `Pesquisar temas ${stamp}`, agentSlug: 'research-agent' });
    await api('POST', `/workspace/tasks/${t.id}/delegate`);
    await p.getByRole('button', { name: /Notificações: \d+ não lida/ }).waitFor({ timeout: 40000 });
    await p.getByTestId('notifications-button').click();
    const d = p.getByRole('dialog', { name: 'Notificações' });
    await d.getByText(new RegExp(`Pesquisar temas ${stamp}`)).first().waitFor();
    await d.getByLabel('Categoria').selectOption('approvals');
    await d.getByText(new RegExp(`Pesquisar temas ${stamp}`)).first().waitFor();
    await p.screenshot({ path: `${SP}/nav-notifications.png` });
    await d.getByRole('button', { name: /^Marcar ".*" como lida$/ }).first().click();
    await d.getByLabel('Categoria').selectOption('');
    await p.waitForTimeout(800);
    const all = d.getByRole('button', { name: 'Marcar todas como lidas' });
    if (await all.isEnabled()) await all.click();
    await p.getByRole('button', { name: 'Notificações', exact: true }).waitFor({ timeout: 10000 });
    await p.keyboard.press('Escape');
    await d.waitFor({ state: 'detached' });
  });

  await step('atividades em andamento no cabeçalho', async () => {
    await p.getByTestId('activity-button').click();
    await p.getByRole('dialog', { name: /Atividades/ }).waitFor();
    await p.keyboard.press('Escape');
  });

  await step('página de pesquisa: categoria e ordenação', async () => {
    await p.goto(B + `/busca?q=${encodeURIComponent(stamp)}`, { waitUntil: 'networkidle' });
    await p.locator(`[data-testid=search-hit][href="/projetos/${projectId}"]`).waitFor();
    await p.getByTestId('search-hit').filter({ hasText: `Roteiro ${stamp}` }).first().waitFor();
    await p.getByRole('group', { name: 'Filtrar por categoria' }).getByRole('button', { name: /^Tarefas/ }).click();
    await p.waitForURL(/categoria=tasks/);
    await p.getByTestId('search-hit').filter({ hasText: `Roteiro ${stamp}` }).first().waitFor();
    if (await p.locator(`[data-testid=search-hit][href="/projetos/${projectId}"]`).count()) throw new Error('filtro de categoria ignorado');
    await p.getByRole('radio', { name: 'Data' }).click();
    await p.waitForURL(/ordem=data/);
    await p.goto(B + `/busca?q=zzzqqq${stamp}`, { waitUntil: 'networkidle' });
    await p.locator('[data-state="no_results"]').waitFor();
  });

  await step('preferências: notificações e animações', async () => {
    await p.goto(B + '/conta?aba=preferencias', { waitUntil: 'networkidle' });
    await p.getByTestId('preferences-panel').waitFor();
    if (!(await p.getByTestId('mute-approvals').isDisabled())) throw new Error('aprovações deveriam ser obrigatórias');
    // Caixas controladas pelo estado salvo (atualização otimista): clica e espera o novo estado.
    await p.getByTestId('mute-reports').click();
    await p.waitForFunction(() => !document.querySelector('[data-testid="mute-reports"]').checked);
    await p.getByTestId('reduce-motion').click();
    await p.waitForFunction(() => document.documentElement.dataset.reduceMotion === 'true');
    await p.waitForTimeout(400);
    const prefs = await api('GET', '/preferences');
    if (!prefs.notifications.muted.includes('reports') || !prefs.view.reduceMotion) throw new Error('não salvou');
    await api('PUT', '/preferences', { notifications: { muted: [] }, view: { reduceMotion: false } });
  });

  await step('404 dentro da plataforma mantém a navegação', async () => {
    await p.goto(B + '/projetos/00000000-0000-0000-0000-000000000000/nada', { waitUntil: 'networkidle' });
    await p.getByText('Página não encontrada').waitFor();
    await p.getByRole('link', { name: 'Ir para o Dashboard' }).click();
    await p.waitForURL(/\/painel/);
  });

  await step('outra conta: sem admin e sem resultados alheios', async () => {
    const c2 = await b.newContext({ viewport: { width: 1280, height: 800 } });
    await c2.addCookies([{ name: 'sm_dev_user', value: 'demo-b', url: B }]);
    const q = await c2.newPage();
    await q.goto(B + '/painel', { waitUntil: 'networkidle' });
    await q.getByTestId('page-title').waitFor();
    if (await q.getByRole('link', { name: 'Admin Panel' }).count()) throw new Error('admin visível para não admin');
    if (await q.getByTestId('nav-group-admin').count()) throw new Error('grupo admin visível');
    const r = await (await q.request.get(B + `/api/nav/search?q=${stamp}`)).json();
    if (r.items.length) throw new Error('vazou: ' + r.items.map((i) => i.title).join(', '));
    await c2.close();
  });

  await step('responsivo: celular, tablet e notebook sem rolagem horizontal', async () => {
    for (const vp of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1280, height: 800 }]) {
      const c = await b.newContext({ viewport: vp });
      await c.addCookies([{ name: 'sm_dev_user', value: 'demo-a', url: B }]);
      const m = await c.newPage();
      for (const url of ['/painel', `/projetos/${projectId}`, `/busca?q=${stamp}`, '/conta?aba=preferencias', '/workspace']) {
        await m.goto(B + url, { waitUntil: 'networkidle' });
        const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (over > 1) throw new Error(`rolagem horizontal em ${url} (${vp.width}px): ${over}`);
      }
      if (vp.width === 390) {
        await m.goto(B + '/painel', { waitUntil: 'networkidle' });
        await m.screenshot({ path: `${SP}/nav-mobile.png` });
        await m.getByTestId('notifications-button').click();
        const box = await m.getByRole('dialog', { name: 'Notificações' }).boundingBox();
        if (box.x < 0 || box.x + box.width > 390) throw new Error('popover fora da tela');
        await m.keyboard.press('Escape');
        await m.getByRole('button', { name: /Abrir menu|menu/i }).first().click();
        await m.getByRole('link', { name: 'File Manager' }).first().click();
        await m.waitForURL(/\/arquivos/);
      }
      await c.close();
    }
  });

  await step('teclado: pular para o conteúdo e foco visível', async () => {
    await p.goto(B + '/painel', { waitUntil: 'networkidle' });
    await p.keyboard.press('Tab');
    const skip = await p.evaluate(() => document.activeElement?.textContent);
    if (!/Pular para o conteúdo/.test(skip ?? '')) throw new Error('primeiro Tab: ' + skip);
    await p.keyboard.press('Enter');
    const id = await p.evaluate(() => document.activeElement?.id);
    if (id !== 'conteudo') throw new Error('foco não foi para o conteúdo: ' + id);
  });

  if (errors.length) { console.log('ERROS NO NAVEGADOR:\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('navegação global: tudo ok');
  await b.close();
})();
