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
  const step = async (name, fn) => { try { await fn(); console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]); await p.screenshot({ path: `${SP}/sfail-${name.replace(/\W+/g,'-')}.png` }); await b.close(); process.exit(1); } };
  let agentUrl = '';

  await step('criador simplificado: entrevista e configuração', async () => {
    await p.goto(B + '/agentes/studio', { waitUntil: 'networkidle' });
    await p.getByRole('heading', { name: 'AI Agent Studio' }).waitFor();
    await p.getByRole('button', { name: /Criador simplificado/ }).click();
    await p.waitForURL(/studio\/novo/);
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('Quero um agente que revise roteiros do meu canal de finanças');
    await p.keyboard.press('Enter');
    await p.getByText('[teste] Que tipo de conteúdo').waitFor({ timeout: 10000 });
    await p.getByRole('textbox', { name: 'Mensagem' }).fill('Roteiros de vídeos longos, personalidade direta e gentil');
    await p.keyboard.press('Enter');
    await p.getByText('[teste] Perfeito!').waitFor({ timeout: 10000 });
    await p.getByRole('button', { name: 'Gerar configuração' }).click();
    await p.getByText('Configuração proposta').waitFor({ timeout: 10000 });
    await p.screenshot({ path: SP + '/st-1-creator.png' });
    await p.getByRole('button', { name: 'Criar agente e abrir editor' }).click();
    await p.waitForURL(/studio\/[0-9a-f-]{36}$/);
    agentUrl = p.url();
    await p.getByText('Rascunho', { exact: true }).waitFor();
  });
  await step('editor: instruções, melhoria com IA e prompt final', async () => {
    await p.getByRole('tab', { name: 'Instruções' }).click();
    await p.getByRole('button', { name: 'Melhorar com IA' }).click();
    await p.getByRole('dialog').getByText('Procedimento em passes explícitos').waitFor({ timeout: 10000 });
    await p.getByRole('button', { name: 'Aplicar ao rascunho' }).click();
    await p.getByText('Alterações não salvas').waitFor();
    await p.getByText('Ver o prompt final que o agente recebe').click();
    await p.getByText(/três passes/).first().waitFor();
    await p.screenshot({ path: SP + '/st-2-instructions.png' });
  });
  await step('modelos e ferramentas: indisponíveis não funcionam', async () => {
    await p.getByRole('tab', { name: 'Modelo' }).click();
    for (const name of [/Gemini 3\.8 Flash/, /Gemini 3\.1 Flash-Lite/, /Manus/]) {
      // integrado mas sem chave: selecionável para configurar antes, porém marcado como indisponível (a execução recusa)
      await p.getByRole('button', { name }).first().getByText('Indisponível', { exact: true }).waitFor();
    }
    await p.getByRole('button', { name: /Claude Haiku 5.5/ }).click();
    await p.getByRole('tab', { name: 'Ferramentas' }).click();
    if (!(await p.getByRole('checkbox', { name: 'Geração de imagens' }).isDisabled())) throw new Error('ferramenta planejada habilitada');
    await p.getByRole('checkbox', { name: 'Pesquisa na internet' }).check();
    await p.screenshot({ path: SP + '/st-3-tools.png' });
  });
  await step('autonomia assistida e limites', async () => {
    await p.getByRole('tab', { name: 'Autonomia' }).click();
    await p.getByRole('radio', { name: 'Assistido' }).click();
  });
  await step('AI Profile Creator: gera, sanitiza e aplica avatar', async () => {
    await p.getByRole('tab', { name: 'Avatar' }).click();
    await p.getByLabel('Aparência e características').fill('Robô revisor simpático com antena');
    await p.getByRole('button', { name: 'Gerar avatar' }).click();
    const img = p.getByRole('img', { name: 'Pré-visualização do avatar' });
    await img.waitFor({ timeout: 10000 });
    await p.waitForFunction(() => { const i = document.querySelector('img[alt="Pré-visualização do avatar"]'); return i && i.complete && i.naturalWidth > 0; });
    const src = await img.getAttribute('src');
    const svg = await (await p.request.get(B + src)).text();
    if (/script/.test(svg)) throw new Error('svg não sanitizado');
    await p.screenshot({ path: SP + '/st-4-avatar.png' });
    await p.getByRole('button', { name: 'Usar este avatar' }).click();
  });
  await step('salvar nova versão', async () => {
    await p.getByRole('button', { name: 'Salvar versão' }).click();
    await p.getByLabel('Descrição da alteração').fill('Instruções melhoradas, Haiku, pesquisa e avatar');
    await p.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click();
    await p.getByText('Versão salva.').waitFor({ timeout: 10000 });
    await p.getByText('v2', { exact: true }).waitFor();
  });
  await step('ambiente de testes: execução, avaliação e consumo', async () => {
    await p.getByRole('tab', { name: 'Testes' }).click();
    await p.getByLabel('Mensagem', { exact: true }).fill('Revise: "Oi pessoal, hoje vamos falar de finanças."');
    await p.getByRole('button', { name: 'Executar teste' }).click();
    await p.getByText('Nota 8.5').waitFor({ timeout: 10000 });
    await p.getByText(/crédito\(s\)/).first().waitFor();
    await p.screenshot({ path: SP + '/st-5-tests.png' });
  });
  await step('ativar e aparecer em Meus Agentes', async () => {
    await p.getByRole('button', { name: 'Ativar' }).click();
    await p.getByText(/Agente ativado/).waitFor({ timeout: 10000 });
    await p.goto(B + '/agentes/meus', { waitUntil: 'networkidle' });
    await p.getByText('[teste] Revisor de Roteiros').waitFor();
    await p.getByText('Próprio').waitFor();
  });
  await step('versões: restaurar', async () => {
    await p.goto(agentUrl, { waitUntil: 'networkidle' });
    await p.getByRole('tab', { name: 'Versões' }).click();
    await p.getByRole('button', { name: 'Restaurar' }).first().click();
    await p.getByText(/restaurada como nova versão/).waitFor({ timeout: 10000 });
    await p.getByText('v3', { exact: true }).first().waitFor();
  });
  await step('workflow visual executável com aprovação', async () => {
    const id = agentUrl.split('/').pop();
    // reativa autonomia assistida (restauração voltou à v1) e salva via API para o teste do fluxo
    const agent = await (await p.request.get(B + '/api/studio/agents/' + id)).json();
    await p.request.put(B + '/api/studio/agents/' + id, { data: { config: { ...agent.config, autonomy: 'assisted' }, note: 'assistido', baseVersion: agent.version } });
    await p.goto(B + '/agentes/studio/workflows', { waitUntil: 'networkidle' });
    await p.getByLabel('Nome do novo workflow').fill('Roteiro revisado');
    await p.getByRole('button', { name: 'Criar' }).click();
    await p.waitForURL(/workflows\/[0-9a-f-]{36}$/);
    const wfId = p.url().split('/').pop();
    const wf = await (await p.request.get(B + '/api/workflows/' + wfId)).json();
    const slug = 'custom-' + id;
    const graph = {
      nodes: [
        { id: 'entrada', type: 'input', position: { x: 0, y: 120 }, data: { label: 'Entrada', fields: [{ key: 'tema', label: 'Tema' }] } },
        { id: 'precisa', type: 'condition', position: { x: 300, y: 120 }, data: { label: 'Precisa de revisão?', question: 'O tema exige revisão cuidadosa?' } },
        { id: 'revisar', type: 'agent', position: { x: 600, y: 40 }, data: { label: 'Revisar roteiro', agentSlug: slug, task: 'Revise um roteiro sobre {{entrada.tema}}', expectedOutput: 'Lista de ajustes', qualityCriteria: [], requiresApproval: false } },
        { id: 'saida', type: 'output', position: { x: 900, y: 120 }, data: { label: 'Resultado', completionCriteria: ['Tem lista de ajustes'] } },
      ],
      edges: [
        { id: 'e1', source: 'entrada', target: 'precisa', branch: null },
        { id: 'e2', source: 'precisa', target: 'revisar', branch: 'yes' },
        { id: 'e3', source: 'precisa', target: 'saida', branch: 'no' },
        { id: 'e4', source: 'revisar', target: 'saida', branch: null },
      ],
    };
    const r = await p.request.put(B + '/api/workflows/' + wfId, { data: { graph, baseVersion: wf.version } });
    if (!r.ok()) throw new Error('graph ' + r.status());
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByText('Precisa de revisão?').waitFor();
    await p.getByText('[teste] Revisor de Roteiros').first().waitFor();
    await p.getByLabel('Tema').fill('finanças pessoais');
    await p.getByRole('button', { name: 'Executar workflow' }).click();
    await p.getByRole('button', { name: 'Aprovar etapa' }).waitFor({ timeout: 15000 });
    await p.screenshot({ path: SP + '/st-6-workflow-approval.png' });
    await p.getByRole('button', { name: 'Aprovar etapa' }).click();
    await p.getByText('Critérios de conclusão atendidos').waitFor({ timeout: 15000 });
    await p.screenshot({ path: SP + '/st-7-workflow-done.png' });
  });
  await step('mobile: editor', async () => {
    const m = await b.newPage({ ...devices['iPhone 13'] });
    m.on('pageerror', e => errors.push('mobile ' + e.message));
    await m.goto(agentUrl, { waitUntil: 'networkidle' });
    await m.waitForTimeout(500);
    await m.screenshot({ path: SP + '/st-8-mobile.png' });
    if (await m.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('overflow');
  });
  console.log('errors: ' + JSON.stringify(errors));
  await b.close();
})();
