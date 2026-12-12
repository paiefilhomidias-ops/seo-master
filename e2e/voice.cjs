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
      await p.screenshot({ path: `${SP}/vofail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const segs = () => p.getByTestId('segment');
  const seg = (n) => segs().nth(n - 1);
  const allStatus = async (st, count) => p.waitForFunction(([s, c]) => { const els = [...document.querySelectorAll('[data-testid=segment]')]; return els.length === c && els.every((e) => e.dataset.status === s); }, [st, count], { timeout: 20000 });
  let url;
  const SCRIPT = '## Abertura\n**Narração:** Você sabia que o Sr. Silva economizou R$ 2.500,00 em 3 meses? Pois é! [música]\n\nHoje eu mostro três passos simples.';

  await step('navegação, status do provedor e nova narração com divisão automática', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Voiceover Studio' }).click();
    await p.waitForURL(/\/narracao$/);
    await p.getByTestId('voice-status').getByText(/conectada/).waitFor();
    await p.getByText('Nenhuma narração').waitFor();
    await p.getByRole('button', { name: 'Nova narração' }).click();
    const d = p.getByRole('dialog');
    await d.getByLabel('Nome').fill('Episódio 1');
    await d.getByLabel('Roteiro', { exact: true }).fill(SCRIPT);
    await d.getByRole('button', { name: 'Importar roteiro' }).click();
    await d.getByText(/Roteiros preparados no VoiceScript Architect/).waitFor();
    await d.getByRole('button', { name: 'Criar e dividir em frases' }).click();
    await p.waitForURL(/\/narracao\/[0-9a-f-]{36}$/);
    url = p.url();
    await p.getByRole('tab', { name: 'Frases (Sentence Sync)' }).click();
    await allStatus('missing', 3);
    await seg(1).getByText('Você sabia que o Sr. Silva economizou R$ 2.500,00 em 3 meses?').waitFor();
  });

  await step('voz obrigatória; escolher voz e gerar todas as frases', async () => {
    await p.getByRole('button', { name: 'Gerar 3 frase(s) pendente(s)' }).click();
    await p.getByText('Escolha uma voz antes de gerar (frase 1).').waitFor();
    const panel = p.getByTestId('voice-panel');
    await panel.getByLabel('Voz (da sua conta ElevenLabs)').selectOption({ label: '[teste] Ana · premade · brazilian' });
    await panel.getByLabel('Estilo de narração').selectOption('calmo');
    await panel.getByRole('button', { name: 'Aplicar a todas as frases' }).click();
    await panel.getByRole('button', { name: 'Aplicar a todas as frases' }).waitFor({ state: 'detached' });
    await p.getByRole('button', { name: 'Gerar 3 frase(s) pendente(s)' }).click();
    await allStatus('ready', 3);
    await p.getByRole('button', { name: 'Tudo gerado' }).waitFor();
    const v = await api('GET', '/voice/projects/' + url.split('/').pop());
    if (v.settings.params.stability !== 0.7) throw new Error('estilo não aplicado');
    const r = await p.request.get(`${B}/api/voice/files/${v.segments[0].current.fileId}`);
    if (r.headers()['content-type'] !== 'audio/mpeg') throw new Error('áudio da frase indisponível');
    await seg(1).getByRole('button', { name: 'Ouvir frase 1' }).waitFor();
  });

  await step('editar frase marca só ela como desatualizada; nova versão exige aprovação', async () => {
    await seg(2).getByRole('button', { name: 'Editar frase 2' }).click();
    await seg(2).getByLabel('Texto da frase 2').fill('Pois é, dá para fazer!');
    await seg(2).getByRole('button', { name: 'Salvar texto' }).click();
    await p.waitForFunction(() => [...document.querySelectorAll('[data-testid=segment]')].map((e) => e.dataset.status).join() === 'ready,outdated,ready');
    await seg(2).getByRole('button', { name: 'Gerar', exact: true }).click();
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=segment]')[1].dataset.status === 'review', null, { timeout: 15000 });
    await seg(2).getByTestId('inline-compare').getByRole('button', { name: 'Ouvir nova versão da frase 2' }).waitFor();
    await seg(2).getByRole('button', { name: 'Aprovar' }).click();
    await allStatus('ready', 3);
  });

  await step('Regenerar Frase: comparar, manter a atual e histórico com restauração', async () => {
    await seg(1).getByRole('button', { name: 'Regenerar frase 1' }).click();
    const d = p.getByTestId('regen-dialog');
    await d.getByRole('button', { name: 'Gerar nova versão' }).click();
    await d.getByTestId('compare').waitFor({ timeout: 15000 });
    await d.getByRole('button', { name: 'Ouvir versão atual 1' }).waitFor();
    await d.getByRole('button', { name: 'Manter a atual' }).click();
    await d.getByTestId('compare').waitFor({ state: 'detached' });
    await d.getByRole('list', { name: 'Versões da frase' }).getByRole('listitem').nth(1).waitFor();
    await d.getByRole('list', { name: 'Versões da frase' }).getByRole('button', { name: 'Restaurar' }).click();
    await d.getByRole('list', { name: 'Versões da frase' }).getByText(/v2 .* em uso/).waitFor();
    await p.keyboard.press('Escape');
    await allStatus('ready', 3);
  });

  await step('separar e unir frases; reordenar', async () => {
    await seg(3).getByRole('button', { name: 'Separar frase 3' }).click();
    const d = p.getByRole('dialog');
    await d.getByLabel('Texto da frase para separar').click({ position: { x: 90, y: 12 } });
    await d.getByRole('button', { name: 'Separar aqui' }).click();
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=segment]').length === 4);
    await seg(4).getByLabel('Selecionar frase 4').check();
    await seg(3).getByLabel('Selecionar frase 3').check();
    await p.getByRole('button', { name: 'Unir' }).click();
    await allStatus('ready', 3); // texto unido igual ao do áudio aprovado
    await seg(3).getByRole('button', { name: 'Subir frase 3' }).click();
    await seg(2).getByText('Hoje eu mostro três passos simples.').waitFor();
    await seg(2).getByRole('button', { name: 'Descer frase 2' }).click();
    await seg(3).getByText('Hoje eu mostro três passos simples.').waitFor();
  });

  await step('montagem com pausas, áudio e legendas reais', async () => {
    await seg(1).getByLabel('Pausa após a frase 1 (ms)').fill('600');
    await seg(1).getByLabel('Pausa após a frase 1 (ms)').blur();
    await p.waitForFunction(() => document.querySelector('[aria-label="Pausa após a frase 1 (ms)"]').value === '600');
    await p.getByRole('tab', { name: 'Montagem', exact: true }).click();
    await p.getByLabel('Pausa entre parágrafos (ms)').fill('900');
    await p.getByRole('button', { name: 'Salvar configurações' }).click();
    await p.getByRole('button', { name: 'Montar narração completa' }).click();
    await p.getByTestId('assembly-result').waitFor({ timeout: 20000 });
    const id = url.split('/').pop();
    const job = (await api('GET', `/voice/projects/${id}/jobs`)).find((j) => j.kind === 'assemble' && j.status === 'done');
    const t = job.result.timings;
    if (Math.abs(t[1].start - t[0].end - 0.6) > 0.02) throw new Error('pausa personalizada não aplicada: ' + JSON.stringify(t));
    const a = await p.request.get(`${B}/api/voice/files/${job.result.fileId}`);
    if (a.headers()['content-type'] !== 'audio/mpeg' || (await a.body()).length < 5000) throw new Error('narração inválida');
    const srt = await (await p.request.get(`${B}/api/voice/files/${job.result.srtFileId}`)).text();
    if (!srt.includes('Pois é, dá para fazer!') || !srt.includes('-->')) throw new Error('SRT inválido: ' + srt.slice(0, 200));
  });

  await step('Revisão e exportação: pronúncia (STT), aprovação obrigatória e envio ao vídeo', async () => {
    const vid = await api('POST', '/visual/videos', { name: 'Vídeo com narração', compositionIds: [] });
    const id = url.split('/').pop();
    const job = (await api('GET', `/voice/projects/${id}/jobs`)).find((j) => j.kind === 'assemble' && j.status === 'done');
    const dl = await p.request.get(`${B}/api/voice/files/${job.result.fileId}?download=1`);
    if (dl.status() !== 409) throw new Error('download sem revisão deveria ser bloqueado: ' + dl.status());
    await p.getByRole('tab', { name: 'Revisão e exportação' }).click();
    await p.getByText('Naturalidade, entonação e fluidez (não avaliado):').waitFor();
    if (await p.getByRole('button', { name: 'Usar no vídeo' }).count()) throw new Error('envio liberado antes da aprovação');
    await p.getByRole('button', { name: 'Conferir pronúncia (Speech-to-Text)' }).click();
    const item = p.getByRole('list', { name: 'Itens da revisão' }).getByRole('listitem').filter({ hasText: 'pronúncia' });
    await item.getByText(/simples/).waitFor({ timeout: 20000 });
    await item.getByRole('button', { name: 'Ajustar' }).click();
    await p.getByTestId('regen-dialog').waitFor();
    await p.keyboard.press('Escape');
    await p.getByRole('button', { name: 'Aprovar para exportação' }).click();
    await p.getByTestId('export-area').waitFor();
    const ok = await p.request.get(`${B}/api/voice/files/${job.result.fileId}?download=1`);
    if (ok.status() !== 200) throw new Error('download após aprovação falhou: ' + ok.status());
    await p.getByLabel('Vídeo do Visual Studio').selectOption({ label: 'Vídeo com narração' });
    await p.getByRole('button', { name: 'Usar no vídeo' }).click();
    await p.getByText('Adicionada como faixa de narração do vídeo.').waitFor();
    const v = await api('GET', '/visual/videos/' + vid.id);
    if (v.timeline.audio.length !== 1 || v.timeline.audio[0].kind !== 'narration') throw new Error('faixa não adicionada');
  });

  await step('roteiro: documento enviado e nova divisão preservando os áudios', async () => {
    await p.getByRole('tab', { name: 'Roteiro e adaptação' }).click();
    await p.getByLabel('Documento do roteiro').setInputFiles({ name: 'roteiro.txt', mimeType: 'text/plain', buffer: Buffer.from('Você sabia que o Sr. Silva economizou R$ 2.500,00 em 3 meses?\n\nUma frase nova no fim.') });
    await p.getByTestId('split-preview').getByText('2 segmento(s)').waitFor();
    await p.getByRole('button', { name: 'Dividir em frases' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Dividir' }).click();
    await p.getByText('Frases atualizadas.').waitFor();
    await p.getByRole('tab', { name: 'Frases (Sentence Sync)' }).click();
    await p.waitForFunction(() => [...document.querySelectorAll('[data-testid=segment]')].map((e) => e.dataset.status).join() === 'ready,missing');
  });

  await step('celular: sem rolagem horizontal', async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    for (const u of ['/narracao', url.replace(B, ''), url.replace(B, '') + '?tab=montagem', url.replace(B, '') + '?tab=revisao']) {
      await p.goto(B + u, { waitUntil: 'networkidle' });
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) throw new Error(`${u}: rolagem horizontal ${over}px`);
    }
    await p.screenshot({ path: `${SP}/voice-mobile.png` });
    await p.setViewportSize({ width: 1440, height: 950 });
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.screenshot({ path: `${SP}/voice-editor.png` });
  });

  if (errors.length) { console.log('ERROS\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('VOICE OK');
  await b.close();
})();
