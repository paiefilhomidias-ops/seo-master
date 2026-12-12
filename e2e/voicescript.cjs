// VoiceScript Architect (Bloco 12): criar, adaptar (IA simulada no servidor de teste com o formato real do agente),
// aceitar/rejeitar por alteração, aplicar como versão, indicações por frase, edição manual, comparação, restauração,
// adaptação de trecho, envio ao Voiceover com pausas, volta da narração e isolamento entre workspaces.
const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 950 }, deviceScaleFactor: 1, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource|play\(\)|NotSupportedError|NotAllowedError/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/vsfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data, user = 'demo-a') => {
    const r = await fetch('http://localhost:4000/api' + path, { method, headers: { cookie: `sm_dev_user=${user}`, ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined });
    return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) };
  };
  const SCRIPT = 'Você sabia que o Sr. Silva economizou dinheiro em 3 meses? Pois é.\n\nHoje eu mostro três passos simples. O primeiro é o mais fácil.';
  let url, id, voiceUrl;

  await step('menu, lista vazia e novo roteiro', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'VoiceScript Architect' }).first().click();
    await p.waitForURL(/\/voicescript$/);
    await p.getByText('Nenhum roteiro ainda').waitFor();
    await p.getByRole('button', { name: 'Novo roteiro' }).click();
    const d = p.getByRole('dialog');
    await d.getByLabel('Nome do vídeo').fill('Episódio da economia');
    await d.getByLabel('Estilo de narração').selectOption('conversacional');
    await d.getByLabel('Roteiro original').fill(SCRIPT);
    await d.getByRole('button', { name: 'Criar roteiro' }).click();
    await p.waitForURL(/\/voicescript\/[0-9a-f-]{36}$/);
    url = p.url(); id = url.split('/').pop();
    await p.getByText('Nenhuma proposta em revisão.').waitFor();
    await p.getByLabel('Roteiro original').getByText(/Sr\. Silva/).waitFor();
    // Verificação local (sem IA) já aponta a abreviação e o número.
    await p.getByLabel('Análise do roteiro').getByText(/frase 1/).first().waitFor();
  });

  await step('adaptar: proposta por alteração, sem mudar o roteiro', async () => {
    await p.getByRole('button', { name: 'Adaptar roteiro' }).click();
    await p.getByTestId('vs-proposal').waitFor({ timeout: 20000 });
    await p.getByText('Motivo: [teste] Abreviação e número por extenso').waitFor();
    await p.getByText('Motivo: [teste] Transição falada entre as ideias').waitFor();
    await p.getByText('Pausa de 600 ms').waitFor();
    const s = await api('GET', '/voicescript/scripts/' + id);
    if (s.body.currentVersion !== 1 || !s.body.current.text.includes('Sr. Silva')) throw new Error('roteiro mudou antes do aceite');
  });

  await step('aceitar e rejeitar itens, prévia e aplicar como nova versão', async () => {
    await p.getByRole('button', { name: 'Aceitar alteração 1' }).click();
    await p.getByRole('button', { name: 'Aceitar alteração 1' }).and(p.locator('[aria-pressed=true]')).waitFor();
    await p.getByRole('button', { name: 'Rejeitar alteração 2' }).click();
    await p.getByRole('button', { name: 'Rejeitar alteração 2' }).and(p.locator('[aria-pressed=true]')).waitFor();
    for (const n of ['pausa 1', 'ênfase 1', 'pronúncia 1']) {
      await p.getByRole('button', { name: 'Aceitar ' + n }).click();
      await p.getByRole('button', { name: 'Aceitar ' + n }).and(p.locator('[aria-pressed=true]')).waitFor();
    }
    await p.getByRole('button', { name: 'Rejeitar entonação 1' }).click();
    await p.getByText('4 de 6 itens aceitos').waitFor();
    await p.getByLabel('Prévia com o que foi aceito').check();
    const prev = p.getByLabel('Prévia do roteiro com as alterações aceitas');
    await prev.getByText(/senhor Silva economizou dinheiro em três meses/).waitFor();
    if (await prev.getByText(/E tem mais/).count()) throw new Error('alteração rejeitada apareceu na prévia');
    await p.getByRole('button', { name: 'Aplicar aceitas (nova versão)' }).click();
    await p.getByText('Nenhuma proposta em revisão.').waitFor();
    await p.getByRole('tab', { name: 'Roteiro preparado' }).click();
    await p.getByText('Versão 2 · Adaptação').waitFor();
    const doc = p.getByLabel('Roteiro preparado');
    await doc.getByText(/senhor Silva/).waitFor();
    await doc.getByLabel('pausa de 600 ms').waitFor();
    await doc.getByText('Pois é.').waitFor();
    await doc.getByText('SEO → ésse-é-ó').waitFor();
  });

  await step('indicações por frase viram versão', async () => {
    await p.getByLabel('Roteiro preparado').getByRole('button', { name: /O primeiro é o mais fácil/ }).click();
    const d = p.getByRole('dialog');
    await d.getByLabel('Pausa depois da frase (ms)').fill('900');
    await d.getByLabel('Entonação').fill('firmeza');
    await d.getByRole('button', { name: 'Salvar (nova versão)' }).click();
    await d.waitFor({ state: 'detached' });
    await p.getByText('Versão 3 · Edição manual').waitFor();
    await p.getByLabel('Roteiro preparado').getByLabel('pausa de 900 ms').waitFor();
  });

  await step('comparar original com a versão atual', async () => {
    await p.getByRole('tab', { name: 'Comparar' }).click();
    await p.getByTestId('vs-compare-summary').getByText(/1 frase\(s\) diferente\(s\)/).waitFor();
    await p.getByLabel('Diferenças entre as versões').locator('del', { hasText: 'Sr.' }).waitFor();
    await p.getByLabel('Diferenças entre as versões').locator('ins', { hasText: 'senhor' }).waitFor();
  });

  await step('copiar e exportar', async () => {
    await p.getByRole('tab', { name: 'Roteiro preparado' }).click();
    await p.getByRole('button', { name: 'Copiar' }).click();
    await p.getByRole('button', { name: 'Copiado' }).waitFor();
    const clip = await p.evaluate(() => navigator.clipboard.readText());
    if (!clip.includes('senhor Silva') || clip.includes('⏸')) throw new Error('cópia inválida: ' + clip);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Roteiro do narrador' }).click()]);
    const txt = require('fs').readFileSync(await dl.path(), 'utf8');
    if (!txt.includes("[pausa 600 ms]") || !txt.includes("SEO → ésse-é-ó")) throw new Error('roteiro do narrador sem pausas: ' + txt.slice(0, 200));
  });

  await step('enviar ao Voiceover com as pausas e voltar pela narração', async () => {
    await p.getByRole('button', { name: 'Gerar por frases (Sentence Sync)' }).click();
    await p.waitForURL(/\/narracao\/[0-9a-f-]{36}\?tab=frases$/);
    voiceUrl = p.url().split('?')[0];
    await p.getByTestId('segment').first().waitFor();
    const v = await api('GET', '/voice/projects/' + voiceUrl.split('/').pop());
    const pauses = v.body.segments.map((s) => s.pauseAfterMs);
    if (pauses[0] !== 600 || !pauses.includes(900)) throw new Error('pausas não aplicadas: ' + JSON.stringify(pauses));
    if (!/senhor Silva/.test(v.body.script) || /⏸|\[/.test(v.body.script)) throw new Error('texto enviado com marcação: ' + v.body.script);
    await p.getByRole('button', { name: 'Revisar roteiro (VoiceScript)' }).click();
    await p.waitForURL(new RegExp(`/voicescript/${id}`));
    await p.getByText(/Narração: Episódio da economia/).waitFor();
  });

  await step('edição manual, histórico e restauração', async () => {
    await p.goto(url + '?tab=roteiro', { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Editar texto' }).click();
    const ta = p.getByLabel('Roteiro adaptado (parágrafos separados por linha em branco)');
    await ta.fill((await ta.inputValue()).replace('Pois é.', 'Pois é, isso mesmo.'));
    await p.getByLabel('Descrição da versão (opcional)').fill('ajuste manual');
    await p.getByRole('button', { name: 'Salvar como nova versão' }).click();
    await p.getByText('Versão 4 · Edição manual').waitFor();
    await p.getByLabel('Roteiro preparado').getByLabel('pausa de 600 ms').waitFor(); // frase idêntica manteve a pausa
    await p.getByRole('tab', { name: 'Histórico' }).click();
    await p.getByText('ajuste manual').waitFor();
    await p.getByRole('button', { name: 'Restaurar versão 1' }).click();
    await p.getByText('v5 · atual').waitFor();
    const s = await api('GET', '/voicescript/scripts/' + id);
    if (s.body.current.text !== s.body.originalText) throw new Error('restauração não voltou ao original');
    if (s.body.versions.length !== 5) throw new Error('versões perdidas: ' + s.body.versions.length);
  });

  await step('adaptar só um parágrafo', async () => {
    await p.getByRole('tab', { name: /Adaptação/ }).click();
    await p.getByLabel('Parágrafos escolhidos').check();
    await p.getByLabel('Parágrafo 2').check();
    await p.getByLabel('Instruções para esta adaptação (opcional)').fill('mais leve');
    await p.getByRole('button', { name: 'Adaptar roteiro' }).click();
    await p.getByTestId('vs-proposal').waitFor({ timeout: 20000 });
    await p.getByText(/parágrafos 2/).waitFor();
    const props = await api('GET', `/voicescript/scripts/${id}/proposals`);
    const cur = (await api('GET', '/voicescript/scripts/' + id)).body.proposal;
    if (cur.edits.some((e) => e.paragraph !== 1)) throw new Error('editou fora do trecho: ' + JSON.stringify(cur.edits));
    if (props.body.length < 2) throw new Error('histórico de adaptações incompleto');
    await p.getByRole('button', { name: 'Descartar proposta' }).click();
    await p.getByText('Nenhuma proposta em revisão.').waitFor();
  });

  await step('lista, isolamento e responsivo', async () => {
    await p.goto(B + '/voicescript', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: /Episódio da economia/ }).getByText('Enviado à narração').waitFor();
    const other = await api('GET', '/voicescript/scripts/' + id, null, 'demo-b');
    if (other.status !== 404) throw new Error('outro workspace leu o roteiro: ' + other.status);
    const list = await api('GET', '/voicescript/scripts', null, 'demo-b');
    if (list.body.length !== 0) throw new Error('lista vazou');
    await p.screenshot({ path: `${SP}/voicescript-list.png` });
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.screenshot({ path: `${SP}/voicescript-editor.png`, fullPage: true });
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(url, { waitUntil: 'networkidle' });
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) throw new Error('rolagem horizontal no celular: ' + over);
  });

  if (errors.length) { console.log('ERROS\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('VOICESCRIPT OK');
  await b.close();
})();
