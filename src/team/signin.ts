// Claude's sign-in runs out: when it does, every session stops on "Login reached its time limit"
// until someone runs /login. So Tiny HQ reminds the owner 2 days before it ends.
// Every 6 hours the tick reads `claude auth status --text` with plain code (no tokens spent); once
// the earliest end it reports is 2 days away or less, your manager gets one line per sign-in.
// A new /login moves the end date, which arms the next reminder.
import { execFile } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const WARN_BEFORE_MS = 2 * 24 * 3_600_000;
export const EVERY_MS = 6 * 3_600_000;

export interface SigninState {
  checkedAt?: number;
  endsAt?: number; // earliest end Claude reported last time
  warnedFor?: number; // the endsAt the owner was already told about
}

// "Sign-in ends: between 2027-01-03 and 2027-01-06 (2027-01-06T00:26:33.409Z)" -> start of 3 Jan.
// "Sign-in ends: 2027-01-06T00:26:33.409Z" -> that time. Anything else -> undefined.
export function earliestEnd(text: string): number | undefined {
  const line = /^Sign-in ends:\s*(.+)$/m.exec(text)?.[1];
  if (!line) return undefined;
  const between = /between\s+(\d{4}-\d{2}-\d{2})\s+and/.exec(line);
  const t = between ? Date.parse(`${between[1]}T00:00:00`) : Date.parse(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/.exec(line)?.[0] ?? line);
  return Number.isFinite(t) ? t : undefined;
}

export const due = (s: SigninState, now: number): boolean => !s.checkedAt || now - s.checkedAt >= EVERY_MS;

// The line for the owner, or undefined when nothing needs saying. Marks the state told.
export function step(s: SigninState, text: string, now: number): string | undefined {
  s.checkedAt = now;
  const end = earliestEnd(text);
  if (end === undefined) return undefined; // not a subscription sign-in, or Claude changed its wording: say nothing
  s.endsAt = end;
  if (end - now > WARN_BEFORE_MS || s.warnedFor === end) return undefined;
  s.warnedFor = end;
  const when = new Date(end).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return end <= now
    ? 'Claude sign-in may have run out: run /login once in any Claude session and every room carries on.'
    : `Claude sign-in runs out from ${when}: run /login once in any Claude session before then, and no room stops.`;
}

export function authStatus(claude: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve) =>
    execFile(claude, ['auth', 'status', '--text'], { env, timeout: 30_000 }, (_e, out) => resolve(String(out ?? ''))),
  );
}

const FILE = 'signin.json';
export function loadState(dir: string): SigninState {
  try {
    return JSON.parse(readFileSync(join(dir, FILE), 'utf8')) as SigninState;
  } catch {
    return {};
  }
}
export function saveState(dir: string, s: SigninState): void {
  const p = join(dir, FILE);
  writeFileSync(`${p}.tmp`, JSON.stringify(s, null, 2));
  renameSync(`${p}.tmp`, p);
}
