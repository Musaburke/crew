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

/** Paste and "Add image" for a message box. `add` puts the finished token into the box's text. */
export function useAttach(add: (token: string) => void, setError: (e: string) => void, on: boolean) {
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const enabled = on && HOSTED;
  const send = async (file: File) => {
    if (file.size > MAX_BYTES) { setError('That image is over 5 MB.'); return; }
    setBusy(true); setError('');
    try { add(`[image:${await uploadImage(file)}]`); }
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
  return { onPaste, button, busy };
}

/** The box's text with a token added on its own line. */
export const withImage = (text: string, token: string) => `${text}${text && !text.endsWith('\n') ? '\n' : ''}${token}`;

/** Small previews of what is attached, under the box. */
export function Attached({ text }: { text: string }) {
  const tokens = text.match(TOKEN);
  return tokens && HOSTED ? <div className="attached"><Rich text={tokens.join('')} /></div> : null;
}
