/**
 * Sanitizador de SVG por lista de permissões. Remove scripts, eventos,
 * referências externas, estilos arbitrários e qualquer elemento fora da lista.
 * Usado nos avatares gerados por IA antes de armazená-los.
 */
const ELEMENTS = new Set([
  "svg", "g", "defs", "lineargradient", "radialgradient", "stop", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon",
  "clippath", "mask", "filter", "fegaussianblur", "feoffset", "feblend", "fecolormatrix", "femerge", "femergenode", "feflood",
  "fecomposite", "fedropshadow", "title", "desc", "pattern", "text", "tspan",
]);
const ATTRS = new Set([
  "id", "viewbox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "d", "points",
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "stroke-dasharray",
  "opacity", "transform", "offset", "stop-color", "stop-opacity", "gradientunits", "gradienttransform", "spreadmethod", "clip-path",
  "clip-rule", "mask", "filter", "stddeviation", "dx", "dy", "in", "in2", "mode", "result", "values", "type", "flood-color",
  "flood-opacity", "operator", "preserveaspectratio", "patternunits", "xmlns", "maskunits", "filterunits",
  "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "letter-spacing", "paint-order",
]);
const SAFE_URL = /^url\(#[\w-]+\)$/;

export class SvgRejectedError extends Error {}

function cleanValue(name: string, value: string) {
  const v = value.trim();
  if (/[<>]|javascript:|data:|expression\(|@import/i.test(v)) return null;
  if (/url\(/i.test(v) && !SAFE_URL.test(v)) return null;
  if (name === "xmlns" && v !== "http://www.w3.org/2000/svg") return null;
  return v.replace(/"/g, "&quot;");
}

export function sanitizeSvg(input: string): string {
  const src = input.trim();
  if (src.length > 200_000) throw new SvgRejectedError("SVG muito grande.");
  if (/<!(--|\[CDATA|DOCTYPE|ENTITY)|<\?/i.test(src)) throw new SvgRejectedError("SVG contém construções não permitidas.");
  const out: string[] = [];
  const stack: string[] = [];
  let skip = 0;
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  let consumed = 0;
  while ((m = re.exec(src))) {
    if (m.index !== consumed) throw new SvgRejectedError("SVG malformado.");
    consumed = m.index + m[0].length;
    const [, closing, rawName, rawAttrs = "", selfClose, text] = m;
    if (text !== undefined) {
      if (!skip && /^(title|desc|text|tspan)$/.test(stack.at(-1) ?? "")) out.push(text.replace(/&(?!(amp|lt|gt|quot|apos);)/g, "&amp;").replace(/</g, "&lt;"));
      continue;
    }
    const name = rawName!.toLowerCase();
    const allowed = ELEMENTS.has(name);
    if (closing) {
      if (skip) {
        if (stack.pop() === name && --skip >= 0) continue;
        continue;
      }
      if (stack.at(-1) === name) {
        stack.pop();
        if (allowed) out.push(`</${rawName}>`);
      }
      continue;
    }
    if (skip || !allowed) {
      if (!selfClose) {
        stack.push(name);
        skip++;
      }
      continue;
    }
    const attrs: string[] = [];
    for (const a of rawAttrs.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const an = a[1]!.toLowerCase();
      if (!ATTRS.has(an)) continue;
      const v = cleanValue(an, a[2] ?? a[3] ?? "");
      if (v !== null) attrs.push(`${a[1]}="${v}"`);
    }
    out.push(`<${rawName}${attrs.length ? " " + attrs.join(" ") : ""}${selfClose ? "/" : ""}>`);
    if (!selfClose) stack.push(name);
  }
  if (consumed !== src.length) throw new SvgRejectedError("SVG malformado.");
  const svg = out.join("");
  if (!/^<svg[\s>]/i.test(svg) || !/<\/svg>$/i.test(svg)) throw new SvgRejectedError("O resultado não é um SVG válido.");
  if (!/viewBox=/i.test(svg)) throw new SvgRejectedError("SVG sem viewBox.");
  return svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"').replace(/(<svg[^>]*?)\s+xmlns="http:\/\/www\.w3\.org\/2000\/svg"(?=[^>]*xmlns=)/i, "$1");
}
