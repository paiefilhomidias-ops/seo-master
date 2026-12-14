# Testes E2E de interface

Usam a API com o **provedor de IA de teste** (respostas roteirizadas marcadas com "[teste]"),
portanto verificam interface, banco e fluxo — não a qualidade das respostas do Claude.

```bash
pnpm --filter @seo-master/web build
pnpm --filter @seo-master/api exec tsx test/e2e-server.ts &      # API de teste na porta 4000
pnpm --filter @seo-master/web exec next start -p 3100 &
node e2e/idea-studio.cjs /tmp/e2e-out      # reinicie a API de teste entre as suítes
node e2e/sigma.cjs /tmp/e2e-out
node e2e/marketplace.cjs /tmp/e2e-out
node e2e/studio.cjs /tmp/e2e-out
node e2e/canvas.cjs /tmp/e2e-out
node e2e/teams.cjs /tmp/e2e-out
node e2e/shorts.cjs /tmp/e2e-out        # requer ffmpeg/ffprobe instalados
node e2e/core.cjs /tmp/e2e-out          # Agent Core: painel, tarefas, memória, comunicação
node e2e/workspace.cjs /tmp/e2e-out     # Projects & AI Workspace
node e2e/workspace-hub.cjs /tmp/e2e-out # SEO Master Workspace (tarefas, status, Kanban, agenda, editorial, Sigma, Canvas)
node e2e/channels.cjs /tmp/e2e-out      # Channel Architect
node e2e/visual.cjs /tmp/e2e-out        # Visual Production Studio (ffmpeg com librsvg, libwebp, libx264)
node e2e/voice.cjs /tmp/e2e-out         # ElevenLabs Sentence Sync (provedor de voz de teste; ffmpeg com libmp3lame)
node e2e/voiceover.cjs /tmp/e2e-out     # Voiceover Architect (adaptação, narração inteira, vozes, limites, revisão/exportação, biblioteca)
node e2e/voicescript.cjs /tmp/e2e-out   # VoiceScript Architect (adaptar, aceitar/rejeitar, versões, comparar, exportar, envio com pausas, isolamento)
node e2e/voicereview.cjs /tmp/e2e-out   # Voiceover Review (análise da montagem, linha do tempo, tocar trecho, regenerar/aprovar frase, VoiceScript, comparação, envio de arquivo, isolamento)
node e2e/files.cjs /tmp/e2e-out         # Arquivos (envio em partes, tipo real, pré-visualizações, versões, compartilhamento, links, lixeira, espaço; poppler, LibreOffice e ffmpeg)
node e2e/navigation.cjs /tmp/e2e-out    # UX e navegação global (Dashboard, barra lateral, Ctrl+K, /busca, notificações reais, preferências, 404, responsivo, teclado)
node e2e/knowledge.cjs /tmp/e2e-out     # SEO Knowledge Studio (fontes, processamento, chat com citações, estúdio, acesso, histórico)
node e2e/spyseo.cjs /tmp/e2e-out        # SpySEO (respostas da YouTube Data API simuladas no servidor de teste)
node e2e/analytics.cjs /tmp/e2e-out     # YouTube Analytics (Google OAuth e APIs simulados só no servidor de teste; PDF requer LibreOffice)
node e2e/telegram.cjs /tmp/e2e-out      # Telegram AI (Bot API simulada só no servidor de teste; updates entram pelo webhook real com o segredo)
node e2e/marketing.cjs /tmp/e2e-out     # Marketing AI e Admin Panel (PLATFORM_ADMIN_EMAILS=demo-a no servidor de teste; demo-b é usuário comum)
node e2e/admin.cjs /tmp/e2e-out         # Admin Panel (9 seções; 403/503/suspensão/módulo e agente desativados verificados no servidor)
AUTH_MODE=password pnpm --filter @seo-master/api exec tsx test/e2e-server.ts &   # suíte de segurança: login por senha real
node e2e/security.cjs /tmp/e2e-out      # Segurança (cadastro, verificação, CSRF, isolamento, aprovações, recuperação, exportação, exclusão)
node e2e/plans.cjs /tmp/e2e-out         # Plans & Credits (Stripe simulado só no servidor de teste; eventos assinados entregues ao webhook real)
node e2e/automation.cjs /tmp/e2e-out    # Desktop Automation: linha de comando real do app desktop + extensão carregada no Chromium (planejador de teste no servidor)
xvfb-run -a node e2e/desktop-electron.cjs /tmp/e2e-out  # App desktop Electron (precisa do binário: pnpm approve-builds; ELECTRON_DIR opcional)
```
