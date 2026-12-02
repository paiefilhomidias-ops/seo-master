"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ConversationView, PROJECT_TABS, ProjectPage, ProjectsHome, SearchPage, WorkspaceHub, type HomeView, type LinkComp, type ProjectTab } from "@seo-master/module-workspace/ui";

const L = Link as unknown as LinkComp;

function useNav() {
  const router = useRouter();
  return (href: string) => router.push(href);
}

/** AI Workspace: novo chat (/) e conversa (/chat/:id). Conversas de projeto abrem dentro do projeto. */
export function WorkspaceChatRoute() {
  const nav = useNav();
  const { id } = useParams<{ id?: string }>();
  return <ConversationView conversationId={id ?? null} onOpen={(c) => nav(c ? `/chat/${c}` : "/")} onOpenProject={(p) => nav(`/projetos/${p}`)} />;
}

export function ProjectsHomeRoute() {
  const v = useSearchParams().get("view");
  const view = (["tarefas", "agenda", "atividade"] as const).find((x) => x === v) ?? "projetos";
  return <ProjectsHome Link={L} onNavigate={useNav()} view={view as HomeView} />;
}

export function ProjectRoute() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const tab = (PROJECT_TABS.find((t) => t === sp.get("tab")) ?? "visao") as ProjectTab;
  return <ProjectPage key={id} projectId={id} tab={tab} conversationId={sp.get("c")} Link={L} onNavigate={useNav()} />;
}

export function SearchRoute() {
  return <SearchPage Link={L} initialQuery={useSearchParams().get("q") ?? ""} />;
}

/** SEO Master Workspace (/workspace): painel, tarefas, agenda, editorial, notificações e ajustes. */
export function WorkspaceHubRoute() {
  const sp = useSearchParams();
  return <WorkspaceHub params={{ view: sp.get("view"), tarefa: sp.get("tarefa"), evento: sp.get("evento"), conteudo: sp.get("conteudo"), modo: sp.get("modo") }} onNavigate={useNav()} />;
}
