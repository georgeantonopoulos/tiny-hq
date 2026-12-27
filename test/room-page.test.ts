import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { propOrder, validFlair, validOpens, type Flair } from '../web/app/flair-kit.ts';
import { ROOM_PAGE_CSP, roomPage, roomPageLink, roomPageLinkValid, withStorage } from '../src/office/room-page.ts';
import { acceptSaved, loadSaved, RoomPage } from '../web/app/room-page.ts';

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
  // What is drawn over the props never takes their taps: the press highlight and the room's light.
  assert.match(office, /press\.eventMode = ring\.eventMode = 'none'/);
  assert.match(readFileSync(new URL('../web/app/room-light.ts', import.meta.url), 'utf8'), /#light\.eventMode = this\.#frame\.eventMode = 'none'/);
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
  const html = withStorage('<!doctype html><html><head><title>x</title></head><body><script>1</script></body></html>');
  assert.ok(html.indexOf('location.hash') < html.indexOf('<title>'));
  assert.deepEqual(acceptSaved({ roomPageSave: { best: '7' } }), { best: '7' });
  assert.equal(acceptSaved({ roomPageSave: { a: 1 } }), undefined);
  assert.equal(acceptSaved({ roomPageSave: { a: 'x'.repeat(70_000) } }), undefined);
  assert.deepEqual(loadSaved({ getItem: () => '{"a":"1","b":2}' }, 'k'), { a: '1' });
  assert.deepEqual(loadSaved({ getItem: () => 'nope' }, 'k'), {});
});

test('a page loads only by a signed link, at its own address, with scripts allowed but sealed off', () => {
  const link = roomPageLink('secret', '/r', 4, 1_000);
  const u = new URL(link, 'http://x');
  assert.equal(u.pathname, '/room-page');
  const ok = (room: string, n: number, k = u.searchParams.get('k'), now = 2_000) => roomPageLinkValid('secret', room, n, u.searchParams.get('e'), k, now);
  assert.equal(ok('/r', 4), true);
  assert.equal(ok('/r', 5), false);
  assert.equal(ok('/other', 4), false);
  assert.equal(ok('/r', 4, '0'.repeat(32)), false);
  assert.equal(ok('/r', 4, undefined, 13 * 3_600_000), false);
  assert.match(ROOM_PAGE_CSP, /^sandbox allow-scripts;/);
  assert.match(ROOM_PAGE_CSP, /script-src 'unsafe-inline'/);
  assert.doesNotMatch(ROOM_PAGE_CSP, /allow-same-origin|connect-src/);
  // Never pasted into Tiny HQ page, where Tiny HQ's own script rule would block its scripts.
  const panel = readFileSync(new URL('../web/app/room-page.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(panel, /srcdoc/);
  const server = readFileSync(new URL('../src/daemon/server.ts', import.meta.url), 'utf8');
  assert.ok(server.indexOf("url.pathname === '/room-page'") < server.indexOf('const auth = req.headers.authorization'));
});

test('in a full room a prop that opens a page keeps its spot over plain ones', () => {
  assert.deepEqual(propOrder([{}, { opens: 'a.html' }, { walks: true }, {}, { opens: 'b.html' }]), [2, 1, 4, 0, 3]);
  assert.deepEqual(propOrder([{}, {}]), [0, 1]);
  const flair = readFileSync(new URL('../web/app/flair.ts', import.meta.url), 'utf8');
  assert.match(flair, /const order = propOrder\(f\.props\)/);
});

test('a page can list what it saved', () => {
  const script = /<script>([\s\S]*?)<\/script>/.exec(withStorage('<head></head>'))![1]!;
  const win: { localStorage?: Record<string, unknown> & { length: number } } = {};
  new Function('window', 'location', 'parent', script)(win, { hash: '#' + encodeURIComponent('{"best":"7"}') }, { postMessage() {} });
  assert.deepEqual(Object.keys(win.localStorage!), ['best']);
  assert.equal(win.localStorage!.length, 1);
});

test('two quick opens mount one page, and Close cancels one still loading', async () => {
  const frames: unknown[] = [];
  const node = (): any => {
    const n: any = { classList: { add() {}, remove() {} }, setAttribute() {}, addEventListener() {}, focus() {}, querySelector: () => n };
    n.append = (...kids: any[]) => kids.forEach((k) => k.isFrame && frames.push(k));
    n.remove = () => { const i = frames.indexOf(n); if (i >= 0) frames.splice(i, 1); };
    return n;
  };
  const g = globalThis as any;
  g.document = { body: node(), createElement: (tag: string) => Object.assign(node(), { isFrame: tag === 'iframe' }) };
  g.window = { addEventListener() {} };
  const was = Object.getOwnPropertyDescriptor(g, 'localStorage');
  Object.defineProperty(g, 'localStorage', { value: { getItem: () => null }, configurable: true });
  try {
    const panel = new RoomPage(async () => ({ name: 'pup', url: '/p' }));
    await Promise.all([panel.open('/r', 0, 'pup'), panel.open('/r', 0, 'pup')]);
    assert.equal(frames.length, 1);
    const loading = panel.open('/r', 0, 'pup');
    panel.close();
    await loading;
    assert.equal(frames.length, 0);
  } finally {
    delete g.document;
    delete g.window;
    if (was) Object.defineProperty(g, 'localStorage', was);
    else delete g.localStorage;
  }
});

test('a page with a <header> and no <head> still gets storage before its scripts', () => {
  const out = withStorage('<!doctype html><script>localStorage.x</script><header>Hi</header>');
  assert.ok(out.indexOf('Object.defineProperty(window') < out.indexOf('localStorage.x'));
});

// Every room with an emblem takes drawFlair's last return: the pages have to come out of it too.
test('a room with its emblem still hands over the props that open a page', async () => {
  const stub: any = new Proxy(function () {}, { get: (_, k) => (k === 'width' ? 10 : k === 'then' ? undefined : stub), apply: () => stub, construct: () => stub, set: () => true });
  (globalThis as any).PIXI = stub;
  const { drawFlair } = await import('../web/app/flair.ts');
  const art = (n: number) => ({ palette: { a: '#334455' }, fps: 1, frames: [Array.from({ length: n }, () => 'a'.repeat(n))] });
  const prop = (name: string, more = {}) => ({ name, ...art(12), place: 'floor', ...more });
  const flair = { emblem: art(12), furniture: {}, character: {}, wall: '#fff', floor: '#fff', floorPattern: 'plain', props: [prop('pup', { opens: 'pup.html' }), prop('pot'), prop('basil')] } as unknown as Flair;
  const drawn = drawFlair(flair, { w: 320, h: 256, wallH: 58, seed: 1, night: false, avoid: [] });
  assert.deepEqual(drawn?.pages?.map((p) => p.name), ['pup']);
});
