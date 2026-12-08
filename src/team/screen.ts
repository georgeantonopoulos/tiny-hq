// The screen helper (Peekaboo's daemon, login agent com.tiny-hq.screen) holds the Mac's Screen
// Recording and Accessibility permissions, so room sessions can screenshot and click apps. It runs
// only while a room is testing: a room turns it on with `manager/screen on`, off with
// `manager/screen off`, and the office turns it off once its time is up (30 minutes by default), or
// if it is running without anyone having turned it on. When it is off, `peekaboo` runs in the room's
// own process, which has no permission, so it fails safely.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SCREEN_LABEL } from '../daemon/launchd.ts';

export const DEFAULT_MINUTES = 30;
export const MAX_MINUTES = 120;

export type ScreenOn = { until: number; by: string; at: number; awake?: number }; // awake: pid of the caffeinate keeping the display on

export const markerPath = (dataDir: string): string => join(dataDir, 'screen-on.json');

export function readMarker(path: string): ScreenOn | undefined {
  try {
    const o = JSON.parse(readFileSync(path, 'utf8')) as Partial<ScreenOn>;
    if (typeof o.until === 'number' && typeof o.at === 'number' && typeof o.by === 'string') return { until: o.until, by: o.by, at: o.at, ...(typeof o.awake === 'number' ? { awake: o.awake } : {}) };
  } catch {
    // none, or unreadable
  }
  return undefined;
}

export const minutesOf = (minutes: number): number => Math.min(Math.max(Math.round(minutes) || DEFAULT_MINUTES, 1), MAX_MINUTES);

export function writeMarker(path: string, by: string, minutes: number, now = Date.now(), awake?: number): ScreenOn {
  const on: ScreenOn = { until: now + minutesOf(minutes) * 60_000, by: by.slice(0, 80), at: now, ...(awake ? { awake } : {}) };
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(on) + '\n', { mode: 0o600 });
  return on;
}

export function clearMarker(path: string): void {
  rmSync(path, { force: true });
}

// Should the office stop the helper now? Running with no marker (left on, or started by hand) or past its time.
export function shouldStop(running: boolean, marker: ScreenOn | undefined, now = Date.now()): boolean {
  return running && (!marker || now >= marker.until);
}

const target = () => `gui/${process.getuid?.() ?? 501}/${SCREEN_LABEL}`;

// Set up at all (`tiny-hq screen setup`): launchd knows the agent.
export function helperInstalled(): boolean {
  try {
    execFileSync('launchctl', ['print', target()], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function helperRunning(): boolean {
  try {
    return /\bpid = \d+/.test(execFileSync('launchctl', ['print', target()], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return false;
  }
}

export function startHelper(): void {
  execFileSync('launchctl', ['kickstart', target()], { stdio: 'ignore' });
}

export function stopHelper(): void {
  try {
    execFileSync('launchctl', ['kill', 'TERM', target()], { stdio: 'ignore' });
  } catch {
    // not running
  }
}

// A Mac whose display goes off locks itself, and a locked Mac can't be captured (every capture fails
// with "audio/video capture failure"). While the helper is on, caffeinate keeps the display awake for
// the same time. It runs on its own: wrapping the helper's program in it would tie the macOS
// permissions to caffeinate instead.
export function keepAwake(minutes: number): number | undefined {
  try {
    const p = spawn('/usr/bin/caffeinate', ['-d', '-i', '-t', String(minutesOf(minutes) * 60)], { detached: true, stdio: 'ignore' });
    p.unref();
    return p.pid;
  } catch {
    return undefined;
  }
}

export function letSleep(pid: number | undefined): void {
  if (!pid) return;
  try {
    // Only ever our caffeinate: a pid may have been reused.
    if (execFileSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8' }).trim().endsWith('caffeinate')) process.kill(pid, 'SIGTERM');
  } catch {
    // already gone
  }
}

// A locked Mac can't be captured; only the owner can unlock it.
export function macLocked(): boolean {
  try {
    return /<key>IOConsoleLocked<\/key>\s*<true\/>/.test(execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return false;
  }
}

// The office's regular check: true when it stopped the helper.
export function tidyScreen(dataDir: string, now = Date.now()): boolean {
  const path = markerPath(dataDir);
  const marker = readMarker(path);
  const running = helperRunning();
  if (!shouldStop(running, marker, now)) {
    if (!running && marker) {
      letSleep(marker.awake);
      clearMarker(path);
    }
    return false;
  }
  stopHelper();
  letSleep(marker?.awake);
  clearMarker(path);
  return true;
}

// A room's click, typing or scroll waits until the Mac's keyboard and mouse have been still for
// 30 s, so it never lands under the owner's own hands while they work in the same app. Rooms go
// through `manager/screen click|type|...`; hooks/screen-click-guard.mjs refuses peekaboo's input
// commands run directly in a room.
export const STILL_MS = 30_000;
export const lastInputPath = (dataDir: string): string => join(dataDir, 'screen-last-input');

// Milliseconds since the last keyboard or mouse event, or undefined if macOS won't say.
export function idleMs(): number | undefined {
  try {
    const m = /"HIDIdleTime" = (\d+)/.exec(execFileSync('ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 24 }));
    return m ? Math.floor(Number(m[1]) / 1e6) : undefined;
  } catch {
    return undefined;
  }
}

// Still enough to click? 30 s of nothing, or the Mac's last event is still the office's own input
// (a room's previous click, which itself only ran after 30 s of stillness). `lastOwn` is when that
// event happened, read from macOS right after the click; any touch by the owner since moves the last
// event later, so it no longer matches. The small allowance only covers the time ioreg takes.
export const OWN_EVENT_SLACK_MS = 300;
export function stillEnough(idle: number, now: number, lastOwn?: number): boolean {
  if (idle >= STILL_MS) return true;
  return lastOwn !== undefined && Math.abs(now - idle - lastOwn) <= OWN_EVENT_SLACK_MS;
}

export function readLastInput(path: string): number | undefined {
  try {
    const n = Number(readFileSync(path, 'utf8').trim());
    return Number.isFinite(n) && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
}

// A command's last input event is taken as its own only if it fell while the command ran, and the
// command was short: the longer it runs, the likelier the owner touched the Mac in between.
export const OWN_RUN_MAX_MS = 3000;
export function ownEvent(at: number, ran: number, done: number): boolean {
  return done - ran <= OWN_RUN_MAX_MS && at >= ran - OWN_EVENT_SLACK_MS && at <= done + OWN_EVENT_SLACK_MS;
}

export function clearLastInput(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // nothing saved
  }
}

export function writeLastInput(path: string, at = Date.now()): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${at}\n`, { mode: 0o600 });
}

// Peekaboo's bridge refuses a click, type or other input that names a window (`--window-id N`)
// with a bare "PeekabooBridgeErrorEnvelope error 1", while the same command without it works. A
// snapshot already knows its window, and coordinates are screen coordinates, so Tiny HQ drops
// the flag rather than let the room fall back to a tool that prompts the owner.
export function bridgeSafeArgs(args: string[]): { args: string[]; dropped: boolean } {
  const out: string[] = [];
  let dropped = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--window-id') { dropped = true; i++; continue; }
    if (a.startsWith('--window-id=')) { dropped = true; continue; }
    out.push(a);
  }
  return { args: out, dropped };
}

// A click meant for one app can land in whatever window sits in front of it. Clicks and keys now go only to an app the room names with --app, and only while that
// app is the one in front; otherwise nothing is pressed. These verbs aim at a spot or the focused field.
export const AIMED_VERBS = ['click', 'type', 'press', 'hotkey', 'scroll', 'move', 'drag', 'swipe', 'paste'];

export function targetApp(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--app') return args[i + 1]?.trim() || undefined;
    if (a.startsWith('--app=')) return a.slice(6).trim() || undefined;
  }
  return undefined;
}

// The bridge refuses input that names a target (`--app`, `--window-title`) with the same bare
// "PeekabooBridgeErrorEnvelope error 1" as `--window-id`. Tiny HQ has already brought the app forward and checked it, so the
// target is left out of what peekaboo gets and the click goes to the front app.
export function withoutTarget(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--app' || a === '--window-title') { i++; continue; }
    if (a.startsWith('--app=') || a.startsWith('--window-title=')) continue;
    out.push(a);
  }
  return out;
}

export type FrontApp = { name: string; bundle?: string };

// lsappinfo's answer for the front app: `"Google Chrome" ASN:... (in front)`, then `bundleID="com.google.Chrome"`.
export function parseFront(out: string): FrontApp | undefined {
  const name = /^"([^"]+)"/m.exec(out)?.[1];
  if (!name) return undefined;
  return { name, bundle: /bundleID="([^"]+)"/.exec(out)?.[1] };
}

export function isFront(target: string, front: FrontApp | undefined): boolean {
  if (!front) return false;
  const t = target.toLowerCase().replace(/\.app$/, '');
  return front.name.toLowerCase() === t || front.bundle?.toLowerCase() === t;
}

export function frontApp(): FrontApp | undefined {
  const asn = spawnSync('lsappinfo', ['front'], { encoding: 'utf8' }).stdout?.trim();
  if (!asn) return undefined;
  return parseFront(spawnSync('lsappinfo', ['info', '-only', 'name', '-only', 'bundleid', asn], { encoding: 'utf8' }).stdout ?? '');
}

// Bring the named app forward (by name, or by bundle id when it has dots), then say whether it is in front.
export async function bringForward(target: string): Promise<boolean> {
  if (isFront(target, frontApp())) return true;
  const byBundle = target.includes('.') && !target.toLowerCase().endsWith('.app');
  spawnSync('open', [byBundle ? '-b' : '-a', target], { stdio: 'ignore' });
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (isFront(target, frontApp())) return true;
  }
  return false;
}
