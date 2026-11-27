"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../lib/cn";

export type SelectOption = {
  value: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  meta?: ReactNode;
  disabled?: boolean;
};

export type SelectProps = {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  /** Nome acessível do controle. */
  label: string;
  /** Conteúdo do gatilho; padrão: rótulo da opção selecionada. */
  renderTrigger?: (selected: SelectOption | undefined) => ReactNode;
  /** Título opcional no topo da lista. */
  heading?: string;
  align?: "start" | "end";
  placement?: "top" | "bottom";
  className?: string;
  triggerClassName?: string;
};

/**
 * Lista suspensa acessível (padrão listbox) usada por ModelSelector,
 * AgentSelector e qualquer módulo que precise escolher uma opção.
 * Teclado: ↑ ↓ Home End navegam, Enter/Espaço selecionam, Esc fecha.
 */
export function Select({
  options,
  value,
  onChange,
  label,
  renderTrigger,
  heading,
  align = "start",
  placement = "top",
  className,
  triggerClassName,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    listRef.current?.focus();
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const openList = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const choose = (i: number) => {
    const opt = options[i];
    if (!opt || opt.disabled) return;
    onChange(opt.value);
    close();
  };

  const move = (dir: 1 | -1) => {
    setActive((cur) => {
      let next = cur;
      for (let n = 0; n < options.length; n++) {
        next = (next + dir + options.length) % options.length;
        if (!options[next]?.disabled) return next;
      }
      return cur;
    });
  };

  const onListKey = (e: KeyboardEvent) => {
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); move(1); break;
      case "ArrowUp": e.preventDefault(); move(-1); break;
      case "Home": e.preventDefault(); setActive(0); break;
      case "End": e.preventDefault(); setActive(options.length - 1); break;
      case "Enter":
      case " ": e.preventDefault(); choose(active); break;
      case "Escape": e.preventDefault(); close(); break;
      case "Tab": close(false); break;
    }
  };

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${label}: ${selected?.label ?? "nenhum"}`}
        onClick={() => (open ? close() : openList())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            openList();
          }
        }}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm text-fg-muted transition-colors duration-150",
          "hover:bg-ink-700 hover:text-fg focus-visible:focus-ring",
          open && "bg-ink-700 text-fg",
          triggerClassName,
        )}
      >
        {renderTrigger ? renderTrigger(selected) : (
          <>
            {selected?.icon}
            <span className="max-w-40 truncate">{selected?.label ?? label}</span>
          </>
        )}
        <ChevronDown size={14} className={cn("transition-transform duration-200", open && "rotate-180")} />
      </button>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label={heading ?? label}
          aria-activedescendant={`${listId}-${active}`}
          onKeyDown={onListKey}
          className={cn(
            "absolute z-50 w-72 max-w-[calc(100vw-2rem)] origin-bottom rounded-lg border border-line-strong bg-ink-800 p-1 shadow-lg outline-none animate-scale-in",
            placement === "top" ? "bottom-full mb-2" : "top-full mt-2 origin-top",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {heading && (
            <li role="presentation" className="px-2.5 pt-1.5 pb-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">
              {heading}
            </li>
          )}
          {options.map((opt, i) => {
            const isSel = opt.value === value;
            return (
              <li
                key={opt.value}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={isSel}
                aria-disabled={opt.disabled || undefined}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(i)}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-sm",
                  i === active && "bg-ink-700",
                  opt.disabled && "cursor-not-allowed opacity-45",
                )}
              >
                {opt.icon && <span className="mt-0.5 text-fg-muted">{opt.icon}</span>}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-fg">
                    <span className="truncate">{opt.label}</span>
                    {opt.meta}
                  </span>
                  {opt.description && <span className="mt-0.5 block text-xs text-fg-subtle">{opt.description}</span>}
                </span>
                {isSel && <Check size={16} className="mt-0.5 text-brand" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
