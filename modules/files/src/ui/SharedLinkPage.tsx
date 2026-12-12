"use client";
import { useQuery } from "@tanstack/react-query";
import { FILE_FORMATS, isFileExt } from "@seo-master/contracts";
import { Button, ErrorState, LoadingState, errorMessage } from "@seo-master/ui";
import { Download, Lock } from "@seo-master/ui/icons";
import { FileViewer } from "./FileViewer";
import { filesApi, formatBytes, formatDate, sharedUrls } from "./api";

/** Página pública de um link compartilhado: só o arquivo do link, dentro da validade e da permissão. */
export function SharedLinkPage({ token }: { token: string }) {
  const q = useQuery({ queryKey: ["shared-link", token], queryFn: () => filesApi.shared(token), retry: false });
  if (q.isPending) return <LoadingState />;
  if (q.isError) return <ErrorState title="Link indisponível" description={errorMessage(q.error)} />;
  const f = q.data;
  const urls = sharedUrls(token);
  const canDownload = f.permission === "download";
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold">{f.name}</h1>
          <p className="text-sm text-fg-subtle">{isFileExt(f.extension) ? FILE_FORMATS[f.extension].label : f.extension.toUpperCase()} · {formatBytes(f.size)} · link válido até {formatDate(f.expiresAt)}</p>
        </div>
        {canDownload && <a href={urls.download}><Button leftIcon={<Download size={15} />}>Baixar</Button></a>}
      </header>
      <FileViewer name={f.name} status="ready" preview={f.preview} urls={urls} canDownload={canDownload} />
      <p className="flex items-center gap-1.5 text-xs text-fg-subtle"><Lock size={12} /> Compartilhado pelo SEO Master. {canDownload ? "Este link permite visualizar e baixar." : "Este link permite só visualizar."}</p>
    </main>
  );
}
