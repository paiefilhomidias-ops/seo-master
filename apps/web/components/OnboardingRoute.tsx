"use client";
import { useQuery } from "@tanstack/react-query";
import type { OnboardingDTO, OnboardingStepId } from "@seo-master/contracts";
import { Badge, ErrorState, LoadingState, apiRequest } from "@seo-master/ui";

/** Texto e destino de cada passo. A conclusão vem do servidor (dados reais da conta). */
const STEP: Record<OnboardingStepId, { title: string; text: string; href: string; cta: string }> = {
  channel: { title: "Configure seu canal", text: "O Channel Architect conduz uma entrevista e define posicionamento, identidade visual e estratégia.", href: "/canais", cta: "Abrir Channel Architect" },
  project: { title: "Crie um projeto", text: "Projetos reúnem conversas, agentes, arquivos e tarefas de um mesmo trabalho (uma série, um vídeo, um lançamento).", href: "/projetos", cta: "Criar projeto" },
  agent: { title: "Contrate um agente", text: "Escolha agentes especializados no Marketplace. O Sigma Agent coordena a equipe a partir do seu objetivo.", href: "/agentes/marketplace", cta: "Ver agentes" },
  conversation: { title: "Converse com a IA", text: "Inicie uma conversa no AI Workspace: peça ideias, roteiros ou um plano para o próximo vídeo.", href: "/", cta: "Abrir AI Workspace" },
  analytics: { title: "Conecte o YouTube Analytics", text: "Autorize a leitura das métricas oficiais do seu canal para dashboards e relatórios.", href: "/metricas", cta: "Conectar" },
  knowledge: { title: "Monte uma biblioteca de conhecimento", text: "Envie materiais de referência e autorize quais agentes podem consultá-los.", href: "/conhecimento", cta: "Abrir Knowledge Studio" },
  telegram: { title: "Vincule o Telegram", text: "Converse com o Sigma e receba avisos pelo Telegram.", href: "/telegram", cta: "Vincular" },
};

export function OnboardingRoute() {
  const q = useQuery({ queryKey: ["onboarding"], queryFn: () => apiRequest<OnboardingDTO>("/nav/onboarding") });
  if (q.isLoading) return <LoadingState label="Carregando seus primeiros passos…" />;
  if (q.isError || !q.data) return <ErrorState title="Não foi possível carregar os primeiros passos" onRetry={() => void q.refetch()} />;
  const d = q.data;
  const essentials = d.steps.filter((s) => !s.optional);
  const extras = d.steps.filter((s) => s.optional);
  const Step = ({ s }: { s: OnboardingDTO["steps"][number] }) => {
    const info = STEP[s.id];
    return (
      <li data-testid="onboarding-step" data-step={s.id} data-done={s.done} className="flex flex-col gap-3 rounded-lg border border-line bg-ink-900 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{info.title}</span>
            {s.done ? <Badge tone="success">Concluído</Badge> : !s.available ? <Badge tone="outline">Indisponível neste servidor</Badge> : null}
          </div>
          <p className="mt-1 text-sm text-fg-muted">{info.text}</p>
        </div>
        {s.available && <a className="shrink-0 rounded-md border border-line-strong px-3 py-2 text-sm font-medium hover:bg-ink-800" href={info.href}>{s.done ? "Abrir" : info.cta}</a>}
      </li>
    );
  };
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-8">
      <header className="mb-6 space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Primeiros passos</h1>
        <p className="text-fg-muted">Um caminho curto para colocar o SEO Master para trabalhar no seu canal. A lista se atualiza sozinha conforme você avança.</p>
        <p className="text-sm text-fg-subtle" data-testid="onboarding-progress">{d.completed} de {d.required} passos essenciais concluídos</p>
      </header>
      <ol className="space-y-3">{essentials.map((s) => <Step key={s.id} s={s} />)}</ol>
      <h2 className="mb-3 mt-10 text-lg font-semibold">Quando fizer sentido</h2>
      <ul className="space-y-3">{extras.map((s) => <Step key={s.id} s={s} />)}</ul>
      <p className="mt-10 text-sm text-fg-subtle">Dúvidas? Veja a <a className="text-brand hover:underline" href="/ajuda">central de ajuda</a>.</p>
    </div>
  );
}
