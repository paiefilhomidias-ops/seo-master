# Admin Panel (`modules/admin`, rota `/admin`)

Painel da administração da plataforma. A autorização é verificada no servidor em todas as rotas. A interface só esconde o que o servidor já recusaria.

## Peças

| Parte | Onde | Papel |
|---|---|---|
| Serviço | `modules/admin/src/service.ts` (`AdminService`) | Visões e ações das 9 seções, cada uma com permissão |
| Rotas | `modules/admin/src/routes.ts` | `/api/admin/*`. Erros 403 viram eventos de segurança; uma mudança crítica sem `confirm` devolve 428 com a lista do que muda |
| Política | `modules/admin/src/policy.ts` (`PlatformPolicy`) | Checada a cada requisição: conta suspensa, manutenção, módulo desativado, agente desativado, limite de envio |
| Auditoria | `modules/admin/src/audit.ts` (`AdminAuditLog`) | Só inclusão, encadeada por SHA-256, com verificação da cadeia |
| Incidentes e segurança | `incidents.ts`, `SecurityLog` | Agrupa a mesma falha, avisa os administradores e gera alerta quando há muitos acessos negados |
| Configurações | `settings.ts` (`SettingsService`) | Configuração global com versões imutáveis, reversão e lista de mudanças críticas |
| Integrações | `integrations.ts` + `apps/api/src/integration-probes.ts` | Verificação real e leve em cada API oficial, último uso, erros e disjuntor |
| Recuperação | `recovery.ts` (`Recovery`) | Recuperação após queda ou falha crítica e cópias de segurança do banco |
| Interface | `modules/admin/src/ui` (`AdminHome`) | 9 seções filtradas pelas permissões do nível |
| Promoção | `apps/api/src/admin-grant.ts` | `pnpm --filter @seo-master/api admin:grant <e-mail> <admin\|operator\|analyst>`, só pela linha de comando do servidor |

## Níveis de permissão

| Nível | Origem | Permissões |
|---|---|---|
| Proprietário (`owner`) | `PLATFORM_ADMIN_EMAILS`, variável do servidor | Todas, incluindo gerenciar administradores e baixar cópias do banco |
| Administrador (`admin`) | Linha de comando | Todas, exceto gerenciar administradores |
| Operador (`operator`) | Linha de comando | Usuários (ver e suspender), agentes, integrações, segurança e recuperação |
| Analista (`analyst`) | Linha de comando | Nenhuma por padrão; o proprietário marca as permissões uma a uma |

As permissões são: financeiro, campanhas, concorrentes, decisões, cobrança, usuários, gerenciar usuários, agentes, integrações, segurança, configurações e recuperação.

- **A interface não tem botão para tornar uma conta comum administradora.** O proprietário só altera o nível ou remove o acesso de quem já é administrador, e cada mudança vai para a auditoria com o antes e o depois.
- Ninguém age sobre si mesmo nem sobre um nível igual ou superior ao seu. O proprietário não pode ser suspenso.
- **Proprietário isento de cobrança:** a isenção é decidida no backend. Exige `PLATFORM_OWNER_USER_ID` e um registro de dono vindo do ambiente (`app.billing_exempt`). Planos, créditos e limites não restringem o proprietário, nem a desativação de agentes. Os custos reais continuam registrados.

## Seções

1. **Visão geral.** Usuários (total, ativos, novos, suspensos), uso, execuções e falhas, receita confirmada pelo Stripe, custo estimado, incidentes, integrações e tempo no ar. Receita e custos só aparecem com a permissão financeira (o servidor devolve `null` sem ela).
2. **Usuários.** Busca, filtros e paginação. O detalhe mostra só contagens (projetos, tarefas, arquivos, agentes, execuções e créditos), nunca o conteúdo, e cada consulta é auditada como `user.view`. Suspender e reativar exigem motivo e confirmação. A conta suspensa é bloqueada em toda a API, no bot do Telegram e na automação desktop. Também ficam aqui os níveis administrativos.
3. **Planos e assinaturas.** Assinaturas e pagamentos reais vindos do webhook do Stripe. A administração dos planos fica em `/cobranca`.
4. **Financeiro e custos.** Quatro blocos separados que nunca são somados entre si:
   - receita confirmada;
   - créditos consumidos;
   - custo estimado por provedor, projeto e agente;
   - custo confirmado por fatura.
   O custo estimado é sempre rotulado como estimado.
5. **Agentes e equipes.** Modelo, ferramentas, integrações, uso, falhas e custo estimado. Ativar ou desativar um agente usa confirmação; o Sigma não pode ser desativado. Mostra o histórico de execuções dos agentes oficiais. Agentes personalizados aparecem só em totais, por privacidade. Também mostra equipes, workflows e as dependências entre agentes.
6. **Integrações.** Claude, Gemini, ElevenLabs, YouTube Data, YouTube Analytics, Telegram, Stripe e armazenamento. A credencial aparece só como `••••` e os 4 últimos caracteres. A verificação manual ou periódica gera um incidente quando falha. A Manus aparece como **não integrada**: nada é chamado nem simulado.
7. **Marketing AI.** Só indicadores agregados, de acordo com o nível. Não consulta conversas, arquivos ou projetos dos usuários. Há um link para `/marketing`.
8. **Logs e segurança.**
   - Incidentes, com resolução registrada.
   - Auditoria unificada (Admin Panel, cobrança e Marketing AI) com filtros, antes e depois, e verificação da cadeia.
   - Eventos de segurança: acessos administrativos negados, acessos de contas suspensas, suspensões e reativações.
   - Recuperação e cópias de segurança.
9. **Configurações.** Identidade (nome e descrição), manutenção, módulos, agentes, limite de envio, cópias automáticas, notificações, exigência de motivo e intervalo de verificação das integrações. Cada alteração vira uma versão. As mudanças críticas listam o que vai mudar e pedem confirmação e motivo. Qualquer versão pode ser revertida.

## Proteções

- Toda rota passa por `admins.require(userId, permissão)`. Sem a permissão, a resposta é 403 e um evento de segurança é registrado; muitas tentativas em 1 hora geram um alerta.
- **Logs protegidos:**
  - `admin_audit`, `security_events` e `recovery_runs` só aceitam inclusão: há um gatilho contra `UPDATE`, `DELETE` e `TRUNCATE`.
  - O papel `app_user` não tem acesso a essas tabelas.
  - A auditoria do Admin Panel é encadeada por hash: alterar uma linha quebra a verificação.
- **Sem segredos em texto aberto:** antes de gravar, `sanitize.ts` remove chaves de API, tokens, senhas e cabeçalhos de autorização dos detalhes, erros e valores de antes e depois.
- **Privacidade:** nenhuma visão administrativa lê mensagens, arquivos ou conteúdo de projetos. Contas são identificadas por nome, e-mail e ID; IPs ficam só como hash.

## Recuperação após falhas críticas

- **Na inicialização:** a recuperação sempre roda e registra a execução. O arquivo `DATA_DIR/.running` indica que o último encerramento não foi limpo.
- **Periodicamente:** roda a cada 15 minutos e só fica registrada quando encontra algo.
- **Manualmente:** o botão "Executar recuperação agora".
- **Etapas:**
  - conexão com o banco;
  - execuções de agentes presas são encerradas como falha "interrompida", e suas reservas de créditos são devolvidas;
  - reservas vencidas são liberadas;
  - a cadeia da auditoria é verificada;
  - o disco é conferido (mínimo de 512 MB livres) com gravação e leitura de teste;
  - as configurações são recarregadas.
  - Os módulos que retomam filas na inicialização informam o que retomaram.
- **Falhas fatais:** `unhandledRejection` e `uncaughtException` viram um incidente crítico antes de o processo encerrar. Respostas 5xx viram incidentes. Os administradores recebem notificações dos incidentes críticos.
- **Cópias de segurança** do banco embarcado (PGlite, `dumpDataDir` em gzip):
  - **Criação:** automáticas conforme o intervalo configurado, ou manuais.
  - **Armazenamento:** ficam em `DATA_DIR/backups` com SHA-256, e as mais antigas são removidas conforme o limite.
  - **Download:** só o proprietário pode baixar; o hash é conferido.
  - **Restauração:** defina `DB_RESTORE_FILE=<arquivo>` com a pasta do banco vazia e inicie o servidor. O servidor recusa uma pasta não vazia.
  - **Postgres externo:** use as ferramentas do provedor, como o PITR do Supabase. O painel informa isso.

## Banco

- Migrações `0046_admin_panel.sql` e `0047_admin_panel_security.sql`.
- Tabelas: `admin_audit`, `security_events`, `platform_incidents`, `platform_settings`, `platform_settings_versions`, `integration_checks`, `recovery_runs` e `platform_backups`.
- Colunas novas em `users`: `last_seen_at`, `suspended_at`, `suspended_reason` e `suspended_by`.

## Testes

- `modules/admin/test/admin.test.ts`: 12 testes, sobre níveis, promoção só pelo servidor, auditoria imutável com detecção de adulteração, limpeza de segredos, privacidade, suspensão, configurações, política, isenção do proprietário, recuperação com restauração real, integrações, incidentes e financeiro.
- `e2e/admin.cjs`: as 9 seções, com as verificações no servidor (403, 503 de manutenção, módulo e agente desativados, conta suspensa e download da cópia).
