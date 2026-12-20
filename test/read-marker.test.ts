import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// A read "!" stays as a faded marker that reopens the message (clicking away must not lose it for good).
test('a read message keeps a faded marker that opens it again', () => {
  const b = readFileSync('web/app/bubbles.ts', 'utf8');
  assert.match(b, /badges\.push\('old'\)/, 'a read message still gets a marker');
  assert.match(b, /return !!p\.ask \|\| !!p\.blocked \|\| p\.working \|\| !!p\.line/, 'a person with a read message is kept on the page');
  assert.match(readFileSync('web/style.css', 'utf8'), /\.mark \.badge\.old \{/, 'the faded marker has its own quiet style');
});
