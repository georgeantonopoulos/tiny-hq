// A room's lights and its name. The lights say how the room is doing (glance.ts): dark when
// nobody is in, a warm pool of light where someone is working, a coloured frame when it needs
// the owner. The name grows as the floor is zoomed out, so it can be read at any distance.

import { nameScale, type RoomState } from './glance.ts';

type Container = import('pixi.js').Container;
type Graphics = import('pixi.js').Graphics;
type Text = import('pixi.js').Text;

// The same colours as the markers over people's heads.
export const STATE_COLOUR = { stuck: 0xe8604c, asks: 0x5bb8e8 };

export class RoomLight {
  readonly #w: number;
  readonly #h: number;
  readonly #wallH: number;
  readonly #night: boolean;
  readonly #light: Graphics = new PIXI.Graphics();
  readonly #frame: Graphics = new PIXI.Graphics();
  readonly #name: Container = new PIXI.Container();
  readonly #plate: Graphics;
  readonly #label: Text;
  readonly #small: Container[];
  readonly #beside: Container | undefined;
  #state: RoomState | undefined;

  // `small`: what is written under and beside the name, hidden when it is too small to read;
  // `beside`: the one of them that follows the end of the name.
  constructor(o: { room: Container; w: number; h: number; wallH: number; night: boolean; wall: number; label: Text; small: Container[]; beside?: Container | undefined }) {
    this.#w = o.w;
    this.#h = o.h;
    this.#wallH = o.wallH;
    this.#night = o.night;
    this.#label = o.label;
    this.#small = o.small;
    this.#beside = o.beside;
    this.#plate = new PIXI.Graphics().roundRect(-4, -1, o.label.width + 8, o.label.height + 2, 3).fill({ color: o.wall, alpha: 0.92 });
    this.#plate.visible = false;
    this.#name.position.set(o.label.x, o.label.y);
    o.label.position.set(0, 0);
    this.#name.addChild(this.#plate, o.label);
    this.#light.eventMode = this.#frame.eventMode = 'none'; // lit over the props: never takes their taps
    o.room.addChild(this.#light, this.#name, ...o.small, this.#frame);
  }

  get state(): RoomState | undefined {
    return this.#state;
  }

  // `at`: where in the room the light falls when someone is working.
  set(state: RoomState, at: { x: number; y: number }[]): void {
    this.#state = state;
    const g = this.#light.clear();
    if (state === 'asleep') g.rect(4, 4, this.#w - 8, this.#h - 8).fill({ color: 0x0b0d1f, alpha: this.#night ? 0.5 : 0.42 });
    for (const p of at) for (let i = 8; i >= 1; i--) g.ellipse(p.x, p.y, 11 * i, 8 * i).fill({ color: 0xffcf6b, alpha: this.#night ? 0.045 : 0.05 });
    const f = this.#frame.clear();
    f.alpha = 1;
    if (state === 'stuck' || state === 'asks') f.roundRect(6, 6, this.#w - 12, this.#h - 12, 3).stroke({ color: STATE_COLOUR[state], width: 6 });
  }

  // The frame breathes while someone waits; still, it is simply lit.
  tick(t: number, still: boolean): void {
    if (this.#state === 'stuck' || this.#state === 'asks') this.#frame.alpha = still ? 1 : 0.7 + 0.3 * Math.sin(t / 420);
  }

  zoom(s: number): void {
    const k = nameScale(s, 13, { w: this.#label.width, h: this.#label.height }, { w: this.#w - 24, h: this.#wallH - 4 });
    const far = 10 * s < 7.5; // the small print would be under 7.5px
    this.#name.scale.set(k);
    this.#name.y = far ? Math.max(4, (this.#wallH - this.#label.height * k) / 2) : 7;
    if (this.#beside) this.#beside.x = this.#label.width * (k - 1);
    this.#plate.visible = far;
    for (const c of this.#small) c.visible = !far;
  }
}
