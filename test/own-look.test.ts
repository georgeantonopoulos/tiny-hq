// A room listed in "ownLookProjects" styles itself from <folder>/room/look.json; nothing else does.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { ownLookFile, withOwnLooks } from '../src/office/flair.ts';
import { hasTheme, validFlair, type Flair } from '../web/app/flair-kit.ts';

const grid = (ch: string) => Array.from({ length: 16 }, (_, i) => (i === 3 ? ch.repeat(4).padEnd(16, '.') : '.'.repeat(16)));
const look = (motto: string) => ({
  motif: 'A bear',
  emblem: { frames: ['oooo', '..oo'].map((r) => Array.from({ length: 12 }, (_, i) => (i === 3 ? r.padEnd(12, '.') : '............'))), palette: { o: '#3a2214' }, fps: 1 },
  motto,
  wall: '#e9b8a8',
  floor: '#c98a52',
  floorPattern: 'wood-parquet',
  furniture: { desk: 'counter', seat: 'armchair', main: '#a8683e', top: '#fbe7c6', accent: '#f4a6b8' },
  character: { outfit: 'apron', hat: 'chef', held: 'mug', main: '#f7c6d3', accent: '#fff8ec', hatColour: '#ffffff', hair: '#7a4a2a' },
  props: [
    { name: 'pot', frames: [grid('o')], palette: { o: '#3a2214' }, fps: 1, place: 'floor' },
    { name: 'mug', frames: [grid('o')], palette: { o: '#f48fb1' }, fps: 1, place: 'wall' },
  ],
});

test('a listed room shows its own look; other rooms and bad files keep Tiny HQ look', () => {
  const dir = mkdtempSync(join(tmpdir(), 'own-look-'));
  const mine = join(dir, 'cafe'), other = join(dir, 'other'), broken = join(dir, 'broken'), linked = join(dir, 'linked');
  for (const f of [mine, other, broken, linked]) mkdirSync(join(f, 'room'), { recursive: true });
  assert.ok(hasTheme(validFlair(look('x'))), 'the test look is a real theme');
  writeFileSync(ownLookFile(mine), JSON.stringify(look('Mine')));
  writeFileSync(ownLookFile(other), JSON.stringify(look('Not listed')));
  writeFileSync(ownLookFile(broken), '{ not json');
  writeFileSync(join(dir, 'elsewhere.json'), JSON.stringify(look('Linked')));
  symlinkSync(join(dir, 'elsewhere.json'), ownLookFile(linked));
  const office: Record<string, Flair> = { [mine]: validFlair(look('Office'))!, [other]: validFlair(look('Office'))!, [broken]: validFlair(look('Office'))! };
  const out = withOwnLooks(office, [mine, broken, linked]);
  assert.equal(out[mine]!.motto, 'Mine');
  assert.equal(out[other]!.motto, 'Office', 'a room not listed never styles itself');
  assert.equal(out[broken]!.motto, 'Office', 'a broken file leaves Tiny HQ look');
  assert.equal(out[linked], undefined, 'a link to a file elsewhere is not read');
  assert.equal(office[mine]!.motto, 'Office', 'Tiny HQ map itself is not changed');
});

test("a room's look can take its lead's glasses off, or put them on", async () => {
  const { lookFor, personPixels, withRoomLook } = await import('../web/app/sprites.ts');
  const names = ['Bramble Honeypaw', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const glassesName = names.find((n) => lookFor(n).extra === 'glasses')!;
  const plainName = names.find((n) => lookFor(n).extra === 'none')!;
  const base = look('x');
  const off = validFlair({ ...base, character: { ...base.character, glasses: false } })!.character!;
  const on = validFlair({ ...base, character: { ...base.character, glasses: true } })!.character!;
  const unset = validFlair(base)!.character!;
  assert.equal(off.glasses, false);
  assert.equal(withRoomLook(lookFor(glassesName), off).extra, 'none');
  assert.equal(withRoomLook(lookFor(plainName), on).extra, 'glasses');
  assert.equal(withRoomLook(lookFor(glassesName), unset).extra, 'glasses', 'no setting: as before');
  const pal = { skin: '#f1c8a0', hair: '#7a4a2a', shirt: '#f7c6d3' };
  assert.notDeepEqual(personPixels(pal, '#000', 'idle', lookFor(glassesName), off), personPixels(pal, '#000', 'idle', lookFor(glassesName), unset));
});

test("a room's look can set its lead's hairstyle, and every style is drawn", async () => {
  const { lookFor, personPixels, withRoomLook } = await import('../web/app/sprites.ts');
  const { HAIR_STYLES } = await import('../web/app/flair-kit.ts');
  const base = look('x');
  const pal = { skin: '#f1c8a0', hair: '#40e0d0', shirt: '#f7c6d3' };
  const drawn = new Set<string>();
  for (const style of HAIR_STYLES) {
    const char = validFlair({ ...base, character: { ...base.character, hat: 'none', hairStyle: style } })!.character!;
    assert.equal(char.hairStyle, style);
    assert.equal(withRoomLook(lookFor('Bramble Honeypaw'), char).hair, style);
    drawn.add(JSON.stringify(personPixels(pal, '#000', 'idle', lookFor('Bramble Honeypaw'), char)));
  }
  assert.equal(drawn.size, HAIR_STYLES.length, 'each style looks different');
  assert.equal(validFlair({ ...base, character: { ...base.character, hairStyle: 'mohawk' } })!.character!.hairStyle, undefined, 'unknown styles are dropped');
});
