/*
 * Formatação para o Telegram (parse_mode HTML): só as tags documentadas
 * (<b>, <i>, <s>, <u>, <code>, <pre>, <a href>, <blockquote>), com todo o texto escapado.
 */

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");

/** Formatação de uma linha de Markdown (negrito, itálico, código, links, tachado). */
function inline(line: string) {
  const codes: string[] = [];
  let s = line.replace(/`([^`\n]+)`/g, (_m, c: string) => {
    codes.push(`<code>${esc(c)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  const links: string[] = [];
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, t: string, u: string) => {
    links.push(`<a href="${escAttr(u)}">${esc(t)}</a>`);
    return `\u0001${links.length - 1}\u0001`;
  });
  s = esc(s)
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/__([^_\n]+)__/g, "<b>$1</b>")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1<i>$2</i>")
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, "$1<i>$2</i>")
    .replace(/~~([^~\n]+)~~/g, "<s>$1</s>");
  return s.replace(/\u0001(\d+)\u0001/g, (_m, i: string) => links[Number(i)]!).replace(/\u0000(\d+)\u0000/g, (_m, i: string) => codes[Number(i)]!);
}

/** Markdown (respostas dos agentes) → HTML do Telegram. */
export function mdToHtml(md: string) {
  const out: string[] = [];
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    const fence = l.match(/^\s*```(\w+)?\s*$/);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) body.push(lines[i++]!);
      i++;
      out.push(fence[1] ? `<pre><code class="language-${escAttr(fence[1])}">${esc(body.join("\n"))}</code></pre>` : `<pre>${esc(body.join("\n"))}</pre>`);
      continue;
    }
    const h = l.match(/^\s{0,3}#{1,6}\s+(.*)$/);
    if (h) out.push(`<b>${inline(h[1]!)}</b>`);
    else if (/^\s*>\s?/.test(l)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) q.push(inline(lines[i++]!.replace(/^\s*>\s?/, "")));
      out.push(`<blockquote>${q.join("\n")}</blockquote>`);
      continue;
    } else if (/^\s*[-*+]\s+/.test(l)) out.push(`• ${inline(l.replace(/^\s*[-*+]\s+/, ""))}`);
    else if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) out.push("────────");
    else out.push(inline(l));
    i++;
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Divide Markdown em partes que, convertidas, cabem numa mensagem (4096 caracteres),
 * sem quebrar blocos de código: cada parte é convertida separadamente.
 */
export function splitMarkdown(md: string, max = 3_500): string[] {
  const blocks: string[] = [];
  let cur: string[] = [];
  let inFence = false;
  for (const line of md.replace(/\r\n/g, "\n").split("\n")) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    cur.push(line);
    if (!inFence && line.trim() === "") {
      blocks.push(cur.join("\n"));
      cur = [];
    }
  }
  if (cur.length) blocks.push(cur.join("\n"));
  const parts: string[] = [];
  let acc = "";
  const flush = () => {
    if (acc.trim()) parts.push(acc.trim());
    acc = "";
  };
  for (const b of blocks) {
    if ((acc + b).length <= max) {
      acc += (acc ? "\n" : "") + b;
      continue;
    }
    flush();
    if (b.length <= max) acc = b;
    else {
      // Bloco grande demais (ex.: código longo): corta por linhas, fechando e reabrindo o bloco de código.
      const fenced = /^\s*```/.test(b);
      const body = fenced ? b.replace(/^\s*```\w*\n?/, "").replace(/\n?\s*```\s*$/, "") : b;
      let piece = "";
      for (const line of body.split("\n")) {
        const ln = line.length > max - 20 ? line.slice(0, max - 20) : line;
        if ((piece + ln).length > max - 20) {
          parts.push(fenced ? `\`\`\`\n${piece}\n\`\`\`` : piece);
          piece = "";
        }
        piece += (piece ? "\n" : "") + ln;
      }
      if (piece) parts.push(fenced ? `\`\`\`\n${piece}\n\`\`\`` : piece);
    }
  }
  flush();
  return parts.length ? parts : [""];
}

/** Texto simples cortado com reticências (títulos, resumos, legendas). */
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Data AAAA-MM-DD → DD/MM/AAAA. */
export const dmy = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
