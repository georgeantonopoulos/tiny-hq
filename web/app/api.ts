// Talks to the daemon. The token arrives in the URL #fragment (never sent to a
// server), is kept for this tab (or, on a paired phone, on that device), and goes in a header.

import type { QuickLink } from './quick-links.ts';
import type { Floor } from '../../src/office/layout.ts';
import { validGag, type Gag } from './whimsy.ts';
import { validFlair } from './flair-kit.ts';

const KEY = 'cm-token';
// Over Tailscale the key belongs to this paired device, so it's kept
// across visits; on the Mac it lives only as long as the tab.
export const isRemote = (): boolean => !['127.0.0.1', 'localhost'].includes(location.hostname);
const store = (): Storage => (isRemote() ? localStorage : sessionStorage);

// Signs in with the one-time #code from `tiny-hq open`, or reuses this tab's token.
export async function takeToken(): Promise<string | null> {
  const m = /code=([a-f0-9]{48})/.exec(location.hash);
  if (m?.[1]) {
    history.replaceState(null, '', location.pathname + location.search);
    const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: m[1] }) });
    if (r.ok) store().setItem(KEY, ((await r.json()) as { token: string }).token);
  }
  return store().getItem(KEY);
}

export function forgetToken(): void {
  store().removeItem(KEY);
}

// Only Tiny HQ's own "this key is unknown" (401) is an AuthError. A 403 over Tailscale means the
// request reached the Mac without the owner's Tailscale name on it (a laptop waking up, a VPN in the
// way): a passing fault, so the page keeps its key and tries again (one such answer used to wipe
// the MacBook's key and it had to be paired again, three times in a month).
export class AuthError extends Error {}

export class Api {
  private readonly token: string;

  constructor(token: string) {
    this.token = token;
  }

  // A picture from someone's last message, as a page-local URL; undefined if it's gone.
  async saidImage(who: string, i: number): Promise<string | undefined> {
    try {
      const r = await fetch(`/api/said-image?who=${encodeURIComponent(who)}&i=${i}`, { headers: this.headers() });
      return r.ok ? URL.createObjectURL(await r.blob()) : undefined;
    } catch {
      return undefined;
    }
  }

  // A prop's page from a room's own folder: its name and the signed link the sealed frame loads (web/app/room-page.ts).
  async roomPage(folder: string, n: number): Promise<{ name: string; url: string } | undefined> {
    try {
      const r = await fetch(`/api/room-page?room=${encodeURIComponent(folder)}&n=${n}`, { headers: this.headers() });
      if (!r.ok) return undefined;
      const j = (await r.json()) as { name?: unknown; url?: unknown };
      return typeof j.url === 'string' && j.url.startsWith('/room-page?') ? { name: typeof j.name === 'string' ? j.name : '', url: j.url } : undefined;
    } catch {
      return undefined;
    }
  }

  // Finder opens at a path the owner clicked; false when it's gone or outside their folders.
  async reveal(path: string): Promise<boolean> {
    try {
      const r = await fetch('/api/reveal', { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ path }) });
      return r.ok;
    } catch {
      return false;
    }
  }

  // The stay-awake switch: read it, or set it. undefined when the Mac can't be reached.
  async awake(on?: boolean): Promise<{ on: boolean; since?: number } | undefined> {
    try {
      const r = on === undefined
        ? await fetch('/api/awake', { headers: this.headers() })
        : await fetch('/api/awake', { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ on }) });
      return r.ok ? ((await r.json()) as { on: boolean; since?: number }) : undefined;
    } catch {
      return undefined;
    }
  }

  // The still frame of the file a post button carries, as a page-local URL. One fetch per
  // file: the still is named by the file's fingerprint, so it never changes.
  private readonly stills = new Map<string, Promise<string | undefined>>();
  askStill(sha: string): Promise<string | undefined> {
    let got = this.stills.get(sha);
    if (!got) {
      got = fetch(`/api/ask-still?sha=${encodeURIComponent(sha)}`, { headers: this.headers() })
        .then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : undefined))
        .catch(() => undefined);
      got.then((u) => u === undefined && this.stills.delete(sha));
      this.stills.set(sha, got);
    }
    return got;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { authorization: `Bearer ${this.token}`, ...extra };
  }

  async floor(refresh = false): Promise<Floor> {
    const r = await fetch(`/api/floor${refresh ? '?refresh=1' : ''}`, { headers: this.headers() });
    if (r.status === 401) throw new AuthError(`floor: ${r.status}`);
    if (!r.ok) throw new Error(`floor: ${r.status}`);
    return (await r.json()) as Floor;
  }

  // The manager's timetable: the scheduled tasks the office runs for them.
  async schedule(): Promise<{ tasks: import('./timetable.ts').TimetableTask[] } | { error: string }> {
    try {
      const r = await fetch('/api/schedule', { headers: this.headers() });
      if (!r.ok) return { error: `refused (${r.status})` };
      return (await r.json()) as { tasks: import('./timetable.ts').TimetableTask[] };
    } catch {
      return { error: "couldn't reach the Mac" };
    }
  }

  async setScheduleEnabled(id: string, enabled: boolean): Promise<{ ok: true } | { error: string }> {
    try {
      const r = await fetch(`/api/schedule/${encodeURIComponent(id)}`, { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ enabled }) });
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      return r.ok ? { ok: true } : { error: body.error ?? `refused (${r.status})` };
    } catch {
      return { error: "couldn't reach the Mac" };
    }
  }

  // The office's written happenings (Haiku's pool); [] when there are none or the Mac is away.
  // The quick links along the bottom of the floor.
  async links(): Promise<QuickLink[]> {
    try {
      const r = await fetch('/api/links', { headers: this.headers() });
      if (!r.ok) return [];
      const list = ((await r.json()) as { links?: QuickLink[] }).links ?? [];
      return Array.isArray(list) ? list.filter((l) => l && typeof l.name === 'string' && typeof l.url === 'string' && /^https?:\/\//i.test(l.url)) : [];
    } catch {
      return [];
    }
  }

  // Start a quick link's program on the Mac (if it isn't running) and wait until its page answers.
  async launchLink(name: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const r = await fetch(`/api/links/launch/${encodeURIComponent(name)}`, { method: 'POST', headers: this.headers() });
      return (await r.json()) as { ok: boolean; error?: string };
    } catch {
      return { ok: false, error: "couldn't reach the Mac" };
    }
  }

  async gags(): Promise<Gag[]> {
    try {
      const r = await fetch('/api/gags', { headers: this.headers() });
      if (!r.ok) return [];
      const list = ((await r.json()) as { gags?: unknown[] }).gags ?? [];
      return list.map(validGag).filter((g): g is Gag => !!g);
    } catch {
      return [];
    }
  }

  // Each room's flair, by project folder; anything that doesn't pass the kit's check is left out.
  async flair(): Promise<Record<string, import('./flair-kit.ts').Flair>> {
    try {
      const r = await fetch('/api/flair', { headers: this.headers() });
      if (!r.ok) return {};
      const raw = (await r.json()) as Record<string, unknown>;
      const out: Record<string, import('./flair-kit.ts').Flair> = {};
      for (const [k, v] of Object.entries(raw ?? {})) {
        const f = validFlair(v);
        if (f) out[k] = f;
      }
      return out;
    } catch {
      return {};
    }
  }

  // The usage board: the usage meter's last reading for Claude and Codex (empty with no meter).
  async usage(): Promise<import('./topbar.ts').Meter[] | undefined> {
    try {
      const r = await fetch('/api/usage', { headers: this.headers() });
      return r.ok ? ((await r.json()) as { meters: import('./topbar.ts').Meter[] }).meters : undefined;
    } catch {
      return undefined;
    }
  }

  // The office's microphone: what the owner said, typed into the manager's chat. null: done; string: what went wrong.
  async say(text: string): Promise<string | null> {
    try {
      const r = await fetch('/api/say', { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ text }) });
      if (r.ok) return null;
      return ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `refused (${r.status})`;
    } catch {
      return "couldn't reach the Mac";
    }
  }

  // Your manager's whiteboard: their notebook, goals, and structured tasks per room.
  async board(): Promise<{ notebook: string; updatedAt: number; jobs?: BoardJob[]; dismissed?: DismissedItem[]; goals?: Record<string, string>; shares?: Record<string, number>; office?: string[] } | { error: string }> {
    try {
      const r = await fetch('/api/board', { headers: this.headers() });
      if (!r.ok) return { error: `refused (${r.status})` };
      return (await r.json()) as { notebook: string; updatedAt: number; jobs?: BoardJob[]; dismissed?: DismissedItem[]; goals?: Record<string, string>; shares?: Record<string, number>; office?: string[] };
    } catch {
      return { error: "couldn't reach the Mac" };
    }
  }

  // Who has a running Claude session: "manager" for the manager, "lead:<room>" per project.
  // ...and the last thing each said (the manager's speech bubble).
  async sessions(): Promise<{ sessions: Record<string, 'busy' | 'idle'>; models: Record<string, string>; said: Record<string, { text: string; at: string; to?: string; images?: number }>; waiting: Record<string, { kind: string; text: string }>; asks: Record<string, { id: string; question: string; more?: number; options?: string[]; tried?: string; password?: boolean; post?: string; target?: string; media?: string; still?: string; deploy?: { changes: string; proven: string; commits: string[] }; held?: number }>; lastDone?: number; deskUnread: number; coffee?: { at: number; who: { id: string; name: string; line: string }[] }; pingpong?: { at: number; players?: string[] }; build?: string }> {
    const r = await fetch('/api/sessions', { headers: this.headers() });
    if (r.status === 401) throw new AuthError(`sessions: ${r.status}`);
    if (!r.ok) throw new Error(`sessions: ${r.status}`); // the page keeps what it last knew
    const body = (await r.json()) as { sessions: Record<string, 'busy' | 'idle'>; models?: Record<string, string>; said?: Record<string, { text: string; at: string; to?: string; images?: number }>; waiting?: Record<string, { kind: string; text: string }>; asks?: Record<string, { id: string; question: string; more?: number; options?: string[]; tried?: string; password?: boolean; post?: string; target?: string; media?: string; still?: string }>; lastDone?: number; deskUnread?: number; coffee?: { at: number; who: { id: string; name: string; line: string }[] }; pingpong?: { at: number; players?: string[] }; build?: string };
    return { sessions: body.sessions, models: body.models ?? {}, said: body.said ?? {}, waiting: body.waiting ?? {}, asks: body.asks ?? {}, ...(body.lastDone ? { lastDone: body.lastDone } : {}), deskUnread: body.deskUnread ?? 0, ...(body.coffee ? { coffee: body.coffee } : {}), ...(body.pingpong ? { pingpong: body.pingpong } : {}), ...(body.build ? { build: body.build } : {}) };
  }

  // The coffee room's board: what the rooms learned and shared.
  async coffeeRemove(id: string): Promise<string | null> {
    const r = await fetch(`/api/coffee/${encodeURIComponent(id)}/remove`, { method: 'POST', headers: this.headers() }).catch(() => null);
    if (!r) return "couldn't reach the Mac";
    return r.ok ? null : ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `refused (${r.status})`;
  }
  async coffee(): Promise<{ html: string; tips: number; waiting?: number; twoRooms?: boolean; list?: { id: string; kind: string; text: string; from: string; seen: number }[]; lastAt?: number } | { error: string }> {
    try {
      const r = await fetch('/api/coffee', { headers: this.headers() });
      if (!r.ok) return { error: `refused (${r.status})` };
      return (await r.json()) as { html: string; tips: number; waiting?: number; twoRooms?: boolean; list?: { id: string; kind: string; text: string; from: string; seen: number }[]; lastAt?: number };
    } catch {
      return { error: "couldn't reach the Mac" };
    }
  }

  // The owner's desk: the list of reports, and one report as a page (opening it marks it read).
  async desk(): Promise<import('./desk.ts').DeskTree | { error: string }> {
    try {
      const r = await fetch('/api/desk', { headers: this.headers() });
      if (!r.ok) return { error: `refused (${r.status})` };
      return (await r.json()) as import('./desk.ts').DeskTree;
    } catch {
      return { error: "couldn't reach the Mac" };
    }
  }
  // The owner clicks Action on a whiteboard suggestion: the manager gets it to hand out.
  async boardAction(room: string, next: string): Promise<{ ok: true } | { error: string }> {
    const r = await fetch('/api/board/action', { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ room, next }) }).catch(() => null);
    if (!r) return { error: "Couldn't reach the Mac." };
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    return r.ok ? { ok: true } : { error: body.error ?? `refused (${r.status})` };
  }

  // The owner sets (or clears, with '') a room's goal on the whiteboard; the manager is told.
  async boardGoal(folder: string, goal: string): Promise<{ ok: true } | { error: string }> {
    const r = await fetch('/api/board/goal', { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ folder, goal }) }).catch(() => null);
    if (!r) return { error: "Couldn't reach the Mac." };
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    return r.ok ? { ok: true } : { error: body.error ?? `refused (${r.status})` };
  }

  // The owner clicks 1-click Go on a proposed task on the whiteboard: starts it directly in the room.
  async boardStart(jobId: string): Promise<{ ok: true } | { error: string }> {
    const r = await fetch('/api/board/start', { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ jobId }) }).catch(() => null);
    if (!r) return { error: "Couldn't reach the Mac." };
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    return r.ok ? { ok: true } : { error: body.error ?? `refused (${r.status})` };
  }

  // The owner clicks × on a whiteboard suggestion or job: not to be actioned; the manager is told.
  // undo: the owner brings it back from the Dismissed list.
  async boardDismiss(room: string, text: string, job?: string, undo = false): Promise<{ ok: true } | { error: string }> {
    const r = await fetch('/api/board/dismiss', { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ room, text, ...(job ? { job } : {}), ...(undo ? { undo: true } : {}) }) }).catch(() => null);
    if (!r) return { error: "Couldn't reach the Mac." };
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    return r.ok ? { ok: true } : { error: body.error ?? `refused (${r.status})` };
  }

  // The owner answers a question over someone's head: yes / no, or the option they picked.
  async answer(id: string, answer: { yes: boolean } | { choice: number } | { signIn: true } | { ignore: true }): Promise<{ ok: true } | { error: string }> {
    const r = await fetch(`/api/asks/${encodeURIComponent(id)}`, { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify(answer) }).catch(() => null);
    if (!r) return { error: "Couldn't reach the Mac." };
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    return r.ok ? { ok: true } : { error: body.error ?? `refused (${r.status})` };
  }

  // The owner picks the model for a room's Claude.
  async setModel(projectPath: string, model: string): Promise<{ applied: 'now' | 'next' } | { error: string }> {
    const r = await fetch('/api/model', { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ projectPath, model }) }).catch(() => null);
    if (!r) return { error: "Couldn't reach the Mac." };
    const body = (await r.json().catch(() => ({}))) as { applied?: 'now' | 'next'; error?: string };
    return r.ok && body.applied ? { applied: body.applied } : { error: body.error ?? `refused (${r.status})` };
  }

  // A terminal on a project's Claude Code session (joins the live one, or starts one).
  // `confirm`: the owner said yes on the phone (the daemon asks for it on every remote open).
  // `trust`: the owner clicked "Trust and open" for a folder Claude Code doesn't trust yet.
  async openTerminal(projectPath: string, mode: 'join' | 'new' | 'resume', cols: number, rows: number, confirm = false, trust = false): Promise<{ termId: string; session: string; fresh: boolean } | { error: string; confirm?: boolean; trust?: boolean }> {
    let r: Response;
    try {
      r = await fetch('/api/term/open', { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ projectPath, mode, cols, rows, ...(confirm ? { confirm: true } : {}), ...(trust ? { trust: true } : {}) }) });
    } catch (err) {
      return { error: `couldn't reach the Mac (${String((err as Error)?.message ?? err)})` };
    }
    const body = (await r.json().catch(() => ({}))) as { termId?: string; session?: string; fresh?: boolean; error?: string; confirm?: boolean; trust?: boolean };
    if (!r.ok || !body.termId) return { error: body.error ?? `refused (${r.status})`, ...(body.confirm ? { confirm: true } : {}), ...(body.trust ? { trust: true } : {}) };
    return { termId: body.termId, session: body.session ?? '', fresh: !!body.fresh };
  }

  termSend(termId: string, what: 'input' | 'resize' | 'close', body: Record<string, unknown> = {}): Promise<Response> {
    return fetch(`/api/term/${termId}/${what}`, { method: 'POST', headers: this.headers({ 'content-type': 'application/json' }), body: JSON.stringify(body) });
  }

  // An image pasted or dropped on the terminal: the Mac saves it and pastes its path into Claude.
  // A file attached from the page (paperclip, or a dropped/pasted document): same, any allowed type.
  termFile(termId: string, file: File): Promise<Response> {
    return fetch(`/api/term/${termId}/file`, { method: 'POST', headers: this.headers({ 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(file.name || 'file') }), body: file });
  }

  termImage(termId: string, image: Blob): Promise<Response> {
    return fetch(`/api/term/${termId}/image`, { method: 'POST', headers: this.headers({ 'content-type': image.type }), body: image });
  }

  // Streams the terminal's output until it ends or `signal` aborts.
  async termStream(termId: string, onData: (chunk: string) => void, signal: AbortSignal): Promise<void> {
    const r = await fetch(`/api/term/${termId}/stream`, { headers: this.headers(), signal });
    if (!r.ok || !r.body) return;
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += value;
      let at: number;
      while ((at = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, at);
        buf = buf.slice(at + 2);
        if (frame.startsWith('event: exit')) return;
        const line = frame.split('\n').find((l) => l.startsWith('data: '));
        if (line) onData(JSON.parse(line.slice(6)) as string);
      }
    }
  }
}

// Something the owner dismissed on the whiteboard (they can bring it back).
export interface DismissedItem {
  room: string;
  text: string;
  job?: string;
  at: number;
}

// A task on the whiteboard: active, waiting, ready for check, or proposed for 1-click Go.
export interface BoardJob {
  id: string;
  room: string;
  folder?: string;
  title: string;
  done: string;
  status: string;
  waitingFor?: string;
  buttonUp?: boolean; // waiting jobs: false once the owner answered or closed its button
  holdFor?: string; // waiting on an outside event until holdUntil (not on the owner)
  holdUntil?: number;
  auto?: true; // opened by Tiny HQ from the owner's typing in the room
  readyProof?: string; // verification note when marked ready
  items?: { text: string; done?: boolean; proof?: string }[]; // checklist items
  check?: ReturnType<typeof import('../../src/team/work-check.ts').boardCheck>; // Tiny HQ's work check (src/team/work-check.ts)
}
