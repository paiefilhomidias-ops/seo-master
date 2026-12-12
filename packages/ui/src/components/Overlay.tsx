"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { cn } from "../lib/cn";
import { Button, IconButton } from "./Button";

/* ---------------- Dialog (elemento nativo: foco preso e Esc sem bibliotecas) ---------------- */

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
};

export function Dialog({ open, onClose, title, description, children, footer, className }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // Id único por diálogo: diálogos aninhados (ex.: confirmação dentro de um formulário) mantêm o próprio nome acessível.
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby={titleId}
      className={cn(
        "m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line-strong bg-ink-850 p-0 text-fg shadow-lg backdrop:bg-black/70 open:animate-scale-in",
        className,
      )}
    >
      <div className="p-5">
        <h2 id={titleId} className="text-base font-semibold tracking-tight">{title}</h2>
        {description && <div className="mt-1.5 text-sm text-fg-muted">{description}</div>}
        {children && <div className="mt-4">{children}</div>}
      </div>
      {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirmar",
  tone = "danger",
  loading,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  tone?: "danger" | "primary";
  loading?: boolean;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant={tone === "danger" ? "danger" : "primary"} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}

/* ---------------- ActionMenu (menu de ações de um item) ---------------- */

export type ActionItem = { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean };

export function ActionMenu({ label = "Mais ações", items, align = "end", trigger }: { label?: string; items: ActionItem[]; align?: "start" | "end"; /** Gatilho com texto (padrão: ícone "…"). */ trigger?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])];
    const i = els.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    if (e.key === "Escape" || e.key === "Tab") setOpen(false);
  };

  return (
    <div ref={root} className="relative" onClick={(e) => e.stopPropagation()}>
      {trigger ? (
        <Button size="sm" variant="ghost" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {trigger}
        </Button>
      ) : (
        <IconButton size="icon-sm" label={label} aria-haspopup="menu" aria-expanded={open} icon={<MoreHorizontal size={16} />} onClick={() => setOpen((v) => !v)} />
      )}
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          onKeyDown={onKey}
          className={cn(
            "absolute top-full z-50 mt-1 min-w-44 rounded-lg border border-line-strong bg-ink-800 p-1 shadow-lg animate-scale-in",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm outline-none hover:bg-ink-700 focus-visible:bg-ink-700 disabled:opacity-45",
                item.danger ? "text-brand" : "text-fg",
              )}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- Popover (painel ancorado: notificações, atividades, perfil) ---------------- */

/**
 * Painel ancorado a um botão. Fecha com Esc, clique fora ou ao navegar; o foco
 * volta para o botão. `trigger` recebe as props de acessibilidade do gatilho.
 */
export function Popover({
  label,
  trigger,
  children,
  align = "end",
  className,
  open: controlled,
  onOpenChange,
}: {
  label: string;
  trigger: (p: { onClick: () => void; "aria-expanded": boolean; "aria-haspopup": "dialog"; "aria-controls": string; ref: (el: HTMLButtonElement | null) => void }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: "start" | "end";
  className?: string;
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
}) {
  const [inner, setInner] = useState(false);
  const open = controlled ?? inner;
  const set = (v: boolean) => (onOpenChange ? onOpenChange(v) : setInner(v));
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement | null>(null);
  const close = () => {
    set(false);
    btn.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && set(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    // Foco no primeiro elemento do painel (teclado).
    queueMicrotask(() => {
      const panel = box.current?.querySelector<HTMLElement>('[role="dialog"]');
      (panel?.querySelector<HTMLElement>("[data-autofocus]") ?? panel?.querySelector<HTMLElement>("button, a[href], input, select"))?.focus();
    });
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <div ref={box} className="relative">
      {trigger({ onClick: () => set(!open), "aria-expanded": open, "aria-haspopup": "dialog", "aria-controls": id, ref: (el) => (btn.current = el) })}
      {open && (
        <div
          id={id}
          role="dialog"
          aria-label={label}
          className={cn(
            "absolute top-full z-50 mt-2 flex max-h-[min(70vh,560px)] w-[min(380px,calc(100vw-16px))] flex-col overflow-hidden rounded-lg border border-line-strong bg-ink-900 shadow-lg animate-rise-in max-sm:fixed max-sm:inset-x-2 max-sm:top-14 max-sm:w-auto",
            align === "end" ? "right-0" : "left-0",
            className,
          )}
        >
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </div>
  );
}
