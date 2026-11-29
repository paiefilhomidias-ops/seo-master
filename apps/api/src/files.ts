import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { files, withUser, type Database } from "@seo-master/db";
import type { AttachmentDTO } from "@seo-master/contracts";
import type { Session } from "./auth";
import type { FileStorage } from "./storage";

/** Tipos aceitos como anexo/referência. */
const ALLOWED = new Set([
  "text/plain", "text/markdown", "text/csv", "application/json", "application/pdf",
  "image/png", "image/jpeg", "image/gif", "image/webp",
  "audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4", "video/mp4", "video/quicktime", "video/webm",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
const TEXT_TYPES = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);
const EXT_TYPES: Record<string, string> = { md: "text/markdown", markdown: "text/markdown", txt: "text/plain", csv: "text/csv", json: "application/json", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
const MAX_EXCERPT = 100_000;

function detectType(name: string, declared: string) {
  if (declared && declared !== "application/octet-stream") return declared;
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_TYPES[ext] ?? declared;
}

/** Assinaturas mínimas para não confiar só no tipo declarado. */
function contentMatches(type: string, buf: Buffer) {
  const starts = (...bytes: number[]) => bytes.every((b, i) => buf[i] === b);
  if (type === "application/pdf") return buf.subarray(0, 5).toString() === "%PDF-";
  if (type === "image/png") return starts(0x89, 0x50, 0x4e, 0x47);
  if (type === "image/jpeg") return starts(0xff, 0xd8, 0xff);
  if (type === "image/gif") return buf.subarray(0, 4).toString() === "GIF8";
  if (type === "image/webp") return buf.subarray(8, 12).toString() === "WEBP";
  if (TEXT_TYPES.has(type)) return !buf.subarray(0, 8000).includes(0);
  return true;
}

/** Tipos que podem ser exibidos no navegador (avatares e imagens). */
const VIEWABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

export function registerFileRoutes(
  app: FastifyInstance,
  deps: { db: Database; storage: FileStorage; getSession: (req: FastifyRequest) => Session },
) {
  /** Conteúdo de imagens do workspace (RLS). SVG só existe se gerado e sanitizado no servidor. */
  app.get("/files/:id/content", async (req, reply) => {
    const session = deps.getSession(req);
    const { id } = req.params as { id: string };
    if (!/^[0-9a-f-]{36}$/.test(id)) return reply.code(400).send({ error: { code: "validation_error", message: "Arquivo inválido." } });
    const [row] = await withUser(deps.db, session.userId, (tx) => tx.select().from(files).where(eq(files.id, id)));
    if (!row || row.deletedAt || !VIEWABLE.has(row.mimeType)) return reply.code(404).send({ error: { code: "not_found", message: "Arquivo não encontrado." } });
    const data = await deps.storage.read(row.storageKey);
    return reply
      .header("content-type", row.mimeType)
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .header("cache-control", "private, max-age=3600")
      .send(data);
  });

  app.post("/files", async (req, reply) => {
    const session = deps.getSession(req);
    const part = await req.file();
    if (!part) return reply.code(400).send({ error: { code: "validation_error", message: "Nenhum arquivo enviado." } });
    const buf = await part.toBuffer();
    if (part.file.truncated) {
      return reply.code(413).send({ error: { code: "validation_error", message: "Arquivo acima do limite permitido." } });
    }
    const name = part.filename.replace(/[\\/\0]/g, "_").slice(0, 200) || "arquivo";
    const mimeType = detectType(name, part.mimetype);
    if (!ALLOWED.has(mimeType)) {
      return reply.code(415).send({ error: { code: "validation_error", message: "Tipo de arquivo não suportado." } });
    }
    if (!contentMatches(mimeType, buf)) {
      return reply.code(415).send({ error: { code: "validation_error", message: "O conteúdo não corresponde ao tipo do arquivo." } });
    }
    const id = randomUUID();
    const storageKey = `${session.workspaceId}/${id}`;
    await deps.storage.put(storageKey, buf);
    const textExcerpt = TEXT_TYPES.has(mimeType) ? buf.toString("utf8").slice(0, MAX_EXCERPT) : null;
    const [row] = await withUser(deps.db, session.userId, (tx) =>
      tx
        .insert(files)
        .values({
          id, workspaceId: session.workspaceId, uploadedBy: session.userId, name, mimeType, size: buf.length, storageKey,
          sha256: createHash("sha256").update(buf).digest("hex"), textExcerpt,
        })
        .returning(),
    );
    const dto: AttachmentDTO = { id: row!.id, name: row!.name, mimeType: row!.mimeType, size: row!.size };
    return reply.code(201).send(dto);
  });
}
