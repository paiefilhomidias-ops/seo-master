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
      await p.screenshot({ path: `${SP}/kbfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const src = (title) => p.getByTestId('source').filter({ hasText: title });
  const addSource = async (tabName, fill) => {
    await p.getByTestId('sources-panel').getByRole('button', { name: 'Adicionar' }).click();
    const d = p.getByTestId('add-source');
    await d.getByRole('tab', { name: tabName, exact: true }).click();
    await fill(d);
    await d.waitFor({ state: 'detached' });
  };
  let url;

  await step('nova biblioteca pelo menu', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'SEO Knowledge Studio' }).click();
    await p.waitForURL(/\/conhecimento$/);
    await p.getByText('Nenhuma biblioteca').waitFor();
    await p.getByRole('button', { name: 'Nova biblioteca' }).click();
    const d = p.getByRole('dialog');
    await d.getByLabel('Nome').fill('SEO de miniaturas');
    await d.getByLabel('Objetivo').fill('Fundamentar thumbnails e roteiros');
    await d.getByRole('button', { name: 'Criar' }).click();
    await p.waitForURL(/\/conhecimento\/[0-9a-f-]{36}$/);
    url = p.url();
    await p.getByText('Adicione documentos, links ou textos.').waitFor();
  });

  await step('fontes: texto, arquivo, link e link interno bloqueado; processamento real', async () => {
    await addSource('Texto', async (d) => {
      await d.getByLabel('Título').fill('Notas da equipe');
      await d.getByLabel('Texto', { exact: true }).fill('A frequência ideal do canal é de dois vídeos longos por semana. Shorts diários ajudam na descoberta.');
      await d.getByRole('button', { name: 'Adicionar texto' }).click();
    });
    await addSource('Arquivo', async (d) => {
      await d.getByLabel('Categoria').selectOption('Pesquisa');
      await d.getByLabel('Arquivo da fonte').setInputFiles({ name: 'pesquisa.md', mimeType: 'text/markdown', buffer: Buffer.from('# Retenção\n\nOs primeiros trinta segundos definem a retenção média do vídeo.\n\n# Títulos\n\nTítulos com números geram curiosidade.') });
    });
    await addSource('Link', async (d) => {
      await d.getByLabel('Endereço da página pública').fill('https://exemplo.com/miniaturas');
      await d.getByRole('button', { name: 'Adicionar link' }).click();
    });
    await addSource('Link', async (d) => {
      await d.getByLabel('Endereço da página pública').fill('https://interno.exemplo.com/painel');
      await d.getByRole('button', { name: 'Adicionar link' }).click();
    });
    await p.waitForFunction(() => { const s = [...document.querySelectorAll('[data-testid=source]')].map((e) => e.dataset.status); return s.length === 4 && s.filter((x) => x === 'ready').length === 3 && s.includes('failed'); }, null, { timeout: 30000 });
    await src('https://interno').getByText('Endereço privado ou interno não permitido.').waitFor();
    await src('Guia de miniaturas').waitFor(); // título lido da página
    await src('pesquisa.md').click();
    const d = p.getByTestId('source-dialog');
    await d.getByRole('button', { name: 'Texto extraído' }).click();
    await d.getByRole('list', { name: 'Segmentos indexados' }).getByText(/Segmento 1 · Retenção/).waitFor();
    await p.keyboard.press('Escape');
  });

  await step('chat: resposta com citações verificáveis, fundamentação e contexto do trecho', async () => {
    await p.getByPlaceholder('Pergunte algo sobre as fontes…').fill('O que aumenta a taxa de cliques das miniaturas?');
    await p.keyboard.press('Enter');
    const ans = p.getByTestId('answer').last();
    await ans.waitFor({ timeout: 20000 });
    await ans.getByRole('button', { name: /\[1\] Guia de miniaturas/ }).click();
    const cd = p.getByTestId('citation-dialog');
    await cd.getByText(/rostos expressivos aumentam a taxa de cliques/).waitFor();
    await cd.getByRole('button', { name: 'Ver contexto' }).click();
    await cd.getByRole('list', { name: 'Contexto do trecho' }).waitFor();
    await p.keyboard.press('Escape');
    await ans.getByText('O que vem das fontes e o que é interpretação').click();
    await ans.getByText('Interpretação da IA').waitFor();
    await ans.getByRole('button', { name: '[teste] Como medir isso?' }).waitFor();
    await p.getByPlaceholder('Pergunte algo sobre as fontes…').fill('Qual o orçamento xyzabc de publicidade paga em televisão?');
    await p.keyboard.press('Enter');
    await p.getByTestId('answer').nth(1).getByText('Informação insuficiente nas fontes').waitFor({ timeout: 15000 });
    await p.getByRole('list', { name: 'Conversas da biblioteca' }).getByText('O que aumenta a taxa de cliques').waitFor();
  });

  await step('estúdio: mapa mental com citações e cobertura', async () => {
    const st = p.getByTestId('studio');
    await st.getByLabel('Ferramenta').selectOption('mindmap');
    await st.getByRole('button', { name: 'Gerar mapa mental' }).click();
    const note = p.getByTestId('note');
    await note.waitFor({ timeout: 20000 });
    await note.getByTestId('mindmap').getByText('Tema central').waitFor();
    await note.getByText(/Cobertura: .*segmentos/).waitFor();
    await note.getByRole('button', { name: /\[1\]/ }).waitFor();
  });

  await step('agentes: autorização com fontes permitidas', async () => {
    await api('POST', '/agents/catalog/script-agent/hire');
    await p.getByRole('tab', { name: 'Agentes e acesso' }).click();
    const ac = p.getByTestId('access');
    await ac.getByLabel('Quem').selectOption({ label: 'Script Agent' });
    await ac.getByLabel('Limitar a algumas fontes').check();
    await ac.getByRole('list', { name: 'Fontes permitidas' }).getByText('pesquisa.md').click();
    await ac.getByRole('button', { name: 'Conceder acesso' }).click();
    await ac.getByRole('list', { name: 'Acessos' }).getByText('Agente · somente consulta · 1 fonte(s)').waitFor();
  });

  await step('substituir link: nova versão, índice atualizado e citação antiga sinalizada', async () => {
    await src('Guia de miniaturas').click();
    const d = p.getByTestId('source-dialog');
    await d.getByLabel('Novo link').fill('https://exemplo.com/miniaturas-v2');
    await d.getByLabel('Motivo (opcional)').fill('Guia revisado');
    await d.getByRole('button', { name: 'Substituir' }).click();
    await d.waitFor({ state: 'detached' });
    await p.waitForFunction(() => [...document.querySelectorAll('[data-testid=source]')].some((e) => e.textContent.includes('Guia de miniaturas') && e.textContent.includes('v2') && e.dataset.status === 'ready'), null, { timeout: 20000 });
    const id = url.split('/').pop();
    const hits = await api('GET', `/knowledge/libraries/${id}/search?q=${encodeURIComponent('rostos expressivos')}`);
    if (hits.length) throw new Error('conteúdo antigo ainda indexado');
    await p.getByRole('list', { name: 'Conversas da biblioteca' }).getByText('O que aumenta a taxa de cliques').click();
    await p.getByTestId('answer').first().getByText('(fonte mudou)').waitFor({ timeout: 10000 });
  });

  await step('histórico de consultas e atualizações', async () => {
    await p.getByRole('tab', { name: 'Histórico' }).click();
    const h = p.getByTestId('history');
    await h.getByRole('list', { name: 'Consultas' }).getByText(/O que aumenta a taxa de cliques/).waitFor();
    await h.getByRole('list', { name: 'Atualizações' }).getByText(/substituída \(versão 2\): Guia revisado/).waitFor();
    await h.getByRole('list', { name: 'Atualizações' }).getByText(/Falha ao processar/).waitFor();
  });

  await step('celular: sem rolagem horizontal', async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    for (const u of ['/conhecimento', url.replace(B, '')]) {
      await p.goto(B + u, { waitUntil: 'networkidle' });
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) throw new Error(`${u}: rolagem horizontal ${over}px`);
    }
    await p.getByRole('button', { name: 'Abrir estúdio e acesso' }).click();
    await p.getByTestId('studio').waitFor();
    await p.setViewportSize({ width: 1600, height: 950 });
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.screenshot({ path: `${SP}/knowledge.png` });
  });

  if (errors.length) { console.log('ERROS\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('KNOWLEDGE OK');
  await b.close();
})();
