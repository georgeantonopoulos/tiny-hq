import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validFlair, validOpens, type Flair } from '../web/app/flair-kit.ts';
import { roomPage } from '../src/office/room-page.ts';
import { acceptSaved, loadSaved, withStorage } from '../web/app/room-page.ts';

test('opens takes only a plain .html path inside the room', () => {
  for (const ok of ['games/play-with-puppy.html', 'index.html', 'a/b-c/d_e.f.html']) assert.equal(validOpens(ok), true, ok);
  for (const bad of ['../x.html', '/etc/x.html', 'games/../../x.html', '.hidden/x.html', 'games/x.js', 'a b.html', 'x.html?y', '', 'a'.repeat(101) + '.html', 5]) assert.equal(validOpens(bad), false, String(bad));
});

test('a prop keeps a good opens and drops a bad one', () => {
  const prop = (opens: unknown) => ({ name: 'pup', palette: { g: '#2f5a3a' }, fps: 1, place: 'floor', opens, frames: [Array(16).fill('g'.repeat(16))] });
  const row = (t: string) => t.padEnd(12, '.').slice(0, 12);
  const frame = (i: number) => Array.from({ length: 12 }, (_, k) => row(k === i ? '....aa' : ''));
  const flair = (p: object) => validFlair({ motif: 'a pup', emblem: { palette: { a: '#334455' }, fps: 3, frames: [frame(5), frame(6)] }, props: [p] });
  assert.equal(flair(prop('games/pup.html'))?.props?.[0]?.opens, 'games/pup.html');
  assert.equal(flair(prop('../pup.html'))?.props?.[0]?.opens, undefined);
  // Tiny HQ makes such a prop tappable and opens its page sealed off.
  const office = readFileSync(new URL('../web/app/office.ts', import.meta.url), 'utf8');
  assert.match(office, /for \(const pg of art\.pages \?\? \[\]\) this\.pageProp\(/);
  const panel = readFileSync(new URL('../web/app/room-page.ts', import.meta.url), 'utf8');
  assert.match(panel, /setAttribute\('sandbox', 'allow-scripts'\)/);
  assert.doesNotMatch(panel, /allow-same-origin/);
});

function room(): string {
  const r = realpathSync(mkdtempSync(join(tmpdir(), 'room-page-')));
  mkdirSync(join(r, 'games'));
  writeFileSync(join(r, 'games', 'pup.html'), '<!doctype html><title>pup</title>');
  return r;
}
const look = (r: string, opens: string): Record<string, Flair> => ({ [r]: { props: [{ name: 'pup', frames: [], palette: {}, fps: 1, place: 'floor', opens }] } as unknown as Flair });

test('serves the named page from the room folder only', () => {
  const r = room();
  assert.deepEqual(roomPage(look(r, 'games/pup.html'), r, 0), { name: 'pup', html: '<!doctype html><title>pup</title>' });
  assert.equal(roomPage(look(r, 'games/pup.html'), r, 1), undefined);
  assert.equal(roomPage(look(r, 'games/pup.html'), '/elsewhere', 0), undefined);
  assert.equal(roomPage(look(r, 'games/none.html'), r, 0), undefined);
});

test('a link out of the room is refused', () => {
  const r = room();
  const outside = mkdtempSync(join(tmpdir(), 'room-page-out-'));
  writeFileSync(join(outside, 'secret.html'), 'secret');
  symlinkSync(join(outside, 'secret.html'), join(r, 'games', 'link.html'));
  assert.equal(roomPage(look(r, 'games/link.html'), r, 0), undefined);
});

test('saved data goes in front of the page scripts and only string maps come back', () => {
  const html = withStorage('<!doctype html><html><head><title>x</title></head><body><script>1</script></body></html>', { zbCr: '5' });
  assert.ok(html.indexOf('"zbCr":"5"') < html.indexOf('<title>'));
  assert.ok(!withStorage('<head></head>', { a: '</script><script>' }).includes('</script><script>'));
  assert.deepEqual(acceptSaved({ roomPageSave: { zbCr: '7' } }), { zbCr: '7' });
  assert.equal(acceptSaved({ roomPageSave: { a: 1 } }), undefined);
  assert.equal(acceptSaved({ roomPageSave: { a: 'x'.repeat(70_000) } }), undefined);
  assert.deepEqual(loadSaved({ getItem: () => '{"a":"1","b":2}' }, 'k'), { a: '1' });
  assert.deepEqual(loadSaved({ getItem: () => 'nope' }, 'k'), {});
});
