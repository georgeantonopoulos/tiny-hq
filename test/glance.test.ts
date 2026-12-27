// What Tiny HQ says at a glance: room states, the strip in the top bar, readable names, arrow keys.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chips, nameScale, nextOf, nextRoom, roomState, type Box, type Waiting } from '../web/app/glance.ts';

test('a room is as pressing as the most pressing person in it', () => {
  assert.equal(roomState([]), 'asleep');
  assert.equal(roomState([{}]), 'asleep');
  assert.equal(roomState([{ session: 'idle' }]), 'ready');
  assert.equal(roomState([{ session: 'idle' }, { session: 'busy' }]), 'working');
  assert.equal(roomState([{ session: 'busy' }, { asks: true }]), 'asks');
  assert.equal(roomState([{ session: 'busy', asks: true, blocked: true }]), 'stuck');
});

test('a question counts even when nobody is at the desk', () => {
  assert.equal(roomState([{ asks: true }]), 'asks');
});

const w = (id: string, kind: Waiting['kind'], text = ''): Waiting => ({ id, room: id.toUpperCase(), kind, text });

test('stuck first, then questions, each on its own chip; news and work are one chip each', () => {
  const list = chips([w('a', 'news'), w('b', 'asks', 'Red or blue?'), w('c', 'stuck'), w('d', 'news')], [{ id: 'e', room: 'E' }, { id: 'f', room: 'F' }]);
  assert.deepEqual(list.map((c) => c.kind), ['stuck', 'asks', 'news', 'working']);
  assert.equal(list[1]!.title, 'B asks: Red or blue?');
  assert.deepEqual(list[2]!.ids, ['a', 'd']);
  assert.equal(`${list[2]!.room} ${list[2]!.words}`, '2 with news');
  assert.equal(list[3]!.title, '2 working: E, F');
});

test('one with news or at work is named, and a quiet office has no chips', () => {
  const list = chips([w('a', 'news')], [{ id: 'e', room: 'E' }]);
  assert.deepEqual(list.map((c) => `${c.room} ${c.words}`), ['A has news', 'E is working']);
  assert.deepEqual(chips([], []), []);
});

test('taps go round the group and carry on when the last one has gone', () => {
  assert.equal(nextOf(['a', 'b'], undefined), 'a');
  assert.equal(nextOf(['a', 'b'], 'a'), 'b');
  assert.equal(nextOf(['a', 'b'], 'b'), 'a');
  assert.equal(nextOf(['a', 'b'], 'gone'), 'a');
  assert.equal(nextOf([], 'a'), undefined);
});

test('names grow as the floor shrinks, but stay on their wall', () => {
  assert.equal(nameScale(1, 13, { w: 60, h: 16 }, { w: 240, h: 50 }), 1);
  assert.ok(Math.abs(nameScale(0.43, 13, { w: 60, h: 16 }, { w: 240, h: 50 }) * 13 * 0.43 - 11) < 0.01);
  assert.equal(nameScale(0.27, 13, { w: 120, h: 16 }, { w: 240, h: 50 }), 2);
  assert.equal(nameScale(0.27, 13, { w: 300, h: 16 }, { w: 240, h: 50 }), 1);
  assert.equal(nameScale(0, 13, { w: 60, h: 16 }, { w: 240, h: 50 }), 1);
});

const rooms: Box[] = [
  { id: 'a', x: 0, y: 0, w: 10, h: 8 },
  { id: 'b', x: 12, y: 0, w: 10, h: 8 },
  { id: 'c', x: 0, y: 11, w: 6, h: 6 },
  { id: 'd', x: 8, y: 11, w: 10, h: 6 },
];

test('arrows go to the room in that direction, level ones first', () => {
  assert.equal(nextRoom(rooms, 'a', 'right'), 'b');
  assert.equal(nextRoom(rooms, 'a', 'down'), 'c');
  assert.equal(nextRoom(rooms, 'b', 'down'), 'd');
  assert.equal(nextRoom(rooms, 'd', 'left'), 'c');
  assert.equal(nextRoom(rooms, 'b', 'left'), 'a');
});

test('nothing further that way: the key is left alone', () => {
  assert.equal(nextRoom(rooms, 'a', 'up'), undefined);
  assert.equal(nextRoom(rooms, 'a', 'left'), undefined);
  assert.equal(nextRoom(rooms, 'nobody', 'left'), undefined);
});
