import { z } from "zod";

/* =====================================================================
 * File & Storage (Bloco 30): formatos, arquivos, pastas, versões,
 * compartilhamento, envios em partes e uso do espaço.
 * ===================================================================== */

export const FILE_FAMILIES = ["document", "spreadsheet", "presentation", "image", "audio", "video", "archive", "data"] as const;
export type FileFamily = (typeof FILE_FAMILIES)[number];
export const FILE_FAMILY_LABEL: Record<FileFamily, string> = {
  document: "Documentos",
  spreadsheet: "Planilhas",
  presentation: "Apresentações",
  image: "Imagens",
  audio: "Áudios",
  video: "Vídeos",
  archive: "Compactados",
  data: "Dados",
};

/**
 * Formatos aceitos. A extensão só indica o que o arquivo DIZ ser: o servidor confere a
 * assinatura/estrutura real, o tamanho e a segurança do conteúdo antes de aceitar.
 */
export const FILE_FORMATS = {
  pdf: { mime: "application/pdf", family: "document", label: "PDF" },
  doc: { mime: "application/msword", family: "document", label: "Word 97-2003" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "document", label: "Word" },
  txt: { mime: "text/plain", family: "document", label: "Texto" },
  md: { mime: "text/markdown", family: "document", label: "Markdown" },
  rtf: { mime: "application/rtf", family: "document", label: "RTF" },
  xls: { mime: "application/vnd.ms-excel", family: "spreadsheet", label: "Excel 97-2003" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", family: "spreadsheet", label: "Excel" },
  csv: { mime: "text/csv", family: "spreadsheet", label: "CSV" },
  ppt: { mime: "application/vnd.ms-powerpoint", family: "presentation", label: "PowerPoint 97-2003" },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", family: "presentation", label: "PowerPoint" },
  png: { mime: "image/png", family: "image", label: "PNG" },
  jpg: { mime: "image/jpeg", family: "image", label: "JPEG" },
  jpeg: { mime: "image/jpeg", family: "image", label: "JPEG" },
  webp: { mime: "image/webp", family: "image", label: "WebP" },
  gif: { mime: "image/gif", family: "image", label: "GIF" },
  svg: { mime: "image/svg+xml", family: "image", label: "SVG" },
  mp3: { mime: "audio/mpeg", family: "audio", label: "MP3" },
  wav: { mime: "audio/wav", family: "audio", label: "WAV" },
  m4a: { mime: "audio/mp4", family: "audio", label: "M4A" },
  aac: { mime: "audio/aac", family: "audio", label: "AAC" },
  ogg: { mime: "audio/ogg", family: "audio", label: "OGG" },
  mp4: { mime: "video/mp4", family: "video", label: "MP4" },
  mov: { mime: "video/quicktime", family: "video", label: "MOV" },
  webm: { mime: "video/webm", family: "video", label: "WebM" },
  zip: { mime: "application/zip", family: "archive", label: "ZIP" },
  json: { mime: "application/json", family: "data", label: "JSON" },
} as const satisfies Record<string, { mime: string; family: FileFamily; label: string }>;
export type FileExt = keyof typeof FILE_FORMATS;
export const FILE_EXTS = Object.keys(FILE_FORMATS) as FileExt[];
export const isFileExt = (x: string): x is FileExt => x in FILE_FORMATS;
export const extOf = (name: string) => (name.match(/\.([A-Za-z0-9]{1,10})$/)?.[1] ?? "").toLowerCase();
export const familyOfExt = (ext: string): FileFamily | null => (isFileExt(ext) ? FILE_FORMATS[ext].family : null);
/** `accept` do seletor de arquivos (o servidor valida de novo). */
export const FILE_ACCEPT = FILE_EXTS.map((e) => `.${e}`).join(",");

/** Limites técnicos (independentes do plano). */
export const FILE_LIMITS = {
  /** Tamanho máximo por arquivo. */
  maxFileMB: 2048,
  /** Envio direto (uma requisição); acima disso, envio em partes. */
  directMB: 16,
  /** Tamanho de cada parte no envio em partes. */
  partMB: 8,
  /** Envio em partes abandonado expira. */
  uploadTtlHours: 24,
  /** Validade máxima de um link compartilhado. */
  linkMaxDays: 30,
  trashDays: 30,
  /** Pastas: profundidade máxima. */
  folderDepth: 8,
} as const;

export const FileStatus = z.enum(["pending", "processing", "ready", "failed", "blocked"]);
export type FileStatus = z.infer<typeof FileStatus>;
export const FILE_STATUS_LABEL: Record<FileStatus, string> = {
  pending: "Na fila",
  processing: "Processando",
  ready: "Pronto",
  failed: "Sem pré-visualização",
  blocked: "Bloqueado",
};

/** Como o arquivo pode ser visto no SEO Master (só o que foi processado de verdade). */
export const PreviewKind = z.enum(["pages", "image", "svg", "audio", "video", "text", "markdown", "sheet", "archive", "none"]);
export type PreviewKind = z.infer<typeof PreviewKind>;

export const FilePreviewDTO = z.object({
  kind: PreviewKind,
  /** Documentos, PDFs e apresentações renderizados como imagens de página. */
  pages: z.number().int().nullable(),
  pagesRendered: z.number().int().nullable(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  durationSec: z.number().nullable(),
  codec: z.string().nullable(),
  sheets: z.array(z.string()).nullable(),
  entries: z.number().nullable(),
  hasText: z.boolean(),
  hasThumb: z.boolean(),
  /** Motivo quando a pré-visualização não está disponível. */
  note: z.string().nullable(),
});
export type FilePreviewDTO = z.infer<typeof FilePreviewDTO>;

export const FileScanDTO = z.object({
  verdict: z.enum(["clean", "blocked", "pending"]),
  engine: z.string(),
  findings: z.array(z.string()),
  at: z.string().nullable(),
});
export type FileScanDTO = z.infer<typeof FileScanDTO>;

export const FileOrigin = z.string();

export const StoredFileDTO = z.object({
  id: z.string(),
  name: z.string(),
  extension: z.string(),
  family: z.enum(FILE_FAMILIES).nullable(),
  mimeType: z.string(),
  size: z.number(),
  status: FileStatus,
  processingError: z.string().nullable(),
  version: z.number(),
  folderId: z.string().nullable(),
  folderPath: z.string(),
  origin: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  starred: z.boolean(),
  aiAccess: z.boolean(),
  agentSlugs: z.array(z.string()),
  projects: z.array(z.object({ id: z.string(), name: z.string() })),
  uploadedBy: z.object({ id: z.string(), name: z.string() }),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
  /** Até quando fica na lixeira antes da exclusão definitiva. */
  purgeAt: z.string().nullable(),
  preview: FilePreviewDTO,
  scan: FileScanDTO,
  /** Quem vê: dono (owner) ou conta com quem foi compartilhado. */
  access: z.enum(["owner", "view", "download", "edit"]),
  canDownload: z.boolean(),
  shared: z.boolean(),
});
export type StoredFileDTO = z.infer<typeof StoredFileDTO>;

export const FileFolderDTO = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  kind: z.enum(["personal", "project", "shared"]),
  project: z.object({ id: z.string(), name: z.string() }).nullable(),
  files: z.number(),
  bytes: z.number(),
  createdAt: z.string(),
  shared: z.boolean(),
});
export type FileFolderDTO = z.infer<typeof FileFolderDTO>;

export const FileListQuery = z.object({
  q: z.string().max(200).optional(),
  folderId: z.string().uuid().or(z.literal("root")).optional(),
  family: z.enum(FILE_FAMILIES).optional(),
  ext: z.string().max(10).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  projectId: z.string().uuid().optional(),
  tag: z.string().max(40).optional(),
  starred: z.enum(["1"]).optional(),
  origin: z.string().max(20).optional(),
  view: z.enum(["all", "trash", "shared_with_me", "recent"]).default("all"),
  sort: z.enum(["name", "size", "created", "updated"]).default("updated"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
export type FileListQuery = z.infer<typeof FileListQuery>;

export const FileListDTO = z.object({ files: z.array(StoredFileDTO), total: z.number(), folders: z.array(FileFolderDTO), breadcrumb: z.array(z.object({ id: z.string(), name: z.string() })) });
export type FileListDTO = z.infer<typeof FileListDTO>;

const name = z.string().trim().min(1).max(200).refine((v) => !/[\\/\0]/.test(v), "Nome inválido.");
export const UpdateFileInput = z.object({
  name: name.optional(),
  description: z.string().max(2000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  starred: z.boolean().optional(),
  folderId: z.string().uuid().nullable().optional(),
  aiAccess: z.boolean().optional(),
  agentSlugs: z.array(z.string().max(60)).max(30).optional(),
});
export type UpdateFileInput = z.infer<typeof UpdateFileInput>;

export const CreateFolderInput = z.object({ name, parentId: z.string().uuid().nullable().default(null), kind: z.enum(["personal", "project", "shared"]).default("personal"), projectId: z.string().uuid().nullable().default(null) });
export const UpdateFolderInput = z.object({ name: name.optional(), parentId: z.string().uuid().nullable().optional() });

export const FileVersionEntryDTO = z.object({
  id: z.string(),
  version: z.number(),
  name: z.string(),
  size: z.number(),
  createdAt: z.string(),
  by: z.string(),
  current: z.boolean(),
  note: z.string(),
  hasText: z.boolean(),
});
export type FileVersionEntryDTO = z.infer<typeof FileVersionEntryDTO>;

export const FileDiffDTO = z.object({
  from: z.number(),
  to: z.number(),
  /** Diferença por linhas do texto extraído (documentos com texto). */
  lines: z.array(z.object({ op: z.enum(["same", "add", "del"]), text: z.string() })),
  added: z.number(),
  removed: z.number(),
  truncated: z.boolean(),
});
export type FileDiffDTO = z.infer<typeof FileDiffDTO>;

export const FileUsageRefDTO = z.object({ kind: z.enum(["project", "task", "conversation", "knowledge", "agent", "link", "grant"]), id: z.string(), label: z.string(), href: z.string().nullable() });
export type FileUsageRefDTO = z.infer<typeof FileUsageRefDTO>;

export const FileEventDTO = z.object({ id: z.string(), action: z.string(), detail: z.string(), by: z.string(), at: z.string() });
export type FileEventDTO = z.infer<typeof FileEventDTO>;

export const FileDetailDTO = StoredFileDTO.extend({
  versions: z.array(FileVersionEntryDTO),
  usage: z.array(FileUsageRefDTO),
  events: z.array(FileEventDTO),
  links: z.array(z.object({ id: z.string(), permission: z.enum(["view", "download"]), expiresAt: z.string(), revokedAt: z.string().nullable(), accessCount: z.number(), createdAt: z.string() })),
  grants: z.array(z.object({ id: z.string(), email: z.string(), name: z.string(), permission: z.enum(["view", "download", "edit"]), expiresAt: z.string().nullable(), via: z.enum(["file", "folder"]) })),
  duplicates: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type FileDetailDTO = z.infer<typeof FileDetailDTO>;

/* ---------------- Envio ---------------- */

export const StartUploadInput = z.object({
  name,
  size: z.number().int().min(1).max(FILE_LIMITS.maxFileMB * 1024 * 1024),
  type: z.string().max(200).default(""),
  folderId: z.string().uuid().nullable().default(null),
  projectId: z.string().uuid().nullable().default(null),
  replaceFileId: z.string().uuid().nullable().default(null),
  /** sha256 calculado no navegador (opcional) para detectar duplicados antes de enviar. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});
export type StartUploadInput = z.infer<typeof StartUploadInput>;

export const UploadSessionDTO = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number(),
  partSize: z.number(),
  received: z.number(),
  nextPart: z.number(),
  totalParts: z.number(),
  status: z.enum(["open", "completed", "cancelled", "failed", "expired"]),
  error: z.string().nullable(),
  fileId: z.string().nullable(),
  expiresAt: z.string(),
  duplicateOf: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type UploadSessionDTO = z.infer<typeof UploadSessionDTO>;

/* ---------------- Compartilhamento ---------------- */

export const CreateFileLinkInput = z.object({ permission: z.enum(["view", "download"]), days: z.number().int().min(1).max(FILE_LIMITS.linkMaxDays) });
export const CreateGrantInput = z.object({
  email: z.string().email().max(200),
  permission: z.enum(["view", "download", "edit"]),
  days: z.number().int().min(1).max(365).nullable().default(null),
  target: z.enum(["file", "folder"]).default("file"),
});
export const FileLinkCreatedDTO = z.object({ id: z.string(), url: z.string(), permission: z.enum(["view", "download"]), expiresAt: z.string() });
export type FileLinkCreatedDTO = z.infer<typeof FileLinkCreatedDTO>;

export const SharedLinkViewDTO = z.object({
  name: z.string(),
  extension: z.string(),
  size: z.number(),
  permission: z.enum(["view", "download"]),
  expiresAt: z.string(),
  preview: FilePreviewDTO,
});
export type SharedLinkViewDTO = z.infer<typeof SharedLinkViewDTO>;

/* ---------------- Associações ---------------- */

export const AssociateFileInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("project"), id: z.string().uuid() }),
  z.object({ kind: z.literal("task"), id: z.string().uuid() }),
  z.object({ kind: z.literal("knowledge"), id: z.string().uuid() }),
]);
export type AssociateFileInput = z.infer<typeof AssociateFileInput>;

/* ---------------- Espaço ---------------- */

export const StorageUsageDTO = z.object({
  usedBytes: z.number(),
  trashBytes: z.number(),
  /** Bytes realmente gravados (arquivos idênticos compartilham o mesmo conteúdo). */
  storedBytes: z.number(),
  files: z.number(),
  /** null = sem limite (plano ilimitado ou conta do proprietário). */
  limitBytes: z.number().nullable(),
  exempt: z.boolean(),
  planName: z.string(),
  byFamily: z.array(z.object({ family: z.string(), label: z.string(), files: z.number(), bytes: z.number() })),
  largest: z.array(z.object({ id: z.string(), name: z.string(), size: z.number(), extension: z.string() })),
  history: z.array(z.object({ day: z.string(), bytes: z.number(), files: z.number() })),
  /** Espaço livre no servidor de armazenamento (capacidade física da infraestrutura). */
  serverFreeBytes: z.number().nullable(),
});
export type StorageUsageDTO = z.infer<typeof StorageUsageDTO>;
