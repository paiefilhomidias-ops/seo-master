"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { FilePreviewDTO, FileStatus } from "@seo-master/contracts";
import { Button, EmptyState, IconButton, InlineAlert, LoadingState, Markdown, cn } from "@seo-master/ui";
import { ChevronLeft, ChevronRight, Download, FileText, ShieldAlert, ZoomIn, ZoomOut } from "@seo-master/ui/icons";
import { formatBytes, formatDuration, type PreviewUrls } from "./api";

type Sheet = { name: string; totalRows: number; totalCols: number; rows: string[][] };
type Entry = { name: string; size: number };

async function fetchText(url: string) {
  const r = await fetch(url, { credentials: "same-origin" });
  if (!r.ok) throw new Error("Pré-visualização indisponível.");
  return r.text();
}
async function fetchJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "same-origin" });
  if (!r.ok) throw new Error("Pré-visualização indisponível.");
  return r.json() as Promise<T>;
}

function Zoom({ zoom, setZoom }: { zoom: number; setZoom: (z: number) => void }) {
  return (
    <div className="flex items-center gap-1">
      <IconButton size="icon-sm" label="Diminuir zoom" icon={<ZoomOut size={15} />} disabled={zoom <= 0.25} onClick={() => setZoom(Math.max(0.25, +(zoom - 0.25).toFixed(2)))} />
      <span className="w-12 text-center text-xs tabular-nums text-fg-muted" aria-live="polite">{Math.round(zoom * 100)}%</span>
      <IconButton size="icon-sm" label="Aumentar zoom" icon={<ZoomIn size={15} />} disabled={zoom >= 4} onClick={() => setZoom(Math.min(4, +(zoom + 0.25).toFixed(2)))} />
      <Button size="sm" variant="ghost" onClick={() => setZoom(1)}>Ajustar</Button>
    </div>
  );
}

function Unavailable({ title, note, download }: { title: string; note?: string | null; download?: string | null }) {
  return (
    <EmptyState
      icon={<FileText size={20} />}
      title={title}
      description={note ?? "Este formato não tem pré-visualização no SEO Master."}
      action={download ? <a href={download}><Button size="sm" variant="secondary" leftIcon={<Download size={14} />}>Baixar arquivo</Button></a> : undefined}
    />
  );
}

/**
 * Pré-visualização de um arquivo. Só mostra o que o servidor realmente processou (status "Pronto");
 * caso contrário, explica o motivo e oferece o download — nunca uma pré-visualização inventada.
 */
export function FileViewer({
  name,
  status,
  processingError,
  preview,
  urls,
  canDownload,
  blockedReason,
}: {
  name: string;
  status: FileStatus;
  processingError?: string | null;
  preview: FilePreviewDTO;
  urls: PreviewUrls;
  canDownload: boolean;
  blockedReason?: string | null;
}) {
  const download = canDownload ? urls.download : null;
  if (status === "blocked")
    return (
      <div role="alert" className="flex flex-col items-center gap-2 py-10 text-center">
        <ShieldAlert size={22} className="text-brand" />
        <p className="text-sm font-medium">Arquivo bloqueado pela verificação de segurança</p>
        <p className="max-w-md text-sm text-fg-subtle">{blockedReason ?? processingError ?? "O conteúdo foi considerado inseguro."} Ele não pode ser aberto, baixado nem usado por agentes.</p>
      </div>
    );
  if (status === "pending" || status === "processing") return <LoadingState label="Processando o arquivo… a pré-visualização aparece quando terminar." />;
  if (status === "failed") return <Unavailable title="Pré-visualização indisponível" note={processingError ?? preview.note} download={download} />;
  return <ReadyViewer name={name} preview={preview} urls={urls} download={download} />;
}

function ReadyViewer({ name, preview, urls, download }: { name: string; preview: FilePreviewDTO; urls: PreviewUrls; download: string | null }) {
  const [zoom, setZoom] = useState(1);
  const note = preview.note ? <InlineAlert tone="neutral" className="text-xs">{preview.note}</InlineAlert> : null;
  switch (preview.kind) {
    case "pages":
      return <PagesViewer name={name} total={preview.pagesRendered ?? 0} pages={preview.pages} urls={urls} note={note} />;
    case "image":
    case "svg":
      return (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-fg-subtle">{preview.width && preview.height ? `${preview.width} × ${preview.height} px` : ""}</span>
            <Zoom zoom={zoom} setZoom={setZoom} />
          </div>
          <div className="max-h-[70vh] overflow-auto rounded-md border border-line bg-ink-900 p-2">
            {/* SVG também é exibido como <img>: scripts nunca rodam. */}
            <img src={urls.view} alt={name} style={{ width: zoom === 1 ? undefined : `${zoom * 100}%`, maxWidth: zoom === 1 ? "100%" : "none" }} className="mx-auto block" />
          </div>
          {note}
        </div>
      );
    case "audio":
      return (
        <div className="flex flex-col gap-2 py-4">
          <audio controls preload="metadata" src={urls.view} className="w-full" aria-label={`Ouvir ${name}`} />
          <p className="text-xs text-fg-subtle">Duração {formatDuration(preview.durationSec)}{preview.codec ? ` · ${preview.codec}` : ""}</p>
          {note}
        </div>
      );
    case "video":
      return (
        <div className="flex flex-col gap-2">
          <video controls preload="metadata" src={urls.view} poster={preview.hasThumb ? urls.thumb : undefined} className="max-h-[70vh] w-full rounded-md bg-black" aria-label={`Assistir ${name}`} />
          <p className="text-xs text-fg-subtle">
            {preview.width && preview.height ? `${preview.width} × ${preview.height} · ` : ""}Duração {formatDuration(preview.durationSec)}{preview.codec ? ` · ${preview.codec}` : ""}
          </p>
          {note}
        </div>
      );
    case "text":
    case "markdown":
      return <TextViewer url={urls.text} markdown={preview.kind === "markdown"} note={note} />;
    case "sheet":
      return <SheetViewer url={urls.data} note={note} />;
    case "archive":
      return <ArchiveViewer url={urls.data} entries={preview.entries} note={note} />;
    default:
      return <Unavailable title="Sem pré-visualização" note={preview.note} download={download} />;
  }
}

function PagesViewer({ name, total, pages, urls, note }: { name: string; total: number; pages: number | null; urls: PreviewUrls; note: React.ReactNode }) {
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  useEffect(() => setPage(1), [urls.view]);
  if (!total) return <Unavailable title="Sem páginas renderizadas" />;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <IconButton size="icon-sm" label="Página anterior" icon={<ChevronLeft size={15} />} disabled={page <= 1} onClick={() => setPage(page - 1)} />
          <span className="text-xs tabular-nums text-fg-muted" aria-live="polite">Página {page} de {total}{pages && pages > total ? ` (de ${pages})` : ""}</span>
          <IconButton size="icon-sm" label="Próxima página" icon={<ChevronRight size={15} />} disabled={page >= total} onClick={() => setPage(page + 1)} />
        </div>
        <Zoom zoom={zoom} setZoom={setZoom} />
      </div>
      <div className="max-h-[70vh] overflow-auto rounded-md border border-line bg-ink-900 p-2">
        <img key={page} src={urls.page(page)} alt={`${name} — página ${page}`} style={{ width: `${zoom * 100}%`, maxWidth: zoom <= 1 ? "100%" : "none" }} className="mx-auto block bg-white" />
      </div>
      {note}
    </div>
  );
}

function TextViewer({ url, markdown, note }: { url: string; markdown: boolean; note: React.ReactNode }) {
  const q = useQuery({ queryKey: ["file-text", url], queryFn: () => fetchText(url), staleTime: 60_000 });
  if (q.isPending) return <LoadingState />;
  if (q.isError) return <Unavailable title="Texto indisponível" note={q.error.message} />;
  return (
    <div className="flex flex-col gap-2">
      <div className="max-h-[70vh] overflow-auto rounded-md border border-line bg-ink-900 p-4">
        {markdown ? <Markdown>{q.data}</Markdown> : <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-fg-muted">{q.data}</pre>}
      </div>
      {note}
    </div>
  );
}

function SheetViewer({ url, note }: { url: string; note: React.ReactNode }) {
  const q = useQuery({ queryKey: ["file-data", url], queryFn: () => fetchJson<Sheet[]>(url), staleTime: 60_000 });
  const [tab, setTab] = useState(0);
  if (q.isPending) return <LoadingState />;
  if (q.isError || !q.data.length) return <Unavailable title="Planilha indisponível" note={q.error?.message} />;
  const s = q.data[Math.min(tab, q.data.length - 1)]!;
  return (
    <div className="flex flex-col gap-2">
      {q.data.length > 1 && (
        <div role="tablist" aria-label="Abas da planilha" className="flex flex-wrap gap-1">
          {q.data.map((x, i) => (
            <button key={x.name + i} role="tab" aria-selected={i === tab} type="button" onClick={() => setTab(i)} className={cn("rounded-md px-2.5 py-1 text-xs", i === tab ? "bg-ink-700 text-fg" : "text-fg-subtle hover:text-fg")}>
              {x.name}
            </button>
          ))}
        </div>
      )}
      <div className="max-h-[65vh] overflow-auto rounded-md border border-line">
        <table className="text-left text-xs" aria-label={`Planilha ${s.name}`}>
          <tbody>
            {s.rows.map((r, i) => (
              <tr key={i} className={cn("border-t border-line", i === 0 && "bg-ink-850 font-medium")}>
                <td className="sticky left-0 bg-ink-850 px-2 py-1 text-fg-subtle tabular-nums">{i + 1}</td>
                {r.map((c, j) => <td key={j} className="max-w-64 truncate px-2 py-1" title={c}>{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-fg-subtle">{s.totalRows} linhas × {s.totalCols} colunas{s.rows.length < s.totalRows ? ` · mostrando as primeiras ${s.rows.length}` : ""}</p>
      {note}
    </div>
  );
}

function ArchiveViewer({ url, entries, note }: { url: string; entries: number | null; note: React.ReactNode }) {
  const q = useQuery({ queryKey: ["file-data", url], queryFn: () => fetchJson<Entry[]>(url), staleTime: 60_000 });
  if (q.isPending) return <LoadingState />;
  if (q.isError) return <Unavailable title="Conteúdo indisponível" note={q.error.message} />;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-fg-subtle">{entries ?? q.data.length} arquivo(s) dentro do ZIP. O conteúdo não é extraído nem executado.</p>
      <ul className="max-h-[60vh] divide-y divide-line overflow-auto rounded-md border border-line text-xs">
        {q.data.map((e) => (
          <li key={e.name} className="flex justify-between gap-3 px-3 py-1.5">
            <span className="truncate font-mono">{e.name}</span>
            <span className="shrink-0 tabular-nums text-fg-subtle">{formatBytes(e.size)}</span>
          </li>
        ))}
      </ul>
      {note}
    </div>
  );
}
