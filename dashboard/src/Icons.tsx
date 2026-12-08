// Small stroke icons, drawn on a 20px grid. Decorative: always paired with a word.
const P: Record<string, string> = {
  overview: 'M3 3h6v6H3zM11 3h6v4h-6zM11 9h6v8h-6zM3 11h6v6H3z',
  mine: 'M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3.5 17c.8-3 3.4-4.5 6.5-4.5s5.7 1.5 6.5 4.5',
  tasks: 'M8 5h9M8 10h9M8 15h9M3 5l1 1 2-2M3 10l1 1 2-2M3 15l1 1 2-2',
  prs: 'M6 3v14M6 3a2 2 0 1 0 0 .01M14 17a2 2 0 1 0 0-.01M14 15V8a3 3 0 0 0-3-3H9m0 0 2-2m-2 2 2 2',
  ideas: 'M7.5 15h5M8.5 17.5h3M10 2.5a5 5 0 0 0-3 9c.6.5 1 1.2 1 2v.5h4v-.5c0-.8.4-1.5 1-2a5 5 0 0 0-3-9z',
  plan: 'M3 5l4-2 6 2 4-2v12l-4 2-6-2-4 2zM7 3v12M13 5v12',
  members: 'M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM14 9a2.5 2.5 0 1 0 0-5M1.5 17c.6-2.8 2.8-4.5 5.5-4.5s4.9 1.7 5.5 4.5M14 12.5c2.2 0 4 1.5 4.5 4.5',
  notes: 'M4 3h9l3 3v11H4zM13 3v3h3M7 9h6M7 12h6M7 15h3',
  more: 'M4 10h.01M10 10h.01M16 10h.01',
  history: 'M3.5 10a6.5 6.5 0 1 0 2-4.7M3 3v3.5h3.5M10 6.5V10l2.5 2',
  how: 'M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM10 9.5v4.5M10 6.5h.01',
  plus: 'M10 4v12M4 10h12',
  settings: 'M3 5h9M15 5h2M3 10h2M8 10h9M3 15h7M13 15h4M12 3.5v3M5 8.5v3M10 13.5v3',
  lock: 'M5 9h10v8H5zM7 9V6.5a3 3 0 0 1 6 0V9',
  up: 'M10 15V5M5.5 9.5 10 5l4.5 4.5',
  down: 'M10 5v10M5.5 10.5 10 15l4.5-4.5',
  layout: 'M3 4h14v4H3zM3 11h6v5H3zM12 11h5v5h-5z',
  copy: 'M7 7h9v9H7zM4 13V4h9',
  handoff: 'M3 10h10M9 6l4 4-4 4M16 4v12',
  check: 'M4 10.5l4 4 8-9',
  sent: 'M3 10l14-6-5 14-3-6-6-2zM9 12l3-3',
  alert: 'M10 3l8 14H2zM10 8v4M10 14.5h.01',
  github: 'M10 2a8 8 0 0 0-2.5 15.6c.4 0 .5-.2.5-.4v-1.5c-2.2.5-2.7-1-2.7-1-.4-.9-.9-1.2-.9-1.2-.7-.5.1-.5.1-.5.8.1 1.2.8 1.2.8.7 1.2 1.9.9 2.3.7.1-.5.3-.9.5-1.1-1.8-.2-3.6-.9-3.6-4 0-.9.3-1.6.8-2.1-.1-.2-.4-1 .1-2.1 0 0 .7-.2 2.2.8a7.6 7.6 0 0 1 4 0c1.5-1 2.2-.8 2.2-.8.4 1.1.2 1.9.1 2.1.5.6.8 1.3.8 2.1 0 3.1-1.9 3.8-3.6 4 .3.3.5.8.5 1.5v2.2c0 .2.1.5.6.4A8 8 0 0 0 10 2z',
};
export type IconName = keyof typeof P;
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name]} />
    </svg>
  );
}
