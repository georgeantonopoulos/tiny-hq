// Each room's own flair: a personal touch and small animations for every room, based on the project
// it works on, by default for new rooms too, grown into a full room theme. A Sonnet writer reads a
// little about the project and answers with data only: a tiny animated pixel emblem for the wall,
// two gentle colours, a motto for the plaque, one ambient effect, a floor and wall pattern, a few
// small props and one wall mural, all picked from the kit below. Tiny HQ draws all of it (flair.ts);
// nothing the writer sends ever runs.
// Shared by the daemon (validating the writer's answer) and the page (validating what it reads).

export const AMBIENTS = ['sparkle', 'bubbles', 'motes', 'orbit', 'pulse', 'steam', 'blink', 'bits', 'leaves', 'ripple'] as const;
export type Ambient = (typeof AMBIENTS)[number];

export const FLOOR_PATTERNS = ['planks', 'checker', 'tiles', 'grass', 'carpet', 'stone', 'grid', 'wood-parquet', 'water', 'sand'] as const;
export type FloorPattern = (typeof FLOOR_PATTERNS)[number];
export const WALL_PATTERNS = ['panels', 'stripes', 'bricks', 'wallpaper-dots', 'plain', 'shelves'] as const;
export type WallPattern = (typeof WALL_PATTERNS)[number];
// The room's furniture and its character: characters and rooms match the room's theme. Kinds come from fixed lists Tiny HQ knows how to draw (themed-furniture.ts, sprites.ts);
// the writer picks the kinds and the colours. None of the kinds is the plain office desk.
export const DESKS = ['chess', 'mixing', 'bay', 'bench', 'workbench', 'drafting', 'lab', 'counter', 'console', 'library', 'projector', 'camrig', 'nodes', 'easel', 'terminal'] as const;
export type DeskKind = (typeof DESKS)[number];
export const SEATS = ['stool', 'armchair', 'throne', 'beanbag', 'bench', 'crate', 'director', 'swivel', 'sofa'] as const;
export type SeatKind = (typeof SEATS)[number];
export const OUTFITS = ['robe', 'suit', 'apron', 'labcoat', 'overalls', 'cape', 'hoodie', 'jersey', 'jacket', 'vest', 'trench', 'smock'] as const;
export type Outfit = (typeof OUTFITS)[number];
export const HATS = ['none', 'crown', 'cap', 'beanie', 'headphones', 'hardhat', 'chef', 'wizard', 'beret', 'visor', 'flowers', 'fedora', 'goggles', 'tophat', 'bandana'] as const;
export type Hat = (typeof HATS)[number];
export const HELD = ['none', 'mug', 'wrench', 'brush', 'tablet', 'wand', 'book', 'magnifier', 'controller', 'flower', 'pawn', 'clapper', 'camera', 'reel', 'pencil'] as const;
export type Held = (typeof HELD)[number];

export interface Furniture {
  desk: DeskKind;
  seat: SeatKind;
  main: string; // body colour of the desk and seat
  top: string; // the desk top
  accent: string; // trim and small things on it
}
export interface Character {
  outfit: Outfit;
  hat: Hat;
  held: Held;
  main: string; // outfit colour
  accent: string; // trim, apron, collar
  hatColour: string;
  hair?: string;
  hairStyle?: HairStyle; // absent: as the lead's name gives (sprites.ts lookFor)
  glasses?: boolean; // true: glasses on, false: off; absent: as the lead's name gives (sprites.ts lookFor)
}

// Hairstyles a themed room can give its lead (drawn in sprites.ts HAIR).
export const HAIR_STYLES = ['short', 'bob', 'spiky', 'bun', 'curly', 'fluffy', 'quiff', 'ponytail', 'pigtails'] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

export const PROP_PLACES = ['wall', 'floor', 'corner'] as const;
export type PropPlace = (typeof PROP_PLACES)[number];

export const EMBLEM_SIZE = 12; // pixels each way
export const MAX_FRAMES = 4;
export const MAX_COLOURS = 6;
export const PROP_SIZE = 16; // pixels each way
export const MAX_PROPS = 10;
export const MIN_PROPS = 2; // an answer with fewer usable props is not a theme
export const MURAL_W = 24;
export const MURAL_H = 12;
export const MURAL_COLOURS = 8;

export interface Emblem {
  frames: string[][]; // 2-4 frames; each 12 rows of 12 palette letters, '.' for clear
  palette: Record<string, string>; // letter -> #rrggbb
  fps: number; // 1-8
}

export interface Prop {
  name: string;
  frames: string[][]; // 1-3 frames; each 16 rows of 16 palette letters
  palette: Record<string, string>;
  fps: number;
  place: PropPlace;
  big?: boolean; // a screen, statue or machine: drawn larger than the rest
  walks?: boolean; // a little helper that leaves its spot and walks Tiny HQ (the room's first one only)
  opens?: string; // a page in the room's own folder (e.g. games/fetch.html): tapping the prop opens it in a sealed frame
}

export interface Mural {
  frames: string[][]; // 1-2 frames; each 12 rows of 24 palette letters
  palette: Record<string, string>; // up to 8 colours
  fps: number;
}

export interface Flair {
  motif: string; // what the emblem shows, in a few words
  motto?: string; // a few words on the plaque under it
  wall?: string; // pale tints for the room, #rrggbb
  floor?: string;
  emblem: Emblem;
  ambient?: { kind: Ambient; colour: string };
  // The room's theme. All optional: entries written before it carry none and draw as they always did.
  floorPattern?: FloorPattern;
  floorAccent?: string; // second colour for the floor and wall patterns, any #rrggbb (drawn faint)
  wallPattern?: WallPattern;
  props?: Prop[]; // 2-10 objects drawn at 3x (2x where the room is tight)
  furniture?: Furniture; // the desk and seat that replace Tiny HQ ones
  character?: Character; // the lead's outfit, hat and held item
  lighting?: string; // the room's light colour, any #rrggbb
  mural?: Mural; // the wall picture, in place of the generic poster
}

const HEX = /^#[0-9a-f]{6}$/i;
const plain = (s: unknown, max: number): string | undefined => {
  if (typeof s !== 'string') return undefined;
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t || t.length > max || /[<>`{}]|https?:|www\.|@/i.test(t)) return undefined;
  return t;
};
// Walls and floors are the room's real colours, dark ones included (a grading suite, a cinema); even
// near-black is kept, lifted just enough that the people and furniture still read; the name turns light on a
// dark wall (office.ts).
export const lum = (c: string): number => {
  const n = parseInt(c.slice(1), 16);
  return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 0xff) + 0.0722 * (n & 0xff)) / 255;
};
// A dark colour under `min` (near-black and black included) is lifted towards white until it reaches
// `min`, so a writer's deep wine wall stays a deep wine wall instead of losing the whole theme.
const tone = (c: unknown, min: number): string | undefined => {
  if (typeof c !== 'string' || !HEX.test(c)) return undefined;
  let n = parseInt(c.slice(1), 16);
  let out = c.toLowerCase();
  for (let i = 0; i < 60 && lum(out) < min; i++) {
    const ch = [n >> 16, (n >> 8) & 0xff, n & 0xff].map(v => Math.min(255, v + Math.ceil((255 - v) * 0.06) + 1));
    n = (ch[0]! << 16) | (ch[1]! << 8) | ch[2]!;
    out = '#' + n.toString(16).padStart(6, '0');
  }
  return out;
};

interface Art {
  frames: string[][];
  palette: Record<string, string>;
  fps: number;
}

// One picture of the kit: palette letters, same-size frames, something showing. Forgiving where it
// is safe: a short row is padded with clear pixels, a long one cut, a missing or extra row likewise,
// a letter not in the palette becomes clear, a bad palette entry is dropped. Anything else (a
// palette that is not colours, no frames, nothing drawn) still rejects.
function validArt(x: unknown, w: number, h: number, minFrames: number, maxFrames: number, maxColours: number): Art | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  if (!o.palette || typeof o.palette !== 'object' || Array.isArray(o.palette)) return undefined;
  const palette: Record<string, string> = {};
  for (const [k, v] of Object.entries(o.palette as Record<string, unknown>)) {
    const col = typeof v === 'string' && /^#[0-9a-f]{3}$/i.test(v) ? `#${[...v.slice(1)].map((c) => c + c).join('')}` : v; // #abc reads as #aabbcc
    if (!/^[a-z]$/i.test(k) || typeof col !== 'string' || !HEX.test(col)) continue;
    if (Object.keys(palette).length >= maxColours) break;
    palette[k] = col.toLowerCase();
  }
  if (!Object.keys(palette).length) return undefined;
  // One frame given as a flat list of rows is read as a single frame.
  const list = Array.isArray(o.frames) && o.frames.length && o.frames.every((f) => typeof f === 'string') ? [o.frames] : o.frames;
  if (!Array.isArray(list) || list.length < minFrames) return undefined;
  const frames: string[][] = [];
  for (const f of list.slice(0, maxFrames)) {
    if (!Array.isArray(f)) return undefined;
    const rows = f.slice(0, h).map((r) => [...(typeof r === 'string' ? r : '')].slice(0, w).map((ch) => (ch !== '.' && ch in palette ? ch : '.')).join('').padEnd(w, '.'));
    while (rows.length < h) rows.push('.'.repeat(w));
    frames.push(rows);
  }
  if (frames.length < minFrames) return undefined;
  if (!frames.some((f) => f.some((r) => /[^.]/.test(r)))) return undefined; // something has to show
  const fps = typeof o.fps === 'number' && Number.isFinite(o.fps) ? Math.min(8, Math.max(1, Math.round(o.fps))) : 2;
  return { frames, palette, fps };
}

function validEmblem(x: unknown): Emblem | undefined {
  const a = validArt(x, EMBLEM_SIZE, EMBLEM_SIZE, 2, MAX_FRAMES, MAX_COLOURS);
  // Something has to move.
  if (!a || a.frames.every((f) => f.join('') === a.frames[0]!.join(''))) return undefined;
  return a;
}

function validProp(x: unknown): Prop | undefined {
  const a = validArt(x, PROP_SIZE, PROP_SIZE, 1, 3, MAX_COLOURS);
  if (!a) return undefined;
  const o = x as Record<string, unknown>;
  const name = o.name === undefined ? 'object' : plain(o.name, 30);
  if (!name) return undefined; // unsafe or empty text: the prop goes
  const place = (PROP_PLACES as readonly unknown[]).includes(o.place) ? (o.place as PropPlace) : 'floor';
  return { name, ...a, place, ...(o.big === true ? { big: true } : {}), ...(o.walks === true ? { walks: true } : {}), ...(validOpens(o.opens) ? { opens: o.opens } : {}) };
}

// A prop's page: a plain .html path inside the room's folder, no "..", no
// leading slash, no hidden folders. Tiny HQ serves only that one file, and the page shows it
// sealed off from Tiny HQ (web/app/room-page.ts).
export const validOpens = (x: unknown): x is string => typeof x === 'string' && x.length <= 100 && /^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.html$/.test(x) && !x.split('/').some((s) => s.startsWith('.') || s.includes('..'));

// Does a room's flair carry the full theme? Entries written before themes existed have no props.
// Props, a desk, a character and the room's own wall and floor: a flair missing any of the three draws the old way and is written again.
export const hasTheme = (f: Flair | undefined): boolean => (f?.props?.length ?? 0) >= MIN_PROPS && !!f?.furniture && !!f?.character && !!f?.wall && !!f?.floor && !!f?.floorPattern;

const anyHex = (c: unknown, fallback: string): string => (typeof c === 'string' && HEX.test(c) ? c.toLowerCase() : fallback);
const inList = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

function validFurniture(x: unknown): Furniture | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  if (!inList(DESKS, o.desk)) return undefined;
  const main = anyHex(o.main, '#8a6a4a');
  return { desk: o.desk, seat: inList(SEATS, o.seat) ? o.seat : 'stool', main, top: anyHex(o.top, main), accent: anyHex(o.accent, '#d8443c') };
}

function validCharacter(x: unknown): Character | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  const outfit = inList(OUTFITS, o.outfit) ? o.outfit : undefined;
  const hat = inList(HATS, o.hat) ? o.hat : 'none';
  const held = inList(HELD, o.held) ? o.held : 'none';
  if (!outfit || (hat === 'none' && held === 'none')) return undefined; // an outfit and one more thing, or it is not themed
  const c: Character = { outfit, hat, held, main: anyHex(o.main, '#3a4a6a'), accent: anyHex(o.accent, '#f0c040'), hatColour: anyHex(o.hatColour, anyHex(o.accent, '#f0c040')) };
  if (typeof o.hair === 'string' && HEX.test(o.hair)) c.hair = o.hair.toLowerCase();
  if (typeof o.glasses === 'boolean') c.glasses = o.glasses;
  if (inList(HAIR_STYLES, o.hairStyle)) c.hairStyle = o.hairStyle;
  return c;
}

// A flair from outside (the writer's answer, or the file): kept only when it fits the kit. A bad
// colour, motto, effect or theme part is dropped on its own; a bad emblem drops the whole flair.
export function validFlair(x: unknown): Flair | undefined {
  if (!x || typeof x !== 'object') return undefined;
  let o = x as Record<string, unknown>;
  // A writer that forgets to close the emblem's braces leaves the theme keys inside it: lift them out.
  const em = o.emblem as Record<string, unknown> | undefined;
  if (em && typeof em === 'object' && !Array.isArray(em)) {
    const lift: Record<string, unknown> = {};
    for (const k of ['ambient', 'floorPattern', 'floorAccent', 'wallPattern', 'props', 'mural', 'furniture', 'character', 'lighting']) if (k in em && !(k in o)) lift[k] = em[k];
    if (Object.keys(lift).length) o = { ...o, ...lift };
  }
  // A motif that runs long is cut at a word, not thrown away with the rest of the room.
  const motif = plain(typeof o.motif === 'string' && o.motif.length > 60 ? o.motif.slice(0, 60).replace(/\s+\S*$/, '') : o.motif, 60);
  const emblem = validEmblem(o.emblem);
  if (!motif || !emblem) return undefined;
  const f: Flair = { motif, emblem };
  const motto = plain(o.motto, 22);
  if (motto) f.motto = motto;
  const wall = tone(o.wall, 0.12);
  if (wall) f.wall = wall;
  const floor = tone(o.floor, 0.2);
  if (floor) f.floor = floor;
  const a = o.ambient as Record<string, unknown> | undefined;
  if (a && typeof a === 'object' && (AMBIENTS as readonly unknown[]).includes(a.kind) && typeof a.colour === 'string' && HEX.test(a.colour)) {
    f.ambient = { kind: a.kind as Ambient, colour: a.colour.toLowerCase() };
  }
  if ((FLOOR_PATTERNS as readonly unknown[]).includes(o.floorPattern)) f.floorPattern = o.floorPattern as FloorPattern;
  if (typeof o.floorAccent === 'string' && HEX.test(o.floorAccent)) f.floorAccent = o.floorAccent.toLowerCase();
  if ((WALL_PATTERNS as readonly unknown[]).includes(o.wallPattern)) f.wallPattern = o.wallPattern as WallPattern;
  if (Array.isArray(o.props)) {
    const props = o.props.map(validProp).filter((p): p is Prop => !!p).slice(0, MAX_PROPS);
    if (props.length) f.props = props;
  }
  const mural = validArt(o.mural, MURAL_W, MURAL_H, 1, 2, MURAL_COLOURS);
  if (mural) f.mural = mural;
  const furniture = validFurniture(o.furniture);
  if (furniture) f.furniture = furniture;
  const character = validCharacter(o.character);
  if (character) f.character = character;
  if (typeof o.lighting === 'string' && HEX.test(o.lighting)) f.lighting = o.lighting.toLowerCase();
  return f;
}

/**
 * The order props take their spots in. In a full room the last ones are left out, so the walking
 * helper goes first, then props that open a page (a game a child taps), then the rest as listed.
 * A walker is never tappable, so a walker's page doesn't count.
 */
export function propOrder(props: Pick<Prop, 'walks' | 'opens'>[]): number[] {
  const all = props.map((_, i) => i);
  const walks = props.findIndex((p) => p.walks);
  const pages = all.filter((i) => i !== walks && !!props[i]!.opens);
  return [...(walks < 0 ? [] : [walks]), ...pages, ...all.filter((i) => i !== walks && !props[i]!.opens)];
}
