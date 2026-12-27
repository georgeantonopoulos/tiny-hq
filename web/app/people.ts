// People in the office: each one has a home spot behind their desk, a walk
// cycle, and a speech bubble. At home they live inside their room (so the desk
// hides their legs); while walking they move onto the hallway layer above all
// rooms. Original pixel art, drawn in code.

import type { Character } from './flair-kit.ts';
import { drawPixels, lookFor, personPixels, SPRITE_W, type Frame, type Palette } from './sprites.ts';

type Pixels = (string | null)[][];

type Container = import('pixi.js').Container;
type Graphics = import('pixi.js').Graphics;

export interface Point {
  x: number;
  y: number;
}

const SPEED = 320; // px per second: a brisk trot, so a trip across the floor takes a few seconds
const STEP_MS = 85; // walk-cycle frame time (quicker steps to match)
const PX = 3; // screen pixels per sprite pixel

export class Person {
  readonly id: string;
  readonly name: string;
  readonly root: Container = new PIXI.Container();
  readonly #frames: Record<Frame, Graphics>;
  readonly #body: Container = new PIXI.Container();
  readonly #bubble: Container = new PIXI.Container();
  readonly #bubbleBg: Graphics = new PIXI.Graphics();
  readonly #bubbleText: import('pixi.js').Text;
  #until = 0;
  #path: Point[] = [];
  #onArrive: (() => void) | undefined;
  #stepT = 0;
  #nextBlink = 0; // ms until the next blink
  #frame: Frame = 'idle';
  readonly #phase: number;
  readonly #half: number; // half the sprite's width on screen
  readonly home: Point; // world coordinates
  readonly #homeParent: Container;
  #hallway: Container | undefined;
  typing = false; // busy at the desk: faster bob, and a "…" over their head
  readonly #dots: Graphics = new PIXI.Graphics();
  mood: 'idle' | 'working' | 'blocked' = 'idle';
  #trick: { kind: 'spin' | 'hop'; t: number; face: number } | undefined; // a happening's little move (see antics.ts)
  readonly #tall: number;
  readonly #palette: Palette;
  #shadow: Graphics | undefined;

  constructor(o: { id: string; name: string; palette: Palette; tie: string; home: Point; homeParent: Container; homeIndex?: number; phase?: number; pixels?: (f: Frame) => Pixels; character?: Character; px?: number }) {
    this.id = o.id;
    this.name = o.name;
    this.home = o.home;
    this.#homeParent = o.homeParent;
    this.#phase = o.phase ?? 0;
    const look = lookFor(o.id === 'manager' ? 'Manager' : o.name);
    const px = o.px ?? PX; // a smaller helper (a pet) draws its pixels smaller
    const idle = o.pixels ? o.pixels('idle') : undefined;
    this.#half = ((idle?.[0]?.length ?? SPRITE_W) * px) / 2;
    const tall = (idle?.length ?? 16) * px;
    this.#tall = tall;
    this.#palette = o.palette;
    const draw = (f: Frame) => {
      const g = new PIXI.Graphics();
      drawPixels(g, o.pixels ? o.pixels(f) : personPixels(o.palette, o.tie, f, look, o.character), 0, 0, px);
      g.visible = f === 'idle';
      this.#body.addChild(g);
      return g;
    };
    this.#frames = { idle: draw('idle'), blink: draw('blink'), stepA: draw('stepA'), stepB: draw('stepB') };
    // A soft shadow under their feet, then the body. Sprites are 36px wide;
    // flip around their middle when walking left.
    this.root.addChild(new PIXI.Graphics().ellipse(this.#half, tall, Math.min(14, this.#half * 0.8), 4).fill({ color: 0x000000, alpha: 0.18 }));
    this.#body.pivot.set(this.#half, 0);
    this.#body.position.set(this.#half, 0);
    this.root.addChild(this.#body);
    this.#nextBlink = 1500 + (this.#phase * 613) % 3000;
    this.#bubbleText = new PIXI.Text({ text: '', style: { fontFamily: 'ui-rounded, system-ui', fontSize: 11, fill: 0x221d28, wordWrap: true, wordWrapWidth: 220 } });
    this.#bubbleText.position.set(8, 6);
    this.#bubble.addChild(this.#bubbleBg, this.#bubbleText);
    this.#bubble.visible = false;
    this.root.addChild(this.#bubble);
    this.#dots.visible = false;
    this.root.addChild(this.#dots);
    this.#goHome(o.homeIndex);
  }

  // Nobody at the keyboard: head down, eyes shut. Only at their own desk, never on the move.
  asleep = false;
  #roused = 0; // looked up at the pointer, until this time
  #zz?: Graphics;
  #arm?: Graphics;

  // The pointer is on their room: a sleeper lifts their head for a moment.
  rouse(ms: number): void {
    this.#roused = performance.now() + ms;
  }

  // A hand in the air while they need an answer.
  set hand(up: boolean) {
    if (up && !this.#arm) {
      const g = new PIXI.Graphics();
      // Drawn from the shoulder up, in the sprite's own 3px squares.
      g.rect(-3, -15, 6, 15).fill(this.#palette.shirt).rect(-3, -21, 6, 6).fill(this.#palette.skin);
      g.position.set(this.#half + 16.5, this.#tall * 0.62);
      this.addToBody(g);
      this.#arm = g;
    }
    if (this.#arm) this.#arm.visible = up;
  }

  // Head down over the desk, with a few z's. The z's drift only when the page moves.
  #doze(t: number, still: boolean): boolean {
    const down = this.asleep && performance.now() > this.#roused && !this.typing && !this.#trick;
    this.#body.rotation = down ? 0.12 : 0;
    if (!down) {
      if (this.#zz) this.#zz.visible = false;
      return false;
    }
    if (!this.#zz) {
      this.#zz = new PIXI.Graphics();
      this.root.addChild(this.#zz);
    }
    const g = this.#zz.clear();
    g.visible = true;
    for (let i = 0; i < 2; i++) {
      const k = still ? 0.35 + i * 0.4 : (t / 3200 + this.#phase * 0.37 + i * 0.5) % 1;
      const u = 2 + i * 0.6; // a pixel z, five squares wide
      const x = this.#half + 10 + k * 14;
      const y = -2 - k * 20;
      const a = still ? 0.9 : Math.min(1, 4 * k, 3 * (1 - k)) * 0.9;
      g.rect(x, y, u * 4, u).rect(x + u * 2, y + u, u, u).rect(x + u, y + u * 2, u, u).rect(x, y + u * 3, u * 4, u).fill({ color: 0xdfe6ff, alpha: a });
    }
    this.#setFrame('blink');
    this.#dots.visible = false;
    this.#body.y = 7 + (still ? 0 : Math.round(Math.sin((t + this.#phase * 97) / 1300)));
    return true;
  }

  // A happening's move, played at their desk: a chair spin or a happy hop (about a second).
  trick(kind: 'spin' | 'hop'): void {
    this.#trick = { kind, t: 0, face: this.#body.scale.x < 0 ? -1 : 1 }; // the way they were facing
  }

  // Turn to face right (1) or left (-1), standing still (a table tennis player facing the table).
  face(dir: 1 | -1): void {
    this.#body.scale.x = dir;
  }

  get walking(): boolean {
    return this.#path.length > 0;
  }

  // Where the person is now, in world coordinates.
  get position(): Point {
    if (this.root.parent === this.#homeParent) return { x: this.#homeParent.x + this.root.x, y: this.#homeParent.y + this.root.y };
    return { x: this.root.x, y: this.root.y };
  }

  #goHome(index = 1): void {
    this.#homeParent.addChildAt(this.root, Math.min(index, this.#homeParent.children.length));
    this.root.position.set(this.home.x - this.#homeParent.x, this.home.y - this.#homeParent.y);
  }

  say(text: string, ms = 6000): void {
    const plain = text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
    this.#bubbleText.text = plain.length > 220 ? `${plain.slice(0, 217)}…` : plain;
    const w = Math.min(236, this.#bubbleText.width + 16);
    const h = this.#bubbleText.height + 12;
    this.#bubbleBg.clear().roundRect(0, 0, w, h, 7).fill(0xfdfaf3).poly([10, h, 16, h + 8, 22, h]).fill(0xfdfaf3);
    this.#bubble.position.set(4, -h - 10);
    this.#bubble.visible = true;
    this.#until = performance.now() + ms;
  }

  // Walk along world-coordinate points. Leaves home onto the hallway layer.
  walk(points: Point[], hallway: Container, onArrive?: () => void): void {
    if (!points.length) {
      onArrive?.();
      return;
    }
    const start = this.position;
    if (this.root.parent !== hallway) {
      hallway.addChild(this.root);
      this.root.position.set(start.x, start.y);
    }
    this.#hallway = hallway;
    this.#path = [...points];
    this.#onArrive = onArrive;
  }

  // Walk back along points and sit down again behind the desk.
  walkHome(points: Point[], hallway: Container, onArrive?: () => void): void {
    this.walk([...points, this.home], hallway, () => {
      this.#goHome();
      onArrive?.();
    });
  }

  // Walking, or playing a trick: needs smooth frames.
  get moving(): boolean {
    return this.#path.length > 0 || this.#trick !== undefined;
  }

  // still: no blinking or bobbing at rest (Tiny HQ is drawn still; see Office.animate).
  tick(dtMs: number, t: number, still = false): void {
    if (this.#bubble.visible && performance.now() > this.#until) this.#bubble.visible = false;
    if (this.#arm?.visible) this.#arm.rotation = still ? 0.15 : 0.15 + Math.sin((t + this.#phase * 97) / 260) * 0.16;
    if (this.#path.length) {
      if (this.#zz) this.#zz.visible = false;
      this.#body.rotation = 0;
      const target = this.#path[0]!;
      const dx = target.x - this.root.x;
      const dy = target.y - this.root.y;
      const dist = Math.hypot(dx, dy);
      const step = (SPEED * dtMs) / 1000;
      if (dist <= step) {
        this.root.position.set(target.x, target.y);
        this.#path.shift();
        if (!this.#path.length) {
          this.#setFrame('idle');
          const done = this.#onArrive;
          this.#onArrive = undefined;
          done?.();
          return;
        }
      } else {
        this.root.position.set(this.root.x + (dx / dist) * step, this.root.y + (dy / dist) * step);
        if (Math.abs(dx) > 0.5) this.#body.scale.x = dx < 0 ? -1 : 1;
      }
      this.#stepT += dtMs;
      if (this.#stepT > STEP_MS) {
        this.#stepT = 0;
        this.#setFrame(this.#frame === 'stepA' ? 'stepB' : 'stepA');
      }
      this.#body.y = 0;
      return;
    }
    if (this.#doze(t, still)) return;
    // At rest: blink now and then, and a gentle bob, faster when working or typing.
    if (still) t = 0;
    this.#nextBlink -= still ? 0 : dtMs;
    if (this.#nextBlink <= 0) {
      if (this.#frame === 'blink') {
        this.#setFrame('idle');
        this.#nextBlink = 2500 + Math.random() * 3500;
      } else {
        this.#setFrame('blink');
        this.#nextBlink = 130;
      }
    } else if (this.#frame !== 'idle' && this.#frame !== 'blink') this.#setFrame('idle');
    const busy = this.typing || this.mood === 'working';
    this.#dots.visible = busy;
    if (busy) {
      const g = this.#dots.clear().roundRect(this.#half - 13, -16, 26, 12, 6).fill({ color: 0xfdfaf3, alpha: 0.95 });
      for (let i = 0; i < 3; i++) {
        const up = Math.max(0, Math.sin(t / 160 - i * 0.9)) * 2;
        g.circle(this.#half - 7 + i * 7, -10 - up, 2).fill(0x5d5470);
      }
    }
    this.#body.y = busy ? Math.round(Math.sin((t + this.#phase * 97) / 90) * 1.5) : Math.round(Math.sin((t + this.#phase * 97) / 800));
    if (this.#trick) {
      const k = (this.#trick.t += dtMs) / 1200;
      if (k >= 1) {
        this.#body.scale.x = this.#trick.face;
        this.#trick = undefined;
      } else if (this.#trick.kind === 'spin') this.#body.scale.x = this.#trick.face * (Math.cos(k * Math.PI * 4) || 0.01); // two turns
      else this.#body.y -= Math.round(Math.abs(Math.sin(k * Math.PI * 2)) * 9); // two hops
    }
    void this.#hallway;
  }

  #setFrame(f: Frame): void {
    if (f === this.#frame) return;
    this.#frames[this.#frame].visible = false;
    this.#frames[f].visible = true;
    this.#frame = f;
  }

  addToBody(child: Container | Graphics): void {
    this.#body.addChild(child);
  }

  // A small pill under their feet saying which model they're running on.
  #badge?: Container;
  setBadge(text: string, colour: number): void {
    this.#badge?.destroy({ children: true });
    const c = new PIXI.Container();
    const t = new PIXI.Text({ text, style: { fontFamily: 'ui-rounded, system-ui', fontSize: 8, fontWeight: '700', fill: 0x1d1a24 } });
    const w = t.width + 8;
    const bg = new PIXI.Graphics().roundRect(0, 0, w, 11, 5).fill(colour);
    t.position.set(4, 0.5);
    c.addChild(bg, t);
    c.position.set(this.#half - w / 2, 52);
    this.root.addChild(c);
    this.#badge = c;
  }
}
