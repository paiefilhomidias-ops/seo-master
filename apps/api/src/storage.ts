import type { Readable } from "node:stream";
import type { FileReader } from "@seo-master/module-ideas";

/** Armazenamento de arquivos. Local em desenvolvimento; Supabase Storage/S3 depois (mesma interface). */
export interface FileStorage extends FileReader {
  put(key: string, data: Buffer): Promise<void>;
  /** Exclusão definitiva (sem erro se já não existir). */
  remove(key: string): Promise<void>;
  /** Apaga uma "pasta" inteira (ex.: todos os arquivos de um workspace excluído). */
  removePrefix(prefix: string): Promise<void>;
}

/**
 * Armazenamento de mídia pesada (vídeo/áudio): grava em streaming (sem
 * carregar na memória) e expõe caminho local para o ffmpeg. Em produção com
 * armazenamento remoto, o worker baixa para disco temporário.
 */
export interface MediaStorage extends FileStorage {
  writeStream(key: string, stream: Readable): Promise<void>;
  /** Move um arquivo já gerado em disco (ex.: saída do ffmpeg) para o armazenamento. */
  putFile(key: string, path: string): Promise<void>;
  localPath(key: string): string;
}

/** Implementação em disco local: a mesma do núcleo de arquivos (@seo-master/files). */
export { LocalDiskStorage } from "@seo-master/files";
