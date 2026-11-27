import type { SVGProps } from "react";
import { cn } from "../lib/cn";

type MarkProps = SVGProps<SVGSVGElement> & {
  size?: number;
  title?: string;
  /** Oculta o símbolo de leitores de tela quando há texto ao lado. */
  decorative?: boolean;
};

/**
 * Símbolo do SEO Master: triângulo vermelho apontado para a direita com um
 * triângulo branco menor dentro, deslocado para trás — leitura de avanço.
 * Sem cantos arredondados nem moldura retangular, para não lembrar o botão
 * de reprodução do YouTube.
 */
export function LogoMark({ size = 28, title = "SEO Master", decorative, className, ...props }: MarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": title })}
      className={cn("shrink-0", className)}
      {...props}
    >
      <path d="M3 2.5 L30 16 L3 29.5 Z" fill="#D71920" />
      <path d="M8.5 10 L20.5 16 L8.5 22 Z" fill="#FFFFFF" />
    </svg>
  );
}

type LogoProps = { size?: "sm" | "md" | "lg"; showWordmark?: boolean; className?: string };

const sizes = {
  sm: { mark: 20, text: "text-sm" },
  md: { mark: 26, text: "text-base" },
  lg: { mark: 40, text: "text-2xl" },
} as const;

/** Símbolo + nome. Use `showWordmark={false}` na sidebar recolhida. */
export function Logo({ size = "md", showWordmark = true, className }: LogoProps) {
  const s = sizes[size];
  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <LogoMark size={s.mark} decorative={showWordmark} />
      {showWordmark && (
        <span className={cn(s.text, "font-semibold tracking-tight text-fg")}>
          SEO <span className="font-normal text-fg-muted">Master</span>
        </span>
      )}
    </span>
  );
}
