// A line diff for showing what one save of the plan changed. No imports, so the page and tests load it directly.
export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string };

/** Line diff between two versions (longest common subsequence). Plans are short, so the simple way is fine;
 * past 2000 lines a side it falls back to "all removed, all added" rather than doing a huge table. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const b = after.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  if (!before) return after ? b.map((text) => ({ kind: 'add', text })) : [];
  if (!after) return a.map((text) => ({ kind: 'del', text }));
  if (a.length > 2000 || b.length > 2000) return [...a.map((text) => ({ kind: 'del' as const, text })), ...b.map((text) => ({ kind: 'add' as const, text }))];
  const m = a.length, n = b.length;
  const t: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) { out.push({ kind: 'same', text: a[i] }); i++; j++; }
    else if (t[i + 1][j] >= t[i][j + 1]) out.push({ kind: 'del', text: a[i++] });
    else out.push({ kind: 'add', text: b[j++] });
  }
  while (i < m) out.push({ kind: 'del', text: a[i++] });
  while (j < n) out.push({ kind: 'add', text: b[j++] });
  return out;
}
