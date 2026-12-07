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

/** The repo a webhook is about, lower-case "owner/name", or null for events with no single repo. */
export function repoOf(payload: unknown): string | null {
  const name = (payload as { repository?: { full_name?: unknown } })?.repository?.full_name;
  return typeof name === 'string' && /^[\w.-]{1,39}\/[\w.-]{1,100}$/.test(name) ? name.toLowerCase() : null;
}
