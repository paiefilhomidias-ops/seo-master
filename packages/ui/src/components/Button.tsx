"use client";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/cn";
import { Spinner } from "./Feedback";

export const buttonVariants = cva(
  [
    "relative inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium select-none",
    "transition-[background-color,border-color,color,transform,box-shadow] duration-150 ease-standard",
    "active:scale-[0.98] focus-visible:focus-ring",
    "disabled:pointer-events-none disabled:opacity-45",
    "aria-busy:cursor-progress",
  ],
  {
    variants: {
      variant: {
        /** Ação principal da tela. No máximo uma por contexto. */
        primary:
          "bg-brand text-white hover:bg-brand-hover active:bg-brand-active shadow-sm disabled:bg-ink-700 disabled:text-fg-disabled disabled:opacity-100 disabled:shadow-none",
        /** Ação secundária, sobre superfície. */
        secondary: "bg-ink-800 text-fg border border-line hover:bg-ink-700 hover:border-line-strong active:bg-ink-600",
        /** Contorno discreto. */
        outline: "border border-line-strong text-fg hover:bg-ink-800 active:bg-ink-700",
        /** Sem fundo — barras de ferramentas, ações de mensagem. */
        ghost: "text-fg-muted hover:text-fg hover:bg-ink-800 active:bg-ink-700",
        /** Ações destrutivas. */
        danger: "border border-brand-line text-brand hover:bg-danger-soft active:bg-brand-soft",
      },
      size: {
        sm: "h-8 px-3 text-sm rounded-md",
        md: "h-10 px-4 text-sm rounded-md",
        lg: "h-12 px-6 text-base rounded-lg",
        icon: "size-9 rounded-md",
        "icon-sm": "size-7 rounded-sm",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & {
    loading?: boolean;
    leftIcon?: ReactNode;
    rightIcon?: ReactNode;
  };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, loading, leftIcon, rightIcon, children, disabled, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Spinner size={14} /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </button>
  );
});

export type IconButtonProps = Omit<ButtonProps, "leftIcon" | "rightIcon" | "children"> & {
  /** Obrigatório: botões só com ícone precisam de nome acessível. */
  label: string;
  icon: ReactNode;
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, variant = "ghost", size = "icon", loading, ...props },
  ref,
) {
  return (
    <Button ref={ref} variant={variant} size={size} aria-label={label} title={label} loading={loading} {...props}>
      {!loading && icon}
    </Button>
  );
});
