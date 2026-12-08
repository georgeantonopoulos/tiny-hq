// Outings the floor starts by itself, with no model and no server: a table tennis match and the
// food truck parking outside, and a coffee room visit. Matches used to need manager/pingpong, so
// none happened unless someone typed it.
// Pure dice rolls, one per minute, so the rule is testable in Node; office.ts plays them.

export const OUTINGS = ['pingpong', 'truck', 'coffee'] as const;
export type Outing = (typeof OUTINGS)[number];

// The least time between two of the same outing, in ms.
export const OUTING_REST: Record<Outing, number> = {
  pingpong: 45 * 60_000,
  truck: 3 * 60 * 60_000,
  coffee: 50 * 60_000,
};

// The chance, per minute's roll, that an outing starts now (0 = not now). A match comes about once
// an hour once rested; the truck at lunch most days, now and then again in the afternoon or
// evening, never in the morning or at night.
export function chance(kind: Outing, hour: number): number {
  if (kind === 'pingpong') return 1 / 40;
  if (kind === 'coffee') return hour >= 7 ? 1 / 30 : 0; // a quiet chat by the machine, not in the small hours
  if (hour < 11.5 || hour >= 22) return 0;
  if (hour < 14) return 1 / 15;
  return 1 / 900;
}

// The outing to start at `now`, or none. `last`: when each last started (from any device's page
// or a called match). At most one per roll.
export function rollOuting(now: Date, last: Partial<Record<Outing, number>>, rnd: () => number): Outing | undefined {
  const hour = now.getHours() + now.getMinutes() / 60;
  for (const kind of OUTINGS) {
    if (now.getTime() - (last[kind] ?? 0) < OUTING_REST[kind]) continue;
    if (rnd() < chance(kind, hour)) return kind;
  }
  return undefined;
}

// What people say at the truck, and what they carry back.
export const TRUCK_NAMES = ['Taco Loco', 'Bao Down', 'The Rolling Gyro', 'Pasta la Vista', 'Wok This Way', 'Curry Up'];
export const ORDERS = ['🌮 Two tacos, extra salsa.', '🥙 A gyro with everything.', '🍜 Noodles, please. Spicy.', '🍔 One burger, no pickles.', '🌯 The big burrito.', '🥟 Six dumplings to go.', '🍟 Just chips. It’s been a day.'];
export const CALLS = ['🚚 Food truck’s outside!', '🚚 Is that a food truck?', '🚚 Lunch has arrived.'];

// A coffee break the floor starts itself: canned little chats, no model. Line i is said by person
// i (wrapping round), so a chat works with two or three people.
export const CHATS: string[][] = [
  ['☕ Flat white?', '☕ Make it a double.', '☕ Long morning?', '☕ Long week.'],
  ['☕ Did the tests pass?', '☕ Eventually.', '☕ Eventually counts.'],
  ['☕ Who finished the oat milk?', '☕ Not me.', '☕ Suspicious.'],
  ['☕ This machine is louder than my build.', '☕ And slower.', '☕ But nicer.'],
  ['☕ Five minutes, then back to it.', '☕ Ten.', '☕ Deal.'],
  ['☕ Anyone tried the new beans?', '☕ Fruity.', '☕ That’s a polite word for it.'],
  ['☕ I refactored my desk.', '☕ Looks the same.', '☕ It’s cleaner inside.'],
  ['☕ Coffee number three.', '☕ Who’s counting?', '☕ The machine is.'],
];
