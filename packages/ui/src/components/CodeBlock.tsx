"use client";
import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";

/** Bloco de código das respostas: linguagem e botão de copiar. */
export function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="overflow-hidden rounded-md border border-line bg-ink-850">
      <div className="flex h-8 items-center justify-between border-b border-line px-3 text-xs text-fg-subtle">
        <span className="font-mono">{lang || "código"}</span>
        <button
          type="button"
          onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true), () => {})}
          className="inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 hover:bg-ink-800 hover:text-fg focus-visible:focus-ring"
          aria-label={copied ? "Código copiado" : "Copiar código"}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? "Copiado" : "Copiar"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-sm leading-relaxed">{code}</pre>
    </div>
  );
}
