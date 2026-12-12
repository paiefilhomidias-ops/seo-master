const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push('pageerror ' + e.message));
  p.on('console', m => m.type() === 'error' && errors.push('console ' + m.text()));
  const step = async (name, fn) => { try { await fn(); console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]); await p.screenshot({ path: `${SP}/fail-${name.replace(/\W+/g,'-')}.png` }); throw e; } };

  await step('home vazio', async () => {
    await p.goto(B + '/ideias', { waitUntil: 'networkidle' });
    await p.getByRole('heading', { name: 'Qual é a sua próxima ideia?' }).waitFor();
    await p.screenshot({ path: SP + '/ideas-1-home.png' });
  });
  await step('envia ideia com anexo', async () => {
    await p.getByTestId('attachment-input').setInputFiles(require('path').join(__dirname, 'fixtures/referencias.md'));
    await p.getByText('referencias.md').waitFor();
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('Quero uma série de Shorts de finanças. Nada de indicar investimentos.');
    await p.keyboard.press('Enter');
    await p.getByText('[teste] Qual é o objetivo principal').waitFor({ timeout: 15000 });
    if (!/\/ideias\/[0-9a-f-]{36}$/.test(p.url())) throw new Error('URL não mudou: ' + p.url());
    await p.getByText('1 de 10').or(p.getByText('2 de 10')).or(p.getByText('3 de 10')).first().waitFor();
    await p.screenshot({ path: SP + '/ideas-2-interview.png' });
  });
  await step('rascunho salvo localmente', async () => {
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('rascunho');
    await p.reload({ waitUntil: 'networkidle' });
    const v = await p.getByRole('textbox', { name: 'Mensagem' }).inputValue();
    if (v !== 'rascunho') throw new Error('rascunho perdido: ' + v);
  });
  await step('briefing gerado', async () => {
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('Ganhar inscritos, público de 18 a 25 anos. Gosto de legendas grandes.');
    await p.keyboard.press('Enter');
    await p.getByText('Briefing · v1').waitFor({ timeout: 15000 });
    const name = await p.locator('#briefing-name').inputValue();
    if (!name.includes('Finanças')) throw new Error('nome: ' + name);
    // anexo, restrição e preferência preservados no painel
    await p.getByLabel('Uso de referencias.md').waitFor();
    await p.locator('input[value="Não indicar investimentos específicos"]').waitFor();
    await p.screenshot({ path: SP + '/ideas-3-briefing.png' });
  });
  await step('ajuste pelo chat cria v2', async () => {
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('Prefiro 30 segundos.');
    await p.keyboard.press('Enter');
    await p.getByText('Briefing · v2').waitFor({ timeout: 15000 });
  });
  await step('edição manual com autosave', async () => {
    await p.locator('#briefing-visualStyle').fill('Fundo preto, tipografia branca e destaques vermelhos');
    await p.getByText('Salvo', { exact: true }).waitFor({ timeout: 5000 });
  });
  await step('confirma e envia ao Sigma', async () => {
    await p.getByRole('button', { name: 'Confirmar briefing' }).click();
    await p.getByRole('button', { name: 'Enviar para Sigma Agent' }).click();
    await p.getByText(/Enviado ao Sigma Agent\. Projeto/).waitFor({ timeout: 10000 });
    await p.getByRole('button', { name: 'Criar novo projeto a partir desta ideia' }).waitFor();
    await p.screenshot({ path: SP + '/ideas-4-sent.png' });
  });
  let ideaUrl = p.url();
  await step('pacote do Sigma completo', async () => {
    const id = ideaUrl.split('/').pop();
    const idea = await (await p.request.get(B + '/api/ideas/' + id)).json();
    const ctx = await (await p.request.get(B + '/api/projects/' + idea.projectId + '/context')).json();
    const checks = {
      transcript: ctx.interview.transcript.filter(m => m.kind !== 'event').length === idea.messages.filter(m => m.kind !== 'event').length,
      attachment: ctx.attachments.length === 1 && ctx.attachments[0].name === 'referencias.md',
      excerpt: (ctx.attachments[0].textExcerpt || '').includes('cortes secos'),
      constraint: ctx.userDirectives.constraints.includes('Não indicar investimentos específicos'),
      preference: ctx.userDirectives.preferences.includes('Legendas grandes'),
      manualEdit: ctx.briefing.visualStyle.startsWith('Fundo preto'),
    };
    console.log('     ' + JSON.stringify(checks));
    if (Object.values(checks).some(v => !v)) throw new Error('pacote incompleto');
  });
  await step('duplicar e excluir pelo histórico', async () => {
    await p.getByRole('button', { name: /Ações de/ }).first().click({ force: true });
    await p.getByRole('menuitem', { name: 'Duplicar' }).click();
    await p.getByText(/Cópia de/).first().waitFor();
    await p.getByRole('button', { name: /Ações de Cópia de/ }).first().click({ force: true });
    await p.getByRole('menuitem', { name: 'Excluir' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
    await p.waitForURL(B + '/ideias');
    await p.waitForTimeout(500);
    if (await p.getByText(/Cópia de/).count()) throw new Error('cópia ainda visível');
  });
  await step('isolamento: Usuário B não vê ideias de A', async () => {
    await ctx.addCookies([{ name: 'sm_dev_user', value: 'demo-b', url: B }]);
    await p.goto(B + '/ideias', { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Perfil de Usuário Demo B' }).waitFor();
    await p.getByText('Suas ideias aparecerão aqui').waitFor();
    const r = await p.request.get(ideaUrl.replace('/ideias/', '/api/ideas/'));
    if (r.status() !== 404) throw new Error('status ' + r.status());
  });
  await step('mobile: gaveta do briefing', async () => {
    await ctx.addCookies([{ name: 'sm_dev_user', value: 'demo-a', url: B }]);
    const m = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    m.on('pageerror', e => errors.push('mobile ' + e.message));
    await m.goto(ideaUrl, { waitUntil: 'networkidle' });
    await m.getByText(/Enviado ao Sigma Agent\. Projeto/).waitFor();
    await m.screenshot({ path: SP + '/ideas-5-mobile.png' });
    await m.getByRole('button', { name: 'Briefing', exact: true }).click();
    await m.locator('#briefing-name').waitFor();
    await m.screenshot({ path: SP + '/ideas-6-mobile-briefing.png' });
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (overflow) throw new Error('overflow horizontal');
  });
  console.log('errors: ' + JSON.stringify(errors));
  await b.close();
})().catch(() => process.exit(1));
