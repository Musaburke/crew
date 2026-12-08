// A dashboard left open moves to a newer crew by itself: no button. It reads the small version.json each deploy
// writes (a static file, so no GitHub call) when the tab comes back into view, and every 15 minutes at most while
// it is visible. It reloads only when nothing is being typed or open (a card, a confirm, an unsaved draft), so
// nothing half-typed is lost, and the page then says "crew updated" once.

const EVERY = 15 * 60 * 1000;
const AGAIN = 60 * 1000; // coming back to the tab within a minute of the last look doesn't look again
const KEY = 'crew:updated';
const TRIED = 'crew:update-tried'; // the build a reload was for: never reload twice for the same one

/** This page's own build: the name of its entry script, the same name version.json carries. */
export const thisBuild = () => new URL(import.meta.url).pathname.split('/').pop() || '';

/** Is the person in the middle of something? Then a reload waits. */
export function busy(doc: Document = document): boolean {
  const a = doc.activeElement as HTMLElement | null;
  if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return true;
  if (doc.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"], .settings-save, .plan-edit')) return true;
  // Text typed and left (a note half-written, then clicked away from) counts too.
  return [...doc.querySelectorAll('textarea')].some((t) => (t as HTMLTextAreaElement).value.trim() !== '');
}

/** Read version.json: the build it names, or null when it can't tell (offline, an old deploy without the file). */
export async function liveBuild(f: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await f(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const v = await res.json();
    return typeof v?.build === 'string' && /^[\w.-]{1,80}$/.test(v.build) ? v.build : null;
  } catch { return null; }
}

/** After a reload this did: true once, so the page can say "crew updated". */
export function justUpdated(): boolean {
  if (sessionStorage.getItem(KEY) !== '1') return false;
  sessionStorage.removeItem(KEY);
  return true;
}

/** Start watching. Returns a stop function. */
export function watchUpdates(opts: { mine?: string; read?: () => Promise<string | null>; reload?: () => void; isBusy?: () => boolean } = {}): () => void {
  const mine = opts.mine ?? thisBuild();
  const read = opts.read ?? (() => liveBuild());
  const isBusy = opts.isBusy ?? (() => busy());
  const reload = opts.reload ?? (() => { sessionStorage.setItem(KEY, '1'); location.reload(); });
  let target = '';
  let last = Date.now(); // the page just loaded: it is the newest it knows of
  let waiting = 0;
  let stopped = false;
  const whenFree = () => {
    if (stopped) return;
    if (isBusy()) { waiting = window.setTimeout(whenFree, 5000); return; }
    sessionStorage.setItem(TRIED, target);
    reload();
  };
  const look = async (force = false) => {
    if (stopped || waiting || document.visibilityState !== 'visible' || (!force && Date.now() - last < AGAIN)) return;
    last = Date.now();
    const live = await read();
    // Already reloaded for this build and still not on it (a cache in the way): leave it; the next build tries again.
    if (live && mine && live !== mine && sessionStorage.getItem(TRIED) !== live) { target = live; whenFree(); }
  };
  const onShow = () => { void look(); };
  const timer = window.setInterval(() => { if (Date.now() - last >= EVERY) void look(true); }, 60 * 1000);
  document.addEventListener('visibilitychange', onShow);
  addEventListener('focus', onShow);
  return () => { stopped = true; clearInterval(timer); clearTimeout(waiting); document.removeEventListener('visibilitychange', onShow); removeEventListener('focus', onShow); };
}
