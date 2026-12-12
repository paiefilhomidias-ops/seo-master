import { Fragment, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { CodeBlock } from "./CodeBlock";

/**
 * Renderizador de Markdown mínimo e seguro (sem HTML): títulos, listas,
 * citações, código, tabelas, links (http/https), **negrito**, *itálico* e
 * `código`. Usado para exibir entregas de agentes e mensagens dos chats com a
 * tipografia do Design System.
 */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={m.index} className="font-semibold text-fg">{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={m.index} className="rounded-sm bg-ink-800 px-1 font-mono text-[0.9em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith("[")) {
      const lm = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(t)!;
      out.push(<a key={m.index} href={lm[2]} target="_blank" rel="noopener noreferrer nofollow" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">{lm[1]}</a>);
    }
    else out.push(<em key={m.index}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l) || (l.includes("|") && /\S\s*\|\s*\S/.test(l) && !l.trim().startsWith(">"));
const SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const tableStart = (lines: string[], i: number) => isRow(lines[i]!) && i + 1 < lines.length && SEP.test(lines[i + 1]!);
const cells = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

export function Markdown({ children, className }: { children: string; className?: string }) {
  const lines = children.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith("```")) code.push(lines[i++]!);
      i++;
      blocks.push(<CodeBlock key={i} code={code.join("\n")} lang={lang} />);
      continue;
    }
    // Tabela no formato GFM: cabeçalho | separador (---) | linhas.
    if (tableStart(lines, i)) {
      const head = cells(line);
      const align = cells(lines[i + 1]!).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left") as "left" | "center" | "right");
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isRow(lines[i]!)) rows.push(cells(lines[i++]!));
      blocks.push(
        <div key={i} className="max-w-full overflow-x-auto rounded-md border border-line">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-ink-800 text-fg">
              <tr>{head.map((c, j) => <th key={j} scope="col" style={{ textAlign: align[j] ?? "left" }} className="border-b border-line px-3 py-2 font-medium">{inline(c)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, k) => (
                <tr key={k} className="border-b border-line last:border-0">{head.map((_, j) => <td key={j} style={{ textAlign: align[j] ?? "left" }} className="px-3 py-2 align-top">{inline(r[j] ?? "")}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const size = ["text-xl", "text-lg", "text-base", "text-base"][h[1]!.length - 1];
      blocks.push(<p key={i} role="heading" aria-level={h[1]!.length + 2} className={cn(size, "mt-2 font-semibold tracking-tight text-fg")}>{inline(h[2]!)}</p>);
      i++;
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*•]|\d+[.)])\s+/, ""));
      const L = ordered ? "ol" : "ul";
      blocks.push(<L key={i} className={cn("flex flex-col gap-1 pl-5", ordered ? "list-decimal" : "list-disc", "marker:text-fg-subtle")}>{items.map((it, j) => <li key={j}>{inline(it)}</li>)}</L>);
      continue;
    }
    if (line.startsWith(">")) {
      const q: string[] = [];
      while (i < lines.length && lines[i]!.startsWith(">")) q.push(lines[i++]!.replace(/^>\s?/, ""));
      blocks.push(<blockquote key={i} className="border-l-2 border-line-strong pl-3 text-fg-muted">{inline(q.join(" "))}</blockquote>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|```|>|\s*([-*•]|\d+[.)])\s+)/.test(lines[i]!) && !(para.length && tableStart(lines, i))) para.push(lines[i++]!);
    blocks.push(<p key={i}>{para.map((p, j) => <Fragment key={j}>{j > 0 && <br />}{inline(p)}</Fragment>)}</p>);
  }
  return <div className={cn("flex flex-col gap-3 text-sm leading-6 text-fg-muted", className)}>{blocks}</div>;
}
