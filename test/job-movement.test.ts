// Two nudges in a row that moved nothing: Tiny HQ stops nudging the job and tells your manager,
// once. Movement is looked for across
// every branch and worktree of the room's repo, the job, its brief and the room's buttons; when it
// can't be read, it counts as movement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decide, GAP_MS, nudged, QUIET_MS, STILL_NUDGES, stuckWhy, validJob, type Job } from '../src/team/jobs.ts';
import { gitPart, movementPrint } from '../src/team/job-movement.ts';

const now = new Date(2026, 10, 22, 11, 0).getTime();
const quietAt = (t: number) => ({ status: 'idle', state: 'done', lastActive: t - QUIET_MS - 1, viewed: false });
const base: Job = validJob({ id: 'stuck-one', room: '/Users/g/Dev/App', title: 'Ship it', done: 'Shipped', status: 'active', createdAt: 1, updatedAt: 1 })!;

test(`${STILL_NUDGES} nudges in a row that moved nothing: stuck, said once, nudges stop`, () => {
  let j = base;
  let t = now;
  assert.equal(decide(j, quietAt(t), t, false, 'P'), 'nudge'); // first nudge: nothing to compare with
  j = nudged(j, 'nudge', t, 'P');
  t += GAP_MS + 1;
  assert.equal(decide(j, quietAt(t), t, false, 'P'), 'nudge'); // the first moved nothing: one more
  j = nudged(j, 'nudge', t, 'P');
  t += GAP_MS + 1;
  assert.equal(decide(j, quietAt(t), t, false, 'P'), 'stuck'); // the second moved nothing either
  assert.match(stuckWhy(j, 'P'), /moved nothing/);
  j = nudged(j, 'stuck', t, 'P');
  t += GAP_MS + 1;
  assert.equal(decide(j, quietAt(t), t, false, 'P'), 'none'); // said once, and no more nudges
  // validJob keeps what the rule needs across a reload.
  const back = validJob(JSON.parse(JSON.stringify(j)))!;
  assert.equal(back.nudgePrint, 'P');
  assert.equal(back.stillNudges, 1);
});

test('any movement starts the count again; an unreadable fingerprint counts as movement', () => {
  let j = nudged(base, 'nudge', now, 'P');
  let t = now + GAP_MS + 1;
  assert.equal(decide(j, quietAt(t), t, false, 'Q'), 'nudge');
  j = nudged(j, 'nudge', t, 'Q');
  assert.equal(j.stillNudges, undefined);
  t += GAP_MS + 1;
  assert.equal(decide(j, quietAt(t), t, false, 'Q'), 'nudge');
  j = nudged(j, 'nudge', t, 'Q');
  t += GAP_MS + 1;
  assert.equal(decide(j, quietAt(t), t, false, undefined), 'nudge'); // unsure: treat as moved
  j = nudged(j, 'nudge', t, undefined);
  assert.equal(j.nudgePrint, undefined);
  assert.equal(j.stillNudges, undefined);
});

test('the fingerprint changes with the job, its brief and its buttons', () => {
  const p = (job: Job, brief = 'b1', asks: string[] = []) => movementPrint(job, { git: 'g', brief, asks });
  const p0 = p(base);
  assert.equal(p(base), p0);
  assert.equal(p({ ...base, lastNudge: 5, nudgesToday: 3, nudgeDay: 'x' }), p0, "Tiny HQ's own bookkeeping isn't movement");
  assert.notEqual(p({ ...base, updatedAt: 2 }), p0);
  assert.notEqual(p({ ...base, status: 'waiting', waitingFor: 'x' }), p0);
  assert.notEqual(p({ ...base, holdFor: 'review', holdUntil: 9 }), p0);
  assert.notEqual(p({ ...base, owed: [{ what: 'pictures', at: 3 }] }), p0);
  assert.notEqual(p({ ...base, owed: [{ what: 'pictures', at: 3, delivered: 4 }] }), p({ ...base, owed: [{ what: 'pictures', at: 3 }] }));
  assert.notEqual(p(base, 'b2'), p0, 'a job note (brief changed)');
  assert.notEqual(p(base, 'b1', ['ask1']), p0, 'a button opened');
  assert.equal(movementPrint(base, { git: undefined, brief: '', asks: [] }), undefined);
});

test('git: a commit on another branch, in another worktree, or an edit to an already-changed file all count', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cm-move-'));
  const repo = join(dir, 'repo');
  const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { stdio: 'pipe' });
  execFileSync('git', ['init', '-q', repo]);
  g(repo, 'config', 'user.email', 'a@b');
  g(repo, 'config', 'user.name', 'a');
  writeFileSync(join(repo, 'f.txt'), '1');
  g(repo, 'add', '.');
  g(repo, 'commit', '-qm', 'one');
  const s0 = await gitPart(repo);
  assert.ok(s0);
  assert.equal(await gitPart(repo), s0, 'nothing moved: same fingerprint');
  // A worktree on its own branch, with a commit there.
  const wt = join(dir, 'wt');
  g(repo, 'worktree', 'add', '-q', '-b', 'side', wt);
  const s1 = await gitPart(repo);
  assert.notEqual(s1, s0);
  writeFileSync(join(wt, 'g.txt'), 'x');
  const s2 = await gitPart(repo);
  assert.notEqual(s2, s1, 'an untracked file in the worktree');
  g(wt, 'add', '.');
  g(wt, 'commit', '-qm', 'two');
  const s3 = await gitPart(repo);
  assert.notEqual(s3, s2, 'a commit on the side branch');
  // An already-changed file edited again.
  writeFileSync(join(repo, 'f.txt'), '2');
  const s4 = await gitPart(repo);
  await new Promise((r) => setTimeout(r, 20));
  writeFileSync(join(repo, 'f.txt'), '3');
  assert.notEqual(await gitPart(repo), s4);
  assert.equal(await gitPart(join(dir, 'not-a-repo')), undefined);
});

test('Tiny HQ uses the rule: runJobs fingerprints before a nudge and passes it to decide and nudged', () => {
  const main = readFileSync(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  const run = main.slice(main.indexOf('async function runJobs'), main.indexOf('function writeManagerAddress'));
  assert.match(run, /movementPrint\(job, \{ git: await gitPart\(job\.room\)/);
  assert.match(run, /decide\(job, room, now, riding\.has\(job\.id\), print\)/);
  assert.match(run, /nudged\(j, d, now, print\)/);
  assert.match(run, /is stuck in \$\{name\}\] \$\{stuckWhy\(job, print\)/);
});
