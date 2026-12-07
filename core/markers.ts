// crew's hidden markers in GitHub text: <!-- crew:kind key=value ... -->. One parser for the plugin, the local
// server and the hosted Worker. Values are URI-encoded, so text can never close the comment or add a key.
// Who wrote a marker always comes from GitHub (the comment author), never from the marker itself.

export interface Marker { kind: string; attrs: Record<string, string>; arg?: string }

const ONE = /<!--\s*crew:([a-z][a-z-]*)((?:\s+[^\s>]+)*)\s*-->/;
const ALL = new RegExp(ONE.source, 'g');

function parse(m: RegExpExecArray | RegExpMatchArray): Marker {
  const attrs: Record<string, string> = {};
  let arg: string | undefined;
  for (const part of (m[2] || '').trim().split(/\s+/).filter(Boolean)) {
    const eq = part.indexOf('=');
    if (eq < 1) { arg ??= part; continue; }
    try { attrs[part.slice(0, eq)] = decodeURIComponent(part.slice(eq + 1)); } catch { /* a broken value is skipped */ }
  }
  return { kind: m[1], attrs, ...(arg ? { arg } : {}) };
}

/** The first crew marker in a text, or null. */
export function readMarker(text: string | null | undefined): Marker | null {
  const m = ONE.exec(text || '');
  return m ? parse(m) : null;
}
export function readMarkers(text: string | null | undefined): Marker[] {
  return [...(text || '').matchAll(ALL)].map(parse);
}

/** Write a marker. Logins lose a leading @; every value is encoded. */
export function marker(kind: string, attrs: Record<string, string | number | undefined> = {}, arg?: string): string {
  const parts = Object.entries(attrs).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return `<!-- crew:${kind}${arg ? ' ' + arg : ''}${parts.length ? ' ' + parts.join(' ') : ''} -->`;
}

/** Text with every crew marker taken out, for showing to people. */
export const stripMarkers = (text: string) => text.replace(ALL, '').replace(/\n{3,}/g, '\n\n').trim();
export const login = (v: string | undefined) => (v || '').replace(/^@/, '');

// ---- the due date in an issue body: <!-- crew:due 2026-12-10 --> ----
const DUE_LINE = /^[ \t]*<!--\s*crew:due(?:\s[^>]*)?-->[ \t]*\r?\n?/m;
export function readDue(body: string | null | undefined): string | null {
  const m = readMarkers(body).find((x) => x.kind === 'due');
  const v = m?.arg || m?.attrs.date;
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
/** The body with only its due line changed (added, replaced or removed). Everything else stays byte for byte. */
export function writeDue(body: string | null | undefined, due: string | null): string {
  const b = body || '';
  const line = due ? `<!-- crew:due ${due} -->` : '';
  if (DUE_LINE.test(b)) return b.replace(DUE_LINE, line ? line + '\n' : '');
  return line ? `${line}\n${b}` : b;
}

// ---- who owns a shared task: <!-- crew:with owner=jon equal=amira,priya --> ----
// GitHub keeps assignees as a set, so with helpers the owner is written down here. No line: the first assignee owns it.
const WITH_LINE = /^[ \t]*<!--\s*crew:with(?:\s[^>]*)?-->[ \t]*\r?\n?/m;
export function readWith(body: string | null | undefined): { owner: string; equal: string[] } | null {
  const m = readMarkers(body).find((x) => x.kind === 'with');
  if (!m?.attrs.owner) return null;
  const ok = (l: string) => /^[A-Za-z0-9-]{1,39}$/.test(l);
  return ok(m.attrs.owner) ? { owner: m.attrs.owner, equal: (m.attrs.equal || '').split(',').filter(ok) } : null;
}
/** The body with only its owner line changed. No helpers means no line. Everything else stays byte for byte. */
export function writeWith(body: string | null | undefined, owner: string | null, helpers: string[], equal: string[]): string {
  const b = body || '';
  const line = owner && helpers.length ? marker('with', { owner, equal: equal.join(',') || undefined }) : '';
  if (WITH_LINE.test(b)) return b.replace(WITH_LINE, line ? line + '\n' : '');
  return line ? `${line}\n${b}` : b;
}

// ---- a task's words: its description and checklist, with crew's marker lines kept ----
const CHECK_LINE = /^(\s*[-*] \[)( |x|X)(\] )(.+)$/;
/** A step's description: an indented, non-empty line right under it (2+ spaces or a tab). */
const NOTE_LINE = /^(?: {2,}|\t)\s*\S/;
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const isMarkerLine = (l: string) => /^[ \t]*<!--\s*crew:[a-z][a-z-]*(?:\s[^>]*)?-->[ \t]*$/.test(l);
/** A body with a new description and checklist, changing as little as it can. crew's marker lines (due date, owner)
 * stay at the top. Only the checklist changed: its lines change where they are. The description changed: the steps
 * go back under a "Done when" line if there is one, else at the end. */
export function writeContent(body: string | null | undefined, oldText: string, text: string, checklist: CheckItem[]): string {
  const lines = (body || '').split(/\r?\n/);
  const noteLine = (i: CheckItem, indent = '  ') => (i.note?.trim() ? [`${indent}${oneLine(i.note)}`] : []);
  const item = (i: CheckItem) => [`- [${i.done ? 'x' : ' '}] ${i.text}`, ...noteLine(i)];
  if (text.trim() === oldText.trim()) {
    const at = lines.map((l, k) => (CHECK_LINE.test(l) ? k : -1)).filter((k) => k >= 0);
    const notesOf = (k: number) => { const n: number[] = []; for (let j = k + 1; j < lines.length && NOTE_LINE.test(lines[j]) && !CHECK_LINE.test(lines[j]); j++) n.push(j); return n; };
    const replaced = new Map<number, string[]>();
    const drop = new Set<number>();
    at.forEach((k, idx) => {
      for (const j of notesOf(k)) drop.add(j);
      if (idx >= checklist.length) { drop.add(k); return; }
      const m = CHECK_LINE.exec(lines[k])!;
      replaced.set(k, [`${m[1]}${checklist[idx].done ? 'x' : ' '}${m[3]}${checklist[idx].text}`, ...noteLine(checklist[idx], `${m[1].match(/^\s*/)![0]}  `)]);
    });
    const extra = checklist.slice(at.length).flatMap(item);
    const last = at.length ? Math.max(at.at(-1)!, ...notesOf(at.at(-1)!)) : -1;
    const kept: string[] = [];
    lines.forEach((l, k) => { if (replaced.has(k)) kept.push(...replaced.get(k)!); else if (!drop.has(k)) kept.push(l); if (extra.length && k === last) kept.push(...extra); });
    if (extra.length && !at.length) { while (kept.length && !kept.at(-1)!.trim()) kept.pop(); if (kept.length) kept.push(''); kept.push(...extra); }
    return kept.join('\n');
  }
  const keep = lines.filter(isMarkerLine);
  const words = text.trim().split('\n');
  const list = checklist.flatMap(item);
  if (list.length) {
    const done = words.findIndex((l) => /^\W*done when\b/i.test(l));
    if (done >= 0) words.splice(done + 1, 0, ...list);
    else words.push(...(words.join('').trim() ? [''] : []), ...list);
  }
  return [...keep, ...words].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---- checklists: GitHub task-list lines ----
/** A checklist step: its title, whether it's ticked, and an optional one-line description, kept on the indented
 * line(s) under it, the way GitHub shows more text inside a list item. */
export type CheckItem = { text: string; done: boolean; note?: string };
export function readChecklist(body: string | null | undefined): CheckItem[] {
  const lines = (body || '').split(/\r?\n/);
  const out: CheckItem[] = [];
  lines.forEach((l, k) => {
    const m = /^\s*[-*] \[( |x|X)\] (.+)$/.exec(l);
    if (!m) return;
    const notes: string[] = [];
    for (let j = k + 1; j < lines.length && NOTE_LINE.test(lines[j]) && !CHECK_LINE.test(lines[j]); j++) notes.push(lines[j].trim());
    out.push({ text: m[2].trim(), done: m[1] !== ' ', ...(notes.length ? { note: notes.join(' ') } : {}) });
  });
  return out;
}
/** The body without its checklist (step lines and their descriptions): what the task's "What it is" shows. */
export function stripChecklist(body: string): string {
  const lines = body.split(/\r?\n/);
  const out: string[] = [];
  let inStep = false;
  for (const l of lines) {
    if (CHECK_LINE.test(l)) { inStep = true; continue; }
    if (inStep && NOTE_LINE.test(l)) continue;
    inStep = false;
    out.push(l);
  }
  return out.join('\n');
}
/** The body with only one checklist line ticked or unticked (counted the way readChecklist counts). Null if that
 * line isn't there. Everything else stays byte for byte. */
export function writeTick(body: string | null | undefined, index: number, done: boolean): string | null {
  let i = -1;
  let hit = false;
  const out = (body || '').replace(/^(\s*[-*] \[)( |x|X)(\] .+)$/gm, (line, a: string, _b: string, c: string) => {
    if (++i !== index) return line;
    hit = true;
    return `${a}${done ? 'x' : ' '}${c}`;
  });
  return hit ? out : null;
}
