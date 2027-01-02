// With cookies blocked, a browser throws on even looking at localStorage, which left a blank page: no sign-in, no demo.
// Then the page keeps its small choices in memory for this visit instead. Imported first, before anything reads them.
function memory(): Storage {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear() };
}
for (const k of ['localStorage', 'sessionStorage'] as const) {
  try { void window[k].length; } catch { Object.defineProperty(window, k, { value: memory(), configurable: true }); }
}
export {};
