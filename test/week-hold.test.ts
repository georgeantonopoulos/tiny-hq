import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadWeek, saveWeek, untilRefused, weekManagerLine, weekOn } from '../src/team/week-hold.ts';
import { loadGuard, saveGuard } from '../src/team/five-hour.ts';

const now = Date.parse('2026-12-21T22:00:00Z');
const until = Date.parse('2026-12-23T08:00:00Z');
const c = { from: 85, until, keep: ['/dev/Webshop', '/dev/notes'] };
const u = (used: number, at = now, resetsAt = until) => ({ weekly: { usedPercent: used, resetsAt }, at });

test('comes on at the chosen percent and ends at the reset', () => {
  assert.equal(weekOn(c, u(84), false, now), false);
  assert.equal(weekOn(c, u(85), false, now), true);
  assert.equal(weekOn(c, u(99), true, until), false);
  assert.equal(weekOn(undefined, u(99), true, now), false);
});

test('a reset used early ends it; a wobbling reset time does not', () => {
  assert.equal(weekOn(c, u(90, now, until + 7 * 86_400_000), true, now), false);
  assert.equal(weekOn(c, u(2), true, now), false);
  assert.equal(weekOn(c, u(90, now, until + 60_000), true, now), true);
});

test('with no fresh reading it stays as it was', () => {
  const old = now - 60 * 60_000;
  assert.equal(weekOn(c, undefined, true, now), true);
  assert.equal(weekOn(c, undefined, false, now), false);
  assert.equal(weekOn(c, u(80, old), true, now), true);
  assert.equal(weekOn(c, u(86, old), false, now), true, 'a week only fills up');
});

test('the choice and the hold survive a restart; a broken file is no hold', () => {
  const dir = mkdtempSync(join(tmpdir(), 'week-'));
  saveWeek(join(dir, 'w.json'), c);
  assert.deepEqual(loadWeek(join(dir, 'w.json')), c);
  writeFileSync(join(dir, 'w.json'), '{"from":85,"until":1,"keep":[]}');
  assert.equal(loadWeek(join(dir, 'w.json')), undefined);
  const p = { id: 'a', sessionId: 's', cwd: '/x', at: now, until, week: true };
  saveGuard(join(dir, 'g.json'), { readings: [], paused: [p], week: now });
  assert.deepEqual(loadGuard(join(dir, 'g.json')), { readings: [], paused: [p], week: now });
  assert.match(weekManagerLine(c), /only Webshop and notes/);
});

test('the hold ends at the real weekly reset only', () => {
  assert.equal(untilRefused(until, until + 60_000), undefined);
  assert.match(untilRefused(until - 86_400_000, until)!, /resets/);
  assert.match(untilRefused(until, undefined)!, /can't be read/);
});

test('wiring: nothing Tiny HQ sends by itself starts a resting room', () => {
  const main = readFileSync(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  assert.match(main, /if \(!owner && job !== 'hot' && weekWaits\(s\) && !weekPass\.has\(s\.id\)\) return 'later'/);
  const guard = main.slice(main.indexOf('async function fiveHourGuard('), main.indexOf('async function runJobs('));
  assert.match(guard, /!free \|\| rests\(x\)/, 'a resting room is not sent back');
  assert.match(guard, /if \(!p\.week && now - p\.at > 12/, 'a week pause outlives 12 hours');
  assert.match(guard, /stoppable\.filter\(\(x\) => weekStop\.has/, 'a room the owner is watching is never stopped');
  assert.ok(guard.indexOf('await captureWords()') < guard.indexOf('const asked ='), 'the newest line is read before anyone is stopped');
  assert.match(guard, /weekRests\(x\.realCwd\) && !asked\(x\);/, 'a room the owner spoke to does not rest');
  assert.match(guard, /if \(p\.week && weekly && asked\(x\)\) continue/, 'and gets no stale carry on');
  assert.match(guard, /weekPass\.add\(x\.id\);\n.*finally\(\(\) => weekPass\.delete\(x\.id\)\)/, 'one line passes, then the hold stands');
  assert.equal(main.split('weekWaits(').length - 1, 4, 'GitHub news, typing, expired buttons, carry on');
  const jobs = main.slice(main.indexOf('async function runJobs('));
  assert.ok(jobs.includes('if (weekRest) continue') && jobs.indexOf('if (weekRest) continue') < jobs.indexOf('if (overdue(job, now))'));
});
