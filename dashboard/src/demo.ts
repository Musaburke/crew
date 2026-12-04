// Sample team for /demo, screenshots and the judge. Made-up people and work: always labelled "sample data".
export type State = 'working' | 'paused' | 'stale';

export interface Person {
  login: string;
  name: string;
  colour: string; // their own main colour
  state: State;
  lastPush: string; // plain words
  issue: { number: number; title: string };
  area: string;
  files: string[];
  pr: { number: number; checks: 'passing' | 'running' | 'failing'; draft: boolean };
  lastCommit: { message: string; when: string };
}

export interface Clash {
  a: string; // login
  b: string;
  file: string;
}

export const demoRepo = { owner: 'sample-team', name: 'flight-finder' };

export const demoTeam: Person[] = [
  {
    login: 'amira',
    name: 'Amira',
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
    name: 'Jon',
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
    name: 'Priya',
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
