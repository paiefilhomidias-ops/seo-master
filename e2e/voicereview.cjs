// Voiceover Review (Bloco 15): revisão real da montagem do Sentence Sync (medição do áudio com ffmpeg, STT do provedor
// de teste, alinhamento com as frases), player e linha do tempo, tocar trecho, regenerar só a frase com aprovação,
// envio ao VoiceScript como proposta, nova análise com comparação, envio de arquivo, relatório e isolamento.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 950 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource|play\(\)|NotSupportedError|NotAllowedError|AbortError/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/rvfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data, user = 'demo-a') => {
    const r = await fetch('http://localhost:4000/api' + path, { method, headers: { cookie: `sm_dev_user=${user}`, ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined });
    return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) };
  };
  const until = async (fn, ms = 30000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('tempo esgotado'); await new Promise((r) => setTimeout(r, 400)); } };
  const VOICE = { voiceId: 'voz-teste-1', voiceName: '[teste] Ana', modelId: 'eleven_multilingual_v2', languageCode: 'pt', style: 'natural', params: { stability: 0.5, similarityBoost: 0.75, style: 0, useSpeakerBoost: true, speed: 1 } };
  const SCRIPT = 'Hoje eu mostro três passos simples para organizar as finanças da casa.\n\nO primeiro passo é anotar todos os gastos do mês com calma.\n\nNo fim, você decide o ritmo da mudança.';
  let projectId, vpid, url, rid, segs;

  await step('preparar: projeto e narração montada no Sentence Sync', async () => {
    projectId = (await api('POST', '/workspace/projects', { name: 'Canal Finanças (review)' })).body.id;
    const v = await api('POST', '/voice/projects', { name: 'Episódio das finanças', script: SCRIPT, projectId, settings: VOICE });
    vpid = v.body.id;
    if (v.body.segments.length !== 3) throw new Error('esperava 3 frases, veio ' + v.body.segments.length);
    await api('POST', `/voice/projects/${vpid}/generate`, {});
    await until(async () => (await api('GET', '/voice/projects/' + vpid)).body.segments.every((s) => s.status === 'ready'));
    await api('POST', `/voice/projects/${vpid}/assemble`, {});
    await until(async () => (await api('GET', `/voice/projects/${vpid}/jobs`)).body.some((j) => j.kind === 'assemble' && j.status === 'done'));
    segs = (await api('GET', '/voice/projects/' + vpid)).body.segments;
  });

  await step('menu, lista vazia e atalho a partir da narração', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Voiceover Review' }).first().click();
    await p.waitForURL(/\/revisao-narracao$/);
    await p.getByText('Nenhuma revisão ainda').waitFor();
    await p.goto(B + '/narracao/' + vpid, { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Revisar narração (Voiceover Review)' }).click();
    await p.waitForURL(/\/revisao-narracao\?voiceProjectId=/);
  });

  await step('nova revisão da montagem: fila, etapas e resultado', async () => {
    const d = p.getByRole('dialog');
    await d.getByRole('option', { name: /Sentence Sync/ }).and(p.locator('[aria-selected=true]')).waitFor();
    await d.getByLabel('Nome da revisão').fill('Revisão do episódio das finanças');
    await d.getByLabel('Estilo pretendido').selectOption('documental');
    await d.getByRole('button', { name: 'Iniciar análise' }).click();
    await p.waitForURL(/\/revisao-narracao\/[0-9a-f-]{36}$/);
    url = p.url(); rid = url.split('/').pop();
    await p.getByTestId('rv-report').waitFor({ timeout: 30000 });
    await p.getByText(/\[teste\] \d+ ponto\(s\) medido\(s\)/).waitFor();
    await p.getByText('Agente Voiceover Review', { exact: true }).waitFor();
    const r = (await api('GET', '/voice-review/reviews/' + rid)).body;
    if (r.status !== 'done' || !r.source.bySentence || !r.transcript) throw new Error('análise incompleta');
    if (r.sentences.map((s) => s.segmentId).join() !== segs.map((s) => s.id).join()) throw new Error('frases não ligadas ao Sentence Sync');
    const job = (await api('GET', `/voice/projects/${vpid}/jobs`)).body.find((j) => j.kind === 'assemble' && j.status === 'done');
    r.sentences.forEach((s, i) => { const t = job.result.timings[i]; if (s.start < t.start - 0.01 || s.end > t.end + 0.01) throw new Error('tempo da frase fora da montagem'); });
    if (r.criteria.find((c) => c.key === 'naturalidade').state !== 'nao_avaliado') throw new Error('naturalidade não deveria ser avaliada');
  });

  await step('linha do tempo, trecho com palavra trocada e tocar o trecho', async () => {
    await p.getByTestId('rv-timeline').waitFor();
    const card = p.getByTestId('rv-issue').filter({ hasText: 'palavras não reconhecidas' }).first();
    await card.getByText('“simples” → “simplórios”', { exact: false }).waitFor();
    await card.getByText('[teste] Sugestão para').waitFor();
    await card.locator('p', { hasText: 'Versão alternativa:' }).filter({ hasText: 'bem simples' }).waitFor(); // versão alternativa do agente
    await card.getByRole('button', { name: /Ouvir trecho/ }).click();
    await p.waitForFunction(() => { const a = document.querySelector('audio'); return a && a.currentTime > 0.2; }, null, { timeout: 10000 });
    // Range real (o reprodutor pede pedaços do arquivo).
    const rr = await fetch(`http://localhost:4000/api/voice-review/reviews/${rid}/audio`, { headers: { cookie: 'sm_dev_user=demo-a', range: 'bytes=0-99' } });
    if (rr.status !== 206 || (await rr.arrayBuffer()).byteLength !== 100) throw new Error('Range não funcionou');
  });

  await step('regenerar só a frase, ouvir e aprovar; demais frases intactas', async () => {
    const card = p.getByTestId('rv-issue').filter({ hasText: 'palavras não reconhecidas' }).first();
    await card.getByRole('button', { name: 'Regenerar esta frase' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Gerar nova versão' }).click();
    const sync = p.getByTestId('rv-sync');
    await sync.getByRole('button', { name: 'Aprovar e substituir' }).waitFor({ timeout: 20000 });
    await sync.getByRole('button', { name: /Ouvir nova versão da frase 1/ }).waitFor();
    const before = (await api('GET', '/voice/projects/' + vpid)).body.segments;
    if (before[0].current.id !== segs[0].current.id) throw new Error('a frase mudou antes da aprovação');
    await sync.getByRole('button', { name: 'Aprovar e substituir' }).click();
    await sync.getByText(/Versão nova em uso/).waitFor();
    const after = (await api('GET', '/voice/projects/' + vpid)).body.segments;
    if (after[0].current.id === segs[0].current.id) throw new Error('nova versão não aprovada');
    if (after[1].current.id !== segs[1].current.id || after[2].current.id !== segs[2].current.id) throw new Error('outras frases mudaram');
    const takes = (await api('GET', `/voice/segments/${segs[0].id}/takes`)).body;
    if (takes.length !== 2) throw new Error('versão anterior não preservada');
  });

  await step('enviar o trecho ao VoiceScript: proposta para aprovar', async () => {
    const card = p.getByTestId('rv-issue').filter({ hasText: 'palavras não reconhecidas' }).first();
    await card.getByRole('checkbox').check();
    await p.getByRole('button', { name: 'Enviar 1 ao VoiceScript' }).click();
    await p.getByText(/versão\(ões\) alternativa\(s\) enviadas como proposta/).waitFor();
    await p.getByRole('link', { name: 'Abrir no VoiceScript' }).click();
    await p.waitForURL(/\/voicescript\/[0-9a-f-]{36}/);
    await p.getByTestId('vs-proposal').waitFor();
    await p.getByText(/Voiceover Review/).first().waitFor();
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.getByTestId('rv-report').waitFor();
  });

  await step('texto × narração, relatório e marcar resolvido', async () => {
    await p.getByRole('tab', { name: 'Texto × narração' }).click();
    await p.getByText('Ouvido:').first().waitFor();
    await p.locator('del', { hasText: 'simples' }).first().waitFor();
    await p.getByRole('tab', { name: 'Relatório' }).click();
    await p.getByRole('cell', { name: 'Loudness integrado' }).waitFor();
    await p.getByText('não são notas científicas ou absolutas', { exact: false }).first().waitFor();
    await p.getByRole('heading', { name: 'Não avaliado' }).waitFor();
    await p.getByRole('tab', { name: /Trechos/ }).click();
    const cards = p.getByTestId('rv-issue').filter({ hasText: 'palavras não reconhecidas' });
    const n = await cards.count();
    await cards.first().getByRole('button', { name: 'Resolvido' }).click();
    await until(async () => (await cards.count()) === n - 1, 10000); // some da lista "Em aberto"
    await p.getByRole('tab', { name: 'Histórico' }).click();
    await p.getByText(/Nova versão da frase 1 solicitada/).waitFor();
    await p.getByText(/enviados ao VoiceScript/).waitFor();
  });

  await step('nova análise da montagem atualizada com comparação; relatório salvo no projeto', async () => {
    await api('POST', `/voice/projects/${vpid}/assemble`, {});
    await until(async () => (await api('GET', `/voice/projects/${vpid}/jobs`)).body.filter((j) => j.kind === 'assemble' && j.status === 'done').length >= 2);
    await p.getByRole('button', { name: 'Nova análise' }).click();
    await p.waitForURL((u) => !u.toString().endsWith(rid));
    await p.getByTestId('rv-report').waitFor({ timeout: 30000 });
    await p.getByRole('tab', { name: 'Relatório' }).click();
    await p.getByTestId('rv-comparison').getByText('Comparação com a análise anterior').waitFor();
    await p.getByRole('button', { name: 'Salvar no projeto' }).click();
    await p.getByRole('status').filter({ hasText: 'Relatório salvo no projeto como' }).waitFor();
    const md = await fetch(`http://localhost:4000/api/voice-review/reviews/${p.url().split('/').pop()}/report.md`, { headers: { cookie: 'sm_dev_user=demo-a' } });
    const text = await md.text();
    if (!text.includes('## Comparação com a análise anterior') || !text.includes('## Trechos que precisam de atenção')) throw new Error('relatório incompleto');
    await p.screenshot({ path: `${SP}/review-editor.png`, fullPage: true });
  });

  await step('enviar arquivo de áudio sem transcrição: só o sinal, sem conclusões sobre pronúncia', async () => {
    const wav = `${SP}/rv-upload.wav`;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-filter_complex', 'anoisesrc=a=0.002:d=0.4:r=44100[a];sine=f=170:d=2.5:r=44100,volume=0.3[b];anoisesrc=a=0.002:d=1.4:r=44100[c];sine=f=170:d=2:r=44100,volume=0.3[d];anoisesrc=a=0.002:d=0.4:r=44100[e];[a][b][c][d][e]concat=n=5:v=0:a=1[o]', '-map', '[o]', '-ac', '1', wav]);
    await p.goto(B + '/revisao-narracao', { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Nova revisão' }).click();
    const d = p.getByRole('dialog');
    await d.locator('#rv-file').setInputFiles(wav);
    await d.getByLabel('Nome da revisão').fill('Locução enviada');
    await d.getByRole('checkbox', { name: /Transcrever com a ElevenLabs/ }).uncheck();
    await d.getByRole('button', { name: 'Iniciar análise' }).click();
    await p.waitForURL(/\/revisao-narracao\/[0-9a-f-]{36}$/);
    await p.getByTestId('rv-report').waitFor({ timeout: 30000 });
    await p.getByText('Clareza da pronúncia: não avaliado').waitFor();
    await p.getByRole('tab', { name: 'Relatório' }).click();
    await p.getByText('Transcrição desativada nesta revisão.', { exact: false }).first().waitFor();
    const r = (await api('GET', '/voice-review/reviews/' + p.url().split('/').pop())).body;
    if (r.transcript || r.issues.some((i) => i.category === 'pronuncia')) throw new Error('não deveria haver conclusões de pronúncia');
    if (Math.abs(r.metrics.durationSec - 6.7) > 0.15) throw new Error('duração medida errada: ' + r.metrics.durationSec);
    // Arquivo que não é áudio é recusado.
    const f = new FormData();
    f.append('options', JSON.stringify({ name: 'x' }));
    f.append('file', new Blob(['não é áudio']), 'x.mp3');
    const bad = await fetch('http://localhost:4000/api/voice-review/upload', { method: 'POST', headers: { cookie: 'sm_dev_user=demo-a' }, body: f });
    if (bad.status !== 400) throw new Error('arquivo inválido aceito: ' + bad.status);
  });

  await step('histórico na lista e isolamento entre workspaces', async () => {
    await p.goto(B + '/revisao-narracao', { waitUntil: 'networkidle' });
    await p.getByRole('list', { name: 'Revisões de narração' }).getByRole('listitem').nth(2).waitFor();
    if ((await api('GET', '/voice-review/reviews/' + rid, null, 'demo-b')).status !== 404) throw new Error('outro workspace vê a revisão');
    if ((await fetch(`http://localhost:4000/api/voice-review/reviews/${rid}/audio`, { headers: { cookie: 'sm_dev_user=demo-b' } })).status !== 404) throw new Error('outro workspace ouve o áudio');
    if ((await api('GET', '/voice-review/reviews', null, 'demo-b')).body.length !== 0) throw new Error('lista vazou');
  });

  await step('celular: editor sem rolagem horizontal', async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.getByTestId('rv-timeline').waitFor();
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 2) throw new Error('rolagem horizontal de ' + over + 'px');
    await p.screenshot({ path: `${SP}/review-mobile.png`, fullPage: true });
  });

  if (errors.length) { console.log('ERROS NO NAVEGADOR:\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('TUDO OK');
  await b.close();
})();
