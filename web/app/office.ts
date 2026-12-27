// The office floor, drawn with PixiJS from the floor plan the daemon sends.
// Original art: flat shapes and code-drawn pixel sprites. A sunny studio by
// day; after dark the lights go down and the screens and lamps glow.

import type { Floor, Room } from '../../src/office/layout.ts';
import { darker } from './sprites.ts';
import { Person, type Point } from './people.ts';
import { drawObject } from './decor.ts';
import { drawProp, effect, type Effect } from './antics.ts';
import type { Anim, Prop } from './whimsy.ts';
import { gap, pickScene, REST, type AmbientContext, type Scene } from './ambience.ts';
import { drawSign, drawTruck, LAYER, OUTSIDE, scene, type Sign } from './ambient-fx.ts';
import { CALLS, CHATS, ORDERS, TRUCK_NAMES } from './outings.ts';
import { Bubbles, type Answer, type AskInfo, type Speaker } from './bubbles.ts';
import type { SceneObject } from '../../src/office/scene.ts';
import { buildFloorPlan } from './floorplan.ts';
import { drawFloorBase, pingPongTable } from './hallway.ts';
import { drawFloorPattern, drawFlair, drawWallPattern, muralRect, type FlairArt } from './flair.ts';
import { hasTheme, lum, PROP_SIZE, type Character, type Flair } from './flair-kit.ts';
import { COCOA_LINES, petFrame, STAY_MS, STROLL_MS, tiredOne, VISIT_LINES, visitTo } from './pet.ts';
import { nextRoom, roomState, STATE_WORDS, type Dir, type RoomState } from './glance.ts';
import { RoomLight } from './room-light.ts';
import { drawThemedDesk, drawThemedLive, drawThemedSeat } from './themed-furniture.ts';

type Graphics = import('pixi.js').Graphics;
type Container = import('pixi.js').Container;

export { TILE } from './furniture.ts';
import { TILE, desksIn } from './furniture.ts';

// Daytime between 7:00 and 19:00, local time. `?light=night` (or `day`) in the
// address pins one, to see it without waiting for the clock.
export function isNight(d = new Date()): boolean {
  const pinned = new URLSearchParams(location.search).get('light');
  if (pinned === 'night' || pinned === 'day') return pinned === 'night';
  const h = d.getHours();
  return h < 7 || h >= 19;
}

interface Theme {
  night: boolean;
  void: number;
  hall: number; // hallway tiles, two tones
  hallAlt: number;
  hallLine: number;
  wall: number; // back wall of each room
  wallLine: number;
  trim: number; // skirting under the back wall
  edge: number; // outline walls
  floors: number[]; // wood, quiet -> busy
  manager: number;
  archive: number;
  custom: number;
  plank: number;
  plankAlpha: number;
  rugAlpha: number;
  desk: number;
  deskTop: number;
  monitor: number;
  screenOn: number;
  screenOff: number;
  chair: number;
  pot: number;
  potRim: number;
  leaves: number[];
  text: number;
  muted: number;
  plate: number;
  plateText: number;
  sky: number;
  skyLow: number;
  frame: number;
}

// Rugs and accents, picked per room so neighbours differ.
const RUGS = [0xe07a5f, 0x81b29a, 0xf2cc8f, 0x7d9cc9, 0xc59fc9, 0xe8a87c];

const DAY: Theme = {
  night: false,
  void: 0x1d1820,
  hall: 0x2e2732,
  hallAlt: 0x29222d,
  hallLine: 0x352d3a,
  wall: 0xf7efe2,
  wallLine: 0xe8dcc8,
  trim: 0xb98d5e,
  edge: 0x7a5a40,
  floors: [0xcdb08c, 0xd4a774, 0xdba56a, 0xe2a35e],
  manager: 0xd09c64,
  archive: 0xbba78f,
  custom: 0xc8ad8c,
  plank: 0x5a3214,
  plankAlpha: 0.13,
  rugAlpha: 0.85,
  desk: 0x8b5a3c,
  deskTop: 0xa8714b,
  monitor: 0x26233a,
  screenOn: 0x9be7ff,
  screenOff: 0x4a4560,
  chair: 0x5c4b7a,
  pot: 0xc8693f,
  potRim: 0xd9804f,
  leaves: [0x3f8f52, 0x57ab63, 0x79c47a],
  text: 0x3b2a1e,
  muted: 0x8a6f55,
  plate: 0xfdf5e6,
  plateText: 0x3b2a1e,
  sky: 0xa8dcf5,
  skyLow: 0xc7ecfb,
  frame: 0xffffff,
};

const NIGHT: Theme = {
  ...DAY,
  night: true,
  void: 0x0a0b14,
  hall: 0x13152a,
  hallAlt: 0x101224,
  hallLine: 0x191c35,
  wall: 0x3a3a5e,
  wallLine: 0x34345a,
  trim: 0x5a4a6a,
  edge: 0x1c1a30,
  floors: [0x4d4256, 0x56455a, 0x5e4858, 0x684a54],
  manager: 0x5a4858,
  archive: 0x47405a,
  custom: 0x4d4458,
  plank: 0x000000,
  plankAlpha: 0.12,
  rugAlpha: 0.5,
  desk: 0x5a3e36,
  deskTop: 0x6e4c40,
  chair: 0x3d3358,
  pot: 0x7a4a3a,
  potRim: 0x8a5644,
  leaves: [0x2a5a48, 0x357058, 0x418564],
  text: 0xf3eefc,
  muted: 0xa9a2c8,
  plate: 0x22203a,
  plateText: 0xf3eefc,
  sky: 0x0b1030,
  skyLow: 0x141a44,
  frame: 0x55557e,
};

const hexOr = (c: string | undefined, f: number) => (c && /^#[0-9a-f]{6}$/i.test(c) ? parseInt(c.slice(1), 16) : f);
// Per channel: scale towards black (k < 1) for saved colours at night.
const dim = (c: number, k: number) => (Math.round(((c >> 16) & 255) * k) << 16) | (Math.round(((c >> 8) & 255) * k) << 8) | Math.round((c & 255) * k);

function seed(s: string): number {
  let h = 7;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

export function ago(ms: number): string {
  if (!ms) return 'never';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 60) return `${Math.max(1, m)}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export interface OfficeHandlers {
  onRoom(room: Room): void;
  onManager(): void;
  onBoard?(): void; // the manager's whiteboard was clicked
  onTimetable?(): void; // the timetable on the manager's wall was clicked
  onDesk?(): void; // the owner's desk was clicked
  onCoffee?(): void; // the coffee room was clicked: its board
  onRoomPage?(folder: string, n: number, name: string): void; // a prop with a page was tapped (web/app/room-page.ts)
  onEmpty(): void;
}

const WALL_H = 46; // back wall band at the top of each room, where the name sits

export class Office {
  readonly app = new PIXI.Application();
  private world!: Container;
  private manager?: Person;
  private floor?: Floor;
  private handlers?: OfficeHandlers;
  private people = new Map<string, Person>();
  // Rooms' walking helpers (pet.ts), by 'pet:<room id>': kept apart from the people, so outings,
  // bubbles and cards never pick them up.
  private pets = new Map<string, { p: Person; room: Room; next: number; out: boolean }>();
  private busySince = new Map<string, number>(); // person id -> when they started working without a break
  private helpedAt = new Map<string, number>(); // person id -> when a helper last brought them cocoa
  private colourOf = new Map<string, string>(); // person id -> shirt colour (their bubble's name tag)
  private bubbles?: Bubbles;
  private hallway?: Container; // people walking between rooms are drawn here, above every room
  private away = new Map<string, Room>(); // person id -> the room they're standing in, while visiting
  private sparks: { g: Graphics; vx: number; vy: number; life: number }[] = [];
  private fx: Effect[] = []; // happenings' moves playing out
  // Each room's flair (flair-kit.ts), by project folder, and the drawn ones looping on the floor.
  private flair = new Map<string, Flair>();
  private flairArt: FlairArt[] = [];
  private props = new Map<string, { g: Graphics; until: number }>(); // person id -> a happening's prop beside them
  // The Tiny HQ sign over the front door, and the free little scenes around the building (ambience.ts).
  private sign?: Sign;
  private plan?: ReturnType<typeof buildFloorPlan>;
  private ground?: Container; // floor-level scenes (robot vacuum, tumbleweed), under the rooms
  private sky?: Container; // scenes that fly over everything
  private lastScene?: Scene;
  private restUntil = new Map<Scene, number>();
  // The camera: glides to whoever's busy or talking, then back to the whole floor.
  // `asked`: the owner asked to go there, so nobody else's news pulls it away.
  private cam: { x: number; y: number; s: number; until: number; since: number; asked?: boolean } | null = null;
  private lights = new Map<string, RoomLight>(); // room id -> its lights and name
  private sessions?: Record<string, 'busy' | 'idle'>; // as last checked; unknown until the first check
  private marks = new Map<string, { ring: Graphics; press: Graphics }>(); // room id -> its hover ring and press tint
  private pointed?: { id: string; by: 'mouse' | 'key' }; // the room the pointer or the keyboard is on
  private pressed?: string;
  private tag?: HTMLElement; // that room's name and how it's doing
  private keys = new Map<string, HTMLButtonElement>(); // room id -> its keyboard button
  private keyLayer?: HTMLElement;
  private seen = { x: NaN, y: NaN, s: NaN }; // the view the names and keyboard buttons were last placed for
  private clock?: { g: Graphics; x: number; y: number; at: string };
  private readonly lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private lastTouch = 0; // the owner panned or zoomed: the camera leaves them alone for a while
  private t = 0;
  // The room whose chat tab is open: a ring in the tab's colour and a "Chat open" tag.
  private tabMark?: Container;
  private tabFor?: { id: string; colour: string };
  private th: Theme = isNight() ? NIGHT : DAY;
  private wallColour = this.th.wall;
  private edgeColour = this.th.edge;

  async mount(host: HTMLElement, handlers: OfficeHandlers): Promise<void> {
    await this.app.init({ resizeTo: host, background: this.th.void, antialias: false, roundPixels: true, autoDensity: true, resolution: devicePixelRatio });
    host.prepend(this.app.canvas);
    this.world = new PIXI.Container();
    this.app.stage.addChild(this.world);
    this.enablePanZoom(host, handlers);
    this.bubbles = new Bubbles(host, (id) => {
      const room = this.roomOf(id);
      if (!room || room.kind === 'staff') return; // staff have no chat to open: their bubble is the report
      if (room.kind === 'manager') handlers.onManager();
      else handlers.onRoom(room);
    });
    this.bubbles.onChange = () => {
      this.showStates();
      this.onWaiting?.();
    };
    this.tag = document.createElement('div');
    this.tag.className = 'room-tag';
    this.tag.hidden = true;
    this.keyLayer = document.createElement('div');
    this.keyLayer.className = 'room-keys';
    this.keyLayer.setAttribute('role', 'group');
    this.keyLayer.setAttribute('aria-label', 'Rooms (arrow keys move between them)');
    this.keyLayer.addEventListener('keydown', (e) => this.arrow(e));
    this.app.canvas.after(this.keyLayer, this.tag);
    // Someone who asked their computer for less motion gets the still office, whatever the switch says.
    this.lessMotion.addEventListener('change', () => this.setAnimated(this.switchedOn));
    this.app.ticker.add((tk) => this.animate(tk.deltaMS));
    document.addEventListener('visibilitychange', () => (document.hidden ? this.app.ticker.stop() : this.app.ticker.start()));
    // A still office: no idle motion, and the floor redraws once a second unless someone
    // walks, the camera glides or you pan or zoom.
    for (const ev of ['pointerdown', 'pointermove', 'wheel'] as const) host.addEventListener(ev, () => this.wake(), { passive: true });
    // Day turns to night (and back): redraw in the other light.
    setInterval(() => {
      if (isNight() !== this.th.night) this.redraw();
    }, 60_000);
  }

  private wakeUntil = 0;
  private ambientIn = 2000; // ms until the next little scene (animations on only)
  // The animation switch (topbar): off keeps Tiny HQ still; on brings back blinking, bobbing,
  // emblems, the sign, the little scenes around the building and the full frame rate.
  animated = false;
  private switchedOn = false;
  setAnimated(switchedOn: boolean): void {
    this.switchedOn = switchedOn;
    const on = switchedOn && !this.lessMotion.matches;
    this.animated = on;
    document.body.classList.toggle('animated', on);
    this.wake();
  }
  // Full frame rate for a moment: something is about to move.
  wake(ms = 1500): void {
    this.wakeUntil = Math.max(this.wakeUntil, performance.now() + ms);
    this.app.ticker.maxFPS = 0;
  }

  // Draws the floor again where it is, keeping where you were looking and who was typing.
  private redraw(): void {
    if (!this.floor || !this.handlers) return;
    const view = { x: this.world.x, y: this.world.y, s: this.world.scale.x };
    const typing = [...this.people].filter(([, p]) => p.typing).map(([id]) => id);
    this.render(this.floor, this.handlers);
    this.world.scale.set(view.s);
    this.world.position.set(view.x, view.y);
    for (const id of typing) {
      const p = this.people.get(id);
      if (p) p.typing = true;
    }
  }

  // The rooms' flair, by project folder; a change redraws the floor.
  setFlair(map: Record<string, Flair>): void {
    const next = new Map(Object.entries(map));
    if (JSON.stringify([...next]) === JSON.stringify([...this.flair])) return;
    this.flair = next;
    this.redraw();
  }

  // A project's themed character, for its card face (glasses on or off with the room's look).
  characterOf(path: string | undefined): Flair['character'] {
    return path ? this.flair.get(path)?.character : undefined;
  }

  get current(): Floor | undefined {
    return this.floor;
  }

  render(floor: Floor, handlers: OfficeHandlers): void {
    this.floor = floor;
    this.handlers = handlers;
    this.th = isNight() ? NIGHT : DAY;
    const th = this.th;
    document.documentElement.dataset.light = th.night ? 'night' : 'day';
    this.sign?.destroy();
    this.sign = undefined;
    this.world.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.people.clear();
    this.pets.clear();
    this.away.clear();
    this.pills.clear();
    this.screens.clear();
    this.sparks = [];
    this.flairArt = [];
    this.lights.clear();
    this.marks.clear();
    this.clock = undefined;
    this.pressed = undefined;
    this.seen.s = NaN;

    // Hallways and common areas: stone pavers and carpet runners along the walking routes, with
    // furnished nooks filling the space the rooms leave empty (honours saved decor).
    const theme = (floor as Floor & { theme?: { corridor?: string; wall?: string; background?: string } }).theme ?? {};
    const k = th.night ? 0.45 : 1;
    this.wallColour = theme.wall ? dim(hexOr(theme.wall, th.wall), k) : th.wall;
    this.edgeColour = theme.wall && /^#[0-9a-f]{6}$/i.test(theme.wall) ? parseInt(darker(theme.wall, th.night ? 0.7 : 0.4).slice(1), 16) : th.edge;
    this.app.renderer.background.color = theme.background ? dim(hexOr(theme.background, th.void), k) : th.void;
    const corridorOverride = theme.corridor ? dim(hexOr(theme.corridor, th.hall), k) : undefined;
    const plan = buildFloorPlan(floor);
    const base = drawFloorBase(floor, plan, {
      night: th.night,
      edge: this.edgeColour,
      trim: th.trim,
      desk: th.desk,
      deskTop: th.deskTop,
      pot: th.pot,
      potRim: th.potRim,
      leaves: th.leaves,
      ...(corridorOverride !== undefined ? { corridorOverride } : {}),
    });
    this.world.addChild(base);
    this.plan = plan;
    this.sign = drawSign(floor.width * TILE, (floor.door.x + 1) * TILE, th.night, floor.names?.office);
    this.world.addChild(this.sign.c);
    this.ground = new PIXI.Container();
    this.world.addChild(this.ground);

    for (const room of floor.rooms) this.world.addChild(this.drawRoom(room, handlers));
    this.hallway = new PIXI.Container();
    this.world.addChild(this.hallway);
    this.sky = new PIXI.Container();
    this.sky.eventMode = 'none';
    this.ground.eventMode = 'none';

    for (const agent of floor.agents) {
      if (agent.id !== 'manager') continue;
      this.manager = this.drawManager(agent.x * TILE, agent.y * TILE, agent.palette, handlers);
    }
    this.world.addChild(this.sky);
    this.tabMark = undefined;
    this.drawTabMark();
    this.fit();
    this.drawKeys(floor);
    // Everyone was drawn afresh: markers and bubbles follow the new figures.
    this.bubbles?.rebind((id) => {
      const p = this.people.get(id);
      return p ? this.speaker(id, p) : undefined;
    });
    this.lit = '';
    this.showStates();
  }

  // Soft light: a few stacked circles, brightest in the middle.
  private glow(g: Graphics, x: number, y: number, r: number, color: number, alpha: number): void {
    for (let i = 10; i >= 1; i--) g.circle(x, y, (r * i) / 10).fill({ color, alpha: alpha / 10 });
  }

  private drawRoom(room: Room, handlers: OfficeHandlers): Container {
    const th = this.th;
    const c = new PIXI.Container();
    c.position.set(room.x * TILE, room.y * TILE);
    const w = room.w * TILE;
    const h = room.h * TILE;
    const g = new PIXI.Graphics();
    // The room's flair tints it, unless the owner's saved decor already colours it.
    const flair = room.kind === 'project' && room.project ? this.flair.get(room.project.path) : undefined;
    if (flair && (flair.floor || flair.wall) && !room.style?.floor && !room.style?.wall) room = { ...room, style: { ...(flair.floor ? { floor: flair.floor } : {}), ...(flair.wall ? { wall: flair.wall } : {}) } };
    const styleFloor = room.style?.floor && /^#[0-9a-f]{6}$/i.test(room.style.floor) ? dim(parseInt(room.style.floor.slice(1), 16), th.night ? 0.45 : 1) : undefined;
    const busy = room.project?.activity ?? 0;
    const fill =
      styleFloor ??
      (room.kind === 'manager'
        ? th.manager
        : room.kind === 'archive'
          ? th.archive
          : room.kind === 'lounge'
            ? th.floors[2]!
          : room.kind === 'custom'
            ? th.custom
            : th.floors[Math.min(th.floors.length - 1, Math.floor(busy * th.floors.length))]!);
    const wall = room.style?.wall && /^#[0-9a-f]{6}$/i.test(room.style.wall) ? dim(parseInt(room.style.wall.slice(1), 16), th.night ? 0.45 : 1) : this.wallColour;
    const s = seed(room.id);
    const darkWall = room.kind === 'project' && !!room.style?.wall && /^#[0-9a-f]{6}$/i.test(room.style.wall) && lum(room.style.wall) < 0.5; // a themed dark wall: the name turns light

    // Wooden floor: planks with staggered joints.
    g.rect(0, 0, w, h).fill(fill);
    // A themed room (flair.floorPattern) draws its own pattern, faint, in the saved floor colour.
    const accentOf = flair?.floorAccent ? dim(parseInt(flair.floorAccent.slice(1), 16), th.night ? 0.45 : 1) : 0x000000;
    if (flair?.floorPattern && flair.floorPattern !== 'planks') drawFloorPattern(g, flair.floorPattern, accentOf, { w, h, wallH: WALL_H }, s);
    else
      for (let y = WALL_H + 10, row = 0; y < h; y += 10, row++) {
        g.rect(0, y, w, 1).fill({ color: th.plank, alpha: th.plankAlpha });
        for (let x = ((row * 23 + s) % 64) - 64; x < w; x += 64) if (x > 0) g.rect(x, y - 10, 1, 10).fill({ color: th.plank, alpha: th.plankAlpha });
      }
    // Back wall with panelling (or the theme's wall pattern), skirting and a shadow on the floor.
    g.rect(0, 0, w, WALL_H).fill(wall);
    drawWallPattern(g, flair?.wallPattern ?? 'panels', accentOf, th.wallLine, { w, wallH: WALL_H }, s);
    g.rect(0, WALL_H - 4, w, 4).fill(th.trim);
    g.rect(0, WALL_H, w, 3).fill({ color: 0x000000, alpha: 0.12 });
    // Window on the back wall (bigger rooms): sky by day, a starry city by night.
    if (room.w >= 7) this.window(g, w - 70, 6, 52, 30, s);
    // Outline walls, with a doorway in the bottom one.
    g.rect(0, 0, 5, h).fill(this.edgeColour);
    g.rect(w - 5, 0, 5, h).fill(this.edgeColour);
    g.rect(0, h - 5, w, 5).fill(this.edgeColour);
    g.rect(w / 2 - TILE / 2, h - 5, TILE, 5).fill(fill);

    // Furniture: rugs and wall things go on the floor layer (under the people,
    // who stand at index 1), desks and plants in front of them.
    if (room.kind === 'project') this.furnishProject(c, g, room, s);
    if (room.kind === 'archive') this.furnishArchive(g, room);
    if (room.kind === 'manager') this.furnishManager(c, g, room);
    if (room.kind === 'lounge') this.furnishLounge(c, g, room);
    if (room.kind === 'staff') this.furnishStaff(c, g, room);
    if (room.kind === 'desk') this.furnishDesk(c, g, room);
    c.addChildAt(g, 0);
    // Saved decor: paintings, plants, rugs... drawn into the floor layer, so it
    // stays under the people however and whenever they're added.
    const objects = ((this.floor as Floor & { objects?: SceneObject[] })?.objects ?? []).filter((o) => o.room === room.id);
    for (const o of objects) {
      drawObject(g, o, TILE);
      // A painting or poster with a label gets a small brass plaque under it.
      if ((o.kind === 'painting' || o.kind === 'poster') && o.label) {
        const plaque = new PIXI.Text({ text: o.label, style: { fontFamily: 'ui-rounded, system-ui', fontSize: 7, fontWeight: '800', fill: 0xd8443c, align: 'center' } });
        plaque.anchor.set(0.5, 0);
        plaque.position.set((o.x + o.w / 2) * TILE, (o.y + o.h) * TILE + 1);
        c.addChild(plaque);
      }
    }
    // The flair's emblem, plaque and effect, clear of the decor and the poster (furnishProject).
    if (flair) {
      const avoid = objects.map((o) => ({ x: o.x * TILE, y: o.y * TILE, w: o.w * TILE, h: o.h * TILE }));
      const big = room.w >= 7 && h - WALL_H > 120;
      const mural = big && flair.mural ? muralRect(WALL_H, w) : undefined;
      if (big) avoid.push(mural ?? { x: 14, y: WALL_H + 8, w: 26, h: 32 });
      const art = drawFlair(flair, { w, h, wallH: WALL_H, seed: s, night: th.night, avoid, ...(mural ? { mural } : {}) });
      if (art) {
        // One floor layer at index 0, so the people (put in at index 1) stay in front of it.
        const under = new PIXI.Container();
        c.removeChild(g);
        under.addChild(g, art.c);
        c.addChildAt(under, 0);
        this.flairArt.push(art);
        for (const pg of art.pages ?? []) this.pageProp(c, room, pg);
        if (art.walker && room.kind === 'project') this.addPet(room, c, art.walker);
      }
    }

    // Name on the back wall.
    const label = new PIXI.Text({
      text: room.name,
      style: { fontFamily: 'ui-rounded, system-ui, sans-serif', fontSize: 13, fontWeight: '800', fill: darkWall ? 0xf4efe6 : th.text },
    });
    label.position.set(11, 7);
    const small: Container[] = [];
    let beside: Container | undefined;
    // Source badges as coloured lights just after the name: Claude, Codex, git.
    if (room.project) {
      const colours: Record<string, number> = { claude: 0xe08a5b, codex: 0x7fb8a4, git: 0xf2b544 };
      const lights = new PIXI.Graphics();
      room.project.sources.forEach((src, i) => lights.circle(label.x + label.width + 9 + i * 10, 15, 3.5).fill(colours[src] ?? 0xffffff));
      small.push(lights);
      beside = lights;
    }
    const sub =
      room.kind === 'project' && room.project
        ? `${ago(room.project.lastActive)} · ${room.project.recentSessions} this month`
        : room.kind === 'archive'
          ? `${room.count} quieter projects filed here`
          : room.kind === 'lounge'
            ? 'Rooms swap what they learned · tap for the board'
          : room.kind === 'custom'
            ? 'Extra room'
          : room.kind === 'staff'
            ? (room.staff?.role ?? '')
          : room.kind === 'desk'
            ? 'Reports for you'
            : 'The manager · the whole office';
    const subText = new PIXI.Text({ text: sub, style: { fontFamily: 'ui-rounded, system-ui, sans-serif', fontSize: 10, fill: darkWall ? 0xc9c3d4 : th.muted } });
    subText.position.set(11, 24);
    small.push(subText);
    this.lights.set(room.id, new RoomLight({ room: c, w, h, wallH: WALL_H, night: th.night, wall, label, small, beside }));
    this.interact(c, room, handlers, 3);
    return c;
  }

  // Hover, press and tap, the same for every room; the keyboard's Enter does what a tap does.
  private interact(c: Container, room: Room, handlers: OfficeHandlers, radius: number): void {
    const w = room.w * TILE;
    const h = room.h * TILE;
    c.eventMode = 'static';
    c.cursor = room.kind === 'staff' ? 'default' : 'pointer';
    c.hitArea = new PIXI.Rectangle(0, 0, w, h);
    const press = new PIXI.Graphics().roundRect(4, 4, w - 8, h - 8, radius).fill({ color: 0xf2b544, alpha: 0.18 });
    const ring = new PIXI.Graphics().roundRect(2, 2, w - 4, h - 4, radius).stroke({ color: 0xf2b544, width: 5, alpha: 0.95 });
    press.visible = ring.visible = false;
    // Drawn over the room's props: they must not take the tap that started on one.
    press.eventMode = ring.eventMode = 'none';
    c.addChild(press, ring);
    this.marks.set(room.id, { ring, press });
    c.on('pointerover', (e) => {
      if (e.pointerType === 'mouse') this.point({ id: room.id, by: 'mouse' });
    });
    c.on('pointerout', () => {
      if (this.pressed === room.id) this.press(undefined);
      if (this.pointed?.by === 'mouse' && this.pointed.id === room.id) this.point(undefined);
    });
    c.on('pointerdown', () => this.press(room.id));
    c.on('pointerup', () => this.press(undefined));
    c.on('pointerupoutside', () => this.press(undefined));
    c.on('pointertap', (e) => {
      e.stopPropagation();
      if (this.gestured) return; // that was a pan or pinch, not a tap
      this.enter(room, handlers);
    });
  }

  private enter(room: Room, handlers: OfficeHandlers): void {
    if (room.kind === 'manager') handlers.onManager();
    else if (room.kind === 'desk') handlers.onDesk?.();
    else if (room.kind === 'lounge') handlers.onCoffee?.();
    else if (room.kind !== 'staff') handlers.onRoom(room);
  }

  // The pointer or the keyboard is on a room: it lights up and says how it's doing, and whoever
  // is in looks up (a hop if they're awake and free).
  private point(at: { id: string; by: 'mouse' | 'key' } | undefined): void {
    const was = this.pointed;
    if (was?.id === at?.id && was?.by === at?.by) return;
    this.pointed = at;
    this.showMarks();
    this.showTag();
    if (!at || was?.id === at.id) return;
    for (const id of this.peopleIn(at.id)) {
      const p = this.people.get(id);
      if (!p || p.moving) continue;
      if (p.asleep) p.rouse(1400);
      else if (!this.lessMotion.matches && !p.typing) p.trick('hop');
    }
  }

  private press(id: string | undefined): void {
    this.pressed = id;
    this.showMarks();
  }

  private showMarks(): void {
    for (const [id, m] of this.marks) {
      if (m.ring.destroyed) continue;
      m.press.visible = id === this.pressed;
      m.ring.visible = id === this.pressed || id === this.pointed?.id;
    }
    this.wake();
  }

  // The label by the room under the pointer: its name in full, how it's doing, and the small
  // print that can't be read from this far out. Names come from outside, so text only.
  private showTag(): void {
    const tag = this.tag;
    if (!tag) return;
    const room = this.floor?.rooms.find((r) => r.id === this.pointed?.id);
    tag.hidden = !room;
    if (!room) return;
    const other: Partial<Record<Room['kind'], string>> = { desk: 'reports for you', lounge: 'what the rooms learned', archive: `${room.count ?? 0} quieter projects` };
    const state = this.lights.get(room.id)?.state;
    const name = document.createElement('b');
    name.textContent = room.name;
    const how = document.createElement('span');
    const here = this.peopleIn(room.id);
    const news = (state === 'ready' || state === 'asleep') && this.waiting().some((x) => x.kind === 'news' && here.includes(x.id));
    how.textContent = news ? 'has news for you' : state ? STATE_WORDS[state] : (other[room.kind] ?? '');
    how.className = state ?? '';
    tag.replaceChildren(name, how);
    if (room.project) {
      const last = document.createElement('small');
      last.textContent = `last worked on ${ago(room.project.lastActive)}`;
      tag.append(last);
    }
    this.seen.s = NaN; // placed on the next frame
  }

  // Who belongs in a room.
  private peopleIn(roomId: string): string[] {
    const r = this.floor?.rooms.find((x) => x.id === roomId);
    if (!r) return [];
    if (r.kind === 'manager') return ['manager'];
    if (r.staff) return [r.staff.id];
    return [`lead:${r.id}`];
  }

  // Lights, sleepers and raised hands, from the same facts as the markers over people's heads.
  private lit = ''; // the facts the lights were last drawn from; empty after a redraw of the floor
  private showStates(): void {
    if (!this.floor || !this.sessions || !this.bubbles) return; // not known yet: leave everyone as drawn
    const waiting = new Map(this.bubbles.waiting().map((x) => [x.id, x.kind]));
    // Asked on every refresh: a still office redraws only when someone's state has changed.
    const facts = JSON.stringify([this.sessions, [...waiting].sort()]);
    if (facts === this.lit) {
      if (this.pointed) this.showTag();
      return;
    }
    this.lit = facts;
    for (const room of this.floor.rooms) {
      const light = this.lights.get(room.id);
      if (!light || (room.kind !== 'project' && room.kind !== 'manager' && room.kind !== 'staff')) continue;
      const lit: { x: number; y: number }[] = [];
      const now = this.peopleIn(room.id).map((id) => {
        const n = { session: this.sessions![id], blocked: waiting.get(id) === 'stuck', asks: waiting.get(id) === 'asks' };
        const p = this.people.get(id);
        if (p) {
          p.asleep = id !== 'manager' && !n.session && !n.blocked && !n.asks;
          p.hand = n.blocked || n.asks;
          if (n.session === 'busy') lit.push({ x: p.home.x - room.x * TILE + 18, y: p.home.y - room.y * TILE + 34 });
        }
        return n;
      });
      let state: RoomState = roomState(now);
      if (room.kind === 'manager' && state === 'asleep') state = 'ready'; // your manager's lamp stays on
      light.set(state, lit);
    }
    if (this.pointed) this.showTag(); // after the lights, whose state it reads
    this.wake(300);
  }

  // ---- For the strip in the top bar ----

  onWaiting?: () => void; // who is waiting, or who is working, may have changed

  waiting(): { id: string; room: string; kind: 'stuck' | 'asks' | 'news'; text: string }[] {
    return (this.bubbles?.waiting() ?? []).map((x) => ({ ...x, room: this.roomNameOf(x.id) }));
  }

  working(): { id: string; room: string }[] {
    return Object.entries(this.sessions ?? {})
      .filter(([id, st]) => st === 'busy' && this.people.has(id))
      .map(([id]) => ({ id, room: this.roomNameOf(id) }));
  }

  private roomNameOf(id: string): string {
    return id === 'manager' ? (this.floor?.names?.manager ?? 'Manager') : (this.roomOf(id)?.name ?? '');
  }

  // the owner asked to see someone: go there now, wherever the view was, and open what they
  // have to say. The view stays while their bubble is open, then goes back to the whole floor.
  visit(id: string): void {
    const room = this.roomOf(id) ?? this.floor?.rooms.find((r) => r.id === id);
    if (!room) return;
    const now = performance.now();
    this.cam = { ...(this.near(room) ?? this.fitView()), until: now + 9000, since: now, asked: true };
    this.wake();
    this.bubbles?.close();
    this.bubbles?.open(id);
  }

  // ---- Rooms by keyboard: one stop for Tab, arrows between rooms, Enter goes in ----

  private drawKeys(floor: Floor): void {
    const layer = this.keyLayer;
    if (!layer) return;
    const had = this.keyRoom();
    const rooms = floor.rooms.filter((r) => r.kind !== 'staff').sort((a, b) => Number(b.kind === 'manager') - Number(a.kind === 'manager') || a.y - b.y || a.x - b.x);
    this.keys = new Map(
      rooms.map((r, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('aria-label', r.name);
        b.tabIndex = i ? -1 : 0;
        b.addEventListener('focus', () => {
          for (const x of this.keys.values()) x.tabIndex = x === b ? 0 : -1;
          if (!b.matches(':focus-visible')) return;
          this.point({ id: r.id, by: 'key' });
          if (this.offScreen(r)) this.visit(r.id);
        });
        b.addEventListener('blur', () => {
          if (this.pointed?.by === 'key') this.point(undefined);
        });
        b.addEventListener('click', () => this.enter(r, this.handlers!));
        return [r.id, b];
      }),
    );
    layer.replaceChildren(...this.keys.values());
    if (had) this.keys.get(had)?.focus({ preventScroll: true });
  }

  private keyRoom(): string | undefined {
    return [...this.keys].find(([, b]) => b === document.activeElement)?.[0];
  }

  private arrow(e: KeyboardEvent): void {
    const dir = ({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as Record<string, Dir>)[e.key];
    const from = this.keyRoom();
    if (!dir || !from || !this.floor || e.metaKey || e.ctrlKey || e.altKey) return;
    const to = nextRoom(this.floor.rooms.filter((r) => this.keys.has(r.id)), from, dir);
    if (!to) return; // nothing that way: the key keeps its usual job
    e.preventDefault();
    this.keys.get(to)?.focus({ preventScroll: true });
  }

  private onScreen(room: Room): { x: number; y: number; w: number; h: number } {
    const s = this.world.scale.x * TILE;
    return { x: this.world.x + room.x * s, y: this.world.y + room.y * s, w: room.w * s, h: room.h * s };
  }

  private offScreen(room: Room): boolean {
    const b = this.onScreen(room);
    return b.x < 0 || b.y < 0 || b.x + b.w > this.app.screen.width || b.y + b.h > this.app.screen.height;
  }

  // After the view moves: names at a readable size, keyboard buttons and the label on their rooms.
  private follow(): void {
    const { x, y } = this.world;
    const s = this.world.scale.x;
    if (!this.floor || (x === this.seen.x && y === this.seen.y && s === this.seen.s)) return;
    if (s !== this.seen.s) for (const l of this.lights.values()) l.zoom(s);
    this.seen = { x, y, s };
    for (const room of this.floor.rooms) {
      const at = this.onScreen(room);
      const b = this.keys.get(room.id);
      if (b) {
        b.style.transform = `translate(${at.x}px, ${at.y}px)`;
        b.style.width = `${at.w}px`;
        b.style.height = `${at.h}px`;
      }
      if (this.tag && !this.tag.hidden && this.pointed?.id === room.id) {
        const tw = this.tag.offsetWidth;
        const th = this.tag.offsetHeight;
        const left = Math.max(6, Math.min(this.app.screen.width - tw - 6, at.x + at.w / 2 - tw / 2));
        const below = at.y + at.h + 6;
        const top = below + th < this.app.screen.height - 60 ? below : Math.max(6, at.y - th - 6);
        this.tag.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
      }
    }
  }

  // The clock on your manager's wall tells the time.
  private tellTime(): void {
    const c = this.clock;
    if (!c || c.g.destroyed) return;
    const d = new Date();
    const at = `${d.getHours()}:${d.getMinutes()}`;
    if (c.at === at) return;
    c.at = at;
    c.g.clear();
    const hand = (turn: number, len: number, width: number) => {
      const a = turn * Math.PI * 2;
      c.g.moveTo(c.x, c.y).lineTo(c.x + Math.sin(a) * len, c.y - Math.cos(a) * len).stroke({ color: 0x2a2230, width });
    };
    hand(((d.getHours() % 12) + d.getMinutes() / 60) / 12, 5, 2.4);
    hand(d.getMinutes() / 60, 8, 1.4);
  }

  private window(g: Graphics, x: number, y: number, w: number, h: number, s: number): void {
    const th = this.th;
    g.rect(x, y, w, h).fill(th.frame);
    g.rect(x + 3, y + 3, w - 6, h - 6).fill(th.sky);
    g.rect(x + 3, y + h * 0.6, w - 6, h * 0.4 - 3).fill(th.skyLow);
    if (th.night) {
      for (let i = 0; i < 9; i++) g.rect(x + 5 + ((i * 7 + s) % (w - 10)), y + 6 + ((i * 5 + s) % (h - 12)), 2, 2).fill(i % 3 ? 0xffd36b : 0x7cf3ff);
      g.circle(x + w - 12, y + 10, 3).fill(0xfdf3c8);
    } else {
      g.roundRect(x + 7 + (s % 12), y + 8, 11, 4, 2).fill(0xffffff);
      g.roundRect(x + 26 + (s % 7), y + 13, 8, 3, 2).fill(0xffffff);
    }
    g.rect(x + w / 2 - 1, y + 3, 2, h - 6).fill(th.frame);
    g.rect(x - 2, y + h, w + 4, 3).fill(th.trim);
  }

  // A desk monitor that's on while that person's Claude session is running.
  private screens = new Map<string, Graphics>();
  private addScreen(id: string, c: Container, x: number, y: number, themed?: Flair): void {
    if (themed?.furniture) {
      const lit = new PIXI.Graphics();
      drawThemedLive(lit, themed.furniture, x, y);
      lit.visible = false;
      c.addChild(lit);
      this.screens.set(id, lit);
      return;
    }
    const glow = new PIXI.Graphics()
      .rect(x + 21, y - 14, 22, 12)
      .fill(this.th.screenOn)
      .rect(x + 23, y - 12, 10, 1)
      .fill({ color: 0x14284f, alpha: 0.55 })
      .rect(x + 23, y - 9, 16, 1)
      .fill({ color: 0x14284f, alpha: 0.55 })
      .rect(x + 23, y - 6, 8, 1)
      .fill({ color: 0x14284f, alpha: 0.55 });
    glow.visible = false;
    c.addChild(glow);
    this.screens.set(id, glow);
  }

  // A small coloured pill: which Claude model someone's on.
  private pills = new Map<string, Container>();
  private modelPill(model: string): Container {
    const c = new PIXI.Container();
    const t = new PIXI.Text({ text: model[0]!.toUpperCase() + model.slice(1), style: { fontFamily: 'ui-rounded, system-ui', fontSize: 9, fontWeight: '700', fill: 0x1d1a24 } });
    const bg = new PIXI.Graphics().roundRect(0, 0, t.width + 10, 13, 6).fill(MODEL_COLOURS[model] ?? 0xa99fb5);
    t.position.set(5, 1);
    c.addChild(bg, t);
    return c;
  }

  private desk(g: Graphics, x: number, y: number, screenOn: boolean, mug: number): void {
    const th = this.th;
    const W = TILE * 2;
    g.rect(x, y, W, 22).fill(th.desk);
    g.rect(x, y, W, 5).fill(th.deskTop);
    g.rect(x + 3, y + 22, 4, 6).fill(th.desk);
    g.rect(x + W - 7, y + 22, 4, 6).fill(th.desk);
    // Monitor with a few lines of "code".
    g.rect(x + 19, y - 16, 26, 17).fill(th.monitor);
    g.rect(x + 21, y - 14, 22, 12).fill(screenOn ? th.screenOn : th.screenOff);
    if (screenOn) for (let i = 0; i < 3; i++) g.rect(x + 23, y - 12 + i * 3, 6 + ((i * 7) % 12), 1).fill({ color: 0x14284f, alpha: 0.55 });
    g.rect(x + 30, y + 1, 4, 3).fill(th.monitor);
    // Papers and a mug.
    g.rect(x + 4, y - 2, 10, 6).fill(0xfdfaf3);
    g.rect(x + 6, y - 4, 10, 6).fill(0xf1e9d8);
    g.rect(x + 50, y - 4, 7, 7).fill(mug);
    g.rect(x + 57, y - 2, 2, 3).fill(mug);
    // Chair.
    g.roundRect(x + 21, y + 26, 22, 14, 5).fill(th.chair);
  }

  private plant(g: Graphics, x: number, y: number): void {
    const th = this.th;
    g.rect(x + 4, y + 20, 16, 14).fill(th.pot);
    g.rect(x + 2, y + 18, 20, 4).fill(th.potRim);
    const leaves: [number, number, number][] = [[12, 10, 9], [5, 12, 6], [19, 12, 6], [9, 3, 6], [16, 4, 5]];
    leaves.forEach(([a, b, r], i) => g.circle(x + a, y + b, r).fill(th.leaves[i % 3]!));
  }

  private rug(g: Graphics, cx: number, cy: number, w: number, h: number, colour: number): void {
    g.roundRect(cx - w / 2, cy, w, h, 10).fill({ color: colour, alpha: this.th.rugAlpha });
    g.roundRect(cx - w / 2 + 5, cy + 5, w - 10, h - 10, 7).stroke({ color: 0xffffff, width: 2, alpha: this.th.night ? 0.25 : 0.5 });
  }

  // A name plate in front of the desk, with the model pill inside it on the right.
  private plate(c: Container, name: string, cx: number, y: number, pill?: Container): void {
    const th = this.th;
    const t = new PIXI.Text({ text: name, style: { fontFamily: 'ui-rounded, system-ui, sans-serif', fontSize: 10, fontWeight: '700', fill: th.plateText } });
    const gap = pill ? 5 : 0;
    const inner = t.width + gap + (pill?.width ?? 0);
    const left = cx - inner / 2;
    t.position.set(left, y + 2);
    const bg = new PIXI.Graphics().roundRect(left - 8, y - (pill ? 1 : 0), inner + (pill ? 10 : 16), pill ? 18 : 16, 9).fill({ color: th.plate, alpha: 0.95 });
    c.addChild(bg, t);
    if (pill) {
      pill.position.set(left + t.width + gap, y + 1.5);
      c.addChild(pill);
    }
  }

  private furnishProject(c: Container, g: Graphics, room: Room, s: number): void {
    const th = this.th;
    const p = room.project!;
    const recent = Date.now() - p.lastActive < 24 * 3600 * 1000;
    const w = room.w * TILE;
    const h = room.h * TILE;
    // A themed room (props, desk and character all written) swaps Tiny HQ desk, chair, plant and
    // lamp for its own; any other room keeps them.
    const fl = this.flair.get(p.path);
    const themed = hasTheme(fl) ? fl : undefined;
    const accent = themed?.floorAccent ? parseInt(themed.floorAccent.slice(1), 16) : RUGS[s % RUGS.length]!;
    const { x: deskX, y: deskY } = desksIn(room)[0]!;
    if (themed?.lighting) {
      const lc = parseInt(themed.lighting.slice(1), 16);
      g.rect(0, WALL_H, w, h - WALL_H).fill({ color: lc, alpha: th.night ? 0.1 : 0.07 });
      this.glow(g, deskX + TILE, deskY - 6, 70, lc, th.night ? 0.4 : 0.22);
      this.glow(g, w * 0.2, WALL_H + 30, 40, lc, 0.18);
      this.glow(g, w * 0.8, WALL_H + 30, 40, lc, 0.18);
    }
    this.rug(g, deskX + TILE, deskY - 24, Math.min(w - 40, TILE * 4), Math.min(h - WALL_H - 16, 76), accent);
    if (th.night && recent) this.glow(g, deskX + TILE, deskY - 6, 58, th.screenOn, 0.3);
    // A poster on the wall-side of bigger rooms, a lamp by busy ones at night.
    // (A themed room's mural, drawn with its flair, takes the poster's place.)
    if (room.w >= 7 && h - WALL_H > 120 && !this.flair.get(p.path)?.mural) {
      g.rect(14, WALL_H + 8, 26, 32).fill(th.night ? 0x2a2f55 : 0xffffff);
      g.rect(17, WALL_H + 11, 20, 18).fill(RUGS[(s >> 3) % RUGS.length]!);
      g.circle(27, WALL_H + 20, 5).fill({ color: 0xffffff, alpha: 0.6 });
      g.rect(17, WALL_H + 32, 14, 2).fill(th.night ? 0x555577 : 0xcccccc);
    }
    if (th.night && recent && !themed) {
      this.glow(g, w - 26, h - 44, 34, 0xffd36b, 0.3);
      g.rect(w - 27, h - 40, 3, 22).fill(0x3a3346);
      g.poly([w - 35, h - 40, w - 17, h - 40, w - 21, h - 50, w - 31, h - 50]).fill(0xf2b544);
      g.rect(w - 32, h - 20, 12, 4).fill(0x3a3346);
    }
    // The lead stands behind the desk (added to the room before the desk).
    if (room.lead) {
      this.addPerson(`lead:${room.id}`, room.lead.name, room.lead.palette, darker(room.lead.palette.shirt), c, room, deskX + 14, deskY - 44, room.x * 7 + room.y * 3, themed?.character);
    }
    const front = new PIXI.Graphics();
    if (themed?.furniture) {
      drawThemedDesk(front, themed.furniture, deskX, deskY);
      drawThemedSeat(front, themed.furniture, deskX, deskY);
    } else {
      this.desk(front, deskX, deskY, false, room.lead ? parseInt(room.lead.palette.shirt.slice(1), 16) : 0xffffff);
      this.plant(front, 10, h - 44);
    }
    c.addChild(front);
    this.addScreen(`lead:${room.id}`, c, deskX, deskY, themed);
    const pill = this.modelPill(room.model ?? 'opus');
    this.pills.set(`lead:${room.id}`, pill);
    this.plate(c, room.lead ? room.lead.name : 'lead: hiring', w / 2, Math.min(h - 22, deskY + 44), pill);
  }

  private furnishArchive(g: Graphics, room: Room): void {
    const th = this.th;
    for (let i = 0; i < 3; i++) {
      const x = 14 + i * 40;
      g.rect(x, WALL_H + 10, 32, 76).fill(th.night ? 0x4a4560 : 0x8a8298);
      for (let d = 0; d < 3; d++) {
        g.rect(x + 3, WALL_H + 14 + d * 24, 26, 20).fill(th.night ? 0x5a5470 : 0xa39bb0);
        g.rect(x + 12, WALL_H + 22 + d * 24, 8, 3).fill(0xe9e2f0);
      }
    }
    // Cardboard boxes of old projects.
    const bx = room.w * TILE - 52;
    g.rect(bx, room.h * TILE - 40, 34, 26).fill(0xc79a5e);
    g.rect(bx + 4, room.h * TILE - 58, 26, 20).fill(0xd4a96a);
    g.rect(bx + 14, room.h * TILE - 40, 6, 26).fill({ color: 0x000000, alpha: 0.12 });
  }

  // The coffee room: a hanging sign, a counter with a machine, a round table, two sofas.
  private furnishLounge(c: Container, g: Graphics, room: Room): void {
    const th = this.th;
    const w = room.w * TILE;
    const h = room.h * TILE;
    this.rug(g, w / 2, WALL_H + 36, TILE * 5, 88, 0xe8a87c);
    // Counter along the left of the back wall, with the machine, cups and steam.
    g.rect(12, WALL_H + 4, 92, 26).fill(th.desk);
    g.rect(12, WALL_H + 4, 92, 5).fill(th.deskTop);
    g.rect(20, WALL_H - 22, 26, 28).fill(0x3d3a4a);
    g.rect(24, WALL_H - 18, 18, 8).fill(0x9aa0b8);
    g.rect(29, WALL_H - 4, 8, 8).fill(0xf4f1ea);
    g.rect(22, WALL_H - 22, 22, 3).fill(0xd8443c);
    for (let i = 0; i < 3; i++) g.rect(58 + i * 14, WALL_H - 6, 9, 10).fill([0xf4f1ea, 0xe07a5f, 0x7d9cc9][i]!);
    // Round table with two mugs.
    const tx = w / 2;
    const ty = WALL_H + 62;
    g.ellipse(tx, ty + 14, 30, 11).fill({ color: 0x000000, alpha: 0.14 });
    g.rect(tx - 3, ty, 6, 16).fill(th.desk);
    g.ellipse(tx, ty, 30, 12).fill(th.deskTop);
    g.rect(tx - 14, ty - 8, 9, 8).fill(0xf4f1ea);
    g.rect(tx + 7, ty - 8, 9, 8).fill(0xe07a5f);
    // Two sofas, one each side.
    for (const sx of [24, w - 24 - 34]) {
      g.roundRect(sx, h - 66, 34, 44, 8).fill(0x7d9cc9);
      g.roundRect(sx + 4, h - 58, 26, 30, 6).fill({ color: 0xffffff, alpha: 0.18 });
    }
    this.plant(g, w - 40, WALL_H + 8);
    if (th.night) this.glow(g, w / 2, WALL_H + 20, 70, 0xffc46b, 0.22);
    // The sign: hangs on two chains from the top of the room.
    const sw = 78;
    const sx = w / 2 - sw / 2;
    g.rect(sx + 10, 0, 2, 10).fill(0x6b4a2f);
    g.rect(sx + sw - 12, 0, 2, 10).fill(0x6b4a2f);
    g.roundRect(sx, 10, sw, 22, 5).fill(th.night ? 0x2a2233 : 0x4a3a30).stroke({ color: th.night ? 0xffd36b : 0xf2b544, width: 2 });
    const t = new PIXI.Text({ text: 'COFFEE', style: { fontFamily: 'ui-rounded, system-ui, sans-serif', fontSize: 12, fontWeight: '900', fill: th.night ? 0xffd36b : 0xfff3d1, letterSpacing: 1 } });
    t.position.set(sx + 22, 15);
    c.addChild(t);
    g.rect(sx + 8, 17, 9, 8).fill(0xf4f1ea).rect(sx + 17, 19, 3, 4).stroke({ color: 0xf4f1ea, width: 1 });
  }

  // The owner's desk: an empty chair, a pile of papers, and a red tag with how many are unread.
  private deskBadge?: { tag: Graphics; text: import('pixi.js').Text };
  private furnishDesk(c: Container, g: Graphics, room: Room): void {
    const w = room.w * TILE;
    const h = room.h * TILE;
    const { x: deskX, y: deskY } = desksIn(room)[0]!;
    this.rug(g, deskX + TILE, deskY - 24, Math.min(w - 40, TILE * 4), Math.min(h - WALL_H - 16, 70), 0x7d9cc9);
    // Their chair, waiting for them.
    g.roundRect(deskX + 18, deskY - 34, 28, 30, 6).fill(0x3d3a4a);
    const front = new PIXI.Graphics();
    this.desk(front, deskX, deskY, false, 0x7d9cc9);
    // The papers: a little stack on the desk.
    for (let i = 0; i < 3; i++) front.rect(deskX + 8 + i, deskY - 6 - i * 3, 22, 4).fill(i % 2 ? 0xf4f1ea : 0xffffff).stroke({ color: 0xc9c2b2, width: 1 });
    this.plant(front, 10, h - 44);
    c.addChild(front);
    const tag = new PIXI.Graphics();
    const text = new PIXI.Text({ text: '', style: { fontFamily: 'ui-rounded, system-ui, sans-serif', fontSize: 11, fontWeight: '900', fill: 0xffffff } });
    tag.position.set(deskX + 30, deskY - 26);
    text.position.set(deskX + 36, deskY - 23);
    c.addChild(tag, text);
    this.deskBadge = { tag, text };
    this.showDesk(this.deskUnread);
    this.plate(c, 'You', w / 2, Math.min(h - 22, deskY + 44));
  }

  // How many reports on the owner's desk they haven't opened: a red tag on the pile.
  private deskUnread = 0;
  showDesk(unread: number): void {
    this.deskUnread = unread;
    const b = this.deskBadge;
    if (!b || b.text.destroyed) return;
    b.text.text = unread ? `${unread} new` : '';
    b.tag.clear();
    if (unread) b.tag.roundRect(0, 0, b.text.width + 12, 18, 9).fill(0xd8443c);
  }

  // A staff member's room: a rug, their desk with a screen, and their name plate.
  private furnishStaff(c: Container, g: Graphics, room: Room): void {
    const st = room.staff;
    if (!st) return;
    const w = room.w * TILE;
    const h = room.h * TILE;
    const { x: deskX, y: deskY } = desksIn(room)[0]!;
    this.rug(g, deskX + TILE, deskY - 24, Math.min(w - 40, TILE * 4), Math.min(h - WALL_H - 16, 70), parseInt(st.palette.shirt.slice(1), 16));
    this.addPerson(st.id, st.name, st.palette, darker(st.palette.shirt), c, room, deskX + 14, deskY - 44, room.x * 7);
    const front = new PIXI.Graphics();
    this.desk(front, deskX, deskY, false, parseInt(st.palette.shirt.slice(1), 16));
    this.plant(front, 10, h - 44);
    c.addChild(front);
    this.addScreen(st.id, c, deskX, deskY);
    const pill = this.modelPill('sonnet');
    this.plate(c, st.name, w / 2, Math.min(h - 22, deskY + 44), pill);
  }

  private furnishManager(c: Container, g: Graphics, room: Room): void {
    const th = this.th;
    const w = room.w * TILE;
    const h = room.h * TILE;
    const managerDesk = desksIn(room)[0]!;
    this.rug(g, managerDesk.x + TILE, managerDesk.y - 34, TILE * 5, 100, 0x81b29a);
    if (th.night) this.glow(g, managerDesk.x + TILE, managerDesk.y - 6, 58, th.screenOn, 0.3);
    // The whiteboard the manager loves, with a very important diagram.
    const bx = 150;
    const by = WALL_H + 6;
    g.rect(bx - 3, by - 3, 136, 76).fill(0x9b93a6);
    g.rect(bx, by, 130, 70).fill(th.night ? 0xdfe2f5 : 0xfffdf7);
    g.moveTo(bx + 12, by + 54).lineTo(bx + 40, by + 38).lineTo(bx + 66, by + 44).lineTo(bx + 114, by + 12).stroke({ color: 0x3f6fb5, width: 3 });
    g.circle(bx + 114, by + 12, 4).fill(0xd8443c);
    g.rect(bx + 20, by + 72, 20, 4).fill(0x6b6478);
    const wb = new PIXI.Text({ text: 'SYNERGY ↑', style: { fontFamily: 'ui-rounded, system-ui', fontSize: 10, fontWeight: '700', fill: 0xd8443c } });
    wb.position.set(bx + 10, by + 6);
    // A sofa for "quick syncs", and their trophy.
    const sx = w - 120;
    const sy = h - 60;
    g.rect(sx, sy, 84, 14).fill(th.night ? 0x7a3a3a : 0xc0504d);
    g.rect(sx, sy + 12, 84, 18).fill(th.night ? 0x8e4747 : 0xd9685f);
    g.rect(sx - 5, sy + 6, 9, 24).fill(th.night ? 0x632f2f : 0xa8403d);
    g.rect(sx + 80, sy + 6, 9, 24).fill(th.night ? 0x632f2f : 0xa8403d);
    g.rect(sx + 10, sy + 4, 18, 10).fill(0xf2cc8f);
    const cx = w - 37;
    const cy = WALL_H + 26;
    g.circle(cx, cy, 12).fill(th.trim);
    g.circle(cx, cy, 10).fill(th.night ? 0xdfe2f5 : 0xfffdf7);
    this.clock = { g: new PIXI.Graphics(), x: cx, y: cy, at: '' };
    c.addChild(this.clock.g);
    this.tellTime();
    if (th.night) this.glow(g, 36, h - 52, 40, 0xffd36b, 0.3);
    c.addChild(wb);
    // Click the whiteboard: the project board.
    const hit = new PIXI.Graphics().rect(bx - 3, by - 3, 136, 80).fill({ color: 0xffffff, alpha: 0.001 });
    hit.eventMode = 'static';
    hit.cursor = 'pointer';
    hit.on('pointertap', (e) => {
      e.stopPropagation();
      if (this.gestured) return;
      this.handlers?.onBoard?.();
    });
    c.addChild(hit);
    // The timetable pinned beside it: a little cork board with a grid of slots.
    const tx = 62;
    const ty = WALL_H + 10;
    const tt = new PIXI.Graphics();
    tt.rect(tx - 2, ty - 2, 74, 58).fill(0x8a6a48);
    tt.rect(tx, ty, 70, 54).fill(th.night ? 0xb89a72 : 0xd9b98c);
    tt.rect(tx + 6, ty + 6, 58, 10).fill(0xfdfaf3);
    for (let r = 0; r < 3; r++) {
      tt.rect(tx + 6, ty + 20 + r * 10, 12, 7).fill(r === 1 ? 0x81b29a : 0xfdfaf3);
      tt.rect(tx + 22, ty + 20 + r * 10, 42, 7).fill(0xfdfaf3);
    }
    tt.circle(tx + 35, ty + 2, 3).fill(0xd8443c);
    const ttLabel = new PIXI.Text({ text: 'TIMETABLE', style: { fontFamily: 'ui-rounded, system-ui', fontSize: 7, fontWeight: '700', fill: 0x3f6fb5 } });
    ttLabel.position.set(tx + 10, ty + 7);
    tt.eventMode = 'static';
    tt.cursor = 'pointer';
    tt.on('pointertap', (e) => {
      e.stopPropagation();
      if (this.gestured) return;
      this.handlers?.onTimetable?.();
    });
    c.addChild(tt, ttLabel);
    // The manager stands behind their desk (drawManager adds them at index 1), desk in front.
    const front = new PIXI.Graphics();
    this.desk(front, managerDesk.x, managerDesk.y, false, 0xffd84d);
    this.plant(front, 12, h - 44);
    c.addChild(front);
    this.addScreen('manager', c, managerDesk.x, managerDesk.y);
    const pill = this.modelPill('opus');
    pill.position.set(12, WALL_H + 8);
    c.addChild(pill);
  }

  private addPerson(id: string, name: string, palette: { skin: string; hair: string; shirt: string }, tie: string, roomC: Container, room: Room, lx: number, ly: number, phase: number, character?: Character): Person {
    const p = new Person({ id, name, palette, tie, home: { x: roomC.x + lx, y: roomC.y + ly }, homeParent: roomC, homeIndex: 1, phase, ...(character ? { character } : {}) });
    this.people.set(id, p);
    this.colourOf.set(id, palette.shirt);
    void room;
    return p;
  }

  // A room's walking helper stands where its picture would be, drawn at 2x like a small cub.
  private addPet(room: Room, c: Container, w: NonNullable<FlairArt['walker']>): void {
    const grids = w.prop.frames.map((rows) => rows.map((row) => [...row].map((ch) => (ch === '.' ? null : (w.prop.palette[ch] ?? null)))));
    const size = PROP_SIZE * 2;
    const home = { x: c.x + w.at.x + (w.at.w - size) / 2, y: c.y + w.at.y + w.at.h - size };
    const p = new Person({ id: `pet:${room.id}`, name: w.prop.name, palette: { skin: '#000000', hair: '#000000', shirt: '#000000' }, tie: '#000000', home, homeParent: c, homeIndex: 1, px: 2, pixels: (f) => petFrame(grids, f) });
    this.pets.set(`pet:${room.id}`, { p, room, next: performance.now() + 60_000, out: false });
  }

  // Every few seconds (with the session poll): a helper whose lead or manager has worked a long
  // while without a break takes them a cocoa; otherwise, now and then, it walks about its room.
  private petRounds(now: number): void {
    const hallway = this.hallway;
    if (!hallway) return;
    for (const pet of this.pets.values()) {
      const { p, room } = pet;
      if (pet.out || p.walking || p.root.destroyed) continue;
      const lead = `lead:${room.id}`;
      const who = tiredOne(['manager', lead], this.busySince, this.helpedAt, now);
      const to = who === 'manager' ? this.manager : who ? this.people.get(who) : undefined;
      const toRoom = who ? this.roomOf(who) : undefined;
      if (who && to && toRoom) {
        this.helpedAt.set(who, now);
        pet.out = true;
        const spot = { x: to.home.x + 36, y: to.home.y + 22 };
        const there = toRoom === room ? [spot] : this.route(p.position, room, toRoom, spot);
        p.walk(there, hallway, () => {
          p.say(COCOA_LINES[Math.floor(Math.random() * COCOA_LINES.length)]!, STAY_MS - 3000);
          setTimeout(() => {
            if (p.root.destroyed) return;
            const back = toRoom === room ? [] : this.route(p.position, toRoom, room, { x: p.home.x, y: p.home.y + 6 });
            p.walkHome(back, hallway, () => {
              pet.out = false;
              pet.next = performance.now() + STROLL_MS[0];
            });
          }, STAY_MS);
        });
        continue;
      }
      if (now < pet.next) continue;
      pet.out = true;
      const T = TILE;
      // Now and then a visit: over to another room, a hello, a moment there, then home.
      const away = this.floor ? visitTo(this.floor.rooms, room.id, Math.random(), Math.random()) : undefined;
      if (away) {
        const spot = { x: (away.x + away.w / 2) * T - PROP_SIZE, y: (away.y + away.h) * T - 70 };
        p.walk(this.route(p.position, room, away, spot), hallway, () => {
          p.say(VISIT_LINES[Math.floor(Math.random() * VISIT_LINES.length)]!, STAY_MS - 3000);
          setTimeout(() => {
            if (p.root.destroyed) return;
            p.walkHome(this.route(p.position, away, room, { x: p.home.x, y: p.home.y + 6 }), hallway, () => {
              pet.out = false;
              pet.next = performance.now() + STROLL_MS[0] + Math.random() * (STROLL_MS[1] - STROLL_MS[0]);
            });
          }, STAY_MS);
        });
        continue;
      }
      // A little walk about its own room, then back to its spot.
      const spot = { x: (room.x + 1) * T + Math.random() * (room.w - 3) * T, y: room.y * T + WALL_H + 20 + Math.random() * Math.max(10, room.h * T - WALL_H - 70) };
      p.walk([spot], hallway, () => {
        setTimeout(() => {
          if (p.root.destroyed) return;
          p.walkHome([], hallway, () => {
            pet.out = false;
            pet.next = performance.now() + STROLL_MS[0] + Math.random() * (STROLL_MS[1] - STROLL_MS[0]);
          });
        }, 6000);
      });
    }
  }

  // A prop with a page: tapping it opens the page from the room's own folder.
  private pageProp(c: Container, room: Room, pg: { n: number; name: string; at: { x: number; y: number; w: number; h: number } }): void {
    const folder = room.project?.path;
    if (!folder) return;
    const hit = new PIXI.Container();
    hit.hitArea = new PIXI.Rectangle(pg.at.x, pg.at.y, pg.at.w, pg.at.h);
    hit.eventMode = 'static';
    hit.cursor = 'pointer';
    hit.on('pointertap', (e) => {
      e.stopPropagation();
      if (this.gestured) return;
      this.handlers?.onRoomPage?.(folder, pg.n, pg.name);
    });
    c.addChild(hit);
  }

  private drawManager(x: number, y: number, palette: { skin: string; hair: string; shirt: string }, handlers: OfficeHandlers): Person {
    const room = this.floor!.rooms.find((r) => r.kind === 'manager')!;
    const roomC = this.world.children.find((c) => c.x === room.x * TILE && c.y === room.y * TILE) as Container;
    const manager = this.addPerson('manager', this.floor!.names?.manager ?? 'Manager', palette, '#d8443c', roomC, room, desksIn(room)[0]!.x + 14, desksIn(room)[0]!.y - 44, 0);
    manager.root.eventMode = 'static';
    manager.root.cursor = 'pointer';
    manager.root.on('pointertap', (e) => {
      e.stopPropagation();
      if (this.gestured) return;
      handlers.onManager();
    });
    return manager;
  }

  // Which Claude sessions are running, by person id: busy ones type at their desk.
  // Short jobs (a few seconds) would blink past the 5 s check, so anyone seen
  // working keeps typing for 20 s after.
  private busyUntil = new Map<string, number>();
  private wasBusy = new Set<string>();
  showSessions(busy: Record<string, 'busy' | 'idle'>): void {
    this.sessions = busy;
    const now = performance.now();
    for (const [id, state] of Object.entries(busy)) {
      if (state !== 'busy') continue;
      if (!this.wasBusy.has(id) && (this.busyUntil.get(id) ?? 0) < now) this.focus(id); // just started: go and look
      this.busyUntil.set(id, now + 20_000);
    }
    for (const [id, p] of this.people) {
      const was = p.typing;
      p.typing = (this.busyUntil.get(id) ?? 0) > now;
      if (was && !p.typing) this.sparkle(id); // finished
      if (!p.typing) this.busySince.delete(id);
      else if (!this.busySince.has(id)) this.busySince.set(id, now);
    }
    // Your manager's figure isn't one of this.people, but a helper looks after it too.
    if ((this.busyUntil.get('manager') ?? 0) <= now) this.busySince.delete('manager');
    else if (!this.busySince.has('manager')) this.busySince.set('manager', now);
    this.petRounds(now);
    this.wasBusy = new Set(Object.entries(busy).filter(([, st]) => st === 'busy').map(([id]) => id));
    // Monitors are on wherever a session is running, working or waiting.
    for (const [id, screen] of this.screens) if (!screen.destroyed) screen.visible = id in busy;
    if (this.manager) this.manager.mood = (this.busyUntil.get('manager') ?? 0) > now ? 'working' : 'idle';
  }

  // A reply just came in: the camera visits, they type for a beat, then a "!" pops up over them.
  heard(id: string, text: string, at: string): void {
    if (this.bubbles?.isRead(id, text, at)) return this.update(id, text, at); // already read: no fuss
    this.busyUntil.set(id, Math.max(this.busyUntil.get(id) ?? 0, performance.now() + 2500));
    this.focus(id);
    setTimeout(() => this.update(id, text, at), 900);
  }

  // Pictures someone's latest message points at.
  pictures(id: string, at: string, n: number, load: (who: string, i: number) => Promise<string | undefined>): void {
    if (!this.bubbles) return;
    this.bubbles.loadPicture = load;
    this.bubbles.setPictures(id, at, n);
  }

  // Their latest message (a "!" over them until the owner reads it), without any fuss.
  update(id: string, text: string, at: string): void {
    const p = this.people.get(id);
    if (!p || !this.bubbles) return;
    this.bubbles.update(this.speaker(id, p), text, at);
  }

  // Someone sent a message to someone else on the floor (a room reporting to the manager,
  // The manager handing a room a job): they walk over saying it, their bubble following
  // them, wait a moment at the other desk, and walk back. Mid-walk already, or no
  // route: they just say it at their desk.
  deliver(fromId: string, toId: string, text: string, at: string): void {
    const from = this.people.get(fromId);
    const to = this.people.get(toId);
    const a = this.roomOf(fromId);
    const b = this.roomOf(toId);
    if (!from || !to || !a || !b || a === b || !this.hallway || from.walking) return this.heard(fromId, text, at);
    const hallway = this.hallway;
    // Still standing at someone else's desk from the last message: start from there.
    const here = this.away.get(fromId) ?? a;
    this.focus(toId);
    this.update(fromId, text, at);
    if (here === b) return; // already there
    from.walk(this.route(from.position, here, b, { x: to.home.x + 34, y: to.home.y + 18 }), hallway, () => {
      this.away.set(fromId, b);
      setTimeout(() => {
        // Off to someone else meanwhile: that trip brings them home.
        if (from.root.destroyed || from.walking || this.away.get(fromId) !== b) return;
        from.walkHome(this.route(from.position, b, a, { x: from.home.x, y: from.home.y + 6 }), hallway, () => this.away.delete(fromId));
      }, 2500);
    });
  }

  // A coffee post (src/team/coffee.ts): the rooms that posted walk to the coffee room one after
  // another, each saying their tip there, stay a while, then walk back.
  coffeeBreak(who: { id: string; line: string }[], at: string): void {
    const lounge = this.floor?.rooms.find((r) => r.kind === 'lounge');
    if (!lounge || !this.hallway) return;
    const hallway = this.hallway;
    this.focus(who[0]?.id ?? '');
    who.forEach((w, i) => {
      const p = this.people.get(w.id);
      const home = this.roomOf(w.id);
      if (!p || !home || p.walking) return this.update(w.id, w.line, at);
      const spot = { x: (lounge.x + 2 + i * 2.2) * TILE, y: (lounge.y + lounge.h - 1.6) * TILE };
      setTimeout(() => {
        if (p.root.destroyed || p.walking) return;
        p.walk(this.route(p.position, this.away.get(w.id) ?? home, lounge, spot), hallway, () => {
          this.away.set(w.id, lounge);
          this.update(w.id, `☕ ${w.line}`, at);
          setTimeout(() => {
            if (p.root.destroyed || p.walking || this.away.get(w.id) !== lounge) return;
            p.walkHome(this.route(p.position, lounge, home, { x: p.home.x, y: p.home.y + 6 }), hallway, () => this.away.delete(w.id));
          }, 25_000);
        });
      }, i * 2500);
    });
  }

  // A table tennis match (manager/pingpong, src/team/pingpong.ts): two idle people walk to the
  // table in the recreation corner, rally for about 40 seconds (the ball arcs and bounces,
  // paddles swing, now and then a point), then walk back. Returns whether a match started.
  // `quiet`: started by the floor itself (outings.ts), so the camera stays where you left it.
  tableTennis(players?: string[], quiet = false): boolean {
    const zone = this.plan?.zones.find((z) => z.kind === 'recreation');
    if (!zone || !this.hallway || !this.floor) return false;
    const hallway = this.hallway;
    const idle = (id: string) => {
      const p = this.people.get(id);
      return !!p && !p.walking && !p.typing && this.isFree(id) && this.roomOf(id)?.kind === 'project';
    };
    // Players the match was called for (manager/pingpong) come even while their room is working: the
    // call is someone asking to watch them play, and a room that's chatting is never idle for long.
    const called = (id: string) => {
      const p = this.people.get(id);
      return !!p && !p.walking && this.roomOf(id)?.kind === 'project';
    };
    const picks = (players ?? []).filter(called);
    const rest = [...this.people.keys()].filter((id) => id.startsWith('lead:') && idle(id) && !picks.includes(id));
    while (picks.length < 2 && rest.length) picks.push(rest.splice(Math.floor(Math.random() * rest.length), 1)[0]!);
    if (picks.length < 2) return false;
    // The corner as a room the corridors can reach: its door on the side of the nearest lane.
    const lanes = this.floor.rooms.map((r) => r.corridorY ?? r.y + r.h + 0.5);
    const below = zone.y + zone.h;
    const lane = lanes.reduce((best, l) => (Math.min(Math.abs(l - below), Math.abs(l - zone.y)) < Math.min(Math.abs(best - below), Math.abs(best - zone.y)) ? l : best), lanes[0] ?? below + 0.5);
    const doorY = Math.abs(lane - below) <= Math.abs(lane - zone.y) ? below : zone.y;
    const corner = { id: 'recreation', name: 'Table tennis', kind: 'lounge', x: zone.x, y: zone.y, w: zone.w, h: zone.h, door: { x: zone.x + zone.w / 2, y: doorY }, corridorY: lane } as unknown as Room;
    const t = pingPongTable(zone);
    const SPRITE_W = 36;
    const footY = t.y + t.h / 2 - 44; // feet level with the middle of the table
    const ends: [Point, Point] = [
      // At the table's ends, but never past the corner's edge (onto the next room's wall).
      { x: Math.max(zone.x * TILE + 4, t.x - SPRITE_W - 2), y: footY },
      { x: Math.min((zone.x + zone.w) * TILE - SPRITE_W - 4, t.x + t.w + 2), y: footY },
    ];
    const ps = picks.map((id) => this.people.get(id)!);
    const opener = ['🏓 Fancy a game?', '🏓 Best of three?', '🏓 Loser buys coffee.'];
    const reply = ['🏓 You’re on.', '🏓 Go easy on me.', '🏓 I’ve been practising.'];
    this.sayAs(picks[0]!, opener[Math.floor(Math.random() * opener.length)]!, 5000);
    setTimeout(() => this.sayAs(picks[1]!, reply[Math.floor(Math.random() * reply.length)]!, 5000), 1200);
    if (!quiet) this.focus(picks[0]!);
    let arrived = 0;
    const goHome = (i: number) => {
      const p = ps[i]!;
      const id = picks[i]!;
      const home = this.roomOf(id);
      if (p.root.destroyed || p.walking || this.away.get(id) !== corner || !home) return;
      p.walkHome(this.route(p.position, corner, home, { x: p.home.x, y: p.home.y + 6 }), hallway, () => this.away.delete(id));
    };
    ps.forEach((p, i) => {
      const id = picks[i]!;
      const home = this.away.get(id) ?? this.roomOf(id)!;
      p.walk(this.route(p.position, home, corner, ends[i]!), hallway, () => {
        this.away.set(id, corner);
        p.face(i === 0 ? 1 : -1);
        if (++arrived === 2) this.rally(t, ps, picks, () => [0, 1].forEach((k) => setTimeout(() => goHome(k), k * 700)));
      });
    });
    this.wake(4000);
    return true;
  }

  // The food truck (outings.ts): it drives up the street outside, parks beside the sign and opens
  // its hatch; one to four idle people walk out of the front door, queue, order, and walk back to
  // their desks with a takeaway bag; then the truck drives off. Returns whether it came.
  foodTruck(): boolean {
    if (!this.floor || !this.ground || !this.hallway || this.ground.destroyed) return false;
    const hallway = this.hallway;
    const idle = (id: string) => {
      const p = this.people.get(id);
      return !!p && !p.walking && !p.typing && this.isFree(id) && !this.away.has(id) && this.roomOf(id)?.kind === 'project';
    };
    const pool = [...this.people.keys()].filter((id) => id.startsWith('lead:') && idle(id));
    const buyers: string[] = [];
    const want = 1 + Math.floor(Math.random() * 4);
    while (buyers.length < want && pool.length) buyers.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]!);
    if (!buyers.length) return false;

    const T = TILE;
    const W = this.floor.width * T;
    const doorCx = (this.floor.door.x + 1) * T;
    // Park clear of the sign (about 400 px wide over the door), on whichever side has room.
    const parkX = doorCx + 300 + 80 < W ? doorCx + 300 : Math.max(90, doorCx - 300);
    const roadY = -36; // the truck's wheels on the road, just above the kerb
    const truck = drawTruck(TRUCK_NAMES[Math.floor(Math.random() * TRUCK_NAMES.length)]!, this.th.night);
    this.ground.addChild(truck.c);
    const DRIVE = 5000;
    const STAY = 75_000;
    const MS = DRIVE * 2 + STAY;
    const fromX = -180;
    const toX = W + 180;
    let opened = false;
    let closed = false;
    const ease = (u: number) => 1 - (1 - u) * (1 - u);
    const e: Effect = {
      c: truck.c,
      ms: MS,
      t: 0,
      step: () => {
        let x: number;
        if (e.t < DRIVE) x = fromX + (parkX - fromX) * ease(e.t / DRIVE);
        else if (e.t < DRIVE + STAY) x = parkX;
        else {
          const u = (e.t - DRIVE - STAY) / DRIVE;
          x = parkX + (toX - parkX) * u * u;
        }
        if (!opened && e.t >= DRIVE) {
          opened = true;
          truck.open(true);
        }
        if (!closed && e.t >= DRIVE + STAY) {
          closed = true;
          truck.open(false);
        }
        truck.c.position.set(Math.round(x), roadY + (e.t < DRIVE || e.t > DRIVE + STAY ? Math.round(Math.sin(e.t / 60)) : 0));
        truck.wheels(x / 10);
        truck.c.alpha = Math.min(1, e.t / 600, (MS - e.t) / 600);
      },
    };
    e.step(0);
    this.fx.push(e);

    // The street as a room the corridors reach through the front door (route() walks out of a
    // room's door and in through the next one's; this one's "inside" is the pavement).
    const street = { id: 'street', name: 'Outside', kind: 'lounge', x: this.floor.door.x, y: -2, w: 2, h: 2, door: { x: this.floor.door.x + 1, y: 0 }, corridorY: 0.5 } as unknown as Room;
    const hatch = parkX + truck.hatchX;
    const spot = (i: number): Point => ({ x: hatch - 18 - i * 34, y: -50 });
    const callAt = 1200 + Math.random() * 1500;
    setTimeout(() => this.sayAs(buyers[0]!, CALLS[Math.floor(Math.random() * CALLS.length)]!, 4500), DRIVE + callAt);
    const orders = [...ORDERS].sort(() => Math.random() - 0.5);
    let served = 0; // the queue moves up as each is served
    buyers.forEach((id, i) => {
      setTimeout(() => {
        const p = this.people.get(id);
        const home = this.roomOf(id);
        if (!p || !home || p.root.destroyed || p.walking || p.typing || this.away.has(id)) return;
        this.away.set(id, street);
        p.walk(this.route(p.position, home, street, spot(i)), hallway, () => {
          // Served in arrival order: wait for the ones ahead, then order, take the bag, go back.
          const order = () => {
            if (p.root.destroyed || this.away.get(id) !== street) return;
            this.sayAs(id, orders[i % orders.length]!, 3500);
            setTimeout(() => {
              if (p.root.destroyed || this.away.get(id) !== street) return;
              served++;
              this.giveProp(id, 'takeaway');
              p.walkHome(this.route(p.position, street, home, { x: p.home.x, y: p.home.y + 6 }), hallway, () => this.away.delete(id));
            }, 3800);
          };
          const wait = () => (served >= i || e.t > DRIVE + STAY - 4000 ? order() : setTimeout(wait, 400));
          wait();
        });
      }, DRIVE + callAt + i * 2200);
    });
    this.wake(4000);
    return true;
  }

  // A coffee break the floor starts itself (outings.ts): two or three idle people walk to the
  // coffee room, take a mug, have a short canned chat by the table, and walk back with it. No
  // model and no news line: passing bubbles only. Returns whether it started.
  coffeeChat(): boolean {
    const lounge = this.floor?.rooms.find((r) => r.kind === 'lounge');
    if (!lounge || !this.hallway) return false;
    const hallway = this.hallway;
    const idle = (id: string) => {
      const p = this.people.get(id);
      return !!p && !p.walking && !p.typing && this.isFree(id) && !this.away.has(id) && this.roomOf(id)?.kind === 'project';
    };
    const pool = [...this.people.keys()].filter((id) => id.startsWith('lead:') && idle(id));
    const ids: string[] = [];
    const want = 2 + Math.floor(Math.random() * 2);
    while (ids.length < want && pool.length) ids.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]!);
    if (ids.length < 2) return false;
    const chat = CHATS[Math.floor(Math.random() * CHATS.length)]!;
    let arrived = 0;
    const back = (id: string, k: number) =>
      setTimeout(() => {
        const p = this.people.get(id);
        const home = this.roomOf(id);
        if (!p || !home || p.root.destroyed || p.walking || this.away.get(id) !== lounge) return;
        p.walkHome(this.route(p.position, lounge, home, { x: p.home.x, y: p.home.y + 6 }), hallway, () => this.away.delete(id));
      }, k * 900);
    const talk = () => {
      chat.forEach((line, k) => setTimeout(() => {
        const id = ids[k % ids.length]!;
        if (this.away.get(id) === lounge) this.sayAs(id, line, 3600);
      }, 800 + k * 3800));
      setTimeout(() => ids.forEach((id, k) => back(id, k)), 800 + chat.length * 3800 + 4000);
    };
    ids.forEach((id, i) => {
      const p = this.people.get(id)!;
      const home = this.roomOf(id)!;
      const spot = { x: (lounge.x + 2 + i * 2.2) * TILE, y: (lounge.y + lounge.h - 1.6) * TILE };
      setTimeout(() => {
        if (p.root.destroyed || p.walking || p.typing) return;
        this.away.set(id, lounge);
        p.walk(this.route(p.position, home, lounge, spot), hallway, () => {
          if (this.away.get(id) !== lounge) return;
          this.giveProp(id, 'mug');
          p.face(i === 0 ? 1 : -1);
          if (++arrived === ids.length) talk();
        });
      }, i * 1500);
    });
    // Whoever didn't make it (called away on the way): the rest still chat after a while.
    setTimeout(() => {
      if (arrived > 0 && arrived < ids.length) {
        arrived = ids.length;
        talk();
      }
    }, 45_000);
    this.wake(4000);
    return true;
  }

  // A prop by someone's feet for a few minutes, going where they go (as in happen()).
  private giveProp(id: string, prop: Prop): void {
    const p = this.people.get(id);
    if (!p || p.root.destroyed) return;
    this.props.get(id)?.g.destroy();
    const g = drawProp(prop);
    g.position.set(-10, 50);
    g.alpha = 0;
    p.root.addChild(g);
    this.props.set(id, { g, until: performance.now() + 3 * 60_000 });
  }

  // The rally itself, played as one of the floor's moves (this.fx) so the frame rate keeps up.
  private rally(t: { x: number; y: number; w: number; h: number }, ps: Person[], ids: string[], done: () => void): void {
    const MS = 40_000;
    const SHOT = 900; // ms per crossing
    const c = new PIXI.Container();
    this.hallway!.addChild(c);
    const shadow = new PIXI.Graphics().ellipse(0, 0, 3, 1.5).fill({ color: 0x000000, alpha: 0.28 });
    const ball = new PIXI.Graphics().circle(0, 0, 2.5).fill(0xfdfaf3).circle(0, 0, 2.5).stroke({ color: 0xd9a33f, width: 0.8 });
    const paddle = (colour: number) => {
      const g = new PIXI.Graphics();
      g.rect(-1.5, 0, 3, 7).fill(0x8a5a33);
      g.circle(0, -4, 5.5).fill(colour);
      return g;
    };
    const pads = [paddle(0xb8443e), paddle(0x2a2636)];
    const midY = t.y + t.h / 2;
    pads[0]!.position.set(t.x - 4, midY - 2);
    pads[1]!.position.set(t.x + t.w + 4, midY - 2);
    c.addChild(shadow, ball, ...pads);
    const score = [0, 0];
    let shot = 0; // which crossing we're on
    let missAt = 5 + Math.floor(Math.random() * 5); // this crossing goes long: a point
    let lane = [midY + (Math.random() - 0.5) * t.h * 0.6, midY + (Math.random() - 0.5) * t.h * 0.6];
    let over = false;
    const finish = (e: Effect) => {
      if (over) return;
      over = true;
      e.t = e.ms; // the floor's move list tidies it away next frame
      const a = score[0]!;
      const b = score[1]!;
      const w = a === b ? -1 : a > b ? 0 : 1;
      if (w >= 0) this.sayAs(ids[w]!, `🏓 ${Math.max(a, b)}–${Math.min(a, b)}. Good game!`, 6000);
      else this.sayAs(ids[0]!, `🏓 ${a}–${b}. A draw, rematch later.`, 6000);
      setTimeout(done, 2500);
    };
    const e: Effect = {
      c,
      ms: MS + 5000,
      t: 0,
      step: () => {
        if (over) return;
        // Someone was called away mid-match (a message to deliver): the match stops there.
        if (ps.some((p) => p.root.destroyed || p.walking)) return finish(e);
        if (e.t >= MS) return finish(e);
        const n = Math.floor(e.t / SHOT);
        if (n !== shot) {
          shot = n;
          if (shot === missAt + 1) {
            // The point: the hitter of the long ball wins it.
            const winner = (missAt % 2 === 0 ? 0 : 1) as 0 | 1;
            score[winner]!++;
            const cheers = ['🏓 Yes!', '🏓 Point!', '🏓 Too good.', '🏓 Unreturnable.'];
            this.sayAs(ids[winner]!, `${cheers[Math.floor(Math.random() * cheers.length)]} ${score[winner]}–${score[1 - winner]}`, 2200);
            missAt = shot + 4 + Math.floor(Math.random() * 6);
          }
          lane = [lane[1]!, midY + (Math.random() - 0.5) * t.h * 0.6];
        }
        const u = (e.t % SHOT) / SHOT;
        const fromLeft = shot % 2 === 0;
        const x0 = fromLeft ? t.x - 2 : t.x + t.w + 2;
        const x1 = fromLeft ? t.x + t.w + 2 : t.x - 2;
        const long = shot === missAt; // sails past the other end
        const span = long ? 1.35 : 1;
        const x = x0 + (x1 - x0) * u * span;
        const y = lane[0]! + (lane[1]! - lane[0]!) * u;
        // Up over the net, a bounce on the far half, up again to the paddle.
        const h = u < 0.72 ? 16 * Math.sin((Math.PI * u) / 0.72) : 9 * Math.sin((Math.PI * (u - 0.72)) / 0.28);
        ball.position.set(x, y - 6 - h);
        shadow.position.set(x, y);
        const offTable = long && u > 0.75;
        ball.alpha = offTable ? Math.max(0, 1 - (u - 0.75) * 4) : 1;
        shadow.alpha = offTable ? 0 : 1;
        // Paddles: a quick swing as the ball arrives, tracking the ball's line between shots.
        pads.forEach((pd, i) => {
          const hitting = (i === 0) === fromLeft ? 1 - Math.min(1, u * 6) : 0; // just struck it
          const meeting = (i === 0) !== fromLeft && !long ? Math.max(0, (u - 0.85) / 0.15) : 0;
          pd.rotation = (i === 0 ? 1 : -1) * (hitting * 0.9 - meeting * 0.5);
          pd.y += ((i === ((fromLeft ? 1 : 0)) ? lane[1]! : lane[0]!) - 4 - pd.y) * 0.08;
        });
      },
    };
    this.fx.push(e);
  }

  // Whose room: the manager's office, a project lead's room, or a staff member's (src/office/layout.ts STAFF).
  private roomOf(id: string): Room | undefined {
    return id === 'manager' ? this.floor?.rooms.find((r) => r.kind === 'manager') : this.floor?.rooms.find((r) => `lead:${r.id}` === id || r.staff?.id === id);
  }

  // A route through the corridors: out of the room's door, along the corridor
  // under its row, down the left-hand hallway if the rows differ, then along
  // the target's corridor and in through their door.
  private route(from: Point, fromRoom: Room, toRoom: Room, spot: Point): Point[] {
    const T = TILE;
    const door = (r: Room) => ({ x: (r.door?.x ?? r.x + r.w / 2) * T - 16, y: (r.door?.y ?? r.y + r.h) * T });
    const lane = (r: Room) => (r.corridorY ?? r.y + r.h + 0.5) * T;
    const inside = (r: Room) => ({ x: door(r).x, y: door(r).y - T * 1.4 });
    const pts: Point[] = [{ x: inside(fromRoom).x, y: from.y }, inside(fromRoom), door(fromRoom), { x: door(fromRoom).x, y: lane(fromRoom) - 16 }];
    if (lane(fromRoom) !== lane(toRoom)) pts.push({ x: T * 0.1, y: lane(fromRoom) - 16 }, { x: T * 0.1, y: lane(toRoom) - 16 });
    pts.push({ x: door(toRoom).x, y: lane(toRoom) - 16 }, door(toRoom), inside(toRoom), spot);
    return pts;
  }

  // The model each room's Claude is on now (from the office's poll): the badge, and the
  // room's card next time it opens, follow a /model typed in the chat.
  showModels(models: Record<string, string>): void {
    for (const room of this.floor?.rooms ?? []) {
      const m = models[`lead:${room.id}`];
      if (room.kind !== 'project' || !m || m === (room.model ?? 'opus')) continue;
      room.model = m;
      this.setModel(`lead:${room.id}`, m);
    }
  }

  // The owner picked a model for someone: their badge changes at once.
  setModel(id: string, model: string): void {
    const old = this.pills.get(id);
    if (!old || old.destroyed || !old.parent) return;
    const pill = this.modelPill(model);
    pill.position.copyFrom(old.position);
    old.parent.addChild(pill);
    old.destroy({ children: true });
    this.pills.set(id, pill);
  }

  // A short passing line (a hello) that pops up and goes by itself.
  sayAs(id: string, text: string, ms?: number): void {
    const p = this.people.get(id);
    if (!p || !this.bubbles) return;
    this.bubbles.say(this.speaker(id, p), text, ms);
  }

  say(text: string, ms = 7000): void {
    this.sayAs('manager', text, ms);
  }

  // A whimsical happening over someone on the floor, only if nothing real is showing there.
  // Returns whether it was shown.
  // With it, maybe a prop beside them (for a few minutes) and a little move.
  happen(id: string, text: string, prop?: Prop, anim?: Anim, ms = 7000): boolean {
    const p = this.people.get(id);
    if (!p || !this.bubbles || !this.bubbles.isFree(id)) return false;
    this.bubbles.say(this.speaker(id, p), text, ms, true);
    if (p.walking) return true; // the line, but no props or moves mid-walk
    const at = p.position;
    if (prop) {
      this.props.get(id)?.g.destroy();
      // On the person, by their feet, so it goes where they go.
      const g = drawProp(prop);
      g.position.set(-10, 50);
      g.alpha = 0;
      p.root.addChild(g);
      this.props.set(id, { g, until: performance.now() + 3 * 60_000 });
    }
    if (anim === 'spin' || anim === 'hop') p.trick(anim);
    else if (anim) {
      const e = effect(anim, at.x, at.y);
      this.world.addChild(e.c);
      this.fx.push(e);
    }
    return true;
  }

  // Nothing real showing over them (see Bubbles.isFree).
  isFree(id: string): boolean {
    return !!this.bubbles?.isFree(id);
  }

  // Everyone on the floor now: id, first name, room name.
  cast(): { id: string; first: string; room: string }[] {
    // Sleepers aren't chatting: no gags, props or moves for them.
    return [...this.people].filter(([, p]) => !p.asleep).map(([id, p]) => { const s = this.speaker(id, p); return { id, first: s.name, room: s.role }; });
  }

  // Questions people need the owner to answer: a "?" over each one's head.
  showAsks(asks: Record<string, AskInfo>, answer: (askId: string, answer: Answer) => Promise<string | null>, still?: (sha: string) => Promise<string | undefined>): void {
    if (!this.bubbles) return;
    this.bubbles.onAnswer = async (askId, a) => {
      const who = Object.entries(asks).find(([, x]) => x.id === askId)?.[0];
      const err = await answer(askId, a);
      if (!err && who) this.thanks(who);
      return err;
    };
    if (still) this.bubbles.loadStill = still;
    for (const id of this.bubbles.askIds()) if (!asks[id]) this.bubbles.clearAsk(id);
    for (const [id, a] of Object.entries(asks)) {
      const p = this.people.get(id);
      if (p) this.bubbles.ask(this.speaker(id, p), a);
    }
  }

  // The answer reached them: a green tick goes up, and they hop.
  private thanks(id: string): void {
    const p = this.people.get(id);
    if (!p || p.root.destroyed) return;
    const at = p.position;
    const steps = [[0, 2], [1, 3], [2, 4], [3, 3], [4, 2], [5, 1], [6, 0]] as const;
    const g = new PIXI.Graphics();
    for (const [x, y] of steps) g.rect(x * 5 - 3, y * 5 - 3, 11, 16).fill(0x1d3b2a);
    for (const [x, y] of steps) g.rect(x * 5, y * 5, 5, 10).fill(0x6cc18a);
    const c = new PIXI.Container();
    c.addChild(g);
    c.position.set(at.x, at.y - 34);
    this.world.addChild(c);
    const still = this.lessMotion.matches;
    this.fx.push({
      c,
      t: 0,
      ms: 1800,
      step: (k) => {
        if (!still) c.y = at.y - 34 - 14 * Math.min(1, k * 4);
        c.alpha = Math.min(1, (1 - k) * 4);
      },
    });
    p.hand = false;
    if (!still) p.trick('hop');
    this.wake();
  }

  // Whose session is stopped on a permission prompt (or its own question) in their room, and on what.
  // Returns who is newly stopped.
  showBlocked(blocked: Record<string, string>): string[] {
    if (!this.bubbles) return [];
    return this.bubbles.setBlocked(blocked, (id) => {
      const p = this.people.get(id);
      return p ? this.speaker(id, p) : undefined;
    });
  }

  // Whose session is running, and who is working right now (a "…" over them).
  keepBubbles(sessions: Record<string, 'busy' | 'idle'>): void {
    if (!this.bubbles) return;
    this.bubbles.setRunning(new Set(Object.keys(sessions)));
    const working: Speaker[] = [];
    for (const [id, st] of Object.entries(sessions)) {
      const p = this.people.get(id);
      if (st === 'busy' && p) working.push(this.speaker(id, p));
    }
    this.bubbles.setWorking(working);
    this.showStates();
    this.onWaiting?.();
  }

  private speaker(id: string, p: Person): Speaker {
    const room = id === 'manager' ? undefined : this.roomOf(id);
    const home = room ?? this.floor?.rooms.find((r) => r.kind === 'manager');
    return {
      id,
      name: id === 'manager' ? (this.floor?.names?.manager ?? 'Manager') : p.name.split(' ')[0]!,
      role: id === 'manager' ? 'Manager' : (room?.staff?.role ?? room?.name ?? ''),
      colour: this.colourOf.get(id) ?? '#3f6fb5',
      anchor: () => {
        if (p.root.destroyed) return null;
        const g = p.root.getGlobalPosition();
        const s = this.world.scale.x;
        // `wall`: where the wall with the room's name on it ends; `half`: half a head's width.
        return { x: g.x + 18 * s, y: g.y + 4 * s, foot: g.y + 46 * s, half: 13 * s, ...(home ? { wall: this.world.y + (home.y * TILE + WALL_H - 6) * s } : {}) };
      },
    };
  }

  // A little burst of sparkles over someone who just finished a job.
  private sparkle(id: string): void {
    const p = this.people.get(id);
    if (!p) return;
    const at = p.position;
    const colours = [0xf2b544, 0xfdfaf3, 0x7fd1ff, 0xe08a5b];
    for (let i = 0; i < 10; i++) {
      const g = new PIXI.Graphics().rect(-2, -2, 4, 4).fill(colours[i % colours.length]!);
      g.position.set(at.x + 18, at.y + 12);
      g.rotation = Math.PI / 4;
      const a = (i / 10) * Math.PI * 2;
      this.world.addChild(g);
      this.sparks.push({ g, vx: Math.cos(a) * 70, vy: Math.sin(a) * 70 - 40, life: 700 });
    }
  }

  // Mark the room whose chat tab is open, by room id; undefined clears it.
  showOpenTab(id: string | undefined, colour = '#f2b544'): void {
    const next = id ? { id, colour } : undefined;
    if (next?.id === this.tabFor?.id && next?.colour === this.tabFor?.colour) return;
    this.tabFor = next;
    this.drawTabMark();
  }

  private drawTabMark(): void {
    this.tabMark?.destroy({ children: true });
    this.tabMark = undefined;
    if (!this.tabFor || !this.floor || !this.world) return;
    const room = this.floor.rooms.find((r) => r.id === this.tabFor!.id);
    if (!room) return;
    const colour = /^#[0-9a-f]{6}$/i.test(this.tabFor.colour) ? parseInt(this.tabFor.colour.slice(1), 16) : 0xf2b544;
    const c = new PIXI.Container();
    c.eventMode = 'none';
    c.position.set(room.x * TILE, room.y * TILE);
    const w = room.w * TILE;
    const h = room.h * TILE;
    const ring = new PIXI.Graphics()
      .roundRect(-9, -9, w + 18, h + 18, 10)
      .stroke({ color: colour, width: 12, alpha: 0.35 })
      // White under the colour so the ring stands out even when the tab colour is close to the room's own.
      .roundRect(-5, -5, w + 10, h + 10, 8)
      .stroke({ color: 0xffffff, width: 7 })
      .roundRect(-5, -5, w + 10, h + 10, 8)
      .stroke({ color: colour, width: 3.5 });
    const label = new PIXI.Text({ text: 'Chat open', style: { fontFamily: 'ui-rounded, system-ui, sans-serif', fontSize: 11, fontWeight: '800', fill: 0xffffff } });
    const tw = label.width + 26;
    const tag = new PIXI.Graphics().roundRect(0, 0, tw, 20, 10).fill(colour).stroke({ color: 0xffffff, width: 1.5, alpha: 0.9 });
    tag.circle(11, 10, 3.5).fill(0xffffff);
    tag.position.set(w - tw - 10, -12);
    label.position.set(w - tw - 10 + 19, -12 + 3);
    c.addChild(ring, tag, label);
    this.world.addChild(c);
    this.tabMark = c;
  }

  // Glide to someone's room at a readable zoom, hold, then drift back to the whole floor.
  focus(id: string): void {
    const now = performance.now();
    if (!this.floor || now - this.lastTouch < 12_000 || this.cam?.asked) return;
    const room = this.roomOf(id);
    const to = room && this.near(room);
    if (to) this.cam = { ...to, until: now + 9000, since: now };
  }

  // The view that shows a room close up; nothing when the whole floor already does.
  private near(room: Room): { x: number; y: number; s: number } | undefined {
    const sw = this.app.screen.width;
    const sh = this.app.screen.height;
    // Big enough to read, small enough that the room and its neighbours show.
    const s = Math.min(1.3, Math.max(this.fitScale * 1.5, Math.min(sw / ((room.w + 8) * TILE), sh / ((room.h + 7) * TILE))));
    if (s <= this.fitScale * 1.05) return undefined; // the whole floor is already this big
    const cx = (room.x + room.w / 2) * TILE;
    const cy = (room.y + room.h / 2) * TILE;
    return { x: sw / 2 - cx * s, y: sh / 2 - cy * s, s };
  }

  private animate(dt: number): void {
    this.t += dt;
    let gliding = false;
    let moving = false;
    for (const p of this.people.values()) {
      p.tick(dt, this.t, !this.animated);
      if (p.moving) moving = true;
    }
    for (const { p } of this.pets.values()) {
      p.tick(dt, this.t, !this.animated);
      if (p.moving) moving = true;
    }
    if (this.animated) for (const a of this.flairArt) a.tick(dt, this.t);
    // Sparkles fly out and fade.
    this.sparks = this.sparks.filter((sp) => {
      sp.life -= dt;
      if (sp.life <= 0 || sp.g.destroyed) {
        if (!sp.g.destroyed) sp.g.destroy();
        return false;
      }
      sp.g.x += (sp.vx * dt) / 1000;
      sp.g.y += (sp.vy * dt) / 1000;
      sp.vy += (160 * dt) / 1000;
      sp.g.alpha = sp.life / 700;
      return true;
    });
    // Happenings: moves play out; props fade in, stay a few minutes, fade out.
    this.fx = this.fx.filter((e) => {
      e.t += dt;
      if (e.t >= e.ms || e.c.destroyed) {
        if (!e.c.destroyed) e.c.destroy({ children: true });
        return false;
      }
      e.step(e.t / e.ms);
      return true;
    });
    const now = performance.now();
    for (const [id, pr] of this.props) {
      if (pr.g.destroyed) this.props.delete(id);
      else if (now > pr.until) {
        pr.g.alpha -= dt / 600;
        if (pr.g.alpha <= 0) {
          pr.g.destroy();
          this.props.delete(id);
        }
      } else if (pr.g.alpha < 1) pr.g.alpha = Math.min(1, pr.g.alpha + dt / 400);
    }
    // The camera eases towards its target; after the hold, back to the whole floor.
    if (this.cam && this.floor) {
      if (this.lastTouch > this.cam.since) this.cam = null; // the owner took hold of the floor
      else {
        if (this.cam.asked && this.bubbles?.openFor) this.cam.until = Math.max(this.cam.until, now + 3000); // still reading
        const done = now > this.cam.until;
        const t = done ? this.fitView() : this.cam;
        // A still office wakes from one frame a second: a long frame must not skip the glide.
        const k = this.lessMotion.matches ? 1 : Math.min(dt, 50) / 450;
        const s = this.world.scale.x + (t.s - this.world.scale.x) * k;
        const x = this.world.x + (t.x - this.world.x) * k;
        const y = this.world.y + (t.y - this.world.y) * k;
        gliding = Math.abs(x - t.x) + Math.abs(y - t.y) > 0.5 || Math.abs(s - t.s) > 0.002;
        this.world.scale.set(gliding ? s : t.s);
        this.world.position.set(gliding ? x : t.x, gliding ? y : t.y);
        if (done && !gliding) {
          this.cam = null;
          this.fit();
        }
      }
    }
    if (this.pressed && this.gestured) this.press(undefined); // a drag, not a press
    this.follow();
    this.tellTime();
    for (const l of this.lights.values()) l.tick(this.t, !this.animated);
    this.bubbles?.tick(dt);
    if (this.animated) {
      this.sign?.tick(dt, this.t);
      if (this.tabMark && !this.tabMark.destroyed) this.tabMark.children[0]!.alpha = 0.7 + 0.3 * Math.sin(this.t / 450);
      this.ambience(dt);
      this.app.ticker.maxFPS = 0;
      return;
    }
    // Still: emblems, the sign, the chat-tab ring and the little scenes around the building stay still.
    const fading = [...this.props.values()].some((pr) => pr.g.alpha > 0 && pr.g.alpha < 1);
    const active = moving || fading || gliding || this.fx.length > 0 || this.sparks.length > 0 || performance.now() < this.wakeUntil;
    this.app.ticker.maxFPS = active ? 0 : 1;
  }

  // The next free little scene around the building, when its time comes (ambience.ts picks it).
  private ambience(dt: number): void {
    if (!this.floor || !this.plan) return;
    this.ambientIn -= dt;
    if (this.ambientIn > 0) return;
    const people = [...this.people.values()];
    const ctx: AmbientContext = {
      night: this.th.night,
      busy: people.filter((p) => p.typing).length,
      people: people.length,
      hasGarden: this.plan.zones.some((z) => z.kind === 'atrium' || z.kind === 'planter_strip'),
      hasHalls: this.plan.grid.some((row) => row.includes('hall')),
    };
    this.ambientIn = gap(ctx, Math.random);
    const now = performance.now();
    const kind = pickScene(ctx, Math.random, this.lastScene, (s) => (this.restUntil.get(s) ?? 0) <= now);
    if (kind) this.playScene(kind, ctx.night);
  }

  // Plays one scene now (also handy from the console: office.playScene('roomba')).
  playScene(kind: Scene, night = this.th.night): boolean {
    if (!this.floor || !this.plan) return false;
    const played = () => {
      this.lastScene = kind;
      this.restUntil.set(kind, performance.now() + REST[kind]);
    };
    if (kind === 'neonflicker') {
      if (!this.sign) return false;
      this.sign.flicker();
      played();
      return true;
    }
    const e = scene(kind, { W: this.floor.width * TILE, H: this.floor.height * TILE, night, plan: this.plan, doorCx: (this.floor.door.x + 1) * TILE, ...(this.sign ? { sign: this.sign } : {}) }, Math.random);
    const layer = LAYER[kind] === 'ground' ? this.ground : this.sky;
    if (!e || !layer || layer.destroyed) return false;
    played();
    layer.addChild(e.c);
    e.step(0);
    this.fx.push(e);
    return true;
  }

  // Where fit() puts the camera, without moving it.
  private fitView(): { x: number; y: number; s: number } {
    const W = this.floor!.width * TILE;
    const H = this.floor!.height * TILE + OUTSIDE; // the pavement and the sign sit above the front wall
    const s = Math.min(this.app.screen.width / (W + 40), this.app.screen.height / (H + 40), 1.4);
    return { x: (this.app.screen.width - W * s) / 2, y: (this.app.screen.height - H * s) / 2 + OUTSIDE * s, s };
  }

  // The floor's space changed (terminal opened, dragged or closed): resize and refit.
  relayout(): void {
    this.app.resize();
    this.fit();
  }

  // Fit the whole floor in view.
  fit(): void {
    if (!this.floor) return;
    const W = this.floor.width * TILE;
    const H = this.floor.height * TILE + OUTSIDE; // the pavement and the sign sit above the front wall
    const s = Math.min(this.app.screen.width / (W + 40), this.app.screen.height / (H + 40), 1.4);
    this.world.scale.set(s);
    this.fitScale = s;
    this.world.position.set((this.app.screen.width - W * s) / 2, (this.app.screen.height - H * s) / 2 + OUTSIDE * s);
    // The current zoom, readable from the page (handy for checks; no data in it).
    (this.app.canvas.parentElement as HTMLElement | null)?.setAttribute('data-zoom', s.toFixed(2));
  }

  // True from the moment a drag or pinch moves until the next touch, so lifting
  // a finger after panning doesn't also open the room under it.
  private gestured = false;
  private fitScale = 1; // zoom that shows the whole floor; zooming out can always get back to it

  // Mouse: drag to pan, wheel to zoom. Touch: one finger pans, two fingers
  // pinch-zoom around the point between them, double-tap fits the floor again.
  private enablePanZoom(host: HTMLElement, handlers: OfficeHandlers): void {
    const MAX = 2.5;
    const min = () => Math.min(0.25, this.fitScale);
    const pointers = new Map<number, { x: number; y: number }>();
    let drag: { x: number; y: number; wx: number; wy: number } | null = null;
    let pinch: { dist: number; scale: number; worldX: number; worldY: number } | null = null;
    let lastTap = { t: 0, x: 0, y: 0 };
    const local = (p: { x: number; y: number }) => {
      const r = host.getBoundingClientRect();
      return { x: p.x - r.left, y: p.y - r.top };
    };
    const startDrag = (p: { x: number; y: number }) => (drag = { x: p.x, y: p.y, wx: this.world.x, wy: this.world.y });
    const startPinch = () => {
      const [a, b] = [...pointers.values()];
      const mid = local({ x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 });
      const s = this.world.scale.x;
      // The floor point under the fingers stays under them while zooming.
      pinch = { dist: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)), scale: s, worldX: (mid.x - this.world.x) / s, worldY: (mid.y - this.world.y) / s };
      drag = null;
    };
    host.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).tagName !== 'CANVAS') return;
      if (!pointers.size) this.gestured = false;
      this.lastTouch = performance.now();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) startDrag({ x: e.clientX, y: e.clientY });
      else if (pointers.size === 2) startPinch();
    });
    window.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const mid = local({ x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 });
        const next = Math.min(MAX, Math.max(min(), (pinch.scale * Math.hypot(a!.x - b!.x, a!.y - b!.y)) / pinch.dist));
        this.world.scale.set(next);
        this.world.position.set(mid.x - pinch.worldX * next, mid.y - pinch.worldY * next);
        host.dataset.zoom = next.toFixed(2);
        this.gestured = true;
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) this.gestured = true;
      this.world.position.set(drag.wx + dx, drag.wy + dy);
    });
    const lift = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      if (pointers.size < 2) pinch = null;
      // A third finger was down: measure the two that remain from here, no jump.
      else if (pinch) startPinch();
      // One finger left after a pinch: carry on panning from where it is, no jump.
      if (pointers.size === 1) startDrag([...pointers.values()][0]!);
      if (pointers.size === 0) {
        drag = null;
        if (e.pointerType === 'touch' && !this.gestured) {
          const near = Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30;
          if (near && e.timeStamp - lastTap.t < 300) {
            this.fit();
            lastTap = { t: 0, x: 0, y: 0 };
          } else lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
        }
      }
    };
    // A tap on the floor opens a card or the desk at once, on pointerup. The phone then sends its own
    // click for that tap, which would land on whatever just opened under the finger (the desk's top
    // report, say). The floor needs no clicks, so a touch that ends on it sends none.
    host.addEventListener(
      'touchend',
      (e) => {
        if ((e.target as HTMLElement).tagName === 'CANVAS' && e.cancelable) e.preventDefault();
      },
      { passive: false },
    );
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    this.app.stage.eventMode = 'static';
    this.app.stage.hitArea = this.app.screen;
    this.app.stage.on('pointertap', () => {
      if (this.gestured) return;
      this.bubbles?.close(); // tapping the empty floor closes an open bubble
      handlers.onEmpty();
    });
    host.addEventListener(
      'wheel',
      (e) => {
        // Only over the floor itself: the whiteboard, timetable and cards scroll as usual.
        if ((e.target as HTMLElement).tagName !== 'CANVAS') return;
        e.preventDefault();
        this.lastTouch = performance.now();
        this.cam = null;
        const rect = host.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const old = this.world.scale.x;
        const next = Math.min(MAX, Math.max(min(), old * (e.deltaY < 0 ? 1.1 : 0.9)));
        this.world.scale.set(next);
        this.world.position.set(mx - ((mx - this.world.x) * next) / old, my - ((my - this.world.y) * next) / old);
        host.dataset.zoom = next.toFixed(2);
      },
      { passive: false },
    );
  }
}// Model pill colours.
const MODEL_COLOURS: Record<string, number> = { opus: 0xe08a5b, sonnet: 0x7fb8a4, haiku: 0xf2b544, fable: 0xc9b8f0 };
