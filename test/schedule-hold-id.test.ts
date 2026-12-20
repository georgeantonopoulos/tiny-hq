// `hold-` ids belong to the watches that held jobs make; a hand-added task can't take one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { holdWatch, isHoldWatch, loadSchedule, schedulePath, validTask } from '../src/team/schedule.ts';

const CLI = new URL('../src/cli/schedule.ts', import.meta.url).pathname;

test('schedule add refuses ids that start with hold-', () => {
  const data = mkdtempSync(join(tmpdir(), 'sched-hold-'));
  const run = (...a: string[]) => spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', CLI, ...a], { env: { ...process.env, CM_DATA_DIR: data }, encoding: 'utf8' });
  const bad = run('add', 'hold-reminder', 'Reminder', '--daily', '09:00', '--', 'say hi');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /hold-/);
  const ok = run('add', 'morning-reminder', 'Reminder', '--daily', '09:00', '--', 'say hi');
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(loadSchedule(schedulePath(join(data, 'manager'))).map((t) => t.id), ['morning-reminder']);
});

test('only a task made by a held job counts as a hold watch, whatever its id', () => {
  assert.ok(isHoldWatch(holdWatch('trip', 'Trip', 'an email', Date.now() + 3_600_000, 'job')));
  const mine = validTask({ id: 'hold-reminder', title: 'Reminder', when: { daily: '09:00' }, prompt: 'say hi', createdBy: 'Manager' })!;
  assert.ok(!isHoldWatch(mine));
});
