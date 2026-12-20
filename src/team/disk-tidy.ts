// Disk tidy (an extra, off unless the owner switches it on: extras.diskTidy in ~/.tiny-hq/config.json).
// Build output piles up fast across many projects. A plain check on the office tick, no Claude
// session and no tokens: when free space drops under LOW_GB, idle rebuildable build folders are
// removed, oldest first, until free space is back over ENOUGH_GB.
//
// What counts as rebuildable build output (one declaration, KINDS below):
//   - Rust `target/` (has CACHEDIR.TAG and a debug/ or release/ folder)
//   - Next.js `.next/` (has BUILD_ID or cache/)
//   - Xcode `DerivedData/` inside a project
//   - CMake build folders (`build/` with CMakeCache.txt)
// node_modules, dist, virtualenvs and caches outside these are never touched: they are cheap, or
// may be shipped, or need the owner's say.
//
// Where it looks: the projects in the owner's project folders (projectRoots) and extra projects,
// plus Claude Code background jobs' temp folders.
//
// Safety: inside a git repo the folder must be git-ignored with no tracked files. Nothing is
// touched while it was written to in the last IDLE_DAYS, while a busy session or any open terminal
// session works anywhere in the same project (a build may point at another worktree's target), or,
// for a background job's temp folder, while that job is still working.

import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, statfsSync, writeFileSync, lstatSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { sampleIfDue, whatGrew } from './disk-growth.ts';

const GB = 1024 ** 3;
export const LOW_GB = 30; // start clearing (and telling the owner and your manager) under this much free space
export const ENOUGH_GB = 80; // stop once this much is free again
export const IDLE_DAYS = 2; // untouched for this long before it counts as idle
// Disk nearly full (free space can fall from 15 GB to 2 GB in a day while a huge build written the
// day before stays, "used in the last 2 days"): under CRITICAL_GB a build untouched for
// CRITICAL_IDLE_HOURS may go too. A busy session in the project still holds it.
export const CRITICAL_GB = 10;
export const CRITICAL_IDLE_HOURS = 6;
// Tell the owner and your manager at most once a day while still short: most warnings
// were nothing Tiny HQ could clear, so repeating them all day is noise...
export const TELL_EVERY_MS = 24 * 60 * 60_000;
// ...unless free space is under URGENT_GB: crossing it, or each further TELL_DROP_GB fall under it,
// is told at once. Exports and builds can eat tens of GB in an hour.
export const URGENT_GB = 50;
export const TELL_DROP_GB = 10;
// Free space hovering at LOW_GB crosses it back and forth, and every dip would be told as news. A
// drop counts as news again only once space has been back over RESET_GB.
export const RESET_GB = LOW_GB + 10;
/** Whether free space is far enough back over the line that the next drop is news again. */
export function backOver(free: number): boolean {
  return free >= RESET_GB * GB;
}
/** Whether to tell again while still short: once a day, or at once under URGENT_GB (on crossing it, then after each further TELL_DROP_GB fall). */
export function dueToTell(now: number, free: number, lastTold: number, lastToldFree: number): boolean {
  if (now - lastTold >= TELL_EVERY_MS) return true;
  if (free >= URGENT_GB * GB) return false;
  return lastToldFree >= URGENT_GB * GB || free <= lastToldFree - TELL_DROP_GB * GB;
}
export const EVERY_MS = 60 * 60_000; // look at most once an hour while space is low

const DAY = 24 * 60 * 60_000;

export type Kind = 'rust' | 'next' | 'xcode' | 'cmake';
interface KindRule { name: string; is(dir: string, entries: string[]): boolean }
export const KINDS: Record<Kind, KindRule> = {
  rust: { name: 'target', is: (_d, e) => e.includes('CACHEDIR.TAG') && (e.includes('debug') || e.includes('release')) },
  next: { name: '.next', is: (_d, e) => e.includes('BUILD_ID') || e.includes('cache') },
  xcode: { name: 'DerivedData', is: () => true },
  cmake: { name: 'build', is: (_d, e) => e.includes('CMakeCache.txt') },
};
const NAMES = new Set(Object.values(KINDS).map((k) => k.name));
// Never walked into: source control, dependencies, environments.
const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.Trash']);

export interface Candidate {
  path: string;
  kind: Kind;
  project: string; // ~/Dev/<name>, or the job folder for a background job's temp folder
  newest: number; // newest change seen in its top two levels (ms)
  bytes?: number;
  keep?: string; // why it stays, if it does
}

export function kindOf(dir: string, entries: string[]): Kind | undefined {
  const name = basename(dir);
  for (const [kind, rule] of Object.entries(KINDS) as [Kind, KindRule][]) {
    if (rule.name === name && rule.is(dir, entries)) return kind;
  }
  return undefined;
}

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};
const mtime = (p: string): number => {
  try {
    return lstatSync(p).mtimeMs;
  } catch {
    return 0;
  }
};

/** Newest change in a folder's top two levels: cheap, and a running build always touches them. */
export function newestIn(dir: string): number {
  let newest = mtime(dir);
  for (const a of list(dir)) {
    const p = join(dir, a);
    newest = Math.max(newest, mtime(p));
    try {
      if (statSync(p).isDirectory()) for (const b of list(p)) newest = Math.max(newest, mtime(join(p, b)));
    } catch {
      /* gone meanwhile */
    }
  }
  return newest;
}

/** Build folders under `root`, at most `depth` levels down, without walking into them. */
export function findBuilds(root: string, project: string, depth: number, out: Candidate[] = []): Candidate[] {
  if (depth < 0) return out;
  for (const e of list(root)) {
    if (SKIP.has(e)) continue;
    const p = join(root, e);
    let st;
    try {
      st = lstatSync(p);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    if (NAMES.has(e)) {
      const kind = kindOf(p, list(p));
      if (kind) {
        out.push({ path: p, kind, project, newest: newestIn(p) });
        continue;
      }
    }
    findBuilds(p, project, depth - 1, out);
  }
  return out;
}

const git = (cwd: string, args: string[]): string | undefined => {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 });
  } catch {
    return undefined;
  }
};

// Inside a repo when any folder above has a .git (folder, or file for a worktree). Found on disk,
// not asked of git, so a git error (a timeout, "dubious ownership", git missing) can't make a repo
// look like a plain folder.
export function inRepo(dir: string): boolean {
  for (let d = dirname(dir); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return true;
    if (d === dirname(d)) return false;
  }
}

/** Inside a git repo: only an ignored folder with nothing tracked in it. Outside one: fine. Any git error keeps it. */
export function gitAllows(dir: string): string | undefined {
  const parent = dirname(dir);
  if (!inRepo(dir)) return undefined;
  if (git(parent, ['check-ignore', '-q', basename(dir)]) === undefined) return 'not git-ignored';
  if ((git(parent, ['ls-files', '--', basename(dir)]) ?? 'x').trim()) return 'has tracked files';
  return undefined;
}

function jobWorking(jobDir: string): boolean {
  try {
    const s = JSON.parse(readFileSync(join(jobDir, 'state.json'), 'utf8')) as { state?: string };
    return s.state === 'working' || s.state === 'blocked';
  } catch {
    return false;
  }
}

/** The projects the office looks in: each folder inside a project folder, and each extra project. */
export function projectsIn(roots: string[], extra: string[] = []): string[] {
  const out = new Set<string>();
  const isDir = (p: string) => {
    try {
      return lstatSync(p).isDirectory();
    } catch {
      return false;
    }
  };
  for (const root of roots) for (const p of list(root)) if (!SKIP.has(p) && isDir(join(root, p))) out.add(join(root, p));
  for (const p of extra) if (isDir(p) && ![...out].some((o) => p === o || p.startsWith(`${o}/`))) out.add(p);
  return [...out];
}

/** Every build folder the office looks at: the owner's projects, and background jobs' temp folders. */
export function allBuilds(projects: string[], home = homedir()): Candidate[] {
  const out: Candidate[] = [];
  for (const project of projects) findBuilds(project, project, 6, out);
  return jobBuilds(home, out);
}

/** Build folders in Claude Code background jobs' temp folders. */
export function jobBuilds(home = homedir(), out: Candidate[] = []): Candidate[] {
  const jobs = join(home, '.claude', 'jobs');
  for (const j of list(jobs)) {
    const tmp = join(jobs, j, 'tmp');
    try {
      if (lstatSync(tmp).isDirectory()) findBuilds(tmp, join(jobs, j), 3, out); // never a link out of the job folder
    } catch {
      /* no temp folder */
    }
  }
  return out;
}

const idleLabel = (ms: number): string => (ms % DAY === 0 ? `${ms / DAY} days` : `${Math.round(ms / 3_600_000)} hours`);
/** How long a build must sit untouched before it may go, given the free space now. */
export const idleFor = (freeBytes: number): number => (freeBytes < CRITICAL_GB * GB ? CRITICAL_IDLE_HOURS * 3_600_000 : IDLE_DAYS * DAY);

/** Why a build folder must stay, or undefined when it may go. `busy` = folders busy sessions work in. */
export function keepReason(c: Candidate, busy: string[], now: number, idleMs = IDLE_DAYS * DAY): string | undefined {
  if (now - c.newest < idleMs) return `used in the last ${idleLabel(idleMs)}`;
  if (busy.some((b) => b === c.project || b.startsWith(`${c.project}/`))) return 'a session is busy in this project';
  if (c.project.includes('/.claude/jobs/') && jobWorking(c.project)) return 'its background job is still working';
  return gitAllows(c.path);
}

/** Which idle folders to clear, oldest first, until enough is free. */
export function pickToClear(cands: Candidate[], freeBytes: number, enough = ENOUGH_GB * GB): Candidate[] {
  const pick: Candidate[] = [];
  let free = freeBytes;
  for (const c of [...cands].filter((x) => !x.keep).sort((a, b) => a.newest - b.newest)) {
    if (free >= enough) break;
    pick.push(c);
    free += c.bytes ?? 0;
  }
  return pick;
}

export function freeBytes(path = '/'): number {
  const s = statfsSync(path);
  return s.bavail * s.bsize;
}

export function sizeOf(dir: string): number {
  try {
    return Number(execFileSync('du', ['-sk', dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 600_000 }).split('\t')[0]) * 1024;
  } catch {
    return 0;
  }
}

/** Same as sizeOf without holding up the office while du walks a big folder. */
export function sizeOfLater(dir: string): Promise<number> {
  return new Promise((ok) => execFile('du', ['-sk', dir], { timeout: 600_000 }, (err, out) => ok(err ? 0 : Number(String(out).split('\t')[0]) * 1024)));
}

/** Removes a folder without holding up the office (rm runs on its own). */
export function remove(dir: string): Promise<boolean> {
  return new Promise((ok) => {
    const p = spawn('rm', ['-rf', '--', dir], { stdio: 'ignore' });
    p.on('exit', (code) => ok(code === 0));
    p.on('error', () => ok(false));
  });
}

export const gb = (b: number): string => `${(b / GB).toFixed(1)} GB`;

export interface TidyLog { at: number; freeBefore: number; freeAfter: number; cleared: { path: string; bytes: number }[] }
export const tidyLogPath = (dataDir: string) => join(dataDir, 'disk-tidy.json');
export function loadTidyLog(path: string): TidyLog[] {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as TidyLog[];
  } catch {
    return [];
  }
}
export function addTidyLog(path: string, entry: TidyLog): void {
  writeFileSync(path, `${JSON.stringify([...loadTidyLog(path), entry].slice(-50), null, 2)}\n`);
}

/** Measures every candidate and marks the ones that must stay. */
export function survey(projects: string[], busy: string[], now = Date.now(), home = homedir(), measureKept = false): Candidate[] {
  return allBuilds(projects, home).map((c) => {
    const keep = keepReason(c, busy, now);
    return { ...c, keep, bytes: keep && !measureKept ? undefined : sizeOf(c.path) };
  });
}

/** Clears the picked folders, looking again at each one just before it goes (measuring and earlier
 * removals take time, and a build may have started meanwhile); returns what went. */
export async function clear(pick: Candidate[], busyNow: () => Promise<string[]> = busyFolders, idleMs = IDLE_DAYS * DAY): Promise<{ path: string; bytes: number }[]> {
  const done: { path: string; bytes: number }[] = [];
  for (const c of pick) {
    if (keepReason({ ...c, newest: newestIn(c.path) }, await busyNow(), Date.now(), idleMs)) continue;
    if (await remove(c.path)) done.push({ path: c.path, bytes: c.bytes ?? 0 });
  }
  return done;
}

/** Folders where a session is busy now, plus every open terminal session of the owner's (their own
 * builds aren't reported as busy, so any open one holds its project). */
// A session that left a dev server running counts too: it may be serving that build. If either
// list can't be read, this throws, so nothing is cleared without knowing who is working where.
export async function busyFolders(): Promise<string[]> {
  const { allSessions, interactiveSessions } = await import('../terminal/sessions.ts');
  const [bg, mine] = await Promise.all([allSessions(), interactiveSessions()]);
  return [...bg.filter((s) => s.status === 'busy' || s.servers).map((s) => s.realCwd), ...mine.map((s) => s.realCwd ?? '')].filter(Boolean);
}

/** What the manager hears when the tidy can't get free space back over LOW_GB. */
export function shortText(free: number, kept: Candidate[], grew = ''): string {
  const big = kept
    .filter((c) => (c.bytes ?? 0) >= GB)
    .sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0))
    .slice(0, 3)
    .map((c) => `${gb(c.bytes ?? 0)} ${c.path.replace(homedir(), '~')} (${c.keep})`);
  return `Disk low: ${gb(free)} free (the office wants ${LOW_GB} GB) and it can't clear more on its own.${grew ? ` ${grew}` : ''}${big.length ? ` Biggest builds it kept (as du counts them; clones free less): ${big.join('; ')}.` : ''}${grew ? '' : ' Something else is filling it; look before it hits zero.'}`;
}

let lastLook = 0;
let lastTold = 0;
let lastToldFree = Infinity;
let running = false;
const breathe = () => new Promise<void>((ok) => setImmediate(ok));
/** The office tick: nothing at all unless free space is under LOW_GB, then at most once an hour. */
// `tell` runs (at most every TELL_EVERY_MS) when free space is still under LOW_GB afterwards: a run
// that found nothing to clear used to write only to the log, and the disk could fill unnoticed.
export async function tidyDiskIfLow(dataDir: string, projects: string[], now = Date.now(), tell: (text: string) => unknown = () => undefined): Promise<TidyLog | undefined> {
  const before = freeBytes();
  void sampleIfDue(dataDir, before, now).catch((e) => console.log(`disk sizes: ${e}`)); // daily, whatever the free space
  if (before >= LOW_GB * GB) {
    if (backOver(before)) {
      lastTold = 0; // well back over the line: the next drop is news again
      lastToldFree = Infinity;
    }
    return undefined;
  }
  if (lastTold && before < URGENT_GB * GB && (lastToldFree >= URGENT_GB * GB || before <= lastToldFree - TELL_DROP_GB * GB)) lastLook = 0; // falling fast: look now, not in an hour
  if (now - lastLook < EVERY_MS) return undefined;
  if (running) return undefined; // the last run is still measuring or clearing
  lastLook = now;
  running = true;
  try {
    // A project at a time, letting the office's other work run in between.
    const cands: Candidate[] = [];
    for (const p of projects) {
      findBuilds(p, p, 6, cands);
      await breathe();
    }
    jobBuilds(homedir(), cands);
    const busy = await busyFolders();
    const idleMs = idleFor(before);
    for (const c of cands) {
      c.keep = keepReason(c, busy, now, idleMs);
      await breathe();
    }
    for (const c of cands) if (!c.keep) c.bytes = await sizeOfLater(c.path);
    const pick = pickToClear(cands, before);
    let entry: TidyLog | undefined;
    if (!pick.length) console.log(`disk: ${gb(before)} free and nothing idle to clear`);
    else entry = finish(dataDir, now, before, await clear(pick, busyFolders, idleMs));
    const after = entry?.freeAfter ?? before;
    if (after < LOW_GB * GB && dueToTell(now, after, lastTold, lastToldFree)) {
      lastTold = now;
      lastToldFree = after;
      const kept = cands.filter((c) => c.keep);
      for (const c of kept) if ((c.bytes ?? 0) === 0) c.bytes = await sizeOfLater(c.path);
      await tell(shortText(after, kept, await whatGrew(dataDir, after, now).catch(() => '')));
    }
    return entry;
  } finally {
    running = false;
  }
}

function finish(dataDir: string, now: number, before: number, cleared: { path: string; bytes: number }[]): TidyLog {
  const entry = { at: now, freeBefore: before, freeAfter: freeBytes(), cleared };
  addTidyLog(tidyLogPath(dataDir), entry);
  console.log(`disk: cleared ${cleared.length} idle build folders, ${gb(before)} → ${gb(entry.freeAfter)} free (${gb(entry.freeAfter - before)} actually freed)`);
  return entry;
}
