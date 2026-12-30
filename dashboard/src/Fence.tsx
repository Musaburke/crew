import { useEffect, useRef } from 'react';

/**
 * The stepped fence: rows of columns forming a valley, one prism glint tracing its outline
 * (along a top, down or up the step, along the next top).
 * hero: tall and lively (sign-in). low: sunk, dim and quiet (behind the dashboard).
 * Transform-only animation; holds still on reduced motion, pauses when hidden or offscreen.
 */
type Mode = 'hero' | 'low';

const PROFILE = {
  hero: { high: 0.86, low: 0.32, back: 0.12, amp: 9, lift: 26 },
  low: { high: 0.76, low: 0.28, back: 0.1, amp: 4, lift: 0 },
};

// Small fixed irregularities so the fence feels made, not generated. Same every load.
const JITTER = [0.02, -0.025, 0.015, -0.01, 0.03, -0.02, 0.01, -0.03, 0.02, -0.015, 0.025];
const WIDTHS = [1.04, 0.96, 1.02, 1, 0.95, 1.05, 0.98, 1.03, 0.97, 1.01, 1];
const SHADES = [0, 0.012, -0.006, 0.008, -0.01, 0.014, 0.004, -0.008, 0.01, -0.004, 0.006];

function heights(n: number, mode: Mode) {
  const p = PROFILE[mode];
  const c = (n - 1) / 2 + 0.6; // lowest point a little off-centre
  return Array.from({ length: n }, (_, i) => {
    const d = Math.min(1, Math.abs(i - c) / c); // 0 low point .. 1 edges
    return p.low + (p.high - p.low) * Math.pow(d, 1.15) + JITTER[i % JITTER.length];
  });
}

// The glint: a soft streak of prism light trickling along the fence outline, across each top,
// round a small turn, down or up the step and on, at one slow pace; it rests 1.5 s off screen.
// Colour stops across the streak (0 = tail, 1 = head): [position, r, g, b, alpha].
const STOPS: [number, number, number, number, number][] = [
  [0, 232, 85, 63, 0],
  [0.19, 232, 85, 63, 0.7],
  [0.31, 241, 178, 60, 0.8],
  [0.47, 255, 255, 255, 0.95],
  [0.62, 127, 211, 240, 0.85],
  [0.78, 75, 111, 224, 0.7],
  [1, 75, 111, 224, 0],
];
const STREAK = 150; // px of light along the outline
const SPEED = 42; // px per second along the outline: a slow trickle, the same pace up, down and across
const REST = 1500; // ms off screen before the next pass
const CORNER = 5; // px radius where the light turns
const BASE = [0, 0, 0]; // the glint fades to black, which the screen blend (styles.css) turns invisible, so colours stay pure
function stopAt(f: number) {
  let i = 0;
  while (i < STOPS.length - 2 && f > STOPS[i + 1][0]) i++;
  const [p0, ...a] = STOPS[i];
  const [p1, ...b] = STOPS[i + 1];
  const m = Math.min(1, Math.max(0, (f - p0) / (p1 - p0)));
  return a.map((v, j) => v + (b[j] - v) * m);
}
// Mostly steady with a soft start and finish, so it trickles rather than surges.
const ease = (u: number) => 0.7 * u + 0.3 * ((1 - Math.cos(Math.PI * u)) / 2);

/** still: no glint and no movement at all (light mode, where moving light turns muddy on white). */
export function Fence({ mode, sunk = false, still: held = false }: { mode: Mode; sunk?: boolean; still?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const glint = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const cols = Array.from(el.querySelectorAll<HTMLElement>('[data-col]'));
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    const p = PROFILE[mode];
    let raf = 0;
    let visible = true;
    let pointerX = -1; // 0..1 across the fence, -1 = away
    const lift = cols.map(() => 0);
    const offset = cols.map(() => 0);
    const canvas = glint.current;
    const ctx = canvas?.getContext('2d') || null;
    let box = { lefts: [] as number[], widths: [] as number[], h: 0 };

    type Seg = { x0: number; y0: number; x1: number; y1: number; len: number };
    /** The fence outline as straight pieces: along each top, a small rounded turn, up or down the step, turn again. */
    const outline = () => {
      const pts: [number, number][] = [];
      cols.forEach((c, i) => {
        const w = box.widths[i];
        if (!w) return; // hidden on small screens
        const y = (Number(c.dataset.top) / 100) * box.h + offset[i] + 1.5;
        pts.push([box.lefts[i], y], [box.lefts[i] + w, y]);
      });
      const segs: Seg[] = [];
      const line = (x0: number, y0: number, x1: number, y1: number) => {
        const len = Math.hypot(x1 - x0, y1 - y0);
        if (len > 0.01) segs.push({ x0, y0, x1, y1, len });
      };
      // A rounded turn, as 4 short straight pieces (a quarter circle around (cx, cy)).
      const turn = (cx: number, cy: number, r: number, a0: number, a1: number) => {
        for (let k = 0; k < 4; k++) {
          const p = a0 + ((a1 - a0) * k) / 4;
          const q = a0 + ((a1 - a0) * (k + 1)) / 4;
          line(cx + r * Math.cos(p), cy + r * Math.sin(p), cx + r * Math.cos(q), cy + r * Math.sin(q));
        }
      };
      if (!pts.length) return { segs, len: 0 };
      let [x, y] = pts[0];
      for (let k = 1; k < pts.length - 1; k += 2) {
        const [xe, ya] = pts[k];
        const yb = pts[k + 1][1];
        const r = Math.min(CORNER, Math.abs(yb - ya) / 2);
        if (r < 0.5) { line(x, y, xe, ya); [x, y] = [xe, yb]; continue; }
        line(x, y, xe - r, ya);
        if (yb > ya) {
          // Down: turn from heading right to heading down, then down to right.
          turn(xe - r, ya + r, r, -Math.PI / 2, 0);
          line(xe, ya + r, xe, yb - r);
          turn(xe + r, yb - r, r, Math.PI, Math.PI / 2);
        } else {
          // Up: turn from heading right to heading up, then up to right.
          turn(xe - r, ya - r, r, Math.PI / 2, 0);
          line(xe, ya - r, xe, yb + r);
          turn(xe + r, yb + r, r, Math.PI, (3 * Math.PI) / 2);
        }
        [x, y] = [xe + r, yb];
      }
      const last = pts[pts.length - 1];
      line(x, y, last[0], last[1]);
      return { segs, len: segs.reduce((n, sg) => n + sg.len, 0) };
    };

    let cycleStart = 0;
    const drawGlint = (t: number) => {
      if (!ctx || !canvas) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const { segs, len } = outline();
      if (!len) return;
      const travel = ((len + 2 * STREAK) / SPEED) * 1000;
      if (!cycleStart || t - cycleStart > travel + REST) cycleStart = t;
      const u = (t - cycleStart) / travel;
      if (u >= 1) return; // resting off screen
      const head = -STREAK + (len + 2 * STREAK) * ease(u);
      const tail = head - STREAK;
      // Light each piece the streak covers with a native gradient, colours set by distance along the streak.
      let start = 0;
      for (const sg of segs) {
        const a = Math.max(tail, start);
        const b = Math.min(head, start + sg.len);
        if (b > a) {
          const pa = (a - start) / sg.len;
          const pb = (b - start) / sg.len;
          const xa = sg.x0 + (sg.x1 - sg.x0) * pa, ya = sg.y0 + (sg.y1 - sg.y0) * pa;
          const xb = sg.x0 + (sg.x1 - sg.x0) * pb, yb = sg.y0 + (sg.y1 - sg.y0) * pb;
          const g = ctx.createLinearGradient(xa, ya, xb, yb);
          for (let j = 0; j <= 4; j++) {
            const [cr, cg, cb, al] = stopAt((a + ((b - a) * j) / 4 - tail) / STREAK);
            // Solid colours faded toward black: drawn with a screen blend, black adds no light, so the ends
            // fade cleanly while pieces still overlap at every join with no gaps and no brighter spots.
            const mix = (c: number, k: number) => Math.round(BASE[k] + (c - BASE[k]) * al);
            g.addColorStop(j / 4, `rgb(${mix(cr, 0)},${mix(cg, 1)},${mix(cb, 2)})`);
          }
          ctx.strokeStyle = g;
          ctx.beginPath();
          ctx.moveTo(xa, ya);
          ctx.lineTo(xb, yb);
          ctx.stroke();
        }
        start += sg.len;
        if (start > head) break;
      }
    };

    const frame = (t: number) => {
      const w = el.clientWidth;
      cols.forEach((c, i) => {
        const centre = (Number(c.dataset.col) + 0.5) / cols.length;
        const near = pointerX < 0 ? 0 : Math.exp(-Math.pow((centre - pointerX) * w / 220, 2));
        lift[i] += (near * p.lift - lift[i]) * 0.08; // eased, never snaps
        const wave = Math.sin(t / 2400 + i * 0.7) * p.amp;
        offset[i] = wave - lift[i];
        c.style.transform = `translate3d(0, calc(${c.dataset.top}% + ${offset[i].toFixed(2)}px), 0)`;
      });
      drawGlint(t);
      raf = requestAnimationFrame(frame);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      if (visible && !document.hidden && !still.matches && !held) raf = requestAnimationFrame(frame);
    };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      pointerX = e.clientY > r.top ? (e.clientX - r.left) / r.width : -1;
    };
    const onLeave = () => (pointerX = -1);
    const measure = () => {
      const left = el.getBoundingClientRect().left;
      if (canvas && ctx) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = el.clientWidth * dpr;
        canvas.height = el.clientHeight * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
      }
      box = {
        lefts: cols.map((c) => c.getBoundingClientRect().left - left),
        widths: cols.map((c) => (c.offsetParent ? c.getBoundingClientRect().width - 1 : 0)),
        h: el.clientHeight,
      };
    };
    measure();
    if (held) ctx?.clearRect(0, 0, el.clientWidth, el.clientHeight);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; start(); });
    io.observe(el);
    document.addEventListener('visibilitychange', start);
    still.addEventListener('change', start);
    if (p.lift) { window.addEventListener('pointermove', onMove, { passive: true }); document.addEventListener('pointerleave', onLeave); }
    start();
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', start);
      still.removeEventListener('change', start);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
    };
  }, [mode, held]);

  const front = heights(11, mode);

  return (
    <div ref={root} className={`fence fence-${mode}${sunk ? ' is-sunk' : ''}`} aria-hidden="true">
      <div className="fence-glow" />
      <div className="fence-grain" />
      <div className="fence-row fence-front" style={{ gridTemplateColumns: WIDTHS.map((w) => `${w}fr`).join(' ') }}>
        {front.map((h, i) => (
          <div
            key={i}
            data-col={i}
            data-top={((1 - h) * 100).toFixed(2)}
            className="col"
            style={{ transform: `translate3d(0, ${((1 - h) * 100).toFixed(2)}%, 0)`, ['--i' as string]: i, ['--shade' as string]: SHADES[i] }}
          >
            <span className="edge" />
          </div>
        ))}
      </div>
      <canvas ref={glint} className="fence-glint" />
    </div>
  );
}
