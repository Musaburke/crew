// Team text is rendered as text only. No component may set raw HTML, and the plan's Markdown renderer
// never makes a link that isn't http or https.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const src = path.join(import.meta.dirname, '..', 'src');

test('no component sets raw HTML', () => {
  for (const f of fs.readdirSync(src).filter((x) => /\.(tsx?|jsx?)$/.test(x))) {
    const text = fs.readFileSync(path.join(src, f), 'utf8');
    assert.ok(!/dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/.test(text), `${f} sets raw HTML`);
  }
});

test('the Markdown renderer refuses javascript: and other non-web links', () => {
  // safeHref is plain TypeScript inside a .tsx file: read it out and run it, so this test needs no JSX build.
  const code = fs.readFileSync(path.join(src, 'Markdown.tsx'), 'utf8');
  const body = /export function safeHref\(url: string\): string \| null \{([\s\S]*?)\n\}/.exec(code)![1];
  const safeHref = new Function('url', body) as (u: string) => string | null;
  assert.equal(safeHref('javascript:alert(1)'), null);
  assert.equal(safeHref('JaVaScRiPt:alert(1)'), null);
  assert.equal(safeHref('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(safeHref('vbscript:x'), null);
  assert.equal(safeHref('/relative'), null);
  assert.equal(safeHref('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(safeHref('http://example.com'), 'http://example.com/');
});
