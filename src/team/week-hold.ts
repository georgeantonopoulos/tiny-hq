// The weekly hold: the owner names the rooms that keep working once the week's Claude allowance passes a
// percentage; every other room rests until the weekly reset. One choice covers one week: it ends by
// itself at `until`, or as soon as a fresh reading shows a new window (a reset was used early).
// Set with `manager/guard week`; carried out by the 5-hour guard (fiveHourGuard in src/daemon/main.ts).
// Your manager and the owner's own terminal never rest.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Usage } from './budget.ts';
import { FRESH_MS } from './five-hour.ts';

export interface WeekChoice {
  from: number; // percent of the week used at which the hold starts
  until: number; // ms: the weekly reset it ends at
  keep: string[]; // room folders that keep working
}

export function loadWeek(path: string): WeekChoice | undefined {
  try {
    const c = JSON.parse(readFileSync(path, 'utf8')) as Partial<WeekChoice>;
    const ok = typeof c.from === 'number' && typeof c.until === 'number' && Array.isArray(c.keep) && c.keep.length > 0 && c.keep.every((k) => typeof k === 'string');
    return ok ? (c as WeekChoice) : undefined;
  } catch {
    return undefined;
  }
}
export function saveWeek(path: string, c: WeekChoice): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(c, null, 2));
  renameSync(`${path}.tmp`, path);
}

const WINDOW_SLACK_MS = 60 * 60_000; // reset times are read as text and can wobble

/** Is the hold on? `on`: whether it was at the last tick, which stands while there is no fresh reading. */
export function weekOn(c: WeekChoice | undefined, u: Usage | undefined, on: boolean, now: number): boolean {
  if (!c || now >= c.until) return false;
  const w = u?.weekly;
  if (!u || !w) return on;
  if (w.resetsAt !== undefined && w.resetsAt > c.until + WINDOW_SLACK_MS) return false; // already the next week
  if (w.usedPercent >= c.from) return true;
  return now - u.at <= FRESH_MS ? false : on;
}

/** Why a chosen end can't stand: the hold must end at the real weekly reset, never before or after it. */
export function untilRefused(until: number, resetsAt: number | undefined): string | undefined {
  if (resetsAt === undefined) return "the weekly reset can't be read right now: try again in a minute";
  return Math.abs(until - resetsAt) > WINDOW_SLACK_MS ? `the week resets ${day(resetsAt)}, not ${day(until)}` : undefined;
}

const day = (ms: number) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const names = (c: WeekChoice) => c.keep.map((k) => k.split('/').pop()).join(' and ');

export const weekWhy = (c: WeekChoice): string => `from ${c.from}% of the week's Claude allowance, only ${names(c)} work until it resets, ${day(c.until)}`;
export const weekPageLine = (c: WeekChoice): string => `Only ${names(c)} until ${day(c.until)}`;
export const weekManagerLine = (c: WeekChoice): string =>
  `[Tiny HQ: weekly hold] Weekly hold is on: ${weekWhy(c)} (the owner's choice). Tiny HQ stops the other Claude rooms and sends them back after the reset. Stop your own building and helper agents too, unless it is for those rooms or the owner asks.`;
export const WEEK_RESUME =
  "[Tiny HQ: weekly hold] Tiny HQ stopped you mid-turn (and any helper agents you had running) because the owner's weekly Claude allowance was nearly used up. The hold is over: carry on from where you stopped, and restart any helper work that was cut off.";
