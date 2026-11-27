# Idea Studio (Bloco 4)

Transforma uma ideia em briefing estruturado por meio de entrevista conversacional e o entrega ao Sigma Agent.

## Fluxo
1. **Ideia** — o usuário descreve a ideia (texto e/ou anexos). Cada mensagem é salva antes de chamar a IA.
2. **Entrevista** — a cada turno a IA devolve, em saída estruturada (Zod), `reply` (no máximo uma pergunta),
   `updates` (somente fatos novos) e `readyForBriefing`. Os fatos ficam em `ideas.facts`; o estado é reenviado
   a cada turno para a IA não repetir perguntas. Painel "Entrevista" mostra o que já se sabe.
3. **Briefing** — gerado automaticamente quando há o mínimo (ideia, objetivo, público, formato) e a IA considera
   suficiente, ou pelo botão "Gerar briefing agora". `reconcileBriefing` garante que todos os anexos, restrições,
   preferências e referências entram, mesmo que o modelo os omita.
4. **Revisão** — edição direta dos campos (autosave com controle de versão: edições sobre uma versão antiga
   são recusadas com 409, nunca sobrescrevem a revisão da IA) ou pedidos de ajuste pelo chat (nova versão).
5. **Confirmação** → **Enviar para Sigma Agent**: numa única transação cria `projects`, grava o pacote imutável
   `project_contexts` (`SigmaHandoffV1`) e o evento `sigma.project_handoff.created` no outbox `domain_events`.

## Pacote entregue ao Sigma (`SigmaHandoffV1`)
briefing confirmado · transcrição completa (com ids de anexos) · fatos estruturados · anexos (metadados,
chave de armazenamento e texto extraído) · requisitos, restrições e preferências · instruções de planejamento.
O Sigma (bloco futuro) consome o evento e lê o pacote por `GET /api/projects/:id/context`.

## Histórico
Listar, continuar, editar briefing antigo (gera nova versão e exige nova confirmação), duplicar (copia conversa
e histórico de versões, sem os eventos de envio), excluir (lógica) e criar novo projeto a partir de ideia antiga.

## API (`/api`)
| Método | Rota | Uso |
|---|---|---|
| GET/POST | `/ideas` | listar / criar (com primeiro texto e anexos) |
| GET/DELETE | `/ideas/:id` | detalhe / excluir |
| POST | `/ideas/:id/messages` | enviar mensagem (entrevista ou revisão) |
| POST | `/ideas/:id/retry` | gerar a resposta pendente após falha |
| POST/PUT | `/ideas/:id/briefing` | gerar agora / editar (`{data, baseVersion}`) |
| POST | `/ideas/:id/briefing/confirm` | confirmar |
| POST | `/ideas/:id/sigma` | enviar ao Sigma (cria projeto) |
| POST | `/ideas/:id/duplicate` | duplicar |
| GET | `/projects/:id/context` | pacote entregue ao Sigma |
| POST | `/files` | upload de anexo (multipart; tipo verificado pelo conteúdo) |

## IA
`@seo-master/ai` → `AnthropicProvider` (`claude-opus-5-5`, saídas estruturadas, fallback de servidor em recusa).
Esforço `low` nos turnos de entrevista, `medium` no briefing e revisões. Consumo registrado em `usage_events`.
Sem `ANTHROPIC_API_KEY`, a API responde 503 `ai_unavailable` e as mensagens continuam salvas para "Tentar novamente".

## Testes
- `packages/db`: isolamento RLS entre usuários/workspaces.
- `modules/ideas`: fluxo completo até o Sigma com provedor de teste, isolamento, falha de IA e retomada, duplicar/excluir.
- `apps/api`: HTTP, upload, isolamento por cookie, tipos de arquivo falsificados, IA ausente.
- E2E de interface: `apps/api/test/e2e-server.ts` (IA de teste roteirizada) + Playwright.
