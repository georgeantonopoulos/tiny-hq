// Runaway programs. A simulator a room boots and forgets can keep a web page at a full CPU core
// for days after the room went quiet, and the Mac runs hot. A plain check on the office tick,
// no tokens:
//
//   - A booted iOS/watchOS/tvOS simulator is shut down SIM_MAX_MS after the office first saw it
//     booted, unless the owner is using it right now (Simulator or Xcode in front and the Mac
//     touched in the last few minutes). A room that still needs it boots it again
//     (`xcrun simctl boot`).
//   - Any other program averaging HOG_SHARE of a core or more over the last HOG_WINDOW_MS is
//     reported once (the manager puts it to the owner on a button). The office never kills those
//     itself: it may be the owner's own render or a build they want.
//
// macOS's own processes (/System, /usr/libexec, /usr/sbin, /sbin, /Library/Apple) are left out: they are the OS.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SIM_MAX_MS = 3 * 60 * 60_000;
export const OWNER_USING_MS = 5 * 60_000;
export const HOG_SHARE = 0.8;
export const HOG_WINDOW_MS = 60 * 60_000;
export const EVERY_MS = 5 * 60_000;

export interface Proc { pid: number; cpuSec: number; ageSec: number; command: string }
export interface Sample { at: number; cpuSec: number }
export interface RunawayState {
  sims: Record<string, number>; // booted simulator udid -> when the office first saw it booted
  told: number[]; // pids already reported
  asked: number[]; // pids whose room was already asked
}

export const statePath = (dataDir: string) => join(dataDir, 'runaway.json');

export function loadState(dataDir: string): RunawayState {
  try {
    const s = JSON.parse(readFileSync(statePath(dataDir), 'utf8')) as Partial<RunawayState>;
    return { sims: s.sims ?? {}, told: s.told ?? [], asked: s.asked ?? [] };
  } catch {
    return { sims: {}, told: [], asked: [] };
  }
}

export function saveState(dataDir: string, s: RunawayState): void {
  const p = statePath(dataDir);
  writeFileSync(p + '.tmp', JSON.stringify(s));
  renameSync(p + '.tmp', p);
}

// ps cputime is "M:SS.ss" or "MMM:SS.ss" (minutes can pass 60), sometimes "H:MM:SS"; etime is "[[DD-]HH:]MM:SS".
export function seconds(t: string): number {
  const [days, rest] = t.includes('-') ? t.split('-') : ['0', t];
  const parts = rest!.split(':').map(Number);
  let s = 0;
  for (const p of parts) s = s * 60 + p;
  return Number(days) * 86_400 + s;
}

export function parsePs(out: string): Proc[] {
  const procs: Proc[] = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(line);
    if (m) procs.push({ pid: Number(m[1]), cpuSec: seconds(m[2]!), ageSec: seconds(m[3]!), command: m[4]!.trim() });
  }
  return procs;
}

// macOS's own programs: its folders, and kernel processes ps shows in brackets. Bare names (node,
// npm, python3, claude) are what rooms start, so they count.
const SYSTEM = /^(\/(System|usr\/libexec|usr\/sbin|sbin|Library\/Apple)\/|\()/;
export const isSystem = (command: string) => SYSTEM.test(command);
export const isSimulator = (command: string) => command.includes('/CoreSimulator/') || command.includes('SimulatorRuntime');

// A program's name as the owner would say it: the app bundle, else the file name.
export function nameOf(command: string): string {
  const apps = [...command.matchAll(/([^/]+)\.app(?:x)?\//g)].map((m) => m[1]!);
  if (apps.length) return apps[0] === apps[apps.length - 1] ? apps[0]! : `${apps[0]} (${apps[apps.length - 1]})`;
  return command.split(' ')[0]!.split('/').pop()!;
}

// Programs that averaged at least HOG_SHARE of a core over a full window, not yet reported.
// `samples` keeps each pid's oldest sample still inside the window plus the newest, so the average
// covers a whole window; a pid that went away is forgotten.
export function findHogs(procs: Proc[], samples: Map<number, Sample[]>, told: Set<number>, now: number, window = HOG_WINDOW_MS): { proc: Proc; share: number }[] {
  const hogs: { proc: Proc; share: number }[] = [];
  const alive = new Set<number>();
  for (const p of procs) {
    if (isSystem(p.command) || isSimulator(p.command)) continue;
    alive.add(p.pid);
    const list = samples.get(p.pid) ?? [];
    if (list.length && list[list.length - 1]!.cpuSec > p.cpuSec) list.length = 0; // pid reused
    list.push({ at: now, cpuSec: p.cpuSec });
    while (list.length > 2 && now - list[1]!.at >= window) list.shift();
    samples.set(p.pid, list);
    const first = list[0]!;
    const span = (now - first.at) / 1000;
    if (span * 1000 < window || told.has(p.pid)) continue;
    const share = (p.cpuSec - first.cpuSec) / span;
    if (share >= HOG_SHARE) hogs.push({ proc: p, share });
  }
  for (const pid of samples.keys()) if (!alive.has(pid)) samples.delete(pid);
  return hogs;
}

// Simulators to shut down now; `sims` is updated in place (new ones noted, gone ones dropped). While
// the owner is at Simulator or Xcode the clock starts again, so their own long session is never cut off.
export function simsToStop(booted: string[], sims: Record<string, number>, ownerUsing: boolean, now: number): string[] {
  for (const id of Object.keys(sims)) if (!booted.includes(id)) delete sims[id];
  for (const id of booted) sims[id] = ownerUsing ? now : (sims[id] ?? now);
  if (ownerUsing) return [];
  return booted.filter((id) => now - sims[id]! >= SIM_MAX_MS);
}

// --- the Mac side (async, so a slow simctl never holds up the office) ---

const run = promisify(execFile);
const out = async (cmd: string, args: string[], timeout: number) => (await run(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26, timeout })).stdout;
export const OWNER_APPS = ['Simulator', 'Xcode'];

export async function bootedSims(): Promise<{ udid: string; name: string }[]> {
  try {
    const j = JSON.parse(await out('xcrun', ['simctl', 'list', 'devices', 'booted', '-j'], 20_000)) as { devices: Record<string, { udid: string; name: string; state: string }[]> };
    return Object.values(j.devices).flat().filter((d) => d.state === 'Booted').map((d) => ({ udid: d.udid, name: d.name }));
  } catch {
    return [];
  }
}

export async function frontApp(): Promise<string> {
  try {
    const asn = (await out('lsappinfo', ['front'], 5000)).trim();
    return /"([^"]+)"/.exec(await out('lsappinfo', ['info', '-only', 'name', asn], 5000))?.[1] ?? '';
  } catch {
    return '';
  }
}

export async function processes(): Promise<Proc[]> {
  try {
    return parsePs(await out('ps', ['-Ao', 'pid=,cputime=,etime=,command='], 20_000));
  } catch {
    return [];
  }
}

export async function stopSim(udid: string): Promise<boolean> {
  try {
    await run('xcrun', ['simctl', 'shutdown', udid], { timeout: 60_000 });
    return true;
  } catch {
    return false;
  }
}

export const hogLine = (h: { proc: Proc; share: number }) =>
  `${nameOf(h.proc.command)} (pid ${h.proc.pid}) has used ${Math.round(h.share * 100)}% of a CPU core for the last hour and has been running ${Math.round(h.proc.ageSec / 3600)} h`;

// --- whose is it. The room that started a hot program is
// asked after ASK_WINDOW_MS, and told to quit it unless it still needs it; the owner's button stays the
// backstop at HOG_WINDOW_MS.
export const ASK_WINDOW_MS = 20 * 60_000;

export interface Owner { pid: number; sessionId?: string; cwd: string }

// A program a session started is a child (or grandchild) of the session's own process.
// A session's own process is never its own hog (a busy session would be told to kill itself).
export function ownerByParent<T extends { pid?: number }>(pid: number, parents: Map<number, number>, sessions: T[]): T | undefined {
  if (sessions.some((x) => x.pid === pid)) return undefined;
  const seen = new Set<number>([pid]);
  for (let p = parents.get(pid) ?? 0; p > 1 && !seen.has(p); p = parents.get(p) ?? 0) {
    seen.add(p);
    const s = sessions.find((x) => x.pid === p);
    if (s) return s;
  }
  return undefined;
}

// An app opened with `open` hangs off launchd, not the session: the session that last ran a shell command
// that starts it (within MENTION_MS), just before the process began, owns it: a copy you opened later is
// yours. Only a command that starts it counts: one that merely names it
// (pgrep, grep, ls, kill) or chat about it must never get a room told to quit a program you opened yourself.
const COMMON = new Set(['node', 'python', 'python3', 'java', 'ruby', 'bash', 'deno', 'cargo', 'swift', 'claude', 'codex', 'rustc', 'clang', 'docker', 'ffmpeg', 'make']);
export const MENTION_MS = 24 * 60 * 60_000;
// The process must begin this soon after the command: a build can run first in the same line.
export const LAUNCH_MS = 10 * 60_000;
const CLOCK_MS = 60_000; // transcript and ps clocks differ a little

// The shell commands a transcript tail holds, unescaped.
// Each command with when it ran: its line's timestamp, else when the transcript last changed.
function commandsIn(text: string, changed: number): { command: string; at: number }[] {
  const out: { command: string; at: number }[] = [];
  for (const line of text.split('\n')) {
    const at = Date.parse([...line.matchAll(/"timestamp":"([^"]+)"/g)].at(-1)?.[1] ?? '') || changed;
    for (const m of line.matchAll(/"command":("(?:[^"\\]|\\.)*")/g)) {
      try {
        out.push({ command: JSON.parse(m[1]!) as string, at });
      } catch {
        // the tail was cut mid-character
      }
    }
  }
  return out;
}

// The simple commands in a shell line, each as its words. Quoted text stays inside its word, so a `|` or
// `;` in a search pattern starts nothing; heredoc bodies, comments and redirections are left out.
function simpleCommands(line: string): string[][] {
  const text = line.replace(/\\\n/g, ' ').replace(/<<-?[ \t]*(["']?)([A-Za-z_]\w*)\1([^\n]*)\n[\s\S]*?(?:\n[ \t]*\2(?![^\n])|$)/g, '$3');
  const out: string[][] = [[]];
  let word = '';
  let has = false;
  let redirected = false;
  const push = () => {
    if (has && !redirected) out[out.length - 1]!.push(word);
    if (has) redirected = false;
    word = '';
    has = false;
  };
  for (const m of text.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)|(\d*(?:>>?|<+)(?:&\d|&-)?|&>>?)|([;&|()`\n]+)|([ \t]+)|((?<![^\s;&|()])#[^\n]*)|([^])/g)) {
    const [, single, double, escaped, redirect, separator, space, comment, plain] = m;
    if (redirect !== undefined) {
      if (/^\d+[<>]/.test(redirect)) word = '';
      push();
      redirected = !/&[\d-]$/.test(redirect);
    } else if (separator !== undefined) {
      push();
      redirected = false;
      out.push([]);
    } else if (space !== undefined) push();
    else if (comment === undefined) {
      word += single ?? double ?? escaped ?? plain;
      has = true;
    }
  }
  push();
  return out;
}

// Words that stand before the program a command runs.
const BEFORE = /^(?:[A-Za-z_]\w*=.*|nohup|exec|time|env|sudo|nice|caffeinate|timeout|then|do|else|if|while|!|\{|\d+(?:\.\d+)?[smhd]?|-.*)$/;

// Does this shell command start the program: `open X.app` or `open -a X`, or running it by name or path.
export function startsProgram(command: string, word: string): boolean {
  const is = (x: string) => x.replace(/\/+$/, '').split('/').pop()!.replace(/\.app$/i, '').toLowerCase() === word.toLowerCase();
  return simpleCommands(command).some((words) => {
    const at = words.findIndex((x) => !BEFORE.test(x));
    if (at < 0) return false;
    const [program, ...args] = words.slice(at);
    if (program !== 'open') return is(program!);
    const app = args.indexOf('-a');
    if (app < 0) return args.some(is);
    return (args[app + 1] !== undefined && is(args[app + 1]!)) || args.some((x) => /\.app\/?$/i.test(x) && is(x));
  });
}

export function ownerByMention<T>(word: string, sessions: { s: T; text: string; at: number }[], now: number, procStart: number): T | undefined {
  if (word.length < 4 || COMMON.has(word.toLowerCase())) return undefined; // too common to say who
  return sessions
    .map((x) => ({ s: x.s, started: Math.max(...commandsIn(x.text, x.at).filter((c) => procStart >= c.at - CLOCK_MS && procStart <= c.at + LAUNCH_MS && startsProgram(c.command, word)).map((c) => c.at)) }))
    .filter((x) => now - x.started <= MENTION_MS)
    .sort((a, b) => b.started - a.started)[0]?.s;
}

// The word a transcript would use for the program: the app's name, else the file name.
export const searchWord = (command: string): string => nameOf(command).split(' (')[0]!;

export async function parents(): Promise<Map<number, number>> {
  const m = new Map<number, number>();
  try {
    for (const line of (await out('ps', ['-Ao', 'pid=,ppid='], 20_000)).split('\n')) {
      const [a, b] = line.trim().split(/\s+/).map(Number);
      if (a && b !== undefined) m.set(a, b);
    }
  } catch {
    // ps failed: no parents known
  }
  return m;
}

export const roomHotLine = (h: { proc: Proc; share: number }) =>
  `[Tiny HQ: the Mac is running hot] ${nameOf(h.proc.command)} (pid ${h.proc.pid}), which this room started, has used ${Math.round(h.share * 100)}% of a CPU core for the last ${Math.round(ASK_WINDOW_MS / 60_000)} minutes. If you don't need it right now, quit it now (close the app, or kill ${h.proc.pid}) and say so in one line. If you do still need it, say in one line what for and when you'll quit it. Never leave a heavy program running after your test.`;
