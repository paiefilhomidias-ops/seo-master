# Operação e monitoramento (Bloco 34)

Procedimentos para manter o SEO Master no ar depois da publicação. Complementa
`docs/IMPLANTACAO.md` (como subir) e `docs/LANCAMENTO.md` (quando subir).

## 1. Saúde e prontidão

| Endpoint | Sem login | Responde | Use para |
|---|---|---|---|
| `GET /api/health` | sim | `200 {"status":"ok"}` enquanto o processo estiver vivo | reinício automático (healthcheck do contêiner) |
| `GET /api/ready` | sim | `200` quando o banco responde e o diretório de dados aceita escrita; `503` com a parte que falhou | balanceador, monitor externo de disponibilidade |

As respostas não trazem versões, caminhos nem dados de usuários. Detalhes internos (pool de
conexões, consultas lentas, filas) ficam em *Admin → Desempenho*, só para administradores.

**Monitor externo recomendado:** um serviço de uptime (qualquer um) consultando `/api/ready`
a cada 1–5 min, com alerta por e-mail/telefone do responsável. Não há monitor externo
configurado hoje — é uma pendência de publicação.

## 2. Onde olhar

| Sinal | Onde |
|---|---|
| Erros e requisições lentas | logs JSON da API (`docker compose logs api`), *Admin → Logs* e *Admin → Desempenho* |
| Consultas lentas e pool do banco | *Admin → Desempenho* (limiar `SLOW_QUERY_MS`) |
| Integrações (chaves, falhas, circuito aberto) | *Admin → Integrações* e monitor do Agent Core |
| Cobrança (pagamentos recusados, webhooks) | *Admin → Financeiro*; painel do Stripe |
| Segurança (logins falhos, contas pausadas por varredura, aprovações) | *Admin → Logs* (auditoria imutável) e *Minha conta → Atividade* |
| Custos de provedores | *Admin → Financeiro* (custo real registrado por chamada, inclusive do proprietário) |
| Acesso HTTP | logs JSON do Caddy |

## 3. Cópias de segurança

O banco gerenciado normalmente tem backup próprio (ponto no tempo). Ele **não** cobre o volume
de arquivos (`/data`). Por isso há um script que copia os dois juntos, de forma consistente:

```bash
DATABASE_URL=postgres://… DATA_DIR=/data BACKUP_DIR=/backups KEEP=14 scripts/ops/backup.sh
```

- Banco: `pg_dump` em formato custom, **com** os privilégios (as permissões do papel `app_user`
  fazem parte do RLS — um dump sem elas restaura um banco que recusa todos os usuários).
- Arquivos: `tar` do `DATA_DIR` (sem temporários e sem o banco embarcado).
- `SHA256SUMS` de tudo, conferência do dump com `pg_restore --list` e retenção das últimas `KEEP`.
- Agende diariamente (cron do servidor) e **copie `BACKUP_DIR` para outro lugar** (outro
  provedor ou região). Backup no mesmo disco não é backup.

No banco embarcado (instalação pessoal), use *Admin → Recuperação* (cópia `.tar.gz` do banco).

## 4. Restauração

```bash
DATABASE_URL=postgres://…/banco_vazio DATA_DIR=/data_vazio scripts/ops/restore.sh /backups/2026-12-15T03-00-00
```

O script confere as somas, **recusa** banco ou diretório que não estejam vazios (nada é
sobrescrito), recria o papel `app_user` se faltar, restaura e confere as permissões.
Validado neste bloco num Postgres 16: 176 tabelas, 536 permissões do `app_user`, 61 migrações
e os arquivos restaurados; segunda restauração no mesmo banco recusada.

**Teste de restauração:** uma vez por mês, restaure a cópia mais recente num banco separado e
suba uma API apontando para ele. Backup nunca restaurado é hipótese.

## 5. Incidentes

1. **Detectar:** alerta do monitor, erro relatado, *Admin → Logs*.
2. **Registrar:** falhas críticas detectadas pela plataforma já viram incidentes em *Admin → Logs*
   (com horário). Incidentes externos (relatados por usuários, provedor fora do ar) ficam no
   registro do responsável — a plataforma ainda não tem abertura manual de incidente.
3. **Conter:** desativar a integração com problema (*Admin → Integrações*), pausar uma conta
   abusiva (*Admin → Usuários*), ou colocar a API em manutenção (parar o serviço `web`).
4. **Corrigir e verificar:** `/api/ready`, a suíte de QA (`pnpm qa`) contra a homologação.
5. **Encerrar:** resolver o incidente em *Admin → Logs* com a causa e a ação tomada. Se houve dado pessoal exposto, avaliar a
   comunicação à ANPD e aos titulares (LGPD, art. 48) — decisão do controlador.

Revogar todas as sessões de uma conta comprometida:
```bash
pnpm --filter @seo-master/api account revoke-sessions usuario@exemplo.com
```

## 6. Rotinas automáticas (dentro da API)

| Rotina | Frequência | O que faz |
|---|---|---|
| Retenção | 6 h | Lixeira (30 dias), exportações (48 h), atividade (180 dias), aprovações (1 ano); registros fiscais mantidos 5 anos |
| Manutenção de cobrança | 10 min | Renovação, expiração de lotes de créditos, liberação de reservas órfãs |
| Verificação de integrações | periódica | Atualiza o estado em *Admin → Integrações* |

Se a API ficar parada, as rotinas retomam na próxima inicialização (são idempotentes).

## 7. Manutenção

- **Dependências:** `pnpm audit --prod` faz parte do estágio de segurança do QA. Atualize em
  homologação, rode `pnpm qa` completo e só então publique.
- **Segredos:** troque `TOKEN_ENCRYPTION_KEY` só com plano de recriptografia (tokens OAuth
  existentes deixam de abrir); os demais segredos podem ser trocados com reinício.
- **Disco:** acompanhe o uso de `/data` (*Admin → Visão geral* mostra o armazenamento por conta).
- **Banco:** `DB_POOL_MAX` (padrão 10) deve ficar abaixo do limite de conexões do plano do Postgres.
