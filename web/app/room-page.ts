// A prop's page, open over the floor.
// The page loads from its own signed address (src/office/room-page.ts) in a sealed frame: scripts yes,
// but no access to Tiny HQ's page, its address or its storage (the sandbox leaves out same-origin).
// It can't sit in Tiny HQ's page as text, since its own script rule would then block the game's
// scripts. A sealed page has no storage of its own, so Tiny HQ puts a stand-in for localStorage in
// front of its scripts: it starts with what the page saved last time, passed in the link's #fragment,
// and sends each change out here, where it's kept under Tiny HQ's address, one entry per room and prop.

const MAX_SAVED = 64 * 1024;

export function savedKey(folder: string, n: number): string {
  return `roomPage:${folder}:${n}`;
}

export function loadSaved(store: Pick<Storage, 'getItem'>, key: string): Record<string, string> {
  try {
    const v = JSON.parse(store.getItem(key) ?? '{}') as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) as Record<string, string>;
  } catch {
    return {};
  }
}

/** What the frame sends out: the page's whole saved set, kept only when it's a plain string map of modest size. */
export function acceptSaved(data: unknown): Record<string, string> | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const d = data as { roomPageSave?: unknown };
  const v = d.roomPageSave;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  if (!Object.values(v).every((x) => typeof x === 'string')) return undefined;
  const json = JSON.stringify(v);
  return json.length <= MAX_SAVED ? (v as Record<string, string>) : undefined;
}

export class RoomPage {
  private readonly el: HTMLDivElement;
  private readonly title: HTMLHeadingElement;
  private frame: HTMLIFrameElement | undefined;
  private key = '';
  private turn = 0; // only the newest open may mount its page, and Close cancels one still loading
  private readonly load: (folder: string, n: number) => Promise<{ name: string; url: string } | undefined>;

  constructor(load: (folder: string, n: number) => Promise<{ name: string; url: string } | undefined>) {
    this.load = load;
    this.el = document.createElement('div');
    this.el.className = 'room-page hidden';
    this.el.setAttribute('role', 'dialog');
    const box = document.createElement('div');
    box.className = 'room-page-box';
    const head = document.createElement('header');
    this.title = document.createElement('h2');
    const close = document.createElement('button');
    close.className = 'room-page-close';
    close.textContent = 'Close';
    close.addEventListener('click', () => this.close());
    head.append(this.title, close);
    box.append(head);
    this.el.append(box);
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.close();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.frame) this.close();
    });
    window.addEventListener('message', (e) => {
      if (!this.frame || e.source !== this.frame.contentWindow) return;
      const saved = acceptSaved(e.data);
      if (saved) {
        try {
          localStorage.setItem(this.key, JSON.stringify(saved));
        } catch {}
      }
    });
    document.body.append(this.el);
  }

  async open(folder: string, n: number, name: string): Promise<void> {
    this.close();
    const turn = this.turn;
    const page = await this.load(folder, n);
    if (!page || turn !== this.turn) return;
    this.key = savedKey(folder, n);
    this.title.textContent = page.name || name;
    const f = document.createElement('iframe');
    f.className = 'room-page-frame';
    f.setAttribute('sandbox', 'allow-scripts');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.title = page.name || name;
    f.src = `${page.url}#${encodeURIComponent(JSON.stringify(loadSaved(localStorage, this.key)))}`;
    this.frame = f;
    this.el.querySelector('.room-page-box')!.append(f);
    this.el.classList.remove('hidden');
    f.focus();
  }

  close(): void {
    this.turn++;
    this.frame?.remove();
    this.frame = undefined;
    this.el.classList.add('hidden');
  }
}
