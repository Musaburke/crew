// Checking and reading GitHub's webhooks for live updates (live.ts). No Cloudflare imports, so tests run in Node.

/** GitHub signs each webhook with the shared secret (X-Hub-Signature-256). Compared in constant time. */
export async function signed(secret: string, body: ArrayBuffer, header: string | null): Promise<boolean> {
  if (!secret || !header?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, body));
  const want = header.slice(7);
  if (!/^[0-9a-f]{64}$/.test(want)) return false; // also stops a non-hex pair passing as 0 below
  let diff = 0;
  for (let i = 0; i < mac.length; i++) diff |= mac[i] ^ parseInt(want.slice(i * 2, i * 2 + 2), 16);
  return diff === 0;
}

/** The repo a webhook is about, as GitHub's number for it, or null for events with no single repo. Never its name: after
 * a rename GitHub sends the new name, while open dashboards and old links still ask for the old one. */
export function repoOf(payload: unknown): string | null {
  const id = (payload as { repository?: { id?: unknown } })?.repository?.id;
  return Number.isSafeInteger(id) && (id as number) > 0 ? String(id) : null;
}

/** A request body, read only up to `max` bytes: a chunked body has no Content-Length, so the size is checked as it
 * arrives, never after the whole thing is in memory. null when it's too big. */
export async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<ArrayBuffer | null> {
  if (!body) return new ArrayBuffer(0);
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out.buffer;
}
