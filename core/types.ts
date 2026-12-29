// The shapes the dashboard shows. Filled from sample data in /demo, and from GitHub by snapshot.ts.
import type { Idea, Note, Phase, Release, Role, Settings, Task } from './logic';

export type State = 'working' | 'paused' | 'stale' | 'idle';
export type Checks = 'passing' | 'running' | 'failing';

export interface Person {
  login: string;
  name: string;
  role: Role; // lead: can hand out any work and change the plan; member: own tasks only
  colour: string; // their own main colour
  state: State; // idle: on the team, not working on a task right now
  lastPush: string; // plain words
  issue: { number: number; title: string } | null;
  area: string;
  files: string[];
  pr: { number: number; checks: Checks; draft: boolean } | null;
  lastCommit: { message: string; when: string } | null;
  avatar?: string;
  /** The crew version their Claude Code last ran here (their crew:version comment). None: not known. */
  crew?: string;
}
export interface Clash { a: string; b: string; file: string }
export interface Commit { message: string; when: string }
export interface Detail { body: string; commits: Commit[]; checks: { name: string; state: Checks }[] }
export interface PR { number: number; title: string; by: string; draft: boolean; checks: Checks; review: 'approved' | 'waiting' | 'changes'; reviewer: string | null; reviewers?: string[] }
/** A pull request that is finished: merged, or closed without merging. */
export interface DonePR { number: number; title: string; by: string; merged: boolean; when: string; mergedBy?: string;
  /** The task its branch was made for (login/12-name), so one finished piece of work isn't counted twice. */
  task?: number }
/** A task finished too long ago for the board: only the Overview calendar shows it. */
export interface OldTask { number: number; title: string; who: string[]; when: string }
export interface Activity { who: string; kind: 'commit' | 'pr' | 'note' | 'handoff' | 'task'; text: string; ago: number }

/** Everything one dashboard screen needs, in one object. */
export interface Snapshot {
  repo: { owner: string; name: string };
  me: string;
  today: string;
  team: Person[];
  tasks: Task[];
  notes: Note[];
  phases: Phase[];
  /** Open ideas (issues labelled idea): their own list, never tasks. */
  ideas?: Idea[];
  prs: PR[];
  /** The last 20 merged or closed pull requests, newest first. */
  donePrs?: DonePR[];
  /** Tasks closed more than 30 days ago (from the same read), for the calendar's Year view. */
  oldTasks?: OldTask[];
  clashes: Clash[];
  detail: Record<string, Detail>;
  activity: Activity[];
  planDoc: string;
  branches: string[];
  /** The crew board issue that holds notes; null until the first note creates it. */
  board: number | null;
  /** Problems worth one calm line at the top (crew.json missing, list cut short). */
  problems: string[];
  /** main's latest checks, read in the same request as the rest (no extra GitHub call). */
  mainChecks?: 'passing' | 'running' | 'failing';
  /** The team settings in crew.json (none until the repo has one). */
  settings?: Settings;
  /** GitHub's "Automatically delete head branches" setting, read in the same request. Only a repo admin can change it. */
  deleteBranchOnMerge?: boolean;
  /** Go live: only on crew's own repo. */
  release?: Release;
  /** The crew version this dashboard came with, added by the server that answers. */
  crewVersion?: string;
}
