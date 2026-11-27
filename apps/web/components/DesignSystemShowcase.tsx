"use client";
import { useState, type ReactNode } from "react";
import {
  AgentSelector, Badge, Button, Card, CardDescription, CardFooter, CardHeader, CardTitle, ChatComposer, ChatMessage,
  EmptyState, ErrorState, Field, GenerationIndicator, IconButton, InlineAlert, Input, Kbd, LoadingState, Logo, LogoMark,
  MessageActions, ModelSelector, Skeleton, Slogan, Spinner, Textarea, VoiceControls, colors, radius,
} from "@seo-master/ui";
import { Plus, Search, Settings, Sparkles, TrendingUp } from "@seo-master/ui/icons";
import { demoAgents, demoModels } from "@/lib/demo-data";

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-8 border-t border-line py-10 first:border-t-0 first:pt-0">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {description && <p className="mt-1 max-w-2xl text-sm text-fg-subtle">{description}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

const swatches: { token: keyof typeof colors; name: string }[] = [
  { token: "ink-950", name: "Preto · fundo" },
  { token: "ink-900", name: "Painéis" },
  { token: "ink-850", name: "Cards" },
  { token: "ink-800", name: "Cinza-escuro · superfícies" },
  { token: "ink-700", name: "Hover" },
  { token: "brand", name: "Vermelho · ação" },
  { token: "fg", name: "Texto" },
  { token: "fg-muted", name: "Texto secundário" },
  { token: "fg-subtle", name: "Texto terciário" },
  { token: "success", name: "Sucesso" },
  { token: "warning", name: "Atenção" },
];

export function DesignSystemShowcase() {
  const [agent, setAgent] = useState("sigma");
  const [model, setModel] = useState("auto");
  const [voice, setVoice] = useState<"idle" | "listening">("idle");

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8 sm:py-12">
      <header className="mb-10">
        <div className="text-xs uppercase tracking-wide text-fg-subtle">Sistema</div>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Design System</h1>
        <p className="mt-2 max-w-2xl text-fg-muted">
          Fonte única de cores, tipografia, componentes e padrões. Todos os módulos importam de <code className="rounded-sm bg-ink-800 px-1 font-mono text-sm">@seo-master/ui</code>.
        </p>
      </header>

      <Section id="marca" title="Marca" description="Símbolo de avanço: triângulo vermelho com triângulo branco interno, ambos apontados para a direita.">
        <div className="grid gap-4 md:grid-cols-3">
          <Card padding="lg" className="flex flex-col items-center justify-center gap-6 py-10">
            <LogoMark size={72} />
            <span className="text-xs text-fg-subtle">Símbolo</span>
          </Card>
          <Card padding="lg" className="flex flex-col items-center justify-center gap-6 py-10">
            <Logo size="lg" />
            <span className="text-xs text-fg-subtle">Assinatura</span>
          </Card>
          <Card padding="lg" className="flex flex-col items-center justify-center gap-6 bg-white py-10">
            <LogoMark size={56} />
            <span className="text-xs text-ink-700">Sobre fundo claro</span>
          </Card>
        </div>
        <Card variant="highlight" padding="lg" className="mt-4 flex flex-col items-center py-14">
          <Slogan as="p" />
          <span className="mt-6 text-xs text-fg-subtle">Playfair Display Italic · branco · sublinhado vermelho</span>
        </Card>
      </Section>

      <Section id="cores" title="Cores" description="Base neutra preta e grafite; vermelho reservado para ação e destaque. Gradientes apenas neutros e pontuais.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {swatches.map((s) => (
            <div key={s.token} className="overflow-hidden rounded-lg border border-line">
              <div className="h-16" style={{ background: colors[s.token] }} />
              <div className="bg-ink-850 px-3 py-2">
                <div className="text-sm text-fg">{s.name}</div>
                <div className="font-mono text-xs text-fg-subtle">
                  {s.token} · {colors[s.token].toUpperCase()}
                </div>
              </div>
            </div>
          ))}
          <div className="overflow-hidden rounded-lg border border-line">
            <div className="h-16 bg-graphite" />
            <div className="bg-ink-850 px-3 py-2">
              <div className="text-sm text-fg">Gradiente grafite</div>
              <div className="font-mono text-xs text-fg-subtle">bg-graphite</div>
            </div>
          </div>
        </div>
      </Section>

      <Section id="tipografia" title="Tipografia" description="Inter para interface; Playfair Display Italic apenas para momentos de marca.">
        <div className="flex flex-col gap-4">
          <div className="font-display text-4xl italic">Display · Playfair Italic</div>
          <div className="text-3xl font-semibold tracking-tight">Título de página · 32</div>
          <div className="text-xl font-semibold tracking-tight">Título de seção · 20</div>
          <div className="text-base font-medium">Título de card · 15</div>
          <div className="text-base text-fg-muted">Corpo de texto · 15 — legível em conversas longas e painéis densos.</div>
          <div className="text-sm text-fg-subtle">Apoio · 13</div>
          <div className="text-xs uppercase tracking-wide text-fg-subtle">Rótulo de seção · 12</div>
        </div>
      </Section>

      <Section id="espacamento" title="Espaçamento, raios e sombras" description="Grade de 4px. Raios discretos; sombras profundas e sutis.">
        <div className="flex flex-wrap items-end gap-3">
          {[1, 2, 3, 4, 6, 8, 12, 16].map((n) => (
            <div key={n} className="flex flex-col items-center gap-2">
              <div className="w-4 bg-brand/70" style={{ height: n * 4 }} />
              <span className="font-mono text-xs text-fg-subtle">{n * 4}</span>
            </div>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap gap-4">
          {Object.entries(radius).map(([k, v]) => (
            <div key={k} className="flex size-20 items-end justify-center border border-line-strong bg-ink-850 pb-2 font-mono text-xs text-fg-subtle" style={{ borderRadius: v }}>
              {k} · {v}
            </div>
          ))}
          {(["shadow-sm", "shadow-md", "shadow-lg"] as const).map((s) => (
            <div key={s} className={`flex size-20 items-end justify-center rounded-lg bg-ink-800 pb-2 font-mono text-xs text-fg-subtle ${s}`}>
              {s.replace("shadow-", "")}
            </div>
          ))}
        </div>
      </Section>

      <Section id="botoes" title="Botões" description="Uma ação primária por contexto. Estados: hover, pressionado, foco (anel vermelho), desabilitado e carregando.">
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" leftIcon={<Sparkles size={16} />}>Primário</Button>
            <Button variant="secondary">Secundário</Button>
            <Button variant="outline">Contorno</Button>
            <Button variant="ghost">Fantasma</Button>
            <Button variant="danger">Excluir</Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" size="sm">Pequeno</Button>
            <Button variant="primary">Médio</Button>
            <Button variant="primary" size="lg">Grande</Button>
            <Button variant="primary" loading>Salvando</Button>
            <Button variant="secondary" disabled>Desabilitado</Button>
            <IconButton label="Adicionar" variant="secondary" icon={<Plus size={18} />} />
            <IconButton label="Configurações" icon={<Settings size={18} />} />
          </div>
        </div>
      </Section>

      <Section id="cards" title="Cards" description="Bordas discretas; variações para conteúdo, clique, destaque e seleção.">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader><CardTitle>Padrão</CardTitle></CardHeader>
            <CardDescription>Conteúdo informativo.</CardDescription>
          </Card>
          <Card variant="interactive" tabIndex={0}>
            <CardHeader><CardTitle>Interativo</CardTitle></CardHeader>
            <CardDescription>Passe o mouse ou foque.</CardDescription>
          </Card>
          <Card variant="highlight">
            <CardHeader><CardTitle>Destaque</CardTitle><TrendingUp size={16} className="text-fg-subtle" /></CardHeader>
            <div className="text-3xl font-semibold tracking-tight">128,4 mil</div>
            <div className="mt-1 text-xs text-success">+12,8% nos últimos 28 dias</div>
          </Card>
          <Card variant="selected">
            <CardHeader><CardTitle>Selecionado</CardTitle><Badge tone="brand">Ativo</Badge></CardHeader>
            <CardDescription>Item escolhido.</CardDescription>
          </Card>
        </div>
        <Card className="mt-4">
          <CardHeader>
            <div>
              <CardTitle>Card com rodapé</CardTitle>
              <CardDescription>Estrutura completa com ações.</CardDescription>
            </div>
            <Badge>Rascunho</Badge>
          </CardHeader>
          <p className="text-sm text-fg-muted">Roteiro para Short sobre produtividade · 3 cenas · narração pendente.</p>
          <CardFooter>
            <Button variant="primary" size="sm">Abrir projeto</Button>
            <Button variant="ghost" size="sm">Duplicar</Button>
          </CardFooter>
        </Card>
      </Section>

      <Section id="campos" title="Campos e rótulos">
        <div className="grid gap-5 md:grid-cols-2">
          <Field id="ds-nome" label="Nome do canal" hint="Como aparece no YouTube.">
            <Input id="ds-nome" placeholder="Ex.: Meu Império" />
          </Field>
          <Field id="ds-err" label="Palavra-chave" error="Informe ao menos uma palavra-chave.">
            <Input id="ds-err" aria-invalid aria-describedby="ds-err-error" defaultValue="" />
          </Field>
          <Field id="ds-desc" label="Descrição" className="md:col-span-2">
            <Textarea id="ds-desc" placeholder="Descreva o objetivo do projeto…" />
          </Field>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Badge>Neutro</Badge><Badge tone="brand">Marca</Badge><Badge tone="success">Publicado</Badge>
          <Badge tone="warning">Aguardando aprovação</Badge><Badge tone="outline">Em breve</Badge>
          <span className="ml-2 inline-flex items-center gap-1 text-xs text-fg-subtle">Atalho <Kbd>⌘</Kbd><Kbd>K</Kbd></span>
        </div>
      </Section>

      <Section id="estados" title="Carregamento, vazio e erro" description="Todo módulo usa estes estados — nunca telas em branco ou mensagens soltas.">
        <div className="grid gap-4 md:grid-cols-3">
          <Card padding="none"><LoadingState label="Sincronizando métricas…" /></Card>
          <Card padding="none"><EmptyState icon={<Search size={20} />} title="Nenhum concorrente" description="Adicione um canal para começar a análise." /></Card>
          <Card padding="none"><ErrorState onRetry={() => {}} /></Card>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Card className="flex flex-col gap-3">
            <Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-4/5" /><Skeleton className="h-24 w-full" />
          </Card>
          <div className="flex flex-col gap-2">
            <InlineAlert tone="danger">Falha ao conectar o canal. Autorize novamente.</InlineAlert>
            <InlineAlert tone="warning">Créditos abaixo de 10%.</InlineAlert>
            <InlineAlert tone="success">Short enviado para revisão.</InlineAlert>
            <InlineAlert tone="neutral"><span className="inline-flex items-center gap-2"><Spinner size={14} /> Renderizando vídeo…</span></InlineAlert>
          </div>
        </div>
      </Section>

      <Section id="chat" title="Componentes de chat" description="Base comum de todos os chats de IA: AIChatLayout, ChatSidebar, ChatHistory, ChatMessage, ChatComposer, AttachmentButton, ModelSelector, AgentSelector, VoiceControls, MessageActions e GenerationIndicator.">
        <Card padding="lg" className="flex flex-col gap-8 bg-ink-950">
          <ChatMessage role="user" attachments={[{ id: "1", name: "briefing-canal.pdf", size: 482_000, type: "application/pdf" }]}>
            Quero uma série de 5 Shorts sobre finanças para iniciantes.
          </ChatMessage>
          <ChatMessage
            role="assistant"
            author={{ name: "Sigma Agent", kind: "sigma", detail: "Automático" }}
            actions={<MessageActions copyText="…" onRegenerate={() => {}} onFeedback={() => {}} />}
          >
            Montei a equipe: Estrategista de SEO para os temas, Roteirista para os textos e Narrador para as vozes. Envio o plano para sua aprovação.
          </ChatMessage>
          <ChatMessage role="assistant" author={{ name: "Roteirista" }} status="streaming">
            Short 1 — Gancho: “Você está perdendo dinheiro todo mês sem perceber”
          </ChatMessage>
          <ChatMessage role="assistant" author={{ name: "Analista de Métricas" }} status="error" onRetry={() => {}}>
            Consultando o desempenho dos últimos 28 dias…
          </ChatMessage>
          <GenerationIndicator label="Sigma Agent está planejando" step="Distribuindo tarefas" className="pl-11" />
          <ChatComposer
            onSubmit={() => {}}
            leftControls={<AgentSelector agents={demoAgents} value={agent} onChange={setAgent} />}
            rightControls={
              <>
                <ModelSelector models={demoModels} value={model} onChange={setModel} />
                <VoiceControls status={voice} onStart={() => setVoice("listening")} onStop={() => setVoice("idle")} />
              </>
            }
          />
          <div className="flex flex-wrap items-center gap-4">
            <VoiceControls status="listening" onStop={() => {}} />
            <VoiceControls status="unavailable" />
            <ChatComposer onSubmit={() => {}} isGenerating onStop={() => {}} attachments={false} className="min-w-64 flex-1" placeholder="Durante a geração" />
          </div>
        </Card>
      </Section>
    </div>
  );
}
