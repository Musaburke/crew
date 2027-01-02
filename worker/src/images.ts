// Images in messages (#30): kept in Workers KV (free plan only: 1 GB, 1,000 writes a day), one namespace for every
// repo, keyed by owner/name so a picture only ever opens through a repo the person can see. The type is read from the
// bytes, never from what the browser claims, and SVG is not an image here (it can carry script).
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** What one repo owner may keep. Anyone can install the App on their own repo, so without this one stranger fills
 * the free 1 GB and uploads stop for everyone. */
export const IMAGE_OWNER_BYTES = 100 * 1024 * 1024;
export const IMAGE_ID_RE = /^[0-9a-f]{32}$/;

export function sniff(b: Uint8Array): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null {
  const at = (i: number, ...sig: number[]) => sig.every((v, n) => b[i + n] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** Kept by the repo's GitHub number, so renaming the repo doesn't lose its pictures. "#" can't be in a repo name. */
export const imageIdKey = (owner: string, repoId: number, id: string) => `${owner}/#${repoId}/${id}`.toLowerCase();
/** Where images were kept before that: still read, never written. */
export const imageKey = (repo: { owner: string; name: string }, id: string) => `${repo.owner}/${repo.name}/${id}`.toLowerCase();

/** Bytes an owner already keeps. An image saved before sizes were recorded counts as the largest allowed. */
export async function ownerBytes(kv: KVNamespace, owner: string) {
  let total = 0, cursor: string | undefined;
  do {
    const page = await kv.list<{ size?: number }>({ prefix: `${owner}/`.toLowerCase(), cursor });
    for (const k of page.keys) total += k.metadata?.size ?? IMAGE_MAX_BYTES;
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return total;
}
