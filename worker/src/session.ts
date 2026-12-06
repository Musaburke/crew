// The session cookie: GitHub tokens sealed with AES-GCM under a key only the Worker holds. The browser keeps it
// (HttpOnly, so page scripts can't read it); the server keeps nothing. A changed or forged cookie fails to open.
export interface Session {
  a: string; // user access token (8 hours)
  r: string; // refresh token
  e: number; // access token expiry, unix seconds
  re: number; // refresh token expiry
  l: string; // GitHub login
  s: number; // when this sign-in started, unix seconds
}

const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const keys = new Map<string, Promise<CryptoKey>>();
function keyOf(secret: string) {
  let k = keys.get(secret);
  if (!k) { k = crypto.subtle.importKey('raw', unb64u(secret.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')), 'AES-GCM', false, ['encrypt', 'decrypt']); keys.set(secret, k); }
  return k;
}

export async function seal(secret: string, s: Session): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('crew-session-v1') }, await keyOf(secret), new TextEncoder().encode(JSON.stringify(s))));
  return `v1.${b64u(iv)}.${b64u(ct)}`;
}

export async function unseal(secret: string, value: string): Promise<Session | null> {
  const [v, iv, ct] = (value || '').split('.');
  if (v !== 'v1' || !iv || !ct || value.length > 3800) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv), additionalData: new TextEncoder().encode('crew-session-v1') }, await keyOf(secret), unb64u(ct));
    const s = JSON.parse(new TextDecoder().decode(pt));
    return typeof s?.a === 'string' && typeof s?.e === 'number' ? s : null;
  } catch {
    return null;
  }
}
