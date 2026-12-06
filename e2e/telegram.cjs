// Telegram AI: vinculação por código, webhook seguro, conversa com o Sigma, comandos,
// preferências, histórico, mensagem de teste e desconexão. A Bot API é simulada só no
// servidor de teste (apps/api/test/e2e-server.ts); os updates entram pelo webhook real.
const { chromium } = require('playwright');
const SP = process.argv[2];
const B = 'http://localhost:3100';
const API = 'http://localhost:4000';
const SECRET = 'e2e_webhook_secret';
const CHAT = 7001;
let uid = 1000;
let usedCode = '';

const hook = (update, secret = SECRET) =>
  fetch(`${API}/api/telegram/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) }, body: JSON.stringify({ update_id: ++uid, ...update }) });
const msg = (text, chatId = CHAT) => hook({ message: { message_id: uid, date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: 'private' }, from: { id: chatId, is_bot: false, first_name: 'Ana', username: 'ana_e2e' }, text } });
const sent = async (chatId = CHAT) => (await (await fetch(`${API}/test-telegram/sent`)).json()).filter((c) => Number(c.params.chat_id) === chatId).map((c) => String(c.params.text ?? c.params.caption ?? ''));
const waitSent = async (re, chatId = CHAT, timeout = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const all = await sent(chatId);
    const hit = all.find((t) => re.test(t));
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`bot não enviou ${re}; últimas: ${(await sent(chatId)).slice(-3).join(' | ')}`);
};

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
      await p.screenshot({ path: `${SP}/tgfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };

  await step('menu e bot ativo (webhook)', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'Telegram AI' }).click();
    await p.waitForURL(/\/telegram$/);
    await p.getByTestId('bot-ok').getByText('@seomaster_e2e_bot').waitFor();
    await p.getByTestId('bot-ok').getByText('Webhook').waitFor();
    if (await p.getByTestId('bot-pending').count()) throw new Error('bot aparece como pendente');
  });

  await step('webhook recusa segredo ausente ou errado', async () => {
    if ((await hook({ message: {} }, null)).status !== 401) throw new Error('sem segredo não deu 401');
    if ((await hook({ message: {} }, 'errado')).status !== 401) throw new Error('segredo errado não deu 401');
  });

  await step('sem vínculo: bot explica e recusa código inválido', async () => {
    await msg('/start');
    await waitSent(/Olá! Eu sou o SEO Master AI/);
    await msg('ABCD-2345');
    await waitSent(/^❌/);
  });

  await step('gerar código e vincular pelo bot', async () => {
    await p.getByRole('button', { name: 'Gerar código de vinculação' }).click();
    const code = (await p.getByTestId('link-code').textContent()).trim();
    if (!/^[A-Z0-9-]{6,}$/.test(code)) throw new Error('código inesperado: ' + code);
    const deep = await p.getByRole('link', { name: 'Abrir no Telegram' }).getAttribute('href');
    if (!deep.startsWith('https://t.me/seomaster_e2e_bot?start=')) throw new Error('deep link: ' + deep);
    usedCode = deep.split('start=')[1];
    await msg(`/start ${usedCode}`);
    await waitSent(/Conta vinculada!/);
    await p.getByTestId('linked-card').getByText('Vinculado', { exact: true }).waitFor({ timeout: 15000 });
    await p.getByTestId('linked-card').getByText('Ana (@ana_e2e)').waitFor();
  });

  await step('código já usado é recusado em outra conta do Telegram', async () => {
    await msg('/start ' + usedCode, CHAT + 1);
    await waitSent(/^❌/, CHAT + 1);
    if ((await sent(CHAT + 1)).some((t) => /Conta vinculada/.test(t))) throw new Error('código reutilizado vinculou');
  });

  await step('comandos e conversa com o Sigma usam dados reais', async () => {
    await msg('/projects');
    await waitSent(/projeto/i);
    await msg('Quero ideias para Shorts de finanças');
    await waitSent(/\[teste\] \(sigma\) Resposta sobre: Quero ideias para Shorts de finanças/);
    await msg('/status');
    await waitSent(/Status|status/);
  });

  await step('preferências: permissão e limite por hora', async () => {
    const perm = p.getByTestId('permissions').locator('input[type=checkbox]').first();
    const was = await perm.isChecked();
    await perm.click();
    await p.waitForFunction(([w]) => document.querySelector('[data-testid=permissions] input[type=checkbox]').checked === !w, [was]);
    await perm.click();
    await p.waitForFunction(([w]) => document.querySelector('[data-testid=permissions] input[type=checkbox]').checked === w, [was]);
    await p.getByLabel('Máximo de notificações por hora').selectOption('5');
    await p.waitForFunction(() => document.querySelector('[aria-label="Máximo de notificações por hora"]').value === '5');
    await p.reload({ waitUntil: 'networkidle' });
    if ((await p.getByLabel('Máximo de notificações por hora').inputValue()) !== '5') throw new Error('limite não persistiu');
  });

  await step('histórico e segurança mostram a atividade', async () => {
    await p.getByTestId('activity').getByText('Quero ideias para Shorts de finanças', { exact: true }).waitFor({ timeout: 15000 });
    await p.getByTestId('activity').getByText(/\[teste\] \(sigma\) Resposta sobre/).waitFor();
    await p.getByRole('tab', { name: 'Segurança' }).click();
    await p.getByTestId('activity').locator('li').first().waitFor();
    if (await p.getByTestId('activity').getByText('Nenhum registro.').count()) throw new Error('sem auditoria');
  });

  await step('mensagem de teste chega ao Telegram', async () => {
    await p.getByRole('button', { name: 'Enviar mensagem de teste' }).click();
    await p.getByText('Mensagem de teste enviada. Confira o Telegram.').waitFor();
    await waitSent(/Teste do SEO Master/);
  });

  await step('desconectar pela plataforma revoga o acesso do bot', async () => {
    await p.getByTestId('linked-card').getByRole('button', { name: 'Desconectar' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Desconectar' }).click();
    // Bloco 28: desvincular é operação sensível — o servidor descreve e pede aprovação.
    await p.getByTestId('approval-dialog').getByText(/Desconectar o Telegram/).first().waitFor();
    await p.getByTestId('approval-confirm').click();
    await p.getByTestId('link-card').waitFor({ timeout: 15000 });
    await waitSent(/foi desconectado do SEO Master pela plataforma/);
    await msg('/projects');
    await waitSent(/Olá! Eu sou o SEO Master AI/);
  });

  if (errors.length) { console.log('FAIL erros no navegador: ' + errors.join(' | ')); await b.close(); process.exit(1); }
  await b.close();
  console.log('TODOS OS PASSOS OK');
})();
