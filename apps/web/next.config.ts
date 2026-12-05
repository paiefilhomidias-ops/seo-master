import type { NextConfig } from "next";

/** Origem da API (Fastify). O navegador fala só com /api do próprio app: chaves e serviços ficam no backend. */
const API_ORIGIN = process.env.API_ORIGIN ?? "http://127.0.0.1:4000";

const config: NextConfig = {
  transpilePackages: ["@seo-master/ui", "@seo-master/module-ideas", "@seo-master/module-sigma", "@seo-master/module-agents", "@seo-master/module-canvas", "@seo-master/module-teams", "@seo-master/module-shorts", "@seo-master/module-workspace", "@seo-master/module-channels", "@seo-master/module-visual", "@seo-master/module-voice", "@seo-master/module-knowledge", "@seo-master/module-spyseo", "@seo-master/module-analytics", "@seo-master/module-telegram", "@seo-master/module-marketing", "@seo-master/module-automation", "@seo-master/module-plans", "@seo-master/module-admin", "@seo-master/contracts"],
  poweredByHeader: false,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
  },
};

export default config;
