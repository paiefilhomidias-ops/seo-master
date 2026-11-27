"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Check, Copy, Pencil, RotateCw, ThumbsDown, ThumbsUp } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "../components/Button";

export type Feedback = "up" | "down" | null;

export type MessageActionsProps = {
  /** Texto copiado pelo botão Copiar. Omitir para esconder o botão. */
  copyText?: string;
  onRegenerate?: () => void;
  onEdit?: () => void;
  feedback?: Feedback;
  onFeedback?: (value: Feedback) => void;
  /** Ações específicas do módulo (ex.: "Enviar para projeto", "Gerar narração"). */
  extra?: ReactNode;
  className?: string;
};

export function MessageActions({ copyText, onRegenerate, onEdit, feedback = null, onFeedback, extra, className }: MessageActionsProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    if (copyText == null) return;
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
    } catch {
      /* Área de transferência indisponível (permissão/HTTP): sem feedback falso. */
    }
  };

  return (
    <div className={cn("flex items-center gap-0.5", className)} role="toolbar" aria-label="Ações da mensagem">
      {copyText != null && (
        <IconButton size="icon-sm" label={copied ? "Copiado" : "Copiar"} icon={copied ? <Check size={15} className="text-success" /> : <Copy size={15} />} onClick={copy} />
      )}
      {onEdit && <IconButton size="icon-sm" label="Editar" icon={<Pencil size={15} />} onClick={onEdit} />}
      {onRegenerate && <IconButton size="icon-sm" label="Gerar novamente" icon={<RotateCw size={15} />} onClick={onRegenerate} />}
      {onFeedback && (
        <>
          <IconButton
            size="icon-sm"
            label="Resposta boa"
            aria-pressed={feedback === "up"}
            icon={<ThumbsUp size={15} className={cn(feedback === "up" && "text-fg")} />}
            onClick={() => onFeedback(feedback === "up" ? null : "up")}
          />
          <IconButton
            size="icon-sm"
            label="Resposta ruim"
            aria-pressed={feedback === "down"}
            icon={<ThumbsDown size={15} className={cn(feedback === "down" && "text-brand")} />}
            onClick={() => onFeedback(feedback === "down" ? null : "down")}
          />
        </>
      )}
      {extra}
    </div>
  );
}
