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
      await p.screenshot({ path: `${SP}/hubfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const day = (n) => { const d = new Date(Date.now() + n * 86400000); return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); };
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();
  const panel = () => p.getByTestId('task-panel');
  const closePanel = () => panel().getByRole('button', { name: 'Fechar' }).click();
  let projectId, channelId;

  await step('preparo: agente contratado, canal e projeto', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await api('POST', '/agents/catalog/script-agent/hire');
    await api('POST', '/channels/start', { mode: 'create', name: 'Canal Finanças' });
    channelId = (await api('GET', '/channels')).find((c) => c.name === 'Canal Finanças').id;
    projectId = (await api('POST', '/workspace/projects', { name: 'Série juros', channelId })).id;
  });

  await step('menu e painel do Workspace', async () => {
    await p.getByRole('link', { name: 'SEO Master Workspace' }).click();
    await p.waitForURL(/\/workspace$/);
    await p.getByRole('heading', { name: 'SEO Master Workspace' }).waitFor();
    await p.getByTestId('dashboard').getByText('Projetos ativos').waitFor();
    await p.getByRole('list', { name: 'Projetos ativos' }).getByText('Série juros').waitFor();
  });

  await step('criar tarefa completa; subtarefas, progresso, comentário, histórico, duplicar e excluir', async () => {
    await tab('Tarefas');
    await p.getByRole('button', { name: 'Nova tarefa' }).click();
    const d = p.getByTestId('new-task');
    await d.getByLabel('Título').fill('Roteiro: juros compostos');
    await d.getByLabel('Tipo').selectOption('script');
    await d.getByLabel('Prioridade').selectOption('high');
    await d.getByLabel('Prazo').fill(day(2));
    await d.getByLabel('Projeto').selectOption({ label: 'Série juros' });
    await d.getByLabel('Canal').selectOption({ label: 'Canal Finanças' });
    await p.getByRole('dialog').getByRole('button', { name: 'Criar tarefa' }).click();
    await panel().getByLabel('Título da tarefa').waitFor();
    for (const s of ['Pesquisar dados', 'Escrever gancho']) {
      await panel().getByLabel('Nova subtarefa').fill(s);
      await panel().getByRole('button', { name: 'Adicionar', exact: true }).click();
      await panel().getByRole('region', { name: 'Subtarefas' }).getByText(s).waitFor();
    }
    await panel().getByLabel('Concluir Pesquisar dados').click();
    await panel().getByText('50% (subtarefas)').waitFor({ timeout: 10000 });
    await panel().getByRole('tab', { name: /Comentários/ }).click();
    await panel().getByLabel('Novo comentário').fill('Usar exemplo de R$ 100 por mês.');
    await panel().getByRole('button', { name: 'Comentar' }).click();
    await panel().getByTestId('comments').getByText('Usar exemplo de R$ 100 por mês.').waitFor();
    await panel().getByRole('tab', { name: 'Histórico' }).click();
    await panel().getByRole('list', { name: 'Histórico de alterações' }).getByText(/Subtarefa adicionada: Pesquisar dados/).waitFor();
    await panel().getByRole('button', { name: 'Duplicar' }).click();
    await panel().getByLabel('Título da tarefa').and(p.locator('[value="Roteiro: juros compostos (cópia)"]')).waitFor({ timeout: 10000 });
    await panel().getByRole('button', { name: 'Excluir' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
    await panel().waitFor({ state: 'detached' });
    await p.getByTestId('task-row').filter({ hasText: '(cópia)' }).waitFor({ state: 'detached', timeout: 10000 });
    await p.getByTestId('task-row').filter({ hasText: 'Roteiro: juros compostos' }).waitFor();
  });

  await step('tarefa recorrente semanal com lembrete; previsões na agenda', async () => {
    await p.getByRole('button', { name: 'Nova tarefa' }).click();
    const d = p.getByTestId('new-task');
    // Regressão QA-010: o diálogo reaberto não pode herdar os valores da tarefa anterior (prioridade Alta, projeto, canal).
    for (const [label, want] of [['Prioridade', 'medium'], ['Projeto', ''], ['Canal', ''], ['Título', '']]) {
      const got = await d.getByLabel(label, { exact: true }).inputValue();
      if (got !== want) throw new Error(`Nova tarefa reaberta com ${label}="${got}" (esperado "${want}")`);
    }
    await d.getByLabel('Título').fill('Analisar métricas da semana');
    await d.getByLabel('Tipo').selectOption('analysis');
    await d.getByLabel('Prazo').fill(day(1));
    await d.getByLabel('Lembrete').selectOption('60');
    await d.getByLabel('Repetir').selectOption('weekly');
    await p.getByRole('dialog').getByRole('button', { name: 'Criar tarefa' }).click();
    await panel().getByText(/Próximas ocorrências \(criadas ao concluir esta\)/).waitFor();
    await closePanel();
    await tab('Agenda');
    await p.getByRole('radio', { name: 'Semana' }).click();
    await p.getByRole('button', { name: 'Próximo' }).click();
    await p.locator('[data-testid=cal-item][data-kind=recurring_task]').filter({ hasText: 'Analisar métricas da semana (prevista)' }).first().waitFor({ timeout: 10000 });
  });

  await step('lista com filtro, Kanban (mover), linha do tempo, por projeto e por canal', async () => {
    await tab('Tarefas');
    await p.getByTestId('task-filters').getByLabel('Prioridade').selectOption('high');
    await p.getByTestId('task-row').filter({ hasText: 'Roteiro: juros compostos' }).waitFor();
    await p.getByTestId('task-row').filter({ hasText: 'Analisar métricas' }).waitFor({ state: 'detached', timeout: 10000 });
    await p.getByTestId('task-filters').getByLabel('Prioridade').selectOption('');
    await p.getByRole('tab', { name: 'Kanban' }).click();
    const card = p.getByTestId('kanban-card').filter({ hasText: 'Roteiro: juros compostos' });
    await card.getByLabel('Mover Roteiro: juros compostos para').selectOption({ label: 'Em revisão' });
    await p.getByRole('region', { name: 'Coluna Em revisão' }).getByText('Roteiro: juros compostos').waitFor({ timeout: 10000 });
    // arrastar de volta para "Em andamento"
    await p.getByRole('region', { name: 'Coluna Em revisão' }).getByTestId('kanban-card').filter({ hasText: 'Roteiro' }).dragTo(p.getByRole('region', { name: 'Coluna Em andamento' }));
    await p.getByRole('region', { name: 'Coluna Em andamento' }).getByText('Roteiro: juros compostos').waitFor({ timeout: 10000 });
    await p.getByRole('tab', { name: 'Lista' }).click();
    await p.getByTestId('task-row').filter({ hasText: 'Roteiro: juros compostos' }).getByText('Em andamento').waitFor();
    await p.getByRole('tab', { name: 'Linha do tempo' }).click();
    await p.getByTestId('timeline-row').filter({ hasText: 'Roteiro: juros compostos' }).waitFor();
    await p.getByRole('tab', { name: 'Por projeto' }).click();
    await p.getByRole('region', { name: 'Série juros' }).getByText('Roteiro: juros compostos').waitFor();
    await p.getByRole('tab', { name: 'Por canal' }).click();
    await p.getByRole('region', { name: 'Canal Finanças' }).getByText('Roteiro: juros compostos').waitFor();
  });

  await step('status personalizados refletidos no Kanban', async () => {
    await tab('Ajustes');
    const s = p.getByTestId('settings');
    await s.getByLabel('Novo status', { exact: true }).fill('Gravação');
    await s.getByLabel('Categoria', { exact: true }).selectOption('in_progress');
    await s.getByRole('button', { name: 'Adicionar status' }).click();
    await s.getByLabel('Nome do status Gravação').waitFor();
    await tab('Tarefas');
    await p.getByRole('tab', { name: 'Kanban' }).click();
    await p.getByRole('region', { name: 'Coluna Gravação' }).waitFor();
    await tab('Ajustes');
    await s.getByTestId('status-row').filter({ has: p.getByLabel('Nome do status Gravação') }).getByRole('button', { name: 'Remover' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Remover' }).click();
    await s.getByLabel('Nome do status Gravação').waitFor({ state: 'detached' });
  });

  await step('Sigma distribui e o agente executa; aprovação no painel; progresso não inventado', async () => {
    await tab('Tarefas');
    await p.getByRole('tab', { name: 'Lista' }).click();
    await p.getByRole('button', { name: 'Pedir ao Sigma para distribuir' }).click();
    const d = p.getByTestId('sigma-distribution');
    await d.getByRole('button', { name: 'Gerar proposta' }).click();
    await d.getByText('[teste] Contrate um SEO Agent para tarefas de otimização.').waitFor({ timeout: 15000 });
    await d.getByLabel('Enviar já para execução pelos agentes').check();
    await p.getByRole('dialog').getByRole('button', { name: 'Aplicar distribuição' }).click();
    await d.getByText(/1 tarefa\(s\) atribuída\(s\)/).waitFor({ timeout: 15000 });
    await p.getByRole('dialog').getByRole('button', { name: 'Fechar' }).first().click();
    const row = p.getByTestId('task-row').filter({ hasText: 'Roteiro: juros compostos' });
    await row.getByText('não mensurável').waitFor({ timeout: 10000 });
    await row.getByRole('button', { name: 'Roteiro: juros compostos' }).click();
    const ex = panel().getByTestId('execution');
    await ex.getByText(/não mede o andamento/).waitFor();
    await panel().getByRole('button', { name: 'Aprovar resultado' }).waitFor({ timeout: 25000 });
    await ex.getByText(/\[teste\] Roteiro do episódio 1/).first().waitFor();
    await panel().getByRole('button', { name: 'Aprovar resultado' }).click();
    await ex.getByText('Concluída', { exact: true }).waitFor({ timeout: 15000 });
    await closePanel();
  });

  await step('agenda: evento recorrente (mês/semana/dia), excluir uma ocorrência e mover tarefa arrastando', async () => {
    await tab('Agenda');
    await p.getByRole('radio', { name: 'Mês' }).click();
    await p.getByRole('button', { name: 'Hoje' }).click();
    await p.getByRole('button', { name: 'Novo evento', exact: true }).click();
    const e = p.getByTestId('event-dialog');
    await e.getByLabel('Título').fill('Reunião de pauta');
    await e.getByLabel('Tipo').selectOption('meeting');
    await e.getByLabel('Data').fill(day(0));
    await e.getByLabel('Repetir').selectOption('weekly');
    await p.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click();
    const items = p.locator('[data-testid=cal-item][data-kind=event]').filter({ hasText: 'Reunião de pauta' });
    await items.first().waitFor({ timeout: 10000 });
    const before = await items.count();
    if (before < 2) throw new Error('recorrência não aparece no mês');
    await items.nth(1).click();
    await p.getByTestId('event-dialog').getByRole('radio', { name: /^Só / }).waitFor();
    await p.getByRole('dialog').getByRole('button', { name: 'Excluir' }).first().click();
    await p.getByText('As outras ocorrências da série continuam.').waitFor();
    await p.getByRole('dialog', { name: 'Excluir esta ocorrência?' }).getByRole('button', { name: 'Excluir', exact: true }).click();
    await p.waitForFunction((n) => document.querySelectorAll('[data-testid=cal-item][data-kind=event]').length === n - 1, before, { timeout: 10000 });
    await p.getByRole('radio', { name: 'Semana' }).click();
    await p.locator('[data-testid=cal-item][data-kind=event]').filter({ hasText: 'Reunião de pauta' }).first().waitFor();
    await p.getByRole('radio', { name: 'Dia' }).click();
    await p.getByTestId('agenda-title').waitFor();
    // Arrastar a tarefa de prazo para outro dia (visão mensal).
    await p.getByRole('radio', { name: 'Mês' }).click();
    const t = p.locator('[data-testid=cal-item][data-kind=task]').filter({ hasText: 'Analisar métricas' }).first();
    await t.waitFor();
    const target = p.locator(`[role=gridcell][data-day="${day(3)}"]`);
    if (await target.count()) {
      await t.dragTo(target);
      await target.locator('[data-testid=cal-item][data-kind=task]').filter({ hasText: 'Analisar métricas' }).waitFor({ timeout: 10000 });
    }
  });

  await step('calendário editorial por canal; publicação só confirmada pela API', async () => {
    await tab('Calendário editorial');
    await p.getByRole('button', { name: 'Novo conteúdo' }).click();
    const c = p.getByTestId('content-dialog');
    await c.getByLabel('Título').fill('Juros em 60 segundos');
    await c.getByLabel('Canal').selectOption({ label: 'Canal Finanças' });
    await c.getByLabel('Formato').selectOption('short');
    await c.getByLabel('Etapa').selectOption('script');
    await c.getByLabel('Publicação planejada').fill(day(5));
    await c.getByLabel(/ID do vídeo no YouTube/).fill('abcDEF12345');
    await p.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click();
    const card = p.getByTestId('editorial-card').filter({ hasText: 'Juros em 60 segundos' });
    await p.getByRole('region', { name: 'Roteiro em desenvolvimento' }).getByText('Juros em 60 segundos').waitFor();
    await card.getByText('Sem como confirmar').waitFor();
    await card.getByLabel('Etapa de Juros em 60 segundos').selectOption('production');
    await p.getByRole('region', { name: 'Em produção' }).getByText('Juros em 60 segundos').waitFor({ timeout: 10000 });
    await p.getByRole('tab', { name: /^Publicados/ }).click();
    await p.getByText('Nenhuma publicação confirmada').waitFor();
    await tab('Painel');
    await p.getByRole('list', { name: 'Vídeos em produção' }).getByText('Juros em 60 segundos').waitFor();
  });

  await step('notificações com histórico e pesquisa', async () => {
    await tab('Notificações');
    await p.getByRole('list', { name: 'Histórico de notificações' }).getByText(/Resultado de “Roteiro: juros compostos” aguardando sua aprovação|Script Agent concluiu/).first().waitFor({ timeout: 10000 });
    await p.getByText(/Telegram: não configurado/).waitFor();
    await p.getByRole('button', { name: 'Marcar todas como lidas' }).click();
    await p.getByLabel('Só não lidas').check();
    await p.getByText('Nenhuma notificação').waitFor({ timeout: 10000 });
    await p.getByLabel('Pesquisar no Workspace').fill('juros');
    const s = p.getByTestId('hub-search');
    await s.getByText('Roteiro: juros compostos').waitFor();
    await s.getByText('Juros em 60 segundos').waitFor();
    await s.getByText('Roteiro: juros compostos').click();
    await panel().getByLabel('Título da tarefa').waitFor();
    await closePanel();
  });

  await step('projeto: tarefas e progresso; Agent Canvas mostra a execução', async () => {
    await p.goto(`${B}/projetos/${projectId}?tab=tarefas`, { waitUntil: 'networkidle' });
    await p.getByRole('region', { name: 'Progresso do projeto' }).or(p.locator('[aria-label="Progresso do projeto"]')).getByText(/1 de 1 concluídas/).waitFor({ timeout: 15000 });
    await p.getByTestId('task-row').filter({ hasText: 'Roteiro: juros compostos' }).waitFor();
    await p.goto(`${B}/canvas/${projectId}`, { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Tarefas do Workspace' }).click();
    const w = p.getByTestId('canvas-work-tasks');
    await w.getByTestId('canvas-work-task').filter({ hasText: 'Roteiro: juros compostos' }).getByText('Entregue').waitFor({ timeout: 15000 });
    await w.getByText(/Resultado: \[teste\] Roteiro do episódio 1/).waitFor();
  });

  await step('celular: sem rolagem horizontal', async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    for (const u of ['/workspace', '/workspace?view=tarefas', '/workspace?view=agenda', '/workspace?view=editorial', '/workspace?view=notificacoes', '/workspace?view=ajustes']) {
      await p.goto(B + u, { waitUntil: 'networkidle' });
      await p.waitForTimeout(400);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) throw new Error(`${u}: rolagem horizontal ${over}px`);
    }
    await p.setViewportSize({ width: 1600, height: 950 });
    await p.goto(B + '/workspace', { waitUntil: 'networkidle' });
    await p.getByTestId('dashboard').waitFor();
    await p.screenshot({ path: `${SP}/workspace-hub.png`, fullPage: true });
  });

  if (errors.length) { console.log('ERROS\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('WORKSPACE HUB OK');
  await b.close();
})();
