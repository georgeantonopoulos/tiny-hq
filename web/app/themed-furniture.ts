// A themed room's desk and seat (flair-kit.ts Furniture), drawn in code in the same 64 x 44 footprint
// as Tiny HQ desk: x..x+64, y-16..y+28 for the desk, the seat at x+21, y+26. The writer picks the
// kind and three colours; the shapes are ours. `live` is what lights up while the room's session runs
// (Tiny HQ desk's monitor): a clock, a meter, a lamp. Nothing the writer sends is ever drawn raw.

import type { Furniture } from './flair-kit.ts';

type Graphics = import('pixi.js').Graphics;

const num = (c: string): number => parseInt(c.slice(1), 16);
const shade = (c: number, k: number): number => {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return (f((c >> 16) & 255) << 16) | (f((c >> 8) & 255) << 8) | f(c & 255);
};
const W = 64;

export function drawThemedDesk(g: Graphics, f: Furniture, x: number, y: number): void {
  const main = num(f.main);
  const top = num(f.top);
  const acc = num(f.accent);
  const dark = shade(main, 0.6);
  const leg = (lx: number) => g.rect(x + lx, y + 20, 5, 9).fill(dark);
  switch (f.desk) {
    case 'chess': {
      // A board on a round-cornered table: 8 x 2 squares in view, pieces, and a clock.
      g.roundRect(x + 2, y - 2, W - 4, 24, 3).fill(main);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 10; c++) g.rect(x + 6 + c * 5.2, y + r * 5.6, 5.2, 5.6).fill((r + c) % 2 ? top : shade(top, 0.35));
      g.rect(x + 12, y - 8, 5, 10).fill(0xf4f1ea).rect(x + 11, y - 11, 7, 4).fill(0xf4f1ea).rect(x + 13, y - 13, 3, 3).fill(acc); // a king
      g.rect(x + 30, y - 4, 4, 6).fill(0x2a2630).rect(x + 29, y - 6, 6, 3).fill(0x2a2630); // a pawn
      g.rect(x + 46, y - 6, 12, 8).fill(0x2a2630).rect(x + 48, y - 4, 3, 3).fill(0xd8d2c0).rect(x + 53, y - 4, 3, 3).fill(0xd8d2c0); // the clock
      leg(4);
      leg(W - 9);
      break;
    }
    case 'mixing': {
      // A slanted studio console: faders, knobs, a meter strip, two speakers on top.
      g.rect(x, y + 2, W, 22).fill(main);
      g.rect(x, y + 2, W, 4).fill(shade(main, 1.4));
      for (let i = 0; i < 9; i++) {
        g.rect(x + 5 + i * 6, y + 9, 2, 12).fill(0x14121a);
        g.rect(x + 3 + i * 6, y + 12 + ((i * 5) % 7), 6, 3).fill(i % 3 === 0 ? acc : top);
      }
      g.rect(x + 2, y - 12, 14, 14).fill(0x1b1922).circle(x + 9, y - 3, 4).fill(shade(top, 0.8));
      g.rect(x + W - 16, y - 12, 14, 14).fill(0x1b1922).circle(x + W - 9, y - 3, 4).fill(shade(top, 0.8));
      leg(3);
      leg(W - 8);
      break;
    }
    case 'bay': {
      // A dark grading bay: three monitors, a keyboard, a panel of trackballs.
      g.rect(x, y + 2, W, 20).fill(main);
      g.rect(x, y + 2, W, 4).fill(top);
      g.rect(x + 2, y - 16, 18, 13).fill(0x15131c).rect(x + 4, y - 14, 14, 9).fill(0x20243a);
      g.rect(x + 23, y - 18, 20, 15).fill(0x15131c).rect(x + 25, y - 16, 16, 11).fill(0x20243a);
      g.rect(x + 46, y - 16, 16, 13).fill(0x15131c).rect(x + 48, y - 14, 12, 9).fill(0x20243a);
      g.rect(x + 4, y + 8, 22, 5).fill(0x2a2735);
      for (let i = 0; i < 3; i++) g.circle(x + 36 + i * 9, y + 11, 3.4).fill(i === 1 ? acc : 0x4b4860);
      leg(3);
      leg(W - 8);
      break;
    }
    case 'bench': {
      // A potting bench: slatted top, a shelf under it, pots on it.
      g.rect(x, y + 2, W, 5).fill(top);
      for (let i = 0; i < 8; i++) g.rect(x + i * 8, y + 2, 1, 5).fill(shade(top, 0.7));
      g.rect(x + 2, y + 7, 4, 22).fill(main).rect(x + W - 6, y + 7, 4, 22).fill(main);
      g.rect(x + 4, y + 18, W - 8, 3).fill(shade(main, 0.9));
      for (const [px, h] of [[8, 9], [26, 12], [46, 8]] as const) {
        g.rect(x + px, y - h + 2, 10, h).fill(acc);
        g.circle(x + px + 5, y - h, 6).fill(0x58b368).circle(x + px + 2, y - h - 3, 4).fill(0x7acb78);
      }
      break;
    }
    case 'workbench': {
      // A heavy wooden bench with a vise and a few tools laid out.
      g.rect(x, y + 1, W, 7).fill(top);
      g.rect(x, y + 8, W, 14).fill(main);
      g.rect(x + 3, y + 10, 18, 9).fill(shade(main, 0.75)).rect(x + 25, y + 10, 18, 9).fill(shade(main, 0.75));
      g.rect(x + 52, y - 8, 8, 9).fill(acc).rect(x + 50, y - 10, 12, 3).fill(0x555a66); // vise
      g.rect(x + 8, y - 3, 16, 3).fill(0xaab2c0).rect(x + 28, y - 7, 3, 8).fill(0x8a5a33).rect(x + 26, y - 9, 7, 3).fill(0xaab2c0);
      leg(3);
      leg(W - 8);
      break;
    }
    case 'drafting': {
      // A slanted drawing table with a sheet, a ruler and a lamp.
      g.poly([x + 2, y + 4, x + W - 2, y + 4, x + W - 6, y - 8, x + 6, y - 8]).fill(top);
      g.poly([x + 12, y + 2, x + W - 14, y + 2, x + W - 18, y - 6, x + 16, y - 6]).fill(0xfdfaf3);
      g.rect(x + 18, y - 3, 26, 2).fill(acc);
      g.rect(x + 4, y + 4, W - 8, 4).fill(main);
      g.rect(x + 8, y + 8, 4, 20).fill(main).rect(x + W - 12, y + 8, 4, 20).fill(main);
      g.rect(x + W - 12, y - 18, 2, 12).fill(0x3a3346).poly([x + W - 18, y - 18, x + W - 6, y - 18, x + W - 9, y - 24, x + W - 15, y - 24]).fill(acc);
      break;
    }
    case 'lab': {
      // A steel bench: beakers, a microscope, a cabinet below.
      g.rect(x, y + 1, W, 5).fill(top);
      g.rect(x, y + 6, W, 17).fill(main);
      g.rect(x + 3, y + 9, 26, 12).fill(shade(main, 0.8)).rect(x + 33, y + 9, 26, 12).fill(shade(main, 0.8));
      g.rect(x + 6, y - 11, 8, 12).fill(0xcfe9f2).rect(x + 7, y - 5, 6, 6).fill(acc);
      g.rect(x + 18, y - 7, 6, 8).fill(0xcfe9f2).rect(x + 19, y - 3, 4, 4).fill(0x9a5ac2);
      g.rect(x + 42, y - 13, 5, 14).fill(0x2a2630).rect(x + 40, y - 3, 12, 4).fill(0x2a2630).rect(x + 46, y - 16, 8, 4).fill(0x555a66);
      leg(3);
      leg(W - 8);
      break;
    }
    case 'counter': {
      // A shop counter: a till, cups and a front panel in the accent colour.
      g.rect(x, y, W, 6).fill(top);
      g.rect(x, y + 6, W, 18).fill(main);
      g.rect(x + 4, y + 10, W - 8, 10).fill(acc);
      g.rect(x + 8, y - 12, 18, 13).fill(0x2a2630).rect(x + 10, y - 10, 14, 6).fill(0x9fd0b0).rect(x + 11, y - 3, 12, 3).fill(0x555a66);
      for (let i = 0; i < 3; i++) g.rect(x + 38 + i * 8, y - 7, 6, 8).fill(i === 1 ? acc : 0xf4f1ea);
      break;
    }
    case 'console': {
      // A game desk: a wide screen, a console box and two pads.
      g.rect(x, y + 3, W, 19).fill(main);
      g.rect(x, y + 3, W, 4).fill(top);
      g.rect(x + 10, y - 18, 40, 20).fill(0x15131c).rect(x + 12, y - 16, 36, 16).fill(shade(acc, 0.5));
      g.rect(x + 20, y - 6, 4, 4).fill(acc).rect(x + 34, y - 10, 6, 4).fill(0xf4f1ea);
      g.rect(x + 4, y + 9, 16, 5).fill(0x2a2735).rect(x + 44, y + 9, 16, 5).fill(0x2a2735);
      g.circle(x + 9, y + 11, 2).fill(acc).circle(x + 52, y + 11, 2).fill(0xf4f1ea);
      leg(3);
      leg(W - 8);
      break;
    }
    case 'library': {
      // A reading desk: stacks of books, an open book, a candle.
      g.rect(x, y + 2, W, 6).fill(top);
      g.rect(x + 2, y + 8, W - 4, 14).fill(main);
      g.rect(x + 4, y + 10, 8, 10).fill(shade(main, 0.8)).rect(x + W - 12, y + 10, 8, 10).fill(shade(main, 0.8));
      g.rect(x + 3, y - 5, 16, 5).fill(acc).rect(x + 5, y - 10, 13, 5).fill(0x3d6a8a).rect(x + 4, y - 14, 12, 4).fill(0xb34a4a);
      g.poly([x + 26, y - 2, x + 44, y - 2, x + 44, y + 2, x + 26, y + 2]).fill(0xfdfaf3).rect(x + 34, y - 4, 1, 6).fill(0x9a8f78);
      g.rect(x + 52, y - 8, 4, 10).fill(0xf4f1ea).rect(x + 53, y - 11, 2, 3).fill(0xf6c945);
      break;
    }
    case 'projector': {
      // A projection booth: a film projector with two reels and a beam of light, film cans beside it.
      g.rect(x, y + 5, W, 6).fill(top);
      g.rect(x + 3, y + 11, 5, 18).fill(dark).rect(x + W - 8, y + 11, 5, 18).fill(dark);
      g.rect(x + 4, y - 8, 24, 14).fill(main).rect(x + 4, y - 8, 24, 3).fill(shade(main, 1.4));
      g.circle(x + 10, y - 14, 7).fill(0x23202c).circle(x + 10, y - 14, 3).fill(acc);
      g.circle(x + 23, y - 14, 7).fill(0x23202c).circle(x + 23, y - 14, 3).fill(acc);
      g.rect(x + 28, y - 4, 7, 7).fill(0x15131c).rect(x + 35, y - 3, 3, 5).fill(0xcfe9f2);
      g.rect(x + 46, y - 3, 14, 4).fill(0x8a8f9a).rect(x + 48, y - 7, 12, 4).fill(0xaab2c0);
      break;
    }
    case 'camrig': {
      // A camera table: a cinema camera with a magazine and a lens, a clapperboard flat beside it.
      g.rect(x, y + 5, W, 6).fill(top);
      g.rect(x + 3, y + 11, 5, 18).fill(dark).rect(x + W - 8, y + 11, 5, 18).fill(dark);
      g.rect(x + 6, y - 8, 26, 14).fill(0x23202c).rect(x + 8, y - 16, 16, 8).fill(0x2f2c3a);
      g.rect(x + 32, y - 6, 12, 10).fill(0x15131c).rect(x + 44, y - 4, 3, 6).fill(0xcfe9f2);
      g.circle(x + 14, y - 3, 2).fill(0xe8453c);
      g.rect(x + 48, y - 3, 14, 8).fill(0x23202c);
      for (let i = 0; i < 4; i++) g.rect(x + 48 + i * 3.5, y - 7, 3.5, 4).fill(i % 2 ? 0x23202c : 0xf4f1ea);
      break;
    }
    case 'nodes': {
      // A compositing station: one wide screen showing a node graph, a keyboard under it.
      g.rect(x, y + 4, W, 17).fill(main).rect(x, y + 4, W, 3).fill(top);
      g.rect(x + 2, y - 20, W - 4, 23).fill(0x15131c).rect(x + 4, y - 18, W - 8, 19).fill(0x161b2e);
      const box = (bx: number, by: number, c: number) => g.rect(x + bx, y + by, 9, 5).fill(c);
      box(8, -14, acc); box(26, -16, top); box(26, -8, shade(acc, 0.7)); box(44, -12, acc);
      g.rect(x + 17, y - 12, 9, 1).fill(0x8a93b5).rect(x + 17, y - 6, 9, 1).fill(0x8a93b5).rect(x + 35, y - 14, 9, 1).fill(0x8a93b5).rect(x + 35, y - 6, 9, 1).fill(0x8a93b5);
      g.rect(x + 16, y + 10, 26, 4).fill(0x2a2735);
      leg(3);
      leg(W - 8);
      break;
    }
    case 'easel': {
      // A painter's corner: a canvas on an easel and a mixing palette on the table.
      g.rect(x, y + 8, W, 5).fill(top);
      g.rect(x + 3, y + 13, 5, 16).fill(dark).rect(x + W - 8, y + 13, 5, 16).fill(dark);
      g.rect(x + 6, y - 18, 28, 24).fill(0x6b4a2a).rect(x + 8, y - 16, 24, 20).fill(0xfdfaf3);
      g.rect(x + 11, y - 12, 10, 6).fill(acc).rect(x + 20, y - 8, 9, 8).fill(shade(acc, 0.6)).rect(x + 12, y - 4, 7, 3).fill(top);
      g.rect(x + 14, y + 6, 2, 4).fill(0x6b4a2a).rect(x + 24, y + 6, 2, 4).fill(0x6b4a2a);
      g.ellipse(x + 48, y + 5, 11, 5).fill(0xd9b98a).circle(x + 43, y + 4, 2).fill(acc).circle(x + 49, y + 3, 2).fill(0x4a8cd9).circle(x + 53, y + 6, 2).fill(0x58b368);
      break;
    }
    case 'terminal': {
      // A retro terminal: a boxy beige screen, green text, a clunky keyboard.
      g.rect(x, y + 6, W, 15).fill(main).rect(x, y + 6, W, 3).fill(top);
      g.rect(x + 14, y - 20, 36, 26).fill(0xcfc8b4).rect(x + 18, y - 17, 28, 19).fill(0x0b1a10);
      for (let i = 0; i < 4; i++) g.rect(x + 20, y - 14 + i * 4, 10 + ((i * 7) % 12), 1).fill(0x3fbf63);
      g.rect(x + 12, y + 9, 40, 5).fill(0xb9b2a0);
      leg(3);
      leg(W - 8);
      break;
    }
  }
}

// What lights up while the session runs.
export function drawThemedLive(g: Graphics, f: Furniture, x: number, y: number): void {
  const acc = num(f.accent);
  const on = 0xfff2a8;
  switch (f.desk) {
    case 'chess': g.rect(x + 48, y - 4, 3, 3).fill(on).rect(x + 53, y - 4, 3, 3).fill(0x7cf3a8); break;
    case 'mixing': for (let i = 0; i < 6; i++) g.rect(x + 20 + i * 5, y - 10 + (i % 3) * 2, 3, 8 - (i % 3) * 2).fill(i > 3 ? 0xe8453c : 0x7cf3a8); break;
    case 'bay': g.rect(x + 4, y - 14, 14, 9).fill(0x6fb7ff).rect(x + 25, y - 16, 16, 11).fill(0xff9a62).rect(x + 48, y - 14, 12, 9).fill(0x7cf3a8); break;
    case 'bench': g.circle(x + 31, y - 20, 6).fill({ color: 0xffd36b, alpha: 0.7 }); break;
    case 'workbench': g.rect(x + 8, y - 3, 16, 3).fill(on); break;
    case 'drafting': g.poly([x + W - 18, y - 18, x + W - 6, y - 18, x + W - 9, y - 24, x + W - 15, y - 24]).fill(on); break;
    case 'lab': g.rect(x + 7, y - 4, 6, 5).fill(0x7cf3a8).rect(x + 19, y - 2, 4, 3).fill(0xff7ad9); break;
    case 'counter': g.rect(x + 10, y - 10, 14, 6).fill(on); break;
    case 'console': g.rect(x + 12, y - 16, 36, 16).fill(acc).rect(x + 20, y - 6, 4, 4).fill(on); break;
    case 'projector': g.poly([x + 38, y - 2, x + 62, y - 14, x + 62, y + 4]).fill({ color: 0xfff2a8, alpha: 0.4 }).circle(x + 10, y - 14, 3).fill(on); break;
    case 'camrig': g.circle(x + 14, y - 3, 2.5).fill(0xff5a4a).rect(x + 44, y - 4, 3, 6).fill(on); break;
    case 'nodes': g.rect(x + 8, y - 14, 9, 5).fill(on).rect(x + 44, y - 12, 9, 5).fill(0x7cf3a8); break;
    case 'easel': g.rect(x + 11, y - 12, 10, 6).fill(on); break;
    case 'terminal': g.rect(x + 18, y - 17, 28, 19).fill({ color: 0x3fbf63, alpha: 0.25 }).rect(x + 32, y - 2, 4, 2).fill(0xb8ffcb); break;
    case 'library': g.rect(x + 52, y - 12, 4, 4).fill({ color: 0xffd36b, alpha: 0.9 }); break;
  }
}

export function drawThemedSeat(g: Graphics, f: Furniture, x: number, y: number): void {
  const main = num(f.main);
  const acc = num(f.accent);
  const sx = x + 21;
  const sy = y + 26;
  switch (f.seat) {
    case 'stool': g.roundRect(sx + 3, sy, 16, 7, 3).fill(acc).rect(sx + 9, sy + 7, 4, 7).fill(shade(main, 0.6)); break;
    case 'armchair': g.roundRect(sx - 2, sy, 26, 15, 5).fill(shade(main, 1.1)).roundRect(sx + 2, sy + 1, 18, 9, 3).fill(acc); break;
    case 'throne': g.rect(sx + 2, sy - 6, 18, 8).fill(acc).rect(sx, sy, 22, 12).fill(shade(main, 1.15)).rect(sx + 9, sy - 9, 4, 4).fill(0xf6c945); break;
    case 'beanbag': g.ellipse(sx + 11, sy + 8, 13, 7).fill(acc).ellipse(sx + 11, sy + 6, 9, 4).fill(shade(acc, 1.2)); break;
    case 'bench': g.rect(sx - 4, sy + 2, 30, 6).fill(main).rect(sx - 2, sy + 8, 3, 6).fill(shade(main, 0.6)).rect(sx + 19, sy + 8, 3, 6).fill(shade(main, 0.6)); break;
    case 'director': g.rect(sx + 2, sy - 4, 18, 5).fill(acc).rect(sx, sy + 2, 22, 5).fill(main).rect(sx + 2, sy + 7, 3, 8).fill(shade(main, 0.6)).rect(sx + 17, sy + 7, 3, 8).fill(shade(main, 0.6)); break;
    case 'swivel': g.roundRect(sx + 2, sy, 18, 6, 3).fill(acc).rect(sx + 10, sy + 6, 2, 6).fill(shade(main, 0.6)).rect(sx + 4, sy + 12, 14, 2).fill(shade(main, 0.6)); break;
    case 'sofa': g.roundRect(sx - 7, sy - 1, 36, 14, 4).fill(main).roundRect(sx - 3, sy + 1, 28, 8, 3).fill(acc); break;
    case 'crate': g.rect(sx + 2, sy, 18, 14).fill(main).rect(sx + 2, sy, 18, 3).fill(shade(main, 1.25)).rect(sx + 10, sy, 2, 14).fill(shade(main, 0.7)).rect(sx + 2, sy + 6, 18, 2).fill(acc); break;
  }
}
