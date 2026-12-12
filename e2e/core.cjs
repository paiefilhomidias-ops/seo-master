const { chromium } = require('playwright');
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
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]);
      await p.screenshot({ path: `${SP}/cfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();

  await step('pré-condição: agentes contratados', async () => {
    await p.goto(B + '/agentes', { waitUntil: 'networkidle' });
    for (const slug of ['research-agent', 'script-agent']) await api('POST', `/agents/catalog/${slug}/hire`);
  });

  await step('navegação até o Agent Core e visão geral vazia', async () => {
    await p.goto(B + '/agentes/meus', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Agent Core' }).click();
    await p.waitForURL(/\/agentes\/core$/);
    await p.getByRole('heading', { name: 'Agent Core' }).waitFor();
    await p.getByText('Nenhuma execução no período').waitFor();
  });

  await step('provedores: integrados sem credencial aparecem honestos; NotebookLM não integrado', async () => {
    await tab('Provedores');
    await p.getByTestId('provider-anthropic').getByText('Sem uso ainda').waitFor();
    await p.getByTestId('provider-google').getByText('Sem credencial').waitFor();
    await p.getByTestId('provider-elevenlabs').getByText('Sem uso ainda').waitFor(); // provedor de voz de teste no servidor E2E
    await p.getByTestId('provider-manus').getByText('Sem credencial').waitFor();
    await p.getByTestId('provider-notebooklm').getByText('Não integrado').waitFor();
  });

  await step('comunicação: instrução ao agente', async () => {
    await tab('Comunicação');
    await p.getByLabel('Agente', { exact: true }).selectOption({ label: 'Research Agent' });
    await p.getByLabel('Instrução').fill('Cite as datas das fontes.');
    await p.getByRole('button', { name: 'Enviar instrução' }).click();
    await p.getByText('Instrução registrada. O agente a recebe na próxima tarefa.').waitFor();
    await p.getByRole('list', { name: 'Mensagens' }).getByText('Cite as datas das fontes.').waitFor();
    await p.getByText('Aguardando entrega').waitFor();
  });

  await step('tarefa: delega, executa, aguarda aprovação (Assistido) e conclui', async () => {
    await tab('Tarefas');
    await p.getByText('Nenhuma tarefa delegada').waitFor();
    await p.getByRole('button', { name: 'Nova tarefa' }).click();
    await p.getByLabel('Agente', { exact: true }).selectOption({ label: 'Research Agent · Assistido' });
    await p.getByLabel('Agente alternativo (se o principal estiver indisponível)').selectOption({ label: 'Script Agent' });
    await p.getByLabel('Título').fill('Pesquisar episódios');
    await p.getByLabel('Objetivo').fill('Definir 5 episódios da série.');
    await p.getByRole('button', { name: 'Delegar tarefa' }).click();
    const card = p.getByTestId('core-task').first();
    await card.getByText('Aguardando aprovação').waitFor({ timeout: 15000 });
    await card.getByText('[teste] 5 episódios definidos').first().waitFor();
    await card.getByRole('button', { name: 'Histórico' }).click();
    await card.getByText('em execução').waitFor();
    await card.getByRole('button', { name: 'Aprovar resultado' }).click();
    await card.getByText('Concluída', { exact: true }).waitFor();
    await card.getByRole('button', { name: 'Cancelar' }).waitFor({ state: 'detached' });
  });

  await step('instrução entregue no contexto da tarefa', async () => {
    await tab('Comunicação');
    await p.getByRole('list', { name: 'Mensagens' }).getByText('Entregue ao agente').first().waitFor();
    await p.getByText('Compartilhou resultado').waitFor();
  });

  await step('tarefa: pausar e cancelar antes de executar', async () => {
    const t = await api('POST', '/core/tasks', { agentSlug: 'research-agent', title: 'Tarefa a pausar', objective: 'Teste de pausa', dependsOn: [(await api('POST', '/core/tasks', { agentSlug: 'script-agent', title: 'Bloqueadora', objective: 'Fica pausada' })).id] });
    const blocker = (await api('GET', '/core/tasks')).find((x) => x.title === 'Bloqueadora');
    await api('POST', `/core/tasks/${blocker.id}/pause`).catch(() => {});
    await tab('Visão geral');
    await tab('Tarefas');
    const card = p.getByTestId('core-task').filter({ hasText: 'Tarefa a pausar' });
    await card.getByText('Aguardando', { exact: true }).waitFor();
    await card.getByRole('button', { name: 'Pausar' }).click();
    await card.getByText('Pausada', { exact: true }).waitFor();
    await card.getByRole('button', { name: 'Cancelar' }).click();
    await card.getByText('Cancelada', { exact: true }).waitFor();
    await card.getByRole('button', { name: 'Retomar' }).waitFor();
    if (!t.id) throw new Error('sem id');
  });

  await step('execuções registradas com consumo', async () => {
    await tab('Execuções');
    const list = p.getByRole('list', { name: 'Execuções' });
    await list.getByText('Research Agent').first().click();
    await p.getByText('agents.task.research-agent').first().waitFor();
    await p.getByText(/3\.000 entrada · 800 saída/).first().waitFor();
    await p.getByLabel('Módulo').selectOption({ label: 'Shorts Architect' });
    await p.getByText('Nenhuma execução', { exact: true }).waitFor();
  });

  await step('visão geral com totais por módulo e agente', async () => {
    await tab('Visão geral');
    await p.getByText('Por módulo').waitFor();
    await p.getByText('Tarefas do Core').first().waitFor();
    await p.getByText('Custo estimado').first().waitFor();
  });

  await step('memória: criar, editar e remover', async () => {
    await tab('Memória');
    await p.getByRole('button', { name: 'Nova memória' }).click();
    await p.getByLabel('Escopo').selectOption('agent');
    await p.getByLabel('Agente', { exact: true }).selectOption({ label: 'Research Agent' });
    await p.getByLabel('Tipo').selectOption('preference');
    await p.getByLabel('Conteúdo', { exact: true }).fill('Prefere fontes primárias.');
    await p.getByRole('button', { name: 'Salvar memória' }).click();
    const list = p.getByRole('list', { name: 'Memórias' });
    await list.getByText('Prefere fontes primárias.').waitFor();
    await list.getByRole('button', { name: 'Editar memória' }).first().click();
    await p.getByLabel('Conteúdo da memória').fill('Prefere fontes oficiais.');
    await p.getByRole('button', { name: 'Salvar', exact: true }).click();
    await list.getByText('Prefere fontes oficiais.').waitFor();
    await list.getByRole('button', { name: 'Remover memória' }).first().click();
    await p.getByRole('dialog').getByRole('button', { name: 'Remover' }).click();
    await list.getByText('Prefere fontes oficiais.').waitFor({ state: 'detached' });
  });

  await step('agentes: identidade e escolha de modelo', async () => {
    await tab('Agentes');
    const card = p.getByTestId('identity-research-agent');
    await card.getByText(/padrão da plataforma/).waitFor();
    await p.getByTestId('identity-sigma').getByText('Sistema').waitFor();
    await card.getByRole('button', { name: 'Escolher modelo' }).click();
    await card.getByLabel('Modelo principal').selectOption({ label: 'Claude Sonnet 5.5' });
    await card.getByLabel('Alternativo (se o principal falhar)').selectOption({ label: 'Claude Haiku 5.5' });
    await card.getByRole('button', { name: 'Salvar modelo' }).click();
    await card.getByText(/claude-sonnet-5-5 → alternativo claude-haiku-5-5 \(definido por você\)/).waitFor();
  });

  await step('link direto por aba e celular sem rolagem horizontal', async () => {
    const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const mp = await m.newPage();
    await mp.goto(B + '/agentes/core?tab=tasks', { waitUntil: 'networkidle' });
    await mp.getByText('Pesquisar episódios').waitFor();
    const over = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) throw new Error('rolagem horizontal: ' + over);
    await mp.screenshot({ path: `${SP}/core-mobile.png` });
    await m.close();
  });

  await p.screenshot({ path: `${SP}/core-agents.png`, fullPage: false });
  if (errors.length) { console.log('ERROS NO CONSOLE:\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('E2E Agent Core: tudo ok');
  await b.close();
})();
