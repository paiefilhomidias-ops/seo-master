const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/chfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const composer = () => p.getByRole('textbox', { name: 'Mensagem' });
  const say = async (text, expectReply) => {
    await composer().fill(text);
    await p.keyboard.press('Enter');
    await p.getByText(expectReply).waitFor({ timeout: 15000 });
  };
  const stepBtn = (label) => p.getByRole('list', { name: 'Etapas' }).getByRole('button', { name: new RegExp(label) });
  let channelUrl;

  await step('pré-condição: agente contratado', async () => {
    await p.goto(B + '/agentes', { waitUntil: 'networkidle' });
    await api('POST', '/agents/catalog/script-agent/hire');
  });

  await step('criar canal: entrevista adaptativa com respostas salvas', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Channel Architect' }).click();
    await p.waitForURL(/\/canais$/);
    await p.getByText('Nenhum canal ainda').waitFor();
    await p.getByRole('button', { name: 'Criar canal' }).first().click();
    await p.getByRole('dialog').getByRole('button', { name: 'Iniciar entrevista' }).click();
    await p.waitForURL(/\/canais\/[0-9a-f-]{36}\/arquiteto\?s=/);
    channelUrl = p.url().replace(/\/arquiteto.*$/, '');
    await p.getByText('Vamos construir o seu canal.', { exact: false }).waitFor();
    await say('Um canal de finanças para quem está começando', /Finanças para quem está começando é um ótimo recorte/);
    await p.getByTestId('topic-niche').getByText('Finanças pessoais').waitFor();
    await say('Jovens no primeiro emprego, entre 18 e 28 anos', /qual é o principal objetivo do canal/);
    await say('Quero monetizar com afiliados', /Já tenho o suficiente para construir o posicionamento/);
    await p.getByTestId('topic-goals').getByText('Educar e monetizar com afiliados').waitFor();
  });

  await step('alterar e pular respostas; retomar a entrevista', async () => {
    await p.getByRole('button', { name: 'Editar Frequência de publicação' }).click();
    await p.getByLabel('Frequência de publicação', { exact: true }).fill('3 vídeos por semana');
    await p.getByTestId('topic-frequency').getByRole('button', { name: 'Salvar' }).click();
    await p.getByTestId('topic-frequency').getByText('3 vídeos por semana').waitFor();
    await p.getByTestId('topic-visual').getByRole('button', { name: 'Pular' }).click();
    await p.getByTestId('topic-visual').getByText('Pulado — a IA vai sugerir').waitFor();
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByText(/Já tenho o suficiente para construir o posicionamento/).waitFor();
    await p.getByTestId('topic-frequency').getByText('3 vídeos por semana').waitFor();
  });

  await step('posicionamento: gerar e editar', async () => {
    await p.getByRole('button', { name: 'Construir posicionamento' }).click();
    await p.getByRole('button', { name: 'Gerar posicionamento' }).click();
    const ed = p.getByTestId('identity-editor');
    await ed.getByLabel('Nome do canal').and(p.locator('[value="[teste] Grana Clara"]')).waitFor({ timeout: 15000 });
    await p.getByTestId('section-positioning').getByText('Pilares de conteúdo').waitFor();
    await ed.getByLabel('Tom de comunicação').fill('Leve, confiante e sem jargão');
    await ed.getByRole('button', { name: 'Salvar alterações' }).click();
    await ed.getByText('Salvo no rascunho').waitFor();
  });

  await step('identidade visual: direção, paleta, proposta de logo, aprovação e PNG real', async () => {
    await p.getByRole('button', { name: 'Seguir para identidade visual' }).click();
    await p.getByText('Gemini e o Visual Production Studio ainda não estão integrados', { exact: false }).waitFor();
    await p.getByRole('button', { name: 'Gerar direção visual' }).click();
    await p.getByRole('list', { name: 'Paleta de cores' }).waitFor({ timeout: 15000 });
    const assets = p.getByTestId('assets');
    await assets.getByRole('button', { name: 'Nova proposta' }).click();
    const card = assets.getByTestId('asset-card').first();
    await card.waitFor({ timeout: 15000 });
    await card.getByRole('button', { name: 'Aprovar' }).click();
    await card.getByText('Aprovada').waitFor();
    const href = await card.getByRole('link', { name: 'Baixar PNG' }).getAttribute('href');
    const png = await p.request.get(B + href);
    if (png.status() !== 200 || png.headers()['content-type'] !== 'image/png') throw new Error('PNG não gerado: ' + png.status());
    const svg = await p.request.get(B + (await card.getByRole('img').getAttribute('src')));
    if (!(await svg.text()).includes('<svg')) throw new Error('SVG não servido');
  });

  await step('conteúdo: estratégia e comunicação', async () => {
    await p.getByRole('button', { name: 'Seguir para o planejamento de conteúdo' }).click();
    await p.getByRole('button', { name: 'Gerar estratégia de conteúdo' }).click();
    await p.getByTestId('section-strategy').getByText('[teste] 60s de Grana', { exact: false }).waitFor({ timeout: 15000 });
    await p.getByRole('button', { name: 'Gerar diretrizes de comunicação' }).click();
    await p.getByTestId('section-communication').getByText('Chamadas para ação').waitFor({ timeout: 15000 });
  });

  await step('manual de identidade: geração e exportação', async () => {
    await p.getByRole('button', { name: 'Gerar o Manual de Identidade' }).click();
    const manual = p.getByTestId('manual');
    await manual.getByText('Manual de Identidade do Canal — [teste] Grana Clara').waitFor({ timeout: 15000 });
    await manual.getByText('Leve, confiante e sem jargão', { exact: false }).first().waitFor();
    const href = await p.getByRole('link', { name: 'Exportar (.md)' }).getAttribute('href');
    const md = await p.request.get(B + href);
    if (!(await md.text()).includes('## 8. Comunicação e roteiro')) throw new Error('export sem comunicação');
  });

  await step('revisão e aprovação: canal salvo', async () => {
    await p.getByRole('button', { name: 'Revisar e aprovar' }).click();
    await p.getByRole('list', { name: 'Seções do manual' }).getByText('Pronta').first().waitFor();
    await p.getByRole('button', { name: 'Aprovar e salvar o canal' }).click();
    await p.getByRole('heading', { name: 'Canal salvo no SEO Master' }).waitFor({ timeout: 10000 });
    await p.getByRole('button', { name: 'Ver visão geral do canal' }).click();
    await p.waitForURL(new RegExp(channelUrl.replace(B, '') + '$'));
    await p.getByRole('heading', { name: '[teste] Grana Clara' }).waitFor();
    await p.getByText('Manual v1').waitFor();
  });

  await step('canal: agentes autorizados, projeto vinculado e versões', async () => {
    await p.getByRole('tab', { name: 'Agentes e equipes' }).click();
    await p.getByRole('list', { name: 'Agentes do canal' }).getByRole('button', { name: 'Autorizar' }).first().click();
    await p.getByRole('list', { name: 'Agentes do canal' }).getByRole('button', { name: 'Remover' }).waitFor();
    await p.getByRole('tab', { name: 'Projetos' }).click();
    await p.getByLabel('Nome do novo projeto').fill('Série de lançamento');
    await p.getByRole('button', { name: 'Criar projeto' }).click();
    await p.getByRole('list', { name: 'Projetos do canal' }).getByText('Série de lançamento').waitFor();
    await p.getByRole('tab', { name: 'Versões' }).click();
    await p.getByRole('list', { name: 'Versões do manual' }).getByText('Vigente').waitFor();
    await p.getByRole('tab', { name: 'Histórico' }).click();
    await p.getByText(/Manual de Identidade v1 aprovado/).waitFor();
    await p.getByRole('tab', { name: 'Identidade visual' }).click();
    await p.getByTestId('assets').getByText('Aprovada').waitFor();
  });

  await step('reformular canal existente: dados atuais, análise, preservação e proposta aprovada', async () => {
    await p.goto(B + '/canais', { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Reformular canal' }).click();
    await p.getByLabel('Nome do canal').fill('Bolso Cheio');
    await p.getByRole('dialog').getByRole('button', { name: 'Iniciar reformulação' }).click();
    await p.waitForURL(/\/arquiteto\?s=/);
    await p.getByText('YouTube Data API não configurada', { exact: false }).waitFor();
    await p.getByLabel('Descrição atual (página Sobre)').fill('Dicas de dinheiro com linguagem formal.');
    await p.getByLabel('Títulos de vídeos recentes').fill('Como poupar 100 reais\nReserva de emergência');
    await p.getByRole('button', { name: 'Salvar e seguir para a entrevista' }).click();
    await say('Quero mudar o tom e as thumbnails, mas manter o nome', /Entendi o que mudar e o que manter/);
    await p.getByRole('button', { name: 'Construir posicionamento' }).click();
    const an = p.getByTestId('analysis');
    await an.getByRole('button', { name: 'Analisar canal' }).click();
    await an.getByText('[teste] Canal com nome forte', { exact: false }).waitFor({ timeout: 15000 });
    await an.getByRole('radiogroup', { name: 'Decisão para Tom de comunicação' }).getByRole('radio', { name: 'Preservar' }).click();
    await p.waitForTimeout(500);
    await p.getByRole('button', { name: 'Gerar posicionamento' }).click();
    const ed = p.getByTestId('identity-editor');
    await ed.getByLabel('Nome do canal').and(p.locator('[value="Bolso Cheio"]')).waitFor({ timeout: 15000 });
    await ed.getByText('Preservado', { exact: true }).waitFor();
    await p.getByRole('button', { name: 'Seguir para identidade visual' }).click();
    await p.getByRole('button', { name: 'Gerar direção visual' }).click();
    await p.getByRole('button', { name: 'Seguir para o planejamento de conteúdo' }).click({ timeout: 15000 });
    await p.getByRole('button', { name: 'Gerar estratégia de conteúdo' }).click();
    await p.getByRole('button', { name: 'Gerar diretrizes de comunicação' }).click({ timeout: 15000 });
    await p.getByRole('button', { name: 'Gerar o Manual de Identidade' }).click({ timeout: 15000 });
    await p.getByRole('button', { name: 'Revisar e aprovar' }).click({ timeout: 15000 });
    await p.getByRole('heading', { name: 'Proposta de reformulação' }).waitFor();
    await p.getByText(/Preservado por sua decisão \(não alterado\): Nome, Tom de comunicação/).waitFor();
    await p.getByRole('button', { name: 'Aprovar e salvar o canal' }).click();
    await p.getByRole('heading', { name: 'Canal salvo no SEO Master' }).waitFor();
  });

  await step('alternar entre canais sem misturar dados', async () => {
    await p.getByRole('button', { name: 'Ver visão geral do canal' }).click();
    await p.getByRole('heading', { name: 'Bolso Cheio' }).waitFor();
    await p.getByText('Manual v1').waitFor();
    await p.getByLabel('Trocar de canal').selectOption({ label: '[teste] Grana Clara' });
    await p.waitForURL(new RegExp(channelUrl.replace(B, '') + '\\?tab='));
    await p.getByRole('heading', { name: '[teste] Grana Clara' }).waitFor();
    await p.getByRole('tab', { name: 'Projetos' }).click();
    await p.waitForURL(/\?tab=projetos$/);
    await p.locator('main').getByText('Série de lançamento').waitFor();
    await p.getByLabel('Trocar de canal').selectOption({ label: 'Bolso Cheio' });
    await p.getByText('Nenhum projeto vinculado.').waitFor();
  });

  await step('celular: sem rolagem horizontal', async () => {
    const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const mp = await m.newPage();
    for (const url of ['/canais', channelUrl.replace(B, ''), channelUrl.replace(B, '') + '?tab=visual', channelUrl.replace(B, '') + '/manual']) {
      await mp.goto(B + url, { waitUntil: 'networkidle' });
      const over = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 1) throw new Error(`rolagem horizontal em ${url}: ${over}`);
    }
    await mp.screenshot({ path: `${SP}/channels-mobile.png` });
    await m.close();
  });

  await p.screenshot({ path: `${SP}/channels-overview.png` });
  if (errors.length) { console.log('ERROS NO CONSOLE:\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('E2E Channel Architect: tudo ok');
  await b.close();
})();
