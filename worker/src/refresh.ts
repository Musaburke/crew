// GitHub's refresh tokens are single use. Two tabs (or two requests) noticing an expiring sign-in at the same moment
// would both spend the same refresh token: the second gets "bad refresh token" and its person is signed out.
// So one refresh per token: everyone asking with the same token shares the first answer for two minutes.
// In one Worker instance that is a shared promise (memo below); across instances, one small Durable Object per
// token (Refresher in live.ts) runs the same memo, so every request with that token lands on the same answer.

/** One run per key while it is fresh; later askers get the same promise. A failed run isn't kept, so it can retry. */
export function memo<T>(ttlMs = 120000, max = 1000, now = () => Date.now()) {
  const runs = new Map<string, { at: number; p: Promise<T> }>();
  return (key: string, run: () => Promise<T>): Promise<T> => {
    const t = now();
    for (const [k, v] of runs) if (t - v.at > ttlMs) runs.delete(k);
    const hit = runs.get(key);
    if (hit) return hit.p;
    if (runs.size >= max) runs.delete(runs.keys().next().value!);
    const p = run();
    runs.set(key, { at: t, p });
    p.then((v) => { if (v == null) runs.delete(key); }, () => runs.delete(key));
    return p;
  };
}

/** A refresh token's name for the memo: its SHA-256, so the token itself is never a key anywhere. */
export async function tokenKey(token: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Sign-ins on their way at the same time (two tabs), newest first, in one cookie: "<state>.<repo>~<state>.<repo>". */
const MAX_STATES = 4;
export const readStates = (raw: string) => raw.split('~').filter(Boolean).slice(0, MAX_STATES);
export const addState = (raw: string, one: string) => [one, ...readStates(raw)].slice(0, MAX_STATES).join('~');

/** One entry of the sign-in state cookie: "<hex state>.<repo to come back to>". The state is hex, so everything after its first
 * dot is the repo, whose name can have dots of its own (owner/my.repo). */
export function readState(raw: string): [string, string] {
  const dot = raw.indexOf('.');
  return dot < 0 ? [raw, ''] : [raw.slice(0, dot), raw.slice(dot + 1)];
}
