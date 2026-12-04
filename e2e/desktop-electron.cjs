// Aplicativo desktop (Electron): janela isolada (sem Node no renderer, só a ponte `sma`) e pareamento pela interface.
// Requer o binário do Electron (pnpm approve-builds) e, sem tela, xvfb-run: xvfb-run -a node e2e/desktop-electron.cjs /tmp/e2e-out
const { _electron } = require('playwright');
const { mkdtempSync } = require('node:fs'); const { tmpdir } = require('node:os'); const { join } = require('node:path');
(async () => {
  const exe = require(process.env.ELECTRON_DIR || require('node:path').resolve(__dirname, '../apps/desktop/node_modules/electron'));
  const app = await _electron.launch({ executablePath: exe, args: ['--no-sandbox', '/home/user/seo-master/apps/desktop/dist/main.cjs'], env: { ...process.env, SMA_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'sma-el-')) } });
  const w = await app.firstWindow();
  await w.waitForLoadState('domcontentloaded');
  await w.waitForTimeout(1500);
  const txt = await w.locator('body').innerText();
  if (!/Conectar ao SEO Master/.test(txt)) throw new Error('tela inicial inesperada');
  const bridge = await w.evaluate(() => Object.keys(window).filter((k) => /sma|api/i.test(k)));
  if (bridge.join() !== 'sma' || (await w.evaluate(() => typeof require)) !== 'undefined') throw new Error('renderer com acesso indevido: ' + bridge);
  const r = await fetch('http://localhost:4000/api/automation/pair-codes', { method: 'POST', headers: { cookie: 'sm_dev_user=demo-a', 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'desktop' }) });
  const { code } = await r.json();
  await w.getByLabel('Endereço do servidor').fill('http://localhost:4000');
  await w.getByLabel('Código de pareamento').fill(code);
  await w.getByLabel('Nome do dispositivo').fill('Electron E2E');
  await w.getByRole('button', { name: 'Conectar' }).click();
  await w.getByText(/Electron E2E/).first().waitFor({ timeout: 15000 });
  const devs = await (await fetch('http://localhost:4000/api/automation/devices', { headers: { cookie: 'sm_dev_user=demo-a' } })).json();
  if (!devs.some((d) => d.name === 'Electron E2E' && !d.revokedAt)) throw new Error('dispositivo não aparece no servidor');
  await w.screenshot({ path: process.argv[2] + '/desktop-app.png' });
  await app.close();
  console.log('desktop-electron: todos os passos ok');
})().catch((e) => { console.log('FAIL ' + e.message); process.exit(1); });
