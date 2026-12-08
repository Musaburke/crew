// Swapping a GitHub code or refresh token for a user token. Shared by the Worker and the Refresher Durable Object.
import { seal, type Session } from './session';

export const UA = 'crew-dashboard';
// Hosted: a 30-day cap on a sign-in, however often GitHub refreshes the token underneath.
export const MAX_SESSION = 30 * 86400;

/** GitHub's OAuth endpoint for the App: a code or a refresh token, swapped for a user token. */
export async function tokenFrom(app: { GITHUB_CLIENT_ID: string; GITHUB_CLIENT_SECRET: string }, params: Record<string, string>): Promise<Session | null> {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': UA },
    body: JSON.stringify({ client_id: app.GITHUB_CLIENT_ID, client_secret: app.GITHUB_CLIENT_SECRET, ...params }),
  });
  const t: any = await res.json().catch(() => null);
  if (!res.ok || !t?.access_token) return null;
  const now = Math.floor(Date.now() / 1000);
  return { a: t.access_token, r: t.refresh_token || '', e: t.expires_in ? now + Number(t.expires_in) : now + 8 * 3600, re: t.refresh_token_expires_in ? now + Number(t.refresh_token_expires_in) : now + MAX_SESSION, l: '', s: now };
}

/** The refresh itself: the new tokens, sealed for the cookie, keeping who signed in and when. */
export async function refreshSession(env: { GITHUB_CLIENT_ID: string; GITHUB_CLIENT_SECRET: string; SESSION_KEY: string }, s: Session): Promise<string | null> {
  const fresh = await tokenFrom(env, { grant_type: 'refresh_token', refresh_token: s.r });
  return fresh ? seal(env.SESSION_KEY, { ...fresh, l: s.l, s: s.s }) : null;
}
