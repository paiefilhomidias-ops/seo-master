"use client";
import { useEffect, useId, useMemo, useRef, useState, type ComponentType } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { GLOBAL_SEARCH_CATEGORIES, GLOBAL_SEARCH_LABELS, type GlobalSearchCategory, type GlobalSearchHitDTO } from "@seo-master/contracts";
import { Kbd, Spinner, StateView, cn, errorMessage } from "@seo-master/ui";
import { ArrowUpDown, Bot, Brain, ListChecks, CornerDownLeft, FileText, FolderKanban, MessageSquare, Radar, Search, Settings, Star, Users, Video, X } from "@seo-master/ui/icons";
import { navApi, usePreferences, useSession } from "@/lib/nav";
import { findModule, visibleModules, type PlatformModule } from "@/lib/modules";

const CAT_ICON: Record<GlobalSearchCategory, ComponentType<{ size?: number }>> = {
  projects: FolderKanban, conversations: MessageSquare, agents: Bot, teams: Users, tasks: ListChecks, files: FileText, knowledge: Brain, channels: Radar, videos: Video, settings: Settings,
};
const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

type Row = { key: string; href: string; title: string; subtitle: string; icon: ComponentType<{ size?: number }>; group: string; snippet?: string | null };

/**
 * Paleta de pesquisa global (Ctrl+K / ⌘K): módulos, favoritos e recentes ao abrir;
 * ao digitar, busca unificada no servidor (somente o que o usuário pode acessar),
 * com filtro por categoria e ordenação por relevância ou data.
 */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [category, setCategory] = useState<GlobalSearchCategory | "all">("all");
  const [sort, setSort] = useState<"relevance" | "date">("relevance");
  const [active, setActive] = useState(0);
  const session = useSession();
  const prefs = usePreferences();
  const mods = useMemo(() => visibleModules(Boolean(session.data?.platformAdmin), session.data?.platform?.disabledModules ?? []), [session.data]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      setQ("");
      setTerm("");
      setActive(0);
      queueMicrotask(() => input.current?.focus());
    }
    if (!open && el.open) el.close();
  }, [open]);
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setActive(0), [term, category, sort]);

  const res = useQuery({
    queryKey: ["nav", "search", term, category, sort],
    queryFn: () => navApi.search({ q: term, category, sort, limit: category === "all" ? 5 : 25 }),
    enabled: open && term.length >= 2,
    staleTime: 15_000,
  });

  const rows: Row[] = useMemo(() => {
    const modRow = (m: PlatformModule, group: string): Row => ({ key: `m:${group}:${m.slug}`, href: m.href, title: m.label, subtitle: m.description, icon: m.icon, group });
    if (term.length < 1) {
      const fav = (prefs.data?.favorites ?? []).map(findModule).filter((m): m is PlatformModule => Boolean(m && mods.includes(m)));
      const rec = (prefs.data?.recentModules ?? []).map(findModule).filter((m): m is PlatformModule => Boolean(m && mods.includes(m) && !fav.includes(m))).slice(0, 5);
      const rest = mods.filter((m) => !fav.includes(m) && !rec.includes(m));
      return [...fav.map((m) => modRow(m, "Favoritos")), ...rec.map((m) => modRow(m, "Recentes")), ...rest.map((m) => modRow(m, "Módulos"))];
    }
    const t = norm(term);
    const modMatches = category === "all" ? mods.filter((m) => norm(`${m.label} ${m.keywords ?? ""} ${m.description}`).includes(t)).slice(0, 5).map((m) => modRow(m, "Módulos")) : [];
    const hits = (res.data?.items ?? []).map((h: GlobalSearchHitDTO): Row => ({ key: `${h.category}:${h.id}`, href: h.href, title: h.title, subtitle: h.subtitle, snippet: h.snippet, icon: CAT_ICON[h.category], group: GLOBAL_SEARCH_LABELS[h.category] }));
    // Em "Tudo", agrupa por categoria na ordem do melhor resultado de cada uma.
    if (category === "all" && sort === "relevance") {
      const order: string[] = [];
      for (const h of hits) if (!order.includes(h.group)) order.push(h.group);
      hits.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
    }
    return [...modMatches, ...hits];
  }, [term, category, sort, res.data, mods, prefs.data]);

  const go = (r: Row | undefined) => {
    if (!r) return;
    onClose();
    router.push(r.href);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(rows.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (rows[active]) go(rows[active]);
      else if (term.length >= 2) {
        onClose();
        router.push(`/busca?q=${encodeURIComponent(term)}`);
      }
    }
  };
  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  const counts = res.data?.counts;
  const loading = term.length >= 2 && res.isFetching && !res.data;
  let lastGroup = "";

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label="Pesquisa global"
      className="mx-auto mt-[8vh] mb-auto w-[min(44rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-line-strong bg-ink-900 p-0 text-fg shadow-lg backdrop:bg-black/70 open:animate-scale-in max-sm:mt-2"
      data-testid="command-palette"
    >
      {open && (
      <>
      <div className="flex items-center gap-2 border-b border-line px-3">
        <Search size={18} className="shrink-0 text-fg-subtle" aria-hidden />
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={rows.length ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          aria-label="Pesquisar projetos, conversas, agentes, tarefas, arquivos e mais"
          placeholder="Pesquisar projetos, conversas, agentes, tarefas, arquivos…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          className="h-12 min-w-0 flex-1 bg-transparent text-[15px] text-fg placeholder:text-fg-subtle focus:outline-none"
        />
        {res.isFetching && term.length >= 2 && <Spinner size={14} label="Pesquisando" />}
        <button type="button" onClick={onClose} aria-label="Fechar pesquisa" className="grid size-8 place-items-center rounded-md text-fg-subtle hover:bg-ink-800 hover:text-fg focus-visible:focus-ring">
          <X size={16} />
        </button>
      </div>
      {term.length >= 2 && (
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <div role="group" aria-label="Categoria" className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
            {(["all", ...GLOBAL_SEARCH_CATEGORIES] as const).map((c) => {
              const n = c === "all" ? undefined : counts?.[c];
              if (c !== "all" && counts && !n && category !== c) return null;
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                  className={cn("h-7 shrink-0 rounded-full border px-2.5 text-xs transition-colors focus-visible:focus-ring", category === c ? "border-brand-line bg-brand-soft text-fg" : "border-line text-fg-muted hover:bg-ink-800 hover:text-fg")}
                >
                  {c === "all" ? "Tudo" : GLOBAL_SEARCH_LABELS[c]}
                  {n ? <span className="ml-1 text-fg-subtle">{n}</span> : null}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setSort(sort === "relevance" ? "date" : "relevance")}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-fg-muted hover:bg-ink-800 hover:text-fg focus-visible:focus-ring"
            aria-label={`Ordenar por ${sort === "relevance" ? "data" : "relevância"}`}
          >
            <ArrowUpDown size={13} /> {sort === "relevance" ? "Relevância" : "Mais recentes"}
          </button>
        </div>
      )}
      <div className="max-h-[min(60vh,520px)] overflow-y-auto py-1">
        {res.isError && term.length >= 2 ? (
          <StateView kind="integration_error" title="Não foi possível pesquisar" description={errorMessage(res.error)} />
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-fg-subtle"><Spinner size={14} /> Pesquisando…</div>
        ) : !rows.length ? (
          term.length >= 2 ? <StateView kind="no_results" description={`Nada encontrado para “${term}”${category !== "all" ? ` em ${GLOBAL_SEARCH_LABELS[category]}` : ""}.`} /> : <p className="px-4 py-8 text-center text-sm text-fg-subtle">Digite ao menos 2 letras para pesquisar.</p>
        ) : (
          <ul id={listId} role="listbox" aria-label="Resultados">
            {rows.map((r, i) => {
              const header = r.group !== lastGroup ? r.group : null;
              lastGroup = r.group;
              const Icon = r.icon;
              return (
                <li key={r.key} role="presentation">
                  {header && <div role="presentation" className="flex items-center gap-1.5 px-4 pb-1 pt-2.5 text-[11px] font-medium uppercase tracking-wide text-fg-subtle">{header === "Favoritos" && <Star size={11} />}{header}</div>}
                  <div
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseMove={() => setActive(i)}
                    onClick={() => go(r)}
                    data-testid="palette-option"
                    className={cn("mx-1.5 flex cursor-pointer items-start gap-3 rounded-md px-2.5 py-2", i === active ? "bg-ink-800" : "")}
                  >
                    <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-line", i === active ? "text-fg" : "text-fg-muted")}><Icon size={15} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg">{r.title}</span>
                      <span className="block truncate text-xs text-fg-subtle">{r.subtitle}</span>
                      {r.snippet && <span className="mt-0.5 block line-clamp-1 text-xs text-fg-muted">{r.snippet}</span>}
                    </span>
                    {i === active && <CornerDownLeft size={14} className="mt-1.5 shrink-0 text-fg-subtle" aria-hidden />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {!!res.data?.unavailable.length && term.length >= 2 && (
          <p className="px-4 py-2 text-xs text-warning">Indisponível agora: {res.data.unavailable.map((u) => GLOBAL_SEARCH_LABELS[u.category]).join(", ")}.</p>
        )}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line px-3 py-2 text-xs text-fg-subtle">
        <span className="hidden items-center gap-3 sm:flex">
          <span className="inline-flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> navegar</span>
          <span className="inline-flex items-center gap-1"><Kbd>Enter</Kbd> abrir</span>
          <span className="inline-flex items-center gap-1"><Kbd>Esc</Kbd> fechar</span>
        </span>
        {term.length >= 2 ? (
          <button type="button" className="text-fg-muted hover:text-fg focus-visible:focus-ring" onClick={() => { onClose(); router.push(`/busca?q=${encodeURIComponent(term)}${category !== "all" ? `&categoria=${category}` : ""}`); }}>
            Ver todos os resultados
          </button>
        ) : <span>Busca respeita as suas permissões</span>}
      </div>
      </>
      )}
    </dialog>
  );
}
