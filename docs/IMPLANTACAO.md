# Implantação (Bloco 34)

Como colocar o SEO Master num servidor. Este documento descreve o que existe no repositório
e o que foi validado; o que **não** foi validado está marcado. Publicar depende da aprovação
do proprietário (ver `docs/LANCAMENTO.md`).

## 1. Topologia

```
Internet ──HTTPS──▶ Caddy (80/443, certificado automático)
                      └──▶ web  (Next.js, `next start`, porta 3000)
                               └── /api/* reescrito para ──▶ api (Fastify, porta 4000)
                                                               ├── Postgres gerenciado (DATABASE_URL)
                                                               └── /data (volume: arquivos, mídia, exportações)
```

- **Uma instância da API.** Os arquivos ficam em disco local (`LocalDiskStorage`, volume `/data`)
  e os trabalhos de fundo (retenção a cada 6 h, manutenção de cobrança a cada 10 min,
  verificação de integrações) rodam dentro do processo da API. Rodar duas réplicas exigiria
  armazenamento de objetos (S3 — interface prevista, não implementada) e um líder para os
  temporizadores. **Escala horizontal: não suportada hoje.** Escala vertical: sim.
- A web não tem estado; pode ter réplicas, desde que todas apontem para a mesma API.

## 2. Arquivos de implantação

| Arquivo | Para quê |
|---|---|
| `Dockerfile` | Imagem única (api e web). Instala ffmpeg, poppler-utils, LibreOffice (pré-visualização de documentos), fontes Inter, curl e tini. Roda como usuário sem privilégios (uid 10001). |
| `.dockerignore` | Mantém `.env*`, `.git`, `node_modules`, `.data` e relatórios fora da imagem. |
| `deploy/docker-compose.prod.yml` | Serviços `api`, `web` e `caddy`, rede interna, volume `seo_data`, verificações de saúde. |
| `deploy/Caddyfile` | HTTPS automático, compressão, limite de corpo de 200 MB, cabeçalho `X-Forwarded-Proto`, logs JSON. |
| `deploy/.env.production.example` | Todas as variáveis, agrupadas e comentadas. Copie para `deploy/.env.production` (nunca versionado). |
| `scripts/ops/backup.sh` / `restore.sh` | Cópia e restauração (banco + arquivos), ver `docs/OPERACAO.md`. |
| `scripts/ops/preflight.mjs` | Confere o arquivo de variáveis antes de subir (sem imprimir valores). |
| `scripts/ops/smoke.mjs` | Teste rápido depois de subir (saúde, Postgres, páginas, cabeçalhos, webhooks, HTTPS). |
| `deploy/docker-compose.homolog.yml`, `deploy/Caddyfile.homologacao`, `deploy/.env.homologacao.example`, `deploy/postgres-init/` | Homologação fechada (senha + noindex) com Postgres 16 próprio no servidor e serviço de backup, ver `docs/HOMOLOGACAO.md`. |

> **Não validado neste ambiente:** a construção da imagem Docker (`docker build`) — o ambiente
> de desenvolvimento não tem o serviço do Docker. O que foi validado: as migrações, a API e a
> suíte E2E num Postgres 16 real; `next build` + `next start`; backup e restauração de ponta a ponta.
> A primeira construção da imagem deve acontecer na homologação.

## 3. Passo a passo

1. **Banco:** crie um Postgres 15+ gerenciado (Supabase, RDS, Cloud SQL, Neon…). O usuário da
   conexão precisa ser **dono do banco** e ter `CREATEROLE` (as migrações criam o papel
   `app_user`, usado pelo RLS). Em provedores com usuário não superusuário, a migração `0061`
   concede `app_user` ao próprio dono — sem isso, o Postgres 16 recusa `SET ROLE app_user` e
   todas as requisições falham (defeito encontrado e corrigido neste bloco).
2. **Segredos:** `cp deploy/.env.production.example deploy/.env.production` e preencha; confira com
   `node scripts/ops/preflight.mjs deploy/.env.production --stage=producao`. Gere
   segredos com `openssl rand -base64 32` (chave de tokens) e `openssl rand -hex 32` (webhook).
   Guarde o arquivo fora do repositório (gerenciador de segredos do provedor, se houver).
3. **DNS:** aponte o domínio para o servidor (registros A/AAAA). Portas 80 e 443 abertas.
4. **Subir:**
   ```bash
   SEO_MASTER_DOMAIN=app.seudominio.com docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production up -d --build
   ```
   As migrações rodam na inicialização da API (idempotentes).
5. **Conferir:** `node scripts/ops/smoke.mjs https://app.seudominio.com --stage=producao`, ou à mão
   `curl https://app.seudominio.com/api/health` (processo vivo) e
   `curl https://app.seudominio.com/api/ready` (banco e armazenamento). Ambos devem responder 200.
6. **Proprietário:** crie a conta do proprietário pela tela de cadastro, confirme o e-mail e:
   ```bash
   docker compose -f deploy/docker-compose.prod.yml exec api pnpm --filter @seo-master/api account show proprietario@seudominio.com
   ```
   Copie o `id` para `PLATFORM_OWNER_USER_ID`, coloque o e-mail em `PLATFORM_ADMIN_EMAILS` e
   reinicie a API. A isenção só vale com **os dois** (id + e-mail de administrador) e é
   verificada no servidor — nada no navegador concede acesso.
7. **Integrações:** configure cada provedor (seção 5) e use *Admin → Integrações → Verificar*.
8. **Backups:** agende `scripts/ops/backup.sh` (ver `docs/OPERACAO.md`) e faça um teste de
   restauração antes de abrir para usuários.

## 4. Variáveis de ambiente

A lista completa, com validação, está em `apps/api/src/config.ts`; o modelo comentado em
`deploy/.env.production.example`. Regras aplicadas na inicialização em produção
(`NODE_ENV=production`):

- `AUTH_MODE=dev` é recusado (só `password`).
- `APP_PUBLIC_URL` precisa ser `https://` (cookies seguros).
- Telegram ativo exige `TELEGRAM_WEBHOOK_SECRET`.
- Sem `DATABASE_URL`, a API usa o banco embarcado (PGlite) — **recusado em produção** a menos
  que `EMBEDDED_DB_IN_PRODUCTION=allow` (instalação pessoal de um único usuário); a prontidão
  (`/api/ready`) informa qual banco está em uso.
- `TRUST_PROXY`: endereços do proxy reverso (padrão `loopback`). No compose, a rede Docker
  (`172.16.0.0/12`). Errado = IP do cliente incorreto nos limites antiabuso e na auditoria.

Variáveis da web: `API_ORIGIN` (onde a API responde, padrão `http://127.0.0.1:4000`) — **lida no
build**: o Next grava o destino do proxy `/api/*` no build, e mudar a variável só no `next start`
não tem efeito (verificado). O `Dockerfile` usa `--build-arg API_ORIGIN` com padrão `http://api:4000`; e
`SUPPORT_EMAIL` (canal de suporte exibido na central de ajuda; vazio = a página diz que o canal
ainda não foi definido).

## 5. Integrações externas

| Integração | Variáveis | Observação |
|---|---|---|
| Anthropic (Claude) | `ANTHROPIC_API_KEY`, `SEO_MASTER_AI_MODEL` | Agentes, Sigma, análises. |
| Google Gemini | `GEMINI_API_KEY` | Imagens (Visual Studio) e visão. |
| ElevenLabs | `ELEVENLABS_API_KEY` | Narração, Sentence Sync, transcrição da revisão. |
| Manus | `MANUS_API_KEY` | Tarefas longas, opcional. |
| YouTube Data API | `YOUTUBE_API_KEY` | SpySEO e Channel Architect (cota diária do Google). |
| YouTube Analytics (OAuth) | `GOOGLE_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY` | O app OAuth precisa de verificação do Google para escopos sensíveis antes do uso público. |
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_MODE=webhook`, `TELEGRAM_WEBHOOK_URL/SECRET` | Webhook só em 443/80/88/8443. |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Endpoint `https://…/api/plans/webhook/stripe` cadastrado no painel do Stripe. |
| SMTP | `SMTP_HOST/PORT/SECURE/USER/PASS`, `SMTP_FROM` | Verificação de e-mail e recuperação de senha. Sem SMTP em produção, ninguém recupera a senha. |
| ClamAV (opcional) | `CLAMAV_HOST/PORT` | Antivírus nos envios; sem ele, a verificação estrutural continua. |

Nenhuma dessas chaves foi testada com credenciais reais neste ambiente — o estado de cada uma
está em `docs/QA.md` (estágio de integrações) e no relatório do Bloco 34.

## 6. Atualizações

1. Faça um backup (`scripts/ops/backup.sh`).
2. `git pull` na versão aprovada e `docker compose … up -d --build`.
3. As migrações novas rodam na inicialização. Se a API não ficar pronta, veja os logs
   (`docker compose logs api`) e, se necessário, volte a imagem anterior e restaure o backup.
