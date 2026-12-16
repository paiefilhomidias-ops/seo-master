# Homologação

A homologação é a etapa 2 do `docs/LANCAMENTO.md`: subir a plataforma num servidor fechado,
com chaves **reais em modo de teste**, e validar o que os testes automáticos não conseguem
(provedores de verdade, a imagem Docker, backup no servidor e o uso por pessoas).

**Homologação não é publicação.** O ambiente fica fechado por usuário e senha, não aparece
em buscadores, não faz cobranças reais e usa um banco próprio. Publicar continua dependendo
da aprovação do proprietário (etapas 4 e 5).

## O que já está pronto no repositório

| Item | Arquivo | Verificado aqui |
|---|---|---|
| Overlay do compose para homologação | `deploy/docker-compose.homolog.yml` | `docker compose config` (mescla e variáveis) |
| Proxy fechado (senha + noindex; webhooks e saúde liberados) | `deploy/Caddyfile.homologacao` | `caddy validate` e execução real do Caddy 2.10 |
| Modelo de variáveis | `deploy/.env.homologacao.example` | verificador abaixo |
| Verificador do arquivo de variáveis (sem imprimir segredos) | `scripts/ops/preflight.mjs` | casos válidos e inválidos |
| Teste rápido pós-implantação | `scripts/ops/smoke.mjs` | 19/19 com API em produção + Postgres + Caddy; falha quando o proxy é contornado |
| `DEPLOY_STAGE=homologacao` | `apps/api/src/config.ts` | faixa "Homologação" na interface; a API **não sobe** com chave live do Stripe |

**Não verificado aqui:** `docker build` da imagem (sem o serviço do Docker no ambiente de
desenvolvimento) e qualquer chamada a provedores com chave real. As duas coisas são o objetivo
desta etapa.

## 1. Pré-requisitos

- Um servidor Ubuntu 24.04 com 2 vCPU, 4 GB de RAM e 20 GB livres ou mais (o LibreOffice, o
  ffmpeg e o Postgres rodam no próprio servidor), portas 80 e 443 abertas.
- Um subdomínio só para a homologação (ex.: `homolog.seudominio.com`) apontando para o servidor.
- **Banco:** o overlay da homologação já sobe um **Postgres 16 no próprio servidor** (serviço
  `postgres`, só na rede interna, sem porta exposta). Na primeira inicialização, o script
  `deploy/postgres-init/01-dono-da-aplicacao.sh` cria o dono do banco `seomaster` **sem
  superusuário** (com `CREATEROLE`), como num Postgres gerenciado. Verificado com esse dono: as
  63 migrações, cadastro, login, rota protegida com RLS, cópia de segurança e restauração.

### 1.1 Preparar o Ubuntu 24.04

Docker pelo repositório oficial (instruções da documentação do Docker para Ubuntu):

```bash
sudo apt update
sudo apt install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

Firewall (se usar o `ufw`, libere o SSH **antes** de ativar, para não perder o acesso):

```bash
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
```

Os scripts `preflight.mjs` e `smoke.mjs` precisam de Node 20+. Para não instalar o Node no
servidor, os comandos abaixo os rodam pela imagem oficial `node:22-alpine`.

## 2. Contas e chaves em modo de teste

Use contas/projetos **separados** dos de produção sempre que o provedor permitir, e configure
limite de gasto baixo no painel de cada provedor de IA — o crédito interno não limita o custo
do proprietário.

| Integração | O que criar para a homologação | Observação |
|---|---|---|
| Stripe | Chaves do **modo de teste** (`sk_test_…`) e um endpoint de webhook de teste para `https://<homolog>/api/plans/webhook/stripe` (segredo `whsec_…`) | A API recusa `sk_live_`/`rk_live_` com `DEPLOY_STAGE=homologacao`. Pague com os cartões de teste da documentação do Stripe. |
| Telegram | Um **bot novo** no @BotFather só para a homologação | Um token aceita um único webhook: usar o bot de produção aqui o desligaria lá. |
| YouTube Analytics (OAuth) | Projeto no Google Cloud com a tela de consentimento em **modo Teste** e os usuários de teste cadastrados; URI de redirecionamento `https://<homolog>/api/analytics/oauth/callback` | Em modo Teste só os usuários cadastrados conseguem autorizar. A verificação do app pelo Google fica para antes da produção. |
| YouTube Data API | Chave de API no mesmo projeto | Cota diária padrão de 10.000 unidades. |
| Anthropic, Gemini, ElevenLabs, Manus | Chaves de API (de preferência de um projeto/espaço separado) | Defina limite de gasto. Cada operação real gera custo, inclusive as do proprietário. |
| SMTP | Credenciais de envio para um remetente do domínio de homologação | Sem SMTP ninguém confirma o e-mail nem recupera a senha. |

## 3. Passo a passo

0. **Código.** Se o repositório for privado, crie no GitHub uma *deploy key* somente leitura
   (Settings → Deploy keys) com uma chave SSH gerada no servidor e clone por SSH. Depois:
   `cd seo-master`. Os comandos abaixo rodam a partir dessa pasta.
1. **Variáveis.** No servidor:
   ```bash
   cp deploy/.env.homologacao.example deploy/.env.homologacao
   ```
   Preencha tudo. Segredos: `openssl rand -hex 32` para `APP_DB_PASSWORD`,
   `POSTGRES_SUPERUSER_PASSWORD` (diferentes entre si) e `TELEGRAM_WEBHOOK_SECRET`;
   `openssl rand -base64 32` para `TOKEN_ENCRYPTION_KEY`. Não defina `DATABASE_URL`: o compose a
   monta a partir de `APP_DB_PASSWORD`. Proteja o arquivo: `chmod 600 deploy/.env.homologacao`.
2. **Senha de acesso da homologação** (vale para toda a equipe que vai testar):
   ```bash
   docker run --rm caddy:2.10 caddy hash-password --plaintext 'SENHA-ESCOLHIDA'
   ```
   Coloque o resultado em `HOMOLOG_PASSWORD_HASH` **entre aspas simples** (o hash contém `$`).
3. **Conferir o arquivo** (não conecta em nada e não imprime valores):
   ```bash
   docker run --rm -v "$PWD":/w -w /w node:22-alpine node scripts/ops/preflight.mjs deploy/.env.homologacao --stage=homologacao
   ```
   Corrija até aparecer "arquivo consistente". Avisos não bloqueiam, mas leia cada um.
4. **Subir** (primeira construção da imagem acontece aqui):
   ```bash
   docker compose -p seo-master-homolog -f deploy/docker-compose.prod.yml -f deploy/docker-compose.homolog.yml --env-file deploy/.env.homologacao up -d --build
   ```
   O `-p seo-master-homolog` separa contêineres e volumes de uma eventual produção no mesmo servidor.
5. **Teste rápido:**
   ```bash
   read -rsp "Senha da homologação: " SMOKE_PASSWORD; echo
   docker run --rm -e SMOKE_USER=<usuário> -e SMOKE_PASSWORD="$SMOKE_PASSWORD" -v "$PWD":/w -w /w node:22-alpine node scripts/ops/smoke.mjs https://homolog.seudominio.com --stage=homologacao
   ```
   Precisa terminar com todas as verificações aprovadas (saúde, Postgres, senha exigida, noindex,
   páginas públicas, 401 da API sem sessão, cabeçalhos de segurança, webhooks alcançáveis e
   recusando chamadas sem assinatura, redirecionamento para HTTPS).
6. **Proprietário:** crie a conta pela tela de cadastro, confirme o e-mail (prova de que o SMTP
   funciona) e siga o passo 6 do `docs/IMPLANTACAO.md` (`account show`, `PLATFORM_OWNER_USER_ID`,
   `PLATFORM_ADMIN_EMAILS`, reiniciar a API).
7. **Integrações com chave real:** *Admin → Integrações → Verificar* em cada uma e, para o registro:
   ```bash
   docker compose -p seo-master-homolog -f deploy/docker-compose.prod.yml -f deploy/docker-compose.homolog.yml --env-file deploy/.env.homologacao exec api pnpm --filter @seo-master/api qa:integrations
   ```
   As verificações usam os testes oficiais de cada provedor, sem gerar conteúdo. Uma integração
   só conta como homologada depois do fluxo real correspondente na seção 4.
8. **Telegram:** a API registra o webhook sozinha ao iniciar (`setWebhook` com `TELEGRAM_WEBHOOK_URL`
   e o `secret_token`). Confira em *Telegram → Estado do bot* e mande `/start` ao bot de teste.
9. **Backup e restauração no servidor:** a cópia (banco + arquivos) vai para `BACKUP_HOST_DIR`:
   ```bash
   docker compose -p seo-master-homolog -f deploy/docker-compose.prod.yml -f deploy/docker-compose.homolog.yml --env-file deploy/.env.homologacao run --rm backup
   ```
   Agende no `cron` do servidor (ex.: diariamente) e copie a pasta para fora do servidor. Teste a
   restauração numa base nova com `scripts/ops/restore.sh` (procedimento em `docs/OPERACAO.md`).

## 4. Validação por pessoas (registro)

Copie esta tabela para o registro da homologação e preencha. "Custo" é o valor real conferido
em *Admin → Financeiro* (custo do provedor), não estimado.

| # | Fluxo | Quem | Data | Resultado | Custo real | Observações |
|---|---|---|---|---|---|---|
| 1 | Idea Studio → briefing → Sigma → agentes executam | | | | | |
| 2 | Script Agent → VoiceScript → Voiceover (ElevenLabs real) | | | | | |
| 3 | Voiceover → Sentence Sync → Voiceover Review | | | | | |
| 4 | Agent Studio → Agent Core → Canvas (único fluxo sem teste automático encadeado) | | | | | |
| 5 | Projetos e AI Workspace: conversas, arquivos e tarefas no mesmo projeto | | | | | |
| 6 | SpySEO: análise de canal real → relatório | | | | | |
| 7 | YouTube Analytics: conectar canal próprio (OAuth real) → dashboards | | | | | |
| 8 | Knowledge Studio: agente autorizado cita a fonte; não autorizado não vê | | | | | |
| 9 | Workspace: tarefas distribuídas pelo Sigma → calendário e projetos | | | | | |
| 10 | Telegram: vincular → conversar com agente → aviso de projeto autorizado | | | | | |
| 11 | Stripe (teste): compra de créditos, assinatura, renovação, cancelamento no fim do período | | | | | |
| 12 | Proprietário: uso sem consumo de créditos e custo real registrado | | | | | |

Resultado: **aprovado**, **aprovado com ressalva** (descreva) ou **reprovado** (abra o problema
com passos para reproduzir; nada de corrigir direto no servidor).

## 5. Critérios para sair da homologação

- [ ] Imagem construída no servidor e o teste rápido 100% aprovado.
- [ ] Cada integração que vai para produção verificada no Admin **e** exercitada no fluxo real.
- [ ] Os 12 fluxos com resultado aprovado (ou ressalva aceita por escrito pelo proprietário).
- [ ] Backup e restauração executados neste servidor.
- [ ] Custos reais por operação conhecidos (base para a definição de preços pelo proprietário).
- [ ] Nenhum problema Crítico ou Alto aberto em `qa/issues.json`.

Cumpridos os critérios, a decisão sobre as etapas 4 (aprovação) e 5 (publicação) é do proprietário.

## 6. Encerrar ou recriar a homologação

```bash
docker compose -p seo-master-homolog -f deploy/docker-compose.prod.yml -f deploy/docker-compose.homolog.yml --env-file deploy/.env.homologacao down
```

**Cuidado com `-v`:** ele apaga os volumes — **o banco da homologação**, os arquivos enviados e
os certificados. Faça uma cópia antes se quiser guardar algo.

Revogue as chaves de teste nos provedores quando a homologação acabar.
