const { chromium, devices } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]);
      await p.screenshot({ path: `${SP}/tfail-${name.replace(/\W+/g, '-')}.png` });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  let projectId, teamId;

  await step('pré-condição: agentes e projeto', async () => {
    await p.goto(B + '/agentes', { waitUntil: 'networkidle' });
    for (const slug of ['research-agent', 'script-agent', 'seo-agent']) await api('POST', `/agents/catalog/${slug}/hire`);
    projectId = (await api('POST', '/sigma/projects', {})).id;
  });

  await step('lista vazia e navegação', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Teams', exact: true }).first().click();
    await p.waitForURL(/\/equipes$/);
    await p.getByText('Nenhuma equipe ativa').waitFor();
  });

  await step('cria equipe com sugestão do Sigma', async () => {
    await p.getByRole('button', { name: 'Nova equipe' }).click();
    await p.waitForURL(/\/equipes\/nova$/);
    await p.getByLabel('Nome').fill('Produção de Shorts');
    await p.getByLabel('Objetivo da equipe').fill('Séries de Shorts de finanças, da pesquisa aos metadados.');
    await p.getByRole('radio', { name: 'Ícone Clapperboard' }).click();
    await p.getByRole('radio', { name: 'Cor Vermelho' }).click();
    await p.getByRole('button', { name: 'Sugerir com o Sigma' }).click();
    await p.getByText(/Sugestão do Sigma: \[teste\]/).waitFor({ timeout: 10000 });
    await p.getByText(/Shorts Architect — \[teste\] Cortes verticais/).waitFor();
    await p.getByTestId('member-script-agent').getByRole('button', { name: 'Líder' }).waitFor();
    await p.getByLabel('Responsabilidade de SEO Agent').fill('Títulos, descrição e hashtags');
    await p.getByRole('radio', { name: /Aprovar plano/ }).click();
    await p.screenshot({ path: SP + '/teams-1-new.png' });
    await p.getByRole('button', { name: 'Criar equipe' }).click();
    await p.waitForURL(/\/equipes\/[0-9a-f-]{36}$/);
    teamId = p.url().split('/').pop();
    await p.getByRole('heading', { name: 'Produção de Shorts' }).waitFor();
    await p.getByTestId('team-member-script-agent').getByText('Líder').waitFor();
  });

  await step('associa a um projeto (Sigma usa a equipe)', async () => {
    await p.getByRole('tab', { name: 'Projetos' }).click();
    await p.getByRole('button', { name: /Escolha um projeto do Sigma/ }).click();
    await p.getByRole('option', { name: 'Novo projeto' }).click();
    await p.getByRole('button', { name: 'Associar', exact: true }).click();
    await p.getByText(/Equipe associada/).waitFor();
    await p.getByTestId('team-projects').getByText('Novo projeto').waitFor();
    const d = await api('GET', `/sigma/projects/${projectId}`);
    if (d.settings.selectionMode !== 'manual' || d.settings.manualAgents.length !== 3 || d.settings.autonomyLevel !== 'semi') throw new Error(JSON.stringify(d.settings));
  });

  await step('execução real acompanhada pela equipe', async () => {
    await api('POST', `/sigma/projects/${projectId}/plan`, {});
    await p.getByRole('tab', { name: /Visão geral/ }).click();
    await p.getByTestId('team-attention').getByText(/Aprovar o plano v1/).waitFor({ timeout: 15000 });
    await api('POST', `/sigma/projects/${projectId}/plan/approve`);
    await p.getByRole('tab', { name: /Tarefas/ }).click();
    await p.getByTestId('team-tasks').getByText('Em execução').waitFor({ timeout: 15000 });
    await p.screenshot({ path: SP + '/teams-2-tasks.png' });
    await p.getByTestId('team-tasks').getByText(/Concluídas · 3/).waitFor({ timeout: 40000 });
    await p.getByText(/Depende de:/).first().waitFor();
    await p.getByRole('tab', { name: /Visão geral/ }).click();
    await p.getByTestId('team-member-seo-agent').getByText('Concluído').waitFor();
    await p.getByTestId('team-attention').getByText(/Aprovar a entrega final/).waitFor();
    await p.screenshot({ path: SP + '/teams-3-overview.png' });
    await p.getByRole('tab', { name: 'Resultados e histórico' }).click();
    await p.getByTestId('team-contributions').getByText(/t3 — Títulos e tags/).waitFor();
    await p.getByTestId('team-events').getByText(/Associada ao projeto/).waitFor();
  });

  await step('equipe no Agent Canvas', async () => {
    await p.goto(B + '/canvas/' + projectId, { waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: 'Equipe' }).click();
    await p.getByText('Equipe · Produção de Shorts').waitFor();
    await p.getByTestId('canvas-node-agent-script-agent').getByText(/Líder · Produção de Shorts/).waitFor();
    await p.screenshot({ path: SP + '/teams-4-canvas.png' });
  });

  await step('pausar, reativar, duplicar e arquivar', async () => {
    await p.goto(B + '/equipes/' + teamId, { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Pausar' }).click();
    await p.getByRole('button', { name: 'Pausar equipe' }).click();
    await p.getByText('Equipe pausada.').waitFor();
    await p.getByRole('button', { name: 'Reativar' }).click();
    await p.getByText(/Equipe reativada/).waitFor();
    await p.getByRole('tab', { name: 'Configurações' }).click();
    await p.getByRole('radio', { name: /Automática/ }).click();
    await p.getByRole('button', { name: 'Salvar configurações' }).click();
    await p.getByText('Configurações salvas.').waitFor();
    if ((await api('GET', `/sigma/projects/${projectId}`)).settings.autonomyLevel !== 'autonomous') throw new Error('autonomia não aplicada');
    await p.getByRole('button', { name: 'Duplicar' }).click();
    await p.getByRole('heading', { name: 'Produção de Shorts (cópia)' }).waitFor();
    await p.getByRole('button', { name: 'Arquivar' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Arquivar' }).click();
    await p.getByText('Equipe arquivada.').waitFor();
    await p.goto(B + '/equipes', { waitUntil: 'networkidle' });
    await p.getByTestId(`team-card-${teamId}`).waitFor();
    await p.screenshot({ path: SP + '/teams-5-list.png' });
    await p.getByRole('tab', { name: 'Arquivadas' }).click();
    await p.getByText('Produção de Shorts (cópia)').waitFor();
  });

  await step('membros: remover agente sem trabalho pendente', async () => {
    await p.goto(B + '/equipes/' + teamId, { waitUntil: 'networkidle' });
    await p.getByRole('tab', { name: 'Membros' }).click();
    await p.getByRole('button', { name: 'Remover Research Agent' }).click();
    await p.getByText(/Agentes saindo da equipe/).waitFor();
    await p.getByRole('button', { name: 'Salvar membros' }).click();
    await p.getByText('Membros salvos. Projetos associados foram atualizados.').waitFor();
    await p.getByRole('tab', { name: /Visão geral/ }).click();
    if (await p.getByTestId('team-member-research-agent').count()) throw new Error('membro não removido');
  });

  await step('celular', async () => {
    const m = await b.newContext({ ...devices['iPhone 13'] });
    const mp = await m.newPage();
    await mp.goto(B + '/equipes/' + teamId, { waitUntil: 'networkidle' });
    await mp.getByTestId('team-detail').waitFor();
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    if (overflow) throw new Error('rolagem horizontal no celular');
    await mp.screenshot({ path: SP + '/teams-6-mobile.png' });
    await m.close();
  });

  if (errors.length) { console.log('ERROS DE CONSOLE:\n' + errors.join('\n')); await b.close(); process.exit(1); }
  await b.close();
  console.log('teams: tudo ok');
})();
