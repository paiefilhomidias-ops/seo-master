const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/vsfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const waitJobs = async () => {
    for (let i = 0; i < 60; i++) {
      const js = await api('GET', '/visual/jobs?active=1');
      if (!js.length) return;
      await p.waitForTimeout(500);
    }
    throw new Error('trabalhos não terminaram');
  };
  let assetUrl, compUrl, videoUrl;

  await step('navegação e status honesto (Gemini sem chave)', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Visual Production Studio' }).click();
    await p.waitForURL(/\/visual$/);
    await p.getByTestId('visual-status').getByText('Gemini 2.5 Flash Image: não configurado').waitFor();
    await p.getByText('Vídeo (linha do tempo, animações, transições, áudio): disponível').waitFor();
    await p.getByRole('radio', { name: /Imagem/ }).click();
    await p.getByText('Gemini não configurado neste ambiente').waitFor();
    if (await p.getByRole('button', { name: /^Gerar/ }).isEnabled()) throw new Error('Gerar com Gemini deveria estar desativado');
  });

  await step('gerar 2 versões vetoriais com fundo transparente', async () => {
    await p.getByRole('radio', { name: 'Ilustração vetorial' }).click();
    await p.getByLabel('Nome').fill('Cofrinho');
    await p.getByLabel('Descrição').fill('Um cofrinho em forma de porco sorrindo');
    await p.getByRole('button', { name: 'Gerar 2 versões' }).click();
    await p.getByRole('list', { name: 'Resultados' }).getByRole('listitem').nth(1).waitFor({ timeout: 20000 });
    const items = await p.getByRole('list', { name: 'Resultados' }).getByText('transparente', { exact: false }).count();
    if (items < 2) throw new Error('resultados sem transparência: ' + items);
  });

  await step('Asset Creator: espelhar, escala, versões e exportação', async () => {
    await p.getByRole('list', { name: 'Resultados' }).getByRole('button').first().click();
    await p.waitForURL(/\/visual\/recursos\/[0-9a-f-]{36}$/);
    assetUrl = p.url();
    await p.getByText(/versão 1 de 1/).waitFor();
    await p.getByRole('button', { name: 'Espelhar' }).click();
    await p.getByText(/versão 2 de 2/).waitFor();
    await p.getByRole('button', { name: 'Ajustar escala' }).click();
    await p.getByLabel('Largura').fill('512');
    await p.getByRole('button', { name: 'Aplicar' }).click();
    await p.getByText(/versão 3 de 3 · 512×\d+/).waitFor();
    await p.getByRole('list', { name: 'Versões' }).getByRole('listitem').filter({ hasText: 'v1 ·' }).getByRole('button', { name: 'Usar' }).click();
    await p.getByText(/versão 1 de 3/).waitFor();
    const r = await p.request.get(B + (await p.getByRole('link', { name: 'WEBP' }).getAttribute('href')));
    if (r.headers()['content-type'] !== 'image/webp' || (await r.body()).length < 100) throw new Error('export webp falhou');
    const j = await p.request.get(B + (await p.getByRole('link', { name: 'JPEG' }).getAttribute('href')));
    if (j.headers()['content-type'] !== 'image/jpeg') throw new Error('export jpeg falhou');
  });

  await step('pedir alteração à IA (vetorial) cria nova versão', async () => {
    await p.getByLabel('Pedir alterações à IA').fill('mude a cor para azul');
    await p.getByRole('button', { name: 'Pedir alteração' }).click();
    await p.getByText(/versão 4 de 4/).waitFor({ timeout: 20000 });
  });

  await step('metadados e biblioteca: busca, filtro, duplicar', async () => {
    await p.getByLabel('Nome', { exact: true }).fill('Cofrinho principal');
    await p.getByRole('button', { name: 'Salvar dados' }).click();
    await p.getByRole('heading', { name: 'Cofrinho principal' }).waitFor();
    await p.getByRole('button', { name: 'Duplicar' }).click();
    await p.getByRole('heading', { name: /Cofrinho principal \(cópia\)/ }).waitFor();
    await p.goto(B + '/visual?tab=biblioteca', { waitUntil: 'networkidle' });
    await p.getByTestId('library-item').nth(2).waitFor();
    await p.getByLabel('Pesquisar recursos').fill('principal');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=library-item]').length === 2);
    await p.getByLabel('Pesquisar recursos').fill('');
    await p.getByLabel('Tipo', { exact: true }).selectOption('character');
    await p.getByTestId('library-item').first().waitFor();
  });

  await step('upload na biblioteca', async () => {
    await p.getByLabel('Tipo', { exact: true }).selectOption('');
    const before = await p.getByTestId('library-item').count();
    await p.getByLabel("Imagem para a biblioteca").setInputFiles(`${__dirname}/fixtures/referencia.png`);
    await p.waitForFunction((n) => document.querySelectorAll('[data-testid=library-item]').length === n + 1, before);
  });

  await step('excluir recurso (cópia)', async () => {
    await p.getByTestId('library-item').filter({ hasText: '(cópia)' }).click();
    await p.getByRole('button', { name: 'Excluir recurso' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
    await p.waitForURL(/tab=biblioteca/);
    await p.getByTestId('library-item').first().waitFor();
    await p.getByTestId('library-item').filter({ hasText: '(cópia)' }).waitFor({ state: 'detached', timeout: 8000 });
    if ((await api('GET', '/visual/assets?q=c%C3%B3pia')).length) throw new Error('cópia não foi excluída');
  });

  await step('Scene Architect: roteiro → cenas → reordenar → elementos → composição', async () => {
    await p.goto(B + '/visual?tab=cenas', { waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: 'Roteiro' }).click();
    await p.getByLabel('Cole o roteiro').fill('Cena 1: a cidade amanhece. Cena 2: o cofrinho encontra uma moeda brilhante na calçada.');
    await p.getByRole('button', { name: 'Criar proposta visual' }).click();
    await p.getByRole('heading', { name: '[teste] Cofrinho na cidade' }).waitFor({ timeout: 15000 });
    await p.getByTestId('scene-card').nth(1).waitFor();
    await p.getByRole('button', { name: 'Descer cena 1' }).click();
    await p.getByTestId('scene-card').first().getByText('Cofrinho encontra a moeda').waitFor();
    if (await p.getByRole('button', { name: /Gerar cena e elementos \(Gemini\)/ }).first().isEnabled()) throw new Error('Gemini deveria estar desativado');
    await p.getByTestId('scene-card').first().getByRole('button', { name: 'Gerar elementos (vetorial)' }).click();
    await waitJobs();
    await p.getByTestId('scene-card').first().getByRole('img', { name: 'Cofrinho 2' }).waitFor({ timeout: 15000 });
    await p.getByTestId('scene-card').first().getByRole('button', { name: 'Montar composição' }).click();
    await p.waitForURL(/\/visual\/composicoes\/[0-9a-f-]{36}$/);
    await p.getByTestId('stage-layer').nth(1).waitFor();
  });

  await step('editor: arrastar, propriedades, ordem, autosave', async () => {
    compUrl = p.url();
    const layer = p.getByTestId('stage-layer').last();
    await layer.click();
    const x0 = Number(await p.getByLabel('X', { exact: true }).inputValue());
    const box = await layer.boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 5 });
    await p.mouse.up();
    const x1 = Number(await p.getByLabel('X', { exact: true }).inputValue());
    if (x1 <= x0 + 50) throw new Error(`arrasto não moveu: ${x0} → ${x1}`);
    await p.getByLabel(/^Opacidade/).fill('0.6');
    await p.getByLabel(/^Rotação/).fill('15');
    await p.getByTestId('save-state').getByText('Salvo').waitFor({ timeout: 8000 });
    await p.reload({ waitUntil: 'networkidle' });
    const c = await api('GET', '/visual/compositions/' + compUrl.split('/').pop());
    const top = c.layers[c.layers.length - 1];
    if (Math.abs(top.x - x1) > 1 || top.opacity !== 0.6 || top.rotation !== 15) throw new Error('alterações não salvas: ' + JSON.stringify(top));
  });

  await step('adicionar camada da biblioteca, ocultar e versionar', async () => {
    await p.getByRole('button', { name: 'Adicionar' }).click();
    await p.getByRole('dialog').getByRole('list', { name: 'Recursos disponíveis' }).getByText('Cofrinho principal').click();
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=stage-layer]').length === 3);
    await p.getByRole('button', { name: 'Ocultar Cofrinho principal' }).click();
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=stage-layer]').length === 2);
    await p.getByTestId('save-state').getByText('Salvo').waitFor({ timeout: 8000 });
    await p.getByLabel('Descrição da versão').fill('Primeira montagem');
    await p.getByRole('button', { name: 'Salvar versão' }).click();
    await p.getByRole('list', { name: 'Versões da composição' }).getByText('Primeira montagem').waitFor();
  });

  await step('parallax: pré-visualização desloca camadas pela profundidade', async () => {
    const pos = () => p.getByTestId('stage-layer').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
    const a = await pos();
    await p.getByLabel('Posição da câmera').fill('1');
    const z = await pos();
    const deltas = a.map((v, i) => Math.round(z[i] - v));
    if (!(deltas[1] < deltas[0] && deltas[1] < 0)) throw new Error('deslocamentos sem profundidade: ' + deltas);
    await p.getByLabel('Posição da câmera').fill('0');
  });

  await step('exportar imagem (PNG) e clipe parallax MP4 reais', async () => {
    await p.getByRole('button', { name: 'Renderizar imagem' }).click();
    await waitJobs();
    await p.getByRole('list', { name: 'Trabalhos' }).getByText('Pronto').first().waitFor({ timeout: 20000 });
    await p.getByRole('button', { name: 'Gerar clipe parallax (MP4)' }).click();
    await waitJobs();
    const jobs = await api('GET', '/visual/jobs?compositionId=' + compUrl.split('/').pop());
    const mp4 = jobs.find((j) => j.kind === 'parallax');
    if (mp4?.status !== 'done') throw new Error('parallax: ' + JSON.stringify(mp4));
    const r = await p.request.get(`${B}/api/visual/files/${mp4.fileId}`);
    if (r.headers()['content-type'] !== 'video/mp4' || (await r.body()).length < 1000) throw new Error('mp4 inválido');
    const lib = await api('GET', '/visual/assets?kind=composition');
    if (!lib.length) throw new Error('render não foi para a biblioteca');
  });

  await step('Visual Director: revisão de consistência', async () => {
    await p.goto(B + '/visual?tab=direcao', { waitUntil: 'networkidle' });
    const items = p.getByRole('list', { name: 'Recursos para revisão' }).getByRole('button');
    await items.nth(0).click();
    await items.nth(1).click();
    await p.getByRole('button', { name: 'Analisar consistência' }).click();
    await p.getByTestId('direction-report').getByText('Reduzir saturação em 10%').waitFor({ timeout: 15000 });
  });

  await step('vídeo: proposta do Scene Architect vira vídeo; adicionar cena', async () => {
    await p.goto(B + '/visual?tab=cenas', { waitUntil: 'networkidle' });
    await p.getByRole('list', { name: 'Propostas' }).getByRole('button').first().click();
    await p.getByRole('button', { name: 'Criar vídeo com as cenas' }).click();
    await p.waitForURL(/\/visual\/videos\/[0-9a-f-]{36}$/);
    videoUrl = p.url();
    await p.getByTestId('timeline-scene').first().waitFor();
    if ((await p.getByTestId('timeline-scene').count()) !== 1) throw new Error('esperava 1 cena (só uma tem composição)');
    await p.getByTestId('video-layer').first().waitFor();
    await p.getByRole('button', { name: 'Adicionar cena' }).click();
    await p.getByRole('dialog').getByRole('list', { name: 'Composições disponíveis' }).getByRole('button').first().click();
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=timeline-scene]').length === 2);
    await p.getByTestId('video-save-state').getByText('Salvo').waitFor({ timeout: 8000 });
  });

  await step('vídeo: animação por quadros-chave muda a camada na prévia', async () => {
    await p.getByTestId('timeline-scene').first().click();
    const insp = p.getByTestId('scene-inspector');
    await insp.getByRole('list', { name: 'Camadas da cena' }).getByRole('button').last().click();
    await insp.getByLabel('Predefinição de animação').selectOption('enter-left');
    await insp.getByRole('list', { name: 'Quadros-chave' }).getByRole('listitem').nth(1).waitFor();
    const left = () => p.getByTestId('video-layer').last().evaluate((e) => e.getBoundingClientRect().left);
    await p.getByLabel('Posição no vídeo').fill('0');
    const a = await left();
    await p.getByLabel('Posição no vídeo').fill('1.5');
    const z = await left();
    if (!(z - a > 50)) throw new Error(`a camada não entrou pela esquerda: ${a} → ${z}`);
    await p.getByTestId('timeline-scene').nth(1).click();
    await p.getByTestId('scene-inspector').getByLabel('Transição de entrada').selectOption('wipeleft');
    await p.getByTestId('video-save-state').getByText('Salvo').waitFor({ timeout: 8000 });
  });

  await step('vídeo: narração real, ajuste das cenas ao áudio e reprodução', async () => {
    await p.getByLabel('Arquivo de áudio').setInputFiles(`${__dirname}/fixtures/narracao-video.mp3`);
    await p.getByTestId('timeline-audio').first().waitFor({ timeout: 15000 });
    await p.getByTestId('timeline-audio').first().click();
    await p.getByTestId('audio-inspector').getByText(/Arquivo com 6\.\d s/).waitFor();
    await p.getByRole('button', { name: /Ajustar as cenas ao fim deste áudio/ }).click();
    await p.getByTestId('video-time').getByText(/\/ 0:06\.0/).waitFor();
    await p.getByTestId('video-save-state').getByText('Salvo').waitFor({ timeout: 8000 });
    await p.getByLabel('Posição no vídeo').fill('0');
    await p.getByRole('button', { name: 'Reproduzir' }).click();
    await p.waitForTimeout(1200);
    await p.getByRole('button', { name: 'Pausar' }).click();
    const txt = await p.getByTestId('video-time').textContent();
    if (/^0:00\.0/.test(txt)) throw new Error('relógio não avançou: ' + txt);
  });

  await step('vídeo: versão, exportação MP4 real com áudio e persistência', async () => {
    await p.getByLabel('Descrição da versão do vídeo').fill('Corte 1');
    await p.getByRole('button', { name: 'Salvar versão' }).click();
    await p.getByRole('list', { name: 'Versões do vídeo' }).getByText('Corte 1').waitFor();
    await p.getByTestId('video-save-state').getByText('Salvo').waitFor({ timeout: 8000 });
    await p.getByRole('button', { name: 'Exportar vídeo (MP4)' }).click();
    await waitJobs();
    await p.getByRole('list', { name: 'Trabalhos' }).getByText('Pronto').first().waitFor({ timeout: 30000 });
    const id = videoUrl.split('/').pop();
    const [job] = await api('GET', '/visual/jobs?videoId=' + id);
    if (job.status !== 'done' || job.kind !== 'video') throw new Error('exportação: ' + JSON.stringify(job));
    const r = await p.request.get(`${B}/api/visual/files/${job.fileId}`);
    if (r.headers()['content-type'] !== 'video/mp4' || (await r.body()).length < 5000) throw new Error('mp4 inválido');
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByTestId('timeline-audio').first().waitFor();
    if ((await p.getByTestId('timeline-scene').count()) !== 2) throw new Error('cenas não persistiram');
    const v = await api('GET', '/visual/videos/' + id);
    if (!Object.values(v.timeline.scenes[0].animations).some((k) => k.length === 2) || v.timeline.scenes[1].transition.type !== 'wipeleft' || Math.abs(v.durationSec - 6) > 0.2) throw new Error('timeline salva incorreta: ' + JSON.stringify(v.timeline).slice(0, 300));
  });

  await step('mobile: estúdio sem rolagem horizontal', async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    for (const u of ['/visual', compUrl.replace(B, ''), assetUrl.replace(B, ''), videoUrl.replace(B, '')]) {
      await p.goto(B + u, { waitUntil: 'networkidle' });
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) throw new Error(`${u}: rolagem horizontal ${over}px`);
    }
    await p.screenshot({ path: `${SP}/visual-mobile.png` });
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.goto(compUrl, { waitUntil: 'networkidle' });
    await p.screenshot({ path: `${SP}/visual-editor.png` });
  });

  if (errors.length) { console.log('ERROS\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('VISUAL OK');
  await b.close();
})();
