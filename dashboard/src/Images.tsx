// Images in messages (#30). Paste or pick one; the message holds `[image:<id>]`, so it stays short and reads fine as
// a GitHub comment. Only the hosted dashboard can show or add them.
import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { HOSTED, imageSrc, uploadImage } from './api';

const TOKEN = /\[image:([0-9a-f]{32})\]/g;
const MAX_BYTES = 5 * 1024 * 1024;

/** A sent message back into its two parts, to put it in a message box again. */
export const unpack = (s: string) => ({ text: s.replace(TOKEN, '').trim(), ids: [...s.matchAll(TOKEN)].map((m) => m[1]) });

/** For one-line places (headings, previews): the token as a word. Also a token cut short by a title's length limit. */
export const plain = (s: string) => s.replace(TOKEN, '[image]').replace(/\[image:[0-9a-f]*…/g, '[image]…');

const svg = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

/** A picture in a message. A click opens it full size over the page; click anywhere or Esc to close. */
function Picture({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="msg-image" aria-label="Open image" onClick={(e) => { e.stopPropagation(); setOpen(true); }}>
        <img src={imageSrc(id)} alt="Attached image" loading="lazy" />
      </button>
      {open && (
        <dialog className="lightbox" ref={(d) => { if (d && !d.open) d.showModal(); }} aria-label="Image"
          onClose={() => setOpen(false)} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
          <img src={imageSrc(id)} alt="Attached image" />
          <button type="button" className="lightbox-close" aria-label="Close"><svg {...svg}><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </dialog>
      )}
    </>
  );
}

/** A message's text with its images in place. */
export function Rich({ text }: { text: string }) {
  // split() with one capture group: text at even places, ids at odd ones.
  return <>{text.split(TOKEN).map((part, i) => {
    if (i % 2 === 0) return i && part.startsWith('\n') ? part.slice(1) : part;
    if (!HOSTED) return <span key={i} className="msg-image-off">[image: open the online dashboard to see it]</span>;
    return <Picture key={i} id={part} />;
  })}</>;
}

/** Paste and "Add image" for a message box. Attached pictures sit beside the text, never in it: `compose` adds their
 * tokens to the message as it is sent. */
export function useAttach(setError: (e: string) => void, on: boolean, first: string[] = []) {
  const [busy, setBusy] = useState(false);
  const [ids, setIds] = useState<string[]>(first);
  const input = useRef<HTMLInputElement>(null);
  const enabled = on && HOSTED;
  const send = async (file: File) => {
    if (file.size > MAX_BYTES) { setError('That image is over 5 MB.'); return; }
    setBusy(true); setError('');
    try { const id = await uploadImage(file); setIds((v) => [...v, id]); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const imageIn = (files: FileList) => [...files].find((f) => f.type.startsWith('image/'));
  const onPaste = (e: ClipboardEvent) => {
    const file = imageIn(e.clipboardData.files);
    if (!enabled || !file) return; // text pastes as usual
    e.preventDefault();
    void send(file);
  };
  const onDragOver = (e: DragEvent) => { if (enabled && e.dataTransfer.types.includes('Files')) e.preventDefault(); };
  const onDrop = (e: DragEvent) => {
    const file = imageIn(e.dataTransfer.files);
    if (!enabled || !file) return;
    e.preventDefault();
    void send(file);
  };
  const button = enabled ? (
    <>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void send(f); }} />
      <button type="button" className="attach" aria-label="Add image" title="Add image (or paste, or drop it in)" disabled={busy} onClick={() => input.current?.click()}>
        <svg {...svg}><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="M21 16l-5-5-9 9" /></svg>
      </button>
    </>
  ) : null;
  const previews = ids.length || busy ? (
    <div className="attached">
      {ids.map((id) => (
        <span key={id} className="attached-one">
          <img src={imageSrc(id)} alt="Attached image" />
          <button type="button" aria-label="Remove image" title="Remove" onClick={() => setIds((v) => v.filter((x) => x !== id))}><svg {...svg}><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </span>
      ))}
      {busy && <span className="attached-one uploading" role="status" aria-label="Uploading image"><i /></span>}
    </div>
  ) : null;
  const compose = (text: string) => [text.trim(), ...ids.map((id) => `[image:${id}]`)].filter(Boolean).join('\n');
  return { onPaste, onDragOver, onDrop, button, previews, busy, any: ids.length > 0, compose, clear: () => setIds([]), put: setIds };
}
