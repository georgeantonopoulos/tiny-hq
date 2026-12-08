import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_MS, parseLsofF, serversToStop, type PsRow, type SessionFile } from '../src/team/idle-servers.ts';

const SHELL = "/bin/zsh -c source /Users/x/.claude/shell-snapshots/snapshot-zsh-1.sh && eval 'safaridriver -p 4723'";
const NOW = 100 * IDLE_MS;
const JOBS = '/Users/x/.claude/jobs';

function world(extra: { ps?: PsRow[]; sessions?: SessionFile[]; listening?: number[]; cwds?: [number, string][] } = {}) {
  const ps: PsRow[] = [
    { pid: 7459, ppid: 900, ageSec: 9 * 86_400, command: 'claude' },
    { pid: 10932, ppid: 7459, ageSec: 9 * 86_400, command: 'npm exec @playwright/mcp@latest' }, // MCP: the session's own
    { pid: 30333, ppid: 7459, ageSec: 9 * 86_400, command: SHELL },
    { pid: 30339, ppid: 30333, ageSec: 9 * 86_400, command: 'safaridriver -p 4723' },
    ...(extra.ps ?? []),
  ];
  const sessions: SessionFile[] = extra.sessions ?? [{ pid: 7459, kind: 'bg', status: 'shell', statusUpdatedAt: NOW - IDLE_MS, name: 'Minecraft Mods', cwd: '/Users/x/Dev/mc/.claude/worktrees/skin' }];
  return serversToStop({ ps, listening: new Set([30339, 10932, ...(extra.listening ?? [])]), cwds: new Map(extra.cwds ?? []), sessions, now: NOW, jobsDir: JOBS });
}

test("a room idle an hour has its background server stopped, never its MCP servers", () => {
  const s = world();
  assert.equal(s.length, 1);
  assert.deepEqual(s[0]!.pids, [30333, 30339]);
  assert.equal(s[0]!.what, 'safaridriver');
  assert.equal(s[0]!.who, 'Minecraft Mods');
});

test('not yet an hour, mid-turn, or the owner\'s own terminal: left alone', () => {
  assert.deepEqual(world({ sessions: [{ pid: 7459, kind: 'bg', status: 'shell', statusUpdatedAt: NOW - IDLE_MS + 1 }] }), []);
  assert.deepEqual(world({ sessions: [{ pid: 7459, kind: 'bg', status: 'busy', statusUpdatedAt: 0 }] }), []);
  assert.deepEqual(world({ sessions: [{ pid: 7459, kind: 'interactive', status: 'shell', statusUpdatedAt: 0 }] }), []);
});

test('a background wait with no port (a loop waiting on a review) is not a server', () => {
  const s = serversToStop({
    ps: [{ pid: 1, ppid: 0, ageSec: 1, command: 'claude' }, { pid: 5, ppid: 1, ageSec: 9e5, command: SHELL.replace('safaridriver -p 4723', 'sleep 600') }],
    listening: new Set(), cwds: new Map(), sessions: [{ pid: 1, kind: 'bg', status: 'shell', statusUpdatedAt: 0 }], now: NOW, jobsDir: JOBS,
  });
  assert.deepEqual(s, []);
});

test("a server orphaned in a finished job's folder is stopped, the whole tree", () => {
  const ps: PsRow[] = [
    { pid: 15145, ppid: 1, ageSec: 29 * 3600, command: 'node /x/pnpm start' },
    { pid: 15165, ppid: 15145, ageSec: 29 * 3600, command: 'next-server (v14.2.35)' },
  ];
  const s = world({ ps, listening: [15165], cwds: [[15145, `${JOBS}/589b09ba/tmp/site`], [15165, `${JOBS}/589b09ba/tmp/site`]] });
  const orphan = s.find((x) => x.pids[0] === 15145)!;
  assert.deepEqual(orphan.pids, [15145, 15165]);
  assert.equal(orphan.what, 'next-server');
  // Its job still running: left alone.
  const alive = world({ ps, listening: [15165], cwds: [[15165, `${JOBS}/589b09ba/tmp/site`]], sessions: [{ pid: 7459, kind: 'bg', status: 'busy', jobId: '589b09ba' }] });
  assert.equal(alive.length, 0);
});

test("The owner's own services and Docker (launchd children outside job and worktree folders) are never touched", () => {
  const ps: PsRow[] = [
    { pid: 62004, ppid: 1, ageSec: 30 * 86_400, command: '/usr/bin/python3 server.py' },
    { pid: 10794, ppid: 1, ageSec: 10 * 86_400, command: 'com.docker.backend' },
  ];
  const s = world({ ps, listening: [62004, 10794], cwds: [[62004, '/Users/x/Dev/lamp-app'], [10794, '/']] });
  assert.ok(!s.some((x) => x.pids.includes(62004) || x.pids.includes(10794)));
});

test('an orphan in a worktree is stopped only when no live session works there, and only after an hour', () => {
  const ps: PsRow[] = [{ pid: 800, ppid: 1, ageSec: 2 * 3600, command: 'vite' }];
  const cwds: [number, string][] = [[800, '/Users/x/Dev/app/.claude/worktrees/feat/web']];
  assert.equal(world({ ps, listening: [800], cwds, sessions: [] }).length, 1);
  assert.equal(world({ ps, listening: [800], cwds, sessions: [{ pid: 7459, kind: 'bg', status: 'busy', cwd: '/Users/x/Dev/app/.claude/worktrees/feat' }] }).length, 0);
  assert.equal(world({ ps: [{ ...ps[0]!, ageSec: 1800 }], listening: [800], cwds, sessions: [] }).length, 0);
});

test('lsof -F output parses', () => {
  const m = parseLsofF('p15165\nf12\nn*:3000\np30341\nfcwd\nn/Users/x\n');
  assert.deepEqual([...m], [[15165, '*:3000'], [30341, '/Users/x']]);
});
