import { useEffect, useRef, useState } from 'react';
import { Fence } from './Fence';
import { Logo } from './App';

// Sign-in goes through the hosted Worker (crew's GitHub App). Built without it (VITE_SIGN_IN=0), the buttons open the
// sample team instead, so the main button is never a broken page.
const SIGN_IN_LIVE = import.meta.env.VITE_SIGN_IN !== '0';
const SIGN_IN_HREF = SIGN_IN_LIVE ? '/auth/login' : '/demo?soon=1';

const INSTALL = ['/plugin marketplace add Musaburke/crew', '/plugin install crew@crew', '/crew:setup'];

const STEPS = [
  { title: 'Claim before you code', body: 'Pick an issue and crew checks nobody else is changing the same files, then opens a draft pull request so the team sees the work at once.' },
  { title: 'Know what is going on', body: 'Every Claude session starts with who is on what. Clashes, reviews waiting and stale work come first, and a line under your status bar keeps it in view.' },
  { title: 'Main stays safe', body: 'No edits or pushes on main, no force-pushes. Before anyone changes someone else’s area or a shared file, Claude asks first.' },
];

function GitHubMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="cmd"
      onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); }, () => { /* blocked: leave the label as Copy */ })}
      aria-label={`Copy ${text}`}
    >
      <code>{text}</code>
      <span className={done ? 'copied' : ''}>{done ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

export function SignIn() {
  const hero = useRef<HTMLElement>(null);
  const [sunk, setSunk] = useState(false);

  // The fence sinks low and dim once the hero scrolls away, so the words below sit on calm dark.
  useEffect(() => {
    const el = hero.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSunk(e.intersectionRatio < 0.55), { threshold: [0, 0.55, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <>
      <Fence mode="hero" sunk={sunk} />
      <header className="signin-top">
        <a className="brand" href="/" aria-label="crew, home"><Logo />crew</a>
      </header>
      <main className="signin">
        <section ref={hero} className="hero">
          <h1>Build together,<br />clash‑free.</h1>
          <p className="lede">For teams who each build with Claude Code. crew shows who is working on what, spots two people changing the same file, and keeps every Claude off main.</p>
          <div className="actions">
            <a className="btn" href={SIGN_IN_HREF}><GitHubMark />Sign in with GitHub</a>
            <a className="btn-quiet" href="/demo">See a sample team</a>
          </div>
          {!SIGN_IN_LIVE && <p className="soon">Sign-in comes soon. For now, try the sample team.</p>}
          {SIGN_IN_LIVE && new URLSearchParams(location.search).get('signin') === 'failed' && <p className="soon" role="alert">Sign-in didn’t finish. Try again; if it keeps failing, GitHub may have asked you to approve crew first.</p>}
        </section>

        <section className="how" aria-labelledby="how-title">
          <h2 id="how-title">How it works</h2>
          <div className="signin-steps">
            {STEPS.map((s) => (
              <article key={s.title} className="signin-step">
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="install" aria-labelledby="install-title">
          <h2 id="install-title">Add it to your repo</h2>
          <p className="lede">Run these in Claude Code. Setup finds your team on GitHub and writes the rest.</p>
          <div className="cmds">{INSTALL.map((c) => <Copy key={c} text={c} />)}</div>
        </section>

        <section className="again" aria-labelledby="again-title">
          <h2 id="again-title">See your team</h2>
          <p className="lede">crew sees only the repos you can already see, and keeps almost nothing.</p>
          <a className="btn" href={SIGN_IN_HREF}><GitHubMark />Sign in with GitHub</a>
        </section>
      </main>
    </>
  );
}
