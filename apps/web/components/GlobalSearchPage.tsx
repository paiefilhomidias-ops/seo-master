"use client";
import Link from "next/link";
import { useEffect, useState, type ComponentType } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { GLOBAL_SEARCH_CATEGORIES, GLOBAL_SEARCH_LABELS, type GlobalSearchCategory } from "@seo-master/contracts";
import { EmptyState, ErrorState, LoadingState, SegmentedControl, StateView, cn, errorMessage } from "@seo-master/ui";
import { Bot, Brain, FileText, FolderKanban, ListChecks, MessageSquare, Radar, Search, Settings, Users, Video } from "@seo-master/ui/icons";
import { navApi } from "@/lib/nav";
import { SearchRoute } from "./WorkspaceRoutes";

const CAT_ICON: Record<GlobalSearchCategory, ComponentType<{ size?: number; className?: string }>> = {
  projects: FolderKanban, conversations: MessageSquare, agents: Bot, teams: Users, tasks: ListChecks, files: FileText, knowledge: Brain, channels: Radar, videos: Video, settings: Settings,
};
const isCat = (v: string | null): v is GlobalSearchCategory => !!v && (GLOBAL_SEARCH_CATEGORIES as readonly string[]).includes(v);

/**
 * Pesquisa global (/busca): resultados de todos os módulos que o usuário pode
 * acessar, com filtro por categoria e ordenação. A busca avançada do Workspace
 * (filtros por projeto, agente e período) continua disponível em "Avançada".
 */
export function GlobalSearchPage() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const mode = sp.get("modo") === "avancada" ? "avancada" : "global";
  const q = sp.get("q") ?? "";
  const cat = isCat(sp.get("categoria")) ? (sp.get("categoria") as GlobalSearchCategory) : "all";
  const sort = sp.get("ordem") === "data" ? "date" : "relevance";
  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    router.replace(`${pathname}?${next.toString()}`);
  };

  const res = useQuery({
    queryKey: ["nav", "search", "page", q, cat, sort],
    queryFn: () => navApi.search({ q, category: cat, sort, limit: cat === "all" ? 8 : 40 }),
    enabled: mode === "global" && q.trim().length >= 2,
  });

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-6 sm:px-6 lg:py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Pesquisar</h1>
        <SegmentedControl
          label="Tipo de pesquisa"
          value={mode}
          onChange={(v) => set({ modo: v === "avancada" ? "avancada" : null })}
          options={[{ value: "global", label: "Global" }, { value: "avancada", label: "Avançada (conversas e arquivos)" }]}
        />
      </header>

      {mode === "avancada" ? (
        <SearchRoute />
      ) : (
        <>
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              set({ q: draft.trim() || null });
            }}
            className="flex items-center gap-2 rounded-lg border border-line bg-ink-900 px-3 focus-within:border-line-focus"
          >
            <Search size={16} aria-hidden className="text-fg-subtle" />
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Projetos, conversas, agentes, equipes, tarefas, arquivos, canais, vídeos, configurações…"
              aria-label="Termo de pesquisa"
              className="h-11 min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
              data-testid="search-page-input"
              autoFocus
            />
            <button type="submit" className="rounded-md px-2.5 py-1 text-sm text-fg-muted hover:bg-ink-800 hover:text-fg focus-visible:focus-ring">Pesquisar</button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="Filtrar por categoria" className="flex flex-wrap gap-1.5">
              {(["all", ...GLOBAL_SEARCH_CATEGORIES] as const).map((c) => {
                const n = c === "all" ? undefined : res.data?.counts[c];
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={cat === c}
                    onClick={() => set({ categoria: c === "all" ? null : c })}
                    className={cn("rounded-full border px-2.5 py-1 text-xs focus-visible:focus-ring", cat === c ? "border-brand-line bg-brand-soft text-fg" : "border-line text-fg-muted hover:bg-ink-800 hover:text-fg")}
                  >
                    {c === "all" ? "Tudo" : GLOBAL_SEARCH_LABELS[c]}
                    {n ? <span className="ml-1 tabular-nums text-fg-subtle">{n}</span> : null}
                  </button>
                );
              })}
            </div>
            <SegmentedControl label="Ordenar por" value={sort} onChange={(v) => set({ ordem: v === "date" ? "data" : null })} options={[{ value: "relevance", label: "Relevância" }, { value: "date", label: "Data" }]} />
          </div>

          {q.trim().length < 2 ? (
            <EmptyState icon={<Search size={18} />} title="O que você procura?" description="Digite pelo menos 2 caracteres. Só aparecem resultados que você tem permissão para ver." />
          ) : res.isPending ? (
            <LoadingState label="Pesquisando…" />
          ) : res.isError ? (
            <ErrorState description={errorMessage(res.error)} onRetry={() => res.refetch()} />
          ) : (
            <>
              {res.data.unavailable.length > 0 && (
                <p role="status" className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-fg-muted">
                  Indisponível agora: {res.data.unavailable.map((u) => GLOBAL_SEARCH_LABELS[u.category]).join(", ")}. Os demais resultados estão completos.
                </p>
              )}
              {res.data.items.length === 0 ? (
                <StateView kind="no_results" description={`Nada encontrado para “${q}”${cat !== "all" ? ` em ${GLOBAL_SEARCH_LABELS[cat]}` : ""}. Tente outros termos ou outra categoria.`} />
              ) : (
                <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" data-testid="search-results">
                  {res.data.items.map((h) => {
                    const Icon = CAT_ICON[h.category];
                    return (
                      <li key={`${h.category}-${h.id}`}>
                        <Link href={h.href} className="flex items-start gap-3 px-4 py-3 hover:bg-ink-850 focus-visible:focus-ring" data-testid="search-hit">
                          <Icon size={16} className="mt-0.5 shrink-0 text-fg-subtle" />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-sm text-fg">{h.title}</span>
                            <span className="truncate text-xs text-fg-subtle">{GLOBAL_SEARCH_LABELS[h.category]}{h.subtitle ? ` · ${h.subtitle}` : ""}</span>
                            {h.snippet && <span className="mt-1 line-clamp-2 text-xs text-fg-muted">{h.snippet}</span>}
                          </span>
                          {h.updatedAt && <time dateTime={h.updatedAt} className="shrink-0 text-xs text-fg-subtle">{new Date(h.updatedAt).toLocaleDateString("pt-BR")}</time>}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
