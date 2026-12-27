// The repeat-button watch: a routine question that keeps reaching the owner is your manager's to
// remove, not the owner's to keep answering.
// Every button from a room and every permission prompt in a room is filed under a kind; the second
// of the same kind within 7 days goes to your manager once (kind `repeatAsk`), who changes Tiny HQ
// so rooms handle it themselves, or tells the owner on a button why it has to stay theirs. Plain code.
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export const REPEAT_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** Decisions only the owner can take: repeating them is not a sign of a routine. */
const EXECUTIVE_WHY = new Set(['pay', 'password', 'camera']);

export interface Reach { id: string; at: number; kind: string; room: string; what: string }
export interface RepeatState { seen: Reach[]; told: Record<string, number> }

export const repeatPath = (managerDir: string) => join(managerDir, 'repeat-asks.json');

/** Words that change from one ask to the next without changing what is asked. */
function plain(s: string): string {
  return s
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[~/][\w./-]*\/[\w./-]*/g, ' ') // paths
    .replace(/\b[0-9a-f]{7,40}\b/g, ' ') // commit ids
    .replace(/[\w.-]+\/[\w.-]+#\d+/g, ' ') // owner/repo#N
    .replace(/#?\d+(\.\d+)*/g, ' ') // numbers, versions, #N
    .replace(/[^a-z@ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The kind of a button: why it needs the owner, plus what is asked (the post text for a post). */
export function askKind(a: { why?: string; question: string; post?: string; target?: string; trust?: unknown }): string | undefined {
  const why = (a.why ?? '').toLowerCase();
  if (EXECUTIVE_WHY.has(why) || a.trust || (a.target ?? '').startsWith('release:')) return undefined;
  const text = plain(why === 'post' && a.post ? a.post : a.question).split(' ').slice(0, 8).join(' ');
  return text ? `button ${why || 'question'}: ${text}` : undefined;
}

/** The kind of a permission prompt: the tool, and for a command its first three words. */
export function promptKind(p: { tool: string; what: string }): string | undefined {
  if (p.tool === 'AskUserQuestion') return undefined; // a question, not a permission
  if (p.tool !== 'Bash') return `prompt ${p.tool}`;
  // Skip a leading `cd <dir> &&` and VAR=value pairs: the command is what repeats.
  const cmd = p.what.replace(/^\s*cd\s+\S+\s*&&\s*/, '').replace(/^(\w+=\S+\s+)+/, '');
  const words = cmd.split(/\s+/).filter((w) => w && !w.startsWith('-')).slice(0, 3).map(plain).filter(Boolean);
  return words.length ? `prompt Bash: ${words.join(' ')}` : undefined;
}

export function loadRepeat(path: string): RepeatState {
  try {
    if (existsSync(path)) {
      const s = JSON.parse(readFileSync(path, 'utf8')) as RepeatState;
      if (Array.isArray(s.seen) && s.told && typeof s.told === 'object') return s;
    }
  } catch {
    /* a torn file starts over */
  }
  return { seen: [], told: {} };
}

export function saveRepeat(path: string, s: RepeatState): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(s), { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

/**
 * Files what reached the owner since the last look; returns the kinds your manager should hear about now:
 * at least two of that kind within 7 days, and not told about that kind in the last 7 days.
 */
export function noteReaches(s: RepeatState, fresh: Reach[], now: number): { state: RepeatState; repeats: { kind: string; reaches: Reach[] }[] } {
  const known = new Set(s.seen.map((r) => r.id));
  const added = fresh.filter((r) => !known.has(r.id) && (known.add(r.id), true));
  const seen = [...s.seen, ...added].filter((r) => now - r.at <= REPEAT_WINDOW_MS);
  const told = Object.fromEntries(Object.entries(s.told).filter(([, at]) => now - at <= REPEAT_WINDOW_MS));
  const byKind = new Map<string, Reach[]>();
  for (const r of seen) byKind.set(r.kind, [...(byKind.get(r.kind) ?? []), r]);
  const repeats: { kind: string; reaches: Reach[] }[] = [];
  for (const [kind, reaches] of byKind) {
    if (reaches.length < 2 || told[kind]) continue;
    told[kind] = now;
    repeats.push({ kind, reaches });
  }
  return { state: { seen, told }, repeats };
}

/** The line for your manager. */
export function repeatLine(kind: string, reaches: Reach[]): string {
  const rooms = [...new Set(reaches.map((r) => r.room))].join(', ');
  const last = reaches.slice(-3).map((r) => `"${r.what.slice(0, 90)}"`).join('; ');
  return `[Tiny HQ: the same kind of ${kind.startsWith('prompt') ? 'permission prompt' : 'button'} reached the owner ${reaches.length} times in 7 days (${rooms}): ${last}. If it's routine, change Tiny HQ so rooms handle it themselves; if it must stay with them, say why on a button.]`;
}
