// "Who needs you" in the top bar: a face for everyone waiting on an answer, then one chip for
// news and one for work under way. A tap flies the view to that room and opens what they said.
// Room names and questions come from outside: everything here is set as text.
import { chips, nextOf, type Chip, type Waiting } from './glance.ts';

export class Strip {
  readonly #nav: HTMLElement;
  readonly #visit: (id: string) => void;
  readonly #paint: (id: string, canvas: HTMLCanvasElement) => boolean;
  readonly #last = new Map<string, string>(); // chip kind -> the one last shown
  #key = '';

  // `paint` draws a person's face and says whether it could.
  constructor(nav: HTMLElement, visit: (id: string) => void, paint: (id: string, canvas: HTMLCanvasElement) => boolean) {
    this.#nav = nav;
    this.#visit = visit;
    this.#paint = paint;
  }

  show(waiting: Waiting[], working: { id: string; room: string }[]): void {
    const list = chips(waiting, working);
    const key = JSON.stringify(list);
    if (key === this.#key) return;
    this.#key = key;
    const held = this.#nav.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.chip : undefined;
    const buttons = list.map((c) => this.#chip(c));
    const row: HTMLElement[] = [...buttons];
    if (!list.some((c) => c.kind !== 'working')) {
      const calm = document.createElement('span');
      calm.className = 'strip-calm';
      calm.textContent = 'Nothing needs you';
      row.unshift(calm);
    }
    this.#nav.replaceChildren(...row);
    if (held) (buttons.find((b) => b.dataset.chip === held) ?? buttons[0])?.focus();
  }

  #chip(c: Chip): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `chip-now ${c.kind}`;
    const own = c.kind === 'stuck' || c.kind === 'asks';
    b.dataset.chip = own ? `${c.kind}:${c.ids[0]}` : c.kind;
    b.title = c.title;
    b.setAttribute('aria-label', c.title);
    const face = document.createElement('canvas');
    face.width = 36;
    face.height = 48;
    if (c.ids.length === 1 && this.#paint(c.ids[0]!, face)) b.append(face);
    const name = document.createElement('b');
    name.textContent = c.room;
    const words = document.createElement('span');
    words.textContent = c.words;
    b.append(name, words);
    b.addEventListener('click', () => {
      const id = own ? c.ids[0] : nextOf(c.ids, this.#last.get(c.kind));
      if (!id) return;
      this.#last.set(c.kind, id);
      this.#visit(id);
    });
    return b;
  }
}
