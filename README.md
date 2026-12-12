# SEO Master

Plataforma de IA para o ecossistema do YouTube. Monorepo pnpm + Turborepo.

```
apps/web        Next.js — central de comando (chat, módulos, design system)
apps/api        Fastify — API, autenticação, arquivos e módulos
modules/ideas   Idea Studio (entrevista → briefing → Sigma Agent)
modules/sigma   Sigma Agent (planejamento, coordenação, revisão e entrega)
modules/agents  Agent Marketplace, Meus Agentes, AI Agent Studio, workflows e diretório de agentes
packages/billing Planos, créditos e medição de uso de IA
packages/agents Registro e execução de agentes especialistas
packages/events Despacho de eventos de domínio (outbox)
packages/db     Esquema Postgres (Drizzle), migrações e RLS
packages/ai     Camada de provedores de IA (Anthropic)
packages/contracts  Schemas Zod compartilhados
packages/ui     Design System (tokens, componentes, chat)
packages/config Configurações compartilhadas (TypeScript)
docs/           Arquitetura e Design System
```

## Desenvolvimento
```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # preencha ANTHROPIC_API_KEY
pnpm dev          # web em http://localhost:3000 e API em http://localhost:4000
pnpm test         # testes
pnpm typecheck
```

Sem `DATABASE_URL`, a API usa Postgres embarcado (PGlite) em `apps/api/.data/`. Por padrão o acesso é por cadastro e
login com senha (`/cadastro`, `/entrar`). Para testar o isolamento rapidamente, `AUTH_MODE=dev` liga dois usuários de
demonstração (troca no menu "Conta" da barra lateral) — proibido em produção. Segurança: [docs/SECURITY.md](docs/SECURITY.md).

Documentação: [docs/ARQUITETURA.md](docs/ARQUITETURA.md) · [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md) · [docs/modules/IDEA-STUDIO.md](docs/modules/IDEA-STUDIO.md) · [docs/modules/SIGMA.md](docs/modules/SIGMA.md) · [docs/modules/MARKETPLACE.md](docs/modules/MARKETPLACE.md) · [docs/modules/AGENT-STUDIO.md](docs/modules/AGENT-STUDIO.md) · [docs/AI-INTEGRATIONS.md](docs/AI-INTEGRATIONS.md) · [docs/FILES-STORAGE.md](docs/FILES-STORAGE.md) · [e2e/README.md](e2e/README.md)
