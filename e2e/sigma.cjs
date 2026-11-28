const { chromium, devices } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push('pageerror ' + e.message));
  p.on('console', m => m.type() === 'error' && errors.push('console ' + m.text()));
  const step = async (name, fn) => { try { await fn(); console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]); await p.screenshot({ path: `${SP}/sfail-${name.replace(/\W+/g,'-')}.png` }); await b.close(); process.exit(1); } };

  await step('contrata agentes (pré-condição)', async () => {
    await p.goto(B + '/agentes', { waitUntil: 'networkidle' });
    for (const slug of ['research-agent', 'script-agent', 'seo-agent']) {
      const r = await p.request.post(B + '/api/agents/catalog/' + slug + '/hire');
      if (!r.ok()) throw new Error('hire ' + slug + ' ' + r.status());
    }
  });
  await step('idea studio -> sigma', async () => {
    await p.goto(B + '/ideias', { waitUntil: 'networkidle' });
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('Série de Shorts de finanças. Nada de indicar investimentos.');
    await p.keyboard.press('Enter');
    await p.getByText('[teste] Qual é o objetivo principal').waitFor({ timeout: 15000 });
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('Ganhar inscritos, público jovem, legendas grandes.');
    await p.keyboard.press('Enter');
    await p.getByRole('button', { name: 'Confirmar briefing' }).click({ timeout: 15000 });
    await p.getByRole('button', { name: 'Enviar para Sigma Agent' }).click();
    await p.getByRole('button', { name: 'Abrir no Sigma' }).click({ timeout: 15000 });
    await p.waitForURL(/\/sigma\/[0-9a-f-]{36}$/);
  });
  await step('sigma recebe e planeja', async () => {
    await p.getByText(/Recebi o briefing/).waitFor({ timeout: 15000 });
    await p.getByText(/Elaborei o plano \(v1\)/).waitFor({ timeout: 15000 });
    await p.getByRole('button', { name: 'Aprovar plano e iniciar' }).waitFor();
    await p.getByText('Aguardando você').waitFor();
    await p.waitForTimeout(400);
    await p.screenshot({ path: SP + '/sigma-1-plan.png' });
  });
  await step('recomendação do Sigma: contratar e adicionar', async () => {
    await p.getByText('O Sigma recomenda').waitFor();
    await p.getByText('Shorts Architect').first().waitFor();
    await p.getByRole('button', { name: 'Contratar e adicionar' }).click();
    await p.getByText('O Sigma recomenda').waitFor({ state: 'detached', timeout: 10000 });
    const id = p.url().split('/').pop();
    const d = await (await p.request.get(B + '/api/sigma/projects/' + id)).json();
    if (!d.authorizedAgents.some((a) => a.slug === 'shorts-architect')) throw new Error('não autorizado');
  });
  await step('edita o plano (nova versão)', async () => {
    await p.getByRole('button', { name: 'Editar plano' }).click();
    await p.getByLabel('Título de t3').fill('Títulos, descrição e tags');
    await p.getByRole('button', { name: 'Salvar nova versão' }).click();
    await p.getByText(/Registrei sua edição do plano \(v2\)/).waitFor({ timeout: 10000 });
  });
  await step('ajustes: modos e equipe', async () => {
    await p.getByRole('tab', { name: 'Ajustes' }).click();
    await p.getByRole('radio', { name: 'Manual' }).waitFor();
    await p.getByRole('radio', { name: 'Com aprovação' }).waitFor();
    await p.getByText('Consumo real').waitFor();
    await p.getByRole('tab', { name: /Plano/ }).click();
  });
  await step('aprova e acompanha a execução', async () => {
    await p.getByRole('button', { name: 'Aprovar plano e iniciar' }).click();
    await p.getByText('Plano v2 aprovado. Execução iniciada.').waitFor({ timeout: 10000 });
    await p.getByRole('tab', { name: /Execução/ }).click();
    await p.getByText(/Executando|Em revisão pelo Sigma/).first().waitFor({ timeout: 10000 });
    await p.waitForTimeout(300);
    await p.screenshot({ path: SP + '/sigma-2-running.png' });
  });
  await step('revisão pedida pelo Sigma e entrega consolidada', async () => {
    await p.getByText(/Concluí a consolidação/).waitFor({ timeout: 40000 });
    await p.getByRole('tab', { name: /Execução/ }).click();
    await p.getByText(/Sigma pediu revisão de t3/).waitFor();
    await p.getByRole('button', { name: /t3/ }).click();
    await p.getByText('Avaliação do Sigma').waitFor();
    await p.screenshot({ path: SP + '/sigma-3-review.png' });
    await p.getByRole('tab', { name: /Entrega/ }).click();
    await p.getByText('[teste] Kit de lançamento — Finanças em 60 segundos').waitFor();
    await p.screenshot({ path: SP + '/sigma-4-delivery.png' });
  });
  await step('aprova entrega', async () => {
    await p.getByRole('button', { name: 'Aprovar entrega' }).click();
    await p.getByText('Entrega final aprovada.').waitFor({ timeout: 10000 });
    await p.getByText(/^Entregue · /).first().waitFor();
  });
  await step('memória e conversa', async () => {
    await p.getByRole('tab', { name: 'Memória' }).click();
    await p.getByText('Não indicar investimentos específicos').first().waitFor();
    await p.getByText('[teste] Manter frases curtas').first().waitFor();
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('Como está o andamento?');
    await p.keyboard.press('Enter');
    await p.getByText('[teste] O projeto está em andamento conforme o registro de atividades.').waitFor({ timeout: 10000 });
  });
  await step('canvas: grafo de execução real', async () => {
    const id = p.url().split('/').pop();
    const g = await (await p.request.get(B + '/api/sigma/projects/' + id + '/execution')).json();
    if (g.nodes.length !== 3 || g.edges.length !== 2 || g.deliverables.length !== 3) throw new Error(JSON.stringify(g).slice(0, 300));
  });
  await step('mobile', async () => {
    const m = await b.newPage({ ...devices['iPhone 13'] });
    m.on('pageerror', e => errors.push('mobile ' + e.message));
    await m.goto(p.url(), { waitUntil: 'networkidle' });
    await m.waitForTimeout(600);
    await m.screenshot({ path: SP + '/sigma-5-mobile.png' });
    await m.getByRole('button', { name: 'Projeto' }).click();
    await m.waitForTimeout(500);
    await m.screenshot({ path: SP + '/sigma-6-mobile-panel.png' });
    if (await m.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('overflow');
  });
  console.log('errors: ' + JSON.stringify(errors));
  await b.close();
})();
