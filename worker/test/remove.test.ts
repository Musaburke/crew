import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
register('./helpers/hook.mjs', import.meta.url);
const { removeCrew, removePlan, withoutCrew, settingsWithoutCrew, PR_TEMPLATE, TASK_TEMPLATE } = await import('../../core/remove.ts');
const { allowed, GitHubError } = await import('../../core/gh.ts');
const { parseConfig, withCollaborators } = await import('../../core/snapshot.ts');
// @ts-ignore: plain JS
const { addCollaborators } = await import('../../plugin/scripts/lib.mjs');

const repo = { owner: 'acme', name: 'shop' };
const tpl = (p: string) => fs.readFileSync(new URL(`../../plugin/templates/${p}`, import.meta.url), 'utf8');
const b64 = (s: string) => Buffer.from(s).toString('base64');
const CFG = { mainBranch: 'main', people: [{ name: 'Amira', github: 'amira' }, { name: 'Bo', github: 'bo' }], leads: ['amira'] };

/** A fake GitHub that records every write and refuses anything the real client would refuse. */
function fake(o: { me?: string; perm?: string; people?: [string, string][] | null; cfg?: any; files?: Record<string, string> } = {}) {
  const files: Record<string, string> = o.files ?? { 'crew.json': JSON.stringify(o.cfg ?? CFG), '.github/workflows/crew-check.yml': 'x', '.github/pull_request_template.md': PR_TEMPLATE, '.github/ISSUE_TEMPLATE/task.md': 'our own', 'AGENTS.md': `# Mine\n\nKeep.\n\n${tpl('AGENTS.md')}`, 'CLAUDE.md': '# CLAUDE.md\n\n<!-- crew -->\nThis repo uses crew: read AGENTS.md.\n', 'docs/notes.md': 'gotcha' };
  const people = o.people === undefined ? [['amira', 'ADMIN'], ['bo', 'WRITE']] : o.people;
  const writes: [string, string, any][] = [];
  const gh = {
    async graphql() {
      return { viewer: { login: o.me ?? 'bo' }, repository: { viewerPermission: o.perm ?? 'WRITE', collaborators: people && { edges: people.map(([login, permission]) => ({ permission, node: { login } })) }, crew: files['crew.json'] ? { text: files['crew.json'] } : null, board: { nodes: [{ number: 7 }] } } };
    },
    async rest(method: any, path: string, body?: any): Promise<any> {
      assert.ok(allowed(method, path, body), `blocked: ${method} ${path}`);
      if (method !== 'GET') writes.push([method, path, body]);
      if (path.startsWith('git/ref/')) return { object: { sha: 'a'.repeat(40) } };
      if (path === 'pulls') return { number: 9 };
      if (path.startsWith('labels?')) return [{ name: 'doing' }, { name: 'crew:board' }, { name: 'bug' }, { name: 'release' }];
      if (method === 'GET') { const f = path.replace(/^contents\//, '').replace(/\?.*/, ''); if (!(f in files)) { throw new GitHubError('no', 404); } return { sha: 's', content: b64(files[f]) }; }
      return {};
    },
  };
  return { gh, writes };
}
const deleted = (w: [string, string, any][]) => w.filter((x) => x[0] === 'DELETE' && x[1].startsWith('contents/')).map((x) => x[1].slice(9));

test('the copied templates match what setup writes', () => {
  assert.equal(PR_TEMPLATE, tpl('github/pull_request_template.md'));
  assert.equal(TASK_TEMPLATE, tpl('github/ISSUE_TEMPLATE/task.md'));
});

test('who may do what', async () => {
  const mode = async (o: Parameters<typeof fake>[0]) => (await removePlan(fake(o).gh, repo)).mode;
  assert.equal(await mode({ me: 'amira', perm: 'ADMIN' }), 'delete');
  assert.equal(await mode({}), 'leave');
  // A crew lead and a GitHub maintainer are not admins.
  assert.equal(await mode({ cfg: { ...CFG, leads: ['bo'] } }), 'leave');
  assert.equal(await mode({ perm: 'MAINTAIN' }), 'leave');
  assert.equal(await mode({ cfg: { ...CFG, people: [{ github: 'bo' }] }, people: [['bo', 'WRITE']] }), 'delete');
  // Not solo when the list can't be read, or someone else has write access.
  assert.equal(await mode({ cfg: { ...CFG, people: [{ github: 'bo' }] }, people: null }), 'leave');
  assert.equal(await mode({ cfg: { ...CFG, people: [{ github: 'bo' }] } }), 'leave');
  assert.equal(await mode({ me: 'zed', perm: 'READ' }), 'none');
  assert.equal(await mode({ cfg: { ...CFG, left: ['bo'] } }), 'rejoin');
  assert.equal(await mode({ perm: 'ADMIN', files: {} }), 'none');
});

test('a member cannot delete, whatever the page sends', async () => {
  const { gh, writes } = fake();
  const out = await removeCrew(gh, repo, { mode: 'delete', confirm: 'shop', extras: true });
  assert.equal(out.ok, false);
  assert.equal(writes.length, 0);
});

test('deleting needs the repo name typed', async () => {
  const { gh, writes } = fake({ me: 'amira', perm: 'ADMIN' });
  assert.equal((await removeCrew(gh, repo, { mode: 'delete', confirm: 'sho' })).ok, false);
  assert.equal(writes.length, 0);
});

test('leaving removes only yourself, and write access does not put you back', async () => {
  const { gh, writes } = fake();
  const out = await removeCrew(gh, repo, { mode: 'leave' });
  assert.equal(out.ok, true);
  assert.deepEqual(writes.map((w) => [w[0], w[1]]), [['PUT', 'contents/crew.json']]);
  const text = Buffer.from(writes[0][2].content, 'base64').toString();
  const cfg = parseConfig(text)!;
  assert.deepEqual(cfg.left, ['bo']);
  assert.deepEqual(cfg.people.map((p) => p.github), ['amira']);
  const edges = { edges: [{ permission: 'WRITE', node: { login: 'Bo' } }, { permission: 'ADMIN', node: { login: 'amira' } }] };
  assert.deepEqual(withCollaborators(cfg, edges).people.map((p) => p.github), ['amira']);
  assert.deepEqual(addCollaborators(JSON.parse(text), { logins: ['Bo', 'amira'], whole: true }).people.map((p: any) => p.github), ['amira']);
});

test('delete: a pull request from a crew-remove branch, crew files only by default', async () => {
  const { gh, writes } = fake({ me: 'amira', perm: 'ADMIN' });
  const out = await removeCrew(gh, repo, { mode: 'delete', confirm: 'Shop' }, 1000);
  assert.ok(out.ok && out.pr === 9);
  assert.deepEqual(deleted(writes), ['.github/workflows/crew-check.yml', '.github/pull_request_template.md', 'CLAUDE.md', 'crew.json']);
  for (const [m, p, body] of writes) if (p.startsWith('contents/')) assert.match(body.branch, /^crew-remove-/, `${m} ${p}`);
  const agents = writes.find((w) => w[1] === 'contents/AGENTS.md')!;
  assert.equal(Buffer.from(agents[2].content, 'base64').toString(), '# Mine\n\nKeep.\n');
  assert.ok(out.ok && out.kept.includes('.github/ISSUE_TEMPLATE/task.md') && out.kept.includes('docs/notes.md'));
  assert.ok(!writes.some((w) => w[1].startsWith('labels/') || w[1].startsWith('issues/') || w[1].includes('/merge')));
});

test('delete with board, notes and labels', async () => {
  const { gh, writes } = fake({ me: 'amira', perm: 'ADMIN' });
  await removeCrew(gh, repo, { mode: 'delete', confirm: 'shop', extras: true });
  assert.ok(deleted(writes).includes('docs/notes.md'));
  assert.deepEqual(writes.filter((w) => w[1].startsWith('labels/')).map((w) => w[1]), ['labels/doing', 'labels/crew%3Aboard']);
  assert.ok(writes.some((w) => w[0] === 'PATCH' && w[1] === 'issues/7'));
});

test('nothing can be deleted or rewritten on main', () => {
  for (const p of ['contents/crew.json', 'contents/AGENTS.md']) assert.equal(allowed('DELETE', p, { branch: 'main' }), false);
  assert.equal(allowed('PUT', 'contents/AGENTS.md', { branch: 'main' }), false);
  assert.equal(allowed('DELETE', 'contents/src/app.ts', { branch: 'crew-remove-a-1' }), false);
  assert.equal(allowed('DELETE', 'labels/bug'), false);
});

test('CLAUDE.md and settings keep what is not crew’s', () => {
  assert.equal(withoutCrew('CLAUDE.md', '# CLAUDE.md\n\nMine.\n\n<!-- crew -->\nThis repo uses crew: x.\n\n## More\n'), '# CLAUDE.md\n\nMine.\n\n## More\n');
  assert.equal(settingsWithoutCrew('{"enabledPlugins":{"crew@crew":true},"permissions":{"allow":["Skill(crew:status)","Bash(ls)"]}}'), '{\n  "permissions": {\n    "allow": [\n      "Bash(ls)"\n    ]\n  }\n}\n');
  assert.equal(settingsWithoutCrew('nope'), null);
});
