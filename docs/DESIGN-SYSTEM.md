# SEO Master — Design System

Pacote: `packages/ui` (`@seo-master/ui`). Vitrine viva: rota `/design-system` do app web.

## Regra de ouro
Nenhuma tela define estilos próprios para algo que o Design System já resolve.
Módulos **compõem** componentes de `@seo-master/ui`; se faltar algo, o componente
é criado (ou estendido) em `packages/ui` e passa a valer para toda a plataforma.

## Como usar
```tsx
import { Button, Card, AIChatLayout, ChatComposer } from "@seo-master/ui";
import { Sparkles } from "@seo-master/ui/icons";   // conjunto curado de ícones
```
```css
/* app/globals.css */
@import "tailwindcss";
@import "@seo-master/ui/theme.css";
@source "../../../packages/ui/src";
```

## Tokens (fonte única: `src/styles/theme.css`, espelhada em `src/tokens/tokens.ts`)
| Papel | Token | Valor |
|---|---|---|
| Fundo da aplicação (preto da marca) | `ink-950` | #101010 |
| Painéis / sidebar | `ink-900` | #161616 |
| Cards | `ink-850` | #1C1C1C |
| Superfícies elevadas, campos (cinza-escuro da marca) | `ink-800` | #252525 |
| Hover / pressionado | `ink-700` / `ink-600` | #2E2E2E / #3A3A3A |
| Texto | `fg` / `fg-muted` / `fg-subtle` / `fg-disabled` | #FFF / #B5B5B5 / #8F8F8F / #5E5E5E |
| Linhas | `line` / `line-strong` / `line-focus` | branco 8% / 14% / 20% |
| Ação e destaque (vermelho da marca) | `brand` (+ `-hover`, `-active`, `-soft`, `-line`) | #D71920 |
| Estados | `success`, `warning`, `danger` | #2FA36B, #D9A23A, #D71920 |

- A paleta padrão do Tailwind está **desligada** (`--color-*: initial`): só existem as cores acima.
- **Vermelho = ação/destaque**, nunca fundo de grandes áreas nem base de gradiente (verificado em teste).
- Gradientes permitidos: `bg-graphite` (grafite → painel), `bg-glow` (luz neutra), `hairline-top` (filete).
- Tipografia: **Inter** para interface; **Playfair Display Italic** só em momentos de marca (slogan, títulos de destaque).
- Escala de texto: xs 12 · sm 13 · base 15 · lg 17 · xl 20 · 2xl 24 · 3xl 32 · 4xl 44 · 5xl 56.
- Espaçamento: grade de 4px. Raios: sm 6 · md 10 · lg 14 · xl 20 · 2xl 28.
- Movimento: 120–320ms, `ease-standard`; animações `fade-in`, `rise-in`, `scale-in`, `dot`, `shimmer`, `underline`, `level`. Respeita `prefers-reduced-motion`.
- Foco: anel vermelho de 2px (`focus-ring`) em todo elemento interativo.
- Ícones: lucide, traço 1.75, tamanhos 14/16/18/20.

## Componentes
| Grupo | Componentes |
|---|---|
| Marca | `LogoMark`, `Logo`, `Slogan` |
| Estrutura | `AppShell`, `SidebarHeader`, `SidebarBody`, `SidebarSection`, `SidebarItem`, `SidebarFooter`, `useSidebar` |
| Ações | `Button` (primary, secondary, outline, ghost, danger · sm, md, lg, icon), `IconButton` |
| Conteúdo | `Card` (default, interactive, highlight, selected) + `CardHeader/Title/Description/Footer`, `Badge`, `Avatar`, `Kbd`, `Divider`, `Tooltip` |
| Formulários | `Input`, `Textarea`, `Field`, `Select` (listbox acessível) |
| Estados | `Spinner`, `Skeleton`, `LoadingState`, `EmptyState`, `ErrorState`, `InlineAlert` |
| Chat | `AIChatLayout`, `ChatHeader`, `ChatSidebar`, `ChatHistory` (+ `groupConversationsByDate`), `ChatMessage`, `ChatComposer`, `AttachmentButton`, `AttachmentChip`, `ModelSelector`, `AgentSelector`, `VoiceControls`, `MessageActions`, `GenerationIndicator`, `StreamingCaret` |

## Chats de IA
Todo chat (Sigma, agentes, Shorts Studio, SpySEO…) usa `AIChatLayout`:
histórico à esquerda (gaveta no mobile), conversa central com largura máxima de leitura,
composer fixo embaixo. Personalização **somente pelos slots**:
- `ChatComposer.leftControls` / `rightControls` — seletores e controles do módulo;
- `MessageActions.extra` — ações específicas ("Enviar para projeto", "Gerar narração");
- `ChatMessage.author` — agente, Sigma ou modelo;
- `VoiceControls` só exibe a interface; captura e transcrição são injetadas pelo módulo (troca de provedor sem mudar a UI).

## Marca
- Símbolo: triângulo vermelho → direita, triângulo branco menor interno → direita. Sem moldura retangular
  arredondada, sem o nome/ícone do YouTube, para não sugerir afiliação.
- Slogan oficial na tela inicial do chat: *Cresça o seu Império* (componente `Slogan`).
