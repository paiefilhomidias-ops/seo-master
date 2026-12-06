// Marketing AI e Admin Panel: acesso exclusivo do administrador da plataforma (verificado no
// backend), indicadores reais com indisponíveis explicados, chat com aprovação de ações,
// análises, campanhas com versões e resultados, concorrentes (verificado × hipótese),
// relatórios com exportação, configurações, analistas com permissões e auditoria.
// O servidor de teste define PLATFORM_ADMIN_EMAILS=demo-a@seomaster.local; demo-b é usuário comum.
const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
const API = 'http://localhost:4000';
const as = (user, path, init = {}) => fetch(API + path, { ...init, headers: { ...(init.headers ?? {}), cookie: `sm_dev_user=${user}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } });

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/mktfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const asUser = async (key) => {
    await ctx.addCookies([{ name: 'sm_dev_user', value: key, url: B }]);
  };
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();

  await step('usuário comum: sem menu, página bloqueada e 403 no servidor', async () => {
    await asUser('demo-b');
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Telegram AI' }).waitFor();
    if (await p.getByRole('link', { name: 'Marketing AI' }).count()) throw new Error('menu do Marketing AI visível para usuário comum');
    if (await p.getByRole('link', { name: 'Admin Panel' }).count()) throw new Error('menu do Admin Panel visível para usuário comum');
    await p.goto(B + '/marketing', { waitUntil: 'networkidle' });
    await p.getByTestId('admin-only').waitFor();
    for (const path of ['/api/marketing/overview', '/api/marketing/financial', '/api/admin/summary', '/api/admin/audit', '/api/marketing/campaigns']) {
      const r = await as('demo-b', path);
      if (r.status !== 403) throw new Error(`${path} deu ${r.status} para usuário comum`);
    }
    const s = await (await as('demo-b', '/api/session')).json();
    if (s.platformAdmin !== null) throw new Error('sessão de usuário comum marcada como administrador');
  });

  await step('administrador: menu, indicadores reais e indisponíveis com motivo', async () => {
    await asUser('demo-a');
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Marketing AI' }).click();
    await p.waitForURL(/\/marketing/);
    await p.getByRole('heading', { name: 'Marketing AI' }).waitFor();
    const total = p.locator('[data-testid="kpi"][data-key="totalUsers"]');
    await total.waitFor();
    if (!/\d/.test(await total.innerText())) throw new Error('total de usuários sem número');
    const mrr = p.locator('[data-testid="kpi"][data-key="mrr"]');
    if ((await mrr.getAttribute('data-status')) !== 'unavailable') throw new Error('MRR não aparece como indisponível');
    await mrr.getByText(/Sem integração de pagamentos/i).waitFor();
    await p.getByTestId('dependencies').getByText(/Pagamentos/).first().waitFor();
    await p.getByRole('radio', { name: '7 dias' }).click().catch(async () => p.getByText('7 dias', { exact: true }).click());
    await p.getByText(/comparado com/).waitFor();
  });

  await step('chat: resposta com dados agregados, memória e ação só como proposta', async () => {
    await tab('Marketing AI Chat');
    await p.getByTestId('mkt-chat').waitFor();
    await p.getByRole('textbox').last().fill('Como estão os usuários ativos?');
    await p.keyboard.press('Enter');
    await p.getByTestId('mkt-answer').getByText('[teste] Os usuários ativos vêm dos indicadores agregados').waitFor({ timeout: 20000 });
    await p.getByText(/Dados usados \(1\)/).waitFor();
    await p.getByRole('textbox').last().fill('Crie uma promoção para converter gratuitos');
    await p.keyboard.press('Enter');
    await p.getByTestId('proposed-actions').getByText('[teste] Desconto de 20% no plano Criador').waitFor({ timeout: 20000 });
    await p.getByTestId('proposed-actions').getByText('Pendente').waitFor();
  });

  await step('aprovação explícita registra a decisão (sem executar nada)', async () => {
    await tab('Recomendações');
    const card = p.getByTestId('action-card').filter({ hasText: '[teste] Desconto de 20%' });
    await card.getByText(/Nada foi alterado/).waitFor();
    await card.getByRole('textbox', { name: 'Observação da decisão' }).fill('Pode seguir em janeiro');
    await card.getByRole('button', { name: 'Aprovar' }).click();
    await p.getByRole('list', { name: 'Histórico de ações' }).getByText(/Aprovada/).waitFor();
    await p.getByText(/Pode seguir em janeiro/).waitFor();
    const ap = await (await as('demo-a', '/api/marketing/actions?status=approved')).json();
    if (!/Nenhuma integração executa/.test(ap[0].execution)) throw new Error('aprovação sem aviso de execução manual');
  });

  await step('análises: comportamento, financeiro e análise da IA (fato × hipótese)', async () => {
    await tab('Análises');
    await p.getByText('Comportamento', { exact: true }).click();
    await p.getByTestId('behavior').getByText('Uso por funcionalidade').waitFor();
    await p.getByText('Financeiro e operacional', { exact: true }).click();
    await p.getByTestId('financial').getByText(/estimativ/i).first().waitFor();
    await p.getByTestId('ai-cost').waitFor();
    await p.getByText('Análises da IA', { exact: true }).click();
    await p.getByTestId('new-analysis').getByRole('button', { name: 'Gerar análise' }).click();
    const a = p.getByTestId('analysis');
    await a.getByText('[teste] A base gratuita é grande').waitFor({ timeout: 20000 });
    await a.locator('[data-kind="hipótese"]').getByText('[teste] Afirmação sem dado de apoio.').waitFor();
    await a.getByText('[teste] Testar plano anual com desconto').waitFor();
    await a.getByText('Prioridade alta').waitFor();
  });

  await step('campanhas: geração, edição com versão, restauração, resultado e pedido de envio', async () => {
    await tab('Campanhas');
    await p.getByRole('button', { name: 'Nova campanha' }).click();
    await p.getByLabel('Nome').fill('Lançamento de verão');
    await p.getByLabel('Objetivo').fill('Converter usuários gratuitos em assinantes');
    await p.getByRole('dialog').getByRole('button', { name: 'Criar' }).click();
    const c = p.getByTestId('campaign');
    await c.getByText('[teste] Seu canal com uma equipe de IA').waitFor({ timeout: 20000 });
    await c.getByRole('button', { name: 'Editar' }).click();
    await c.getByRole('textbox', { name: 'Objetivo', exact: true }).fill('Converter 5% da base gratuita');
    await c.getByRole('textbox', { name: 'Nota da versão' }).fill('Meta numérica');
    await c.getByRole('button', { name: 'Salvar nova versão' }).click();
    await c.getByText('Versão 2').waitFor();
    await c.getByText('Converter 5% da base gratuita').waitFor();
    await c.getByRole('list', { name: 'Versões' }).getByRole('button', { name: 'Restaurar' }).first().click();
    await c.getByText('Versão 3').waitFor();
    await c.getByText('[teste] Converter usuários gratuitos').first().waitFor();
    await c.getByRole('textbox', { name: 'Indicador' }).fill('Cadastros');
    await c.getByRole('textbox', { name: 'Valor' }).fill('12');
    await c.getByRole('textbox', { name: 'Fonte' }).fill('Painel do provedor de e-mail');
    await c.getByRole('button', { name: 'Registrar resultado' }).click();
    await c.getByRole('table', { name: 'Resultados da campanha' }).getByText('Painel do provedor de e-mail').waitFor();
    await c.getByRole('button', { name: 'Pedir envio da campanha' }).click();
    await p.getByRole('dialog').getByRole('textbox').fill('Base de e-mails de teste, segunda às 10h');
    await p.getByRole('dialog').getByRole('button', { name: 'Registrar pedido' }).click();
    await c.getByText(/1 pedido\(s\) aguardando aprovação/).waitFor();
  });

  await step('concorrentes: páginas públicas, verificado com trecho e hipótese rebaixada', async () => {
    await tab('Concorrentes');
    await p.getByRole('button', { name: 'Adicionar concorrente' }).click();
    await p.getByLabel('Nome').fill('Rival Studio');
    await p.getByLabel('Site').fill('https://rival.example/');
    await p.getByLabel(/Outras páginas/).fill('https://rival.example/precos\nhttps://interno.local/admin');
    await p.getByRole('dialog').getByRole('button', { name: 'Adicionar' }).click();
    const card = p.getByTestId('competitor').filter({ hasText: 'Rival Studio' });
    await card.getByRole('button', { name: 'Pesquisar' }).click();
    await card.getByText('[teste] O Rival foca em roteiros').waitFor({ timeout: 20000 });
    await card.locator('[data-kind="verificado"]').getByText('“Plano Pro por R$ 49 por mês”', { exact: false }).waitFor();
    await card.locator('[data-kind="hipótese"]').getByText('[teste] Tem 100 agentes').waitFor();
    await card.getByText(/rebaixadas para hipótese/).waitFor();
    await card.getByText(/local não permitido|privado|interno/i).first().waitFor();
  });

  await step('relatórios: geração, indicadores, prioridades e exportação', async () => {
    await tab('Relatórios');
    await p.getByTestId('new-report').getByRole('button', { name: 'Gerar' }).click();
    const r = p.getByTestId('report');
    await r.getByText('[teste] Semana estável').waitFor({ timeout: 20000 });
    await r.getByText('[teste] Integrar pagamentos').waitFor();
    await r.locator('[data-kind="hipótese"]').getByText('[teste] Receita indisponível sem pagamentos').waitFor();
    const href = await r.getByRole('link', { name: /Markdown/ }).getAttribute('href');
    const md = await (await as('demo-a', href.replace('/api', '/api'))).text();
    if (!/Receita recorrente \(MRR\) \| indisponível/.test(md)) throw new Error('exportação Markdown sem indicador indisponível');
    const csv = await (await as('demo-a', href.replace('format=md', 'format=csv'))).text();
    if (!csv.startsWith('indicador,valor')) throw new Error('CSV inválido');
    if ((await as('demo-b', href)).status !== 403) throw new Error('usuário comum exportou relatório');
  });

  await step('configurações: preço de plano, custo operacional e memória', async () => {
    await tab('Configurações');
    await p.getByTestId('mkt-settings').waitFor();
    await p.getByLabel('Preço do plano Criador').fill('49');
    await p.getByRole('button', { name: 'Salvar configurações' }).click();
    await p.getByText('Configurações salvas.').waitFor();
    await p.getByRole('textbox', { name: 'Descrição do custo' }).fill('Servidor de produção');
    await p.getByRole('textbox', { name: /Valor do custo/ }).fill('300');
    await p.getByRole('button', { name: 'Adicionar custo' }).click();
    await p.getByRole('table', { name: 'Custos informados' }).getByText('Servidor de produção').waitFor();
    await p.getByRole('list', { name: 'Memória' }).getByText('[teste] Meta do trimestre: dobrar usuários ativos').waitFor();
  });

  await step('analista com permissões: acesso limitado e revogação', async () => {
    // Promoção só pelo servidor (equivalente ao comando admin:grant); a interface não promove contas.
    await as('demo-b', '/api/session');
    const g = await fetch(API + '/test-admin/grant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'demo-b@seomaster.local', role: 'analyst', permissions: { campaigns: true } }) });
    if (!g.ok) throw new Error('promoção pelo servidor falhou: ' + g.status);
    await p.reload({ waitUntil: 'networkidle' });
    await tab('Configurações');
    await p.getByTestId('grant-admin-note').waitFor();
    await p.getByTestId('admin-row').filter({ hasText: 'demo-b@seomaster.local' }).getByText('Analista').waitFor();
    if ((await as('demo-b', '/api/marketing/overview')).status !== 200) throw new Error('analista sem acesso à visão geral');
    if ((await as('demo-b', '/api/marketing/financial')).status !== 403) throw new Error('analista sem permissão financeira viu finanças');
    if ((await as('demo-b', '/api/admin/finance')).status !== 403) throw new Error('analista sem permissão financeira viu o financeiro do Admin Panel');
    const pend = await (await as('demo-a', '/api/marketing/actions?status=pending')).json();
    const dec = await as('demo-b', `/api/marketing/actions/${pend[0].id}/decision`, { method: 'POST', body: JSON.stringify({ decision: 'approved' }) });
    if (dec.status !== 403) throw new Error('analista sem permissão aprovou ação');
    const conv = await (await as('demo-a', '/api/marketing/conversations')).json();
    if ((await as('demo-b', `/api/marketing/conversations/${conv[0].id}/messages`)).status !== 404) throw new Error('analista leu conversa de outro administrador');
    await p.getByTestId('admin-row').filter({ hasText: 'demo-b@seomaster.local' }).getByRole('button', { name: 'Remover acesso' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Remover acesso' }).click();
    // Bloco 28: alterar administradores é operação sensível — o servidor descreve e pede aprovação.
    await p.getByTestId('approval-dialog').getByText(/demo-b@seomaster.local/).first().waitFor();
    await p.getByTestId('approval-confirm').click();
    await p.getByTestId('admin-row').filter({ hasText: 'demo-b@seomaster.local' }).waitFor({ state: 'detached' });
    if ((await as('demo-b', '/api/marketing/overview')).status !== 403) throw new Error('acesso continua após revogação');
  });

  await step('Admin Panel: Marketing AI agregado e auditoria', async () => {
    await p.getByRole('link', { name: 'Admin Panel' }).click();
    await p.waitForURL(/\/admin/);
    await p.getByTestId('admin-home').waitFor();
    await p.getByRole('tab', { name: 'Marketing AI' }).click();
    await p.getByTestId('section-marketing').getByText('Ações aguardando aprovação').waitFor();
    await tab('Logs e segurança');
    await p.getByRole('tab', { name: 'Auditoria' }).click();
    const audit = p.getByRole('list', { name: 'Registro de auditoria' });
    for (const re of [/financial\.view/, /action\.approve/, /admin\.grant/, /admin\.revoke/, /report\.export/]) await audit.getByText(re).first().waitFor();
  });

  if (errors.length) {
    console.log('FAIL erros no console:\n' + errors.join('\n'));
    await b.close(); process.exit(1);
  }
  await p.screenshot({ path: `${SP}/marketing-admin.png`, fullPage: true });
  await b.close();
  console.log('marketing: todos os passos ok');
})();
