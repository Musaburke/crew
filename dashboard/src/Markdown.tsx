import type { ReactNode } from 'react';

/**
 * A small, safe Markdown renderer for the plan document. It turns text into React elements only, never HTML,
 * so nothing in the document can run. Covers headings 1-3, ordered and unordered lists, checkboxes, bold,
 * italic, inline code and links (http and https only).
 */
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** Inline formatting: `code`, **bold**, *italic* / _italic_, [text](url). */
export function inline(text: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|_([^_]+)_|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1] !== undefined) out.push(<code key={k}>{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={k}>{inline(m[2], k)}</strong>);
    else if (m[3] !== undefined || m[4] !== undefined) out.push(<em key={k}>{inline(m[3] ?? m[4], k)}</em>);
    else {
      const href = safeHref(m[6]);
      out.push(href ? <a key={k} href={href} target="_blank" rel="noopener noreferrer">{inline(m[5], k)}</a> : <span key={k}>{m[5]}</span>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const k = `l${out.length}`;
    const items = list.items.map((raw, i) => {
      const box = /^\[([ xX])\]\s+(.*)$/.exec(raw);
      return (
        <li key={i} className={box ? 'check-item' : undefined}>
          {box && <input type="checkbox" checked={box[1] !== ' '} readOnly disabled aria-label={box[1] !== ' ' ? 'done' : 'not done'} />}
          {inline(box ? box[2] : raw, `${k}-${i}`)}
        </li>
      );
    });
    out.push(list.ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>);
    list = null;
  };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      const ordered = Boolean(ol);
      if (list && list.ordered !== ordered) flush();
      list ||= { ordered, items: [] };
      list.items.push((ul || ol)![1]);
      continue;
    }
    flush();
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const k = `b${out.length}`;
    if (h) {
      const level = h[1].length;
      if (level === 1) out.push(<p key={k} className="doc-title">{inline(h[2], k)}</p>);
      else if (level === 2) out.push(<h3 key={k}>{inline(h[2], k)}</h3>);
      else out.push(<h4 key={k}>{inline(h[2], k)}</h4>);
    } else if (line.trim()) out.push(<p key={k}>{inline(line, k)}</p>);
  }
  flush();
  return <div className="doc">{out}</div>;
}
