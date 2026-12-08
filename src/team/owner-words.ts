// The owner's own words, read once, in one place. Every part of Tiny HQ that asks "what did the
// owner type?" goes through `typedText`: the button answers (typedLinesSince in asks.ts) and the
// capture below, which keeps each line they typed in a room's chat or your manager's, word for
// word, outside any chat (a chat's summary can't lose it), and notes when a room last changed
// something. `test/owner-words.test.ts` fails if a second reader of their lines appears.
//
// Captured words open a task and nothing else: they are never an approval.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** A line Tiny HQ typed in, headed by a tag such as "[Tiny HQ: job stuck]" (older versions used other tag words). */
export const TAG_LINE = /^\s*\[[A-Z][A-Za-z ]{1,30}:[^\n]*$/gm;
/** Lines Tiny HQ (or Claude Code) files as a user record that the owner never typed. */
export const OFFICE_LINE = /^\s*(This session is being continued from a previous conversation|<pasted_content|<task-notification|<cross-session-message|<agent-message\b|<system-reminder|<command-|<local-command|<bash-|\[Request interrupted|\[[A-Z][A-Za-z ]{1,30}: |The owner: (yes|no|done|sign in)\b|The owner chose: |The owner: (action this|bring back|don't action|drop job)|The owner (set|cleared) the goal|Job [a-z0-9-]+: read |Your manager:\s|You are triaging a )/;
export const OFFICE_ANYWHERE = /on your whiteboard|\(They (clicked|picked|tapped|typed) |\[Subagent hand-back\]|On a long task, note progress with manager\/job note/;

export interface Rec {
  type?: string;
  timestamp?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  isVisibleInTranscriptOnly?: boolean;
  origin?: { kind?: string };
  cwd?: string;
  message?: { content?: unknown };
  attachment?: { type?: string; prompt?: unknown };
}

const textBlocks = (c: unknown): string | undefined => {
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return undefined;
  if (c.some((b) => (b as { type?: string })?.type === 'tool_result')) return undefined; // a tool's output, not typing
  return c
    .filter((b) => (b as { type?: string })?.type === 'text')
    .map((b) => (b as { text?: string }).text ?? '')
    .join(' ');
};

/**
 * The text of a transcript record if it is a line a person typed into the chat: a user message, or a
 * line typed while the session was busy (Claude Code files those as a queued command, and a reader that
 * skipped them would miss lines typed while a room was busy). Side
 * conversations, meta records, chat summaries, task notifications and office lines are not typing.
 * The text is as typed (pasted blocks included); `own` strips what was pasted.
 */
export function typedText(r: Rec): string | undefined {
  if (r.isSidechain || r.isMeta || r.isCompactSummary || r.isVisibleInTranscriptOnly) return undefined;
  let text: string | undefined;
  if (r.type === 'user') {
    if (r.origin?.kind && r.origin.kind !== 'human') return undefined;
    text = textBlocks(r.message?.content);
  } else if (r.type === 'attachment' && r.attachment?.type === 'queued_command') text = textBlocks(r.attachment.prompt);
  if (!text?.trim() || OFFICE_LINE.test(text) || OFFICE_ANYWHERE.test(text)) return undefined;
  return text.trim();
}

/** What they wrote themselves: pasted blocks and office lines that came in with it taken out. */
export const own = (t: string): string =>
  t
    .replace(/<pasted_content[\s\S]*?<\/pasted_content[^>]*>/g, ' ')
    .replace(/<agent-message[\s\S]*?<\/agent-message[^>]*>/g, ' ')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ')
    .replace(TAG_LINE, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();

/** Tools that change something. A turn that only read or answered is not work ("which tab is that?"). */
const WORK_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash']);
const READ_ONLY_BASH = /^\s*(cat|head|tail|ls|pwd|grep|rg|find|wc|which|echo|git (status|log|diff|show|branch)|gh (pr|issue) (view|list|checks))\b/;
export function workIn(r: Rec): boolean {
  if (r.type !== 'assistant' || r.isSidechain || !Array.isArray(r.message?.content)) return false;
  return (r.message!.content as { type?: string; name?: string; input?: { command?: unknown } }[]).some(
    (b) => b?.type === 'tool_use' && !!b.name && WORK_TOOLS.has(b.name) && !(b.name === 'Bash' && typeof b.input?.command === 'string' && READ_ONLY_BASH.test(b.input.command) && !/[;&|>]/.test(b.input.command)),
  );
}

export type Via = 'room' | 'manager' | 'button';
export interface Said {
  text: string;
  at: number; // ms
  via: Via;
}

/** What one read of a chat file found. */
export interface Read {
  said: Said[];
  workAt?: number; // ms: the last change the session made
}

/** Records → the owner's lines and the last work. `typed`: answers Tiny HQ typed after their clicks (never their typing). */
export function scan(recs: Rec[], via: Via, typed: string[] = []): Read {
  const out: Read = { said: [] };
  const typedKeys = typed.map(squash).filter(Boolean);
  for (const r of recs) {
    const at = Date.parse(r.timestamp ?? '');
    if (!Number.isFinite(at)) continue;
    if (workIn(r)) out.workAt = Math.max(out.workAt ?? 0, at);
    const t = typedText(r);
    if (t === undefined) continue;
    const mine = own(t);
    if (!mine || typedKeys.some((k) => squash(mine).includes(k))) continue;
    out.said.push({ text: mine.slice(0, 4000), at, via });
  }
  return out;
}
const squash = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80);

// ---- reading a chat file once, from where the last read stopped ----

export const FIRST_READ = 1 << 20; // a chat seen for the first time: its last 1 MB
const MAX_READ = 8 << 20;

/** The records added to `file` since `from` (bytes), and where the next read starts. Only whole lines are read. */
export function readFrom(file: string, from: number | undefined): { recs: Rec[]; next: number } | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    let start = from === undefined ? Math.max(0, size - FIRST_READ) : from;
    if (start > size) start = Math.max(0, size - FIRST_READ); // the file was rewritten
    if (size - start > MAX_READ) start = size - MAX_READ;
    if (start === size) return { recs: [], next: size };
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl < 0) return { recs: [], next: start };
    const recs: Rec[] = [];
    const lines = buf.subarray(0, lastNl).toString('utf8').split('\n');
    lines.forEach((l, i) => {
      if (i === 0 && start > 0 && start !== from) return; // cut mid-line by a tail read
      if (!l.trim()) return;
      try {
        recs.push(JSON.parse(l) as Rec);
      } catch {
        /* a torn line */
      }
    });
    return { recs, next: start + lastNl + 1 };
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// ---- what Tiny HQ keeps: ~/.tiny-hq/words.json ----

export const ROOM_KEEP_MS = 14 * 86_400_000; // the wider context: what the owner typed in a room over 14 days
export const MANAGER_KEEP_MS = 86_400_000;
const ROOM_MAX = 200;

export interface RoomWords {
  said: Said[];
  workAt?: number;
}
export interface Words {
  offsets: Record<string, number>; // chat file → bytes read
  rooms: Record<string, RoomWords>; // room folder → the owner's lines there, last work
  manager: Said[]; // the owner's lines in your manager's chat, last day
  typedSeen?: number; // ms: office-typed answers up to here are filed
}

export const wordsPath = (dataDir: string) => join(dataDir, 'words.json');

export function loadWords(path: string): Words {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<Words>;
    const said = (l: unknown): Said[] => (Array.isArray(l) ? l.filter((s): s is Said => !!s && typeof s.text === 'string' && typeof s.at === 'number' && ['room', 'manager', 'button'].includes(s.via)) : []);
    const rooms: Record<string, RoomWords> = {};
    for (const [k, v] of Object.entries(raw.rooms ?? {})) if (k.startsWith('/') && v && typeof v === 'object') rooms[k] = { said: said(v.said), ...(typeof v.workAt === 'number' ? { workAt: v.workAt } : {}) };
    const offsets: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.offsets ?? {})) if (typeof v === 'number' && v >= 0) offsets[k] = v;
    return { offsets, rooms, manager: said(raw.manager), ...(typeof raw.typedSeen === 'number' ? { typedSeen: raw.typedSeen } : {}) };
  } catch {
    return { offsets: {}, rooms: {}, manager: [] };
  }
}

export function saveWords(path: string, w: Words, now: number): void {
  for (const r of Object.values(w.rooms)) r.said = r.said.filter((s) => now - s.at <= ROOM_KEEP_MS).slice(-ROOM_MAX);
  w.manager = w.manager.filter((s) => now - s.at <= MANAGER_KEEP_MS).slice(-ROOM_MAX);
  for (const f of Object.keys(w.offsets)) if (!existsSync(f)) delete w.offsets[f];
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(w) + '\n', { mode: 0o600 });
  renameSync(tmp, path);
}

/** Add lines to a list, once each (the same text at the same time is the same line). */
export function addSaid(list: Said[], add: Said[]): Said[] {
  const key = (s: Said) => `${s.at}|${s.text.slice(0, 80)}`;
  const seen = new Set(list.map(key));
  return [...list, ...add.filter((s) => !seen.has(key(s)) && !!seen.add(key(s)))].sort((a, b) => a.at - b.at);
}

/** The owner's recent lines to your manager, for `job add` (the ask goes over with their own words, not your manager's wording). */
export function recentToManager(w: Words, now: number, within = 60 * 60_000, max = 5): Said[] {
  return w.manager.filter((s) => now - s.at <= within).slice(-max);
}
