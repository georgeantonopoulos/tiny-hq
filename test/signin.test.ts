import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { due, earliestEnd, EVERY_MS, step, type SigninState } from '../src/team/signin.ts';

const TEXT = 'Login method: Claude Max account\nSign-in ends: between 2027-01-03 and 2027-01-06 (2027-01-06T00:26:33.409Z)\n';
const END = Date.parse('2027-01-03T00:00:00');
const DAY = 24 * 3_600_000;

test('the earliest end of the window is read', () => {
  assert.equal(earliestEnd(TEXT), END);
  assert.equal(earliestEnd('Sign-in ends: 2027-01-06T00:26:33.409Z'), Date.parse('2027-01-06T00:26:33.409Z'));
  assert.equal(earliestEnd('Login method: API key'), undefined);
});

test('quiet until 2 days before, then one line per sign-in', () => {
  const s: SigninState = {};
  assert.equal(step(s, TEXT, END - 5 * DAY), undefined);
  const line = step(s, TEXT, END - 2 * DAY + 1000);
  assert.match(line ?? '', /run \/login once/);
  assert.equal(step(s, TEXT, END - DAY), undefined, 'told once');
  const later = TEXT.replace('2027-01-03', '2027-01-31');
  assert.equal(step(s, later, END), undefined, 'a new login moves the end: quiet again');
  assert.match(step(s, later, Date.parse('2027-01-30T00:00:00')) ?? '', /runs out from/);
});

test('an end already passed still gets one line', () => {
  assert.match(step({}, TEXT, END + DAY) ?? '', /may have run out/);
});

test('checked every 6 hours', () => {
  assert.equal(due({}, 0), true);
  assert.equal(due({ checkedAt: 1 }, EVERY_MS), false);
  assert.equal(due({ checkedAt: 1 }, EVERY_MS + 1), true);
});

test('wired into the tick and routed to your manager', () => {
  const main = readFileSync(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  assert.match(main, /\['sign-in', /);
  assert.match(main, /toManager\('signinEnding'/);
  const mail = readFileSync(new URL('../src/team/manager-mail.ts', import.meta.url), 'utf8');
  assert.match(mail, /signinEnding: 'manager'/);
});
