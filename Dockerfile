# SEO Master — imagem única para a API (Fastify) e o web (Next.js).
# O mesmo build atende os dois serviços; o comando de cada um é definido no docker-compose.
# Segredos NUNCA entram na imagem: são passados como variáveis de ambiente na execução.

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

# ---- dependências (camada reaproveitada enquanto o lockfile não muda) ----
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/desktop/package.json apps/desktop/
COPY apps/extension/package.json apps/extension/
COPY packages packages
COPY modules modules
RUN pnpm install --frozen-lockfile

# ---- build do web (a API roda direto do TypeScript com tsx) ----
FROM deps AS build
COPY . .
ENV NODE_ENV=production
# O Next grava o destino do proxy /api/* NO BUILD (routes-manifest): mudar API_ORIGIN só na execução
# não tem efeito. O padrão é o serviço "api" do docker-compose; outro endereço exige novo build.
ARG API_ORIGIN=http://api:4000
ENV API_ORIGIN=$API_ORIGIN
RUN pnpm --filter @seo-master/web build

# ---- execução ----
FROM base AS runtime
# Ferramentas que a API usa de verdade: ffmpeg/ffprobe (áudio e vídeo), poppler (PDF),
# LibreOffice (pré-visualização de documentos do Office) e a fonte Inter (renderização de legendas/cenas).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg poppler-utils libreoffice-writer libreoffice-calc libreoffice-impress fonts-inter ca-certificates curl tini \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY --from=build /app /app
# Usuário sem privilégios; /data guarda arquivos enviados, mídias geradas e (sem DATABASE_URL) o banco embarcado.
RUN useradd --system --uid 10001 --home /app seomaster && mkdir -p /data && chown -R seomaster /data
USER seomaster
ENV DATA_DIR=/data HOST=0.0.0.0
ENTRYPOINT ["/usr/bin/tini", "--"]
# Padrão: API. O web usa: ["pnpm", "--filter", "@seo-master/web", "exec", "next", "start", "-p", "3000"]
CMD ["pnpm", "--filter", "@seo-master/api", "start"]
