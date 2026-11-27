"use client";
import { useState, type ReactNode } from "react";
import { MessageSquare, Pin, Plus, Search } from "lucide-react";
import { cn } from "../lib/cn";
import { Button } from "../components/Button";
import { useChatLayout } from "./AIChatLayout";

/* ---------------- ChatSidebar ---------------- */

export type ChatSidebarProps = {
  title?: string;
  onNewChat?: () => void;
  newChatLabel?: string;
  /** Recebe o termo de busca; o módulo decide como filtrar. */
  onSearch?: (query: string) => void;
  children: ReactNode;
  footer?: ReactNode;
};

export function ChatSidebar({ title = "Conversas", onNewChat, newChatLabel = "Nova conversa", onSearch, children, footer }: ChatSidebarProps) {
  const [q, setQ] = useState("");
  return (
    <div className="flex h-full w-full flex-col bg-ink-900">
      <div className="flex flex-col gap-3 p-3 pr-12 lg:pr-3">
        <div className="px-1 pt-1.5 text-xs font-medium uppercase tracking-wide text-fg-subtle">{title}</div>
        {onNewChat && (
          <Button variant="secondary" className="w-full justify-start" leftIcon={<Plus size={16} />} onClick={onNewChat}>
            {newChatLabel}
          </Button>
        )}
      </div>
      {onSearch && (
        <div className="px-3 pb-2">
          <label className="relative block">
            <span className="sr-only">Buscar conversas</span>
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                onSearch(e.target.value);
              }}
              placeholder="Buscar"
              className="h-8 w-full rounded-md border border-transparent bg-ink-850 pl-8 pr-2 text-sm text-fg placeholder:text-fg-subtle hover:border-line focus-visible:border-brand-line focus-visible:focus-ring"
            />
          </label>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">{children}</div>
      {footer && <div className="shrink-0 border-t border-line p-2">{footer}</div>}
    </div>
  );
}

/* ---------------- ChatHistory ---------------- */

export type ChatHistoryItem = {
  id: string;
  title: string;
  /** Ex.: nome do agente ou do projeto. */
  subtitle?: string;
  updatedAt: Date | string | number;
  pinned?: boolean;
};

export type ChatHistoryGroup = { label: string; items: ChatHistoryItem[] };

/** Agrupa conversas em Fixadas / Hoje / Ontem / Últimos 7 dias / Últimos 30 dias / Mais antigas. */
export function groupConversationsByDate(items: ChatHistoryItem[], now: Date = new Date()): ChatHistoryGroup[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  const buckets: [string, (t: number) => boolean][] = [
    ["Hoje", (t) => t >= startOfToday],
    ["Ontem", (t) => t >= startOfToday - day],
    ["Últimos 7 dias", (t) => t >= startOfToday - 7 * day],
    ["Últimos 30 dias", (t) => t >= startOfToday - 30 * day],
    ["Mais antigas", () => true],
  ];
  const sorted = [...items].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  const groups: ChatHistoryGroup[] = [];
  const pinned = sorted.filter((i) => i.pinned);
  if (pinned.length) groups.push({ label: "Fixadas", items: pinned });
  for (const [label] of buckets) groups.push({ label, items: [] });
  for (const item of sorted.filter((i) => !i.pinned)) {
    const t = new Date(item.updatedAt).getTime();
    const idx = buckets.findIndex(([, test]) => test(t));
    groups[(pinned.length ? 1 : 0) + idx]!.items.push(item);
  }
  return groups.filter((g) => g.items.length);
}

export type ChatHistoryProps = {
  groups: ChatHistoryGroup[];
  activeId?: string;
  onSelect: (id: string) => void;
  /** Ações por item (renomear, fixar, excluir) — exibidas ao passar o mouse. */
  renderActions?: (item: ChatHistoryItem) => ReactNode;
  emptyLabel?: string;
};

export function ChatHistory({ groups, activeId, onSelect, renderActions, emptyLabel = "Nenhuma conversa ainda" }: ChatHistoryProps) {
  const { setHistoryOpen } = useChatLayout();
  if (!groups.length) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-fg-subtle">
        <MessageSquare size={18} />
        {emptyLabel}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g.label}>
          <div className="px-2.5 pb-1 pt-2 text-xs text-fg-subtle">{g.label}</div>
          <ul className="flex flex-col gap-px">
            {g.items.map((item) => {
              const active = item.id === activeId;
              return (
                <li key={item.id} className="group/item relative has-[[aria-expanded=true]]:z-20">
                  <button
                    type="button"
                    aria-current={active || undefined}
                    onClick={() => {
                      onSelect(item.id);
                      setHistoryOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors duration-150",
                      "text-fg-muted hover:bg-ink-800 hover:text-fg focus-visible:focus-ring",
                      active && "bg-ink-800 text-fg",
                      renderActions && "pr-9",
                    )}
                  >
                    {item.pinned && <Pin size={13} className="text-fg-subtle" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.title}</span>
                      {item.subtitle && <span className="block truncate text-xs text-fg-subtle">{item.subtitle}</span>}
                    </span>
                  </button>
                  {renderActions && (
                    <div className="absolute right-1 top-1/2 -translate-y-1/2 opacity-100 transition-opacity md:opacity-0 md:group-hover/item:opacity-100 md:group-focus-within/item:opacity-100 md:has-[[aria-expanded=true]]:opacity-100">
                      {renderActions(item)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
