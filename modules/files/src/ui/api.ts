"use client";
import {
  FILE_LIMITS,
  type AssociateFileInput,
  type FileDetailDTO,
  type FileDiffDTO,
  type FileFolderDTO,
  type FileLinkCreatedDTO,
  type FileListDTO,
  type FileListQuery,
  type SharedLinkViewDTO,
  type StorageUsageDTO,
  type StoredFileDTO,
  type UpdateFileInput,
  type UploadSessionDTO,
} from "@seo-master/contracts";
import { ApiRequestError, apiRequest } from "@seo-master/ui";

const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
const json = (body: unknown) => ({ body: JSON.stringify(body) });

export type FileTargets = { projects: { id: string; name: string }[]; tasks: { id: string; name: string }[]; libraries: { id: string; name: string }[]; agents: string[] };

export const filesApi = {
  list: (q: Partial<FileListQuery>) => apiRequest<FileListDTO>(`/files/list${qs(q as Record<string, string>)}`),
  usage: () => apiRequest<StorageUsageDTO>("/files/usage"),
  targets: () => apiRequest<FileTargets>("/files/targets"),
  folders: () => apiRequest<FileFolderDTO[]>("/files/folders"),
  createFolder: (b: { name: string; parentId: string | null; kind?: "personal" | "project" | "shared"; projectId?: string | null }) => apiRequest<FileFolderDTO>("/files/folders", { method: "POST", ...json(b) }),
  updateFolder: (id: string, b: { name?: string; parentId?: string | null }) => apiRequest<FileFolderDTO>(`/files/folders/${id}`, { method: "PATCH", ...json(b) }),
  trashFolder: (id: string) => apiRequest<void>(`/files/folders/${id}/trash`, { method: "POST" }),
  restoreFolder: (id: string) => apiRequest<void>(`/files/folders/${id}/restore`, { method: "POST" }),
  shareFolder: (id: string, b: { email: string; permission: "view" | "download" | "edit"; days: number | null }) => apiRequest<void>(`/files/folders/${id}/grants`, { method: "POST", ...json(b) }),
  get: (id: string) => apiRequest<FileDetailDTO>(`/files/item/${id}`),
  update: (id: string, b: UpdateFileInput) => apiRequest<FileDetailDTO>(`/files/item/${id}`, { method: "PATCH", ...json(b) }),
  restoreVersion: (id: string, vid: string) => apiRequest<FileDetailDTO>(`/files/item/${id}/versions/${vid}/restore`, { method: "POST" }),
  diff: (id: string, from: string, to: string) => apiRequest<FileDiffDTO>(`/files/item/${id}/diff${qs({ from, to })}`),
  trash: (id: string) => apiRequest<void>(`/files/item/${id}/trash`, { method: "POST" }),
  restore: (id: string) => apiRequest<FileDetailDTO>(`/files/item/${id}/restore`, { method: "POST" }),
  purge: (id: string) => apiRequest<void>(`/files/item/${id}/purge`, { method: "POST" }),
  emptyTrash: () => apiRequest<{ purged: number }>("/files/trash/empty", { method: "POST" }),
  associate: (id: string, b: AssociateFileInput) => apiRequest<FileDetailDTO>(`/files/item/${id}/associate`, { method: "POST", ...json(b) }),
  grant: (id: string, b: { email: string; permission: "view" | "download" | "edit"; days: number | null }) => apiRequest<FileDetailDTO>(`/files/item/${id}/grants`, { method: "POST", ...json(b) }),
  revokeGrant: (id: string) => apiRequest<void>(`/files/grants/${id}`, { method: "DELETE" }),
  createLink: (id: string, b: { permission: "view" | "download"; days: number }) => apiRequest<FileLinkCreatedDTO>(`/files/item/${id}/links`, { method: "POST", ...json(b) }),
  revokeLink: (id: string) => apiRequest<void>(`/files/links/${id}`, { method: "DELETE" }),
  shared: (token: string) => apiRequest<SharedLinkViewDTO>(`/shared/${encodeURIComponent(token)}`),
};

/** Endereços de conteúdo: sempre pela API (o local físico não é exposto). */
export const fileUrls = (id: string) => ({
  view: `/api/files/item/${id}/content`,
  download: `/api/files/item/${id}/content?download=1`,
  thumb: `/api/files/item/${id}/preview/thumb`,
  data: `/api/files/item/${id}/preview/data`,
  text: `/api/files/item/${id}/text`,
  page: (n: number) => `/api/files/item/${id}/preview/page-${n}`,
});
export const sharedUrls = (token: string) => ({
  view: `/api/shared/${token}/content`,
  download: `/api/shared/${token}/content?download=1`,
  thumb: `/api/shared/${token}/preview/thumb`,
  data: `/api/shared/${token}/preview/data`,
  text: `/api/shared/${token}/text`,
  page: (n: number) => `/api/shared/${token}/preview/page-${n}`,
});
export type PreviewUrls = ReturnType<typeof fileUrls>;

/* ---------------- Envio (direto ou em partes) ---------------- */

const MB = 1024 * 1024;

/** Requisição com progresso de envio e cancelamento (fetch não informa o progresso do corpo). */
function xhr<T>(method: string, url: string, body: XMLHttpRequestBodyInit, opts: { signal?: AbortSignal; onProgress?: (sent: number) => void; contentType?: string }): Promise<T> {
  return new Promise((resolve, reject) => {
    const r = new XMLHttpRequest();
    r.open(method, url);
    r.withCredentials = true;
    if (opts.contentType) r.setRequestHeader("content-type", opts.contentType);
    r.upload.onprogress = (e) => opts.onProgress?.(e.loaded);
    r.onload = () => {
      let b: { error?: { code?: string; message?: string } } | null = null;
      try {
        b = r.responseText ? JSON.parse(r.responseText) : null;
      } catch {
        b = null;
      }
      if (r.status >= 200 && r.status < 300) resolve((r.status === 204 ? undefined : b) as T);
      else reject(new ApiRequestError(r.status, b?.error?.code ?? "internal_error", b?.error?.message ?? (r.status === 413 ? "Arquivo grande demais." : "Falha no envio.")));
    };
    r.onerror = () => reject(new ApiRequestError(0, "network_error", "Conexão interrompida durante o envio."));
    r.onabort = () => reject(new ApiRequestError(0, "aborted", "Envio cancelado."));
    if (opts.signal) {
      if (opts.signal.aborted) return reject(new ApiRequestError(0, "aborted", "Envio cancelado."));
      opts.signal.addEventListener("abort", () => r.abort(), { once: true });
    }
    r.send(body);
  });
}

/** sha256 no navegador para avisar sobre duplicados antes de mandar tudo (até 256 MB, para não pesar na memória). */
async function sha256(file: File): Promise<string | undefined> {
  if (file.size > 256 * MB || !globalThis.crypto?.subtle) return undefined;
  try {
    const h = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

export type UploadTarget = { folderId: string | null; projectId: string | null; replaceFileId?: string | null };
export type UploadProgress = { sent: number; total: number; phase: "hash" | "sending" | "finishing" };
export type UploadResult = { file: StoredFileDTO; duplicates: { id: string; name: string }[] };

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); rej(new ApiRequestError(0, "aborted", "Envio cancelado.")); }, { once: true });
  });
const retryable = (e: unknown) => e instanceof ApiRequestError && (e.status === 0 || e.status >= 500 || e.status === 429) && e.code !== "aborted";

/**
 * Envia um arquivo. Até 16 MB vai numa requisição; acima disso, em partes de 8 MB, com nova tentativa
 * por parte e retomada pelo mesmo envio (`sessionId`) — sem duplicar o que já chegou.
 */
export async function uploadFile(
  file: File,
  target: UploadTarget,
  opts: { signal?: AbortSignal; onProgress?: (p: UploadProgress) => void; sessionId?: string | null; onSession?: (id: string, duplicateOf: { id: string; name: string } | null) => void },
): Promise<UploadResult> {
  const total = file.size;
  const report = (sent: number, phase: UploadProgress["phase"] = "sending") => opts.onProgress?.({ sent: Math.min(sent, total), total, phase });

  if (total <= FILE_LIMITS.directMB * MB && !opts.sessionId) {
    const form = new FormData();
    form.append("file", file, file.name);
    const url = target.replaceFileId ? `/api/files/item/${target.replaceFileId}/versions` : `/api/files/upload${qs({ folderId: target.folderId, projectId: target.projectId })}`;
    const r = await xhr<FileDetailDTO>("POST", url, form, { signal: opts.signal, onProgress: (n) => report(n) });
    return { file: r, duplicates: r.duplicates };
  }

  let session: UploadSessionDTO;
  if (opts.sessionId) {
    session = await apiRequest<UploadSessionDTO>(`/files/uploads/${opts.sessionId}`);
    if (session.status !== "open" && session.status !== "completed") throw new ApiRequestError(409, "conflict", session.error ?? "Este envio não pode mais ser retomado. Envie de novo.");
  } else {
    report(0, "hash");
    const hash = await sha256(file);
    session = await apiRequest<UploadSessionDTO>("/files/uploads", {
      method: "POST",
      ...json({ name: file.name, size: total, type: file.type, folderId: target.folderId, projectId: target.projectId, replaceFileId: target.replaceFileId ?? null, ...(hash ? { sha256: hash } : {}) }),
    });
  }
  opts.onSession?.(session.id, session.duplicateOf);
  const abort = () => apiRequest<void>(`/files/uploads/${session.id}`, { method: "DELETE" }).catch(() => undefined);
  try {
    for (let n = session.nextPart; n < session.totalParts; n++) {
      const start = n * session.partSize;
      const blob = file.slice(start, Math.min(total, start + session.partSize));
      for (let attempt = 0; ; attempt++) {
        try {
          await xhr<UploadSessionDTO>("PUT", `/api/files/uploads/${session.id}/parts/${n}`, blob, { signal: opts.signal, contentType: "application/octet-stream", onProgress: (x) => report(start + x) });
          break;
        } catch (e) {
          if (!retryable(e) || attempt >= 3) throw e;
          await wait(1000 * 2 ** attempt, opts.signal);
        }
      }
      report(start + blob.size);
    }
    report(total, "finishing");
    const done = await apiRequest<{ session: UploadSessionDTO; file: FileDetailDTO }>(`/files/uploads/${session.id}/complete`, { method: "POST" });
    return { file: done.file, duplicates: done.file.duplicates };
  } catch (e) {
    // Cancelado pelo usuário: descarta as partes recebidas. Falha de rede: mantém para retomar.
    if (e instanceof ApiRequestError && e.code === "aborted") await abort();
    throw e;
  }
}

/* ---------------- Formatação ---------------- */

export function formatBytes(n: number | null | undefined) {
  if (n === null || n === undefined) return "—";
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${u[i]}`;
}
export const formatDate = (iso: string | null | undefined, time = true) =>
  iso ? new Date(iso).toLocaleString("pt-BR", time ? { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" } : { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";
export const formatDuration = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "—");
