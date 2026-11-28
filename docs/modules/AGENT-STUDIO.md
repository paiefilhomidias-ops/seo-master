# AI Agent Studio (Bloco 7)

Criação, configuração, teste e gerenciamento de agentes próprios — com execução real na infraestrutura
central (diretório de agentes → Sigma, Meus Agentes, conversas e workflows).

## Formas de criação
| Modo | Como funciona |
|---|---|
| Criador simplificado | Entrevista conversacional (uma pergunta por vez) cobre função, especialidade, tarefas, personalidade, ferramentas e limitações; a IA gera a configuração completa. O código corrige o que não é permitido (modelos/ferramentas indisponíveis, arquivos). |
| Configuração avançada | Editor com abas: Identidade, Instruções, Modelo, Ferramentas, Memória, Autonomia, Avatar, Testes, Versões, Projetos. |
| Workflows visuais | Construtor (React Flow) com etapas Entrada, Agente, Condição (sim/não), Saída; conexões, ramificações, dependências, entradas `{{entrada.campo}}` e critérios de conclusão. **Executável**: motor próprio com grafo congelado por execução. |
| Importar | Arquivo `.agent.json` exportado (formato `seo-master.agent`). |

## Configuração (`CustomAgentConfig`)
identidade (nome, papel, descrição, especialidade, categoria, personalidade, tom, estilo de escrita, raciocínio,
comportamentos desejados/proibidos) · instruções (principais, objetivos, responsabilidades, procedimentos, regras,
restrições, critérios de qualidade, exemplos entrada/saída, orientações) · modelo (principal, alternativo, profundidade)
· ferramentas · memória · autonomia · limites (créditos por execução e por dia) · colaboração (Sigma, workflows) · avatar.

`compileInstructions` transforma a configuração no prompt de sistema **real** usado em tarefas do Sigma, conversas,
testes e workflows (visível no editor em "Ver o prompt final"). "Melhorar com IA" propõe uma versão revisada; o
usuário aplica ao rascunho.

## Modelos
Catálogo em `packages/ai/src/models.ts`: Claude Opus 5.5, Sonnet 5.5 e Haiku 5.5 (disponíveis com chave Anthropic),
Gemini (listado como **não integrado** — não pode ser selecionado). Cada agente tem modelo principal e alternativo
(usado em falhas técnicas). Créditos calculados pelo preço do modelo efetivamente usado. Novo provedor = adaptador
`AIProvider` + entrada no catálogo.

## Ferramentas e permissões (`packages/agents/src/tools.ts`)
| Ferramenta | Status | Libera |
|---|---|---|
| Acesso a projetos | disponível | briefing, resultados aprovados de dependências |
| Leitura de arquivos | disponível | arquivos de projeto + conhecimento próprio do agente |
| Conhecimento interno | disponível | conhecimento compartilhado, diretivas do projeto |
| Pesquisa na internet | disponível | busca/leitura web real com fontes verificadas |
| Workflows / colaboração | disponível | ser etapa de workflow; receber resultados de outros agentes |
| Imagens, áudio, APIs | planejada | não pode ser habilitada |

A memória configurada restringe ainda mais os escopos (ex.: sem "conhecimento do projeto" o agente não recebe briefing).

## Memória e conhecimento
Memória individual (lições; listável e removível), conhecimento compartilhado, conhecimento do projeto, arquivos de
projeto, histórico de conversa, arquivos de conhecimento do agente (texto). Bibliotecas do SEO Knowledge Studio:
preparado (`knowledgeLibraryIds`), bloqueado até o módulo existir. Tudo isolado por workspace (RLS + verificação de
arquivos).

## Autonomia e limites
Assistido (aprovação a cada execução: tarefas do Sigma e etapas de workflow), semiautônomo (ações importantes/externas
pedem aprovação), autônomo dentro de limites. No Sigma vale a regra mais restritiva entre projeto e agente. Limite por
execução vira teto de tokens; limite diário bloqueia novas execuções (tarefa → decisão do usuário).

## AI Profile Creator
Gera avatares **vetoriais** com IA (Claude produz SVG) conforme estilo, aparência, iluminação, cores e fundo; editar,
regenerar, enviar imagem própria; pré-visualização antes de salvar. Todo SVG passa por sanitizador de lista de
permissões (`modules/agents/src/svg.ts`: sem scripts, eventos, referências externas) e é servido com CSP restritiva.
Geração fotorrealista depende de um provedor de imagens (interface preparada, provedor a integrar).

## Testes
Ambiente controlado (sem projeto real, sem ações externas): mensagem ou tarefa simulada, com contexto de exemplo e
opção de desligar ferramentas; usa o rascunho não salvo; avaliação automática (nota, cumprimento das instruções,
falhas, sugestões); créditos exibidos; histórico por versão.

## Gerenciamento
Salvar = nova versão imutável (com controle de concorrência); restaurar; duplicar; excluir (lógico: desativa,
preserva histórico); ativar/desativar (vira contratação própria → Meus Agentes e Sigma); exportar/importar;
categorias; configurações por projeto (somadas às globais); enviar para revisão do Marketplace (publicação só pela
revisão da plataforma — garantido por RLS).

## API
`/api/studio/models|tools|agents|agents/:id(+/duplicate|activate|restore|export|submit|improve|test|avatar|memory/:id|projects/:projectId)|interview|generate|import`
· `/api/workflows(/:id)(/runs)` · `/api/workflow-runs/:id(/approve|cancel)` · `/api/files/:id/content` (imagens).
