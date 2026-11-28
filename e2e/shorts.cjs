const { chromium, devices } = require('playwright');
const path = require('path');
const SP = process.argv[2];
const B = 'http://localhost:3100';
const FX = (n) => path.join(__dirname, 'fixtures', n);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource|play\(\)|media/i.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]);
      await p.screenshot({ path: `${SP}/sfail-${name.replace(/\W+/g, '-')}.png` });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, url, data) => {
    const r = await p.request.fetch(B + '/api' + url, { method, data });
    if (!r.ok()) throw new Error(`${method} ${url} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();
  const saved = () => p.locator('[data-testid="save-status"]:not([data-state="pending"]):not([data-state="saving"])').waitFor({ timeout: 10000 });
  let shortId;

  await step('pré-condição: agentes contratados', async () => {
    await p.goto(B + '/agentes', { waitUntil: 'networkidle' });
    for (const slug of ['shorts-architect', 'seo-agent']) await api('POST', `/agents/catalog/${slug}/hire`);
  });

  await step('pesquisa de oportunidades e ideia → Short', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Shorts Architect' }).first().click();
    await p.waitForURL(/\/shorts$/);
    await p.getByText('Nenhum Short ainda').waitFor();
    await p.getByRole('link', { name: 'Pesquisa e ideias' }).click();
    await p.getByLabel('Nicho').fill('Finanças pessoais');
    await p.getByLabel('Público-alvo').fill('Jovens de 18 a 25 anos');
    await p.getByRole('button', { name: 'Pesquisar oportunidades' }).click();
    await p.getByTestId('research-result').getByText('[teste] 3 erros com o cartão').waitFor({ timeout: 15000 });
    await p.getByText('Nenhuma fonte web foi consultada nesta execução.').waitFor();
    await p.screenshot({ path: SP + '/shorts-1-research.png' });
    await p.getByTestId('idea-0').getByRole('button', { name: 'Criar Short desta ideia' }).click();
    await p.waitForURL(/\/shorts\/[0-9a-f-]{36}$/);
    shortId = p.url().split('/').pop();
    await p.getByTestId('short-studio').waitFor();
  });

  await step('roteiro com IA e edição com salvamento automático', async () => {
    await p.getByLabel('Gancho 1', { exact: true }).waitFor();
    await p.getByRole('button', { name: 'Gerar roteiro' }).click();
    await p.getByText(/Roteiro atualizado pela IA/).waitFor({ timeout: 15000 });
    await p.getByLabel('Narração do bloco 1').fill('Primeiro erro: pagar só o mínimo da fatura todo mês.');
    await saved();
    const d = await api('GET', `/shorts/${shortId}`);
    if (!d.doc.script.beats[0].narration.includes('todo mês')) throw new Error('autosave não gravou');
  });

  await step('vídeo longo: upload real, transcrição e cortes sugeridos', async () => {
    await tab('Mídia');
    await p.getByText(/Confirmo que tenho os direitos/).click();
    await p.getByTestId('upload-source').setInputFiles(FX('aula-teste.mp4'));
    await p.getByTestId('media-detail').waitFor({ timeout: 20000 });
    await p.getByText(/1280×720 · 0:14/).first().waitFor();
    await p.getByTestId('transcript-input').setInputFiles(FX('aula-teste.srt'));
    await p.getByText(/Transcrição: aula-teste.srt · 2 falas/).waitFor({ timeout: 10000 });
    await p.getByRole('button', { name: 'Sugerir cortes com IA' }).click();
    await p.getByTestId('cut-suggestions').getByText('[teste] Trecho com a fala principal').waitFor({ timeout: 30000 });
    await p.getByText(/quadros \+ 2 falas da transcrição/).waitFor();
    await p.screenshot({ path: SP + '/shorts-2-media.png' });
    await p.getByTestId('cut-suggestions').getByRole('button', { name: 'Adicionar à montagem' }).click();
    await saved();
  });

  await step('montagem: enquadramento e transição', async () => {
    await tab('Montagem');
    await p.getByTestId('timeline-total').getByText(/0:06/).waitFor();
    await p.getByLabel('Enquadramento vertical (posição do recorte 9:16)').fill('0.3');
    await p.getByRole('button', { name: 'Transição' }).click();
    await p.getByRole('option', { name: /Esmaecer/ }).click();
    await saved();
  });

  await step('áudio: narração enviada', async () => {
    await tab('Áudio');
    await p.getByText(/Confirmo que tenho os direitos/).click();
    await p.getByTestId('upload-narration').setInputFiles(FX('narracao-teste.mp3'));
    await p.getByTestId('audio-panel').getByText('narracao-teste.mp3').waitFor({ timeout: 15000 });
    await p.getByTestId('audio-panel').getByRole('button', { name: 'Adicionar à montagem' }).click();
    await p.getByText(/Narração · narracao-teste.mp3/).waitFor();
    await saved();
  });

  await step('legendas sincronizadas pela transcrição, estilo salvo e prévia', async () => {
    await tab('Legendas');
    await p.getByRole('button', { name: 'Gerar da transcrição dos trechos' }).click();
    await p.getByText(/Origem: transcrição enviada/).waitFor({ timeout: 10000 });
    await p.getByLabel('Texto da fala 1').waitFor();
    await p.getByText('Maiúsculas').click();
    await p.getByLabel('Nome do estilo').fill('Meu estilo');
    await p.getByRole('button', { name: 'Salvar estilo' }).click();
    await saved();
    await p.getByLabel('Posição da prévia').fill('1');
    await p.getByTestId('preview-caption').waitFor();
    await p.screenshot({ path: SP + '/shorts-3-captions.png' });
    const styles = await api('GET', '/shorts/caption-styles');
    if (styles[0]?.name !== 'Meu estilo' || !styles[0].style.uppercase) throw new Error('estilo não salvo');
  });

  await step('SEO coerente com o conteúdo (alertas reais)', async () => {
    await tab('SEO');
    await p.getByRole('button', { name: 'Gerar SEO' }).click();
    await p.getByTestId('seo-warnings').getByText(/“criptomoedas” não aparece/).waitFor({ timeout: 10000 });
    await p.getByLabel('Título 1', { exact: true }).waitFor();
  });

  await step('render real do MP4 vertical', async () => {
    await tab('Exportar');
    await p.getByRole('button', { name: /Renderizar MP4 vertical/ }).click();
    await p.getByTestId('download-mp4').waitFor({ timeout: 90000 });
    await p.getByText('Versão atual renderizada').waitFor();
    await p.screenshot({ path: SP + '/shorts-4-export.png' });
    const d = await api('GET', `/shorts/${shortId}`);
    const r = d.currentRender.output;
    const head = await p.request.get(B + `/api/shorts/media/${r.mediaId}/content`, { headers: { Range: 'bytes=0-99' } });
    if (head.status() !== 206 || (await head.body()).length !== 100) throw new Error('range ' + head.status());
    if (r.seconds < 5.5 || r.seconds > 6.5) throw new Error('duração ' + r.seconds);
  });

  await step('revisão e aprovação explícita', async () => {
    await tab('Revisão');
    await p.getByTestId('review-video').waitFor();
    await p.getByRole('button', { name: 'Enviar para revisão' }).click();
    await p.getByText('Enviado para revisão.').waitFor();
    await p.getByLabel('Observações da revisão').fill('Ficou bom');
    await p.getByRole('button', { name: 'Aprovar versão final' }).click();
    await p.getByText(/Versão final aprovada. Nada foi publicado/).waitFor();
    await p.getByText('Aprovado', { exact: true }).first().waitFor();
    await p.screenshot({ path: SP + '/shorts-5-review.png' });
    const meta = await p.request.get(B + `/api/shorts/${shortId}/export/metadata.txt`);
    if (!(await meta.text()).includes('STATUS: aprovado')) throw new Error('metadados');
  });

  await step('versões: comparar e restaurar', async () => {
    await tab('Versões');
    await p.getByTestId('version-compare').waitFor();
    await p.getByTestId('versions-panel').getByRole('button', { name: 'Restaurar' }).last().click();
    await p.getByText(/restaurada \(o estado anterior foi guardado\)/).waitFor();
  });

  await step('biblioteca e celular', async () => {
    await p.goto(B + '/shorts', { waitUntil: 'networkidle' });
    await p.getByTestId(`short-card-${shortId}`).waitFor();
    const m = await b.newContext({ ...devices['iPhone 13'] });
    const mp = await m.newPage();
    await mp.goto(B + '/shorts/' + shortId, { waitUntil: 'networkidle' });
    await mp.getByTestId('short-preview').waitFor();
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    if (overflow) throw new Error('rolagem horizontal no celular');
    await mp.screenshot({ path: SP + '/shorts-6-mobile.png' });
    await m.close();
  });

  if (errors.length) { console.log('ERROS DE CONSOLE:\n' + errors.join('\n')); await b.close(); process.exit(1); }
  await b.close();
  console.log('shorts: tudo ok');
})();
