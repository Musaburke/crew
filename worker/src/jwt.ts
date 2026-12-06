// The App's own short-lived token (RS256 JWT, 9 minutes), only for asking GitHub whether the App is installed on a repo.
let cached: { key: string; at: number; jwt: string } | null = null;

const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text = (o: unknown) => b64u(new TextEncoder().encode(JSON.stringify(o)));

export async function appJwt(appId: string, pem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.key === appId && now - cached.at < 300) return cached.jwt;
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const body = `${text({ alg: 'RS256', typ: 'JWT' })}.${text({ iat: now - 60, exp: now + 540, iss: appId })}`;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body)));
  const jwt = `${body}.${b64u(sig)}`;
  cached = { key: appId, at: now, jwt };
  return jwt;
}
