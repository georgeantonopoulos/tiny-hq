// Asks: a session that needs the owner's yes (The manager, or a room) puts the question on
// the floor with manager/ask, in ~/.tiny-hq/manager/asks.json. The owner sees an
// Approve / No button over that person's head, oldest question first; their click
// is typed into that session's own chat by the office, as their answer. A session
// can have several questions open; asking the same thing again just refreshes it.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { withFileLock } from './file-lock.ts';
import { normTarget } from './posts.ts';
import { own, typedText, type Rec } from './owner-words.ts';

export interface Ask {
  id: string; // random, short
  folder: string; // the room the button shows over (real path)
  from?: string; // where the asking session ran, when that's not the room itself (a worktree or clone kept elsewhere): an approved post's pass is for there
  sessionId?: string; // the asking session itself, so the answer reaches it and not another session in the same folder
  question: string; // one line the owner reads on the button
  createdAt: number;
  job?: string; // raised by `job wait`: Approve puts that job back to work
  options?: string[]; // a multiple-choice question: the owner picks one of these (no Approve / No)
  forJob?: string; // the room's own question, which a waiting job rides on: any answer from the owner puts that job back to work
  trust?: { name: string; task: string }; // "Trust and start": Claude Code doesn't trust this folder; Approve trusts it and starts `name`'s session with `task` (manager/delegate)
  why?: string; // why only the owner can do it (src/team/only-owner.ts)
  tried?: string; // what the asker already tried, shown to the owner under the question
  askedFor?: true; // put over this room by someone else (The manager's `ask --room`): never the room's own question; the owner's answer goes into the room's chat as their own click (roomLine) and a copy to the session that asked
  post?: string; // --why post: the exact text the owner approves; their Approve gives a one-time pass for it
  look?: { name: string; sha256: string; bytes: number }[]; // --look <picture>: what the change looks like, shown on the button for the owner to judge by eye
  noLook?: string; // --no-look "<why>": a merge button with nothing to look at says why
  media?: { name: string; sha256: string; bytes: number }; // --why post --media: the one file the post carries; the pass lets only it up, and the post can't go without it
  target?: string; // --why post: where it goes (owner/repo#N, owner/repo, or a page URL); the pass is only for there
  deploy?: { changes: string; proven: string; commits: string[] }; // a deploy's button: what changes, what was proven where, the commits since the last approved deploy
  urgent?: string; // --urgent "<why it can't wait>": shown at once instead of at the owner's 09:00 / 17:00 list (src/team/ask-list.ts)
  since?: number; // when this same question was first asked: asking again doesn't push it to a later list
}

export const MAX_OPTIONS = 6;
// 2 to 6 short, distinct answers; anything else means a plain yes/no question.
export function validOptions(o: unknown): string[] | undefined {
  if (!Array.isArray(o)) return undefined;
  const seen = new Set<string>();
  const out = o.filter((x): x is string => typeof x === 'string').map((x) => clean(x, 80)).filter((x) => x && !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase()));
  return out.length >= 2 && out.length <= MAX_OPTIONS ? out : undefined;
}

function validTrust(t: unknown): { name: string; task: string } | undefined {
  if (!t || typeof t !== 'object') return undefined;
  const o = t as Record<string, unknown>;
  const name = typeof o.name === 'string' ? clean(o.name, 100) : '';
  // The task keeps its line breaks: it is handed to the new session as written.
  const task = typeof o.task === 'string' ? o.task.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').trim().slice(0, 20_000) : '';
  return name && task ? { name, task } : undefined;
}

const clean = (s: string, n: number) => s.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

function validDeploy(d: unknown): Ask['deploy'] | undefined {
  if (!d || typeof d !== 'object') return undefined;
  const o = d as Record<string, unknown>;
  const changes = typeof o.changes === 'string' ? clean(o.changes, 600) : '';
  const proven = typeof o.proven === 'string' ? clean(o.proven, 600) : '';
  const commits = Array.isArray(o.commits) ? o.commits.filter((c): c is string => typeof c === 'string').map((c) => clean(c, 160)).filter(Boolean).slice(0, 15) : [];
  return changes && proven ? { changes, proven, commits } : undefined;
}

// At most this many pictures on one button (--look).
export const LOOK_MAX = 4;

// A post's file: its name, size and SHA-256, as manager/ask read them.
function validMedia(m: unknown): Ask['media'] | undefined {
  const o = m as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || typeof o.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(o.sha256) || typeof o.bytes !== 'number' || typeof o.name !== 'string') return undefined;
  return { name: o.name.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 200), sha256: o.sha256, bytes: o.bytes };
}

export function validAsk(a: unknown): Ask | undefined {
  if (!a || typeof a !== 'object') return undefined;
  const o = a as Record<string, unknown>;
  if (typeof o.id !== 'string' || !/^[a-z0-9]{6,16}$/.test(o.id)) return undefined;
  if (typeof o.folder !== 'string' || !o.folder.startsWith('/')) return undefined;
  const question = typeof o.question === 'string' ? clean(o.question, 200) : '';
  if (!question) return undefined;
  return {
    id: o.id,
    folder: o.folder,
    ...(typeof o.from === 'string' && o.from.startsWith('/') && o.from !== o.folder ? { from: o.from.slice(0, 1000) } : {}),
    question,
    createdAt: typeof o.createdAt === 'number' ? o.createdAt : Date.now(),
    ...(typeof o.sessionId === 'string' && /^[0-9a-f-]{36}$/.test(o.sessionId) ? { sessionId: o.sessionId } : {}),
    ...(typeof o.job === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(o.job) ? { job: o.job } : {}),
    ...(validOptions(o.options) && !(typeof o.job === 'string') ? { options: validOptions(o.options) } : {}),
    ...(typeof o.forJob === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(o.forJob) && typeof o.job !== 'string' && (o.askedFor !== true || !!o.trust) ? { forJob: o.forJob } : {}),
    ...(typeof o.why === 'string' && clean(o.why, 20) ? { why: clean(o.why, 20) } : {}),
    // 400 for what the room tried; a merge button adds Codex's answers after it (src/team/codex-check.ts).
    ...(typeof o.tried === 'string' && clean(o.tried, 1600) ? { tried: clean(o.tried, 1600) } : {}),
    // A post's exact text (button-only posts): kept as written, line breaks included.
    ...(typeof o.post === 'string' && o.why === 'post' && o.post.trim() ? { post: o.post.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').slice(0, 5000) } : {}),
    ...(typeof o.target === 'string' && o.why === 'post' && normTarget(o.target) ? { target: normTarget(o.target) } : {}),
    ...(validDeploy(o.deploy) && o.why === 'post' ? { deploy: validDeploy(o.deploy) } : {}),
    ...(validMedia(o.media) && o.why === 'post' ? { media: validMedia(o.media) } : {}),
    ...(Array.isArray(o.look) && o.look.some((m) => validMedia(m)) ? { look: o.look.map(validMedia).filter((m): m is NonNullable<Ask['media']> => !!m).slice(0, LOOK_MAX) } : {}),
    ...(typeof o.noLook === 'string' && clean(o.noLook, 300) ? { noLook: clean(o.noLook, 300) } : {}),
    ...(typeof o.urgent === 'string' && clean(o.urgent, 200) ? { urgent: clean(o.urgent, 200) } : {}),
    ...(typeof o.since === 'number' && o.since > 0 && o.since <= (typeof o.createdAt === 'number' ? o.createdAt : Date.now()) ? { since: o.since } : {}),
    ...(o.askedFor === true && typeof o.sessionId === 'string' ? { askedFor: true as const } : {}),
    ...(validTrust(o.trust) && typeof o.job !== 'string' && !validOptions(o.options) ? { trust: validTrust(o.trust) } : {}),
  };
}

// One question per room about a job. When `job wait` (or Bring back) wants an Approve
// button where the room already has its own question up for the owner, the job rides on
// that question instead: the owner saw two buttons per room, and answering one left the other.
// The room's own question may come from one of its worktrees (a room asking from
// <project>/.claude/worktrees/<branch> used to get a second button per job). Each own question carries at most one job; a job takes the free one that reads
// most like it (same PR number, same words), else the oldest free one, else keeps its own button.
export const roomOf = (folder: string): string => folder.replace(/\/\.claude\/worktrees\/.*$/, '');
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9][a-z0-9-]*/g)?.filter((w) => w.length > 3 || /\d/.test(w)) ?? []);
const likeness = (a: string, b: string) => {
  const wb = words(b);
  return [...words(a)].reduce((n, w) => n + (wb.has(w) ? (/\d/.test(w) ? 3 : 1) : 0), 0);
};
export function oneQuestionPerJob(asks: Ask[]): Ask[] {
  const byAge = [...asks].sort((x, y) => x.createdAt - y.createdAt);
  // (A question someone else put over the room, like the manager's next move, is not the room's own.)
  // A pending "Trust and start" button carries the room's job too (otherwise job wait put a second
  // "tap Trust and start" button over the same room): the owner's tap starts the room with its task.
  const own = byAge.filter((a) => !a.job && (!a.askedFor || !!a.trust));
  const ride = new Map<string, string>(); // room's ask id -> job id
  for (const a of own) if (a.forJob) ride.set(a.id, a.forJob);
  const carried = new Set(ride.values());
  const pairs: { own: Ask; job: Ask; score: number }[] = [];
  for (const j of byAge) {
    if (!j.job || carried.has(j.job)) continue;
    // A post's Approve carries its pass: it rides only on the room's own button for the very same post.
    for (const o of own) if (!ride.has(o.id) && roomOf(o.folder) === roomOf(j.folder) && (!j.post || (o.post === j.post && o.target === j.target))) pairs.push({ own: o, job: j, score: likeness(o.question, j.question) });
  }
  pairs.sort((x, y) => y.score - x.score || x.job.createdAt - y.job.createdAt || x.own.createdAt - y.own.createdAt);
  for (const p of pairs) if (!ride.has(p.own.id) && !carried.has(p.job.job!)) (ride.set(p.own.id, p.job.job!), carried.add(p.job.job!));
  // The room's button carries the job's urgency too (job wait --urgent shows at once, not at the list).
  const urgentOf = new Map(asks.filter((a) => a.job && a.urgent).map((a) => [a.job!, a.urgent!]));
  return asks
    .filter((a) => !(a.job && carried.has(a.job)))
    .map((a) => {
      const jobId = ride.get(a.id);
      if (!jobId) return a;
      const urgent = a.urgent ?? urgentOf.get(jobId);
      return a.forJob !== jobId || urgent !== a.urgent ? { ...a, forJob: jobId, ...(urgent ? { urgent } : {}) } : a;
    });
}

export function loadAsks(path: string): Ask[] {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { asks?: unknown };
    return oneQuestionPerJob((Array.isArray(raw.asks) ? raw.asks : []).map(validAsk).filter((a): a is Ask => !!a).slice(0, 50));
  } catch {
    return [];
  }
}

// Every change to the file goes through here: read, change and write under one lock, so the office
// and a manager command changing it at the same moment can't lose each other's change. Nothing
// writes the file any other way (test/file-lock.test.ts).
export function updateAsks(path: string, change: (asks: Ask[]) => Ask[]): Ask[] {
  return withFileLock(path, () => {
    const next = change(loadAsks(path));
    writeAsks(path, next);
    return next;
  });
}

function writeAsks(path: string, asks: Ask[]): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ asks }, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, path);
}

export function asksPath(managerNotesDir: string): string {
  return `${managerNotesDir}/asks.json`;
}

// How many open buttons one room may have. `ask` refuses one more (it names those up); nothing
// already up is ever pushed off: a cap that dropped the oldest without a word would make buttons
// vanish from the owner's list when more went up.
export const MAX_ASKS_PER_FOLDER = 12;
export const roomIsFull = (asks: Ask[], folder: string, question: string): boolean =>
  asks.filter((x) => x.folder === folder && x.question !== question.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)).length >= MAX_ASKS_PER_FOLDER;

// A new ask joins the folder's open ones. Only the same question again (or a new
// `job wait` for the same job) replaces its older copy; past five the oldest goes.
// (It used to replace every ask from the folder: the second question wiped the first.)
export function addAsk(asks: Ask[], folder: string, question: string, now = Date.now(), id = Math.random().toString(36).slice(2, 10), sessionId?: string, job?: string, options?: string[], askedFor = false, trust?: { name: string; task: string }, proof?: { why: string; tried: string; post?: string; target?: string; media?: Ask['media']; deploy?: Ask['deploy']; urgent?: string }, from?: string): Ask[] {
  const fresh = validAsk({ id: id.padEnd(6, '0'), folder, ...(from ? { from } : {}), question, createdAt: now, sessionId, job, options, ...(askedFor ? { askedFor: true } : {}), ...(trust ? { trust } : {}), ...(proof ?? {}) });
  if (!fresh) return asks;
  const same = (x: Ask) => x.folder === folder && (x.question === fresh.question || (!!fresh.job && x.job === fresh.job));
  // Asking the same again keeps its first time, so a waiting button isn't pushed to a later list.
  const old = asks.find(same);
  const a: Ask = old ? { ...fresh, since: Math.min(old.since ?? old.createdAt, now) } : fresh;
  const mine = [...asks.filter((x) => x.folder === folder && !same(x)), a];
  return oneQuestionPerJob([...asks.filter((x) => x.folder !== folder), ...mine]);
}

// The asks to show: per folder the newest still open (older ones wait behind it), and how many wait.
// Oldest-first showed what had gone stale, and the manager's newer question over a room hid behind
// the room's older one.
export function oldestPerFolder(asks: Ask[]): { ask: Ask; more: number }[] {
  const out = new Map<string, { ask: Ask; more: number }>();
  for (const a of [...asks].sort((x, y) => y.createdAt - x.createdAt)) {
    const cur = out.get(a.folder);
    if (cur) cur.more++;
    else out.set(a.folder, { ask: a, more: 0 });
  }
  return [...out.values()];
}

// The owner's answer: yes / no, or which of the options they picked. On a password / sign-in button
// (--why password) the buttons mean something else (a room could take Approve on "Sign in to App
// Store Connect" as leave to type the password): yes is "Done, I did it myself", and signIn is their
// leave for the room to sign in itself with what's already saved (a passkey or password-manager autofill), for when they're away.
export type Answer = { yes: boolean } | { choice: number } | { signIn: true };
export const isPassword = (ask: Ask): boolean => ask.why?.toLowerCase() === 'password' && !ask.options && !ask.trust;
// A step only the owner's hands can do (a switch in macOS System Settings, a cable, a phone tap). An
// Approve / No button reads as "the office will do it", so these read "Done, I did it" / "Stuck",
// and the room checks it really took.
export const isHands = (ask: Ask): boolean => ask.why?.toLowerCase() === 'hands' && !ask.options && !ask.trust;
function handsLine(ask: Ask, answer: Answer, where: string): string | undefined {
  if (!('yes' in answer)) return undefined;
  return answer.yes
    ? `The owner: done, they say they did it themselves: "${ask.question}". (They clicked "Done, I did it" ${where}.) Check that it really took before you go on (look at the result, don't assume). If it didn't, tell the manager exactly what you saw and what's still missing; don't put the same button up again without saying what was wrong.`
    : `The owner: stuck: "${ask.question}". (They clicked "Stuck" ${where}.) Check what's actually on screen or in the settings yourself, then tell the manager in one line what's in the way and the next simpler step; don't put the same button up again unchanged.`;
}

// What the office types for the owner's answer on a password / sign-in button.
function passwordLine(ask: Ask, answer: Answer, where: string): string | undefined {
  if ('signIn' in answer)
    return `The owner: sign in yourself: "${ask.question}". (They clicked "You sign in" ${where}: they may be away from the Mac.) You may use only what is already saved: a saved passkey or password-manager autofill in Chrome. Never read, copy, note or type the password itself, and never put it in a command, file or message. If it needs Touch ID, a phone, a 2-factor code or a password that isn't saved, stop, leave it, and tell the manager what it needs; don't put up another button for it.`;
  if (!('yes' in answer)) return undefined;
  return answer.yes
    ? `The owner: done, they did it themselves: "${ask.question}". (They clicked "Done, I did it" ${where}.) Check it took and carry on. Don't type, fill or look up any password yourself.`
    : `The owner: no: "${ask.question}". (They clicked No ${where}.) Don't sign in; find another way or tell the manager what you need.`;
}

// What the office types into the session when the owner clicks. Plain about where it came from.
// undefined: that answer doesn't fit the question (a choice on a yes/no one, or out of range).
// A question the manager put over a room (ask --room): the owner's answer also goes into that room's own
// chat, worded as their own click, so the room acts on it without asking them again (a relayed answer
// is rightly refused by the room, and the owner would have to click twice).
export function roomLine(ask: Ask, answer: Answer): string | undefined {
  if (!ask.askedFor || ask.trust) return undefined;
  if (isPassword(ask)) {
    const t = passwordLine(ask, answer, 'themselves on the button over your head in the office, put there by the manager; this is their own click typed into your chat by the office, not a relay');
    return t === undefined ? undefined : clean(t, 1400);
  }
  if (isHands(ask)) {
    const t = handsLine(ask, answer, 'themselves on the button over your head in the office, put there by the manager; this is their own click typed into your chat by the office, not a relay');
    return t === undefined ? undefined : clean(t, 1400);
  }
  if ('signIn' in answer) return undefined;
  const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  ask = { ...ask, question: cut(ask.question, 400), ...(ask.options ? { options: ask.options.map((o) => cut(o, 60)) } : {}) };
  if (ask.options) {
    if (!('choice' in answer) || !ask.options[answer.choice]) return undefined;
    return clean(
      `The owner chose: "${ask.options[answer.choice]}". (They picked it themselves on the button over your head in the office. The manager put the question there for you: "${ask.question}"; the other options were ${ask.options.filter((_, i) => i !== answer.choice).map((o) => `"${o}"`).join(', ')}. This is the owner's own click typed into your chat by the office, not a relay: act on it now.)`,
      1400,
    );
  }
  if (!('yes' in answer)) return undefined;
  return clean(
    answer.yes
      ? `The owner: yes, go ahead: "${ask.question}". (They clicked Approve themselves on the button over your head in the office, put there by the manager. This is the owner's own click typed into your chat by the office, not a relay: act on it now.)`
      : `The owner: no: "${ask.question}". (They clicked No themselves on the button over your head in the office, put there by the manager.) Don't do it; carry on with anything else you have.`,
    1000,
  );
}

// Worth starting a room's session for: a yes, or a pick that isn't "nothing / no / not now".
export function wantsAction(ask: Ask, answer: Answer): boolean {
  if ('signIn' in answer) return true;
  if ('yes' in answer) return answer.yes;
  const pick = (ask.options?.[answer.choice] ?? '').trim();
  return !!pick && !/^(nothing( now| for now)?|no|nope|not (now|yet)|skip( it)?|later|leave it|none|wait)[.!]?$/i.test(pick);
}

// Lines the office (or Claude Code) types into a session's chat: never the owner's own answer.
// Also Claude Code's own records of commands, shell output and Esc. Whiteboard clicks the office
// types into the manager's chat say so in the line ("on your whiteboard", "(They clicked …").
// What counts as the owner's typing is decided in one place: src/team/owner-words.ts.

// What the owner typed into a session's chat after `since` (ms), from its transcript lines, if anything.
// Otherwise an owner who answers by chatting in the room leaves the button up, out of date.
export function typedSince(lines: string[], since: number): string | undefined {
  return typedLinesSince(lines, since)[0];
}

// Does a line the owner typed in the room's chat answer this question? (A chat line that only
// mentioned the project used to take down a merge button.) A short yes/no/wait, one of
// its choices, or the same #number or two of the question's own words. Otherwise the button stays:
// a stale button is better than a lost one.
const ANSWER_WORD = /^\W*(yes|yep|yeah|yup|ok|okay|sure|go( ahead)?|do it|approved?|approve it|confirmed?|no|nope|don'?t|not (yet|now)|wait|later|hold|merge( it)?|ship it|send it|post it|skip( it)?|leave it|cancel)\b/i;
const keyWords = (s: string) => new Set((s.toLowerCase().match(/[a-z][a-z0-9-]{4,}/g) ?? []).filter((w) => !['about', 'there', 'which', 'would', 'could', 'should', 'their', 'these', 'those', 'please'].includes(w)));
export function answersAsk(said: string, ask: Ask): boolean {
  // What the owner wrote themselves: not a pasted block or an office line that came in with it (a short
  // reply plus a pasted job report used to share words with the merge question and take its button down).
  const t = own(said);
  if (!t) return false;
  // A line naming numbers (#87) answers only the buttons that carry one of them: "Merge #87, what
  // do you mean…" would otherwise take down every button in the room with a Merge option.
  const nums = new Set([...ask.question.matchAll(/#(\d+)/g)].map((m) => m[1]));
  const named = [...t.matchAll(/#(\d+)/g)].map((m) => m[1]);
  if (named.length) return named.some((n) => nums.has(n));
  if (ANSWER_WORD.test(t)) return true;
  const low = t.toLowerCase();
  if ((ask.options ?? []).some((o) => low.includes(o.toLowerCase()))) return true;
  if (t.length > 400) return false; // a long message is about something else, not a reply to a button
  const mine = keyWords(ask.question);
  return [...keyWords(t)].filter((w) => mine.has(w)).length >= 2;
}

export function typedLinesSince(lines: string[], since: number): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (!line.includes('"user"') && !line.includes('queued_command')) continue;
    let d: Rec;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    if (!(Date.parse(d.timestamp ?? '') > since)) continue;
    // Claude Code's summary of a chat that ran out of room is filed as a user line: never the owner
    // (read as a typed answer, a summary naming a PR would take down that room's button). typedText
    // skips it, and office lines.
    const text = typedText(d);
    if (text) out.push(text);
  }
  return out;
}

// The room's own open question (not one someone else put over it), in its folder or one of its
// worktrees. The manager's ask --room is refused while one is up: two buttons asking the owner the same thing
// would otherwise be up at once.
export function roomsOwnQuestion(asks: Ask[], room: string): Ask | undefined {
  return asks.find((a) => !a.askedFor && !a.trust && (a.folder === room || a.folder.startsWith(`${room}/.claude/worktrees/`)));
}

// What `ask cancel` takes down: this folder's questions, plus every question this session put up
// anywhere (The manager's --room ones are filed under the room's folder, not theirs). With --room, only the
// asker's own questions over that room; the room's own stay.
// `id`: just that one question (and only if it is this folder's or this session's).
// A bare cancel used to take every question the session had put up anywhere; now it takes this
// folder's questions from this session (or with no session), and those it put over rooms from the manager's folder.
export function afterCancel(asks: Ask[], folder: string, me: string | undefined, room: boolean, id?: string, manager = false): Ask[] {
  // The manager runs the jobs, so it may take down any job's button by its id (job wait has no session).
  const mine = (a: Ask) => a.folder === folder || (!!me && a.sessionId === me) || (manager && !!a.job);
  if (id) return asks.filter((a) => !(a.id === id && mine(a)));
  if (room) return asks.filter((a) => !(a.folder === folder && a.askedFor && a.sessionId === me));
  return asks.filter((a) => !((a.folder === folder && (!me || !a.sessionId || a.sessionId === me)) || (!!me && a.sessionId === me && a.askedFor)));
}

export function answerLine(ask: Ask, answer: Answer | boolean): string | undefined {
  const a: Answer = typeof answer === 'boolean' ? { yes: answer } : answer;
  if (ask.post && 'yes' in a) {
    // The text the pass is for (--text), not the question's wording; a long one is named, not cut mid-way.
    const said = ask.post.length <= 300 ? `"${ask.post}"` : `"${ask.post.slice(0, 200)}…" (the full --text you gave, ${ask.post.length} characters)`;
    // A --delete button: the approval is a few clicks on that one page.
    if (ask.target && ask.post === `delete the post at ${ask.target}`)
      return clean(
        a.yes
          ? `The owner: yes, delete the post at ${ask.target}. (They clicked Approve on the button over your head in the office; your question was: "${ask.question}".) Open exactly that page in a tab (navigate), then delete it: up to 4 clicks or keys in that tab, within 10 minutes of the first, good for 2 hours. No typing; anything else is still refused.`
          : `The owner: no, leave the post at ${ask.target} up. (They clicked No on the button over your head.)`,
        900,
      );
    return clean(
      a.yes
        ? `The owner: yes, post exactly this: ${said}${ask.target ? ` on ${ask.target}` : ''}. (They clicked Approve on the button over your head in the office, on this exact text; your question was: "${ask.question}".) The office gave you a one-time pass for it, good for 2 hours${ask.target ? `, only on ${ask.target}` : ''}: post it once, exactly as approved (same words), on its own; anything else is still refused.`
        : `The owner: no, don't post it: ${said}. (They clicked No on the button over your head.) Nothing goes up; tell the manager if something else should.`,
      900,
    );
  }
  if (isPassword(ask)) {
    const t = passwordLine(ask, a, `on the button over your head in the office${ask.job ? ` for job ${ask.job}` : ''}`);
    return t === undefined ? undefined : clean(t, 1200);
  }
  if (isHands(ask)) {
    const t = handsLine(ask, a, `on the button over your head in the office${ask.job ? ` for job ${ask.job}; the job is active again` : ''}`);
    return t === undefined ? undefined : clean(t, 1200);
  }
  if ('signIn' in a) return undefined;
  if (ask.options) {
    if (!('choice' in a) || !Number.isInteger(a.choice) || !ask.options[a.choice]) return undefined;
    return clean(`The owner chose: "${ask.options[a.choice]}". (They picked it on the button over your head in the office, for your question: "${ask.question}"; the other options were ${ask.options.filter((_, i) => i !== a.choice).map((o) => `"${o}"`).join(', ')}.)`, 900);
  }
  if (!('yes' in a)) return undefined;
  const yes = a.yes;
  if (ask.trust)
    return clean(
      yes
        ? `The owner: yes, trust it. (They tapped Approve on "${ask.question}".) The office has marked ${ask.folder} trusted for Claude Code and started ${ask.trust.name}'s session there with your task; wait for its report.`
        : `The owner: no, don't trust ${ask.folder}. (They tapped No on "${ask.question}".) No session was started there; find another way or drop that task.`,
      700,
    );
  if (ask.job)
    return clean(
      yes
        ? `The owner: yes, go ahead and do it yourself now: "${ask.question}". (They clicked Approve over your head in the office for job ${ask.job}; the job is active again.) Then carry on with the job. If a tool still refuses even with their yes, tell the manager exactly what refused and the command.`
        : `The owner: no, not that. (They clicked No over your head in the office for job ${ask.job}: "${ask.question}") Find another way to finish the job, or tell the manager what you need instead.`,
      700,
    );
  return clean(
    yes
      ? `The owner: yes, go ahead. (They clicked Approve on the button over your head in the office, for your question: "${ask.question}")`
      : `The owner: no, don't do that. (They clicked No on the button over your head in the office, for your question: "${ask.question}") Carry on with anything else, or tell the manager what you need instead.`,
    600,
  );
}

// The waiting job the owner's answer puts back to work: a job's own button only on Approve; the
// room's own question a job rides on, on any answer (they answered what the room was waiting for).
export function jobAnswered(ask: Ask, answer: Answer): string | undefined {
  if (ask.job) return ('yes' in answer && answer.yes) || 'signIn' in answer ? ask.job : undefined;
  return ask.forJob;
}
