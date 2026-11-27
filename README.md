# SEO Master

Plataforma de IA para o ecossistema do YouTube. Monorepo pnpm + Turborepo.

```
apps/web        Next.js — central de comando (chat, módulos, design system)
packages/ui     Design System (tokens, componentes, chat)
packages/config Configurações compartilhadas (TypeScript)
docs/           Arquitetura e Design System
```

## Desenvolvimento
```bash
pnpm install
pnpm dev          # app web em http://localhost:3000
pnpm test         # testes
pnpm typecheck
```

Documentação: [docs/ARQUITETURA.md](docs/ARQUITETURA.md) · [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md)
