// The page's only link to its server: crew's local server tonight, the hosted one later. Same two routes.
import type { ActionInput } from '../../core/actions';
import type { Snapshot } from '../../core/types';

/** The key comes once in the address crew opens (?k=...), is kept for this tab only, and leaves the address. */
function key(): string {
  const q = new URLSearchParams(location.search);
  const k = q.get('k');
  if (k) {
    sessionStorage.setItem('crew:key', k);
    q.delete('k');
    history.replaceState(history.state, '', `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`);
  }
  return k || sessionStorage.getItem('crew:key') || '';
}
const KEY = key();

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { 'content-type': 'application/json', 'x-crew-key': KEY, ...(init.headers || {}) } });
  } catch {
    throw new Error('The dashboard’s server has stopped. Ask Claude to open the dashboard again.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok && !body?.snapshot) throw new Error(body?.error || 'Something went wrong. Try again in a moment.');
  return body as T;
}

export const loadSnapshot = () => call<Snapshot>('/api/snapshot');
export type Saved = { ok: boolean; error?: string; activity?: string; warning?: string; snapshot?: Snapshot; updatedAt?: string; id?: string };
export const sendAction = (action: ActionInput, confirmed: boolean, base?: string) =>
  call<Saved>('/api/action', { method: 'POST', body: JSON.stringify({ action, confirmed, base }) });
