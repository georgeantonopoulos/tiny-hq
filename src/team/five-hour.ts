// The 5-hour guard: Tiny HQ paces working rooms so the owner's Claude 5-hour window never runs
// out. The weekly allowance is not guarded: running out of the 5-hour window stops everything at
// once, while the weekly one is a budget the owner may choose to spend.
//
// The rule, in plain words:
// - Under 75% used and not on course to run out before it resets: every room may work.
// - On course to run out (the last 20 minutes' pace, carried to the reset): fewer rooms, in
//   proportion, but never fewer than one, once 60% is used (pacing from 40% stopped rooms too early).
// - 75% used: one room at a time, the one on the owner's top job.
// - 90% used: no room works until the window resets.
// - A room over the limit is stopped mid-turn (Escape) and told to carry on after the reset;
//   no nudge starts another room while Tiny HQ is at the limit.
// - Can't read the allowance: the last reading still holds until its window resets, since use only
//   rises within a window (it is a floor, not a guess); with no reading at all nothing is paused.
//   Blind at 60% or more: the owner's phone hears once per window.
// - Reads: every 5 minutes under 50%, every 2 under 60%, every minute from 60%.
// - Stopping a room also stops the helper agents it started in the background (they spend the
//   same window).
// Your manager, the owner's own terminal sessions, a room they are watching and a room waiting on
// their answer are never stopped.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Usage } from './budget.ts';

export const ONE_AT = 75;
export const NONE_AT = 90;
export const PACE_FROM = 60;
export const AIM = 95; // the pace check aims to end the window at this, not at 100
export const PACE_MS = 20 * 60_000;
export const FRESH_MS = 15 * 60_000;

export interface Reading {
  at: number;
  used: number;
  resetsAt?: number;
}

export interface Cap {
  rooms: number; // how many rooms may work at once; Infinity = no limit
  why: string;
  resetsAt?: number;
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// Percent used per minute over the last 20 minutes of this window (same reset time), or undefined
// with fewer than two readings 5+ minutes apart.
export function pace(history: Reading[], now: number, resetsAt: number | undefined): number | undefined {
  const recent = history.filter((r) => now - r.at <= PACE_MS && r.resetsAt === resetsAt).sort((a, b) => a.at - b.at);
  if (recent.length < 2) return undefined;
  const first = recent[0]!;
  const last = recent[recent.length - 1]!;
  const mins = (last.at - first.at) / 60_000;
  if (mins < 5) return undefined;
  return Math.max(0, (last.used - first.used) / mins);
}

// `working` counts the rooms that want to work: those busy now plus those the guard is holding, so
// the proportional share stays put from tick to tick instead of shrinking with each stop.
export function cap(u: Usage | undefined, history: Reading[], working: number, now: number): Cap {
  const s = u?.session;
  if (!u || !s || now - u.at > FRESH_MS) {
    // Blind: the newest reading of a window still open is a floor for what is used now.
    const last = [...history].filter((r) => r.resetsAt !== undefined && r.resetsAt > now).sort((a, b) => b.at - a.at)[0];
    if (!last || last.used < ONE_AT) return { rooms: Infinity, why: "can't read the 5-hour window, so nothing is paused" };
    const was = `can't read the 5-hour window; it was ${last.used}% at ${clock(last.at)} (resets ${clock(last.resetsAt!)})`;
    return last.used >= NONE_AT
      ? { rooms: 0, why: `${was}: every room rests until it resets`, resetsAt: last.resetsAt }
      : { rooms: 1, why: `${was}: one room at a time`, resetsAt: last.resetsAt };
  }
  if (s.resetsAt !== undefined && s.resetsAt <= now) return { rooms: Infinity, why: '5-hour window has just reset' };
  const back = s.resetsAt ? ` (resets ${clock(s.resetsAt)})` : '';
  const used = s.usedPercent;
  if (used >= NONE_AT) return { rooms: 0, why: `5-hour window ${used}% used${back}: every room rests until it resets`, resetsAt: s.resetsAt };
  if (used >= ONE_AT) return { rooms: 1, why: `5-hour window ${used}% used${back}: one room at a time`, resetsAt: s.resetsAt };
  const rate = pace(history, now, s.resetsAt);
  if (used >= PACE_FROM && rate !== undefined && s.resetsAt) {
    const left = (s.resetsAt - now) / 60_000;
    const projected = used + rate * left;
    if (projected > AIM) {
      const rooms = Math.max(1, Math.floor(Math.max(1, working) * ((AIM - used) / (projected - used))));
      return { rooms, why: `5-hour window ${used}% used${back}, on course for ${Math.round(projected)}% by then: up to ${rooms} room${rooms === 1 ? '' : 's'} at once`, resetsAt: s.resetsAt };
    }
  }
  return { rooms: Infinity, why: `5-hour window ${used}% used${back}: on pace` };
}

// How often to read the allowance, from the last percent used.
export function readEvery(used: number | undefined): number {
  return (used ?? 0) >= 60 ? 60_000 : (used ?? 0) >= 50 ? 2 * 60_000 : 5 * 60_000;
}

// Blind near the limit: no fresh reading, and the last one of this window was 60% or more.
// Returns that window's reset time (to warn once per window), or undefined.
export const BLIND_WARN_AT = 60;
export function blindNear(u: Usage | undefined, history: Reading[], now: number): number | undefined {
  if (u?.session && now - u.at <= FRESH_MS) return undefined;
  const last = [...history].filter((r) => r.resetsAt !== undefined && r.resetsAt > now).sort((a, b) => b.at - a.at)[0];
  return last && last.used >= BLIND_WARN_AT ? last.resetsAt : undefined;
}
// The phone line, saying what the guard really does while blind (the same steps as `cap`).
export function blindLine(last: Reading, resetsAt: number): string {
  const doing =
    last.used >= NONE_AT
      ? 'so every room rests'
      : last.used >= ONE_AT
        ? 'so it lets one room work at a time'
        : 'and nothing is paused: it can no longer see how fast the window fills';
  return `Tiny HQ can't read your 5-hour Claude window (the usage command isn't answering). It was ${last.used}% at ${clock(last.at)}, ${doing} until ${clock(resetsAt)}, when it resets, or until it answers again.`;
}

// The keys that stop a room: Escape ends its turn; Ctrl+X Ctrl+K, twice (the second confirms),
// stops the helper agents it left running in the background.
export const STOP_KEYS = ['\x1b', '\x18\x0b', '\x18\x0b'];

// A drill (`manager/guard drill <folder>`): stop that room's working session once, as the guard would,
// and let it carry on after a few minutes, to see the stop and the resume work on a real room.
export interface Drill {
  folder: string;
  at: number;
  minutes: number;
}
export function loadDrill(path: string): Drill | undefined {
  try {
    const d = JSON.parse(readFileSync(path, 'utf8')) as Partial<Drill>;
    return typeof d.folder === 'string' && typeof d.at === 'number' && typeof d.minutes === 'number' ? (d as Drill) : undefined;
  } catch {
    return undefined;
  }
}

// Which working rooms keep going: the best-ranked first (lower rank = more important), then the
// one that has worked longest this turn (least to lose by stopping the others). Returns the ids to stop.
export function overCap<T extends { id: string; rank: number; since: number }>(working: T[], rooms: number): string[] {
  if (!Number.isFinite(rooms) || working.length <= rooms) return [];
  const keep = [...working].sort((a, b) => a.rank - b.rank || a.since - b.since).slice(0, Math.max(0, rooms));
  const kept = new Set(keep.map((w) => w.id));
  return working.filter((w) => !kept.has(w.id)).map((w) => w.id);
}

// A room's rank: its best open job's rank (set with `job rank`), else 100 for an open job without
// one, else 1000 (work with no job the owner gave).
export const NO_RANK = 100;
export const NO_JOB = 1000;

// What the guard remembers between ticks: recent readings for the pace, and the sessions it stopped.
export interface Paused {
  id: string; // short session id
  sessionId: string;
  cwd: string;
  at: number;
  until?: number; // the reset it waits for (or a drill's end)
  week?: boolean; // resting for the weekly hold (src/team/week-hold.ts)
  drill?: boolean; // stopped by a drill, not by the cap
  tries?: number; // Escapes sent this pause; a turn that keeps going after 3 is left alone and your manager told
}
export const MAX_TRIES = 3;
export interface GuardState {
  readings: Reading[];
  paused: Paused[];
  why?: string;
  rooms?: number; // the cap at the last tick (absent = no limit), for the page
  week?: number; // when the weekly hold came on (absent = off)
  blindWarned?: number; // the window (its reset time) the owner's phone was already told the guard can't read
}

export function loadGuard(path: string): GuardState {
  if (!existsSync(path)) return { readings: [], paused: [] };
  try {
    const s = JSON.parse(readFileSync(path, 'utf8')) as Partial<GuardState>;
    return { readings: Array.isArray(s.readings) ? s.readings : [], paused: Array.isArray(s.paused) ? s.paused : [], ...(typeof s.why === 'string' ? { why: s.why } : {}), ...(typeof s.rooms === 'number' ? { rooms: s.rooms } : {}), ...(typeof s.week === 'number' ? { week: s.week } : {}), ...(typeof s.blindWarned === 'number' ? { blindWarned: s.blindWarned } : {}) };
  } catch {
    return { readings: [], paused: [] };
  }
}

export function saveGuard(path: string, s: GuardState): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, path);
}

// Keep an hour of readings; a new one only when it differs from the last (the usage reading changes every few minutes at most).
export function withReading(s: GuardState, u: Usage | undefined, now: number): GuardState {
  const w = u?.session;
  // An hour of readings for the pace, and the newest while its window is open: it holds while the guard is blind.
  const newest = s.readings[s.readings.length - 1];
  const readings = s.readings.filter((r) => now - r.at <= 60 * 60_000 || (r === newest && r.resetsAt !== undefined && r.resetsAt > now));
  const last = readings[readings.length - 1];
  if (w && u && (!last || last.at !== u.at)) readings.push({ at: u.at, used: w.usedPercent, ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}) });
  return { ...s, readings };
}

// A paused session may carry on when a place is free under the cap, at least 15 minutes after it
// was stopped (so a wobbling pace doesn't stop and start it every few minutes), or at once after its reset.
export const RESUME_GAP_MS = 15 * 60_000;
export function mayResume(p: Paused, c: Cap, working: number, now: number): boolean {
  if (c.rooms <= working) return false;
  return (p.until !== undefined && now >= p.until) || now - p.at >= RESUME_GAP_MS;
}

export function resumeLine(reset: boolean): string {
  return `[Tiny HQ: 5-hour guard] Tiny HQ stopped you mid-turn (and any helper agents you had running) to keep the owner's 5-hour Claude window from running out. ${reset ? 'It has reset' : 'There is room again'}: carry on from where you stopped, and restart any helper work that was cut off.`;
}
