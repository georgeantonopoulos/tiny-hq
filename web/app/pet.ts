// A room's walking helper (a prop with "walks": true in its look): the rules for where it goes.
// It looks after its own room's lead and your manager: whoever has been busy longest, past
// TIRED_MS without a break, gets a visit (at most one per HELP_GAP_MS each). Otherwise, now
// and then, it pootles about its own room, or pays a visit to another room on the floor.

export const TIRED_MS = 15 * 60_000; // busy this long without a break counts as tired
export const HELP_GAP_MS = 30 * 60_000; // one visit per person per half hour at most
export const STAY_MS = 15_000; // how long it stays beside them
export const STROLL_MS = [3 * 60_000, 6 * 60_000] as const; // between little walks
export const VISIT_ODDS = 0.5; // a little walk is a visit to another room this often

// Where a walk goes: another project room or your manager's (any of them, by `pick` in 0..1), or
// undefined to stay in its own room.
export function visitTo<R extends { id: string; kind: string }>(rooms: readonly R[], own: string, roll: number, pick: number): R | undefined {
  if (roll >= VISIT_ODDS) return undefined;
  const others = rooms.filter((r) => r.id !== own && (r.kind === 'project' || r.kind === 'manager'));
  return others.length ? others[Math.min(others.length - 1, Math.floor(pick * others.length))] : undefined;
}

export const VISIT_LINES = ['Hello!', 'Just visiting!', 'Hi there!', 'Nice room!'];

// Who to go and help now, if anyone: the one busy longest of those it looks after.
export function tiredOne(
  looksAfter: readonly string[],
  busySince: ReadonlyMap<string, number>,
  helpedAt: ReadonlyMap<string, number>,
  now: number,
): string | undefined {
  let best: string | undefined;
  let since = Infinity;
  for (const id of looksAfter) {
    const s = busySince.get(id);
    if (s === undefined || now - s < TIRED_MS) continue;
    if (now - (helpedAt.get(id) ?? -Infinity) < HELP_GAP_MS) continue;
    if (s < since) {
      since = s;
      best = id;
    }
  }
  return best;
}

// Its three looks while walking, from the prop's 1-3 frames: standing, then two steps.
export function petFrame<T>(frames: readonly T[], f: 'idle' | 'blink' | 'stepA' | 'stepB'): T {
  if (f === 'stepA') return frames[1 % frames.length]!;
  if (f === 'stepB') return frames[2 % frames.length]!;
  return frames[0]!;
}

export const COCOA_LINES = ['Cocoa time!', 'Here, a warm cocoa for you!', 'Take a little break!', 'Fresh cocoa, just for you!'];
