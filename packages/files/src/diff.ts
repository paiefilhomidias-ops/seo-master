/** Diferença por linhas (LCS) entre dois textos; limitada para não pesar no servidor. */
export const DIFF_MAX_LINES = 2_000;

export function lineDiff(a: string, b: string) {
  const A0 = a.split(/\r?\n/);
  const B0 = b.split(/\r?\n/);
  const truncated = A0.length > DIFF_MAX_LINES || B0.length > DIFF_MAX_LINES;
  const A = A0.slice(0, DIFF_MAX_LINES);
  const B = B0.slice(0, DIFF_MAX_LINES);
  const n = A.length, m = B.length;
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i * w + j] = A[i] === B[j] ? dp[(i + 1) * w + j + 1]! + 1 : Math.max(dp[(i + 1) * w + j]!, dp[i * w + j + 1]!);
  const lines: { op: "same" | "add" | "del"; text: string }[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { lines.push({ op: "same", text: A[i]! }); i++; j++; }
    else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) lines.push({ op: "del", text: A[i++]! });
    else lines.push({ op: "add", text: B[j++]! });
  }
  while (i < n) lines.push({ op: "del", text: A[i++]! });
  while (j < m) lines.push({ op: "add", text: B[j++]! });
  return { lines, added: lines.filter((l) => l.op === "add").length, removed: lines.filter((l) => l.op === "del").length, truncated };
}
