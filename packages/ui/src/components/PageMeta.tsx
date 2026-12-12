"use client";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Crumb } from "./Navigation";

/**
 * Título e trilha da página atual para o cabeçalho global (Bloco 31).
 * Páginas e módulos informam o contexto com `usePageMeta`; sem isso, o
 * cabeçalho usa o nome do módulo da rota.
 */
export type PageMeta = { title?: string; breadcrumbs?: Crumb[] };
type Ctx = { meta: PageMeta | null; set: (m: PageMeta | null) => void };
const PageMetaContext = createContext<Ctx | null>(null);

export function PageMetaProvider({ children }: { children: ReactNode }) {
  const [meta, set] = useState<PageMeta | null>(null);
  const value = useMemo(() => ({ meta, set }), [meta]);
  return <PageMetaContext.Provider value={value}>{children}</PageMetaContext.Provider>;
}

/** Informa título e trilha enquanto o componente estiver na tela. Fora do provedor, não faz nada. */
export function usePageMeta(meta: PageMeta | null) {
  const ctx = useContext(PageMetaContext);
  const key = JSON.stringify(meta);
  useEffect(() => {
    if (!ctx || !meta) return;
    ctx.set(meta);
    return () => ctx.set(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export function useCurrentPageMeta() {
  return useContext(PageMetaContext)?.meta ?? null;
}
