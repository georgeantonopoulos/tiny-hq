import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callMatch, lastMatch } from '../src/team/pingpong.ts';

test('a called match reads back with its time and players', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'pp-')), 'pingpong.json');
  assert.equal(lastMatch(path), undefined);
  callMatch(['lead:a', 'lead:b', 'lead:c'], path, 1000);
  assert.deepEqual(lastMatch(path), { at: 1000, players: ['lead:a', 'lead:b'] });
  callMatch([], path, 2000);
  assert.deepEqual(lastMatch(path), { at: 2000 });
});

test('a broken match file is ignored', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'pp-')), 'pingpong.json');
  writeFileSync(path, '{not json');
  assert.equal(lastMatch(path), undefined);
  writeFileSync(path, JSON.stringify({ at: 'soon' }));
  assert.equal(lastMatch(path), undefined);
});
