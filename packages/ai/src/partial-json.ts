/**
 * Lê o valor (possivelmente incompleto) de um campo de texto de primeiro nível num JSON que ainda
 * está sendo transmitido, ex.: `{"reply": "Olá, tudo b` → `Olá, tudo b`. Tolerante a escapes
 * cortados no meio. Retorna null enquanto o campo ainda não começou.
 */
export function partialJsonString(snapshot: string, field: string): string | null {
  const key = JSON.stringify(field);
  let i = snapshot.indexOf(key);
  while (i >= 0) {
    let j = i + key.length;
    while (j < snapshot.length && /\s/.test(snapshot[j]!)) j++;
    if (snapshot[j] === ":") {
      j++;
      while (j < snapshot.length && /\s/.test(snapshot[j]!)) j++;
      if (j >= snapshot.length) return null;
      if (snapshot[j] !== '"') return null;
      return readString(snapshot, j + 1);
    }
    i = snapshot.indexOf(key, i + 1);
  }
  return null;
}

function readString(s: string, start: number): string {
  let out = "";
  for (let k = start; k < s.length; k++) {
    const c = s[k]!;
    if (c === '"') return out;
    if (c !== "\\") {
      out += c;
      continue;
    }
    const n = s[k + 1];
    if (n === undefined) return out; // escape cortado: espera o próximo pedaço
    k++;
    if (n === "u") {
      const hex = s.slice(k + 1, k + 5);
      if (hex.length < 4) return out;
      out += String.fromCharCode(parseInt(hex, 16));
      k += 4;
    } else out += ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" } as Record<string, string>)[n] ?? n;
  }
  return out;
}
