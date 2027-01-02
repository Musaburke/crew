import { useEffect, useRef } from 'react';

/**
 * A real modal: Tab stays inside it, the page behind is inert and doesn't scroll, and focus goes back to the
 * control that opened it when it closes.
 */
export function useModal<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T>(null);
  // Noted while drawing: by the time the effect runs, a field with autoFocus inside the box already has the focus.
  const from = useRef<HTMLElement | null>(null);
  const shown = useRef(false);
  if (open && !shown.current) from.current = document.activeElement as HTMLElement | null;
  shown.current = open;
  useEffect(() => {
    if (!open) return;
    const opener = from.current;
    const behind = [...document.querySelectorAll<HTMLElement>('.shell, .tabbar, .skip')];
    behind.forEach((el) => el.setAttribute('inert', ''));
    const html = document.documentElement;
    const overflow = html.style.overflow;
    html.style.overflow = 'hidden';
    // iPhone scrolls the page behind even with overflow hidden: pin the body where it is, put it back on close.
    const body = document.body;
    const y = window.scrollY;
    const was = body.getAttribute('style') || '';
    Object.assign(body.style, { position: 'fixed', top: `-${y}px`, left: '0', right: '0', width: '100%' });
    const box = ref.current;
    if (box && !box.contains(document.activeElement)) (box.querySelector<HTMLElement>('[autofocus], button, a[href], input, textarea, [tabindex="0"]') || box).focus();
    if (box) box.scrollTop = 0; // a focused button at the end must not open a tall box at its bottom
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !box) return;
      const f = [...box.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, textarea, select, [tabindex="0"]')].filter((el) => el.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      behind.forEach((el) => el.removeAttribute('inert'));
      html.style.overflow = overflow;
      body.setAttribute('style', was);
      window.scrollTo(0, y);
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}
