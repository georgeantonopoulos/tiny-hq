import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chance, CHATS, OUTING_REST, rollOuting, type Outing } from '../web/app/outings.ts';
import { seeded } from '../web/app/ambience.ts';

const at = (h: number, m = 0) => new Date(2026, 11, 5, h, m);

// A day of rolls, a minute apart, as the page makes them: how often each outing comes.
function day(rnd: () => number): Record<Outing, number[]> {
  const seen: Record<Outing, number[]> = { pingpong: [], truck: [], coffee: [] };
  const last: Partial<Record<Outing, number>> = {};
  for (let min = 0; min < 24 * 60; min++) {
    const now = at(0, min);
    const kind = rollOuting(now, last, rnd);
    if (kind) {
      seen[kind].push(now.getHours() + now.getMinutes() / 60);
      last[kind] = now.getTime();
    }
  }
  return seen;
}

test('table tennis happens by itself through the day, never closer than its rest', () => {
  const counts: number[] = [];
  for (let seed = 1; seed <= 30; seed++) {
    const { pingpong } = day(seeded(seed));
    counts.push(pingpong.length);
    for (let i = 1; i < pingpong.length; i++) assert.ok(Math.round((pingpong[i]! - pingpong[i - 1]!) * 60) * 60_000 >= OUTING_REST.pingpong);
  }
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
  assert.ok(mean >= 10 && mean <= 24, `about one match an hour or so, got ${mean} a day`);
});

test('the food truck comes most days, mostly at lunch, never in the morning or at night', () => {
  let days = 0;
  let lunch = 0;
  let all = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { truck } = day(seeded(seed));
    if (truck.length) days++;
    for (const h of truck) {
      assert.ok(h >= 11.5 && h < 22, `truck at ${h}`);
      if (h >= 11.5 && h < 14) lunch++;
      all++;
    }
    assert.ok(truck.length <= 5);
  }
  assert.ok(days >= 54, `most days, got ${days}/60`);
  assert.ok(lunch / all > 0.5, 'mostly at lunch');
  assert.equal(chance('truck', 3), 0);
  assert.equal(chance('truck', 9), 0);
});

test('an outing that just came is not rolled again', () => {
  const now = at(12, 30);
  assert.equal(rollOuting(now, { pingpong: now.getTime() - 60_000, truck: now.getTime() - 60_000, coffee: now.getTime() - 60_000 }, () => 0), undefined);
  assert.equal(rollOuting(now, {}, () => 0), 'pingpong');
});

test('coffee chats come through the day and evening, never in the small hours, each a real chat', () => {
  const counts: number[] = [];
  for (let seed = 1; seed <= 30; seed++) {
    const { coffee } = day(seeded(seed));
    counts.push(coffee.length);
    for (const h of coffee) assert.ok(h >= 7, `coffee at ${h}`);
  }
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
  assert.ok(mean >= 8 && mean <= 18, `about one an hour and a bit, got ${mean} a day`);
  for (const chat of CHATS) {
    assert.ok(chat.length >= 2 && chat.length <= 4);
    for (const line of chat) assert.ok(line.startsWith('☕ ') && line.length < 60);
  }
});
