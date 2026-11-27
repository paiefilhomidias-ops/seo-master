import { forwardRef, type HTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/cn";

const cardVariants = cva("relative rounded-lg border bg-ink-850 text-fg", {
  variants: {
    variant: {
      default: "border-line",
      /** Clicável: realça a borda e eleva levemente. */
      interactive:
        "border-line cursor-pointer transition-[border-color,background-color,transform] duration-200 ease-standard hover:border-line-strong hover:bg-ink-800 active:scale-[0.995] focus-visible:focus-ring",
      /** Destaque tecnológico: filete de luz no topo, gradiente grafite. */
      highlight:
        "border-line-strong bg-graphite before:absolute before:inset-x-6 before:top-0 before:h-px before:hairline-top before:content-['']",
      /** Seleção ativa. */
      selected: "border-brand-line bg-ink-800",
    },
    padding: { none: "", sm: "p-3", md: "p-5", lg: "p-6" },
  },
  defaultVariants: { variant: "default", padding: "md" },
});

export type CardProps = HTMLAttributes<HTMLDivElement> & VariantProps<typeof cardVariants>;

export const Card = forwardRef<HTMLDivElement, CardProps>(function Card({ className, variant, padding, ...props }, ref) {
  return <div ref={ref} className={cn(cardVariants({ variant, padding }), className)} {...props} />;
});

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("mb-4 flex items-start justify-between gap-3", className)} {...props} />;
}
export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-base font-medium tracking-tight text-fg", className)} {...props} />;
}
export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-fg-subtle", className)} {...props} />;
}
export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("mt-5 flex items-center gap-2 border-t border-line pt-4", className)} {...props} />;
}
