// Images in messages (#30): who may upload, who may look, and what counts as an image.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { worker, env, get, dash, cookieFor, mockGitHub, H } from './helpers/worker.ts';

const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
function kv(putError = false) {
  const m = new Map<string, { value: ArrayBuffer; metadata: any }>();
  return {
    m,
    put: async (k: string, v: Uint8Array, o: any) => { if (putError) throw new Error('KV PUT failed: 429'); m.set(k, { value: new Uint8Array(v).slice().buffer, metadata: o.metadata }); },
    list: async ({ prefix }: { prefix: string }) => ({ keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: v.metadata })), list_complete: true }),
    getWithMetadata: async (k: string) => m.get(k) || { value: null, metadata: null },
  };
}
/** GitHub where `access` is what this person can do: null = can't see the repo. */
const github = (access: { push: boolean } | null, installed = true) => mockGitHub((u) => {
  if (u.endsWith('/installation')) return new Response('{}', { status: installed ? 200 : 404 });
  return access ? Response.json({ id: 7, owner: { login: u.split('/repos/')[1]?.split('/')[0] }, permissions: access }) : new Response('{"message":"Not Found"}', { status: 404 });
});
const e = (images: any, extra: any = {}) => env({ IMAGES: images, GITHUB_APP_KEY: pem, ...extra });
const upload = async (body: Uint8Array, repo = 'o/r', headers: Record<string, string> = dash) =>
  new Request(`${H}/api/image?repo=${repo}`, { method: 'POST', headers: { ...headers, cookie: await cookieFor(), 'content-type': 'image/png' }, body });
const view = async (id: string, repo = 'o/r', cookie?: string) =>
  get(`/api/image?repo=${repo}&id=${id}`, { 'sec-fetch-site': 'same-origin', cookie: cookie ?? (await cookieFor()) });

test('someone who can push uploads an image and gets the same bytes back, locked down', async () => {
  const store = kv(), m = github({ push: true });
  try {
    const up = await worker.fetch(await upload(PNG), e(store));
    assert.equal(up.status, 201);
    const { id } = await up.json() as any;
    assert.match(id, /^[0-9a-f]{32}$/);
    const r = await worker.fetch(await view(id), e(store));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy')!, /sandbox/);
    assert.match(r.headers.get('cache-control')!, /private/);
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PNG);
  } finally { m.restore(); }
});

test('no image without a sign-in, from another site, or from a repo the person can’t see', async () => {
  const store = kv(), id = 'a'.repeat(32);
  store.m.set(`o/hidden/${id}`, { value: PNG.slice().buffer, metadata: {} });
  const m = github(null);
  try {
    assert.equal((await worker.fetch(await view(id, 'o/hidden', ''), e(store))).status, 401);
    assert.equal((await worker.fetch(get(`/api/image?repo=o/hidden&id=${id}`, { 'sec-fetch-site': 'cross-site', cookie: await cookieFor() }), e(store))).status, 403);
    assert.equal((await worker.fetch(await view(id, 'o/hidden'), e(store))).status, 403);
  } finally { m.restore(); }
});

test('an image only opens through its own repo', async () => {
  const store = kv(), id = 'b'.repeat(32), m = github({ push: false });
  store.m.set(`o/secret/${id}`, { value: PNG.slice().buffer, metadata: {} });
  try { assert.equal((await worker.fetch(await view(id, 'o/mine'), e(store))).status, 404); }
  finally { m.restore(); }
});

test('renaming the repo keeps its images, and one saved under the name before still opens', async () => {
  const store = kv(), old = 'c'.repeat(32), m = github({ push: true });
  store.m.set(`o/was/${old}`, { value: PNG.slice().buffer, metadata: {} });
  try {
    const { id } = await (await worker.fetch(await upload(PNG, 'o/was'), e(store))).json() as any;
    assert.equal((await worker.fetch(await view(id, 'o/now'), e(store))).status, 200);
    assert.equal((await worker.fetch(await view(old, 'o/was'), e(store))).status, 200);
  } finally { m.restore(); }
});

test('uploading needs push access, the crew App on the repo, and the dashboard’s own page', async () => {
  const store = kv();
  for (const [access, app] of [[{ push: false }, true], [null, true], [{ push: true }, false]] as const) {
    const m = github(access, app);
    try { assert.equal((await worker.fetch(await upload(PNG), e(store))).status, 403); } finally { m.restore(); }
  }
  assert.equal((await worker.fetch(await upload(PNG, 'o/r', {}), e(store))).status, 403);
  assert.equal(store.m.size, 0);
});

test('only real images up to 5 MB are kept, whatever the browser says they are', async () => {
  const store = kv(), m = github({ push: true });
  try {
    for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg"></svg>', '<html></html>', '']) {
      assert.equal((await worker.fetch(await upload(new TextEncoder().encode(bad)), e(store))).status, 415, bad);
    }
    const big = new Uint8Array(5 * 1024 * 1024 + 1); big.set(PNG);
    assert.equal((await worker.fetch(await upload(big), e(store))).status, 413);
    assert.equal(store.m.size, 0);
  } finally { m.restore(); }
});

test('a refused KV write, a missing store and too many uploads each say so plainly', async () => {
  const m = github({ push: true });
  try {
    const full = await worker.fetch(await upload(PNG), e(kv(true)));
    assert.equal(full.status, 503);
    assert.match((await full.json() as any).error, /^Could not upload/);
    assert.equal((await worker.fetch(await upload(PNG), e(undefined))).status, 503);
    assert.equal((await worker.fetch(await upload(PNG), e(kv(), { UPLOAD_LIMIT: { limit: async () => ({ success: false }) } }))).status, 429);
  } finally { m.restore(); }
});

test('one owner can’t keep more than 100 MB of images, across all their repos', async () => {
  const store = kv(), m = github({ push: true });
  store.m.set(`o/other/${'b'.repeat(32)}`, { value: PNG.slice().buffer, metadata: { size: 100 * 1024 * 1024 - 5 } });
  try {
    const r = await worker.fetch(await upload(PNG), e(store));
    assert.equal(r.status, 403);
    assert.match((await r.json() as any).error, /image space/);
    assert.equal(store.m.size, 1);
    assert.equal((await worker.fetch(await upload(PNG, 'p/r'), e(store))).status, 201, 'another owner is not affected');
  } finally { m.restore(); }
});
