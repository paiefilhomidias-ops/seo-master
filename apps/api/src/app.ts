import Fastify, { type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import { join } from "node:path";
import { AnthropicProvider, type AIProvider } from "@seo-master/ai";
import { createDb, type DbConfig, type DbHandle } from "@seo-master/db";
import { IdeaService, registerIdeaRoutes } from "@seo-master/module-ideas";
import { SigmaService, registerSigmaRoutes, registerSigmaSubscribers } from "@seo-master/module-sigma";
import { AgentRegistry, BUILTIN_AGENTS } from "@seo-master/agents";
import { OutboxDispatcher } from "@seo-master/events";
import type { SessionDTO } from "@seo-master/contracts";
import { createDevAuth, seedDevUsers, UnauthorizedError, type Session } from "./auth";
import type { Config } from "./config";
import { registerFileRoutes } from "./files";
import { LocalDiskStorage, type FileStorage } from "./storage";

declare module "fastify" {
  interface FastifyRequest {
    session?: Session;
  }
  interface FastifyInstance {
    sigma: SigmaService;
    events: OutboxDispatcher;
  }
}

export type AppOverrides = { ai?: AIProvider; storage?: FileStorage; db?: DbConfig; /** Desliga o processamento automático em segundo plano (testes). */ background?: boolean };

export async function buildApp(config: Config, overrides: AppOverrides = {}) {
  const app = Fastify({
    logger: config.NODE_ENV === "test" ? false : { level: "info", redact: ["req.headers.cookie", "req.headers.authorization"] },
    bodyLimit: 1_000_000,
  });

  const dbConfig: DbConfig =
    overrides.db ?? (config.DATABASE_URL ? { kind: "postgres", url: config.DATABASE_URL } : { kind: "pglite", dataDir: join(config.DATA_DIR, "pg") });
  const handle: DbHandle = await createDb(dbConfig);

  const ai = overrides.ai ?? new AnthropicProvider({ apiKey: config.ANTHROPIC_API_KEY, model: config.SEO_MASTER_AI_MODEL });
  const storage = overrides.storage ?? new LocalDiskStorage(join(config.DATA_DIR, "uploads"));

  if (config.AUTH_MODE !== "dev") throw new Error("AUTH_MODE=supabase será implementado no bloco de autenticação.");
  await seedDevUsers(handle.db);
  const resolveSession = createDevAuth(handle.db);

  // Agentes registrados na plataforma. Novos módulos acrescentam os seus aqui.
  const registry = new AgentRegistry(BUILTIN_AGENTS);
  const sigma = new SigmaService({ db: handle.db, ai, registry }, app.log);
  const events = new OutboxDispatcher(handle.db, app.log);
  registerSigmaSubscribers(events, sigma);
  app.decorate("sigma", sigma);
  app.decorate("events", events);
  if (overrides.background !== false) {
    app.addHook("onReady", async () => {
      events.start();
      const resumed = await sigma.runner.resumeAll();
      if (resumed) app.log.info({ resumed }, "projetos do Sigma retomados");
    });
  }
  // Encerramento ordenado: para eventos, espera o motor e só então fecha o banco.
  app.addHook("onClose", async () => {
    await events.stop();
    await sigma.runner.idle();
    await handle.close();
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

  await app.register(
    async (api) => {
      api.addHook("preHandler", async (req, reply) => {
        try {
          req.session = await resolveSession(req);
        } catch (e) {
          if (e instanceof UnauthorizedError) return reply.code(401).send({ error: { code: "unauthorized", message: "Faça login." } });
          throw e;
        }
      });
      const getSession = (req: FastifyRequest) => req.session!;

      api.get("/session", async (req): Promise<SessionDTO> => {
        const s = getSession(req);
        return { user: { id: s.userId, name: s.name, email: s.email }, workspace: { id: s.workspaceId, name: s.workspaceName }, aiConfigured: ai.available };
      });
      registerFileRoutes(api, { db: handle.db, storage, getSession });
      registerIdeaRoutes(api, { service: new IdeaService({ db: handle.db, ai, files: storage }), getActor: getSession });
      registerSigmaRoutes(api, { service: sigma, getActor: getSession });
    },
    { prefix: "/api" },
  );

  app.setErrorHandler((error, req, reply) => {
    req.log.error({ err: error }, "erro não tratado");
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    reply.code(status).send({
      error: { code: status >= 500 ? "internal_error" : "bad_request", message: status >= 500 ? "Erro interno." : (error as Error).message },
    });
  });

  return app;
}
