import type { ElementType } from "react";
import { cn } from "../lib/cn";

type SloganProps = {
  as?: ElementType;
  className?: string;
  /** Texto do slogan. Padrão: o slogan oficial. */
  children?: string;
};

/** Slogan oficial em Playfair Display Italic, branco, com sublinhado vermelho animado. */
export function Slogan({ as: Tag = "h1", className, children = "Cresça o seu Império" }: SloganProps) {
  return (
    <Tag
      className={cn(
        "font-display text-[2.125rem] leading-tight italic font-medium text-fg tracking-tight sm:text-5xl",
        "relative inline-block pb-3",
        className,
      )}
    >
      {children}
      <span
        aria-hidden
        className="absolute inset-x-[6%] bottom-0 h-[3px] origin-left rounded-full bg-brand animate-underline"
      />
    </Tag>
  );
}
