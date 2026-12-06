const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1600, height: 950 }, deviceScaleFactor: 1, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/ytafail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();
  const kpi = (key) => p.locator(`[data-testid=kpi][data-key=${key}]`);
  const synced = () => p.getByTestId('sync-status').getByText(/Sincronizado em \d/).waitFor({ timeout: 30000 });
  let url1;

  await step('menu e estado inicial (integração configurada, nenhum canal)', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'YouTube Analytics' }).click();
    await p.waitForURL(/\/metricas$/);
    await p.getByText('Nenhum canal conectado').waitFor();
    await p.getByTestId('connect').waitFor();
    if (await p.getByTestId('integration-pending').count()) throw new Error('integração aparece como pendente');
  });

  await step('cancelar no Google volta com aviso e nada conectado', async () => {
    await p.getByRole('link', { name: 'Conectar com o Google' }).click();
    await p.getByText('Escolha uma conta (simulação de teste)').waitFor();
    await p.getByRole('link', { name: 'Cancelar' }).click();
    await p.waitForURL(/\/metricas\?erro=/);
    await p.getByText('Você cancelou a autorização no Google. Nada foi conectado.').waitFor();
    await p.getByText('Nenhum canal conectado').waitFor();
  });

  await step('conectar com receita (OAuth + PKCE) e sincronizar', async () => {
    await p.getByLabel(/Incluir receita estimada/).check();
    await p.getByRole('link', { name: 'Conectar com o Google' }).click();
    await p.getByRole('link', { name: 'Finanças Simples', exact: true }).click();
    await p.waitForURL(/\/metricas\/[0-9a-f-]{36}/, { timeout: 20000 });
    url1 = p.url().split('?')[0];
    await p.getByRole('heading', { name: 'Finanças Simples' }).waitFor();
    await synced();
  });

  await step('painel: indicadores com fonte, comparação e disponibilidade', async () => {
    await p.getByTestId('dashboard').waitFor({ timeout: 20000 });
    await p.getByTestId('period').getByText(/Período analisado:/).waitFor();
    for (const k of ['views', 'engagedViews', 'subscribers', 'netSubscribers', 'estimatedMinutesWatched', 'averageViewDuration', 'averageViewPercentage', 'estimatedRevenue']) {
      if ((await kpi(k).getAttribute('data-status')) !== 'available') throw new Error(`${k} indisponível`);
    }
    if (!['available', 'partial'].includes(await kpi('impressions').getAttribute('data-status'))) throw new Error('impressões indisponíveis');
    await kpi('views').getByText(/vs\. anterior/).waitFor();
    await kpi('impressionsCtr').locator('p', { hasText: /· YouTube Reporting API/ }).waitFor();
    await kpi('estimatedMinutesWatched').click();
    await p.getByRole('figure', { name: 'Tempo de exibição — evolução diária' }).waitFor();
    await p.getByRole('figure', { name: 'Tempo de exibição — evolução diária' }).getByRole('button', { name: 'Ver tabela' }).click();
    await p.getByRole('table', { name: 'Tempo de exibição — evolução diária' }).waitFor();
    await p.getByRole('figure', { name: 'Visualizações por tipo de conteúdo' }).getByText('Shorts', { exact: true }).waitFor();
  });

  await step('filtros: período, tipo, vídeo e exportação CSV', async () => {
    const f = p.getByTestId('filters');
    await f.getByRole('radio', { name: '7 dias' }).click();
    await p.getByTestId('period').getByText(/Período analisado:/).waitFor();
    await f.getByRole('radio', { name: 'Shorts' }).click();
    await p.locator('[data-testid=kpi][data-key=subscribers][data-status=not_applicable]').waitFor({ timeout: 15000 });
    await f.getByRole('radio', { name: 'Personalizado' }).click();
    await f.getByLabel('Início do período').fill('2026-10-01');
    await f.getByLabel('Fim do período').fill('2026-10-15');
    await p.getByTestId('period').getByText(/01\/10\/2026 a 15\/10\/2026/).waitFor({ timeout: 15000 });
    await f.getByRole('radio', { name: '28 dias' }).click();
    await f.getByRole('radio', { name: 'Vídeos longos' }).click();
    const sel = p.getByLabel('Vídeo', { exact: true });
    await p.waitForFunction(() => document.querySelectorAll('#dash-video option').length > 2, null, { timeout: 15000 });
    const val = await sel.locator('option').nth(1).getAttribute('value');
    await sel.selectOption(val);
    await p.getByTestId('period').getByText(/filtrado por vídeos/).waitFor({ timeout: 15000 });
    const href = await p.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href');
    const r = await p.request.get(B + href);
    if (!r.ok() || !(r.headers()['content-type'] || '').includes('text/csv')) throw new Error('CSV ' + r.status());
    if (!(await r.text()).includes('Dia,')) throw new Error('CSV sem cabeçalho');
  });

  await step('vídeos: lista, comparação do mesmo tipo e página do vídeo com retenção', async () => {
    await tab('Vídeos');
    const rows = p.getByTestId('video-row');
    await rows.first().waitFor({ timeout: 15000 });
    await rows.nth(0).getByRole('checkbox').check();
    await rows.nth(1).getByRole('checkbox').check();
    await p.getByRole('button', { name: 'Comparar selecionados (2)' }).click();
    await p.getByRole('button', { name: 'Comparar vídeos' }).click();
    await p.getByRole('table', { name: 'Comparação de vídeos' }).waitFor({ timeout: 15000 });
    await p.getByRole('button', { name: 'Comparar períodos' }).click();
    await p.getByRole('table', { name: 'Comparação de períodos' }).getByText('Visualizações', { exact: true }).waitFor({ timeout: 15000 });
    await tab('Vídeos');
    await p.getByTestId('video-row').first().getByRole('button').first().click();
    await p.waitForURL(/\/videos\//);
    await p.getByTestId('video-page').waitFor({ timeout: 20000 });
    await p.getByTestId('lifetime').getByText('Desde a publicação').waitFor();
    await p.getByRole('figure', { name: 'Retenção de público' }).waitFor();
    await p.getByRole('figure', { name: 'Retenção de público' }).getByText('100%', { exact: true }).waitFor();
    await p.getByRole('button', { name: 'Voltar ao canal' }).click();
    await p.waitForURL(url1);
  });

  await step('Shorts: indicadores próprios, frequência × resultado e lista', async () => {
    await tab('Shorts');
    const s = p.getByTestId('shorts');
    await s.waitFor({ timeout: 15000 });
    await s.getByRole('figure', { name: 'Shorts publicados por semana' }).waitFor();
    await s.getByRole('figure', { name: 'Visualizações de Shorts por semana' }).waitFor();
    await s.getByTestId('video-row').first().getByText('Short').waitFor();
  });

  await step('histórico: evolução, publicações e marcos', async () => {
    await tab('Histórico');
    const h = p.getByTestId('history');
    await h.getByRole('figure', { name: 'Visualizações por mês' }).waitFor({ timeout: 15000 });
    await h.getByRole('list', { name: 'Marcos' }).getByText('Canal criado').waitFor();
    await h.getByRole('figure', { name: 'De onde vieram as visualizações recentes' }).waitFor();
  });

  await step('relatório inteligente: fatos × hipóteses, PDF e CSV', async () => {
    await tab('Relatórios');
    await p.getByRole('button', { name: 'Gerar relatório' }).click();
    const r = p.getByTestId('report');
    await r.getByRole('region', { name: 'Análise da IA' }).getByText('[teste] As visualizações cresceram').waitFor({ timeout: 30000 });
    // "fato" sem evidência vira hipótese no servidor
    await r.getByRole('list', { name: 'Abaixo do esperado' }).getByText('hipótese').waitFor();
    await r.getByRole('list', { name: 'Fatos' }).getByText(/^F1$/).waitFor();
    for (const [name, type, magic] of [['Baixar PDF', 'application/pdf', '%PDF'], ['Baixar CSV', 'text/csv', '﻿']]) {
      const href = await r.getByRole('link', { name }).getAttribute('href');
      const res = await p.request.get(B + href, { timeout: 90000 });
      if (!res.ok() || !(res.headers()['content-type'] || '').includes(type)) throw new Error(`${name}: ${res.status()}`);
      const body = await res.body();
      if (!body.toString('utf8', 0, 4).startsWith(magic)) throw new Error(`${name}: conteúdo inesperado`);
    }
  });

  await step('segundo canal, seletor de canal e comparação entre canais', async () => {
    await p.goto(B + '/metricas', { waitUntil: 'networkidle' });
    await p.getByLabel(/Incluir receita estimada/).uncheck();
    await p.getByRole('link', { name: 'Conectar com o Google' }).click();
    await p.getByRole('link', { name: 'Finanças Simples Cortes' }).click();
    await p.waitForURL(/\/metricas\/[0-9a-f-]{36}/, { timeout: 20000 });
    await synced();
    await kpi('estimatedRevenue').getByText('Sem permissão').waitFor({ timeout: 15000 });
    await p.getByLabel('Canal analisado').selectOption({ label: 'Finanças Simples' });
    await p.waitForURL(url1);
    await tab('Comparar');
    await p.getByRole('group', { name: 'Canais na comparação' }).getByText('Finanças Simples Cortes').click();
    await p.getByRole('button', { name: 'Comparar canais' }).click();
    await p.getByTestId('compare').getByRole('figure', { name: 'Horas assistidas' }).waitFor({ timeout: 15000 });
  });

  await step('permissões dos agentes, histórico da integração e desconexão mantendo dados', async () => {
    await tab('Conexão e permissões');
    const c = p.getByTestId('connection-tab');
    await c.getByRole('list', { name: 'Permissões concedidas' }).getByText('Relatórios de receita estimada (somente leitura)').waitFor();
    await c.getByRole('list', { name: 'Compartilhamento com agentes' }).getByText('Thumbnail Architect').click();
    await c.getByRole('list', { name: 'Histórico da integração' }).getByText(/Compartilhamento com agentes atualizado: thumbnail/).waitFor({ timeout: 15000 });
    await c.getByRole('button', { name: 'Desconectar e manter dados' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Desconectar' }).click();
    // Bloco 28: a desconexão é operação sensível — o servidor pede aprovação explícita.
    await p.getByTestId('approval-dialog').getByText(/YouTube Analytics/).first().waitFor();
    await p.getByTestId('approval-confirm').click();
    await p.getByText('Canal desconectado: mostrando os dados já coletados.').waitFor({ timeout: 15000 });
    await tab('Painel');
    await p.getByText(/Canal sem autorização ativa/).waitFor({ timeout: 20000 });
    if ((await kpi('views').getAttribute('data-status')) !== 'available') throw new Error('dados mantidos não aparecem');
  });

  await step('celular: sem rolagem horizontal', async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    for (const u of ['/metricas', url1.replace(B, '')]) {
      await p.goto(B + u, { waitUntil: 'networkidle' });
      await p.waitForTimeout(800);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) throw new Error(`${u}: rolagem horizontal ${over}px`);
    }
    await p.setViewportSize({ width: 1600, height: 950 });
    await p.goto(url1, { waitUntil: 'networkidle' });
    await p.getByTestId('dashboard').waitFor({ timeout: 20000 });
    await p.screenshot({ path: `${SP}/analytics.png`, fullPage: true });
  });

  if (errors.length) { console.log('ERROS\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('ANALYTICS OK');
  await b.close();
})();
