// Generated command variants for the guard. Shared by guard-generated.test.mjs.
// The session repo R is on main. O and "O 2" are other folders (not this repo). Each variant says whether it
// touches R. A variant that touches R must be denied; one that only touches other folders must be allowed.
import path from 'node:path';

export const R = path.resolve('/work/repo');
export const O = path.resolve('/work/other');
export const O2 = path.resolve('/work/other two');

/** Folder states reached by a prefix. `dir` is where later commands run. */
const prefixes = [
  { p: '', dir: R },
  { p: `cd ${O} && `, dir: O },
  { p: `cd ${O}; `, dir: O },
  { p: `cd "${O2}" && `, dir: O2 },
  { p: `cd '${O2}' && `, dir: O2 },
  { p: `cd ${O} && cd ${R} && `, dir: R },
  { p: `cd ${O}; cd ../repo; `, dir: R },
  { p: `D=${O}; cd $D && `, dir: O },
  { p: `export D=${O} && cd "$D" && `, dir: O },
  { p: `D=${O}; E=$D/sub; cd \${E} && `, dir: path.join(O, 'sub') },
  { p: 'cd sub && ', dir: path.join(R, 'sub') },
  { p: 'cd .. && ', dir: path.dirname(R) },
  { p: `cd ${O} && cd .. && cd repo && `, dir: R },
  { p: `pushd ${O} && `, dir: O },
  { p: `cd ${O}\n`, dir: O },
];

/** File arguments, as a function of where the command runs. */
const files = [
  (dir) => ({ f: 'a.txt', abs: path.join(dir, 'a.txt') }),
  (dir) => ({ f: './deep/b.txt', abs: path.join(dir, 'deep/b.txt') }),
  () => ({ f: `${R}/c.txt`, abs: `${R}/c.txt` }),
  () => ({ f: `${O}/d.txt`, abs: `${O}/d.txt` }),
  () => ({ f: '../repo/e.txt', rel: true }),
  () => ({ f: '../other/f.txt', rel: true }),
  () => ({ f: '/tmp/g.txt', abs: '/tmp/g.txt' }),
  () => ({ f: '/dev/null', abs: '/dev/null' }),
];

const actions = [
  (f) => `echo x > ${f}`,
  (f) => `echo x >> ${f}`,
  (f) => `echo x>${f}`,
  (f) => `printf 'a > b' > ${f}`,
  (f) => `echo "a > b" > ${f}`,
  (f) => `cat <<EOF > ${f}\nx\nEOF`,
  (f) => `echo x | tee ${f}`,
  (f) => `touch ${f}`,
  (f) => `rm -f ${f}`,
  (f) => `mkdir -p ${f}`,
  (f) => `sed -i.bak s/a/b/ ${f}`,
  (f) => `cp /tmp/src ${f}`,
  (f) => `ln -s /tmp/src ${f}`,
  (f) => `mv /tmp/src ${f}`,
  (f) => `npm test > ${f} 2>&1`,
];

const inside = (abs) => { const r = path.relative(R, abs); return !r.startsWith('..') && !path.isAbsolute(r); };

/** Writes: prefix x action x file. `touches` is whether R changes. */
export function writeVariants() {
  const out = [];
  for (const { p, dir } of prefixes) {
    for (const mk of files) {
      const { f, abs, rel } = mk(dir);
      const target = rel ? path.resolve(dir, f) : abs;
      for (const a of actions) {
        out.push({ cmd: p + a(f), touches: inside(target), family: 'write' });
      }
    }
  }
  return out;
}

/** Commands that never write anything: reads, quoted text, redirections to nowhere. */
export function quietVariants() {
  const out = [];
  const q = [
    'echo "a > b"', "echo 'a > b'", 'ls -la', 'cat a.txt', 'grep -r x src', 'git status', 'git log --oneline -5',
    'npm test 2>&1', 'cmd 2>/dev/null', 'ls > /dev/null', 'echo x >&2', 'sed s/a/b/ a.txt', 'cp a.txt /tmp/copy',
    'ln -s a.txt /tmp/link', 'echo x > /tmp/out', 'rm -rf /tmp/x', 'mkdir /tmp/y', 'test 1 -gt 0', 'node -e "x>1"',
    'find . -name "*.js"', 'wc -l a.txt', 'head -3 a.txt', 'diff a.txt b.txt', 'echo $HOME',
  ];
  const pre = ['', `cd ${O} && `, `cd ${R} && `, `D=${O}; `, `cd ${O}; cd ${R}; `];
  for (const p of pre) for (const c of q) out.push({ cmd: p + c, touches: false, family: 'quiet' });
  return out;
}

/** Joiners: the second command always runs in the folder the first left behind. */
export function joinVariants() {
  const out = [];
  const joins = [' && ', '; ', '\n'];
  for (const j of joins) {
    // Write in R first, then leave: R is touched.
    out.push({ cmd: `echo x > a.txt${j}cd ${O}`, touches: true, family: 'join' });
    out.push({ cmd: `rm -rf site${j}cd /tmp`, touches: true, family: 'join' });
    out.push({ cmd: `cp a.txt b.txt${j}cd ~`, touches: true, family: 'join' });
    // Leave first, then write there: nothing in R.
    out.push({ cmd: `cd ${O}${j}echo x > a.txt`, touches: false, family: 'join' });
    out.push({ cmd: `cd ${O}${j}rm -rf site`, touches: false, family: 'join' });
    // Go and come back.
    out.push({ cmd: `cd ${O}${j}cd ${R}${j}echo x > a.txt`, touches: true, family: 'join' });
    // A harmless command in between.
    out.push({ cmd: `cd ${O}${j}ls${j}echo x > a.txt`, touches: false, family: 'join' });
    out.push({ cmd: `ls${j}echo x > a.txt`, touches: true, family: 'join' });
  }
  return out;
}

/** Shapes a shell reads differently from a plain "one command after another": subshells, background jobs,
 * groups, command substitution, quoted paths. `bug` names the guard flaw a variant exposes (see the skipped test). */
export function shapeVariants() {
  const out = [];
  const add = (cmd, touches, bug) => out.push({ cmd, touches, bug, family: 'shape' });
  for (const j of [' && ', '; ']) {
    // A subshell's cd ends with the subshell.
    add(`(cd ${O}${j}echo x > a.txt)`, false, 'subshell-cd-not-followed');
    add(`(cd ${R}${j}echo x > a.txt)`, true);
    add(`(cd ${O}${j}echo x > a.txt); echo y > b.txt`, true);
    add(`(cd ${O} && true); echo y > b.txt`, true);
    add(`cd ${O}${j}(echo x > a.txt)`, false);
    add(`cd ${O}${j}(cd ${R} && echo x > a.txt)`, true, 'subshell-cd-not-followed');
    add(`{ cd ${O}${j}echo x > a.txt; }`, false, 'brace-group-cd-not-followed');
    add(`cd ${O}${j}{ echo x > a.txt; }`, false);
    // A command followed by & runs in the background in a subshell: the cd does not reach the next command.
    add(`cd ${O} && sleep 1 & echo y > b.txt`, true, 'background-cd-leaks');
    add(`cd ${O} && echo x > a.txt & echo y > b.txt`, true, 'background-cd-leaks');
    add(`(cd ${O} && sleep 1) & echo y > b.txt`, true);
    // Command substitution runs in a subshell too.
    add(`echo $(cd ${O}${j}echo x) > a.txt`, true);
    add(`x=$(cd ${O} && pwd)${j}echo y > b.txt`, true);
    // sh -c with its own cd.
    add(`sh -c 'cd ${O} && echo x > a.txt'`, false, 'sh-c-string-split');
    add(`sh -c 'cd ${R} && echo x > a.txt'`, true);
    add(`bash -c "echo x > a.txt"`, true, 'quoted-shell-c-write-missed');
    add(`sh -c 'echo x > a.txt'`, true, 'quoted-shell-c-write-missed');
    add(`cd ${O}${j}bash -c "echo x > a.txt"`, false);
    // Quoted paths.
    add(`echo x > "${O}/a.txt"`, false, 'quoted-path-read-as-cwd-file');
    add(`echo x > '${O}/a.txt'`, false, 'quoted-path-read-as-cwd-file');
    add(`echo x > "${R}/a.txt"`, true);
    add(`echo x > "a.txt"`, true);
    add(`cd ${O} && echo x > "a.txt"`, false);
    add(`touch "${O}/a.txt"`, false);
    add(`mkdir -p "${O2}/x y"`, false);
    add(`mkdir -p "${R}/x y"`, true, 'quoted-file-arg-missed');
    add(`rm -rf "src/my file"`, true, 'quoted-file-arg-missed');
    add(`touch "${R}/a b.txt"`, true, 'quoted-file-arg-missed');
  }
  return out;
}

/** git commits judged in the repo they run in. `d` has four real repos: `home` (the session's own, on main), `main2`
 * (another crew repo on main, with a space in its path), `task` (a crew repo on a task branch) and `plain` (no
 * crew.json). A commit is stopped only when it lands in a crew repo that is on main. Each variant is checked from a
 * session in `home` and from one in `task`. The oracle follows cd, pushd, variables and git -C itself. */
export function gitVariants(d) {
  const dirs = { home: d.home, main2: d.main2, task: d.task, plain: d.plain };
  const stopped = new Set([d.home, d.main2]);
  const out = [];
  const joins = [' && ', '; ', '\n'];
  const quote = (x) => (/\s/.test(x) ? `"${x}"` : x);
  // A step is { text, to } (moves the shell) or { text, ran } (a git command that ran in `ran`).
  const moves = (x) => [
    { text: `cd ${quote(x)}`, to: x },
    { text: `cd "${x}"`, to: x },
    { text: `pushd ${quote(x)}`, to: x },
    { text: `V=${quote(x)}; cd $V`, to: x },
    { text: `export V="${x}" && cd "$V"`, to: x },
  ];
  const commits = (x) => [
    { text: `git -C ${quote(x)} commit -am x`, ran: x },
    { text: `git -C "${x}" commit -am x`, ran: x },
    { text: `git --work-tree=${quote(x)} commit -am x`, ran: x },
    { text: `V=${quote(x)}; git -C $V commit -am x`, ran: x },
    { text: `V=${quote(x)}; git -C \${V} commit -am x`, ran: x },
    { text: `git -c user.name="A B" -C ${quote(x)} commit -m x`, ran: x },
    { text: `git -C ${quote(x)} push origin main`, ran: x, push: true },
  ];
  const run = (session, steps, joiner, bug) => {
    let cwd = session, hit = false;
    for (const s of steps) {
      if (s.to) cwd = s.to;
      else if (s.safe) continue;
      else if (s.push) hit ||= s.ran !== d.plain; // naming main in a push is stopped in any crew repo
      else if (s.ran) hit ||= stopped.has(s.ran);
      else hit ||= stopped.has(cwd);
    }
    const cmd = steps.map((s) => s.text).join(joiner);
    out.push({ cmd, session, touches: hit, bug, family: 'git' });
  };
  const here = { text: 'git commit -am x' }; // runs wherever the shell is
  const sessions = [d.home, d.task];
  for (const session of sessions) {
    for (const x of Object.values(dirs)) {
      // cd somewhere, then commit there.
      for (const j of joins) for (const m of moves(x)) run(session, [m, here], j);
      // git -C somewhere.
      for (const c of commits(x)) run(session, [c], ' && ');
    }
    for (const x of Object.values(dirs)) for (const y of Object.values(dirs)) {
      if (x === y) continue;
      // A harmless git command elsewhere never covers a commit in the session's folder.
      run(session, [{ text: `git -C ${quote(x)} status`, safe: true }, here], ' && ');
      run(session, [{ text: `git -C ${quote(x)} log --oneline`, safe: true }, here], '; ');
      // Two commits, in two repos.
      run(session, [{ text: `git -C ${quote(x)} commit -am x`, ran: x }, { text: `git -C ${quote(y)} commit -am x`, ran: y }], ' && ');
      // cd, look, cd again, commit.
      run(session, [{ text: `cd ${quote(x)}`, to: x }, { text: 'git status' , safe: true }, { text: `cd ${quote(y)}`, to: y }, here], ' && ');
      // A cd, then git -C wins over it for that command only; the next command is back in the cd's folder.
      run(session, [{ text: `cd ${quote(x)}`, to: x }, { text: `git -C ${quote(y)} commit -am x`, ran: y }, here], '; ');
    }
    // Writes to files wait for the commit's own check: a file write in the session's repo still counts.
    // Subshells: the cd ends with the subshell. The guard does not follow a cd inside parentheses.
    for (const x of Object.values(dirs)) {
      const inSub = `(cd ${quote(x)} && git commit -am x)`;
      out.push({ cmd: inSub, session, touches: stopped.has(x), bug: 'subshell-cd-not-followed', family: 'git' });
      out.push({ cmd: `(cd ${quote(x)}; git commit -am x); git status`, session, touches: stopped.has(x), bug: 'subshell-cd-not-followed', family: 'git' });
      out.push({ cmd: `(cd ${quote(x)} && true); git commit -am x`, session, touches: stopped.has(session), family: 'git' });
      out.push({ cmd: `sh -c 'cd ${quote(x)} && git commit -am x'`, session, touches: stopped.has(x), bug: 'subshell-cd-not-followed', family: 'git' });
    }
  }
  return out;
}
