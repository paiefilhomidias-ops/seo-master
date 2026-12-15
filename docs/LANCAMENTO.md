# Plano de lançamento (Bloco 34)

**A decisão de publicar pertence exclusivamente ao proprietário.** Nada neste repositório
publica a plataforma automaticamente: não há pipeline de implantação contínua, e o CI só roda
testes. Este documento lista as etapas e o que precisa estar verdadeiro em cada uma.

## Etapas

| # | Etapa | Onde | Sai quando |
|---|---|---|---|
| 1 | Desenvolvimento | máquina do desenvolvedor / CI | `pnpm qa` aprovado no CI (todos os estágios) |
| 2 | Homologação (roteiro em `docs/HOMOLOGACAO.md`) | servidor de homologação com Postgres gerenciado e **chaves reais em modo de teste** (Stripe test, bot de Telegram de teste, app OAuth em modo de teste) | todas as integrações verificadas em *Admin → Integrações*; `pnpm qa:integrations` sem pendências que bloqueiem; imagem Docker construída e rodando; backup e restauração testados nesse servidor |
| 3 | Validação | homologação, com o proprietário e poucos usuários convidados | os fluxos prioritários (abaixo) executados por pessoas, sem erro bloqueante; custos reais por operação conferidos em *Admin → Financeiro* |
| 4 | Aprovação | proprietário | itens da lista "Antes de publicar" assinados pelo proprietário (preços, termos, privacidade, suporte) |
| 5 | Publicação | produção | só depois da aprovação escrita; mesma imagem aprovada na homologação |
| 6 | Monitoramento | produção | primeiras 72 h com acompanhamento ativo (seção abaixo) |

## Fluxos prioritários para validação humana (etapa 3)

1. Idea Studio → briefing → Sigma → agentes executam o plano.
2. Script Agent → VoiceScript → Voiceover Studio (narração ElevenLabs real).
3. Voiceover → Sentence Sync → Voiceover Review (correção frase a frase).
4. Agent Studio → Agent Core → Canvas (agente criado aparece e roda no quadro).
5. Projects & AI Workspace → conversas com agentes, arquivos e tarefas no mesmo projeto.
6. SpySEO → análise de canal real → relatório.
7. YouTube Analytics → conectar canal próprio (OAuth real) → dashboards.
8. Knowledge Studio → biblioteca → agente autorizado consulta com citação; agente não autorizado não vê.
9. SEO Master Workspace → tarefas distribuídas pelo Sigma → calendário e projetos.
10. Telegram → vincular conta → conversar com agente e receber aviso de projeto autorizado.
11. Compra de créditos e assinatura (Stripe test), renovação, cancelamento ao fim do período.
12. Proprietário: uso sem consumo de créditos e custo real registrado.

Todos esses fluxos têm testes automáticos com provedores simulados (ver `docs/QA.md`); a
validação humana com chaves reais é o que falta e não pode ser substituída pelos testes.

## Antes de publicar (aprovação do proprietário)

- [ ] **Preços** de planos e pacotes cadastrados em *Admin → Planos* (nenhum preço está publicado hoje).
- [ ] **Termos de uso** revisados por profissional jurídico — `/termos` é rascunho técnico.
- [ ] **Política de privacidade** revisada — controlador, encarregado (DPO), suboperadores e países, bases legais, canal de solicitações — `/privacidade` é rascunho técnico.
- [ ] **Política de reembolso/cancelamento** definida (o sistema cancela ao fim do período; reembolso é decisão comercial).
- [ ] **Canal de suporte** definido (`SUPPORT_EMAIL`).
- [ ] **Domínio, HTTPS e e-mail transacional** (SMTP com SPF/DKIM) funcionando.
- [ ] **App OAuth do Google** verificado para os escopos do YouTube Analytics (exigência do Google para uso público).
- [ ] **Stripe em modo live** com webhook cadastrado e teste de compra real de baixo valor.
- [ ] **Backups agendados** e copiados para fora do servidor; uma restauração testada.
- [ ] **Monitor externo** de `/api/ready` com alerta para o responsável.
- [ ] **Limites de gasto** configurados nos provedores de IA (Anthropic, Gemini, ElevenLabs) — o crédito interno não limita o custo do proprietário.
- [ ] Remover os rótulos "Rascunho" das páginas legais somente após a revisão.

## Primeiras 72 horas

- Conferir `/api/ready`, *Admin → Desempenho* (requisições e consultas lentas) e
  *Admin → Logs* duas vezes ao dia.
- Conferir *Admin → Financeiro*: custo real dos provedores × créditos consumidos (margem).
- Conferir cotas: YouTube Data API (10.000 unidades/dia por padrão), limites da Anthropic e ElevenLabs.
- Ter um backup feito imediatamente antes da publicação e o procedimento de volta pronto
  (imagem anterior + `restore.sh`), ver `docs/OPERACAO.md`.
