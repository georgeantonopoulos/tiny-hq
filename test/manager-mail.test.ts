import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MANAGER_MAIL, routeOf } from '../src/team/manager-mail.ts';

// The lines Tiny HQ sends your manager by kind go through toManager, by a kind declared in
// src/team/manager-mail.ts. This fails if a kind is left without a home or never used.
const main = readFileSync(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
const body = (name: string) => {
  const at = main.indexOf(`async function ${name}(`);
  assert.ok(at > 0, `${name} is defined`);
  return main.slice(at, main.indexOf('\n}\n', at));
};

test('every kind has a valid home', () => {
  for (const [kind, route] of Object.entries(MANAGER_MAIL)) assert.ok(['manager', 'evening', 'drop'].includes(route), `${kind} -> ${route}`);
  assert.equal(routeOf('fiveHourPause'), 'evening');
  assert.equal(routeOf('roomGoal'), 'manager');
  assert.equal(routeOf('signinEnding'), 'manager');
});

test('every declared kind is used by a sender, and every kind used is declared', () => {
  const used = new Set([...main.matchAll(/toManager\(\s*'([A-Za-z]+)'/g)].map((m) => m[1]!));
  for (const kind of Object.keys(MANAGER_MAIL)) assert.ok(used.has(kind), `${kind} is declared but no sender uses it`);
  for (const kind of used) assert.ok(kind in MANAGER_MAIL, `${kind} is used but not declared`);
});

test('toManager follows the declaration for each route', () => {
  const fn = body('toManager');
  assert.match(fn, /routeOf\(kind\)/);
  assert.match(fn, /route === 'manager'[\s\S]*tellManager\(line\)[\s\S]*waitForManager\(/);
  assert.match(fn, /route === 'evening'[\s\S]*addEntry\(EVENING, \{ kind: 'note'/);
});
