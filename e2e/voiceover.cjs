const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 950 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource|play\(\)|NotSupportedError|NotAllowedError/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/vxfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();
  let url, id;
  const SCRIPT = 'Você sabia que o Sr. Silva economizou R$ 2.500,00 em 3 meses? Pois é!\n\nHoje eu mostro três passos simples.';

  await step('biblioteca vazia e nova narração', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Voiceover Architect' }).click();
    await p.getByRole('heading', { name: 'Voiceover Architect' }).waitFor();
    await p.getByText('Nenhuma narração').waitFor();
    await p.getByRole('button', { name: 'Nova narração' }).click();
    const d = p.getByRole('dialog');
    await d.getByLabel('Nome').fill('Episódio VO');
    await d.getByLabel('Roteiro', { exact: true }).fill(SCRIPT);
    await d.getByRole('button', { name: 'Criar e dividir em frases' }).click();
    await p.waitForURL(/\/narracao\/[0-9a-f-]{36}$/);
    url = p.url();
    id = url.split('/').pop();
    await p.getByTestId('adapt-panel').waitFor();
  });

  await step('adaptação para a fala: proposta, avisos, mudanças explicadas e aceite', async () => {
    const panel = p.getByTestId('adapt-panel');
    await panel.getByLabel('Estilo').selectOption('documental');
    await panel.getByRole('button', { name: 'Adaptar o roteiro' }).click();
    const prop = p.getByTestId('adaptation-proposal');
    await prop.waitFor({ timeout: 15000 });
    await prop.getByText(/Números que não aparecem mais em algarismos/).waitFor();
    await prop.getByRole('list', { name: 'Mudanças da adaptação' }).getByText('“Sr.” → “senhor”').waitFor();
    await prop.getByTestId('adapted-text').getByText(/dois mil e quinhentos reais/).waitFor();
    await prop.getByRole('button', { name: 'Aceitar e usar como roteiro' }).click();
    await prop.waitFor({ state: 'detached' });
    const v = await api('GET', '/voice/projects/' + id);
    if (v.segments[0].text !== 'Você sabia que o senhor Silva economizou dois mil e quinhentos reais em três meses?') throw new Error('roteiro não adaptado: ' + v.segments[0].text);
  });

  await step('voz: informações, comparação de vozes e predefinição salva', async () => {
    const panel = p.getByTestId('voice-panel');
    await panel.getByLabel('Voz (da sua conta ElevenLabs)').selectOption({ label: '[teste] Ana · premade · brazilian' });
    await panel.getByTestId('voice-info').getByText(/gender: female/).waitFor();
    await panel.getByRole('button', { name: 'Comparar vozes' }).click();
    const d = p.getByTestId('compare-voices');
    await d.getByRole('list', { name: 'Vozes para comparar' }).getByText('[teste] Bruno').click();
    await d.getByRole('button', { name: 'Gerar amostras' }).click();
    await d.getByRole('list', { name: 'Amostras geradas' }).getByRole('listitem').nth(1).waitFor({ timeout: 15000 });
    await d.getByRole('list', { name: 'Amostras geradas' }).getByRole('listitem').filter({ hasText: 'Bruno' }).getByRole('button', { name: 'Usar esta voz' }).click();
    await panel.getByRole('button', { name: 'Aplicar a todas as frases' }).click();
    await panel.getByRole('button', { name: 'Aplicar a todas as frases' }).waitFor({ state: 'detached' });
    const pr = p.getByTestId('presets');
    await pr.getByLabel('Nome da predefinição').fill('Bruno documental');
    await pr.getByRole('button', { name: 'Salvar' }).click();
    await pr.getByRole('list', { name: 'Predefinições' }).getByText('Bruno documental').waitFor();
  });

  await step('limite de créditos bloqueia; narração inteira com progresso, versões e aprovação', async () => {
    const budget = p.getByTestId('budget');
    await budget.getByRole('button', { name: 'definir limite' }).click();
    await budget.getByLabel('Limite de créditos da narração').fill('1');
    await budget.getByRole('button', { name: 'Salvar' }).click();
    await budget.getByText(/ de 1$/).waitFor();
    await tab('Narração inteira');
    await p.getByRole('button', { name: 'Gerar narração completa' }).click();
    await p.getByText(/Limite de créditos desta narração: 1\./).waitFor();
    await budget.getByRole('button', { name: 'definir limite' }).click();
    await budget.getByLabel('Limite de créditos da narração').fill('');
    await budget.getByRole('button', { name: 'Salvar' }).click();
    await budget.getByText('(sem limite próprio)').waitFor();
    await p.getByRole('button', { name: 'Gerar narração completa' }).click();
    await p.getByTestId('full-status').getByText('Pronta').waitFor({ timeout: 20000 });
    await p.getByRole('button', { name: 'Gerar nova versão' }).click();
    await p.getByTestId('full-compare').waitFor({ timeout: 20000 });
    await p.getByRole('button', { name: 'Aprovar nova versão' }).click();
    await p.getByTestId('full-compare').waitFor({ state: 'detached' });
    await p.getByRole('list', { name: 'Versões da narração inteira' }).getByText(/v2 .* em uso/).waitFor();
  });

  await step('revisão obrigatória antes de exportar; depois baixar e salvar no projeto', async () => {
    await tab('Revisão e exportação');
    const v = await api('GET', '/voice/projects/' + id);
    const fileId = v.full.current.fileId;
    if ((await p.request.get(`${B}/api/voice/files/${fileId}?download=1`)).status() !== 409) throw new Error('download liberado sem revisão');
    if (await p.getByRole('link', { name: 'Baixar áudio' }).count()) throw new Error('link de download antes da aprovação');
    await p.getByText('Naturalidade, entonação e fluidez (não avaliado):').waitFor();
    await p.getByLabel('Observação (opcional)').fill('Ouvido do começo ao fim.');
    await p.getByRole('button', { name: 'Aprovar para exportação' }).click();
    await p.getByTestId('export-area').getByText(/Aprovado para exportação/).waitFor();
    const href = await p.getByRole('link', { name: 'Baixar áudio' }).getAttribute('href');
    const r = await p.request.get(B + href);
    if (r.status() !== 200 || r.headers()['content-type'] !== 'audio/mpeg') throw new Error('download falhou');
  });

  await step('biblioteca: pesquisa, áudios, predefinições, renomear, duplicar e excluir', async () => {
    await p.goto(B + '/narracao', { waitUntil: 'networkidle' });
    await p.getByTestId('library-narration').getByText(/aprovada para exportação/).waitFor();
    await p.getByLabel('Pesquisar na biblioteca').fill('passos simples');
    await p.getByTestId('library-narration').first().waitFor();
    await p.getByLabel('Pesquisar na biblioteca').fill('');
    await p.getByRole('button', { name: 'Duplicar Episódio VO' }).click();
    await p.getByText('Episódio VO (cópia)').waitFor();
    await p.getByTestId('library-narration').filter({ hasText: '(cópia)' }).getByRole('button', { name: 'Renomear' }).click();
    await p.getByLabel('Novo nome').fill('Rascunho VO');
    await p.getByRole('button', { name: 'Salvar' }).click();
    await p.getByText('Rascunho VO').waitFor();
    await p.getByRole('button', { name: 'Excluir Rascunho VO' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
    await p.getByText('Rascunho VO').waitFor({ state: 'detached' });
    await p.getByRole('tab', { name: 'Áudios' }).click();
    await p.getByTestId('library-audio').filter({ hasText: 'Narração inteira v2' }).waitFor();
    await p.getByTestId('library-audio').filter({ hasText: 'Narração inteira v1' }).getByRole('button', { name: /Excluir/ }).click();
    await p.getByTestId('library-audio').filter({ hasText: 'Narração inteira v1' }).waitFor({ state: 'detached' });
    await p.getByRole('tab', { name: 'Predefinições de voz' }).click();
    await p.getByRole('list', { name: 'Predefinições salvas' }).getByText('Bruno documental').waitFor();
  });

  await step('celular: sem rolagem horizontal', async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    for (const u of ['/narracao', url.replace(B, ''), url.replace(B, '') + '?tab=inteira', url.replace(B, '') + '?tab=revisao']) {
      await p.goto(B + u, { waitUntil: 'networkidle' });
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) throw new Error(`${u}: rolagem horizontal ${over}px`);
    }
    await p.setViewportSize({ width: 1440, height: 950 });
    await p.goto(url + '?tab=inteira', { waitUntil: 'networkidle' });
    await p.screenshot({ path: `${SP}/voiceover-editor.png` });
  });

  if (errors.length) { console.log('ERROS\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('VOICEOVER OK');
  await b.close();
})();
