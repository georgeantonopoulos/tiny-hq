// Lines for your manager wait while it is busy, so none is typed over its work.
// `toManager` in src/daemon/main.ts puts any line for your manager's chat that couldn't be typed in
// now (your manager busy, or the line not showing in its chat) here, and every tick sends the oldest
// one once your manager is free. While anything waits, new lines queue behind it, so they arrive in
// order. A line that was typed but never showed after `TRIES` goes to the owner's evening note instead,
// so one line can't be typed into your manager every minute. Tiny HQ is this file's only writer.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const TRIES = 3;
const KEEP = 200; // a runaway sender can't grow the file for ever: the oldest go first

export interface Waiting { line: string; at: number; tries: number }

export const outboxPath = (dir: string) => join(dir, 'manager-outbox.json');

export function loadOutbox(dir: string): Waiting[] {
  const f = outboxPath(dir);
  if (!existsSync(f)) return [];
  try {
    const raw = JSON.parse(readFileSync(f, 'utf8')) as unknown;
    return Array.isArray(raw) ? raw.filter((w): w is Waiting => !!w && typeof (w as Waiting).line === 'string' && typeof (w as Waiting).at === 'number').map((w) => ({ ...w, tries: Number(w.tries) || 0 })) : [];
  } catch {
    return [];
  }
}

export function saveOutbox(dir: string, list: Waiting[]): void {
  const f = outboxPath(dir);
  writeFileSync(f + '.tmp', JSON.stringify(list, null, 1));
  renameSync(f + '.tmp', f);
}

// Adds a line unless the same line already waits. Returns false when it was already there.
export function enqueue(list: Waiting[], line: string, now: number): boolean {
  if (list.some((w) => w.line === line)) return false;
  list.push({ line, at: now, tries: 0 });
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
  return true;
}

// The line as it is typed in: one that waited more than 2 minutes says how long, so your manager
// knows it is not new.
export function asTyped(w: Waiting, now: number): string {
  const mins = Math.round((now - w.at) / 60_000);
  if (mins < 2) return w.line;
  const wait = mins < 120 ? `${mins} min` : `${Math.round(mins / 60)} h`;
  return `[Tiny HQ: this waited ${wait} while you were busy] ${w.line}`;
}

// What happened to the oldest line after one try: 'sent' (gone from the list), 'wait' (manager busy:
// next tick), 'retry' (typed but not seen: tried again next tick), or 'gaveUp' (after TRIES: the
// caller puts it in the evening note). Updates `list` in place.
export function afterTry(list: Waiting[], result: boolean | 'later'): 'sent' | 'wait' | 'retry' | 'gaveUp' {
  const w = list[0];
  if (!w) return 'sent';
  if (result === 'later') return 'wait';
  if (result === true) {
    list.shift();
    return 'sent';
  }
  w.tries += 1;
  if (w.tries < TRIES) return 'retry';
  list.shift();
  return 'gaveUp';
}
