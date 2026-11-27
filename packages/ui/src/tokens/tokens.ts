/**
 * Tokens do Design System para uso fora do CSS (Agent Canvas, gráficos,
 * desktop, extensão, e-mails). Espelham `styles/theme.css`; um teste garante
 * que os dois nunca divergem.
 */
export const colors = {
  "ink-950": "#101010",
  "ink-900": "#161616",
  "ink-850": "#1c1c1c",
  "ink-800": "#252525",
  "ink-700": "#2e2e2e",
  "ink-600": "#3a3a3a",
  fg: "#ffffff",
  "fg-muted": "#b5b5b5",
  "fg-subtle": "#8f8f8f",
  "fg-disabled": "#5e5e5e",
  line: "#ffffff14",
  "line-strong": "#ffffff24",
  "line-focus": "#ffffff33",
  brand: "#d71920",
  "brand-hover": "#e0262d",
  "brand-active": "#b8141a",
  "brand-soft": "#d7192024",
  "brand-line": "#d7192066",
  success: "#2fa36b",
  "success-soft": "#2fa36b24",
  warning: "#d9a23a",
  "warning-soft": "#d9a23a24",
  danger: "#d71920",
  "danger-soft": "#d7192024",
  white: "#ffffff",
  black: "#101010",
} as const;

export const radius = { sm: 6, md: 10, lg: 14, xl: 20, "2xl": 28 } as const;

export const fonts = {
  sans: '"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
  display: '"Playfair Display", ui-serif, Georgia, serif',
} as const;

export const motion = {
  duration: { fast: 120, base: 200, slow: 320 },
  easing: { standard: "cubic-bezier(0.2, 0, 0, 1)", emphasized: "cubic-bezier(0.3, 0, 0, 1.1)" },
} as const;

/** Breakpoints (iguais aos padrões do Tailwind). */
export const breakpoints = { sm: 640, md: 768, lg: 1024, xl: 1280 } as const;

export type ColorToken = keyof typeof colors;
