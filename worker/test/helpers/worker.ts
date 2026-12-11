// Loads the real Worker (src/index.ts) in Node with a mock GitHub, so signed-in paths are tested without the live site.
import { register } from 'node:module';
register('./hook.mjs', import.meta.url);
const mod: any = await import('../../src/index.ts');
export const worker = mod.default as { fetch(req: Request, env: any): Promise<Response> };
const { seal } = await import('../../src/session.ts');

export const SESSION_KEY = Buffer.alloc(32, 7).toString('base64url');
export const SECRET_TOKEN = 'ghu_SECRETTOKEN123';
export const ASSETS = { fetch: async () => new Response('<html>app</html>', { headers: { 'content-type': 'text/html' } }) };
export const env = (extra: any = {}) => ({ ASSETS, GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'csecret', GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'crew-dashboard', GITHUB_APP_KEY: 'x', SESSION_KEY, ...extra });
export const H = 'https://crew.test';
export async function cookieFor(over: any = {}, key = SESSION_KEY) {
  const now = Math.floor(Date.now() / 1000);
  return `__Host-crew=${await seal(key, { a: SECRET_TOKEN, r: 'ghr_REFRESH', e: now + 3600, re: now + 86400, l: 'alice', s: now, ...over })}`;
}
export const dash = { 'x-crew': '1', 'sec-fetch-site': 'same-origin', origin: H };
/** Replace global fetch with a mock GitHub for one test. Returns the calls made. */
export function mockGitHub(handler: (url: string, init: any) => Response | Promise<Response>) {
  const calls: { url: string; init: any }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: any, init: any) => { calls.push({ url: String(u), init }); return handler(String(u), init); }) as any;
  return { calls, restore: () => { globalThis.fetch = real; } };
}
export const get = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) => new Request(H + path, { headers, ...init });
