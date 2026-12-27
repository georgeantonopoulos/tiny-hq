// What Tiny HQ says at a glance: how a room is doing, who needs the owner, how big
// a name has to be to read, and which room an arrow key goes to. Plain rules with no
// browser in them, so test/glance.test.ts can check them.

export type RoomState = 'stuck' | 'asks' | 'working' | 'ready' | 'asleep';

export type PersonNow = {
  session?: 'busy' | 'idle'; // none: nobody is at the desk
  blocked?: boolean; // stopped at a permission prompt
  asks?: boolean; // a question for the owner, one that isn't kept for later
};

const ORDER: RoomState[] = ['stuck', 'asks', 'working', 'ready', 'asleep'];

export function personState(p: PersonNow): RoomState {
  if (p.blocked) return 'stuck';
  if (p.asks) return 'asks';
  if (p.session === 'busy') return 'working';
  return p.session ? 'ready' : 'asleep';
}

// A room is as pressing as the most pressing person in it.
export function roomState(people: PersonNow[]): RoomState {
  const states = people.map(personState);
  return ORDER.find((s) => states.includes(s)) ?? 'asleep';
}

export const STATE_WORDS: Record<RoomState, string> = {
  stuck: 'stuck, needs your OK',
  asks: 'has a question for you',
  working: 'working',
  ready: 'awake, nothing to do',
  asleep: 'asleep',
};

// ---- the strip in the top bar ----

export type Waiting = { id: string; room: string; kind: 'stuck' | 'asks' | 'news'; text: string };
export type Chip = { kind: 'stuck' | 'asks' | 'news' | 'working'; ids: string[]; room: string; words: string; title: string };

// Everyone who needs an answer gets a chip of their own, the stuck ones first. News and
// work under way are one chip each: a tap goes round them one at a time.
export function chips(waiting: Waiting[], working: { id: string; room: string }[]): Chip[] {
  const out: Chip[] = [];
  for (const kind of ['stuck', 'asks'] as const) {
    for (const w of waiting) {
      if (w.kind !== kind) continue;
      const words = kind === 'stuck' ? 'is stuck' : 'asks';
      out.push({ kind, ids: [w.id], room: w.room, words, title: w.text ? `${w.room} ${words}: ${w.text}` : `${w.room} ${words}` });
    }
  }
  const several = (kind: 'news' | 'working', list: { id: string; room: string }[], one: string, many: string) => {
    if (!list.length) return;
    const names = list.map((l) => l.room).join(', ');
    if (list.length === 1) out.push({ kind, ids: [list[0]!.id], room: list[0]!.room, words: one, title: `${names} ${one}` });
    else out.push({ kind, ids: list.map((l) => l.id), room: String(list.length), words: many, title: `${list.length} ${many}: ${names}` });
  };
  several('news', waiting.filter((w) => w.kind === 'news'), 'has news', 'with news');
  several('working', working, 'is working', 'working');
  return out;
}

// The next one round, after the one last shown.
export function nextOf(ids: string[], last: string | undefined): string | undefined {
  return ids[(last === undefined ? 0 : ids.indexOf(last) + 1) % (ids.length || 1)];
}

// ---- names that stay readable when the floor is zoomed out ----

export const NAME_PX = 11; // what a name should measure on screen

// How much to enlarge a name (drawn at `size`, `w` x `h` on the floor) at this zoom.
// Never smaller than drawn, never wider than its wall or much taller than it.
export function nameScale(zoom: number, size: number, label: { w: number; h: number }, wall: { w: number; h: number }): number {
  if (!(zoom > 0) || !label.w || !label.h) return 1;
  return Math.max(1, Math.min(NAME_PX / (size * zoom), wall.w / label.w, wall.h / label.h));
}

// ---- arrow keys between rooms ----

export type Dir = 'left' | 'right' | 'up' | 'down';
export type Box = { id: string; x: number; y: number; w: number; h: number };

// The room an arrow key goes to: past this one's edge in that direction, one level with it
// if there is one, else the nearest with sideways distance counted double.
export function nextRoom(rooms: Box[], from: string, dir: Dir): string | undefined {
  const cur = rooms.find((r) => r.id === from);
  if (!cur) return undefined;
  const flat = dir === 'left' || dir === 'right';
  const start = (r: Box) => (flat ? r.x : r.y);
  const end = (r: Box) => (flat ? r.x + r.w : r.y + r.h);
  const s2 = (r: Box) => (flat ? r.y : r.x);
  const e2 = (r: Box) => (flat ? r.y + r.h : r.x + r.w);
  const ahead = dir === 'right' || dir === 'down';
  const gap = (r: Box) => (ahead ? start(r) - end(cur) : start(cur) - end(r));
  const off = (r: Box) => Math.abs((s2(r) + e2(r)) / 2 - (s2(cur) + e2(cur)) / 2);
  const score = (r: Box) => gap(r) + 2 * off(r);
  const there = rooms.filter((r) => r !== cur && gap(r) >= -0.5);
  const level = there.filter((r) => s2(r) < e2(cur) && e2(r) > s2(cur));
  const pick = level.length ? level : there;
  return pick.sort((a, b) => score(a) - score(b))[0]?.id;
}
