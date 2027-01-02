import { useEffect, useState } from 'react';
import type { Task } from './demo';
import { store } from './store';
import type { Go } from './pages';
import { Card, colourOf, firstName, ME, nameOf, PageHead, PanelHead, FoldBody, useFold } from './shared';

type Edge = { id: string; a: string; b: string; kind: 'file' | 'review' | 'area'; label: string };

/** How the team connects: shared files, review requests, same area. */
function edges(): Edge[] {
  const out: Edge[] = [];
  for (const c of store.snap.clashes) out.push({ id: `f-${c.file}`, a: c.a, b: c.b, kind: 'file', label: `${nameOf(c.a)} and ${nameOf(c.b).toLowerCase() === 'you' ? 'you' : firstName(c.b)} both change ${c.file.split('/').pop()}` });
  for (const pr of store.snap.prs) if (pr.reviewer) out.push({ id: `r-${pr.number}`, a: pr.by, b: pr.reviewer, kind: 'review', label: `${firstName(pr.by)} asked ${pr.reviewer === ME ? 'you' : firstName(pr.reviewer)} to review PR #${pr.number} ${pr.title}` });
  store.snap.team.forEach((p, i) => store.snap.team.slice(i + 1).forEach((q) => {
    if (p.area && p.area === q.area) out.push({ id: `a-${p.login}-${q.login}`, a: p.login, b: q.login, kind: 'area', label: `${nameOf(p.login)} and ${firstName(q.login)} both work in ${p.area}` });
  }));
  return out;
}

const W = 640, H = 372;
function place(n: number) {
  // People on an ellipse, first one top-left, so three make a calm triangle.
  return Array.from({ length: n }, (_, i) => {
    const a = (-150 + (360 / n) * i) * (Math.PI / 180);
    return { x: W / 2 + Math.cos(a) * 220, y: 160 + Math.sin(a) * 110 };
  });
}

function TeamMap({ main, go }: { main: string; go: Go }) {
  const [active, setActive] = useState<string | null>(null);
  const pos = place(store.snap.team.length);
  const at = (login: string) => pos[store.snap.team.findIndex((p) => p.login === login)];
  const list = edges();
  const pairCount = new Map<string, number>();
  const current = list.find((e) => e.id === active);
  const touch = matchMedia('(hover: none)').matches;
  return (
    <div className="map">
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="How the team connects">
        {list.map((e) => {
          const key = [e.a, e.b].sort().join('|');
          const k = pairCount.get(key) || 0;
          pairCount.set(key, k + 1);
          const A = at(e.a), B = at(e.b);
          const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
          const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
          const bend = (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 46; // second link between the same two people curves away
          const cx = mx + (-(B.y - A.y) / len) * bend, cy = my + ((B.x - A.x) / len) * bend;
          const colour = e.kind === 'file' ? 'var(--accent)' : e.kind === 'review' ? colourOf(e.a, main) : 'rgb(var(--tint) / 0.32)';
          const dim = active && active !== e.id;
          return (
            <g key={e.id} className={`edge ${e.kind}${active === e.id ? ' on' : ''}${dim ? ' dim' : ''}`} tabIndex={0} role="img" aria-label={e.label}
              onPointerEnter={() => setActive(e.id)} onPointerLeave={() => setActive(null)} onFocus={() => setActive(e.id)} onBlur={() => setActive(null)}>
              <path d={`M${A.x},${A.y} Q${cx},${cy} ${B.x},${B.y}`} stroke={colour} />
              <path className="edge-hit" d={`M${A.x},${A.y} Q${cx},${cy} ${B.x},${B.y}`} />
            </g>
          );
        })}
        {store.snap.team.map((p, i) => {
          const c = colourOf(p.login, main);
          const linked = !current || current.a === p.login || current.b === p.login;
          return (
            <g key={p.login} className={`node${linked ? '' : ' dim'}`} transform={`translate(${pos[i].x},${pos[i].y})`} tabIndex={0} role="link"
              aria-label={`${p.login === ME ? `${p.name} (you)` : p.name} ${[p.area, p.issue && `#${p.issue.number}`].filter(Boolean).join(' · ')}: ${p.issue ? p.issue.title : 'not on a task'}. Open their card.`} onClick={() => go(`members/${p.login}`)} onKeyDown={(e) => { if (e.key === 'Enter') go(`members/${p.login}`); }}>
              <circle r="38" style={{ fill: `color-mix(in oklab, ${c} 22%, light-dark(#ffffff, #121214))` }} stroke={c} strokeWidth="2" />
              <text className="node-initial" y="8" textAnchor="middle" aria-hidden="true">{[...p.name][0]}</text>
              <text className="node-name" y="62" textAnchor="middle">{p.login === ME ? `${p.name} (you)` : p.name}</text>
              <text className="node-meta" y="82" textAnchor="middle">{[p.area, p.issue && `#${p.issue.number}`].filter(Boolean).join(' · ')}</text>
            </g>
          );
        })}
      </svg>
      <p className="map-caption" aria-live="polite">{current ? current.label : `${list.length ? `${touch ? 'Tap' : 'Point at'} a line to see what it means. ` : ''}${touch ? 'Tap' : 'Click'} a person to open their card.`}</p>
      <ul className="legend" aria-label="What the lines mean">
        <li><i className="file" />Share a file</li>
        <li><i className="review" />Asked for a review</li>
        <li><i className="area" />Same area</li>
      </ul>
    </div>
  );
}

const MAP_MAX = 6; // past this many people the oval gets crowded, so the map waits behind a button

export function Members({ main, tasks, go, sub }: { main: string; tasks: Task[]; go: Go; sub?: string }) {
  const [lit, setLit] = useState<string | null>(null);
  const big = store.snap.team.length > MAP_MAX;
  const [showMap, setShowMap] = useState(!big);
  const peopleFold = useFold('members:people');
  const mapFold = useFold('members:map');
  const links = edges();
  const countFor = (login: string) => links.filter((e) => e.a === login || e.b === login).length;
  // An opened card moves to the top of People: bring it into view.
  useEffect(() => {
    if (!sub) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => document.querySelector('.card.open')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }));
  }, [sub]);
  return (
    <>
      <PageHead icon="members" title="Members" desc="Who is on the team, what each person is on, and where their work meets." />
      <section className="panel" aria-labelledby="map-title">
        <PanelHead id="map-title" title="How the team connects" fold={mapFold}>
          {big && <button type="button" className="link-btn" aria-expanded={showMap} onClick={() => setShowMap((v) => !v)}>{showMap ? 'Hide map' : 'Show map'}</button>}
        </PanelHead>
        <FoldBody id="map-title" folded={mapFold[0]}>{!links.length ? <p className="empty">Nobody shares files or reviews yet.</p>
          : showMap ? <TeamMap main={main} go={go} />
          : (
            <ul className="link-counts">
              {store.snap.team.map((p) => (
                <li key={p.login}><button type="button" className="link-count" onClick={() => go(`members/${p.login}`)} style={{ ['--c' as string]: colourOf(p.login, main) }}>
                  <b>{p.login === ME ? `${p.name} (you)` : p.name}</b><span>{countFor(p.login) === 1 ? '1 connection' : `${countFor(p.login)} connections`}</span>
                </button></li>
              ))}
            </ul>
          )}</FoldBody>
      </section>
      <section aria-labelledby="people-title" className="people">
        <PanelHead id="people-title" title="People" count={store.snap.team.length} fold={peopleFold} />
        <FoldBody id="people-title" folded={peopleFold[0]}><div className="team">
          {store.snap.team.map((p, i) => (
            <Card key={p.login} p={p} index={i} main={main} tasks={tasks} open={sub === p.login}
              onOpen={() => go(`members/${p.login}`)} onClose={() => go('members')} lit={lit} onLight={setLit} />
          ))}
        </div></FoldBody>
      </section>
    </>
  );
}
