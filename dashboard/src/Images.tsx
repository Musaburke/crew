// Images in messages (#30). Paste or pick one; the message holds `[image:<id>]`, so it stays short and reads fine as
// a GitHub comment. Only the hosted dashboard can show or add them.
import { useRef, useState, type ClipboardEvent } from 'react';
import { HOSTED, imageSrc, uploadImage } from './api';

const TOKEN = /\[image:([0-9a-f]{32})\]/g;
const MAX_BYTES = 5 * 1024 * 1024;

/** For one-line places (headings, previews): the token as a word. Also a token cut short by a title's length limit. */
export const plain = (s: string) => s.replace(TOKEN, '[image]').replace(/\[image:[0-9a-f]*…/g, '[image]…');

/** A message's text with its images in place. */
export function Rich({ text }: { text: string }) {
  // split() with one capture group: text at even places, ids at odd ones.
  return <>{text.split(TOKEN).map((part, i) => {
    if (i % 2 === 0) return i && part.startsWith('\n') ? part.slice(1) : part;
    if (!HOSTED) return <span key={i} className="msg-image-off">[image: open the online dashboard to see it]</span>;
    return <a key={i} className="msg-image" href={imageSrc(part)} target="_blank" rel="noopener noreferrer"><img src={imageSrc(part)} alt="Attached image" loading="lazy" /></a>;
  })}</>;
}

/** Paste and "Add image" for a message box. Attached pictures sit beside the text, never in it: `compose` adds their
 * tokens to the message as it is sent. */
export function useAttach(setError: (e: string) => void, on: boolean) {
  const [busy, setBusy] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const enabled = on && HOSTED;
  const send = async (file: File) => {
    if (file.size > MAX_BYTES) { setError('That image is over 5 MB.'); return; }
    setBusy(true); setError('');
    try { const id = await uploadImage(file); setIds((v) => [...v, id]); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const onPaste = (e: ClipboardEvent) => {
    const file = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'));
    if (!enabled || !file) return; // text pastes as usual
    e.preventDefault();
    void send(file);
  };
  const button = enabled ? (
    <>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void send(f); }} />
      <button type="button" className="link-btn attach" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Add image'}</button>
    </>
  ) : null;
  const previews = ids.length ? (
    <div className="attached">
      {ids.map((id) => (
        <span key={id} className="attached-one">
          <img src={imageSrc(id)} alt="Attached image" />
          <button type="button" className="link-btn quiet" onClick={() => setIds((v) => v.filter((x) => x !== id))}>Remove</button>
        </span>
      ))}
    </div>
  ) : null;
  const compose = (text: string) => [text.trim(), ...ids.map((id) => `[image:${id}]`)].filter(Boolean).join('\n');
  return { onPaste, button, previews, busy, any: ids.length > 0, compose, clear: () => setIds([]) };
}
