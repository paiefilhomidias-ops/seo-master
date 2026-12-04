# Desktop Automation (Bloco 24)

Agentes do SEO Master executando tarefas **autorizadas** no computador e no navegador do usuário.
Três peças, todas reais (nenhuma simulação):

| Peça | Onde | Papel |
|---|---|---|
| **Servidor** | `modules/automation` (rotas `/api/automation/*`) | Plano do agente, validação, fila, aprovações, auditoria, integração com projetos/tarefas/Canvas |
| **Aplicativo desktop** | `apps/desktop` (Electron + linha de comando, mesmo núcleo) | Executa operações de arquivo **só nas pastas escolhidas** |
| **Extensão do navegador** | `apps/extension` (Chrome/Edge, Manifest V3) | Lê páginas públicas e preenche formulários **sem enviar**, só nos domínios permitidos |
| **Interface web** | `/automacao` (8 áreas) + painel "Automações" no Agent Canvas + "Automatizar" na tarefa | Pedir, aprovar, configurar e acompanhar |

O aplicativo desktop é uma **extensão** da plataforma web, não uma cópia: ele mostra conexão, pastas,
operações ligadas, a etapa em execução, execuções recentes e (se permitido) aprovações; pedidos,
permissões finas, histórico completo e configurações ficam na web.

## MVP seguro (o que existe e por quê)

1. **Catálogo fechado de operações** (`AUTO_OPS` em `packages/contracts/src/automation.ts`). Não existe
   "executar comando", "clicar em qualquer coisa" nem "controlar aplicativo". Cada operação tem parâmetros
   validados por Zod, categoria (leitura, criação, alteração, envio ao projeto, destrutiva) e alvo
   (desktop, navegador, servidor):
   - Desktop: `fs.list`, `fs.read_text` (≤ 1 MB), `fs.mkdir`, `fs.write_new` (nunca sobrescreve),
     `fs.copy` (sem sobrescrever), `fs.move`, `fs.upload_to_project` (≤ 50 MB), `fs.overwrite`
     (com cópia de segurança), `fs.delete` (vai para a lixeira do aplicativo, não apaga).
   - Navegador: `web.read_page`, `web.extract` (seletores CSS), `web.fill_form` (nunca envia).
   - Servidor: `agent.summarize` (IA pelo Agent Core), `project.save_note` (documento no projeto).
2. **Sempre bloqueado** (não existe como operação): publicar, enviar mensagens externas, alterar
   configurações, operações financeiras, credenciais/senhas e execução de programas.
3. **Plano antes de tudo.** O agente (pelo Agent Core, com o catálogo filtrado pelas permissões)
   propõe as etapas **antes** de qualquer conteúdo externo ser lido; o servidor valida o plano inteiro
   (`validatePlan`) e recusa tudo se uma etapa for inválida (operação fora das ferramentas do agente,
   pasta não autorizada, domínio não permitido, caminho absoluto ou com `..`, limite de etapas).
4. **Aprovação** para exclusão, sobrescrita, publicação/envios (bloqueados), alteração de
   configurações (bloqueado), operações financeiras (bloqueado) e mudanças irreversíveis; em
   "Supervisionado" também para mover, enviar ao projeto e preencher formulários.
5. **Execução uma etapa por vez** com reivindicação (`claimId`) e prazo (lease): sem execução duplicada;
   dispositivo que some deixa a execução **Pausada** com o motivo.

## Agentes e ferramentas

| Agente | Ferramentas (subconjunto do catálogo) |
|---|---|
| Sigma | todas (coordena) |
| Script Agent | arquivos (listar, ler, criar, copiar, mover, sobrescrever), salvar no projeto, resumir, enviar ao projeto |
| SEO Agent | listar/ler/criar arquivo, ler/extrair páginas, preencher formulário, salvar no projeto, resumir |
| Thumbnail Architect | listar, criar pasta, copiar, mover, enviar ao projeto |
| Shorts Architect | listar, criar pasta, copiar, mover, criar arquivo, enviar ao projeto |
| Research Agent | ler/extrair páginas, criar arquivo/pasta, salvar no projeto, resumir |

Agentes contratados usam as ferramentas do agente de catálogo correspondente. O usuário ainda pode,
por agente, desligar, restringir operações e escolher ambientes (desktop/navegador) em **Permissões**.

## Permissões e autonomia

- **Por operação:** automático, pedir aprovação ou bloquear. Destrutivas nunca ficam automáticas.
- **Por agente:** habilitado, operações e aplicações.
- **Arquivos e pastas:** as pastas são escolhidas **no próprio aplicativo desktop** (somente leitura
  por padrão; leitura e escrita por pasta). Padrões sempre bloqueados: `.env*`, `.ssh`, `.git`, `.gnupg`,
  `*.pem`, `*.key`, `id_rsa*`, `*.kdbx`, `.aws`… mais padrões do usuário.
- **Domínios** da extensão: lista no SEO Master **e** permissão concedida no navegador.
- **Níveis:** Manual (tudo pede aprovação — padrão), Supervisionado (leitura e criação automáticas),
  Autonomia limitada (só o que o usuário marcou como automático). `gateFor()` aplica a regra mais
  restritiva; a autonomia **nunca** ultrapassa as permissões. As regras são recalculadas no momento de
  cada etapa e só podem ficar mais restritivas.
- **Limites:** etapas por execução (padrão 20, máx. 30) e execuções por hora (padrão 20, máx. 60).

## Estados de execução

Aguardando (planejando/na fila), Aguardando aprovação, Em execução, Pausado, Concluído, Falhou,
Cancelado. A interface mostra só o estado registrado e "N de M etapas" reais — sem animações ou
porcentagens inventadas. Cada execução guarda: id, usuário, agente, descrição, aplicações,
permissões usadas, situação e motivo, etapas (parâmetros, motivo, tentativas, resultado, erro),
resultado, início/fim, erros, projeto, tarefa e dispositivos.

## Segurança

- **Autenticação do dispositivo:** código de 8 caracteres gerado na web (10 min, uso único, hash
  SHA-256 no banco, 6 por hora; `/pair` limitado a 10 falhas por IP em 15 min). O dispositivo recebe
  um token próprio `smd_…` (32 bytes aleatórios); o servidor guarda só o hash e um prefixo. Desconectar
  revoga o token e cancela as execuções ativas do dispositivo.
- **Token no computador:** chaveiro do sistema via `safeStorage` do Electron (Keychain, DPAPI,
  libsecret); a linha de comando usa arquivo com permissão 0600 e avisa disso.
- **Comunicação:** HTTPS obrigatório (exceto `localhost` para desenvolvimento); a extensão recusa
  redirecionamentos na API.
- **Isolamento:** RLS em todas as tabelas `auto_*` (`workspace` + `user_id`); `auto_pair_codes` sem
  acesso para `app_user`. Nenhuma credencial no frontend web.
- **Sandbox de pastas** (`apps/desktop/src/core/executor.ts`): `realpath` de cada caminho, links
  simbólicos recusados, padrões bloqueados, escrita só em pastas "leitura e escrita", operações
  idempotentes nas retentativas.
- **Extensão:** aviso visível na aba com botão **Parar**; recusa páginas com captcha, campos de senha,
  cartão ou ocultos; nunca envia formulários; confere o domínio de novo após redirecionamentos; não
  contorna login, captcha, paywall nem restrições de sites.
- **Instruções maliciosas:** o plano é feito antes de ler qualquer página ou arquivo. Conteúdo externo
  só entra no `agent.summarize`, envolto em `<dados_nao_confiaveis>` com a instrução de tratá-lo como
  dado; o resultado é texto, nunca novas etapas. Nada lido muda regras, permissões ou o plano.
- **Interrupção:** pausar/cancelar na web, no aplicativo (inclusive "Pausar tudo") e na extensão.

## Limites do aplicativo desktop

- Só acessa as pastas escolhidas nele mesmo; nunca a pasta pessoal inteira nem a raiz do disco.
- Não executa programas, scripts ou comandos; não altera configurações do sistema; não controla
  outros aplicativos (sem cliques/teclado simulados); não lê a tela.
- Não sobrescreve sem cópia de segurança e não apaga de verdade (lixeira própria do aplicativo,
  na pasta de configuração).
- Leitura de texto até 1 MB; envio ao projeto até 50 MB; listagem até 500 itens.
- Só funciona aberto e conectado; uma etapa por vez; se ficar offline a execução pausa.
- Aprovar pelo aplicativo só se o usuário permitir em Configurações; a extensão nunca aprova.

## Integração com Projetos, Workspace e Canvas

- "Automatizar" na tarefa do Workspace abre `/automacao?tarefa=<id>` com a tarefa selecionada.
- A execução comenta na tarefa ao começar e ao terminar e, se pedido, conclui a tarefa.
- Resultados vão para o projeto (`project.save_note`, `fs.upload_to_project`) e aparecem como
  arquivos produzidos; notificações avisam aprovações pendentes, conclusões e falhas.
- O Agent Canvas do projeto tem o painel **Automações** (situação e etapas de cada execução).
- Uma execução concluída pode ser salva como **automação reutilizável** e executada de novo.

## API

Sessão do usuário (cookie): `GET overview|catalog|policy|devices|executions|executions/:id|approvals|automations|audit`,
`PUT policy`, `POST pair-codes|executions|executions/:id/(pause|resume|cancel|save)|approvals/:id/decision|automations/:id/run`,
`DELETE devices/:id|automations/:id` — todas sob `/api/automation/`.

Dispositivo (`Authorization: Bearer smd_…`): `POST /api/automation/pair` (sem token, com código),
`GET device/me`, `PUT device/state`, `GET device/next?wait=` (long polling ≤ 25 s),
`POST device/steps/:id/result`, `POST device/steps/:id/upload` (multipart, desktop),
`GET device/executions[/:id]`, `POST device/executions/:id/(pause|resume|cancel)`,
`GET device/approvals`, `POST device/approvals/:id/decision` (desktop, se permitido), `POST device/logout`.

Fila: tabelas `auto_executions`/`auto_steps` no Postgres com `SELECT … FOR UPDATE`, chave de
idempotência única por usuário (pedido repetido reutiliza a execução), agendador em processo que expira
leases e, ao reiniciar o servidor, marca como falhas os planejamentos interrompidos e retoma etapas do
servidor (`resume()`).

## Dependências e instalação

- **Aplicativo desktop:** `pnpm --filter @seo-master/desktop build` gera `dist/` (esbuild).
  - Linha de comando: `node apps/desktop/dist/cli.cjs pair <servidor> <código>`, `folders add <pasta> [--write]`, `run`.
  - Interface Electron: o binário do Electron **não é baixado automaticamente** (o pnpm bloqueia scripts
    de instalação). Rode `pnpm approve-builds` (aprovar `electron`) ou `node apps/desktop/node_modules/electron/install.js`,
    depois `pnpm --filter @seo-master/desktop start`. Linux precisa de libsecret para o chaveiro;
    sem chaveiro o app avisa e usa o arquivo 0600.
  - Pasta de configuração: `%APPDATA%\SEO Master Automation` (Windows), `~/Library/Application Support/SEO Master Automation`
    (macOS), `$XDG_CONFIG_HOME/seo-master-automation` (Linux), ou `SMA_CONFIG_DIR`.
  - Empacotamento/assinatura (instaladores .exe/.dmg/.AppImage) ainda não configurado.
- **Extensão:** `pnpm --filter @seo-master/extension build` gera `apps/extension/dist`; em
  `chrome://extensions` → modo do desenvolvedor → "Carregar sem compactação". `--test` gera `dist-test`
  com acesso a `localhost` já concedido (só para testes automatizados).
- Banco: migrações `0042_desktop_automation.sql` e `0043_desktop_automation_rls.sql` (8 tabelas `auto_*`).

## Testes

- `modules/automation/test/automation.test.ts` (9): regras de autonomia, pareamento e RLS, fluxo completo
  com tarefa/projeto/aprovação, plano inseguro recusado, pausa/lease/recusa/cancelamento/limite por hora,
  revogação, retomada após reinício, atualização parcial da política.
- `apps/desktop/test/executor.test.ts` (4): sandbox (fuga por `..`, links simbólicos, padrões bloqueados,
  somente leitura), lixeira, cópia de segurança e idempotência.
- `e2e/automation.cjs`: interface (8 áreas), pareamento real pela linha de comando, pastas, plano,
  etapas automáticas, aprovação e lixeira, histórico/auditoria, automação salva, tarefa e Canvas,
  isolamento entre usuários, extensão carregada no Chromium (popup, leitura, preenchimento sem envio,
  recusa de página com senha), domínio não permitido recusado no plano, revogação do token.
