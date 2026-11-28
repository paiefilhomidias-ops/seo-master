const { chromium, devices } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try {
      await fn();
      console.log('ok   ' + name);
    } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]);
      await p.screenshot({ path: `${SP}/cfail-${name.replace(/\W+/g, '-')}.png` });
      await b.close();
      process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  let id;

  await step('pré-condição: agentes e projeto com plano', async () => {
    await p.goto(B + '/agentes', { waitUntil: 'networkidle' });
    for (const slug of ['research-agent', 'script-agent', 'seo-agent']) await api('POST', `/agents/catalog/${slug}/hire`);
    const proj = await api('POST', '/sigma/projects', {});
    id = proj.id;
    await api('POST', `/sigma/projects/${id}/plan`, {});
  });

  await step('lista de projetos do Canvas', async () => {
    await p.goto(B + '/canvas', { waitUntil: 'networkidle' });
    await p.getByRole('heading', { name: 'Agent Canvas' }).waitFor();
    await p.getByTestId(`canvas-project-${id}`).click();
    await p.waitForURL(new RegExp(`/canvas/${id}$`));
    await p.getByTestId('canvas-board').waitFor();
  });

  await step('conexão ao vivo e prévia do plano', async () => {
    await p.locator('[data-testid="live-indicator"][data-status="live"]').waitFor({ timeout: 10000 });
    await p.getByText(/Prévia do plano v1/).waitFor();
    for (const k of ['t1', 't2', 't3']) await p.getByTestId(`canvas-node-task-${k}`).waitFor();
    await p.screenshot({ path: SP + '/canvas-1-preview.png' });
  });

  await step('aprova o plano pelo painel do Sigma e acompanha em tempo real', async () => {
    await p.getByRole('button', { name: /^Sigma/ }).click();
    await p.getByTestId('canvas-detail').getByText('Plano aguardando sua aprovação').waitFor();
    await p.getByRole('button', { name: 'Aprovar plano' }).click();
    // Sem recarregar: o estado chega pelo SSE.
    await p.getByTestId('canvas-node-task-t1').getByText('Executando').waitFor({ timeout: 10000 });
    await p.screenshot({ path: SP + '/canvas-2-running.png' });
    await p.getByTestId('canvas-node-task-t3').getByText('Concluída').waitFor({ timeout: 30000 });
    await p.getByTestId('canvas-node-task-t2').getByText('Concluída').waitFor({ timeout: 30000 });
  });

  await step('painel de detalhes da tarefa', async () => {
    await p.getByTestId('canvas-node-task-t3').click();
    const d = p.getByTestId('canvas-detail');
    await d.getByText('Etapas concluídas').waitFor();
    await d.getByText(/Revisão do Sigma da tentativa 1: correções pedidas/).waitFor();
    await d.getByText(/devolvida: \[teste\] Entregue os 5 títulos/).waitFor();
    await d.getByRole('button', { name: 'Abrir conversa com o agente' }).waitFor();
    await d.getByRole('tab', { name: /Resultados/ }).click();
    await d.getByText('Correções pedidas').waitFor();
    await d.getByText('Aceita pelo Sigma').waitFor();
    await d.getByRole('tab', { name: 'Histórico' }).click();
    await d.getByText(/Consumo desta tarefa: \d+ créditos · 4 chamada/).waitFor();
    await p.screenshot({ path: SP + '/canvas-3-task.png' });
  });

  await step('visão de equipe: estados reais e conversa individual', async () => {
    await p.getByRole('radio', { name: 'Equipe' }).click();
    await p.getByTestId('canvas-node-sigma').getByText('Aguardando aprovação').waitFor({ timeout: 15000 });
    const seo = p.getByTestId('canvas-node-agent-seo-agent');
    await seo.getByText('Concluído').waitFor();
    await seo.getByText('1/1').waitFor();
    await seo.click();
    const d = p.getByTestId('canvas-detail');
    await d.getByText('[teste] Manter frases curtas', { exact: false }).waitFor();
    await p.screenshot({ path: SP + '/canvas-4-team.png' });
    await d.getByRole('button', { name: 'Abrir conversa individual' }).click();
    await p.waitForURL(/\/agentes\/meus\/[0-9a-f-]{36}/);
    await p.goBack();
    await p.getByTestId('canvas-board').waitFor();
  });

  await step('arrastar, agrupar e salvar layout', async () => {
    await p.getByRole('radio', { name: 'Equipe' }).click();
    const node = p.getByTestId('canvas-node-agent-script-agent');
    const box = await node.boundingBox();
    await p.mouse.move(box.x + 60, box.y + 20);
    await p.mouse.down();
    await p.mouse.move(box.x + 60, box.y - 200, { steps: 8 });
    await p.mouse.up();
    await p.getByTestId('canvas-node-agent-script-agent').click({ modifiers: ['Control'] });
    await p.getByTestId('canvas-node-agent-seo-agent').click({ modifiers: ['Control'] });
    await p.getByRole('button', { name: 'Agrupar' }).click();
    await p.getByLabel('Nome do grupo').fill('Produção');
    await p.getByRole('button', { name: 'Criar grupo' }).click();
    await p.locator('[data-testid^="canvas-group-"]').waitFor();
    await p.getByRole('button', { name: 'Salvar layout' }).click();
    await p.getByText(/Layout salvo/).waitFor();
    const st = await api('GET', `/canvas/projects/${id}`);
    if (st.layout.version !== 1 || st.layout.data.groups[0].name !== 'Produção' || !st.layout.data.positions['agent:script-agent']) throw new Error('layout ' + JSON.stringify(st.layout));
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: 'Equipe' }).click();
    await p.locator('[data-testid^="canvas-group-"]').getByText('Produção').waitFor();
    await p.screenshot({ path: SP + '/canvas-5-group.png' });
  });

  await step('edita o fluxo real: nova tarefa conectada, validada pelo Sigma', async () => {
    await p.getByRole('radio', { name: 'Fluxo de tarefas' }).click();
    await p.getByRole('button', { name: 'Editar fluxo' }).click();
    await p.getByTestId('edit-bar').waitFor();
    await p.getByRole('button', { name: 'Nova tarefa' }).click();
    const ed = p.getByTestId('task-editor');
    await ed.getByText('Editar t4').waitFor();
    await ed.getByRole('textbox').first().fill('Checklist de publicação');
    await p.getByTestId('canvas-node-task-t4').waitFor();
    await p.waitForTimeout(800); // reenquadramento após abrir o editor
    // Conecta t2 -> t4 arrastando da saída para a entrada.
    const src = p.getByTestId('canvas-node-task-t2').locator('.react-flow__handle.source');
    const dst = p.getByTestId('canvas-node-task-t4').locator('.react-flow__handle.target');
    const s = await src.boundingBox();
    const t = await dst.boundingBox();
    await p.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
    await p.mouse.down();
    await p.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 12 });
    await p.mouse.up();
    await ed.getByText(/Dependências: t2/).waitFor({ timeout: 5000 });
    await p.screenshot({ path: SP + '/canvas-6-edit.png' });
    await p.getByRole('button', { name: 'Revisar e enviar ao Sigma' }).click();
    await p.getByText(/Nova tarefa t4 — Checklist de publicação \(Research Agent\), depois de t2/).waitFor();
    await p.getByRole('button', { name: 'Validar e enviar' }).click();
    await p.getByText(/Fluxo validado pelo Sigma/).waitFor({ timeout: 10000 });
    await p.getByTestId('canvas-detail').getByText(/Aprovar o plano v2/).waitFor();
  });

  await step('salva como modelo e gerencia modelos', async () => {
    await p.getByRole('button', { name: /Modelos/ }).click();
    await p.getByRole('menuitem', { name: 'Salvar este fluxo como modelo' }).click();
    await p.getByLabel('Nome do modelo').fill('Shorts com checklist');
    await p.getByRole('button', { name: 'Salvar modelo' }).click();
    await p.getByText(/Modelo salvo/).waitFor();
    await p.goto(B + '/canvas/modelos', { waitUntil: 'networkidle' });
    await p.getByText('Shorts com checklist').waitFor();
    await p.getByText('2 etapas · 4 tarefas · v1').waitFor();
    await p.getByRole('button', { name: 'Duplicar' }).click();
    await p.getByText('Shorts com checklist (cópia)').waitFor();
    await p.screenshot({ path: SP + '/canvas-7-templates.png' });
    await p.getByRole('button', { name: 'Editar' }).first().click();
    await p.waitForURL(/\/canvas\/modelos\/[0-9a-f-]{36}$/);
    await p.getByTestId('canvas-node-task-t4').waitFor();
    await p.getByRole('button', { name: 'Salvar modelo' }).click();
    await p.getByText('Modelo salvo.').waitFor();
  });

  await step('histórico de execuções e comando ao Sigma', async () => {
    await p.goto(B + '/canvas/' + id, { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Histórico' }).click();
    const h = p.getByTestId('canvas-history');
    await h.getByText('Plano v1').waitFor();
    await h.getByText('Entrega aguardando aprovação').waitFor();
    await h.getByText(/3\/3 concluídas/).waitFor();
    await h.getByText('Plano v1').click();
    await h.getByText('Linha do tempo').waitFor();
    await h.getByText(/Títulos v1/).first().waitFor();
    await p.screenshot({ path: SP + '/canvas-8-history.png' });
    await p.getByRole('button', { name: /^Sigma/ }).click();
    await p.getByLabel('Comando ao Sigma').fill('Como está o projeto?');
    await p.getByRole('button', { name: 'Enviar' }).click();
    await p.getByTestId('sigma-reply').getByText(/O projeto está em andamento/).waitFor({ timeout: 10000 });
  });

  await step('navegação e responsividade', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Agent Canvas' }).first().click();
    await p.waitForURL(/\/canvas$/);
    const m = await b.newContext({ ...devices['iPhone 13'] });
    const mp = await m.newPage();
    await mp.goto(B + '/canvas/' + id, { waitUntil: 'networkidle' });
    await mp.getByTestId('canvas-node-task-t1').waitFor();
    await mp.getByTestId('canvas-node-task-t1').click();
    await mp.getByTestId('canvas-detail').getByText('Objetivo').waitFor();
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    if (overflow) throw new Error('rolagem horizontal no celular');
    await mp.screenshot({ path: SP + '/canvas-9-mobile.png' });
    await m.close();
  });

  if (errors.length) {
    console.log('ERROS DE CONSOLE:\n' + errors.join('\n'));
    await b.close();
    process.exit(1);
  }
  await b.close();
  console.log('canvas: tudo ok');
})();
