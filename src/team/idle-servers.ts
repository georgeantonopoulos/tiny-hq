// Servers left running by finished work are stopped after an hour idle. Left alone, a browser test
// driver can run for days after its test, and a website test server for a day after its session ends.
//
// Plain code on the runaway tick, no tokens. A server is a background program tree with a listening
// TCP port. Two cases are stopped:
//   - A room's background session (never the owner's own terminal) whose turn has been over for
//     IDLE_MS, with only background shells keeping it "busy" (its own file says "shell"): each of
//     those shells whose tree holds a server is stopped. A background wait with no port (a loop
//     waiting on a review) is left alone.
//   - A server orphaned by a session that has gone (parent is launchd), running at least IDLE_MS,
//     whose folder is a job's temp folder or a worktree that no live session works in. Anything
//     else with launchd as parent (the owner's own services, Docker) is never touched.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const IDLE_MS = 60 * 60_000;

export interface PsRow { pid: number; ppid: number; ageSec: number; command: string }
export interface SessionFile { pid: number; kind?: string; status?: string; statusUpdatedAt?: number; cwd?: string; jobId?: string; name?: string }
export interface Stop { pids: number[]; what: string; who: string; why: string }

// The shell Claude Code runs a Bash command in sources its shell snapshot first.
const isClaudeShell = (command: string) => command.includes('/.claude/shell-snapshots/');

function tree(root: number, kids: Map<number, number[]>): number[] {
  const out: number[] = [];
  const walk = (p: number) => { out.push(p); for (const c of kids.get(p) ?? []) walk(c); };
  walk(root);
  return out;
}

// The program a person would name: the first listening process's program, else the root's.
const label = (pids: number[], rows: Map<number, PsRow>, listening: Set<number>) => {
  const p = pids.find((x) => listening.has(x)) ?? pids[0]!;
  return (rows.get(p)?.command ?? '').trim().split(/\s+/)[0]!.split('/').pop() || `pid ${p}`;
};

export function serversToStop(o: { ps: PsRow[]; listening: Set<number>; cwds: Map<number, string>; sessions: SessionFile[]; now: number; jobsDir: string }): Stop[] {
  const rows = new Map(o.ps.map((r) => [r.pid, r]));
  const kids = new Map<number, number[]>();
  for (const r of o.ps) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r.pid]);
  const live = o.sessions.filter((s) => rows.has(s.pid));
  const stops: Stop[] = [];

  for (const s of live) {
    if (s.kind !== 'bg' || s.status !== 'shell' || s.statusUpdatedAt === undefined || o.now - s.statusUpdatedAt < IDLE_MS) continue;
    for (const c of kids.get(s.pid) ?? []) {
      if (!isClaudeShell(rows.get(c)!.command)) continue; // MCP servers and the like are the session's own
      const pids = tree(c, kids);
      if (!pids.some((p) => o.listening.has(p))) continue;
      stops.push({ pids, what: label(pids, rows, o.listening), who: s.name ?? s.jobId ?? `session ${s.pid}`, why: `its room had been idle over ${Math.round((o.now - s.statusUpdatedAt) / 3_600_000)} h` });
    }
  }

  const jobsDir = o.jobsDir.endsWith('/') ? o.jobsDir : o.jobsDir + '/';
  for (const r of o.ps) {
    if (r.ppid !== 1 || r.ageSec * 1000 < IDLE_MS) continue;
    const pids = tree(r.pid, kids);
    if (!pids.some((p) => o.listening.has(p))) continue;
    const cwd = pids.map((p) => o.cwds.get(p)).find(Boolean);
    if (!cwd) continue;
    let who: string | undefined;
    if (cwd.startsWith(jobsDir)) {
      const job = cwd.slice(jobsDir.length).split('/')[0]!;
      if (live.some((s) => s.jobId === job)) continue;
      who = `finished job ${job}`;
    } else {
      const m = /^(.*\/\.claude\/worktrees\/[^/]+)/.exec(cwd);
      if (!m) continue;
      const wt = m[1]!;
      if (live.some((s) => s.cwd && (s.cwd === wt || s.cwd.startsWith(wt + '/')))) continue;
      who = `a closed session in ${wt}`;
    }
    stops.push({ pids, what: label(pids, rows, o.listening), who, why: `left behind ${Math.round(r.ageSec / 3600)} h ago` });
  }
  return stops;
}

export const stopLine = (s: Stop) => `Tiny HQ stopped ${s.what} (pid ${s.pids[0]}), a server left running by ${s.who}: ${s.why}.`;

// --- the Mac side ---

const run = promisify(execFile);
const out = async (cmd: string, args: string[]) => {
  try {
    return (await run(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 20_000 })).stdout;
  } catch (e) {
    return (e as { stdout?: string }).stdout ?? ''; // lsof exits 1 when some pid has nothing to show
  }
};

export async function psRows(): Promise<PsRow[]> {
  const rows: PsRow[] = [];
  for (const line of (await out('ps', ['-Ao', 'pid=,ppid=,etime=,command='])).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!m) continue;
    const [days, rest] = m[3]!.includes('-') ? m[3]!.split('-') : ['0', m[3]!];
    const ageSec = Number(days) * 86_400 + rest!.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), ageSec, command: m[4]! });
  }
  return rows;
}

// lsof -F output: "p<pid>" starts a process, "n<name>" follows.
export function parseLsofF(text: string): Map<number, string> {
  const m = new Map<number, string>();
  let pid = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid && !m.has(pid)) m.set(pid, line.slice(1));
  }
  return m;
}

export async function listeningPids(): Promise<Set<number>> {
  return new Set(parseLsofF(await out('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'])).keys());
}

export async function cwdsOf(pids: number[]): Promise<Map<number, string>> {
  if (!pids.length) return new Map();
  return parseLsofF(await out('lsof', ['-a', '-d', 'cwd', '-p', pids.join(','), '-Fpn']));
}

export function sessionFiles(dir = join(homedir(), '.claude', 'sessions')): SessionFile[] {
  const list: SessionFile[] = [];
  let names: string[] = [];
  try { names = readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return list; }
  for (const n of names) {
    try {
      const o = JSON.parse(readFileSync(join(dir, n), 'utf8')) as SessionFile;
      if (typeof o.pid === 'number') list.push(o);
    } catch { /* half-written: next tick */ }
  }
  return list;
}

// Everything the rule needs from the Mac, then the rule. The cwd lookup is only for orphaned servers.
export async function findIdleServers(now = Date.now(), jobsDir = join(homedir(), '.claude', 'jobs')): Promise<Stop[]> {
  const [ps, listening] = await Promise.all([psRows(), listeningPids()]);
  if (!ps.length) return [];
  const kids = new Map<number, number[]>();
  for (const r of ps) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r.pid]);
  const orphanTrees = ps.filter((r) => r.ppid === 1 && r.ageSec * 1000 >= IDLE_MS).map((r) => tree(r.pid, kids)).filter((t) => t.some((p) => listening.has(p)));
  const cwds = await cwdsOf(orphanTrees.flat());
  return serversToStop({ ps, listening, cwds, sessions: sessionFiles(), now, jobsDir });
}

// Deepest first, so a parent like npm doesn't restart its child.
export function stopTree(pids: number[]): boolean {
  let any = false;
  for (const p of [...pids].reverse()) {
    try { process.kill(p, 'SIGTERM'); any = true; } catch { /* already gone */ }
  }
  return any;
}
