import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { Avatar } from "../components/Primitives";
import { InlineAlert } from "../components/Feedback";
import { AttachmentChip, type AttachmentInfo } from "./Attachments";
import { StreamingCaret } from "./GenerationIndicator";

export type ChatRole = "user" | "assistant" | "system";
export type MessageStatus = "complete" | "streaming" | "error";

export type ChatMessageProps = {
  role: ChatRole;
  /** Autor da resposta: agente, Sigma ou modelo. */
  author?: { name: string; kind?: "agent" | "sigma"; detail?: string };
  children?: ReactNode;
  attachments?: AttachmentInfo[];
  status?: MessageStatus;
  errorMessage?: string;
  onRetry?: () => void;
  /** Normalmente <MessageActions>. */
  actions?: ReactNode;
  className?: string;
};

export function ChatMessage({
  role,
  author,
  children,
  attachments,
  status = "complete",
  errorMessage = "A geração foi interrompida.",
  onRetry,
  actions,
  className,
}: ChatMessageProps) {
  if (role === "system") {
    return <div className={cn("text-center text-xs text-fg-subtle animate-fade-in", className)}>{children}</div>;
  }

  if (role === "user") {
    return (
      <div className={cn("group/msg flex flex-col items-end gap-2 animate-rise-in", className)}>
        {!!attachments?.length && (
          <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
            {attachments.map((a) => (
              <AttachmentChip key={a.id} file={a} />
            ))}
          </div>
        )}
        {children && (
          <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-xl rounded-br-sm bg-ink-800 px-4 py-2.5 text-base text-fg">
            {children}
          </div>
        )}
        {actions && <div className="transition-opacity md:opacity-0 md:group-hover/msg:opacity-100 md:group-focus-within/msg:opacity-100">{actions}</div>}
      </div>
    );
  }

  return (
    <article className={cn("group/msg flex gap-3 animate-rise-in sm:gap-4", className)} aria-busy={status === "streaming" || undefined}>
      <Avatar name={author?.name ?? "IA"} kind={author?.kind ?? "agent"} size={28} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        {author && (
          <div className="mb-1.5 flex items-baseline gap-2 text-sm">
            <span className="font-medium text-fg">{author.name}</span>
            {author.detail && <span className="text-xs text-fg-subtle">{author.detail}</span>}
          </div>
        )}
        <div className="whitespace-pre-wrap break-words text-base leading-7 text-fg [&_a]:text-fg [&_a]:underline [&_a]:decoration-brand [&_a]:underline-offset-4 [&_code]:rounded-sm [&_code]:bg-ink-800 [&_code]:px-1 [&_code]:font-mono [&_code]:text-sm">
          {children}
          {status === "streaming" && <StreamingCaret />}
        </div>
        {!!attachments?.length && (
          <div className="mt-3 flex flex-wrap gap-2">
            {attachments.map((a) => (
              <AttachmentChip key={a.id} file={a} />
            ))}
          </div>
        )}
        {status === "error" && (
          <InlineAlert className="mt-3 flex items-center justify-between gap-3">
            <span>{errorMessage}</span>
            {onRetry && (
              <button type="button" onClick={onRetry} className="shrink-0 text-sm font-medium text-fg underline decoration-brand underline-offset-4">
                Tentar novamente
              </button>
            )}
          </InlineAlert>
        )}
        {actions && status !== "streaming" && (
          <div className="mt-2 -ml-1.5 transition-opacity md:opacity-0 md:group-hover/msg:opacity-100 md:group-focus-within/msg:opacity-100">
            {actions}
          </div>
        )}
      </div>
    </article>
  );
}
