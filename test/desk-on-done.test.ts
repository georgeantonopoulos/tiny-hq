// A finished job ends with a report on the owner's desk: workers must not leave the owner to ask for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { deskDir, fileReport } from '../src/team/desk.ts';
import { deskMissing, loadJobs, nudgeLine, startJobPrompt, validJob } from '../src/team/jobs.ts';

const CLI = new URL('../src/cli/job.ts', import.meta.url).pathname;

test('job done and job ready are refused without a desk report filed since the job began', () => {
  const data = mkdtempSync(join(tmpdir(), 'desk-done-'));
  const room = mkdtempSync(join(tmpdir(), 'room-'));
  const cli = (...a: string[]) => spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', CLI, ...a], { env: { ...process.env, CM_DATA_DIR: data }, encoding: 'utf8' });
  const old = fileReport(data, 'An older page', '# old', 'Room', Date.now() - 60_000);
  assert.equal(cli('add', 'clip', room, 'Landing clip', '--done', 'clip live').status, 0);
  const bare = cli('done', 'clip');
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /desk update[\s\S]*--desk <report id>/);
  assert.equal(cli('done', 'clip', '--desk', 'nosuch1').status, 2);
  assert.match(cli('done', 'clip', '--desk', old.id).stderr, /filed before job clip started/);
  const notReady = cli('ready', 'clip', 'seen on a phone');
  assert.equal(notReady.status, 2);
  assert.match(notReady.stderr, /ready clip "<proof>" --desk/);
  const r = fileReport(data, 'The clip is live', '# live', 'Room');
  assert.equal(cli('ready', 'clip', 'seen', 'on', 'a', 'phone', '--desk', r.id).status, 0);
  const ready = loadJobs(join(data, 'manager', 'jobs.json'))[0]!;
  assert.equal(ready.deskReport, r.id);
  assert.equal(ready.readyProof, 'seen on a phone', '--desk is not part of the proof');
  assert.equal(cli('done', 'clip').status, 0, 'a ready job already carries its report');
  assert.equal(loadJobs(join(data, 'manager', 'jobs.json'))[0]!.status, 'done');
});

test('every line that tells a room how to finish names the desk report', () => {
  const j = validJob({ id: 'x', room: '/r', title: 't', done: 'd', status: 'active', createdAt: 1, updatedAt: 1 })!;
  for (const line of [nudgeLine(j, '/c/manager/job'), startJobPrompt(j)]) assert.match(line, /desk update[\s\S]*--desk <report id>/);
  assert.equal(deskMissing(j, [{ id: 'a', at: 2 }], 'a', 'job'), undefined);
  assert.equal(validJob({ ...j, deskReport: 'abc123' })!.deskReport, 'abc123');
});

test('a report whose file was deleted does not count as on the desk', () => {
  const data = mkdtempSync(join(tmpdir(), 'desk-gone-'));
  const room = mkdtempSync(join(tmpdir(), 'room-'));
  const cli = (...a: string[]) => spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', CLI, ...a], { env: { ...process.env, CM_DATA_DIR: data }, encoding: 'utf8' });
  assert.equal(cli('add', 'clip', room, 'Landing clip', '--done', 'clip live').status, 0);
  const r = fileReport(data, 'The clip is live', '# live', 'Room');
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  for (const f of walk(deskDir(data))) if (!/index\.json/.test(f)) rmSync(f);
  const res = cli('done', 'clip', '--desk', r.id);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /No report/);
});
