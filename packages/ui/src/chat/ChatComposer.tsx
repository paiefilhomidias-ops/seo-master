"use client";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Square } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "../components/Button";
import { AttachmentButton, AttachmentChip } from "./Attachments";

export type ComposerSubmit = { text: string; files: File[] };

export type ChatComposerProps = {
  onSubmit: (payload: ComposerSubmit) => void;
  /** Enquanto true, o botão vira "Parar" e o envio fica bloqueado. */
  isGenerating?: boolean;
  onStop?: () => void;
  placeholder?: string;
  disabled?: boolean;
  /** Habilita anexos; `accept` segue o atributo HTML. */
  attachments?: boolean | { accept?: string; maxFiles?: number };
  /** Controles à esquerda, após o anexo (ex.: <AgentSelector>). */
  leftControls?: ReactNode;
  /** Controles à direita, antes do enviar (ex.: <ModelSelector>, <VoiceControls>). */
  rightControls?: ReactNode;
  autoFocus?: boolean;
  /** Altura máxima do texto em px antes de rolar. */
  maxHeight?: number;
  /** Salva o rascunho localmente com esta chave (ex.: por conversa) e o restaura ao voltar. */
  draftKey?: string;
  className?: string;
};

export function ChatComposer({
  onSubmit,
  isGenerating,
  onStop,
  placeholder = "Escreva sua mensagem…",
  disabled,
  attachments = true,
  leftControls,
  rightControls,
  autoFocus,
  maxHeight = 240,
  draftKey,
  className,
}: ChatComposerProps) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const ref = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();
  const attachCfg = typeof attachments === "object" ? attachments : {};
  const maxFiles = attachCfg.maxFiles ?? 10;

  // Rascunho por conversa: restaura ao montar/trocar e salva a cada alteração.
  useEffect(() => {
    if (!draftKey) return;
    try {
      setText(localStorage.getItem(`sm.draft.${draftKey}`) ?? "");
    } catch {}
  }, [draftKey]);
  useEffect(() => {
    if (!draftKey) return;
    try {
      if (text) localStorage.setItem(`sm.draft.${draftKey}`, text);
      else localStorage.removeItem(`sm.draft.${draftKey}`);
    } catch {}
  }, [draftKey, text]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  }, [text, maxHeight]);

  const canSend = !disabled && !isGenerating && (text.trim().length > 0 || files.length > 0);

  const submit = useCallback(() => {
    if (!canSend) return;
    onSubmit({ text: text.trim(), files });
    setText("");
    setFiles([]);
    ref.current?.focus();
  }, [canSend, files, onSubmit, text]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className={cn(
        "rounded-xl border border-line-strong bg-ink-800 shadow-md transition-[border-color,box-shadow] duration-200",
        "focus-within:border-line-focus",
        disabled && "opacity-60",
        className,
      )}
    >
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2 px-3 pt-3">
          {files.map((f, i) => (
            <AttachmentChip
              key={`${f.name}-${i}`}
              file={{ id: String(i), name: f.name, size: f.size, type: f.type }}
              onRemove={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
            />
          ))}
        </div>
      )}

      <label className="sr-only" htmlFor={inputId}>
        Mensagem
      </label>
      <textarea
        id={inputId}
        ref={ref}
        rows={1}
        value={text}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-base leading-6 text-fg placeholder:text-fg-subtle outline-none focus-visible:shadow-none"
      />

      <div className="flex min-w-0 items-center gap-1 px-2 pb-2 pt-1">
        {attachments && (
          <AttachmentButton
            accept={attachCfg.accept}
            disabled={disabled || files.length >= maxFiles}
            onFiles={(incoming) => setFiles((cur) => [...cur, ...incoming].slice(0, maxFiles))}
          />
        )}
        {leftControls}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {rightControls}
          {isGenerating ? (
            <IconButton variant="secondary" label="Parar geração" icon={<Square size={14} className="fill-current" />} onClick={onStop} />
          ) : (
            <IconButton type="submit" variant="primary" label="Enviar mensagem" icon={<ArrowUp size={18} />} disabled={!canSend} />
          )}
        </div>
      </div>
    </form>
  );
}
