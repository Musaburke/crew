// A few seconds of snapshot per person and repo, so several tabs and a save straight after a read share one GitHub
// read. Per isolate and best effort: correctness never depends on it (perform re-reads the task before writing).
//
// Only finished reads are kept, never one still on its way. Cloudflare cancels a request's GitHub calls when that
// request ends (the browser left the page, or the response was already sent), so a read shared while unfinished
// could fail for whoever picked it up: the "Something went wrong reading GitHub" error page.
export function snapCache<T>(ttl = 10000, max = 500, now = () => Date.now()) {
  const done = new Map<string, { at: number; v: T }>();
  return {
    /** A finished read from the last few seconds, or null. */
    peek(key: string): T | null {
      const hit = done.get(key);
      return hit && now() - hit.at < ttl ? hit.v : null;
    },
    /** The cached read, or a new one made by this request alone and kept once it has finished. */
    async get(key: string, read: () => Promise<T>, fresh = false): Promise<T> {
      const hit = fresh ? null : this.peek(key);
      if (hit) return hit;
      const at = now();
      const v = await read();
      done.set(key, { at, v });
      if (done.size > max) for (const k of [...done.keys()].slice(0, Math.ceil(max / 5))) done.delete(k);
      return v;
    },
    drop(key: string) { done.delete(key); },
  };
}
