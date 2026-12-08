// A room's walking helper: who it goes to help, how its steps look, and that the flag survives the check.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validFlair } from '../web/app/flair-kit.ts';
import { HELP_GAP_MS, petFrame, tiredOne, TIRED_MS, VISIT_ODDS, visitTo } from '../web/app/pet.ts';

const now = 10 * 3600_000;

test('nobody tired: nobody gets a visit', () => {
  assert.equal(tiredOne(['manager', 'lead:a'], new Map([['manager', now - TIRED_MS + 1000]]), new Map(), now), undefined);
  assert.equal(tiredOne(['manager', 'lead:a'], new Map(), new Map(), now), undefined);
});

test('the one busy longest gets the cocoa', () => {
  const busy = new Map([['manager', now - TIRED_MS - 1000], ['lead:a', now - TIRED_MS - 9000]]);
  assert.equal(tiredOne(['manager', 'lead:a'], busy, new Map(), now), 'lead:a');
});

test('someone helped in the last half hour waits their turn', () => {
  const busy = new Map([['manager', now - TIRED_MS - 1000], ['lead:a', now - TIRED_MS - 9000]]);
  assert.equal(tiredOne(['manager', 'lead:a'], busy, new Map([['lead:a', now - 60_000]]), now), 'manager');
  assert.equal(tiredOne(['manager', 'lead:a'], busy, new Map([['lead:a', now - 60_000], ['manager', now - HELP_GAP_MS + 1]]), now), undefined);
});

test('only the people it looks after', () => {
  assert.equal(tiredOne(['manager', 'lead:a'], new Map([['lead:b', 0]]), new Map(), now), undefined);
});

test('steps use the picture frames it has', () => {
  assert.deepEqual(['idle', 'blink', 'stepA', 'stepB'].map((f) => petFrame(['a', 'b', 'c'], f as 'idle')), ['a', 'a', 'b', 'c']);
  assert.deepEqual(['idle', 'stepA', 'stepB'].map((f) => petFrame(['a', 'b'], f as 'idle')), ['a', 'b', 'a']);
  assert.deepEqual(['stepA', 'stepB'].map((f) => petFrame(['a'], f as 'idle')), ['a', 'a']);
});

test('"walks": true is kept on a prop, anything else is dropped', () => {
  const rows = Array.from({ length: 16 }, () => 'aaaa'.padEnd(16, '.'));
  const prop = (walks: unknown) => ({ name: 'cub', frames: [rows], palette: { a: '#123456' }, fps: 1, place: 'floor', walks });
  const emblem = { frames: ['oooo', '..oo'].map((r) => Array.from({ length: 12 }, (_, i) => (i === 3 ? r.padEnd(12, '.') : '............'))), palette: { o: '#3a2214' }, fps: 1 };
  const f = validFlair({ motif: 'A bear', emblem, props: [prop(true), prop('yes'), prop(undefined)] });
  assert.deepEqual(f?.props?.map((p) => p.walks), [true, undefined, undefined]);
});

test('a walk is sometimes a visit to another room: never its own, never a lounge', () => {
  const rooms = [{ id: 'cafe', kind: 'project' }, { id: 'hq', kind: 'project' }, { id: 'mgr', kind: 'manager' }, { id: 'lounge', kind: 'lounge' }];
  assert.equal(visitTo(rooms, 'cafe', VISIT_ODDS, 0), undefined);
  const seen = new Set([0, 0.4, 0.8, 0.999].map((pick) => visitTo(rooms, 'cafe', 0, pick)?.id));
  assert.deepEqual([...seen].sort(), ['hq', 'mgr']);
  assert.equal(visitTo([{ id: 'cafe', kind: 'project' }], 'cafe', 0, 0.5), undefined);
});
