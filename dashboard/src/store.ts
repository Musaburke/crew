// The data every screen reads. Sample data in /demo; in the real dashboard App replaces it with GitHub's snapshot
// before each render, so helpers outside React (names, colours, "today") read the same thing the pages do.
import type { Snapshot } from '../../core/types';
import { DEFAULT_SETTINGS } from '../../core/logic';
import { DEMO_TODAY, demoActivity, demoClashes, demoDetail, demoNotes, demoPhases, demoPlanDoc, demoDonePRs, demoIdeas, demoOldTasks, demoPRs, demoRepo, demoTasks, demoTeam } from './demo';

export const demoSnapshot = (): Snapshot => ({
  repo: demoRepo, me: 'amira', today: DEMO_TODAY, team: demoTeam, tasks: demoTasks, ideas: demoIdeas, notes: demoNotes, phases: demoPhases,
  prs: demoPRs, donePrs: demoDonePRs, oldTasks: demoOldTasks, clashes: demoClashes, detail: demoDetail, activity: demoActivity, planDoc: demoPlanDoc, branches: [], board: null, problems: [],
  settings: DEFAULT_SETTINGS, deleteBranchOnMerge: true,
});

export const store: { live: boolean; snap: Snapshot } = { live: false, snap: demoSnapshot() };
export const setSnapshot = (s: Snapshot) => { store.snap = s; };
export const repoUrl = () => `https://github.com/${store.snap.repo.owner}/${store.snap.repo.name}`;
