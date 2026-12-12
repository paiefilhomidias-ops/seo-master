# UX e navegação global (Bloco 31)

Camada de navegação comum a todos os módulos: barra lateral por categorias, cabeçalho global,
pesquisa global, central de notificações, trilhas (breadcrumbs), estados padronizados e
preferências por usuário salvas no servidor. Nada é simulado: todos os números, avisos e
resultados vêm do backend, com as mesmas permissões e o mesmo isolamento (RLS) dos módulos.

## Identidade visual

- Cinza escuro `#252525`, preto `#101010`, texto branco; vermelho `#D71920` só como destaque
  (página atual, contadores não lidos, foco, links de ação). Degradês: não usados nesta camada.
- Logo: triângulo vermelho apontando para a direita com triângulo branco menor dentro
  (`packages/ui/src/brand/Logo.tsx`). Slogan "Cresça o seu Império." no Dashboard.

## Estrutura da tela (`apps/web/app/(platform)/layout.tsx`)

```
PageMetaProvider
└─ ViewPreferences            aplica densidade e "reduzir animações" em <html>
└─ AppShell
   ├─ sidebar = PlatformSidebar
   ├─ header  = GlobalHeader
   └─ main#conteudo           (link "Pular para o conteúdo" no primeiro Tab)
```

### Barra lateral (`apps/web/components/PlatformSidebar.tsx`)
- Novo chat, **Favoritos**, **Projetos recentes** (4 mais recentes, com tarefas abertas),
  **Chats recentes** e os módulos por categoria (`navGroups` em `apps/web/lib/modules.ts`):
  Início · Criação · Agentes e IA · Crescimento · Operação · Administração.
- Categorias recolhíveis; o estado fica em `preferences.sidebar.collapsedGroups`. A categoria da
  página atual nunca fica recolhida. Recolher a barra inteira (ícones) continua no AppShell.
- Página atual: prefixo mais longo da rota (`moduleForPath`), com `aria-current="page"`.
- Avisos por módulo (dados reais): não lidas no SEO Master Workspace, aprovações pendentes em
  Automação, execuções de agentes, arquivos em processamento e fontes em indexação.
- Administração (Admin Panel, Marketing AI, Planos e cobrança) só aparece para
  administradores da plataforma (`session.platformAdmin`); as rotas da API continuam validando.
  Módulos desligados no Admin Panel (`platform.disabledModules`) somem da barra e da pesquisa.

### Cabeçalho (`apps/web/components/GlobalHeader.tsx`)
Título da página (ou trilha), estrela de favorito, pesquisa (Ctrl/⌘+K), indicador de atividades
em andamento, notificações, configurações e perfil (conta, preferências, planos, sair; créditos
ou "acesso ilimitado" para o proprietário). Atualiza o título da aba e registra o módulo como
recente.

### Trilhas
Qualquer tela pode informar título e trilha com `usePageMeta({ title, breadcrumbs })`
(`@seo-master/ui`). Em uso no espaço do projeto: **Projetos › Projeto › Área › Conversa · Agente**.

## Pesquisa global

- API: `GET /api/nav/search?q=&category=&sort=relevance|date&limit=`
  (`apps/api/src/navigation.ts`). Categorias: projetos, conversas, agentes, equipes, tarefas,
  arquivos, conhecimento, canais, vídeos e configurações.
- Cada fonte consulta o serviço do próprio módulo com a conta do usuário (mesmas permissões e
  RLS). Se uma fonte falha, ela entra em `unavailable` e as demais respondem normalmente.
- Relevância: título exato > começa com > palavra > contém > conteúdo, com bônus de recência;
  ignora acentos na pontuação.
- Interface: paleta (Ctrl+K; módulos, favoritos e recentes ao abrir; setas/Enter/Esc) e a página
  `/busca` (filtro por categoria com contagem, ordenação; "Avançada" mantém a busca detalhada do
  Workspace em `/busca?modo=avancada`).

## Notificações

- Categorias (`notificationCategory` em `packages/contracts/src/navigation.ts`): aprovações,
  execuções de agentes, tarefas e prazos, projetos, arquivos, integrações, relatórios, segurança e
  sistema. Aprovações e segurança são obrigatórias (não podem ser silenciadas).
- Eventos reais emitidos: tarefa concluída/atribuída/comentada, lembrete e prazo próximo, agente
  aguardando aprovação, erro de execução, atualização de projeto pelo Sigma, falha no
  processamento de arquivo (`file_failed`), integração do YouTube Analytics desconectada
  (`integration_disconnected`), relatório periódico do SpySEO disponível (`report_ready`).
- `insertNotification` respeita as categorias silenciadas pelo usuário antes de gravar.
- Central no cabeçalho: todas/não lidas, filtro por categoria, marcar uma ou todas como lidas,
  abrir o recurso relacionado, histórico completo (`/workspace?view=notificacoes`) e
  preferências (`/conta?aba=preferencias#notificacoes`).

## Atividades em andamento
`GET /api/nav/activities`: execuções do próprio usuário em fila, em execução ou aguardando
aprovação (agentes, automações, arquivos, indexação, visual, narração, Shorts, SpySEO,
Analytics). Atualiza a cada 5 s enquanto houver algo rodando; 30 s caso contrário.

## Dashboard (`/painel`)
`GET /api/nav/dashboard`: contagens (projetos, tarefas abertas e atrasadas, agentes, equipes,
arquivos, não lidas), projetos e conversas recentes, prazos dos próximos 7 dias e créditos (ou
ilimitado para o proprietário). Atalhos a partir de favoritos e recentes.

## Preferências por usuário
`GET/PUT /api/preferences`, `POST /api/preferences/visit` — tabela `user_preferences` com RLS
(somente o próprio usuário). Conteúdo: barra lateral (categorias recolhidas), favoritos (até 20),
módulos recentes (até 8), notificações silenciadas e visualização (densidade, reduzir
animações). O `PUT` é parcial: campos ausentes não são alterados. Tela: Minha conta ›
Preferências.

## Estados padronizados (`@seo-master/ui`)
`LoadingState`, `EmptyState`, `ErrorState` (com "Tentar novamente") e `StateView` para
processando, aguardando aprovação, indisponível, falha de integração, sucesso e sem resultados.
Erros de página caem em `app/(platform)/error.tsx` (a navegação continua), rotas inexistentes em
`not-found.tsx` e falhas do layout raiz em `app/global-error.tsx` — nunca tela em branco.

## Chats
Todos os chats de IA (Projects & AI Workspace, Meus agentes, Sigma, Idea Studio, Channel
Architect, Studio, Knowledge Studio, Marketing AI) usam os mesmos componentes do Design System:
`AIChatLayout`, `ChatSidebar`, `ChatHeader`, `ChatMessage`, `ChatComposer`,
`GenerationIndicator` e `Markdown` (agora com tabelas GFM e links seguros).

## Acessibilidade e responsividade
Link "Pular para o conteúdo", foco visível em todos os controles, rótulos em botões de ícone,
contadores com texto para leitores de tela, Esc fecha popovers e a paleta, áreas de toque de
36–40 px, `prefers-reduced-motion` e a preferência "reduzir animações". Popovers viram painéis de
largura total no celular. Verificado sem rolagem horizontal em 390, 820, 1280 e 1440 px
(`e2e/navigation.cjs`).

## Limitações conhecidas
- A busca no banco usa `ILIKE` (sensível a acentos): "financas" não encontra "finanças" quando o
  termo só existe no banco; a pontuação final ignora acentos.
- Vídeos e canais aparecem na pesquisa só quando já sincronizados/criados nos módulos.
- Sem notificações por e-mail (somente no app e no Telegram).
