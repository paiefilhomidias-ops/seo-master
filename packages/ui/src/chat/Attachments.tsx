"use client";
import { useRef } from "react";
import { FileAudio, FileImage, FileText, FileVideo, Paperclip, X } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "../components/Button";

export type AttachmentInfo = { id: string; name: string; size?: number; type?: string };

export function formatBytes(bytes?: number) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function FileIcon({ type }: { type?: string }) {
  if (type?.startsWith("image/")) return <FileImage size={16} />;
  if (type?.startsWith("video/")) return <FileVideo size={16} />;
  if (type?.startsWith("audio/")) return <FileAudio size={16} />;
  return <FileText size={16} />;
}

export function AttachmentChip({ file, onRemove, className }: { file: AttachmentInfo; onRemove?: () => void; className?: string }) {
  return (
    <div className={cn("flex max-w-64 items-center gap-2 rounded-md border border-line bg-ink-850 py-1.5 pl-2.5 text-sm animate-scale-in", onRemove ? "pr-1" : "pr-3", className)}>
      <span className="text-fg-muted">
        <FileIcon type={file.type} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-fg">{file.name}</span>
        {file.size != null && <span className="block text-xs text-fg-subtle">{formatBytes(file.size)}</span>}
      </span>
      {onRemove && <IconButton size="icon-sm" label={`Remover ${file.name}`} icon={<X size={14} />} onClick={onRemove} />}
    </div>
  );
}

export type AttachmentButtonProps = {
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  label?: string;
};

/** Botão de anexar: abre o seletor de arquivos e entrega os arquivos ao chamador. */
export function AttachmentButton({ onFiles, accept, multiple = true, disabled, label = "Anexar arquivos" }: AttachmentButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <IconButton label={label} icon={<Paperclip size={18} />} disabled={disabled} onClick={() => inputRef.current?.click()} />
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        data-testid="attachment-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) onFiles(files);
          e.target.value = "";
        }}
      />
    </>
  );
}
