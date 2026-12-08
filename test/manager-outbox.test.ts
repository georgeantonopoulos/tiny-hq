import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterTry, asTyped, enqueue, loadOutbox, saveOutbox, TRIES, type Waiting } from '../src/team/manager-outbox.ts';

// Every line for your manager waits while it is busy, so lines arrive in order and none is lost.
test('a busy manager keeps the line; a free one gets it once', () => {
  const list: Waiting[] = [];
  assert.equal(enqueue(list, 'disk low', 0), true);
  assert.equal(enqueue(list, 'disk low', 1), false, 'the same line waits only once');
  assert.equal(afterTry(list, 'later'), 'wait');
  assert.equal(list.length, 1);
  assert.equal(afterTry(list, true), 'sent');
  assert.equal(list.length, 0);
});

test('a line that never shows is given up after TRIES, and the next one moves up', () => {
  const list: Waiting[] = [];
  enqueue(list, 'a', 0);
  enqueue(list, 'b', 0);
  for (let i = 1; i < TRIES; i++) assert.equal(afterTry(list, false), 'retry');
  assert.equal(afterTry(list, false), 'gaveUp');
  assert.deepEqual(list.map((w) => w.line), ['b']);
});

test('a line that waited says so', () => {
  const w = { line: 'x', at: 0, tries: 0 };
  assert.equal(asTyped(w, 60_000), 'x');
  assert.match(asTyped(w, 30 * 60_000), /waited 30 min while you were busy\] x$/);
  assert.match(asTyped(w, 5 * 3600_000), /waited 5 h/);
});

test('the outbox survives a restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'outbox-'));
  assert.deepEqual(loadOutbox(dir), []);
  saveOutbox(dir, [{ line: 'x', at: 5, tries: 1 }]);
  assert.deepEqual(loadOutbox(dir), [{ line: 'x', at: 5, tries: 1 }]);
});

test('toManager never drops a line for your manager: it waits in the outbox', () => {
  const main = readFileSync(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  const at = main.indexOf('async function toManager(');
  const body = main.slice(at, main.indexOf('\n}\n', at));
  assert.match(body, /if \(r !== true\) waitForManager/);
  assert.match(main, /\['manager outbox', managerOutbox\]/, 'the outbox is sent from the tick');
});
