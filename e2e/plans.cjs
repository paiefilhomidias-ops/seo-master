// Plans & Credits: administração de planos e pacotes (só administrador, verificado no backend),
// compra de pacote pelo Checkout do Stripe SIMULADO no servidor de teste, retorno à página SEM
// confirmação (nenhum crédito), confirmação pelo webhook ASSINADO (créditos entram uma única vez,
// evento repetido não duplica, assinatura falsa é recusada), assinatura de plano, cancelamento,
// histórico, receita no painel e bloqueio para usuário comum.
// O servidor de teste define PLATFORM_ADMIN_EMAILS=demo-a@seomaster.local; demo-b é usuário comum.
const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
const API = 'http://localhost:4000';
const as = (user, path, init = {}) => fetch(API + path, { ...init, headers: { ...(init.headers ?? {}), cookie: `sm_dev_user=${user}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } });
const stripe = (path, body) => fetch(API + '/test-stripe' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}).then((r) => r.json());
const num = (s) => Number(String(s).replace(/\D/g, ''));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  // A página de pagamento do Stripe (simulada) — o teste não "paga" por ela: quem confirma é o webhook.
  await ctx.route('https://checkout.stripe.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Checkout de teste</h1>' }));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/plansfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const asUser = (key) => ctx.addCookies([{ name: 'sm_dev_user', value: key, url: B }]);
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();
  const available = async () => num(await p.getByTestId('wallet-available').locator('p').nth(1).innerText());

  await step('usuário comum: cobrança administrativa bloqueada (menu, página e 403)', async () => {
    await asUser('demo-b');
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Planos e créditos' }).waitFor();
    if (await p.getByRole('link', { name: 'Planos e cobrança' }).count()) throw new Error('menu administrativo visível para usuário comum');
    await p.goto(B + '/cobranca', { waitUntil: 'networkidle' });
    await p.getByTestId('billing-admin-only').waitFor();
    for (const path of ['/api/admin/billing/plans', '/api/admin/billing/revenue', '/api/admin/billing/costs', '/api/admin/billing/rules']) {
      const r = await as('demo-b', path);
      if (r.status !== 403) throw new Error(`${path} deu ${r.status} para usuário comum`);
    }
    // Créditos não podem ser alterados pelo cliente.
    const r = await as('demo-b', '/api/admin/billing/adjust', { method: 'POST', body: JSON.stringify({ workspaceId: '00000000-0000-0000-0000-000000000000', amount: 999999, reason: 'x' }) });
    if (r.status !== 403) throw new Error('ajuste de saldo aceito para usuário comum: ' + r.status);
  });

  await step('administrador cria e ativa um plano pago', async () => {
    await asUser('demo-a');
    await p.goto(B + '/cobranca', { waitUntil: 'networkidle' });
    await p.getByTestId('billing-status').getByText('Stripe conectado').waitFor();
    await p.getByTestId('new-plan').click();
    await p.getByLabel('Identificador').fill('criador-e2e');
    await p.getByLabel('Nome do plano').fill('Criador E2E');
    await p.getByLabel('Preço', { exact: true }).fill('49,90');
    await p.getByLabel('Créditos por período').fill('3000');
    await p.getByTestId('save-plan').click();
    const row = p.getByTestId('admin-plan-criador-e2e');
    await row.getByText('Rascunho').waitFor();
    await p.getByTestId('activate-criador-e2e').click();
    await row.getByText('Ativo').waitFor();
  });

  await step('administrador cria e disponibiliza um pacote de créditos', async () => {
    await tab('Pacotes de créditos');
    await p.getByTestId('new-pack').click();
    await p.getByLabel('Nome do pacote').fill('Pacote E2E');
    await p.getByLabel('Créditos do pacote').fill('1500');
    await p.getByLabel('Preço do pacote').fill('19,90');
    await p.getByTestId('save-pack').click();
    const row = p.getByTestId('admin-pack').filter({ hasText: 'Pacote E2E' });
    await row.getByText('Indisponível').waitFor();
    await row.getByTestId('toggle-pack').click();
    await row.getByText('Disponível').waitFor();
  });

  let before = 0;
  let paymentId = '';
  await step('compra de pacote: voltar do Checkout NÃO libera créditos', async () => {
    await asUser('demo-b');
    await p.goto(B + '/planos?aba=carteira', { waitUntil: 'networkidle' });
    before = await available();
    await tab('Comprar créditos');
    await p.getByTestId('pack').filter({ hasText: 'Pacote E2E' }).getByTestId('buy-pack').click();
    await p.waitForURL(/checkout\.stripe\.test/);
    const last = await stripe('/last');
    if (!last || last.mode !== 'payment') throw new Error('sessão de Checkout não criada');
    paymentId = last.paymentId;
    // O usuário volta para a página de sucesso sem que o Stripe tenha confirmado nada.
    await p.goto(last.successUrl, { waitUntil: 'networkidle' });
    await p.getByTestId('payment-return').getByText('Aguardando a confirmação').waitFor();
    await p.waitForTimeout(1500);
    await tab('Minha carteira');
    if ((await available()) !== before) throw new Error('créditos liberados sem confirmação do pagamento');
  });

  await step('webhook com assinatura falsa é recusado', async () => {
    const r = await stripe('/forged', {});
    if (r.status !== 400) throw new Error('webhook forjado aceito: ' + r.status);
  });

  await step('webhook assinado confirma: créditos entram uma única vez', async () => {
    const last = await stripe('/last');
    const out = await stripe('/complete', { sessionId: last.sessionId });
    if (!out.every((e) => e.status === 200)) throw new Error('webhook falhou: ' + JSON.stringify(out));
    await p.goto(`${B}/planos?aba=pagamentos&pagamento=${paymentId}`, { waitUntil: 'networkidle' });
    await p.getByTestId('payment-return').getByText('Pagamento confirmado pelo Stripe').waitFor({ timeout: 10_000 });
    await p.getByTestId('payment-row').filter({ hasText: 'Pacote E2E' }).waitFor();
    await tab('Minha carteira');
    await p.waitForFunction((v) => Number(document.querySelector('[data-testid="wallet-available"] p:nth-child(2)')?.textContent?.replace(/\D/g, '')) === v, before + 1500, { timeout: 10_000 });
    // O Stripe reenvia o MESMO evento: aceito (200) e ignorado — os créditos não duplicam.
    const w1 = await (await as('demo-b', '/api/plans/wallet')).json();
    const replay = await stripe('/replay', {});
    if (!replay.length || !replay.every((e) => e.status === 200)) throw new Error('reenvio falhou: ' + JSON.stringify(replay));
    const w2 = await (await as('demo-b', '/api/plans/wallet')).json();
    if (w1.available !== w2.available) throw new Error(`créditos duplicados no reenvio: ${w1.available} -> ${w2.available}`);
    const pay = await (await as('demo-b', `/api/plans/payments/${paymentId}`)).json();
    if (pay.status !== 'paid' || pay.creditsGranted !== 1500) throw new Error('pagamento inconsistente: ' + JSON.stringify(pay));
  });

  await step('histórico mostra a compra com filtros', async () => {
    await tab('Histórico de consumo');
    await p.getByTestId('history-row').first().waitFor();
    if (!(await p.getByTestId('history-row').filter({ hasText: '1.500' }).count())) throw new Error('compra ausente do histórico');
  });

  let sub = '';
  await step('assinatura do plano pago: só ativa após o webhook', async () => {
    await tab('Planos disponíveis');
    await p.getByTestId('choose-criador-e2e').click();
    await p.waitForURL(/checkout\.stripe\.test/);
    const last = await stripe('/last');
    if (last.mode !== 'subscription') throw new Error('Checkout de assinatura não criado');
    await p.goto(last.successUrl, { waitUntil: 'networkidle' });
    await tab('Meu plano');
    if (await p.getByTestId('my-plan').getByText('Criador E2E').count()) throw new Error('plano ativado sem confirmação');
    const out = await stripe('/complete', { sessionId: last.sessionId });
    if (!out.every((e) => e.status === 200)) throw new Error('webhook falhou: ' + JSON.stringify(out));
    sub = (await stripe('/last')).subscription;
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByTestId('my-plan').getByText('Criador E2E').waitFor({ timeout: 10_000 });
    await p.getByTestId('my-plan').getByText('Ativa').first().waitFor();
  });

  await step('cancelamento no fim do período e retomada', async () => {
    await p.getByTestId('cancel-sub').click();
    await p.getByRole('button', { name: 'Cancelar no fim do período' }).click();
    await p.getByTestId('resume-sub').waitFor({ timeout: 10_000 });
    await p.getByTestId('resume-sub').click();
    await p.getByTestId('cancel-sub').waitFor({ timeout: 10_000 });
  });

  await step('pagamento recusado na renovação deixa a assinatura em atraso', async () => {
    const out = await stripe('/renew', { subscription: sub, paid: false });
    if (!out.every((e) => e.status === 200)) throw new Error('webhook falhou: ' + JSON.stringify(out));
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByTestId('my-plan').getByText('Em atraso').first().waitFor({ timeout: 10_000 });
  });

  await step('administrador vê a receita confirmada e o consumo', async () => {
    await asUser('demo-a');
    await p.goto(B + '/cobranca?aba=receita', { waitUntil: 'networkidle' });
    const v = await p.getByTestId('revenue-paid').innerText();
    if (num(v) < 6980) throw new Error('receita confirmada não inclui as compras: ' + v);
    await tab('Consumo por usuário');
    await p.getByTestId('consumption-row').first().waitFor();
    await tab('Custos por provedor');
    await p.getByTestId('cost-estimated').waitFor();
    await tab('Regras de créditos');
    await p.getByTestId('rule-text').waitFor();
    await p.screenshot({ path: `${SP}/plans-admin.png`, fullPage: true });
    await asUser('demo-b');
    await p.goto(B + '/planos?aba=carteira', { waitUntil: 'networkidle' });
    await p.screenshot({ path: `${SP}/plans-wallet.png`, fullPage: true });
  });

  if (errors.length) { console.log('FAIL erros no navegador: ' + errors.slice(0, 5).join(' | ')); await b.close(); process.exit(1); }
  await b.close();
  console.log('PLANS E2E OK');
})();
