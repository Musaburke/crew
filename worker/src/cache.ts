// A few seconds of finished snapshot per person and repo, so a tab that asks again straight away is answered without a
// new GitHub read. Per isolate and best effort: correctness never depends on it (perform re-reads the task before writing).
//
// Only finished reads are kept, never one still on its way. Cloudflare cancels a request's GitHub calls when that
// request ends (the browser left the page, or the response was already sent), so a read shared while unfinished
// could fail for whoever picked it up: the "Something went wrong reading GitHub" error page.
//
// Two reads of one key can now run side by side, so a read is only kept if nothing newer happened meanwhile: not a
// save (drop), and not a read that started later and already finished.
export function snapCache<T>(ttl = 10000, max = 500, now = () => Date.now()) {
  const done = new Map<string, { at: number; v: T }>();
  const gen = new Map<string, number>(); // bumped by drop(): a read that started before a save is out of date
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
      const g = gen.get(key) || 0;
      const v = await read();
      const kept = done.get(key);
      if ((gen.get(key) || 0) === g && (!kept || kept.at <= at)) {
        done.delete(key); // re-insert at the end, so the sweep below drops the least recently read first
        done.set(key, { at, v });
      }
      if (done.size > max) {
        const t = now();
        for (const [k, e] of done) if (t - e.at >= ttl) done.delete(k);
        if (done.size > max) for (const k of [...done.keys()].slice(0, Math.ceil(max / 5))) done.delete(k);
      }
      return v;
    },
    /** A save changed this board: forget the kept read, and any read still on its way. */
    drop(key: string) {
      done.delete(key);
      gen.set(key, (gen.get(key) || 0) + 1);
      if (gen.size > max * 2) gen.clear(); // only ever compared within one read: safe to forget
    },
  };
}

/** Set a key in a map that never grows past `max`: the oldest entries go first (a Map keeps insertion order). */
export function remember<K, V>(map: Map<K, V>, key: K, value: V, max: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) for (const k of [...map.keys()].slice(0, map.size - max)) map.delete(k);
}
