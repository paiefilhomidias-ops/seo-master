import type { NextConfig } from "next";

/** Origem da API (Fastify). O navegador fala só com /api do próprio app: chaves e serviços ficam no backend. */
const API_ORIGIN = process.env.API_ORIGIN ?? "http://127.0.0.1:4000";

const production = process.env.NODE_ENV === "production";
/**
 * Cabeçalhos de segurança das páginas (Bloco 28). A CSP vale em produção (o modo de desenvolvimento
 * do Next precisa de eval); scripts e estilos só da própria origem, nada de frames de terceiros.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(production
    ? [
        { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        {
          key: "Content-Security-Policy",
          value: [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob: https://i.ytimg.com https://yt3.ggpht.com https://*.googleusercontent.com",
            "media-src 'self' blob:",
            "font-src 'self' data:",
            "connect-src 'self'",
            "frame-ancestors 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "object-src 'none'",
          ].join("; "),
        },
      ]
    : []),
];

const config: NextConfig = {
  transpilePackages: ["@seo-master/ui", "@seo-master/module-ideas", "@seo-master/module-sigma", "@seo-master/module-agents", "@seo-master/module-canvas", "@seo-master/module-teams", "@seo-master/module-shorts", "@seo-master/module-workspace", "@seo-master/module-channels", "@seo-master/module-visual", "@seo-master/module-voice", "@seo-master/module-knowledge", "@seo-master/module-files", "@seo-master/module-spyseo", "@seo-master/module-analytics", "@seo-master/module-telegram", "@seo-master/module-marketing", "@seo-master/module-automation", "@seo-master/module-plans", "@seo-master/module-admin", "@seo-master/module-security", "@seo-master/contracts"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
  },
};

export default config;
