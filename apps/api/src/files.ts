import type { FastifyInstance, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { files, withUser, type Database } from "@seo-master/db";
import type { AttachmentDTO } from "@seo-master/contracts";
import { IntakeError, type FileCore } from "@seo-master/files";
import type { Session } from "./auth";
import type { FileStorage } from "./storage";

/** Tipos que podem ser exibidos no navegador (avatares e imagens). */
const VIEWABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

export function registerFileRoutes(
  app: FastifyInstance,
  deps: { db: Database; storage: FileStorage; core: FileCore; getSession: (req: FastifyRequest) => Session },
) {
  /** Conteúdo de imagens do workspace (RLS). Nunca de arquivo bloqueado pela verificação de segurança. */
  app.get("/files/:id/content", async (req, reply) => {
    const session = deps.getSession(req);
    const { id } = req.params as { id: string };
    if (!/^[0-9a-f-]{36}$/.test(id)) return reply.code(400).send({ error: { code: "validation_error", message: "Arquivo inválido." } });
    const [row] = await withUser(deps.db, session.userId, (tx) => tx.select().from(files).where(eq(files.id, id)));
    if (!row || row.deletedAt || row.purgedAt || row.status === "blocked" || (row.scan as { verdict?: string }).verdict === "blocked" || !VIEWABLE.has(row.mimeType)) {
      return reply.code(404).send({ error: { code: "not_found", message: "Arquivo não encontrado." } });
    }
    const data = await deps.storage.read(row.storageKey);
    return reply
      .header("content-type", row.mimeType)
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .header("cache-control", "private, max-age=3600")
      .send(data);
  });

  /**
   * Anexos (conversas, Sigma, Idea Studio): passam pelo núcleo de arquivos — tipo real conferido,
   * verificação de segurança, cota do plano e deduplicação. O arquivo também aparece em Arquivos.
   */
  app.post("/files", async (req, reply) => {
    const session = deps.getSession(req);
    const part = await req.file();
    if (!part) return reply.code(400).send({ error: { code: "validation_error", message: "Nenhum arquivo enviado." } });
    try {
      const row = await deps.core.ingest(session, { stream: part.file, name: part.filename, mimeType: part.mimetype, truncated: () => part.file.truncated }, { origin: "conversation" });
      const dto: AttachmentDTO = { id: row.id, name: row.name, mimeType: row.mimeType, size: row.size };
      return reply.code(201).send(dto);
    } catch (e) {
      if (e instanceof IntakeError) {
        const code = e.reason === "size" || e.reason === "quota" ? 413 : e.reason === "unavailable" ? 503 : 415;
        return reply.code(code).send({ error: { code: e.reason === "quota" ? "quota_exceeded" : "validation_error", message: e.message } });
      }
      throw e;
    }
  });
}
