const { chromium } = require('playwright');
const { writeFileSync, mkdtempSync } = require('fs');
const { join } = require('path');
const { tmpdir } = require('os');
const SP = process.argv[2];
const B = 'http://localhost:3100';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]);
      await p.screenshot({ path: `${SP}/wfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, path, data) => {
    const r = await p.request.fetch(B + '/api' + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const tmp = mkdtempSync(join(tmpdir(), 'sm-ws-e2e-'));
  const notes = join(tmp, 'roteiro-base.md');
  writeFileSync(notes, '# Roteiro base\nPúblico: jovens de 18 a 25 anos que estão começando a investir.');
  const notes2 = join(tmp, 'roteiro-base-v2.md');
  writeFileSync(notes2, '# Roteiro base v2\nPúblico: jovens de 18 a 30 anos.');
  const composer = () => p.getByRole('textbox', { name: 'Mensagem' });
  const menu = async (item) => {
    await p.getByRole('button', { name: 'Ações da conversa' }).click();
    await p.getByRole('menuitem', { name: item }).click();
  };
  let chatUrl, projectUrl;

  await step('pré-condição: agentes contratados', async () => {
    await p.goto(B + '/agentes', { waitUntil: 'networkidle' });
    for (const slug of ['research-agent', 'script-agent']) await api('POST', `/agents/catalog/${slug}/hire`);
  });

  await step('novo chat: modelo escolhido, resposta real com Markdown e código', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('heading', { name: 'Como posso ajudar?' }).waitFor();
    await p.getByRole('button', { name: /^Modelo:/ }).click();
    await p.getByRole('option', { name: /Claude Haiku 5\.5/ }).click();
    await composer().fill('Ideias de Shorts sobre finanças');
    await p.keyboard.press('Enter');
    await p.waitForURL(/\/chat\/[0-9a-f-]{36}$/);
    chatUrl = p.url();
    await p.getByText('Assistente SEO Master está respondendo').waitFor();
    await p.getByText('[teste] (assistant) Resposta sobre: Ideias de Shorts sobre finanças.').waitFor({ timeout: 15000 });
    await p.getByRole('button', { name: 'Copiar código' }).first().waitFor();
    await p.getByRole('button', { name: 'Modelo: Claude Haiku 5.5' }).waitFor();
    await p.getByRole('list', { name: 'Chats recentes' }).getByText('Ideias de Shorts sobre finanças').waitFor();
  });

  await step('continuar a resposta', async () => {
    await p.getByRole('button', { name: 'Continuar' }).click();
    await p.getByText('Pedido para continuar a resposta').waitFor();
    await p.getByText('[teste] (assistant) Continuação: terceiro ponto e conclusão.').waitFor({ timeout: 15000 });
  });

  await step('interromper a geração e tentar de novo', async () => {
    await composer().fill('[lento] Uma lista longa');
    await p.keyboard.press('Enter');
    await p.getByText('Assistente SEO Master está respondendo').waitFor();
    await p.getByRole('button', { name: 'Parar geração' }).click();
    await p.getByText('Geração interrompida por você.').waitFor({ timeout: 10000 });
    await p.getByRole('button', { name: 'Tentar novamente' }).waitFor();
  });

  await step('adicionar agente colaborador e responder como ele', async () => {
    await menu('Adicionar agente ou equipe');
    await p.getByLabel('Agente ou equipe').selectOption({ label: 'Script Agent' });
    await p.getByRole('dialog').getByRole('button', { name: 'Adicionar' }).click();
    await p.getByText('Agente(s) adicionado(s) à conversa: Script Agent.').waitFor();
    await p.getByRole('button', { name: /^Agente:/ }).click();
    await p.getByRole('option', { name: /Script Agent/ }).click();
    await composer().fill('Escreva o gancho');
    await p.keyboard.press('Enter');
    await p.getByText('[teste] (script-agent) Resposta sobre: Escreva o gancho.').waitFor({ timeout: 15000 });
  });

  await step('renomear e detalhes da conversa', async () => {
    await menu('Renomear');
    await p.getByLabel('Título').fill('Série de finanças');
    await p.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click();
    await p.getByRole('heading', { name: 'Série de finanças' }).or(p.getByText('Série de finanças').first()).first().waitFor();
    await p.getByRole('button', { name: 'Detalhes da conversa' }).click();
    await p.getByText('Agentes na conversa').waitFor();
    await p.getByText('Conversa independente.', { exact: false }).waitFor();
  });

  await step('transformar a conversa em projeto (preenchido pela IA, histórico preservado)', async () => {
    await menu('Transformar em projeto');
    await p.getByRole('button', { name: 'Preencher com IA a partir da conversa' }).click();
    await p.getByRole('dialog').getByLabel('Nome').and(p.locator('[value="[teste] Série de finanças"]')).waitFor({ timeout: 10000 });
    await p.getByRole('dialog').getByRole('button', { name: 'Criar projeto' }).click();
    await p.waitForURL(/\/projetos\/[0-9a-f-]{36}$/, { timeout: 15000 });
    projectUrl = p.url();
    await p.getByRole('heading', { name: '[teste] Série de finanças' }).waitFor();
    await p.getByText('Shorts didáticos de finanças pessoais.').waitFor();
    await p.getByRole('tab', { name: /Chats/ }).click();
    await p.getByText('Série de finanças', { exact: true }).first().click();
    await p.getByText(/Conversa vinculada ao projeto “\[teste\] Série de finanças”/).waitFor();
    await p.getByText('[teste] (script-agent) Resposta sobre: Escreva o gancho.').waitFor();
    await composer().fill('E o próximo passo?');
    await p.keyboard.press('Enter');
    await p.getByText(/Resposta sobre: E o próximo passo\?\. Usei o contexto do projeto\./).waitFor({ timeout: 15000 });
  });

  await step('arquivos: envio, visualização, nova versão e categoria', async () => {
    await p.goto(projectUrl + '?tab=arquivos', { waitUntil: 'networkidle' });
    await p.getByLabel('Arquivos do projeto', { exact: true }).setInputFiles(notes);
    const list = p.getByRole('list', { name: 'Arquivos do projeto' });
    await list.getByText('roteiro-base.md').waitFor({ timeout: 15000 });
    await list.getByRole('button', { name: 'Visualizar roteiro-base.md' }).click();
    await p.getByRole('dialog').getByText('jovens de 18 a 25 anos', { exact: false }).waitFor();
    await p.keyboard.press('Escape');
    await list.getByRole('button', { name: 'Versões de roteiro-base.md' }).click();
    await p.getByRole('dialog').locator('input[type=file]').setInputFiles(notes2);
    await p.getByRole('dialog').getByText('v2 · atual').waitFor({ timeout: 10000 });
    await p.keyboard.press('Escape');
    await list.getByRole('button', { name: 'Editar roteiro-base.md' }).click();
    await p.getByLabel('Categoria', { exact: true }).selectOption('Roteiros');
    await p.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click();
    await list.getByText(/Roteiros · .* · v2/).waitFor();
    await p.getByLabel('Pesquisar arquivos').fill('18 a 30');
    await list.getByText('roteiro-base.md').waitFor();
  });

  await step('tarefas: criar com agente e prazo, delegar, aprovar; notificação', async () => {
    await p.getByRole('tab', { name: /Tarefas/ }).click();
    await p.getByRole('button', { name: 'Nova tarefa' }).click();
    const d = p.getByTestId('new-task');
    await d.getByLabel('Título').fill('Pesquisar 5 temas');
    await d.getByLabel('Prazo').fill(new Date().toISOString().slice(0, 10));
    await d.getByLabel('Agente responsável').selectOption({ label: 'Research Agent' });
    await p.getByRole('dialog').getByRole('button', { name: 'Criar tarefa' }).click();
    const panel = p.getByTestId('task-panel');
    await panel.getByRole('button', { name: 'Enviar para Research Agent' }).click();
    await panel.getByRole('button', { name: 'Aprovar resultado' }).waitFor({ timeout: 20000 });
    await panel.getByText(/\[teste\] 5 episódios definidos/).first().waitFor();
    await p.getByRole('button', { name: /Notificações: \d+ não lida/ }).click({ timeout: 35000 });
    const nd = p.getByRole('dialog', { name: 'Notificações' });
    await nd.getByText('Resultado de “Pesquisar 5 temas” aguardando sua aprovação').waitFor();
    await p.keyboard.press('Escape');
    await panel.getByRole('button', { name: 'Aprovar resultado' }).click();
    await panel.getByTestId('execution').getByText('Concluída', { exact: true }).waitFor({ timeout: 15000 });
    await panel.getByRole('button', { name: 'Fechar' }).click();
    await p.getByTestId('task-row').filter({ hasText: 'Pesquisar 5 temas' }).getByText('Concluído').waitFor({ timeout: 15000 });
  });

  await step('calendário do projeto', async () => {
    // A aba do projeto (a lista de tarefas também tem o modo "Calendário", em "Visualização das tarefas").
    await p.getByRole('tablist').filter({ hasNot: p.getByRole('tab', { name: 'Kanban' }) }).getByRole('tab', { name: 'Calendário' }).click();
    await p.getByRole('grid').getByText('Pesquisar 5 temas').waitFor();
  });

  await step('análise do Sigma: tarefas e agentes reais', async () => {
    await p.getByRole('tab', { name: 'Visão geral' }).click();
    const card = p.getByTestId('sigma-analysis');
    await card.getByRole('button', { name: 'Analisar projeto' }).click();
    await card.getByText('[teste] Projeto no início: falta definir os episódios.').waitFor({ timeout: 15000 });
    await card.getByText('SEO Agent').waitFor();
    await card.getByRole('link', { name: 'Contratar' }).waitFor();
    await card.getByRole('button', { name: 'Criar tarefa' }).click();
    await card.getByRole('button', { name: 'Criada' }).waitFor();
  });

  await step('configurações com salvamento automático e histórico', async () => {
    await p.getByRole('tab', { name: 'Configurações' }).click();
    await p.getByLabel('Descrição').fill('Shorts didáticos de finanças pessoais para iniciantes.');
    await p.getByText('Alterações salvas').waitFor({ timeout: 10000 });
    await p.getByRole('tab', { name: 'Histórico' }).click();
    await p.getByText('Projeto atualizado: descrição.').waitFor();
    await p.getByText(/Conversa “Série de finanças” vinculada ao projeto/).waitFor();
  });

  await step('vincular outra conversa a um projeto existente (com resumo)', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await composer().fill('Lista de temas para o canal');
    await p.keyboard.press('Enter');
    await p.waitForURL(/\/chat\//);
    await p.getByText('[teste] (assistant) Resposta sobre: Lista de temas para o canal.').waitFor({ timeout: 15000 });
    await menu('Vincular a um projeto');
    await p.getByLabel('Projeto', { exact: true }).selectOption({ label: '[teste] Série de finanças' });
    await p.getByText('Registrar um resumo na memória do projeto').click();
    await p.getByRole('dialog').getByRole('button', { name: 'Vincular' }).click();
    await p.getByText(/Conversa vinculada ao projeto “\[teste\] Série de finanças”/).waitFor({ timeout: 15000 });
    await p.getByRole('button', { name: '[teste] Série de finanças', exact: true }).first().waitFor();
  });

  await step('pesquisa global e projetos', async () => {
    // Pesquisa avançada do workspace (Bloco 31: dentro da página de pesquisa global).
    await p.goto(B + '/busca?modo=avancada', { waitUntil: 'networkidle' });
    await p.getByLabel('Pesquisar no workspace').fill('finanças');
    await p.getByRole('region', { name: 'Projetos encontrados' }).getByText('[teste] Série de finanças').waitFor();
    await p.getByRole('region', { name: 'Conversas encontradas' }).getByText('Série de finanças', { exact: true }).waitFor();
    await p.getByLabel('Pesquisar no workspace').fill('18 a 30');
    await p.getByRole('region', { name: 'Arquivos encontrados' }).getByText('roteiro-base.md').waitFor();
    await p.getByRole('link', { name: 'Projects & AI Workspace' }).first().click();
    await p.getByTestId('project-card').filter({ hasText: '[teste] Série de finanças' }).waitFor();
    await p.getByRole('radio', { name: 'Agenda' }).click();
    await p.getByRole('grid').getByText('Pesquisar 5 temas').waitFor();
  });

  await step('celular: sem rolagem horizontal', async () => {
    const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const mp = await m.newPage();
    for (const url of ['/', projectUrl.replace(B, '') + '?tab=arquivos', '/projetos', projectUrl.replace(B, '') + '?tab=calendario']) {
      await mp.goto(B + url, { waitUntil: 'networkidle' });
      const over = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 1) throw new Error(`rolagem horizontal em ${url}: ${over}`);
    }
    await mp.screenshot({ path: `${SP}/workspace-mobile.png` });
    await m.close();
  });

  await step('excluir projeto: conversas voltam ao AI Workspace', async () => {
    await p.goto(projectUrl + '?tab=configuracoes', { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Excluir projeto…' }).click();
    await p.getByLabel('Nome do projeto').fill('[teste] Série de finanças');
    await p.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
    // Bloco 28: exclusão de projeto é operação sensível — o servidor descreve e pede aprovação.
    await p.getByTestId('approval-dialog').getByText(/Excluir definitivamente o projeto/).first().waitFor();
    await p.getByTestId('approval-confirm').click();
    await p.waitForURL(/\/projetos$/);
    await p.goto(chatUrl, { waitUntil: 'networkidle' });
    await p.getByText('[teste] (script-agent) Resposta sobre: Escreva o gancho.').waitFor();
    await p.getByRole('button', { name: 'Ações da conversa' }).click();
    await p.getByRole('menuitem', { name: 'Transformar em projeto' }).waitFor();
  });

  await p.screenshot({ path: `${SP}/workspace-chat.png` });
  if (errors.length) { console.log('ERROS NO CONSOLE:\n' + errors.join('\n')); await b.close(); process.exit(1); }
  console.log('E2E Projects & AI Workspace: tudo ok');
  await b.close();
})();
