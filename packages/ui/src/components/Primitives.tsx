import { forwardRef, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Bot } from "lucide-react";
import { cn } from "../lib/cn";

/* ---------------- Badge ---------------- */

const badgeVariants = cva("inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-xs font-medium", {
  variants: {
    tone: {
      neutral: "border-line bg-ink-800 text-fg-muted",
      brand: "border-brand-line bg-brand-soft text-fg",
      success: "border-success/40 bg-success-soft text-success",
      warning: "border-warning/40 bg-warning-soft text-warning",
      outline: "border-line-strong text-fg-muted",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export function Badge({ tone, className, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

/* ---------------- Campos ---------------- */

export const fieldBase =
  "w-full rounded-md border border-line bg-ink-800 text-fg placeholder:text-fg-subtle transition-[border-color,box-shadow] duration-150 hover:border-line-strong focus-visible:border-brand-line focus-visible:focus-ring disabled:opacity-45 aria-invalid:border-brand";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn(fieldBase, "h-10 px-3 text-sm", className)} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...props },
  ref,
) {
  return <textarea ref={ref} className={cn(fieldBase, "min-h-24 px-3 py-2 text-sm", className)} {...props} />;
});

/** Label + controle + dica/erro, com ligações de acessibilidade. */
export function Field({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-fg">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-brand">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-fg-subtle">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/* ---------------- Avatar ---------------- */

export function Avatar({
  name,
  src,
  kind = "user",
  size = 28,
  className,
}: {
  name: string;
  src?: string;
  kind?: "user" | "agent" | "sigma";
  size?: number;
  className?: string;
}) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
  const styles = {
    user: "bg-ink-700 text-fg",
    agent: "bg-ink-800 border border-line text-fg-muted",
    sigma: "bg-ink-950 border border-brand-line text-brand",
  };
  return (
    <span
      className={cn("inline-grid shrink-0 place-items-center overflow-hidden rounded-md font-semibold", styles[kind], className)}
      style={{ width: size, height: size, fontSize: size * 0.4 }}
      aria-hidden
    >
      {src ? (
        <img src={src} alt="" className="size-full object-cover" />
      ) : kind === "agent" ? (
        <Bot size={size * 0.55} />
      ) : kind === "sigma" ? (
        <span className="font-display italic text-[1.35em] leading-none">Σ</span>
      ) : (
        initials
      )}
    </span>
  );
}

/* ---------------- Kbd / Divider ---------------- */

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-line bg-ink-800 px-1 font-sans text-[11px] text-fg-subtle", className)}
      {...props}
    />
  );
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cn("border-0 border-t border-line", className)} />;
}

/* ---------------- Tooltip (CSS, sem dependências) ---------------- */

export function Tooltip({
  content,
  side = "top",
  children,
  className,
}: {
  content: ReactNode;
  side?: "top" | "right" | "bottom";
  children: ReactNode;
  className?: string;
}) {
  const pos = {
    top: "bottom-full left-1/2 -translate-x-1/2 mb-2",
    bottom: "top-full left-1/2 -translate-x-1/2 mt-2",
    right: "left-full top-1/2 -translate-y-1/2 ml-2",
  };
  return (
    <span className={cn("group/tt relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-50 whitespace-nowrap rounded-sm border border-line bg-ink-800 px-2 py-1 text-xs text-fg shadow-md",
          "opacity-0 transition-opacity duration-150 delay-0 group-hover/tt:opacity-100 group-hover/tt:delay-300 group-focus-within/tt:opacity-100",
          pos[side],
        )}
      >
        {content}
      </span>
    </span>
  );
}

/* ---------------- AgentAvatar ---------------- */

/** Avatar de agente: ícone minimalista sobre superfície grafite com filete de destaque. */
export function AgentAvatar({ icon, size = 40, className, active = true }: { icon: ReactNode; size?: number; className?: string; active?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-grid shrink-0 place-items-center rounded-lg border bg-graphite text-fg",
        active ? "border-line-strong" : "border-line text-fg-subtle opacity-70",
        className,
      )}
      style={{ width: size, height: size }}
    >
      {icon}
      {active && <span className="absolute -bottom-px left-1/2 h-px w-1/2 -translate-x-1/2 bg-brand" />}
    </span>
  );
}
