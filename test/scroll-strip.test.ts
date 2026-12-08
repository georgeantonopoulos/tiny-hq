import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { notchRate } from '../web/app/scroll-strip.ts';

test('a press alone does not scroll; dragging further scrolls faster, in the drag direction', () => {
  assert.equal(notchRate(0), 0);
  assert.equal(notchRate(5), 0);
  assert.ok(notchRate(20) > 0 && notchRate(-20) < 0);
  assert.ok(notchRate(120) > notchRate(40));
  assert.equal(notchRate(1000), notchRate(500)); // capped
});

test('every chat gets the strip, and its touches are not taken by swipe-to-scroll', () => {
  const src = readFileSync(new URL('../web/app/terminal.ts', import.meta.url), 'utf8');
  assert.match(src, /scrollStrip\(this\.body\)/);
  assert.match(src, /closest\?\.\('\.scroll-strip'\)/);
});
