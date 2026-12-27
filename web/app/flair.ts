/// <reference path="./pixi-global.d.ts" />
// Drawing a room's flair (the kit: flair-kit.ts): the animated pixel emblem in a small frame on the
// room's wall side, its motto plaque, and one ambient effect, all quiet and looping. Room-local
// coordinates; the room's container holds it above the floor and below the people.

import { EMBLEM_SIZE, hasTheme, MURAL_H, MURAL_W, PROP_SIZE, type Flair, type FloorPattern, type Prop, type PropPlace, type WallPattern } from './flair-kit.ts';
import { TILE, desksIn } from './furniture.ts';

type Container = import('pixi.js').Container;
type Graphics = import('pixi.js').Graphics;

const PX = 2; // screen pixels per emblem pixel
const FRAME = EMBLEM_SIZE * PX + 8;
const hex = (c: string) => parseInt(c.slice(1), 16);

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Where the emblem hangs: the right of the room under the wall band, else the left; none when both
// would cover something already there (hand-placed decor, the poster).
export function emblemSpot(w: number, h: number, wallH: number, avoid: Rect[]): Rect | undefined {
  const y = wallH + 6;
  if (y + FRAME + 14 > h - 50) return undefined; // too short a room: the lead stands there
  for (const x of [w - FRAME - 12, 12]) {
    const r = { x, y, w: FRAME, h: FRAME + 10 };
    if (!avoid.some((a) => hits(a, r))) return r;
  }
  return undefined;
}

// ---- The room theme: patterns, mural, props ------------------------------------------------------

// Where the wall picture hangs (where the generic poster used to): bigger rooms only. It is drawn at
// 3x where the room is wide enough to keep it off the lead's desk and person, else 2x.
export function muralRect(wallH: number, roomW = 0): Rect {
  const px = roomW >= 9 * TILE ? 3 : 2;
  return { x: 12, y: wallH + 6, w: MURAL_W * px + 8, h: MURAL_H * px + 8 };
}
export const muralPx = (m: Rect) => Math.round((m.w - 8) / MURAL_W);

// Props are drawn at 3x (48 px), or 2x (32 px) where a room is too tight for them.
const SCALES = [3, 2];
const BIG_SCALES = [4, 3, 2]; // a prop marked big (a screen, statue or machine): 64 px, clearly bigger than a desk monitor

// Spots for the props, in the order given; undefined where none fits. Props sit under the wall band
// ("wall"), on the open floor ("floor") or in the bottom corners ("corner"), never on the lead's desk
// and person, the doorway, the name strip, or anything in `avoid` (a themed room has no plant or lamp). Each prop
// takes the biggest size that fits; if that leaves fewer props than all-small would, all go small.
// The rect's w/h tell the size drawn.
export function propSpots(room: { w: number; h: number; wallH: number }, avoid: Rect[], places: PropPlace[], bigs: boolean[] = []): (Rect | undefined)[] {
  const { w, h, wallH } = room;
  const desk = desksIn({ kind: 'project', w: w / TILE, h: h / TILE })[0];
  const base: Rect[] = [
    { x: 0, y: 0, w, h: wallH }, // the wall band: the room's name, its lights and the window
    { x: w / 2 - TILE / 2 - 10, y: h - 5 - TILE - 8, w: TILE + 20, h: TILE + 13 }, // the doorway
    ...avoid,
  ];
  if (desk) base.push({ x: desk.x - 8, y: desk.y - 52, w: 78, h: h - (desk.y - 52) }); // the desk, its person, chair and name plate
  const cands = (place: PropPlace, S: number): { x: number; y: number }[] => {
    const out: { x: number; y: number }[] = [];
    const xs: number[] = [];
    for (let x = 10; x + S <= w - 10; x += 8) xs.push(x);
    // Outer edges first, so the middle stays open around the lead.
    xs.sort((a, b) => Math.min(a, w - S - a) - Math.min(b, w - S - b));
    if (place === 'wall') {
      for (const x of xs) out.push({ x, y: wallH + 6 });
      for (const x of xs) out.push({ x, y: wallH + 10 });
    } else if (place === 'corner') {
      out.push({ x: w - S - 10, y: h - S - 10 }, { x: 10, y: h - S - 10 }, { x: w - S - 10, y: wallH + 6 }, { x: 10, y: wallH + 6 });
    }
    for (let y = wallH + 6; y + S <= h - 8; y += 8) for (const x of xs) out.push({ x, y });
    return out;
  };
  const place = (scales: number[]): (Rect | undefined)[] => {
    const blocked = [...base];
    // Big ones first, so the big items get the room before the small ones fill it; results keep their order.
    const out: (Rect | undefined)[] = places.map(() => undefined);
    const order = places.map((_, i) => i).sort((a, b) => Number(!!bigs[b]) - Number(!!bigs[a]));
    for (const i of order) {
      const p = places[i]!;
      out[i] = (() => {
      for (const sc of bigs[i] && scales === SCALES ? BIG_SCALES : scales) {
        const S = PROP_SIZE * sc;
        for (const c of cands(p, S)) {
          const r = { x: c.x, y: c.y, w: S, h: S };
          const box = { x: r.x, y: r.y, w: S, h: S + 5 };
          if (blocked.some((b) => hits(b, box))) continue;
          blocked.push({ x: r.x - 3, y: r.y - 2, w: S + 6, h: S + 8 });
          return r;
        }
      }
      return undefined;
      })();
    }
    return out;
  };
  const big = place(SCALES);
  const small = place([2]);
  return big.filter(Boolean).length >= small.filter(Boolean).length ? big : small;
}

// Floor and wall patterns are bold enough to read from the whole-floor view (the accent shows at
// half strength on the floor) while the name strip on the wall is left plain, so the room's name
// and people still read whatever the writer picked.
const FAINT = 0.5;
const rnd = (seed: number) => {
  let s = seed % 2147483647 || 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
};

// A pattern is drawn through this pen: every rectangle is cut to the band it belongs to, so a
// pattern can never spill past the room (a parquet tile cut by the bottom wall, a stripe past the side).
interface Sink {
  rect(x: number, y: number, w: number, h: number): unknown;
}
export function clipPen(g: Graphics | Sink, x0: number, y0: number, x1: number, y1: number) {
  let cur: { fill(s: unknown): unknown; stroke?(s: unknown): unknown } | undefined;
  const pen = {
    rect(x: number, y: number, w: number, h: number) {
      const l = Math.max(x, x0), t = Math.max(y, y0), r = Math.min(x + w, x1), b = Math.min(y + h, y1);
      cur = r > l && b > t ? (g.rect(l, t, r - l, b - t) as typeof cur) : undefined;
      return pen;
    },
    fill(s: unknown) {
      cur?.fill(s);
      return pen;
    },
    stroke(s: unknown) {
      cur?.stroke?.(s);
      return pen;
    },
  };
  return pen;
}

export function drawFloorPattern(g0: Graphics, pattern: FloorPattern, accent: number, room: { w: number; h: number; wallH: number }, seed: number): void {
  const { w, h, wallH } = room;
  const g = clipPen(g0, 0, wallH, w, h) as unknown as Graphics;
  const y0 = wallH;
  const r = rnd(seed + 11);
  const a = (k: number) => ({ color: accent, alpha: FAINT * k });
  switch (pattern) {
    case 'planks':
      return;
    case 'checker':
      for (let y = y0, j = 0; y < h; y += 16, j++) for (let x = 0, i = 0; x < w; x += 16, i++) if ((i + j) % 2) g.rect(x, y, 16, Math.min(16, h - y)).fill(a(0.8));
      return;
    case 'tiles':
      for (let y = y0; y < h; y += 24) g.rect(0, y, w, 1).fill(a(1));
      for (let x = 0; x < w; x += 24) g.rect(x, y0, 1, h - y0).fill(a(1));
      for (let y = y0; y < h; y += 24) for (let x = 0; x < w; x += 24) g.rect(x + 2, y + 2, 8, 1).fill({ color: 0xffffff, alpha: 0.18 });
      return;
    case 'grass':
      g.rect(0, y0, w, h - y0).fill(a(0.25));
      for (let i = 0; i < Math.floor((w * (h - y0)) / 70); i++) {
        const x = r() * w;
        const y = y0 + 4 + r() * (h - y0 - 6);
        g.rect(x, y, 1, 3).fill(a(1.2)).rect(x + 2, y + 1, 1, 2).fill(a(0.9));
      }
      return;
    case 'carpet':
      for (let y = y0 + 3; y < h; y += 6) for (let x = ((y / 6) | 0) % 2 ? 3 : 0; x < w; x += 6) g.rect(x, y, 2, 2).fill(a(0.6));
      g.rect(10, y0 + 8, w - 20, h - y0 - 18).stroke({ color: accent, width: 2, alpha: FAINT });
      return;
    case 'stone':
      for (let y = y0, j = 0; y < h; y += 14, j++) {
        g.rect(0, y, w, 1).fill(a(1));
        for (let x = r() * 20; x < w; x += 22 + r() * 22) g.rect(x, y, 1, 14).fill(a(1));
      }
      return;
    case 'grid':
      for (let y = y0; y < h; y += 16) g.rect(0, y, w, 1).fill(a(0.7));
      for (let x = 0; x < w; x += 16) g.rect(x, y0, 1, h - y0).fill(a(0.7));
      return;
    case 'wood-parquet':
      for (let y = y0, j = 0; y < h; y += 16, j++)
        for (let x = 0, i = 0; x < w; x += 16, i++) {
          const flip = (i + j) % 2;
          for (let k = 0; k < 16; k += 4) flip ? g.rect(x + k, y, 1, 16).fill(a(0.9)) : g.rect(x, y + k, 16, 1).fill(a(0.9));
        }
      return;
    case 'water':
      g.rect(0, y0, w, h - y0).fill(a(0.35));
      for (let i = 0; i < Math.floor((w * (h - y0)) / 220); i++) {
        const x = r() * w;
        const y = y0 + 4 + r() * (h - y0 - 8);
        g.rect(x, y, 8, 1).fill({ color: 0xffffff, alpha: 0.28 }).rect(x + 3, y + 3, 5, 1).fill(a(1));
      }
      return;
    case 'sand':
      for (let i = 0; i < Math.floor((w * (h - y0)) / 45); i++) g.rect(r() * w, y0 + 2 + r() * (h - y0 - 4), 1, 1).fill(a(1.4));
      for (let i = 0; i < 4; i++) g.rect(r() * (w - 30), y0 + 14 + r() * (h - y0 - 28), 24, 1).fill(a(0.7));
      return;
  }
}

// The back wall band (0..wallH), over the plain wall colour; `line` is the room's usual panel-line colour.
// The top-left strip where the room's name and its line sit is drawn at a third of the strength, so
// the words still read.
export function drawWallPattern(g0: Graphics, pattern: WallPattern, accent: number, line: number, room: { w: number; wallH: number }, seed: number): void {
  const { w, wallH } = room;
  const g = clipPen(g0, 0, 0, w, wallH) as unknown as Graphics;
  const top = wallH - 4; // the skirting starts here
  const r = rnd(seed + 5);
  const name = (x: number, y: number) => x < 150 && y < 38;
  const put = (x: number, y: number, bw: number, bh: number, color: number, alpha: number) => g.rect(x, y, bw, bh).fill({ color, alpha: name(x, y) ? alpha * 0.33 : alpha });
  switch (pattern) {
    case 'panels':
      for (let x = 10; x < w; x += 12) g.rect(x, wallH - 18, 1, 14).fill(line);
      return;
    case 'plain':
      return;
    case 'stripes':
      for (let x = 0; x < w; x += 16) for (let y = 0; y < top; y += 6) put(x, y, 8, 6, accent, 0.4);
      return;
    case 'bricks':
      for (let y = 5, j = 0; y < top; y += 8, j++) {
        put(0, y, 150, 1, accent, 0.6);
        put(150, y, w - 150, 1, accent, 0.6);
        for (let x = j % 2 ? 8 : 0; x < w; x += 16) put(x, y - 7, 1, 7, accent, 0.6);
      }
      return;
    case 'wallpaper-dots':
      for (let y = 4, j = 0; y < top - 1; y += 8, j++) for (let x = j % 2 ? 8 : 3; x < w; x += 10) put(x, y, 3, 3, accent, 0.6);
      return;
    case 'shelves': {
      // Two shelves of small books along the right; the name stays clear on the left.
      const x0 = Math.round(w * 0.42);
      for (const sy of [top - 2, top - 21]) {
        g.rect(x0, sy, w - x0 - 8, 3).fill({ color: accent, alpha: 0.7 });
        for (let x = x0 + 2; x < w - 14; ) {
          const bw = 3 + ((r() * 3) | 0);
          const bh = 7 + ((r() * 7) | 0);
          g.rect(x, sy - bh, bw, bh).fill({ color: accent, alpha: 0.35 + r() * 0.35 });
          x += bw + 1;
        }
      }
      return;
    }
  }
}

// One picture of letters, drawn pixel by pixel at `px` screen pixels each.
function paint(rows: string[], palette: Record<string, string>, x: number, y: number, px: number): Graphics {
  const g = new PIXI.Graphics();
  rows.forEach((row, j) =>
    [...row].forEach((ch, i) => {
      const col = palette[ch];
      if (col) g.rect(x + i * px, y + j * px, px, px).fill(hex(col));
    }),
  );
  return g;
}

// Pictures that loop through their frames, each at its own pace.
function looper(c: Container, frames: Graphics[], fps: number): (dt: number) => void {
  frames.forEach((g, i) => {
    g.visible = i === 0;
    c.addChild(g);
  });
  let at = 0;
  let shown = 0;
  return (dt) => {
    if (frames.length < 2) return;
    at += dt;
    const step = 1000 / fps;
    if (at < step) return;
    at %= step;
    frames[shown]!.visible = false;
    shown = (shown + 1) % frames.length;
    frames[shown]!.visible = true;
  };
}

export interface FlairArt {
  c: Container;
  tick(dt: number, t: number): void;
  walker?: { prop: Prop; at: Rect }; // the room's walking helper: not drawn here, Tiny HQ walks it
  pages?: { n: number; name: string; at: Rect }[]; // props with a page ("opens"); n is the prop's place in the look's list
}

export function drawFlair(
  f: Flair,
  room: { w: number; h: number; wallH: number; seed: number; night: boolean; avoid: Rect[]; mural?: Rect },
): FlairArt | undefined {
  const spot = emblemSpot(room.w, room.h, room.wallH, room.avoid);
  const ticks: ((dt: number) => void)[] = [];
  const c = new PIXI.Container();
  c.eventMode = 'none';
  let walker: FlairArt['walker'];
  const pages: NonNullable<FlairArt['pages']> = [];

  // The wall picture, in place of the poster.
  if (f.mural && room.mural) {
    const m = room.mural;
    const fr = new PIXI.Graphics();
    fr.rect(m.x + 2, m.y + 3, m.w, m.h).fill({ color: 0x000000, alpha: 0.18 });
    fr.rect(m.x, m.y, m.w, m.h).fill(0x4a3a2c);
    fr.rect(m.x + 2, m.y + 2, m.w - 4, m.h - 4).fill(room.night ? 0x2a2f45 : 0xfbf7ee);
    c.addChild(fr);
    ticks.push(looper(c, f.mural.frames.map((rows) => paint(rows, f.mural!.palette, m.x + 4, m.y + 4, muralPx(m))), f.mural.fps));
  }

  // The props, 3x (big ones 4x), each with a soft shadow, looping on its own beat.
  if (hasTheme(f) && f.props?.length) {
    const fixed = [...room.avoid, ...(room.mural && f.mural ? [room.mural] : []), ...(spot ? [spot] : [])];
    // The walking helper gets its spot first: in a full room the last props are the ones left out.
    const walks = f.props.findIndex((p) => p.walks);
    const order = walks < 0 ? f.props.map((_, i) => i) : [walks, ...f.props.map((_, i) => i).filter((i) => i !== walks)];
    const placed = propSpots(room, fixed, order.map((i) => f.props![i]!.place), order.map((i) => !!f.props![i]!.big));
    const spots: (Rect | undefined)[] = [];
    order.forEach((i, k) => (spots[i] = placed[k]));
    f.props.forEach((p, i) => {
      const at = spots[i];
      if (!at) return;
      if (i === walks) {
        walker = { prop: p, at };
        return;
      }
      const sh = new PIXI.Graphics();
      sh.ellipse(at.x + at.w / 2, at.y + at.h, at.w * 0.4, 4).fill({ color: 0x000000, alpha: 0.18 });
      c.addChild(sh);
      ticks.push(looper(c, p.frames.map((rows) => paint(rows, p.palette, at.x, at.y, at.w / PROP_SIZE)), p.fps));
      if (p.opens) pages.push({ n: i, name: p.name, at });
    });
  }

  const extra = { ...(walker ? { walker } : {}), ...(pages.length ? { pages } : {}) };
  if (!spot) return ticks.length || walker ? { c, tick: (dt) => ticks.forEach((t) => t(dt)), ...extra } : undefined;
  const cx = spot.x + FRAME / 2;
  const cy = spot.y + FRAME / 2;
  const colour = f.ambient ? hex(f.ambient.colour) : 0xffffff;

  // Behind the frame: the pulse's glow.
  const back = new PIXI.Graphics();
  c.addChild(back);
  const frame = new PIXI.Graphics();
  frame.rect(spot.x + 2, spot.y + 3, FRAME, FRAME).fill({ color: 0x000000, alpha: 0.18 }); // shadow
  frame.rect(spot.x, spot.y, FRAME, FRAME).fill(0x4a3a2c);
  frame.rect(spot.x + 2, spot.y + 2, FRAME - 4, FRAME - 4).fill(room.night ? 0x2a2f45 : 0xfbf7ee);
  c.addChild(frame);
  ticks.push(looper(c, f.emblem.frames.map((rows) => paint(rows, f.emblem.palette, spot.x + 4, spot.y + 4, PX)), f.emblem.fps));
  if (f.motto) {
    const t = new PIXI.Text({ text: f.motto, style: { fontFamily: 'ui-rounded, system-ui', fontSize: 7, fontWeight: '800', fill: room.night ? 0xe9e2f0 : 0x5a4a3c, align: 'center' } });
    t.anchor.set(0.5, 0);
    const half = t.width / 2;
    t.position.set(Math.min(room.w - 8 - half, Math.max(8 + half, cx)), spot.y + FRAME + 2);
    c.addChild(t);
  }
  const fx = new PIXI.Graphics();
  c.addChild(fx);

  // A little seeded randomness, so two rooms with the same effect don't move in step.
  let s = room.seed || 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const inside = { x: 10, y: room.wallH + 4, w: room.w - 20, h: room.h - room.wallH - 14 };
  const dots = Array.from({ length: 6 }, () => ({ x: inside.x + rnd() * inside.w, y: inside.y + rnd() * inside.h, p: rnd() * Math.PI * 2, v: 0.5 + rnd() }));
  const bits = f.ambient?.kind === 'bits'
    ? [0, 1, 2].map((i) => {
        const t = new PIXI.Text({ text: i % 2 ? '1' : '0', style: { fontFamily: 'ui-monospace, monospace', fontSize: 7, fontWeight: '700', fill: colour } });
        c.addChild(t);
        return t;
      })
    : [];

  return {
    c,
    ...(walker ? { walker } : {}),
    tick(dt, t) {
      for (const k of ticks) k(dt);
      if (!f.ambient) return;
      const sec = t / 1000;
      fx.clear();
      switch (f.ambient.kind) {
        case 'sparkle':
          for (const d of dots) {
            const a = Math.max(0, Math.sin(sec * d.v * 1.6 + d.p)) ** 4;
            if (a > 0.02) fx.rect(d.x - 2, d.y, 5, 1).fill({ color: colour, alpha: a }).rect(d.x, d.y - 2, 1, 5).fill({ color: colour, alpha: a });
          }
          break;
        case 'motes':
          for (const d of dots) {
            const x = inside.x + ((d.x - inside.x + sec * 4 * d.v) % inside.w);
            const y = d.y + Math.sin(sec * 0.7 + d.p) * 5;
            fx.circle(x, y, 1).fill({ color: colour, alpha: 0.35 + 0.25 * Math.sin(sec + d.p) });
          }
          break;
        case 'bubbles':
        case 'steam':
          for (let i = 0; i < 4; i++) {
            const k = (sec * 0.35 + i / 4) % 1;
            const x = cx + Math.sin(k * 7 + i * 2) * (f.ambient.kind === 'steam' ? 4 : 6) + (i - 1.5) * 4;
            const y = spot.y - 2 - k * 26;
            if (f.ambient.kind === 'bubbles') fx.circle(x, y, 1.5 + k).stroke({ color: colour, width: 1, alpha: 1 - k });
            else fx.circle(x, y, 2 + k * 3).fill({ color: colour, alpha: 0.35 * (1 - k) });
          }
          break;
        case 'orbit': {
          const a = sec * 1.4;
          fx.circle(cx + Math.cos(a) * (FRAME / 2 + 5), cy + Math.sin(a) * (FRAME / 2 + 5) * 0.6, 2).fill(colour);
          break;
        }
        case 'pulse':
          back.clear();
          for (let i = 6; i >= 1; i--) back.circle(cx, cy, FRAME / 2 + i * 3).fill({ color: colour, alpha: (0.05 + 0.04 * Math.sin(sec * 1.8)) / 1.5 });
          break;
        case 'blink':
          for (let i = 0; i < 3; i++) {
            const on = Math.floor(sec * 2 + i * 0.7) % 3 === i;
            fx.circle(spot.x - 6, spot.y + 6 + i * 9, 2).fill({ color: on ? colour : 0x3a3346, alpha: on ? 1 : 0.5 });
          }
          break;
        case 'bits':
          bits.forEach((b, i) => {
            const k = (sec * 0.3 + i / 3) % 1;
            b.position.set(cx - 10 + i * 8, spot.y - 4 - k * 24);
            b.alpha = k < 0.2 ? k / 0.2 : 1 - k;
          });
          break;
        case 'leaves':
          dots.slice(0, 3).forEach((d, i) => {
            const k = (sec * 0.06 * d.v + i / 3) % 1;
            const x = d.x + Math.sin(k * 12 + d.p) * 10;
            const y = inside.y + k * inside.h;
            fx.ellipse(x, y, 3, 1.5).fill({ color: colour, alpha: k > 0.85 ? (1 - k) / 0.15 : 0.8 });
          });
          break;
        case 'ripple':
          for (let i = 0; i < 2; i++) {
            const k = (sec * 0.25 + i / 2) % 1;
            fx.ellipse(room.w * 0.25, room.h - 64, 4 + k * 22, 2 + k * 8).stroke({ color: colour, width: 1, alpha: 0.6 * (1 - k) });
          }
          break;
      }
    },
  };
}
