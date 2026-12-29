// Sample team for /demo, screenshots and the judge. Made-up people and work: always labelled "sample data".
import type { HistoryItem, Note, Phase, Task } from './logic';
export type { Note, Phase, Task, TaskState } from './logic';

export type { Activity, Clash, Commit, Detail, DonePR, Person, PR, State } from '../../core/types';
import type { Activity, Clash, Detail, DonePR, OldTask, Person, PR } from '../../core/types';

export const demoRepo = { owner: 'sample-team', name: 'flight-finder' };

export const demoTeam: Person[] = [
  {
    login: 'amira',
    name: 'Amira',
    role: 'member',
    colour: '#8fb8e8',
    state: 'working',
    lastPush: 'pushed 4 min ago',
    issue: { number: 14, title: 'Results page' },
    area: 'site',
    files: ['src/pages/results.tsx', 'src/components/FlightRow.tsx', 'src/lib/types.ts'],
    pr: { number: 18, checks: 'passing', draft: true },
    lastCommit: { message: 'Show stops and flight time on each row', when: '4 min ago' },
  },
  {
    login: 'jon',
    crew: '1.8.1',
    name: 'Jon',
    role: 'lead',
    colour: '#9fd0b4',
    state: 'working',
    lastPush: 'pushed 22 min ago',
    issue: { number: 12, title: 'Flight price API' },
    area: 'search',
    files: ['src/server/search.ts', 'src/server/cache.ts', 'src/lib/types.ts'],
    pr: { number: 17, checks: 'running', draft: true },
    lastCommit: { message: 'Cache prices for 10 minutes', when: '22 min ago' },
  },
  {
    login: 'priya',
    crew: '1.7.2',
    name: 'Priya',
    role: 'member',
    colour: '#d9a6c4',
    state: 'stale',
    lastPush: 'no push for 3 days',
    issue: { number: 9, title: 'Airport picker' },
    area: 'site',
    files: ['src/components/AirportPicker.tsx'],
    pr: { number: 11, checks: 'failing', draft: true },
    lastCommit: { message: 'Sort airports by distance', when: '3 days ago' },
  },
];

export const demoClashes: Clash[] = [{ a: 'amira', b: 'jon', file: 'src/lib/types.ts' }];

// ---- The rest of the dashboard (sample data) ----

export const demoDetail: Record<string, Detail> = {
  amira: {
    body: 'Show the cheapest flights first, with stops and total flight time on each row. Done when: rows sort by price and each shows stops and time.',
    commits: [
      { message: 'Show stops and flight time on each row', when: '4 min ago' },
      { message: 'Sort results cheapest first', when: '1 h ago' },
      { message: 'Start #14: Results page', when: '2 h ago' },
    ],
    checks: [{ name: 'crew check', state: 'passing' }, { name: 'tests', state: 'passing' }],
  },
  jon: {
    body: 'Fetch prices from the flight API and cache them for 10 minutes so we stay under the rate limit. Done when: repeat searches within 10 minutes hit the cache.',
    commits: [
      { message: 'Cache prices for 10 minutes', when: '22 min ago' },
      { message: 'Add stops to the Flight type', when: '50 min ago' },
      { message: 'Start #12: Flight price API', when: '3 h ago' },
    ],
    checks: [{ name: 'crew check', state: 'passing' }, { name: 'tests', state: 'running' }],
  },
  priya: {
    body: 'Let people pick the airport they fly from, nearest first. Done when: the picker lists airports by distance and remembers the last choice.',
    commits: [
      { message: 'Sort airports by distance', when: '3 days ago' },
      { message: 'Start #9: Airport picker', when: '4 days ago' },
    ],
    checks: [{ name: 'crew check', state: 'passing' }, { name: 'tests', state: 'failing' }],
  },
};

export const demoPRs: PR[] = [
  { number: 16, title: 'Currency switcher', by: 'jon', draft: false, checks: 'passing', review: 'waiting', reviewer: 'amira' },
  { number: 18, title: 'Results page', by: 'amira', draft: true, checks: 'passing', review: 'waiting', reviewer: null },
  { number: 17, title: 'Flight price API', by: 'jon', draft: true, checks: 'running', review: 'waiting', reviewer: null },
  { number: 11, title: 'Airport picker', by: 'priya', draft: true, checks: 'failing', review: 'waiting', reviewer: null },
];

// Finished pull requests for the History tab. Times are fixed hours before the demo's today, so words stay the same.
const before = (h: number) => new Date(Date.parse('2026-12-05T12:00:00Z') - h * 3600000).toISOString();
export const demoDonePRs: DonePR[] = [
  { number: 14, title: 'Search form', by: 'amira', merged: true, when: before(20), mergedBy: 'amira' },
  { number: 12, title: 'Date picker', by: 'priya', merged: true, when: before(46), mergedBy: 'jon' },
  { number: 10, title: 'Try a second price provider', by: 'jon', merged: false, when: before(70) },
  { number: 8, title: 'Site layout and header', by: 'jon', merged: true, when: before(96), mergedBy: 'jon' },
];

/** Finished before the board's 30 days, or outside any phase: only the Overview calendar shows these. */
export const demoOldTasks: OldTask[] = ([
  [7, 'Pick a name', 'priya', '2026-11-30'], [6, 'Compare flight APIs', 'jon', '2026-11-27'], [5, 'First sketch of the results page', 'amira', '2026-11-26'], [4, 'Set up the repo', 'jon', '2026-11-24'],
  [3, 'Write the plan', 'amira', '2026-11-20'], [2, 'Ask five travellers', 'priya', '2026-11-18'], [1, 'Agree what we are building', 'jon', '2026-11-18'],
] as const).map(([number, title, who, when]) => ({ number, title, who: [who], when }));

export const demoUpNext = [
  { number: 15, title: 'Price alerts by email', area: 'search' },
  { number: 19, title: 'Empty results message', area: 'site' },
  { number: 20, title: 'Show baggage allowance', area: 'site' },
];

// Notes and handoffs live as GitHub comments with a hidden crew marker. "ago" is minutes before now.
/** Ideas: no phase, owner or date yet. Most backed first on the Ideas page. */
export const demoIdeas: import('../../core/logic').Idea[] = [
  { number: 31, title: 'Dark map style for night flights', body: 'Saw it in another app: the map goes dark after sunset so it doesn’t glare.', by: 'priya', when: "2026-12-04T09:10:00Z", backers: ['priya', 'jon'] },
  { number: 32, title: 'Share a search as a link', body: '', by: 'amira', when: "2026-12-03T08:00:00Z", backers: ['jon'] },
  { number: 33, title: 'Carbon estimate per flight', body: 'Some people pick the greener option if they can see it.', by: 'jon', when: "2026-12-01T07:30:00Z", backers: [] },
];
export const demoNotes: Note[] = [
  { id: 'n1', kind: 'note', who: 'jon', to: 'amira', about: '#14', title: 'Pull main before you touch the rows', text: 'I added stops: number to the Flight type in types.ts. Your results rows will need it.', ago: 38 },
  { id: 'r1', kind: 'note', who: 'amira', to: 'jon', about: '#14', title: 'Pulled it. The rows build again, but where does stops come from when a flight is direct?', text: '', ago: 31, replyTo: 'n1' },
  { id: 'r2', kind: 'note', who: 'jon', to: 'amira', about: '#14', title: 'It’s 0 for direct. I left a comment on the type so nobody guesses.', text: '', ago: 27, replyTo: 'n1', readBy: ['amira'] },
  { id: 'r3', kind: 'note', who: 'amira', to: 'jon', about: '#14', title: 'Perfect, thanks. Showing “Direct” for 0 then.', text: '', ago: 25, replyTo: 'n1', readBy: ['jon'] },
  { id: 'h1', kind: 'handoff', who: 'jon', to: 'all', about: '#12', claude: true, title: 'Handoff · Flight price API', text: '', ago: 52, handoff: { done: 'Prices are cached for 10 minutes. Cache key includes the currency.', next: 'Retry once when the API returns 429, then show a friendly error.', watch: 'types.ts is shared with Amira. The test key runs out on 31 Dec.' } },
  { id: 'n2', kind: 'note', who: 'priya', to: 'all', title: 'Away until Monday', text: 'The airport picker is free to take if anyone wants it. My notes are on #9.', ago: 300, likedBy: ['amira'] },
  { id: 'n4', kind: 'note', who: 'amira', to: 'jon,priya', title: 'Demo on Friday at 4?', text: 'I can show search and the results rows. Say if that time is bad.', ago: 420, likedBy: ['priya'] },
  { id: 'h2', kind: 'handoff', who: 'amira', to: 'all', about: '#14', claude: true, title: 'Handoff · Results page', text: '', ago: 960, handoff: { done: 'Rows show price, airline, stops and flight time.', next: 'Empty state when nothing matches, then sort by price.', watch: 'Waiting on Jon’s stops field before the row can show it.' } },
  { id: 'd1', kind: 'decision', who: 'jon', to: 'all', title: 'Plain Map for the price cache', text: 'A few lines of code beat adding a caching library for this.', ago: 1100, likedBy: ['amira', 'priya'] },
  { id: 'n3', kind: 'note', who: 'jon', to: 'all', title: 'The price API allows 50 calls a minute', text: 'Searches past that return 429. The cache keeps us well under.', ago: 1150 },
  { id: 'd2', kind: 'decision', who: 'amira', to: 'all', title: 'Prices shown in the traveller’s currency', text: 'Converted once on the server, so every row agrees.', ago: 2600 },
];

// ---- Tasks, phases, plan (sample data) ----
export const DEMO_TODAY = '2026-12-05'; // fixed so due words stay the same in every screenshot
export const demoTasks: Task[] = [
  { number: 12, title: 'Flight price API', assignee: 'jon', helpers: ['amira'], due: '2026-12-06', phase: 1, area: 'search', state: 'doing', level: 'urgent' },
  { number: 14, title: 'Results page', assignee: 'amira', due: '2026-12-08', phase: 2, area: 'site', state: 'doing' },
  { number: 16, title: 'Currency switcher', assignee: 'jon', due: '2026-12-07', phase: 2, area: 'site', state: 'review' },
  { number: 9, title: 'Airport picker', assignee: 'priya', due: '2026-12-03', phase: 1, area: 'site', state: 'paused',
    comments: [{ id: 9001, who: 'jon', text: 'The airport list API is rate limited: cache it for a day.', ago: 300 }] },
  { number: 21, title: 'Deploy to Cloudflare', assignee: 'amira', due: '2026-12-19', phase: 3, area: 'site', state: 'todo' },
  { number: 22, title: 'Privacy page', assignee: 'priya', due: null, phase: 3, area: 'site', state: 'todo' },
  { number: 19, title: 'Empty results message', assignee: null, due: '2026-12-10', phase: 2, area: 'site', state: 'todo', level: 'high' },
  { number: 15, title: 'Price alerts by email', assignee: null, due: null, phase: 3, area: 'search', state: 'todo' },
  { number: 20, title: 'Show baggage allowance', assignee: null, due: null, phase: 3, area: 'site', state: 'todo', level: 'low' },
  { number: 8, title: 'Project setup', assignee: 'amira', due: '2026-12-01', phase: 1, area: 'site', state: 'done' },
  { number: 10, title: 'Search form', assignee: 'jon', due: '2026-12-02', phase: 1, area: 'site', state: 'done' },
  { number: 13, title: 'Airport data', assignee: 'priya', due: '2026-12-02', phase: 1, area: 'search', state: 'done' },
];
// What GitHub gives each task: the issue text, its checklist, branch, PR and history.
const TASK_DETAIL: Record<number, Partial<Task>> = {
  12: { createdBy: 'jon', branch: 'jon/12-flight-price-api', pr: 17, body: 'Fetch prices from the flight API and cache them for 10 minutes so we stay under the rate limit.',
    checklist: [{ text: 'Call the API with airports and date', done: true }, { text: 'Cache results for 10 minutes', done: true }, { text: 'Retry once on 429', done: false }, { text: 'Friendly error message', done: false }],
    history: [{ when: '2026-12-01', text: 'Jon created it' }, { when: '2026-12-02', text: 'Jon took #12' }, { when: '2026-12-04', text: 'Jon set #12 due 2026-12-06' }] },
  14: { createdBy: 'jon', branch: 'amira/14-results-page', pr: 18, body: 'Show the cheapest flights first, with stops and total flight time on each row.',
    checklist: [{ text: 'Sort cheapest first', done: true }, { text: 'Stops and flight time on each row', done: true }, { text: 'Empty state when nothing matches', done: false }],
    history: [{ when: '2026-12-02', text: 'Jon created it' }, { when: '2026-12-03', text: 'Jon assigned #14 to Amira' }, { when: '2026-12-04', text: 'Amira set #14 due 2026-12-08' }] },
  16: { createdBy: 'amira', branch: 'jon/16-currency-switcher', pr: 16, body: 'Let travellers pick their currency. Prices convert once on the server.',
    checklist: [{ text: 'Currency menu in the header', done: true }, { text: 'Convert on the server', done: true }], history: [{ when: '2026-12-03', text: 'Amira created it' }, { when: '2026-12-03', text: 'Jon took #16' }] },
  9: { createdBy: 'jon', branch: 'priya/9-airport-picker', pr: 11, body: 'Search airports by name or code, nearest first.',
    checklist: [{ text: 'Airport list', done: true }, { text: 'Sort by distance', done: true }, { text: 'Keyboard support', done: false }],
    history: [{ when: '2026-11-30', text: 'Jon created it' }, { when: '2026-12-01', text: 'Priya took #9' }, { when: '2026-12-02', text: 'Priya paused it' }] },
  19: { createdBy: 'amira', body: 'When a search finds nothing, say so plainly and suggest nearby dates.', checklist: [{ text: 'Message and nearby dates', done: false }], history: [{ when: '2026-12-04', text: 'Amira created it' }] },
  22: { createdBy: 'jon', body: 'A plain privacy page: what we store (nothing personal) and the price API we call.', offer: { to: 'amira', from: 'priya', when: '2026-12-05' },
    history: [{ when: '2026-12-03', text: 'Jon created it' }, { when: '2026-12-03', text: 'Jon assigned #22 to Priya' }, { when: '2026-12-05', text: 'Priya asked Amira to take #22' }] },
  21: { createdBy: 'jon', body: 'Deploy the site to Cloudflare Pages with the API key as a secret.', checklist: [{ text: 'Pages project', done: false }, { text: 'Secrets set', done: false }], history: [{ when: '2026-12-04', text: 'Jon created it' }, { when: '2026-12-05', text: 'Amira took #21' }] },
};
// Sample history is written as plain lines ("Jon assigned #14 to Amira") and stored as data: who, then the
// words, with a named teammate as {to}, the same shape the rules write.
const loginOf = (name: string) => demoTeam.find((p) => p.name === name)?.login;
function asData(h: HistoryItem): HistoryItem {
  const [first, ...rest] = h.text.split(' ');
  const by = loginOf(first);
  if (!by) return h;
  let text = rest.join(' ');
  let to: string | undefined;
  for (const p of demoTeam) if (p.login !== by && new RegExp(`\\b${p.name}\\b`).test(text)) { text = text.replace(p.name, '{to}'); to = p.login; break; }
  return { when: h.when, by, text, ...(to ? { to } : {}) };
}
for (const t of demoTasks) {
  Object.assign(t, { body: '', checklist: [], history: [], ...TASK_DETAIL[t.number] });
  t.history = (t.history || []).map(asData);
}

export const demoPhases: Phase[] = [
  { number: 1, title: 'Search works', due: '2026-12-09', goal: 'Type two airports and a date, get real prices back.' },
  { number: 2, title: 'Results people trust', due: '2026-12-16', goal: 'Clear rows, the right currency, honest empty states.' },
  { number: 3, title: 'Launch beta', due: '2026-12-23', goal: 'Live on Cloudflare with alerts and a privacy page.' },
];
export const demoPlanDoc = `# Flight finder
## Goal
Find the cheapest flight between two airports on a date, and show it plainly.
## In scope
- Search by airports and date
- Prices in the traveller's currency
- Email alerts when a price drops
## Not now
- Hotels and packages
- Accounts and saved searches
## How we work
- One issue per task: tell Claude what you are starting and it sets up the branch
- Shared types live in src/lib/types.ts: talk first before changing them`;

/** Earlier saves of the plan, newest first, for the demo's Plan history. */
const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
export const demoPlanHistory = [
  { sha: 'd3', by: 'jon', at: ago(5), message: 'Update the project plan', text: demoPlanDoc },
  { sha: 'd2', by: 'jon', at: ago(52), message: 'Update the project plan', text: demoPlanDoc.replace('- Email alerts when a price drops\n', '').replace("- Prices in the traveller's currency", "- Prices in pounds") },
  { sha: 'd1', by: 'amira', at: ago(140), message: 'Add the plan', text: `# Flight finder
## Goal
Find cheap flights.
## In scope
- Search by airports and date
- Prices in pounds
## Not now
- Hotels and packages` },
];

export const demoActivity: Activity[] = [
  { who: 'amira', kind: 'commit', text: 'committed “Show stops and flight time on each row”', ago: 4 },
  { who: 'jon', kind: 'commit', text: 'committed “Cache prices for 10 minutes”', ago: 22 },
  { who: 'jon', kind: 'note', text: 'left Amira a note on #14', ago: 38 },
  { who: 'jon', kind: 'handoff', text: 'left a handoff on #12', ago: 52 },
  { who: 'jon', kind: 'pr', text: 'asked Amira to review PR #16, Currency switcher', ago: 70 },
  { who: 'amira', kind: 'task', text: 'picked up #21 Deploy to Cloudflare', ago: 180 },
  { who: 'priya', kind: 'note', text: 'is away until Monday', ago: 300 },
];

export const PAIRS = [
  { name: 'Prism', main: '#8fb8e8', accent: '#e8b36a' },
  { name: 'Sage', main: '#9fd0b4', accent: '#e8a07a' },
  { name: 'Rose', main: '#d9a6c4', accent: '#a8c8e8' },
  { name: 'Dune', main: '#e0c08a', accent: '#8fb8e8' },
  { name: 'Lagoon', main: '#7fd3d6', accent: '#e8b36a' },
  { name: 'Moss', main: '#b8d08f', accent: '#d9a6c4' },
  { name: 'Coral', main: '#ee9a86', accent: '#9fc6e8' },
  { name: 'Frost', main: '#cfd6df', accent: '#e8b36a' },
];
