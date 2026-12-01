const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1600, height: 950 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/spyfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();
  const synced = () => p.getByTestId('sync-status').getByText(/Última coleta: \d/).waitFor({ timeout: 20000 });
  let meUrl;

  await step('menu, estado vazio e cota visível', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'SpySEO' }).click();
    await p.waitForURL(/\/spyseo$/);
    await p.getByText('Nenhum canal acompanhado').waitFor();
    await p.getByTestId('quota').getByText(/Cota da YouTube Data API hoje: 0 de 2\.000/).waitFor();
  });

  await step('adicionar o próprio canal (protagonista) e coletar', async () => {
    await p.getByRole('button', { name: 'Adicionar canal' }).click();
    const d = p.getByTestId('add-channel');
    await d.getByLabel('Canal do YouTube').fill('https://www.youtube.com/@meucanal');
    await d.getByLabel('Papel').selectOption('protagonist');
    await d.getByLabel('Categoria').fill('Finanças');
    await d.getByRole('button', { name: 'Adicionar', exact: true }).click();
    await p.waitForURL(/\/spyseo\/[0-9a-f-]{36}$/);
    meUrl = p.url();
    await p.getByRole('heading', { name: 'Meu Canal de Finanças' }).waitFor();
    await synced();
    const stats = p.getByLabel('Indicadores públicos');
    await stats.getByText('Inscritos').waitFor();
    await stats.getByText('8 mil').waitFor();
  });

  await step('métricas privadas só do próprio canal, identificadas como informadas', async () => {
    await tab('Métricas do seu canal');
    const m = p.getByTestId('owner-metrics');
    await m.getByLabel('CTR (%)').fill('4,5');
    await m.getByLabel('Impressões').fill('90000');
    await m.getByRole('button', { name: 'Registrar métricas' }).click();
    await m.getByRole('table', { name: 'Métricas informadas por você' }).getByText('4,5%').waitFor();
  });

  await step('sugerir concorrentes pela busca oficial e adicionar', async () => {
    await p.goto(B + '/spyseo', { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Adicionar canal' }).click();
    const d = p.getByTestId('add-channel');
    await d.getByRole('tab', { name: 'Sugerir por nicho' }).click();
    await d.getByText(/custa 101 unidades/).waitFor();
    await d.getByLabel('Nicho', { exact: true }).fill('finanças');
    await d.getByLabel('Temas').fill('investimentos');
    await d.getByRole('button', { name: 'Buscar canais' }).click();
    const list = d.getByRole('list', { name: 'Canais sugeridos' });
    await list.getByText('Investe Bem').waitFor();
    if (await list.getByText('Meu Canal de Finanças').count()) throw new Error('sugeriu canal já cadastrado');
    await list.getByText('inscritos ocultos').waitFor();
    for (const t of ['Finanças Claras', 'Investe Bem']) {
      await list.locator('li', { hasText: t }).getByRole('button', { name: 'Adicionar' }).click();
      await list.locator('li', { hasText: t }).waitFor({ state: 'detached' });
    }
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => { const c = [...document.querySelectorAll('[data-testid=spy-channel]')]; return c.length === 3 && c.every((e) => !e.textContent.includes('Coletando')); }, null, { timeout: 20000 });
    await p.getByTestId('quota').getByText(/hoje: (1\d\d) de/).waitFor();
  });

  await step('perfil do concorrente: vídeos, histórico do vídeo, evolução e períodos', async () => {
    await p.getByTestId('spy-channel').filter({ hasText: 'Finanças Claras' }).click();
    await synced();
    await tab('Vídeos');
    await p.getByLabel('Ordenar').selectOption('perDay');
    const rows = p.getByTestId('video-row');
    await rows.first().getByText('5 erros que te deixam sem dinheiro').waitFor();
    await rows.first().getByRole('button', { name: 'Histórico' }).click();
    await p.getByRole('figure', { name: 'Visualizações do vídeo por coleta' }).waitFor();
    await tab('Evolução');
    const fig = p.getByRole('figure', { name: 'Inscritos' });
    await fig.getByRole('button', { name: 'Ver tabela' }).click();
    await fig.getByRole('table', { name: 'Inscritos' }).waitFor();
    await p.getByTestId('periods').getByText('Vídeos publicados').waitFor();
    await p.getByTestId('periods').getByText(/Ainda não há coleta anterior/).waitFor();
  });

  await step('atualizar agora e histórico de monitoramento', async () => {
    await p.getByRole('button', { name: 'Atualizar agora' }).click();
    await p.getByTestId('sync-status').getByText('Coletando dados públicos…').waitFor().catch(() => {});
    await synced();
    await tab('Histórico');
    await p.getByRole('list', { name: 'Histórico de monitoramento' }).getByText('Canal adicionado como concorrente.').waitFor();
  });

  await step('análise de títulos: dados × interpretação × recomendações; cópia descartada', async () => {
    await tab('Análises');
    await p.getByTestId('title-stats').getByText(/Com números:/).waitFor();
    await p.getByRole('list', { name: 'Miniaturas' }).waitFor();
    await p.getByRole('button', { name: 'Análise de títulos' }).click();
    const r = p.getByTestId('report');
    await r.waitFor({ timeout: 20000 });
    await r.getByRole('region', { name: 'Dados coletados' }).getByRole('table', { name: 'Dados coletados por canal' }).getByText('Finanças Claras').waitFor();
    await r.getByRole('region', { name: 'Interpretação da IA' }).getByText('[teste] Número + benefício').waitFor();
    await r.getByRole('region', { name: 'Recomendações estratégicas' }).getByText('Orçamento a dois sem brigas').waitFor();
    if (await r.getByRole('region', { name: 'Recomendações estratégicas' }).getByText('7 hábitos financeiros que mudaram minha vida').count()) throw new Error('título copiado foi mantido');
    await r.getByRole('list', { name: 'Sugestões descartadas' }).getByText(/parecido demais/).waitFor();
    const href = await r.getByRole('link', { name: 'Baixar Markdown' }).getAttribute('href');
    const md = await p.request.get(B + href);
    if (!(await md.text()).includes('## Interpretação da IA')) throw new Error('markdown sem seções');
  });

  await step('comparação com gráficos e tabela; relatório estratégico salvo no projeto; Sigma', async () => {
    await api('POST', '/workspace/projects', { name: 'Canal de finanças' });
    await p.goto(B + '/spyseo', { waitUntil: 'networkidle' });
    await tab('Comparação');
    const c = p.getByTestId('comparison');
    const subs = c.getByRole('figure', { name: 'Inscritos' });
    await subs.getByText('não público').waitFor(); // Investe Bem oculta inscritos
    await subs.getByText('Seu canal').waitFor(); // legenda
    await c.getByRole('figure', { name: 'Vídeos por semana (90 dias)' }).waitFor();
    await c.getByRole('table', { name: 'Comparação detalhada' }).getByText('Investe Bem').waitFor();
    const rc = p.getByTestId('report-create');
    await rc.getByLabel('Tipo').selectOption('strategic');
    await rc.getByRole('button', { name: 'Gerar relatório' }).click();
    const r = p.getByTestId('report');
    await r.getByRole('region', { name: 'Interpretação da IA' }).getByText('[teste] Concorrentes publicam mais vídeos médios.').waitFor({ timeout: 20000 });
    await r.getByText(/Informado por você/).waitFor();
    await r.getByLabel('Salvar no projeto').selectOption({ label: 'Canal de finanças' });
    await r.getByRole('button', { name: 'Salvar', exact: true }).click();
    await r.getByText('Relatório salvo nos arquivos do projeto.').waitFor();
    const s = p.getByTestId('sigma-ask');
    await s.getByRole('button', { name: 'Enviar ao Sigma' }).click();
    await s.getByText('Projeto criado no Sigma.').waitFor({ timeout: 15000 });
  });

  await step('relatórios e monitoramento no painel', async () => {
    await tab('Relatórios');
    const list = p.getByRole('list', { name: 'Relatórios' });
    await list.getByText(/Relatório estratégico — /).waitFor();
    await list.getByText(/Análise de títulos — Finanças Claras/).click();
    await p.getByTestId('report').getByText('Orçamento a dois sem brigas').waitFor();
    await tab('Monitoramento');
    await p.getByRole('list', { name: 'Histórico de monitoramento' }).getByText(/Investe Bem/).first().waitFor();
    const projs = await api('GET', '/workspace/projects');
    const proj = (Array.isArray(projs) ? projs : projs.items).find((x) => x.name === 'Canal de finanças');
    const files = await api('GET', `/workspace/projects/${proj.id}/files`);
    if (!JSON.stringify(files).includes('Relatório estratégico')) throw new Error('arquivo do relatório não está no projeto');
  });

  await step('celular: sem rolagem horizontal', async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    for (const u of ['/spyseo', meUrl.replace(B, '')]) {
      await p.goto(B + u, { waitUntil: 'networkidle' });
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) throw new Error(`${u}: rolagem horizontal ${over}px`);
    }
    await p.setViewportSize({ width: 1600, height: 950 });
    await p.goto(B + '/spyseo', { waitUntil: 'networkidle' });
    await tab('Comparação');
    await p.getByTestId('comparison').getByRole('figure', { name: 'Inscritos' }).waitFor();
    await p.screenshot({ path: `${SP}/spyseo.png`, fullPage: true });
  });

  if (errors.length) { console.log('ERROS\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('SPYSEO OK');
  await b.close();
})();
