// Notes to several people, replies in those conversations, and 👍.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { postNote, react, recipients, sentTo, andList, type Ctx, type Note } from '../../core/logic.ts';

const ctx: Ctx = {
  today: '2026-12-06',
  team: [{ login: 'amira', name: 'Amira', role: 'member' }, { login: 'jon', name: 'Jon', role: 'lead' }, { login: 'priya', name: 'Priya', role: 'member' }],
  phases: [],
};
const jon = { login: 'jon', role: 'lead' as const };
const amira = { login: 'amira', role: 'member' as const };
const priya = { login: 'priya', role: 'member' as const };

test('recipients and the words for them', () => {
  assert.deepEqual(recipients('all'), []);
  assert.deepEqual(recipients('amira,priya'), ['amira', 'priya']);
  assert.ok(sentTo({ to: 'amira,priya' }, 'priya'));
  assert.ok(!sentTo({ to: 'all' }, 'priya'), 'everyone is not "sent to you by name"');
  assert.equal(andList(['Amira']), 'Amira');
  assert.equal(andList(['Amira', 'Priya']), 'Amira and Priya');
  assert.equal(andList(['Amira', 'Priya', 'Sam']), 'Amira, Priya and Sam');
});

test('a note to several teammates', () => {
  const r = postNote([], { text: 'Demo Friday', to: 'amira,priya,amira' }, jon, [], ctx);
  assert.ok(r.ok);
  assert.equal(r.ok && r.value[0].to, 'amira,priya', 'repeats are dropped');
  assert.equal(r.ok && r.activity, 'left a note for Amira and Priya');
  assert.equal(postNote([], { text: 'x', to: 'amira,ghost' }, jon, [], ctx).ok, false, 'everyone named must be on the team');
  assert.equal(postNote([], { text: 'x', to: 'amira,jon' }, jon, [], ctx).ok, false, 'not to yourself');
  assert.equal(postNote([], { text: 'x', to: '' }, jon, [], ctx).ok, false);
});

test('a reply goes to everyone else in the conversation', () => {
  const root: Note = { id: 'n1', kind: 'note', who: 'jon', to: 'amira,priya', title: 'Demo Friday', text: '', ago: 5 };
  const fromAmira = postNote([root], { text: 'Fine by me', to: 'all', replyTo: 'n1' }, amira, [], ctx);
  assert.equal(fromAmira.ok && fromAmira.value[0].to, 'jon,priya');
  const fromJon = postNote([root], { text: 'Great', to: 'all', replyTo: 'n1' }, jon, [], ctx);
  assert.equal(fromJon.ok && fromJon.value[0].to, 'amira,priya');
  const team: Note = { ...root, id: 'n2', to: 'all' };
  const toAll = postNote([team], { text: 'Ok', to: 'all', replyTo: 'n2' }, priya, [], ctx);
  assert.equal(toAll.ok && toAll.value[0].to, 'all', 'a note to everyone keeps its replies to everyone');
});

test('👍 is yours to give and take back', () => {
  const n: Note = { id: 'n1', kind: 'note', who: 'jon', to: 'all', title: 'Hi', text: '', ago: 1 };
  const on = react([n], 'n1', true, amira);
  assert.deepEqual(on.ok && on.value[0].likedBy, ['amira']);
  const again = on.ok ? react(on.value, 'n1', true, amira) : null;
  assert.ok(again?.ok && again.unchanged);
  const off = on.ok ? react(on.value, 'n1', false, amira) : null;
  assert.deepEqual(off?.ok && off.value[0].likedBy, []);
  assert.equal(react([{ ...n, deleted: true }], 'n1', true, amira).ok, false);
});
