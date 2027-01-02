// Swapping a GitHub code or refresh token for a user token. Shared by the Worker and the Refresher Durable Object.
import { seal, type Session } from './session';

export const UA = 'crew-dashboard';
// Hosted: a 30-day cap on a sign-in, however often GitHub refreshes the token underneath.
export const MAX_SESSION = 30 * 86400;

/** GitHub's OAuth endpoint for the App: a code or a refresh token, swapped for a user token. Null when GitHub says no to
 * it (its refusals are JSON with an `error`). Throws when GitHub didn't answer: the code or token may still be good. */
export async function tokenFrom(app: { GITHUB_CLIENT_ID: string; GITHUB_CLIENT_SECRET: string }, params: Record<string, string>): Promise<Session | null> {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': UA },
    body: JSON.stringify({ client_id: app.GITHUB_CLIENT_ID, client_secret: app.GITHUB_CLIENT_SECRET, ...params }),
  });
  const t: any = await res.json().catch(() => null);
  if (!t?.access_token) { if (t?.error) return null; throw new Error('GitHub did not answer.'); }
  if (!res.ok) return null;
  const now = Math.floor(Date.now() / 1000);
  return { a: t.access_token, r: t.refresh_token || '', e: t.expires_in ? now + Number(t.expires_in) : now + 8 * 3600, re: t.refresh_token_expires_in ? now + Number(t.refresh_token_expires_in) : now + MAX_SESSION, l: '', s: now };
}

/** The refresh itself: the new tokens, sealed for the cookie, keeping who signed in and when. */
export async function refreshSession(env: { GITHUB_CLIENT_ID: string; GITHUB_CLIENT_SECRET: string; SESSION_KEY: string }, s: Session): Promise<string | null> {
  const fresh = await tokenFrom(env, { grant_type: 'refresh_token', refresh_token: s.r });
  return fresh ? seal(env.SESSION_KEY, { ...fresh, l: s.l, s: s.s }) : null;
}

/** Ends a sign-in at GitHub for good. Revoking the access token alone leaves the refresh token alive, and a copied
 * cookie holds both. A refresh token works once, and using it kills the old access token too: so spend it here, revoke
 * the new access token, and keep the new refresh token nowhere. True when nothing in the old cookie can work any more. */
export async function endSession(app: { GITHUB_CLIENT_ID: string; GITHUB_CLIENT_SECRET: string }, s: Session): Promise<boolean> {
  let token = s.a;
  let spent = true;
  if (s.r && s.re > Math.floor(Date.now() / 1000)) {
    const t: any = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': UA },
      body: JSON.stringify({ client_id: app.GITHUB_CLIENT_ID, client_secret: app.GITHUB_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: s.r }),
    }).then((r) => r.json()).catch(() => null);
    if (t?.access_token) token = t.access_token;
    else spent = t?.error === 'bad_refresh_token'; // already used or expired; anything else means it may still work
  }
  const res = await fetch(`https://api.github.com/applications/${app.GITHUB_CLIENT_ID}/token`, {
    method: 'DELETE',
    headers: { authorization: `Basic ${btoa(`${app.GITHUB_CLIENT_ID}:${app.GITHUB_CLIENT_SECRET}`)}`, accept: 'application/vnd.github+json', 'user-agent': UA, 'content-type': 'application/json' },
    body: JSON.stringify({ access_token: token }),
  }).catch(() => null);
  // 204 revoked it; 404 means GitHub no longer knows the token. Anything else: it may still work for a while.
  return spent && !!res && (res.ok || res.status === 404);
}
