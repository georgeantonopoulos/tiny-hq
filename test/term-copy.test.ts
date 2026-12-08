import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { osc52Text } from '../web/app/term-copy.ts';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

test("Claude Code's copy request is read in full, multi-line and non-ASCII included", () => {
  const text = 'Line one with a path /Users/x/a b.txt\nLine two: café ✅';
  assert.equal(osc52Text(`c;${b64(text)}`), text);
  assert.equal(osc52Text(`;${b64('hi')}`), 'hi');
});

test('queries and malformed requests are ignored', () => {
  assert.equal(osc52Text('c;?'), undefined);
  assert.equal(osc52Text('c;'), undefined);
  assert.equal(osc52Text('nothing'), undefined);
  assert.equal(osc52Text('c;!!notbase64!!'), undefined);
});

test('the chat panel wires copy to Claude Code and right-click no longer selects a word', () => {
  const src = readFileSync(new URL('../web/app/terminal.ts', import.meta.url), 'utf8');
  assert.match(src, /rightClickSelectsWord: false/);
  assert.match(src, /copyClaudeSelection\(xterm, /);
});
