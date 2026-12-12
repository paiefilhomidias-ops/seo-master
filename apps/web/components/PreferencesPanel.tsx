"use client";
import { useEffect } from "react";
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS } from "@seo-master/contracts";
import { Button, Card, CardDescription, CardHeader, CardTitle, ErrorState, InlineAlert, LoadingState, SegmentedControl, errorMessage } from "@seo-master/ui";
import { ArrowDown, ArrowUp, StarOff } from "@seo-master/ui/icons";
import { findModule, navGroups } from "@/lib/modules";
import { usePreferences, useSavePreferences } from "@/lib/nav";

const checkbox = "size-4 shrink-0 accent-[var(--color-brand)] focus-visible:focus-ring";

/**
 * Preferências da interface (Bloco 31), salvas por usuário no servidor:
 * favoritos, grupos da barra lateral, notificações e visualização.
 */
export function PreferencesPanel() {
  const prefs = usePreferences();
  const save = useSavePreferences();

  // Âncoras (#favoritos, #notificacoes) vindas de outras telas.
  useEffect(() => {
    if (!prefs.data) return;
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(`pref-${id}`)?.scrollIntoView({ block: "start" });
  }, [prefs.data]);

  if (prefs.isPending) return <LoadingState />;
  if (prefs.isError) return <ErrorState description={errorMessage(prefs.error)} onRetry={() => prefs.refetch()} />;
  const p = prefs.data;
  const favs = p.favorites.map((s) => ({ slug: s, mod: findModule(s) }));
  const move = (i: number, d: -1 | 1) => {
    const list = [...p.favorites];
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    save.mutate({ favorites: list });
  };
  const muted = new Set(p.notifications.muted);

  return (
    <div className="flex flex-col gap-4" data-testid="preferences-panel">
      {save.isError && <InlineAlert tone="danger">Não foi possível salvar: {errorMessage(save.error)}</InlineAlert>}

      <Card id="pref-favoritos">
        <CardHeader>
          <CardTitle>Favoritos</CardTitle>
          <CardDescription>Aparecem no topo da barra lateral e da pesquisa. Marque com a estrela ao lado do nome de qualquer módulo.</CardDescription>
        </CardHeader>
        {favs.length ? (
          <ul className="flex flex-col gap-1">
            {favs.map(({ slug, mod }, i) => (
              <li key={slug} className="flex items-center gap-2 rounded-md border border-line px-3 py-2">
                {mod && <span aria-hidden className="text-fg-muted"><mod.icon size={15} /></span>}
                <span className="flex-1 truncate text-sm text-fg">{mod?.label ?? slug}</span>
                <Button size="icon-sm" variant="ghost" aria-label={`Mover ${mod?.label ?? slug} para cima`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></Button>
                <Button size="icon-sm" variant="ghost" aria-label={`Mover ${mod?.label ?? slug} para baixo`} disabled={i === favs.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></Button>
                <Button size="icon-sm" variant="ghost" aria-label={`Remover ${mod?.label ?? slug} dos favoritos`} onClick={() => save.mutate({ favorites: p.favorites.filter((s) => s !== slug) })}><StarOff size={14} /></Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-subtle">Nenhum favorito ainda.</p>
        )}
      </Card>

      <Card id="pref-barra-lateral">
        <CardHeader>
          <CardTitle>Barra lateral</CardTitle>
          <CardDescription>Escolha quais categorias começam abertas. O grupo da página atual sempre fica aberto.</CardDescription>
        </CardHeader>
        <div className="grid gap-2 sm:grid-cols-2">
          {navGroups.map((g) => (
            <label key={g.id} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md border border-line px-3 text-sm text-fg">
              <input
                type="checkbox"
                className={checkbox}
                checked={!p.sidebar.collapsedGroups.includes(g.id)}
                onChange={(e) => save.mutate({ sidebar: { collapsedGroups: e.target.checked ? p.sidebar.collapsedGroups.filter((x) => x !== g.id) : [...p.sidebar.collapsedGroups, g.id] } })}
              />
              {g.label}
            </label>
          ))}
        </div>
        {p.recentModules.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
            Recentes: {p.recentModules.map((s) => findModule(s)?.label ?? s).join(" · ")}
            <Button size="sm" variant="ghost" onClick={() => save.mutate({ recentModules: [] })}>Limpar recentes</Button>
          </div>
        )}
      </Card>

      <Card id="pref-notificacoes">
        <CardHeader>
          <CardTitle>Notificações</CardTitle>
          <CardDescription>Desative as categorias que você não quer receber. Aprovações e alertas de segurança são sempre enviados.</CardDescription>
        </CardHeader>
        <ul className="flex flex-col gap-1.5">
          {NOTIFICATION_CATEGORIES.map((c) => {
            const meta = NOTIFICATION_CATEGORY_LABELS[c];
            const on = !muted.has(c);
            return (
              <li key={c}>
                <label className="flex cursor-pointer items-start gap-3 rounded-md border border-line px-3 py-2.5">
                  <input
                    type="checkbox"
                    className={`${checkbox} mt-0.5`}
                    checked={on || !meta.mutable}
                    disabled={!meta.mutable}
                    data-testid={`mute-${c}`}
                    onChange={(e) => save.mutate({ notifications: { muted: e.target.checked ? p.notifications.muted.filter((x) => x !== c) : [...p.notifications.muted, c] } })}
                  />
                  <span className="flex flex-col">
                    <span className="text-sm text-fg">{meta.label}{!meta.mutable && <span className="ml-1.5 text-xs text-fg-subtle">(obrigatória)</span>}</span>
                    <span className="text-xs text-fg-subtle">{meta.description}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card id="pref-visualizacao">
        <CardHeader>
          <CardTitle>Visualização</CardTitle>
          <CardDescription>Aplicadas em todos os seus dispositivos.</CardDescription>
        </CardHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-fg">Densidade</span>
            <SegmentedControl label="Densidade" value={p.view.density} onChange={(v) => save.mutate({ view: { density: v as "comfortable" | "compact" } })} options={[{ value: "comfortable", label: "Confortável" }, { value: "compact", label: "Compacta" }]} />
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-fg">
            <input type="checkbox" className={checkbox} checked={p.view.reduceMotion} onChange={(e) => save.mutate({ view: { reduceMotion: e.target.checked } })} data-testid="reduce-motion" />
            Reduzir animações
          </label>
        </div>
      </Card>
    </div>
  );
}
