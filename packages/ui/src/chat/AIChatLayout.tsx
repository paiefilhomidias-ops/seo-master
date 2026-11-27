"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { History, X } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "../components/Button";

type LayoutState = { historyOpen: boolean; setHistoryOpen: (v: boolean) => void; hasHistory: boolean };
const ChatLayoutContext = createContext<LayoutState>({ historyOpen: false, setHistoryOpen: () => {}, hasHistory: false });
export const useChatLayout = () => useContext(ChatLayoutContext);

export type AIChatLayoutProps = {
  /** Painel de histórico (normalmente <ChatSidebar>). Omitir em chats sem histórico. */
  history?: ReactNode;
  /** Cabeçalho do chat (normalmente <ChatHeader>). */
  header?: ReactNode;
  /** Mensagens da conversa. */
  children?: ReactNode;
  /** Campo de mensagem (normalmente <ChatComposer>). */
  composer: ReactNode;
  /** Quando true, mostra `emptyState` com o composer centralizado (tela inicial). */
  isEmpty?: boolean;
  emptyState?: ReactNode;
  /** Muda quando chega conteúdo novo — mantém a rolagem presa ao fim. */
  scrollKey?: unknown;
  /** Texto pequeno abaixo do composer (avisos, créditos). */
  footnote?: ReactNode;
  className?: string;
};

/**
 * Estrutura comum a TODOS os chats de IA do SEO Master.
 * Histórico à esquerda (gaveta no mobile), conversa central ampla,
 * composer fixo embaixo. Módulos personalizam pelos slots, não pelo layout.
 */
export function AIChatLayout({
  history,
  header,
  children,
  composer,
  isEmpty,
  emptyState,
  scrollKey,
  footnote,
  className,
}: AIChatLayoutProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinned.current) el.scrollTo({ top: el.scrollHeight });
  }, [scrollKey]);

  return (
    <ChatLayoutContext.Provider value={{ historyOpen, setHistoryOpen, hasHistory: !!history }}>
      <div className={cn("flex h-full min-h-0", className)}>
        {history && (
          <>
            <div className="hidden w-72 shrink-0 border-r border-line lg:flex">{history}</div>
            {historyOpen && (
              <div className="fixed inset-0 z-40 lg:hidden">
                <div className="absolute inset-0 bg-black/70 animate-fade-in" onClick={() => setHistoryOpen(false)} aria-hidden />
                <div className="absolute inset-y-0 left-0 flex w-80 max-w-[88vw] flex-col border-r border-line bg-ink-900 shadow-lg animate-fade-in">
                  <div className="absolute right-2 top-2 z-10">
                    <IconButton label="Fechar histórico" icon={<X size={18} />} onClick={() => setHistoryOpen(false)} />
                  </div>
                  {history}
                </div>
              </div>
            )}
          </>
        )}

        <section className="relative flex min-w-0 flex-1 flex-col bg-glow">
          {header}
          {isEmpty ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-10">
              <div className="mx-auto my-auto w-full max-w-3xl">
                {emptyState}
                <div className="mt-8">{composer}</div>
                {footnote && <div className="mt-3 text-center text-xs text-fg-subtle">{footnote}</div>}
              </div>
            </div>
          ) : (
            <>
              <div
                ref={scrollRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                }}
                className="min-h-0 flex-1 overflow-y-auto"
              >
                <div role="log" aria-live="polite" className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-8 sm:px-6">
                  {children}
                </div>
              </div>
              <div className="shrink-0 bg-gradient-to-t from-ink-950 from-60% to-transparent px-4 pb-4 pt-2 sm:px-6">
                <div className="mx-auto w-full max-w-3xl">
                  {composer}
                  {footnote && <div className="mt-2 text-center text-xs text-fg-subtle">{footnote}</div>}
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </ChatLayoutContext.Provider>
  );
}

/** Cabeçalho do chat: título, contexto e ações. Inclui o botão de histórico no mobile. */
export function ChatHeader({ title, subtitle, actions }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  const { hasHistory, setHistoryOpen } = useChatLayout();
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-3 sm:px-4">
      {hasHistory && (
        <IconButton className="lg:hidden" label="Abrir histórico" icon={<History size={18} />} onClick={() => setHistoryOpen(true)} />
      )}
      <div className="min-w-0 flex-1">
        {title && <div className="truncate text-sm font-medium text-fg">{title}</div>}
        {subtitle && <div className="truncate text-xs text-fg-subtle">{subtitle}</div>}
      </div>
      {actions && <div className="flex items-center gap-1">{actions}</div>}
    </div>
  );
}
