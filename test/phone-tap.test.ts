import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// On a phone, a tap on the floor opens the desk or a card on pointerup; the phone's own click for
// that tap then landed on what had just opened (the desk's newest report opened in a new tab).
// The floor swallows the click a touch would send.
test('a touch that ends on the floor sends no click', () => {
  const src = readFileSync(new URL('../web/app/office.ts', import.meta.url), 'utf8');
  assert.match(src, /addEventListener\(\s*'touchend',[\s\S]{0,200}?preventDefault\(\)[\s\S]{0,60}?passive: false/);
});
