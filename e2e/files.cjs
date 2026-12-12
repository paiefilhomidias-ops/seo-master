// Arquivos (Bloco 30): pastas, envio múltiplo com progresso, validação do tipo real (arquivo
// disfarçado recusado), envio em partes acima de 16 MB, cancelamento, duplicados, pré-visualizações
// reais (Markdown, CSV, PDF renderizado, imagem com zoom), dados e etiquetas, busca e filtros,
// versões com comparação e restauração, compartilhamento com outra conta (permissão respeitada no
// servidor), link temporário com aprovação, acesso público e revogação, isolamento entre contas,
// lixeira, exclusão definitiva com aprovação e painel de espaço.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const SP = process.argv[2];
const B = 'http://localhost:3100';
const API = 'http://localhost:4000';
const as = (user, p, init = {}) => fetch(API + p, { ...init, headers: { ...(init.headers ?? {}), cookie: `sm_dev_user=${user}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } });

function minimalPdf(text) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && !/EventSource|events|Failed to load resource/.test(m.text()) && errors.push('console ' + m.text()));
  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) {
      console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 4).join(' | '));
      await p.screenshot({ path: `${SP}/filesfail-${name.replace(/\W+/g, '-')}.png`, fullPage: true });
      await b.close(); process.exit(1);
    }
  };
  const api = async (method, p2, data) => {
    const r = await p.request.fetch(B + '/api' + p2, { method, data });
    if (!r.ok()) throw new Error(`${method} ${p2} ${r.status()} ${await r.text()}`);
    return r.status() === 204 ? null : r.json();
  };
  const tab = (name) => p.getByRole('tab', { name, exact: true }).click();
  const row = (name) => p.getByRole('row').filter({ hasText: name });
  const picker = () => p.getByLabel('Escolher arquivos para enviar');
  const uploads = () => p.getByRole('region', { name: 'Envios' }).or(p.locator('section[aria-label="Envios"]'));
  const openFile = async (name) => {
    await row(name).getByRole('button', { name }).first().click();
    const d = p.getByRole('dialog', { name });
    await d.waitFor();
    return d;
  };
  const closeDialog = async (d) => { await d.getByRole('button', { name: 'Fechar', exact: true }).click(); await d.waitFor({ state: 'detached' }).catch(() => undefined); await p.keyboard.press('Escape').catch(() => undefined); };
  const findId = async (name, view = 'all') => {
    const r = await api('GET', `/files/list?q=${encodeURIComponent(name)}&view=${view}`);
    const f = r.files.find((x) => x.name === name);
    if (!f) throw new Error('arquivo não encontrado: ' + name);
    return f.id;
  };

  const md = Buffer.from('# Plano de vídeos\n\nGancho forte nos primeiros segundos.\n\n- Título curto\n- Miniatura com rosto\n');
  const csv = Buffer.from('canal,inscritos\nCanal A,1200\nCanal B,980\n');
  const png = fs.readFileSync(path.join(__dirname, 'fixtures', 'referencia.png'));
  const pdf = minimalPdf('Contrato de patrocinio E2E');
  const fakePdf = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(4000, 0x90)]);

  await step('menu Arquivos e página vazia', async () => {
    await p.goto(B + '/', { waitUntil: 'networkidle' });
    await p.getByRole('link', { name: 'File Manager' }).first().click();
    await p.waitForURL(/\/arquivos$/);
    await p.getByRole('heading', { name: 'Arquivos', exact: true }).waitFor();
    await p.getByText('Nenhum arquivo aqui').waitFor();
  });

  await step('cria pasta e entra nela', async () => {
    await p.getByRole('button', { name: 'Nova pasta' }).click();
    const d = p.getByRole('dialog', { name: 'Nova pasta' });
    await d.getByLabel('Nome').fill('Roteiros');
    await d.getByRole('button', { name: 'Criar' }).click();
    await d.waitFor({ state: 'detached' });
    await p.getByRole('list', { name: 'Subpastas' }).getByRole('button', { name: /^Roteiros \d/ }).click();
    await p.getByRole('navigation', { name: 'Pastas' }).getByRole('button', { name: 'Roteiros' }).waitFor();
  });

  await step('envio múltiplo com validação do tipo real (arquivo disfarçado recusado)', async () => {
    await picker().setInputFiles([
      { name: 'notas.md', mimeType: 'text/markdown', buffer: md },
      { name: 'canais.csv', mimeType: 'text/csv', buffer: csv },
      { name: 'referencia.png', mimeType: 'image/png', buffer: png },
      { name: 'contrato.pdf', mimeType: 'application/pdf', buffer: pdf },
      { name: 'boleto.pdf', mimeType: 'application/pdf', buffer: fakePdf },
    ]);
    await p.getByText(/Conteúdo recusado: o arquivo é um exe/).waitFor({ timeout: 20000 });
    for (const n of ['notas.md', 'canais.csv', 'referencia.png', 'contrato.pdf']) await row(n).getByText('Pronto').waitFor({ timeout: 60000 });
    if (await row('boleto.pdf').count()) throw new Error('arquivo disfarçado foi aceito');
    await p.getByText('Pronto').first().waitFor();
  });

  await step('envio grande em partes (20 MB) com progresso e cancelamento', async () => {
    const line = 'Linha de transcrição longa para o envio em partes do SEO Master.\n';
    const big = Buffer.from(line.repeat(Math.ceil((20 * 1024 * 1024) / line.length)));
    await picker().setInputFiles([{ name: 'transcricao-cancelada.txt', mimeType: 'text/plain', buffer: big }]);
    const item = p.locator('section[aria-label="Envios"] li').filter({ hasText: 'transcricao-cancelada.txt' });
    await item.getByText('· em partes').waitFor();
    await item.getByRole('button', { name: /Cancelar envio/ }).click();
    await item.getByText('cancelado').waitFor();
    await picker().setInputFiles([{ name: 'transcricao.txt', mimeType: 'text/plain', buffer: big }]);
    const ok = p.locator('section[aria-label="Envios"] li').filter({ hasText: /^transcricao\.txt/ });
    await ok.getByRole('progressbar').waitFor();
    await ok.getByRole('button', { name: 'Abrir' }).waitFor({ timeout: 120000 });
    await row('transcricao.txt').waitFor();
    if (await row('transcricao-cancelada.txt').count()) throw new Error('envio cancelado virou arquivo');
  });

  await step('duplicado detectado sem gravar o conteúdo de novo', async () => {
    await picker().setInputFiles([{ name: 'notas-copia.md', mimeType: 'text/markdown', buffer: md }]);
    await p.getByText(/Conteúdo idêntico a: notas\.md/).waitFor({ timeout: 20000 });
    await p.getByRole('button', { name: 'Limpar concluídos' }).click();
  });

  await step('pré-visualização: Markdown, CSV, PDF renderizado e imagem com zoom', async () => {
    let d = await openFile('notas.md');
    await d.getByText('Gancho forte nos primeiros segundos.').waitFor();
    await closeDialog(d);
    d = await openFile('canais.csv');
    await d.getByRole('table', { name: /Planilha/ }).getByText('Canal B').waitFor();
    await closeDialog(d);
    d = await openFile('contrato.pdf');
    const img = d.getByRole('img', { name: 'contrato.pdf — página 1' });
    await img.waitFor();
    await p.waitForFunction((el) => el.complete && el.naturalWidth > 0, await img.elementHandle());
    await closeDialog(d);
    d = await openFile('referencia.png');
    await d.getByRole('button', { name: 'Aumentar zoom' }).click();
    await d.getByText('125%').waitFor();
    await closeDialog(d);
  });

  await step('informações: renomear, descrição, etiquetas e favorito', async () => {
    const d = await openFile('canais.csv');
    await d.getByRole('tab', { name: 'Informações' }).click();
    await d.getByLabel('Nome').fill('concorrentes');
    await d.getByLabel('Descrição').fill('Base de comparação de canais.');
    await d.getByLabel('Etiquetas').fill('pesquisa, concorrência');
    await d.getByRole('button', { name: 'Salvar alterações' }).click();
    await p.getByRole('dialog', { name: 'concorrentes.csv' }).waitFor();
    await p.getByRole('dialog', { name: 'concorrentes.csv' }).getByRole('button', { name: 'Adicionar aos favoritos' }).click();
    await p.getByRole('dialog', { name: 'concorrentes.csv' }).getByRole('button', { name: 'Remover dos favoritos' }).waitFor();
    await closeDialog(p.getByRole('dialog', { name: 'concorrentes.csv' }));
    await row('concorrentes.csv').getByText('#pesquisa').waitFor();
  });

  await step('busca, filtros e favoritos', async () => {
    await p.getByLabel('Buscar arquivos').fill('concorr');
    await row('notas.md').waitFor({ state: 'detached', timeout: 5000 });
    await row('concorrentes.csv').waitFor();
    await p.getByRole('button', { name: 'Limpar filtros' }).click();
    await p.getByLabel('Tipo').selectOption('image');
    await row('contrato.pdf').waitFor({ state: 'detached', timeout: 5000 });
    await row('referencia.png').waitFor();
    await p.getByRole('button', { name: 'Limpar filtros' }).click();
    await tab('Favoritos');
    await row('notas.md').waitFor({ state: 'detached', timeout: 5000 });
    await row('concorrentes.csv').waitFor();
    await tab('Meus arquivos');
  });

  await step('grade com miniaturas', async () => {
    await p.getByRole('button', { name: 'Grade' }).click();
    const thumb = p.locator('img[src*="/preview/thumb"]').first();
    await thumb.waitFor();
    await p.getByRole('button', { name: 'Lista' }).click();
  });

  await step('versões: nova versão, comparação e restauração sem perder histórico', async () => {
    let d = await openFile('notas.md');
    await d.getByRole('tab', { name: 'Versões' }).click();
    const v2 = Buffer.from('# Plano de vídeos\n\nGancho forte nos primeiros 5 segundos.\n\n- Título curto\n- Miniatura com rosto\n- Chamada no fim\n');
    await d.locator('input[type=file]').setInputFiles([{ name: 'notas.md', mimeType: 'text/markdown', buffer: v2 }]);
    d = p.getByRole('dialog', { name: 'notas.md' });
    await d.getByText(/Versão 2\s*Atual/).waitFor({ timeout: 30000 });
    await d.getByRole('button', { name: 'Comparar', exact: true }).click();
    await d.getByText('+ - Chamada no fim').waitFor({ timeout: 20000 });
    await d.getByText(/\+2 \/ −1 linhas|\+\d+ \/ −\d+ linhas/).waitFor();
    await d.getByRole('button', { name: 'Restaurar' }).first().click();
    await d.getByText(/Versão 3\s*Atual/).waitFor({ timeout: 30000 });
    await d.getByRole('tab', { name: 'Visualizar' }).click();
    await d.getByText('Gancho forte nos primeiros segundos.').waitFor({ timeout: 30000 });
    await closeDialog(d);
  });

  let pdfId;
  await step('isolamento: outra conta não vê nem baixa o arquivo', async () => {
    pdfId = await findId('contrato.pdf');
    for (const path2 of [`/api/files/item/${pdfId}`, `/api/files/item/${pdfId}/content`, `/api/files/item/${pdfId}/preview/page-1`]) {
      const r = await as('demo-b', path2);
      if (r.status !== 404 && r.status !== 403) throw new Error(`${path2} respondeu ${r.status} para outra conta`);
    }
  });

  await step('compartilhar com outra conta (só visualizar): servidor respeita a permissão', async () => {
    await as('demo-b', '/api/session');
    const d = await openFile('contrato.pdf');
    await d.getByRole('tab', { name: 'Compartilhar' }).click();
    await d.getByLabel('E-mail da conta').fill('demo-b@seomaster.local');
    await d.getByLabel('Permissão', { exact: true }).selectOption('view');
    await d.getByRole('button', { name: 'Conceder' }).click();
    await d.getByText('demo-b@seomaster.local').waitFor();
    const shared = await (await as('demo-b', '/api/files/list?view=shared_with_me')).json();
    if (!shared.files.some((f) => f.id === pdfId)) throw new Error('arquivo não aparece em Compartilhados comigo');
    if ((await as('demo-b', `/api/files/item/${pdfId}/preview/page-1`)).status !== 200) throw new Error('quem pode ver não vê a página');
    const dl = await as('demo-b', `/api/files/item/${pdfId}/content?download=1`);
    if (dl.status !== 403) throw new Error('permissão só de visualizar baixou o arquivo: ' + dl.status);
    const del = await as('demo-b', `/api/files/item/${pdfId}/trash`, { method: 'POST', headers: { origin: B } });
    if (del.ok) throw new Error('conta convidada moveu o arquivo para a lixeira');
    await d.getByRole('button', { name: 'Revogar' }).first().click();
    await d.getByText('demo-b@seomaster.local').waitFor({ state: 'detached' });
    const after = await as('demo-b', `/api/files/item/${pdfId}`);
    if (after.status !== 404 && after.status !== 403) throw new Error('acesso continuou após revogar: ' + after.status);
  });

  let link;
  await step('link temporário com aprovação, acesso público e revogação', async () => {
    const d = p.getByRole('dialog', { name: 'contrato.pdf' });
    await d.getByLabel('Permissão do link').selectOption('view');
    await d.getByLabel('Validade do link').selectOption('1');
    await d.getByRole('button', { name: 'Criar link' }).click();
    await p.getByTestId('approval-dialog').waitFor();
    await p.getByTestId('approval-confirm').click();
    link = await d.getByLabel('Link criado').inputValue();
    if (!/\/compartilhado\/[A-Za-z0-9_-]{20,}$/.test(link)) throw new Error('link inesperado: ' + link);
    const anon = await b.newContext({ viewport: { width: 1200, height: 900 } });
    const ap = await anon.newPage();
    await ap.goto(link, { waitUntil: 'networkidle' });
    await ap.getByRole('heading', { name: 'contrato.pdf' }).waitFor();
    await ap.getByRole('img', { name: 'contrato.pdf — página 1' }).waitFor();
    if (await ap.getByRole('button', { name: 'Baixar' }).count()) throw new Error('link só de visualização oferece download');
    const token = link.split('/').pop();
    if ((await fetch(`${API}/api/shared/${token}/content?download=1`)).status !== 403) throw new Error('link de visualização baixou');
    await d.getByRole('button', { name: 'Revogar' }).first().click();
    await d.getByText('Revogado').waitFor();
    await ap.reload({ waitUntil: 'networkidle' });
    await ap.getByText('Link indisponível').waitFor();
    await anon.close();
    await closeDialog(d);
  });

  await step('lixeira: mover, restaurar e excluir definitivamente com aprovação', async () => {
    let d = await openFile('referencia.png');
    await d.getByRole('button', { name: 'Mover para a lixeira' }).click();
    await p.getByRole('dialog', { name: 'Mover para a lixeira?' }).getByRole('button', { name: 'Mover para a lixeira' }).click();
    await row('referencia.png').waitFor({ state: 'detached' });
    await tab('Lixeira');
    await row('referencia.png').waitFor();
    await row('referencia.png').getByRole('button', { name: /Ações de/ }).click();
    await p.getByRole('menuitem', { name: 'Restaurar' }).click();
    await row('referencia.png').waitFor({ state: 'detached' });
    await tab('Meus arquivos');
    await row('referencia.png').waitFor();
    d = await openFile('referencia.png');
    await d.getByRole('button', { name: 'Mover para a lixeira' }).click();
    await p.getByRole('dialog', { name: 'Mover para a lixeira?' }).getByRole('button', { name: 'Mover para a lixeira' }).click();
    await tab('Lixeira');
    d = await openFile('referencia.png');
    await d.getByRole('button', { name: 'Excluir definitivamente' }).click();
    await p.getByRole('dialog', { name: 'Excluir definitivamente?' }).getByRole('button', { name: 'Excluir para sempre' }).click();
    await p.getByTestId('approval-dialog').waitFor();
    await p.getByTestId('approval-confirm').click();
    await p.getByText('A lixeira está vazia').waitFor({ timeout: 20000 });
  });

  await step('painel de espaço', async () => {
    await tab('Espaço');
    await p.getByText('Espaço usado').waitFor();
    await p.getByText('Distribuição por tipo').waitFor();
    await p.getByText('Arquivos mais pesados').waitFor();
    await p.getByText('transcricao.txt').waitFor();
    const u = await api('GET', '/files/usage');
    if (u.files < 5) throw new Error('contagem de arquivos inesperada: ' + u.files);
    if (u.storedBytes >= u.usedBytes + u.trashBytes) throw new Error('duplicado não economizou espaço');
  });

  await step('sem erros no console', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
  });
  await p.screenshot({ path: `${SP}/files-final.png`, fullPage: true });
  await b.close();
})();
