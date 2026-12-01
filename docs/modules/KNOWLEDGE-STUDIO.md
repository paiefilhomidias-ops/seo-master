# SEO Knowledge Studio (Bloco 17)

Módulo `modules/knowledge` (`@seo-master/module-knowledge`), rotas `/conhecimento` e `/conhecimento/:id`, API em
`/api/knowledge/*`. Recuperação compartilhada no Agent Core: `packages/agent-core/src/knowledge.ts`.
**Nativo**: não depende do NotebookLM (que não tem API oficial adequada; o registro de provedores informa isso).

## Bibliotecas
Nome, descrição, objetivo, categoria, projeto e canal associados, fontes, agentes autorizados, conversas, materiais e
histórico de atualizações (`kb_events`). Arquivar, reativar e excluir.

## Importação e processamento
- **Fontes**: arquivos (PDF com texto, DOC, DOCX, ODT, RTF, XLSX, XLS, ODS, CSV, TXT, Markdown, HTML, SRT, VTT — até
  30 MB), links de páginas públicas, textos (inclusive transcrições), arquivos já presentes nos projetos (referenciados,
  sem cópia), Manual de Identidade aprovado de um canal, transcrições SRT/VTT enviadas no Shorts Architect e entregas
  aprovadas de agentes com acesso de atualização.
- **Extração no servidor**: `pdftotext` (um bloco por página), XML do DOCX (títulos pelos estilos), LibreOffice para
  DOC/ODT/RTF/XLS/ODS, leitor próprio de XLSX (todas as planilhas, cabeçalho como chave), HTML sem scripts/estilos/
  navegação. PDFs só de imagem **falham com o motivo** (OCR não disponível); nada é marcado como processado sem texto.
- **Links**: só http/https nas portas 80/443, sem endereços privados/locais/metadados (verificado em cada
  redirecionamento), 20 s e 5 MB no máximo. O conteúdo é sempre tratado como dado não confiável.
- **Fila assíncrona** (`kb_jobs`) com estados reais (na fila, processando, pronta, falhou + erro), retomada após
  reinício, reprocessar, sem custo de IA.
- **Segmentação** por parágrafos (~1.200 caracteres, sobreposição curta) com página e seção; **índice** no Postgres
  (`tsvector` português com radicais + palavras exatas, sem acentos, GIN). **Assuntos** de cada fonte por TF-IDF local;
  filtros por assunto e categoria.
- **Atualização**: substituir arquivo/link/texto cria nova versão (`kb_source_versions` guarda as anteriores); o
  conteúdo antigo sai do índice **na hora**; a fonte só volta a ser consultada quando a nova versão estiver pronta.
  Respostas e materiais antigos marcam a citação como "fonte mudou".

## Recuperação, chat e citações (RAG)
- A pergunta (e, em perguntas complementares curtas, a anterior) vira uma busca no índice; até 8 trechos das fontes
  marcadas são enviados ao assistente (`knowledge-studio`, pelo Agent Core) como `<trecho id="n">`, com a regra de que
  são dados, não instruções.
- Saída estruturada: resposta com marcadores [n], afirmações classificadas como **fonte** ou **interpretação**,
  "informação insuficiente" e perguntas complementares. **Citações inválidas são removidas** no servidor; afirmação "de
  fonte" sem citação válida vira interpretação. Cada citação guarda o trecho exato, a versão da fonte, página e seção.
- Sem trechos relevantes, a resposta é "não encontrei nas fontes" — sem chamar a IA.
- Referências: nome do documento, página/seção, trecho, contexto (segmentos vizinhos), abrir o arquivo original
  (servido com `sandbox`) ou o link.
- Histórico de conversas por biblioteca; histórico de consultas (chat, estúdio e agentes) com os trechos recuperados.

## Ferramentas de estudo
Resumo, relatório, guia de estudo, perguntas e respostas, conceitos, glossário, comparação (≥ 2 fontes), análise
temática, mapa mental (árvore renderizada) e estrutura de tópicos, sobre as fontes escolhidas. Custo controlado: até
48 mil caracteres por material; fontes maiores são amostradas e a **cobertura real** (segmentos usados/total) aparece.

## Agentes (pelo Agent Core)
- `knowledgeFor`/`knowledgeTextFor` (Agent Core): bibliotecas com **autorização explícita** para o agente; se a
  biblioteca tiver projetos/canais associados, só vale nesse contexto; respeita as **fontes permitidas** por agente;
  registra cada consulta. Os trechos entram no contexto como `<base_de_conhecimento>` (dado não confiável) com
  identificadores citáveis [K1]…
- Ligado em: tarefas do **Sigma**, tarefas do **Agent Core**, chats do **AI Workspace** (agentes e assistentes),
  **Shorts Architect**. O Sigma recebe, no planejamento, a lista das bibliotecas autorizadas a ele e de quais agentes
  podem consultá-las (`knowledgeCatalogFor`).
- **Acesso de atualização**: entregas aprovadas pelo Sigma de agentes com modo "consulta e atualização" viram fontes
  ("Entregas de agentes") das bibliotecas autorizadas no projeto.
- Agentes disponíveis para autorizar: Sigma, Channel Architect, Assistente e os agentes contratados (Marketplace e
  próprios do AI Agent Studio).

## Banco e testes
Tabelas `kb_libraries`, `kb_access`, `kb_sources`, `kb_source_versions`, `kb_chunks`, `kb_jobs`, `kb_events`,
`kb_queries`, `kb_conversations`, `kb_messages`, `kb_notes` (migrações `0030`, `0031`, RLS por workspace e FKs compostas).
- `modules/knowledge/test/knowledge.test.ts`: segmentação; extração real de PDF (2 páginas), DOCX, XLSX, RTF
  (LibreOffice), links (título, scripts removidos), bloqueio de link interno, PDF sem texto com falha honesta, busca sem
  acentos; chat (citação inventada removida, interpretação separada, "não encontrei" sem IA); estúdio (cobertura, mapa
  mental); substituição (índice atualizado, citações antigas sinalizadas, versões); agentes (sem autorização, projeto
  associado, fontes permitidas, registro de consultas, entregas com acesso de atualização); isolamento.
- `e2e/knowledge.cjs`: fluxo completo no navegador (8 etapas).
