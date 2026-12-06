# Segurança, privacidade e permissões (Bloco 28)

Todos os controles valem **no servidor**. A interface só conduz o usuário: esconder um botão nunca é a proteção.
Código: `modules/security` (serviços, rotas e telas), `apps/api/src/{app,auth,sensitive,account}.ts`.

## 1. Autenticação (própria da API)

| Item | Como funciona |
|---|---|
| Modo | `AUTH_MODE=password` (padrão). `AUTH_MODE=dev` (usuários de demonstração) é **recusado em produção**. |
| Senha | scrypt (N=2^16, r=8, p=1, sal de 16 bytes), formato autodescritivo para subir parâmetros. Mínimo de 10 caracteres, máximo de 128; recusa senhas comuns e senhas com o e-mail ou o nome. |
| Sessão | Cookie `sm_session` **HttpOnly**, `SameSite=Lax`, `Secure` em produção. O banco guarda só o **SHA-256** do token. Expira após **7 dias sem uso** ou **30 dias** no total. |
| Logout | Revoga a sessão no banco e apaga o cookie. |
| Outras sessões | Minha conta → Segurança: lista (navegador e IP mascarado), encerrar uma, encerrar as outras (com aprovação). |
| Troca de senha | Exige a senha atual; encerra as outras sessões e avisa (notificação e e-mail). |
| Recuperação | Link de uso único válido por **1 hora** (token guardado como hash); resposta igual exista ou não a conta; ao redefinir, **todas** as sessões são encerradas. |
| Verificação de e-mail | Link de uso único válido por **24 horas**; reenviável (limitado). |
| Exclusão da conta | Senha + frase "EXCLUIR MINHA CONTA" (ver Privacidade). |
| E-mail | SMTP genérico (`SMTP_*`). Sem configuração, recuperação e verificação aparecem como **indisponíveis** (nada é simulado). |

## 2. Perfis e autorização

| Perfil | Onde é decidido | Alcance |
|---|---|---|
| Proprietário | Backend: `PLATFORM_OWNER_USER_ID` ou e-mail em `PLATFORM_ADMIN_EMAILS` **com e-mail confirmado** (no modo senha) e conta não excluída | Ilimitado; nunca limitado por planos/créditos. Custos dos provedores continuam registrados. Não pode excluir a própria conta pela interface. |
| Administrador secundário | Concedido só pela linha de comando (`admin:grant`) | Apenas as permissões concedidas (12 permissões do Admin Panel). |
| Usuário comum | Sessão | Somente os próprios dados (RLS por workspace + checagens no serviço). |
| Agente de IA | Agent Core | Somente ferramentas e dados autorizados para o agente; negações viram evento de segurança `agent_denied`. |

A identificação do proprietário **não** confia em nada que venha do navegador. Registrar uma conta com o e-mail do dono
não dá acesso: o e-mail precisa ser confirmado pelo link (teste `owner verification`).

## 3. Isolamento entre usuários

- Row-Level Security do Postgres em todas as tabelas de dados (`withUser`), papel `app_user` sem privilégios administrativos.
- Recursos de outro usuário respondem **404** (não revelam existência).
- **Conversas** privadas por padrão (`visibility = private`); o criador pode compartilhar com o workspace. Leituras por
  outra pessoa ficam registradas (`conversation_access_log`, visível ao criador).
- Exportações de dados só podem ser baixadas pelo titular.

## 4. Operações sensíveis com aprovação

`apps/api/src/sensitive.ts` lista as rotas protegidas (excluir projeto, excluir arquivo, excluir conversa, desconectar
YouTube Analytics, desvincular Telegram, remover dispositivo, encerrar outras sessões, exportar dados, alterar/remover
administrador). Fluxo:

1. A primeira chamada responde **428 `approval_required`** com a descrição feita **pelo servidor** (o que será feito, sobre qual item).
2. O usuário confirma (com senha quando exigido) em `POST /api/security/approvals/:id/confirm`.
3. A mesma requisição é repetida com `x-approval-id`. A aprovação é **de uso único**, do mesmo usuário, mesma ação e mesmo
   alvo, vale **15 minutos**, e o resultado (executada/falhou) fica registrado.

O componente `ApprovalGate` faz isso para todo o app sem alterar os módulos. Cancelar registra a recusa e nada é executado.

## 5. Proteções

| Ameaça | Proteção |
|---|---|
| Força bruta | 5 tentativas por conta / 30 por IP em 15 min → bloqueio **temporário** de 15 min; limite de 60 req/min por IP nas rotas de autenticação. Nunca há bloqueio permanente automático. |
| CSRF | Cookie SameSite=Lax + checagem de `Origin`/`Sec-Fetch-Site` em todo método de escrita (`WEB_ORIGINS`). Exceções: chamadas com token Bearer (dispositivos) e o pareamento por código de uso único (`/api/automation/pair`), que não usam cookie. |
| XSS | React sem HTML bruto vindo do usuário; CSP, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, COOP; cookie de sessão inacessível a scripts. |
| Injeção | Drizzle com parâmetros; validação Zod em toda entrada; identificadores dinâmicos validados por expressão. |
| Abuso | 600 req/min por usuário, 150 escritas/min; 40 respostas 403/404 em 5 min → pausa de **5 min** (429 com `Retry-After`) e evento de segurança. |
| Execução duplicada | Aprovações de uso único com reivindicação atômica; idempotência já existente no Agent Core e nos webhooks. |
| Redirecionamento aberto | `next` do login aceita só caminhos internos. |
| Conteúdo externo | Tratado como dado não confiável pelos agentes (Agent Core); agentes não ampliam as próprias permissões. |

## 6. Arquivos

Validação de tipo e tamanho por módulo, acesso por URL da API autenticada (sem URLs públicas), conteúdo servido só para
imagens visualizáveis, exclusão vai para a lixeira e o conteúdo é **apagado do disco após 30 dias** (`files.purged_at`).
Exportações de dados expiram em 48 horas e são removidas.

## 7. Segredos

Nenhum segredo no frontend nem em logs: o registro de segurança e a auditoria removem campos sensíveis; a exportação de
dados descarta colunas de senha/token/chave. Escopos OAuth do Google são verificados na conexão (Bloco 19). Só APIs
oficiais dos provedores.

## 8. Privacidade (LGPD) — Minha conta → Dados e privacidade

- **Exportar**: JSON compactado com os dados do titular (no máximo 1 pendente e 3 por dia), com aprovação por senha.
- **Excluir conta**: apaga workspaces onde é o único membro (projetos, conversas, arquivos, canais, tarefas, integrações),
  encerra sessões, apaga credenciais e anonimiza o cadastro. Mantém **registros fiscais de pagamentos por 5 anos**
  (`retained_records`) e logs de segurança sem conteúdo. Recusada se houver assinatura paga ativa (cancele antes) ou
  se for o proprietário.
- **Retenção**: tabela exibida na tela; o servidor limpa a cada 6 horas (sessões, links, limites, atividade 180 dias,
  aprovações 1 ano, exportações 48 h, registros fiscais vencidos, arquivos na lixeira há 30 dias).

## 9. Logs de segurança

`security_events` (Admin Panel → Logs e segurança, só para administradores com a permissão) e `account_activity`
(cada usuário vê só a própria). Sem senhas, tokens ou conteúdo; IP guardado como hash com sal.

## 10. Produção

- `NODE_ENV=production` exige `APP_PUBLIC_URL` com **https**, ativa cookie `Secure`, HSTS e CSP; `AUTH_MODE=dev` é recusado.
- `TRUST_PROXY` (padrão `loopback`) define em quais proxies confiar para o IP real.
- Comandos de suporte (sem rota HTTP): `pnpm --filter @seo-master/api account verify-email <e-mail>` e
  `... account revoke-sessions <e-mail>`.

## 11. Testes

- `modules/security/test/security.test.ts` (18): senhas, sessões, limites, aprovações, privacidade, exportação/exclusão.
- `apps/api/test/security.test.ts` (10, modo senha com usuários reais): autenticação, CSRF, bloqueio, recuperação e
  verificação, sessões, **isolamento entre usuários**, pausa por varredura, verificação do proprietário,
  exportação/exclusão, visibilidade das conversas.
- `e2e/security.cjs` (navegador, `AUTH_MODE=password`): cadastro, verificação, CSRF, isolamento, aprovação com senha,
  Minha conta, logout/login, recuperação, exportação e exclusão.
