import { useState } from 'react';
import { Fence } from './Fence';
import { demoClashes, demoRepo, demoTeam, type Person } from './demo';

export function Logo({ size = 26 }: { size?: number }) {
  // Mini fence: stepped columns, one prism-lit top.
  const cols = [0.95, 0.7, 0.45, 0.7, 0.95];
  const peak = [0.6, 0.85, 1, 0.85, 0.6]; // on hover the valley rises into a peak
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden="true">
      {cols.map((h, i) => (
        <rect key={i} x={1 + i * 5.8} y={30 - h * 28} width="4.6" height={h * 28} rx="1" fill={i === 2 ? 'url(#lg)' : '#e9e9ec'}
          style={{ ['--to' as string]: (peak[i] / h).toFixed(3), ['--k' as string]: Math.abs(i - 2) }} />
      ))}
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.18" stopColor="var(--main)" />
          <stop offset="0.4" stopColor="#3a3b40" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function stateWord(p: Person) {
  if (p.state === 'stale') return `Stale · ${p.lastPush}`;
  if (p.state === 'paused') return 'Paused';
  return `Working · ${p.lastPush}`;
}

const checkWord = { passing: ['Checks passing', 'ok'], running: ['Checks running', 'run'], failing: ['Checks failing', 'bad'] } as const;
const SHOW_FILES = 3;

/** For one person: who they share files with, and which files. */
function sharesFor(login: string) {
  const byOther = new Map<string, string[]>();
  for (const c of demoClashes) {
    const other = c.a === login ? c.b : c.b === login ? c.a : null;
    if (!other) continue;
    byOther.set(other, [...(byOther.get(other) || []), c.file]);
  }
  return byOther;
}

const nameOf = (login: string) => demoTeam.find((p) => p.login === login)?.name || login;

function Card({ p, lit, onLight }: { p: Person; lit: string | null; onLight: (f: string | null) => void }) {
  const [label, cls] = checkWord[p.pr.checks];
  const shares = sharesFor(p.login);
  const shared = new Set([...shares.values()].flat());
  // Shared files first, so an overlap is never hidden behind "+ more".
  const files = [...p.files].sort((a, b) => Number(shared.has(b)) - Number(shared.has(a)));
  const shown = files.slice(0, SHOW_FILES);
  const more = files.length - shown.length;

  return (
    <button className={`card glass ${p.state}`} style={{ ['--c' as string]: p.colour }}>
      <span className="light" />
      <div className="who">
        <span className="avatar">{p.name[0]}</span>
        <div>
          <b>{p.name}</b>
          <span>{stateWord(p)}</span>
        </div>
      </div>
      <p className="issue"><em>#{p.issue.number}</em>{p.issue.title}</p>
      <p className="meta">{p.area} · draft PR #{p.pr.number}</p>
      {[...shares].map(([other, fs]) => (
        <p key={other} className="overlap">
          Shares {fs.length === 1 ? '1 file' : `${fs.length} files`} with {nameOf(other)}
        </p>
      ))}
      <ul className="files" aria-label="Files this work touches">
        {shown.map((f) => (
          <li
            key={f}
            className={`${shared.has(f) ? 'shared' : ''}${lit === f ? ' lit' : ''}`}
            onPointerEnter={shared.has(f) ? () => onLight(f) : undefined}
            onPointerLeave={shared.has(f) ? () => onLight(null) : undefined}
          >
            {f}
          </li>
        ))}
        {more > 0 && <li className="more">+ {more} more</li>}
      </ul>
      <p className="commit"><span>Last commit · {p.lastCommit.when}</span>{p.lastCommit.message}</p>
      <div className="pr"><span className={cls}>{label}</span><span>Open</span></div>
    </button>
  );
}

export function App() {
  const [lit, setLit] = useState<string | null>(null);

  return (
    <>
      <Fence mode="low" />
      <header className="topbar glass">
        <span className="brand"><Logo />crew</span>
        <span className="repo"><span>{demoRepo.owner} /</span><strong>{demoRepo.name}</strong><span className="sample">sample data</span></span>
        <span className="spacer" />
        <button className="swatch" aria-label="Choose your colours" />
        <span className="avatar" aria-label="Signed in as Amira">A</span>
      </header>
      <main className="page">
        <h1>Your team</h1>
        <p className="lede">Who is working on what, and where it overlaps.</p>
        <div className="team">
          {demoTeam.map((p) => <Card key={p.login} p={p} lit={lit} onLight={setLit} />)}
        </div>
      </main>
    </>
  );
}
