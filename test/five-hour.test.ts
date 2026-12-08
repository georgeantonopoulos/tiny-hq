import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blindLine, blindNear, cap, mayResume, NO_JOB, overCap, pace, readEvery, RESUME_GAP_MS, resumeLine, STOP_KEYS, withReading } from '../src/team/five-hour.ts';

const now = Date.parse('2026-12-04T12:00:00Z');
const reset = now + 2 * 60 * 60_000;
const usage = (used: number, at = now) => ({ session: { usedPercent: used, resetsAt: reset }, weekly: { usedPercent: 99 }, at });

test('no reading, a stale one, or a reset window pauses nothing', () => {
  assert.equal(cap(undefined, [], 4, now).rooms, Infinity);
  assert.equal(cap(usage(95, now - 20 * 60_000), [], 4, now).rooms, Infinity);
  assert.equal(cap({ session: { usedPercent: 95, resetsAt: now - 1 }, at: now }, [], 4, now).rooms, Infinity);
});

test('the weekly window is never guarded', () => {
  assert.equal(cap(usage(10), [], 4, now).rooms, Infinity);
});

test('75% used: one room; 90%: none', () => {
  assert.equal(cap(usage(74), [], 4, now).rooms, Infinity);
  assert.equal(cap(usage(75), [], 4, now).rooms, 1);
  assert.equal(cap(usage(89), [], 4, now).rooms, 1);
  assert.equal(cap(usage(90), [], 4, now).rooms, 0);
});

test('on course to run out: fewer rooms in proportion, never under one', () => {
  // 60% used, 1%/min over 20 minutes, 120 minutes left: on course for 180%.
  const history = [
    { at: now - 20 * 60_000, used: 40, resetsAt: reset },
    { at: now, used: 60, resetsAt: reset },
  ];
  assert.equal(pace(history, now, reset), 1);
  const c = cap(usage(60), history, 4, now);
  assert.equal(c.rooms, 1); // 4 * (95-60)/(180-60) = 1.17
  // A slow pace leaves everyone working.
  const slow = [{ at: now - 20 * 60_000, used: 58, resetsAt: reset }, { at: now, used: 60, resetsAt: reset }];
  assert.equal(cap(usage(60), slow, 4, now).rooms, Infinity);
  // Under 60% nothing is paced, however fast (pacing from 40% stopped rooms too early).
  const early = [{ at: now - 20 * 60_000, used: 30, resetsAt: reset }, { at: now, used: 50, resetsAt: reset }];
  assert.equal(cap(usage(50), early, 4, now).rooms, Infinity);
  // Readings from the last window don't count.
  assert.equal(pace([{ at: now - 20 * 60_000, used: 0, resetsAt: reset - 5 * 60 * 60_000 }, { at: now, used: 50, resetsAt: reset }], now, reset), undefined);
});

test('the best-ranked room keeps working; ties go to the one working longest', () => {
  const w = [
    { id: 'a', rank: NO_JOB, since: 1 },
    { id: 'b', rank: 1, since: 5 },
    { id: 'c', rank: 2, since: 2 },
  ];
  assert.deepEqual(overCap(w, 1).sort(), ['a', 'c']);
  assert.deepEqual(overCap(w, 0).sort(), ['a', 'b', 'c']);
  assert.deepEqual(overCap(w, Infinity), []);
  assert.deepEqual(overCap([{ id: 'x', rank: 1, since: 9 }, { id: 'y', rank: 1, since: 3 }], 1), ['x']);
});

test('a paused room carries on only with a free place, after 15 minutes or its reset', () => {
  const p = { id: 'a', sessionId: 's', cwd: '/x', at: now, until: reset };
  const open = { rooms: Infinity, why: '' };
  assert.equal(mayResume(p, open, 2, now + 60_000), false);
  assert.equal(mayResume(p, open, 2, now + RESUME_GAP_MS), true);
  assert.equal(mayResume(p, { rooms: 1, why: '' }, 1, now + RESUME_GAP_MS), false);
  assert.equal(mayResume(p, { rooms: 0, why: '' }, 0, reset + 1), false);
  assert.equal(mayResume({ ...p, at: reset - 60_000 }, { rooms: 1, why: '' }, 0, reset + 1), true);
});

test('readings keep an hour and skip a repeat of the same read', () => {
  let s = withReading({ readings: [{ at: now - 2 * 60 * 60_000, used: 1 }], paused: [] }, usage(40), now);
  s = withReading(s, usage(40), now);
  assert.equal(s.readings.length, 1);
});

test('the guard runs every tick and holds back job nudges', () => {
  const main = readFileSync(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  assert.match(main, /\['5-hour guard', fiveHourGuard\]/);
  assert.match(main, /\(d === 'nudge' \|\| d === 'check'\) && s && \(guardFull\(\) \|\| guardPaused\(s\.sessionId\)\)/);
});

test('the share counts rooms the guard holds, so it does not shrink tick by tick', () => {
  // 4 rooms want to work, ratio (95-60)/(180-60) = 0.29: one room, whether 4 are busy or 1 busy + 3 held.
  const history = [{ at: now - 20 * 60_000, used: 40, resetsAt: reset }, { at: now, used: 60, resetsAt: reset }];
  assert.equal(cap(usage(60), history, 4, now).rooms, cap(usage(60), history, 1 + 3, now).rooms);
  const h2 = [{ at: now - 20 * 60_000, used: 50, resetsAt: reset }, { at: now, used: 60, resetsAt: reset }];
  assert.equal(cap(usage(60), h2, 6, now).rooms, 3); // 0.5%/min for 120 min: on course for 120%; 6 * 35/60 = 3.5
});

test('the carry-on line says why it may go on', () => {
  assert.match(resumeLine(true), /It has reset/);
  assert.match(resumeLine(false), /There is room again/);
});

test('blind: the last reading of an open window still holds, since use only rises', () => {
  const stale = usage(80, now - 20 * 60_000);
  assert.equal(cap(stale, [{ at: now - 20 * 60_000, used: 80, resetsAt: reset }], 4, now).rooms, 1);
  assert.equal(cap(undefined, [{ at: now - 20 * 60_000, used: 92, resetsAt: reset }], 4, now).rooms, 0);
  assert.equal(cap(undefined, [{ at: now - 20 * 60_000, used: 60, resetsAt: reset }], 4, now).rooms, Infinity);
  // that window has reset: the old reading no longer says anything
  assert.equal(cap(undefined, [{ at: now - 3 * 60 * 60_000, used: 95, resetsAt: now - 1 }], 4, now).rooms, Infinity);
});

test('reads every minute from 60%, every 2 from 50%, else every 5', () => {
  assert.equal(readEvery(undefined), 5 * 60_000);
  assert.equal(readEvery(49), 5 * 60_000);
  assert.equal(readEvery(55), 2 * 60_000);
  assert.equal(readEvery(60), 60_000);
});

test('your manager hears when the guard is blind at 60% or more', () => {
  const h = [{ at: now - 20 * 60_000, used: 65, resetsAt: reset }];
  assert.equal(blindNear(undefined, h, now), reset);
  assert.equal(blindNear(usage(65), h, now), undefined, 'a fresh reading: not blind');
  assert.equal(blindNear(undefined, [{ at: now - 20 * 60_000, used: 50, resetsAt: reset }], now), undefined);
  // the line says what the guard really does at that reading
  assert.match(blindLine({ at: now, used: 62, resetsAt: reset }, reset), /nothing is paused/);
  assert.match(blindLine({ at: now, used: 80, resetsAt: reset }, reset), /one room work at a time/);
  assert.match(blindLine({ at: now, used: 92, resetsAt: reset }, reset), /every room rests/);
  const main = readFileSync(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  assert.match(main, /toManager\('fiveHourBlind'/);
  const mail = readFileSync(new URL('../src/team/manager-mail.ts', import.meta.url), 'utf8');
  assert.match(mail, /fiveHourBlind: 'manager'/);
});

test('a stop ends the turn and the helper agents it left running', () => {
  assert.equal(STOP_KEYS[0], '\x1b');
  assert.deepEqual(STOP_KEYS.slice(1), ['\x18\x0b', '\x18\x0b'], 'Ctrl+X Ctrl+K twice: the second confirms');
  assert.match(resumeLine(false), /helper/);
});

test('a drill stops one room once and lets it carry on after its minutes', () => {
  const main = readFileSync(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  const guard = main.slice(main.indexOf('async function fiveHourGuard('), main.indexOf('async function runJobs('));
  assert.match(guard, /loadDrill\(GUARD_DRILL\)/);
  assert.match(guard, /if \(d \|\| late\) rmSync\(GUARD_DRILL/, 'a drill runs once, waiting up to 10 minutes for the room to work');
  assert.match(guard, /!hands\(x\)\)/, 'never a room the owner is on');
});

test('the newest reading outlives the hour while its window is open', () => {
  const old = { at: now - 2 * 60 * 60_000, used: 85, resetsAt: reset };
  const s = withReading({ readings: [old], paused: [] }, undefined, now);
  assert.deepEqual(s.readings, [old]);
  assert.equal(cap(undefined, s.readings, 4, now).rooms, 1);
});
