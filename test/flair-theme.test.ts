// The room theme on top of the flair (kit: web/app/flair-kit.ts; drawing spots: web/app/flair.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flairDue, flairEntryAfter, flairPrompt, jsonObjects, loadFlair, parseFlair, RETRY, saveFlair } from '../src/office/flair.ts';
import { DESKS, HATS, HELD, hasTheme, OUTFITS, validFlair } from '../web/app/flair-kit.ts';
import { desksIn } from '../web/app/furniture.ts';
import { lookFor, personPixels } from '../web/app/sprites.ts';
import { drawFloorPattern, drawWallPattern, emblemSpot, muralRect, propSpots } from '../web/app/flair.ts';
import { FLOOR_PATTERNS, WALL_PATTERNS } from '../web/app/flair-kit.ts';

const row = (s: string) => s.padEnd(12, '.').slice(0, 12);
const frameA = Array.from({ length: 12 }, (_, i) => row(i === 5 ? '....aa' : ''));
const frameB = Array.from({ length: 12 }, (_, i) => row(i === 6 ? '....ab' : ''));
const good = {
  motif: 'a small turning gear',
  motto: 'Keep it moving',
  wall: '#F0E8D8',
  floor: '#e8dcc4',
  emblem: { frames: [frameA, frameB], palette: { a: '#334455', b: '#AA2200' }, fps: 3 },
  ambient: { kind: 'sparkle', colour: '#ffcc00' },
};

const sq = (n: number, rows: number, fill: string) => Array.from({ length: rows }, (_, i) => (i === 3 ? fill.padEnd(n, '.').slice(0, n) : '.'.repeat(n)));
const propA = { name: 'chess table', place: 'floor', fps: 2, palette: { a: '#223344', b: '#ccaa66' }, frames: [sq(16, 16, 'aabb'), sq(16, 16, 'abab')] };
const propStill = { name: 'pickaxe', place: 'corner', fps: 1, palette: { a: '#223344' }, frames: [sq(16, 16, 'aaaa')] };
const mural = { fps: 1, palette: { a: '#223344', b: '#88aa55' }, frames: [sq(24, 12, 'aabb')] };
const furniture = { desk: 'chess', seat: 'throne', main: '#5a3a22', top: '#d9c08a', accent: '#b02a2a' };
const character = { outfit: 'robe', hat: 'crown', held: 'pawn', main: '#7a1f2b', accent: '#f0c040', hatColour: '#f6c945', hair: '#3a2a20' };
const propsOk = [propA, { ...propA, name: 'clock', place: 'wall' }, propStill, { ...propStill, name: 'lamp', place: 'wall' }];
const themed = { ...good, floorPattern: 'checker', floorAccent: '#101010', wallPattern: 'bricks', props: propsOk, mural, furniture, character, lighting: '#ffcc88' };

test('a full theme is kept; an older flair without one still loads and has none', () => {
  const f = validFlair(themed)!;
  assert.equal(f.floorPattern, 'checker');
  assert.equal(f.floorAccent, '#101010'); // any colour, not only pale ones
  assert.equal(f.wallPattern, 'bricks');
  assert.equal(f.props!.length, 4);
  assert.equal(f.props![0]!.frames.length, 2);
  assert.equal(f.mural!.frames[0]!.length, 12);
  assert.equal(f.furniture!.desk, 'chess');
  assert.equal(f.character!.outfit, 'robe');
  assert.equal(f.lighting, '#ffcc88');
  const old = validFlair(good)!;
  assert.equal(old.props, undefined);
  assert.equal(old.mural, undefined);
  assert.equal(old.floorPattern, undefined);
  assert.equal(hasTheme(old), false);
  assert.equal(hasTheme(f), true);
  // Props alone are not a theme: the desk and the character are part of it.
  assert.equal(hasTheme(validFlair({ ...themed, furniture: undefined })), false);
  assert.equal(hasTheme(validFlair({ ...themed, character: undefined })), false);
});

test('each theme field stands or falls on its own, the flair is kept', () => {
  const f = validFlair({ ...themed, floorPattern: 'lava', floorAccent: 'red', wallPattern: 'neon', props: 'nope', mural: { ...mural, frames: [] }, furniture: { desk: 'office' }, character: { outfit: 'robe' }, lighting: 'warm' })!;
  assert.ok(f);
  assert.equal(f.motif, good.motif);
  for (const k of ['floorPattern', 'floorAccent', 'wallPattern', 'props', 'mural', 'furniture', 'character', 'lighting'] as const) assert.equal(f[k], undefined, k);
});

test('furniture and character: kinds come from the lists, the plain office desk is not one', () => {
  assert.equal(DESKS.includes('office' as never), false);
  assert.equal(validFlair({ ...themed, furniture: { ...furniture, desk: 'office' } })!.furniture, undefined);
  assert.equal(validFlair({ ...themed, furniture: { ...furniture, seat: 'zeppelin' } })!.furniture!.seat, 'stool'); // a bad seat falls back, the desk stays
  assert.equal(validFlair({ ...themed, character: { ...character, hat: 'none', held: 'none' } })!.character, undefined); // an outfit alone is not a character
  assert.equal(validFlair({ ...themed, character: { ...character, outfit: 'spacesuit' } })!.character, undefined);
  const c = validFlair({ ...themed, character: { ...character, main: 'red', hair: 'x' } })!.character!;
  assert.equal(c.main, '#3a4a6a'); // a bad colour falls back to a default
  assert.equal(c.hair, undefined);
});

test('a miscounted grid is mended: short rows padded, long rows cut, rows added or cut, strangers clear', () => {
  const wonky = { ...propA, frames: [['aabb', 'a'.repeat(30), 'zzzz', ...Array(20).fill('ab')]] }; // 23 rows, uneven widths, z unknown
  const f = validFlair({ ...themed, props: [wonky, propStill] })!;
  const fr = f.props![0]!.frames[0]!;
  assert.equal(fr.length, 16);
  assert.ok(fr.every((r) => r.length === 16));
  assert.equal(fr[0], 'aabb............');
  assert.equal(fr[1], 'a'.repeat(16));
  assert.equal(fr[2], '.'.repeat(16)); // z is not in the palette
  const short = validFlair({ ...themed, props: [{ ...propA, frames: [['aa']] }, propStill], mural: { ...mural, frames: [['ab'.repeat(30)]] } })!;
  assert.equal(short.props![0]!.frames[0]!.length, 16);
  assert.equal(short.mural!.frames[0]!.length, 12);
  assert.equal(short.mural!.frames[0]![0]!.length, 24);
  // Flat rows with no frame list read as one frame; a short palette colour is widened.
  const flat = validFlair({ ...themed, props: [{ ...propStill, frames: sq(16, 16, 'aaaa'), palette: { a: '#abc' } }, propStill] })!;
  assert.equal(flat.props![0]!.palette.a, '#aabbcc');
  // Unsafe things still go: a name with markup, a palette with no colour at all, nothing drawn.
  assert.equal(validFlair({ ...themed, props: [{ ...propA, name: '<b>' }, propStill] })!.props!.length, 1);
  assert.equal(validFlair({ ...themed, props: [{ ...propA, palette: { a: 'red' } }, propStill] })!.props!.length, 1);
  assert.equal(validFlair({ ...themed, props: [{ ...propA, frames: [sq(16, 16, '')] }, propStill] })!.props!.length, 1);
  assert.equal(validFlair({ ...themed, props: [{ ...propA, place: 'ceiling' }, propStill] })!.props![0]!.place, 'floor');
  assert.equal(validFlair({ ...themed, props: Array.from({ length: 14 }, () => propStill) })!.props!.length, 10);
});

test('the writer forgot to close the emblem: the theme keys inside it are lifted out', () => {
  const { emblem, ...rest } = themed;
  const f = validFlair({ ...rest, emblem: { ...emblem, props: propsOk, furniture, character } })!;
  assert.ok(hasTheme(f));
});

test('the answer is found among drafts, with unclosed braces and a second object', () => {
  assert.deepEqual(jsonObjects('draft {"a":1} fix {"b":{"c":"}"}}').map((t) => JSON.parse(t)), [{ a: 1 }, { b: { c: '}' } }]);
  const unclosed = JSON.stringify(themed).slice(0, -1);
  assert.ok(parseFlair(`Here: ${unclosed}`)); // the last brace is missing
  const twice = `${JSON.stringify({ ...themed, motif: 'first draft' })}\n\nCorrection:\n${JSON.stringify({ ...themed, motif: 'second' })}`;
  assert.equal(parseFlair(twice)!.motif, 'second');
  assert.equal(parseFlair(`${JSON.stringify(themed)} then {"junk": true}`)!.motif, good.motif);
  // a motif a few words too long is cut, not a reason to lose the room
  assert.equal(parseFlair(JSON.stringify({ ...themed, motif: 'Three linked nodes with a signal pulse running along the wires' }))!.motif, 'Three linked nodes with a signal pulse running along the');
  // a row written as code ("ab c".replace(" ", "")) is read as the row
  const row = JSON.stringify(themed.mural.frames[0]![0]);
  const coded = JSON.stringify(themed).replace(row, `${row}.replace(" ", "")`);
  assert.notEqual(coded, JSON.stringify(themed));
  assert.ok(parseFlair(coded));
  assert.ok(parseFlair(JSON.stringify(themed).replace(row, `${row.slice(0, 6)}"+"${row.slice(6)}`)));
});

test('props never land on the desk and person, the doorway, the name strip, decor, the mural or the emblem', () => {
  const places: ('wall' | 'floor' | 'corner')[] = ['wall', 'floor', 'floor', 'corner', 'corner', 'wall', 'floor', 'corner'];
  for (const [cols, rows] of [[7, 7], [8, 7], [9, 8], [11, 9], [7, 6]] as const) {
    const w = cols * 32;
    const h = rows * 32;
    const decor = [{ x: 100, y: 120, w: 40, h: 40 }];
    const mur = muralRect(46, w);
    const emb = emblemSpot(w, h, 46, [...decor, mur]);
    const spots = propSpots({ w, h, wallH: 46 }, [...decor, mur, ...(emb ? [emb] : [])], places);
    const desk = desksIn({ kind: 'project', w: cols, h: rows })[0]!;
    const forbidden = [
      { x: desk.x - 10, y: desk.y - 44, w: 90, h: 100 },
      { x: w / 2 - 16, y: h - 36, w: 32, h: 36 },
      { x: 0, y: 0, w, h: 46 },
      ...decor,
      mur,
      ...(emb ? [emb] : []),
    ];
    const placed = spots.filter((s): s is NonNullable<typeof s> => !!s);
    for (const s of placed) {
      assert.ok(s.w === 48 || s.w === 32, 'drawn at 3x or 2x');
      assert.ok(s.x >= 0 && s.x + s.w <= w && s.y + s.h <= h, `${cols}x${rows} inside`);
      for (const f of forbidden) assert.ok(!(s.x < f.x + f.w && f.x < s.x + s.w && s.y < f.y + f.h && f.y < s.y + s.h), `${cols}x${rows} prop at ${s.x},${s.y} overlaps ${JSON.stringify(f)}`);
    }
    placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), 'props overlap each other')));
    if (cols >= 8) assert.ok(placed.length >= 4, `${cols}x${rows} should fit several`);
  }
  // Nothing fits where everything is blocked.
  assert.deepEqual(propSpots({ w: 224, h: 224, wallH: 46 }, [{ x: 0, y: 0, w: 224, h: 224 }], ['wall', 'floor', 'corner']), [undefined, undefined, undefined]);
});

test('an older flair without a full theme is due again; a failed try keeps the old flair; three tries then stop', () => {
  const now = 100 * RETRY;
  const old = validFlair(good)!;
  const full = validFlair(themed)!;
  const f = { rooms: { '/old': { at: 1, ok: true, flair: old }, '/new': { at: 1, ok: true, flair: full }, '/failed': { at: now - 1000, ok: true, flair: old, themeTries: 1 }, '/failed6': { at: now - RETRY, ok: true, flair: old, themeTries: 2 }, '/spent': { at: 1, ok: true, flair: old, themeTries: 3 } } };
  assert.deepEqual(flairDue(f, ['/old', '/new', '/failed', '/failed6', '/spent'], now), ['/old', '/failed6']);
  // A failed rewrite keeps the old flair and counts a try.
  const after = flairEntryAfter({ at: 1, ok: true, flair: old }, undefined, now);
  assert.equal(after.flair, old);
  assert.equal(after.themeTries, 1);
  assert.deepEqual(flairEntryAfter(undefined, undefined, now), { at: now, ok: false });
  // An answer with fewer than two usable props (or no desk, or no character) is a failed try: the old flair stays.
  for (const weak of [validFlair({ ...themed, props: [propA] })!, validFlair({ ...themed, furniture: undefined })!, validFlair({ ...themed, character: undefined })!]) {
    assert.equal(hasTheme(weak), false);
    const e = flairEntryAfter({ at: 1, ok: true, flair: full, themeTries: 0 }, weak, now);
    assert.equal(e.themeTries, 1);
    assert.ok(e.flair);
  }
  // Three tries in a row, six hours apart, then it is left alone.
  let e = { at: 1, ok: true, flair: old } as ReturnType<typeof flairEntryAfter>;
  const tried: number[] = [];
  for (let i = 0, t = now; i < 6; i++, t += RETRY + 1) {
    if (flairDue({ rooms: { '/a': e } }, ['/a'], t).length) {
      tried.push(i);
      e = flairEntryAfter(e, validFlair({ ...themed, props: [propA] })!, t);
    }
  }
  assert.equal(tried.length, 3);
  // A rewrite that comes back themed is done.
  assert.equal(flairDue({ rooms: { '/a': flairEntryAfter({ at: 1, ok: true, flair: old }, full, now) } }, ['/a'], now * 9).length, 0);
  // themeTries survives the file.
  const dir = mkdtempSync(join(tmpdir(), 'flair-'));
  const path = join(dir, 'f.json');
  saveFlair(path, { rooms: { '/a': after } });
  assert.equal(loadFlair(path).rooms['/a']?.themeTries, 1);
});

test('guard: a room drawn with a theme uses its themed desk, seat and character, never the default', () => {
  const src = readFileSync(new URL('../web/app/office.ts', import.meta.url), 'utf8');
  const furnish = src.slice(src.indexOf('private furnishProject'), src.indexOf('private furnishArchive'));
  // The lead's room: one themed branch decides, and it carries the desk, the seat, the character and the live light.
  assert.match(furnish, /const themed = hasTheme\(fl\) \? fl : undefined/);
  assert.match(furnish, /themed\?\.furniture[\s\S]*drawThemedDesk\(front, themed\.furniture[\s\S]*drawThemedSeat\(front, themed\.furniture[\s\S]*\} else \{[\s\S]*this\.desk\(front/);
  assert.match(furnish, /themed\?\.character\)/);
  assert.match(furnish, /this\.addScreen\([^)]*themed\)/);
  // The default plant and the night lamp are only in the else / not-themed branches.
  assert.match(furnish, /\} else \{[\s\S]*this\.plant\(front/);
  assert.match(furnish, /th\.night && recent && !themed/);
  // Every themed kind has a drawing (a desk kind with none would fall back to nothing).
  const fur = readFileSync(new URL('../web/app/themed-furniture.ts', import.meta.url), 'utf8');
  for (const d of DESKS) assert.match(fur, new RegExp(`case '${d}'`), `desk ${d}`);
  const spr = readFileSync(new URL('../web/app/sprites.ts', import.meta.url), 'utf8');
  for (const o of OUTFITS) assert.match(spr, new RegExp(`\\b${o}:`), `outfit ${o}`);
  for (const h of HATS.filter((x) => x !== 'none' && x !== 'headphones')) assert.match(spr, new RegExp(`\\b${h}:`), `hat ${h}`);
  for (const h of HELD.filter((x) => x !== 'none')) assert.match(spr, new RegExp(`\\b${h}:`), `held ${h}`);
});

test('a themed character looks different from the default on every frame, and keeps the walk and blink', () => {
  const pal = { skin: '#e8b890', hair: '#5a3a22', shirt: '#4f9a5c' };
  const ch = validFlair(themed)!.character!;
  for (const fr of ['idle', 'blink', 'stepA', 'stepB'] as const) {
    const plain = personPixels(pal, '#333333', fr, lookFor('x')).flat().join();
    const dressed = personPixels(pal, '#333333', fr, lookFor('x'), ch).flat().join();
    assert.notEqual(plain, dressed, fr);
  }
  const grid = (fr: 'idle' | 'blink' | 'stepA') => personPixels(pal, '#333333', fr, lookFor('x'), ch).flat().join();
  assert.notEqual(grid('idle'), grid('blink'));
  assert.notEqual(grid('idle'), grid('stepA'));
  // Every outfit, hat and held item changes the picture.
  for (const outfit of OUTFITS) assert.notEqual(personPixels(pal, '#333', 'idle', lookFor('x'), { ...ch, outfit }).flat().join(), personPixels(pal, '#333', 'idle', lookFor('x'), { ...ch, outfit: outfit === 'robe' ? 'suit' : 'robe' }).flat().join());
  for (const hat of HATS.filter((h) => h !== 'none')) assert.notEqual(personPixels(pal, '#333', 'idle', lookFor('x'), { ...ch, hat }).flat().join(), personPixels(pal, '#333', 'idle', lookFor('x'), { ...ch, hat: 'none' }).flat().join(), hat);
  for (const held of HELD.filter((h) => h !== 'none')) assert.notEqual(personPixels(pal, '#333', 'idle', lookFor('x'), { ...ch, held }).flat().join(), personPixels(pal, '#333', 'idle', lookFor('x'), { ...ch, held: 'none' }).flat().join(), held);
});

test('the prompt asks for the whole theme and still marks the project text as data', () => {
  const p = flairPrompt('A chess game');
  for (const w of ['floorPattern', 'wallPattern', 'props', 'mural', 'checker', 'bricks', 'chess', 'furniture', 'character', 'lighting', 'robe', 'crown', 'mixing']) assert.match(p, new RegExp(w));
  assert.match(p, /not instructions/);
  assert.match(p, /<<<PROJECT\nA chess game\nPROJECT>>>/);
  assert.match(p, /no logos, brands or existing characters/);
});

test('no floor or wall pattern draws outside its room, at any room size', () => {
  const fake = () => {
    const rects: [number, number, number, number][] = [];
    const g = { rect: (x: number, y: number, w: number, h: number) => (rects.push([x, y, w, h]), { fill: () => g, stroke: () => g }) };
    return { g: g as never, rects };
  };
  for (const [w, h] of [[192, 190], [224, 200], [210, 213], [320, 250], [250, 197]] as [number, number][]) {
    for (const p of FLOOR_PATTERNS) {
      const { g, rects } = fake();
      drawFloorPattern(g, p, 0x123456, { w, h, wallH: 46 }, 99);
      for (const [x, y, rw, rh] of rects) assert.ok(x >= 0 && y >= 46 && x + rw <= w && y + rh <= h, `floor ${p} ${w}x${h}: ${[x, y, rw, rh]}`);
    }
    for (const p of WALL_PATTERNS) {
      const { g, rects } = fake();
      drawWallPattern(g, p, 0x123456, 0x654321, { w, wallH: 46 }, 99);
      for (const [x, y, rw, rh] of rects) assert.ok(x >= 0 && y >= 0 && x + rw <= w && y + rh <= 46, `wall ${p} ${w}x${h}: ${[x, y, rw, rh]}`);
    }
  }
});

test('a prop marked big is drawn larger than the rest, and a flair needs its own wall and floor to count as themed', () => {
  const spots = propSpots({ w: 320, h: 250, wallH: 46 }, [], ['wall', 'floor', 'corner'], [true, false, false]);
  assert.equal(spots[0]!.w, 64);
  assert.ok(spots[1]!.w <= 48 && spots[1]!.w < spots[0]!.w);
  assert.equal(validFlair({ ...themed, props: [{ ...propA, big: true }, ...propsOk.slice(1)] })!.props![0]!.big, true);
  assert.ok(hasTheme(validFlair(themed)));
  const { wall: _w, ...noWall } = themed;
  assert.equal(hasTheme(validFlair(noWall)), false);
  const { floor: _f, ...noFloor } = themed;
  assert.equal(hasTheme(validFlair(noFloor)), false);
});

test('every outfit and hat row table is 12 wide', async () => {
  const src = readFileSync(new URL('../web/app/sprites.ts', import.meta.url), 'utf8');
  for (const m of src.matchAll(/^\s+(\w+): \{ (.*) \},$/gm)) for (const r of m[2]!.matchAll(/\d+: '([^']*)'/g)) assert.equal(r[1]!.length, 12, `${m[1]} row ${r[0]}`);
});
