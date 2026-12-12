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
  const step = async (name, fn) => { try { await fn(); console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]); await p.screenshot({ path: `${SP}/mfail-${name.replace(/\W+/g,'-')}.png` }); await b.close(); process.exit(1); } };
  const credits = async () => (await (await p.request.get(B + '/api/session')).json()).credits.balance;

  await step('primeira experiência: criar ou contratar', async () => {
    await p.goto(B + '/agentes', { waitUntil: 'networkidle' });
    await p.getByText('Monte sua equipe de agentes').waitFor();
    await p.getByText('Criar meu próprio agente').waitFor();
    await p.screenshot({ path: SP + '/mk-1-first.png' });
    await p.getByText('Contratar um agente pronto').click();
    await p.waitForURL(B + '/agentes/marketplace');
  });
  await step('explorar: cinco agentes, busca e filtro', async () => {
    await p.getByRole('heading', { name: 'Agent Marketplace' }).waitFor();
    for (const n of ['Script Agent', 'SEO Agent', 'Thumbnail Architect', 'Research Agent', 'Shorts Architect']) await p.getByText(n, { exact: true }).first().waitFor();
    await p.screenshot({ path: SP + '/mk-2-explore.png' });
    await p.getByPlaceholder(/Buscar por nome ou capacidade/).fill('legendas');
    await p.waitForTimeout(200);
    if (await p.getByRole('link', { name: /Script Agent —/ }).count()) throw new Error('busca não filtrou');
    await p.getByRole('link', { name: /Shorts Architect —/ }).waitFor();
    await p.getByPlaceholder(/Buscar por nome ou capacidade/).fill('');
    await p.getByRole('button', { name: 'Pesquisa', exact: true }).click();
    await p.getByRole('link', { name: /Research Agent —/ }).waitFor();
    if (await p.getByRole('link', { name: /SEO Agent —/ }).count()) throw new Error('filtro não aplicou');
  });
  await step('página do agente, pré-visualização e contratação gratuita', async () => {
    const before = await credits();
    await p.getByRole('link', { name: /Research Agent —/ }).click();
    await p.waitForURL(/marketplace\/research-agent/);
    for (const t of ['Principais capacidades', 'Ferramentas', 'Modelos de IA utilizados', 'Exemplos de tarefas', 'Limitações', 'Integrações compatíveis', 'Condições de utilização']) await p.getByText(t, { exact: true }).waitFor();
    await p.getByRole('button', { name: 'Visualizar como o agente trabalha' }).click();
    await p.getByRole('dialog').getByText('Instruções do agente').waitFor();
    await p.screenshot({ path: SP + '/mk-3-preview.png' });
    await p.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
    await p.getByRole('button', { name: 'Contratar grátis' }).click();
    await p.getByText('Contratado').first().waitFor();
    await p.screenshot({ path: SP + '/mk-4-detail.png' });
    if ((await credits()) !== before) throw new Error('contratar consumiu créditos');
  });
  await step('contrata mais dois pelos cards', async () => {
    await p.goto(B + '/agentes/marketplace', { waitUntil: 'networkidle' });
    for (const n of ['Script Agent', 'SEO Agent']) {
      await p.getByRole('link', { name: new RegExp(n + ' —') }).getByRole('button', { name: 'Contratar grátis' }).click();
      await p.getByRole('link', { name: new RegExp(n + ' —') }).getByText('Contratado').waitFor();
    }
  });
  await step('meus agentes: lista, desativar e ativar', async () => {
    await p.getByRole('link', { name: 'Meus Agentes', exact: true }).click();
    await p.getByRole('heading', { name: 'Meus Agentes' }).waitFor();
    await p.getByText('Research Agent').waitFor();
    await p.screenshot({ path: SP + '/mk-5-mine.png' });
    const card = p.locator('div').filter({ hasText: /^SEO Agent/ }).first();
    await p.getByRole('button', { name: 'Desativar' }).nth(2).click();
    await p.getByText('Desativado').first().waitFor();
    await p.getByRole('button', { name: 'Ativar' }).first().click();
    await p.waitForTimeout(300);
    void card;
  });
  await step('conversa individual consome créditos e aparece no histórico', async () => {
    const before = await credits();
    const hires = await (await p.request.get(B + '/api/agents/hires')).json();
    const script = hires.find((h) => h.agent.slug === 'script-agent');
    await p.goto(B + '/agentes/meus/' + script.hireId, { waitUntil: 'networkidle' });
    await p.getByText('Converse com o Script Agent').waitFor();
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('Crie um gancho para finanças');
    await p.keyboard.press('Enter');
    await p.getByText('Gancho:').waitFor({ timeout: 10000 });
    await p.waitForURL(/\?c=/);
    const after = await credits();
    if (!(after < before)) throw new Error(`créditos não mudaram: ${before} -> ${after}`);
    await p.getByRole('tab', { name: 'Uso' }).click();
    await p.getByText('Conversa individual').waitFor();
    await p.screenshot({ path: SP + '/mk-6-chat.png' });
    await p.getByRole('tab', { name: 'Configurações' }).click();
    await p.getByLabel('Instruções adicionais').fill('Use linguagem informal.');
    await p.getByRole('button', { name: 'Salvar' }).click();
    await p.getByText('Atualizado.').waitFor();
  });
  await step('studio (preparado)', async () => {
    await p.goto(B + '/agentes/studio', { waitUntil: 'networkidle' });
    await p.getByText('AI Agent Studio', { exact: true }).first().waitFor();
  });
  await step('mobile: marketplace', async () => {
    const m = await b.newPage({ ...devices['iPhone 13'] });
    m.on('pageerror', e => errors.push('mobile ' + e.message));
    await m.goto(B + '/agentes/marketplace', { waitUntil: 'networkidle' });
    await m.waitForTimeout(400);
    await m.screenshot({ path: SP + '/mk-7-mobile.png' });
    if (await m.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('overflow');
  });
  console.log('errors: ' + JSON.stringify(errors));
  await b.close();
})();
