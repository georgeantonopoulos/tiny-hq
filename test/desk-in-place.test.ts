import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The desk is a file browser: a report opens inside the desk (a frame), never in a new tab, and the
// office lets only its own page frame a report.
test('a desk report opens inside the desk', () => {
  const desk = readFileSync(new URL('../web/app/desk.ts', import.meta.url), 'utf8');
  assert.match(desk, /createElement\('iframe'\)/);
  assert.doesNotMatch(desk, /_blank|location\.assign/);
  const server = readFileSync(new URL('../src/daemon/server.ts', import.meta.url), 'utf8');
  const csps = server.match(/"[^"]*default-src 'none'[^"]*"/g) ?? [];
  assert.ok(csps.length >= 2);
  for (const c of csps) assert.match(c, /frame-ancestors 'self'/);
});
