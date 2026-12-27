// The owner's desk: the reports they asked for as a folder tree, like Finder: one folder for each
// kind of report, the same folders as on disk (src/team/desk.ts). Newest first in each, unread
// ones marked; one tap opens a report as a readable page. The office turns each report's Markdown into safe HTML
// (src/team/desk.ts escapes everything first), so it's shown as given.

import type { Api } from './api.ts';

export interface DeskReport {
  id: string;
  title: string;
  from: string;
  at: number;
  read?: number;
  folder: string; // '' for the top of the desk folder, else 'Security' or 'Security/Atlas'
  project?: string; // a project's one running page: these come first on the desk
  latest?: string; // its newest headline
  link?: string; // the report as its own page, signed by the office (good for 12 hours)
}

export interface DeskTree {
  root: string; // where the folders are, e.g. "iCloud Drive/Office Desk"
  folders: string[];
  reports: DeskReport[];
}

interface Folder {
  name: string;
  path: string;
  folders: Folder[];
  reports: DeskReport[];
}

// The flat list from the office as nested folders, alphabetical, reports newest first.
export function deskTree(t: DeskTree): Folder {
  const top: Folder = { name: '', path: '', folders: [], reports: [] };
  const find = (path: string): Folder => {
    if (!path) return top;
    let f = top;
    let at = '';
    for (const part of path.split('/')) {
      at = at ? `${at}/${part}` : part;
      let next = f.folders.find((x) => x.name === part);
      if (!next) {
        next = { name: part, path: at, folders: [], reports: [] };
        f.folders.push(next);
      }
      f = next;
    }
    return f;
  };
  for (const p of t.folders) find(p);
  for (const r of t.reports) find(r.folder).reports.push(r);
  const sort = (f: Folder) => {
    f.folders.sort((a, b) => a.name.localeCompare(b.name));
    f.reports.sort((a, b) => b.at - a.at);
    f.folders.forEach(sort);
  };
  sort(top);
  return top;
}

// What a folder shows, in order: the projects' running pages (newest first), folders, loose reports,
// and the archive last.
export function deskOrder(f: Folder): (Folder | DeskReport)[] {
  const old = (x: Folder) => x.path === 'Archive';
  return [...f.reports.filter((r) => r.project), ...f.folders.filter((x) => !old(x)), ...f.reports.filter((r) => !r.project), ...f.folders.filter(old)];
}

const count = (f: Folder): { all: number; unread: number } =>
  f.folders.map(count).reduce((a, b) => ({ all: a.all + b.all, unread: a.unread + b.unread }), { all: f.reports.length, unread: f.reports.filter((r) => !r.read).length });

const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// What the desk shows: a folder of tiles, or one report open inside the desk.
interface View {
  path: string; // the folder: '' for the top of the desk
  file?: DeskReport; // a report open in the desk, over that folder
}

const SVG = 'http://www.w3.org/2000/svg';
function icon(kind: 'folder' | 'file'): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('aria-hidden', 'true');
  s.classList.add('desk-icon', kind);
  const path = (d: string, cls: string) => {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    p.setAttribute('class', cls);
    return p;
  };
  if (kind === 'folder') {
    s.setAttribute('viewBox', '0 0 64 52');
    s.append(
      path('M4 8a4 4 0 0 1 4-4h16l6 6h26a4 4 0 0 1 4 4v30a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z', 'back'),
      path('M4 18a4 4 0 0 1 4-4h48a4 4 0 0 1 4 4v26a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z', 'front'),
    );
  } else {
    s.setAttribute('viewBox', '0 0 52 64');
    s.append(
      path('M8 2h26l14 14v42a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4z', 'page'),
      path('M34 2v10a4 4 0 0 0 4 4h10', 'fold'),
      path('M13 28h26M13 36h26M13 44h18', 'lines'),
    );
  }
  return s;
}

export class Desk {
  private readonly el = document.getElementById('desk')!;
  private readonly sheet = this.el.querySelector('.desk-sheet') as HTMLElement;
  private readonly body = document.getElementById('desk-body')!;
  private readonly title = document.getElementById('desk-title')!;
  private readonly meta = document.getElementById('desk-meta')!;
  private readonly back = document.getElementById('desk-back') as HTMLButtonElement;
  private readonly close = document.getElementById('desk-close') as HTMLButtonElement;
  private readonly api: Api;
  onRead?: () => void; // a report was opened: the desk's unread count changes

  // Like a file browser: big tiles for folders and reports; a report opens inside
  // the desk, × closes it and the folder is back. Each step is a browser history entry, so the
  // phone's own back gesture closes a report or goes up a folder instead of leaving Tiny HQ.
  private top?: Folder;
  private root = '';
  private views: View[] = [];
  private at = -1; // which of `views` is showing; -1 while the desk is shut

  constructor(api: Api) {
    this.api = api;
    this.close.onclick = () => (this.view()?.file ? history.back() : this.hide());
    this.back.onclick = () => this.up();
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.hide();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.el.classList.contains('hidden')) return;
      if (this.view()?.file) history.back();
      else this.hide();
    });
    window.addEventListener('popstate', (e) => {
      const i = (e.state as { desk?: unknown } | null)?.desk;
      if (typeof i === 'number' && this.views[i]) {
        this.at = i;
        this.render();
      } else if (this.at >= 0) {
        this.at = -1;
        this.views = [];
        this.el.classList.add('hidden');
      }
    });
  }

  private view(): View | undefined {
    return this.at >= 0 ? this.views[this.at] : undefined;
  }

  hide(): void {
    if (this.at >= 0) {
      const steps = this.at + 1;
      this.at = -1;
      this.views = [];
      history.go(-steps); // back to Tiny HQ's own page entry; the popstate that follows finds the desk shut
    }
    this.el.classList.add('hidden');
  }

  private go(v: View): void {
    this.views = this.views.slice(0, this.at + 1);
    this.views.push(v);
    this.at = this.views.length - 1;
    history.pushState({ desk: this.at }, '');
    this.render();
  }

  // ‹ : out of a report, or up one folder.
  private up(): void {
    const v = this.view();
    if (!v) return;
    const prev = this.at > 0 ? this.views[this.at - 1] : undefined;
    const parent = v.file ? v.path : v.path.split('/').slice(0, -1).join('/');
    if (prev && !prev.file && prev.path === parent) history.back();
    else this.go({ path: parent });
  }

  async show(): Promise<void> {
    this.el.classList.remove('hidden');
    this.sheet.classList.remove('reading');
    this.back.hidden = true;
    this.title.textContent = 'Your desk';
    this.meta.textContent = 'Reports you asked for';
    const r = await this.api.desk();
    if ('error' in r) {
      this.body.replaceChildren(line(`Couldn't read the desk: ${r.error}`));
      return;
    }
    this.top = deskTree(r);
    this.root = r.root;
    if (this.at < 0) {
      this.views = [{ path: '' }];
      this.at = 0;
      history.pushState({ desk: 0 }, '');
    }
    this.render();
  }

  private find(path: string): Folder | undefined {
    let f = this.top;
    for (const part of path ? path.split('/') : []) f = f?.folders.find((x) => x.name === part);
    return f;
  }

  private render(): void {
    const v = this.view();
    if (!v || !this.top) return;
    this.el.classList.remove('hidden');
    if (v.file) return this.reading(v.file);
    this.sheet.classList.remove('reading');
    const f = this.find(v.path) ?? this.top;
    this.back.hidden = !f.path;
    this.back.setAttribute('aria-label', 'Up one folder');
    this.close.setAttribute('aria-label', 'Close the desk');
    this.title.textContent = f.path ? f.name : 'Your desk';
    this.meta.textContent = f.path ? `Desk › ${f.path.split('/').join(' › ')}` : this.root;
    this.meta.title = 'These are real folders on your disk';
    if (!f.folders.length && !f.reports.length) {
      this.body.replaceChildren(line(f.path ? 'This folder is empty.' : 'Nothing on your desk yet. Reports you ask your manager or a room for land here.'));
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'desk-tiles';
    grid.append(...deskOrder(f).map((x) => ('reports' in x ? this.folderTile(x) : this.fileTile(x))));
    this.body.replaceChildren(grid);
    this.body.scrollTop = 0;
  }

  private folderTile(f: Folder): HTMLElement {
    const { all, unread } = count(f);
    const b = tile('folder', f.name, `${all} ${all === 1 ? 'item' : 'items'}`);
    if (unread) b.append(badge(`${unread} new`));
    b.onclick = () => this.go({ path: f.path });
    return b;
  }

  private fileTile(rep: DeskReport): HTMLElement {
    const b = tile('file', rep.title, rep.latest ? `${rep.latest} · ${short(rep.at)}` : `${rep.from ? `${rep.from} · ` : ''}${short(rep.at)}`);
    if (!rep.read) {
      b.classList.add('unread');
      b.append(badge('New'));
    }
    b.disabled = !rep.link;
    b.onclick = () => this.go({ path: rep.folder, file: rep });
    return b;
  }

  // One report, open inside the desk as Tiny HQ's own page for it. Room-made .html reports keep
  // their sandbox (Tiny HQ serves them so); the frame adds one more.
  private reading(rep: DeskReport): void {
    this.sheet.classList.add('reading');
    this.back.hidden = false;
    this.back.setAttribute('aria-label', 'Back to the folder');
    this.close.setAttribute('aria-label', 'Close this report');
    this.title.textContent = rep.title;
    this.meta.textContent = `${rep.from ? `from ${rep.from} · ` : ''}${when(rep.at)}`;
    this.meta.title = '';
    // Download it to this device the same signed link, as .md or .pdf.
    if (rep.link) {
      const [path, query] = rep.link.split('?');
      const dl = (ext: 'md' | 'pdf', label: string) => {
        const a = document.createElement('a');
        a.className = 'desk-dl';
        a.href = `${path}.${ext}?${query}`;
        a.setAttribute('download', '');
        a.textContent = label;
        a.title = ext === 'pdf' ? 'Download as PDF' : 'Download the source file';
        return a;
      };
      const box = document.createElement('span');
      box.className = 'desk-dls';
      box.append(dl('pdf', '⬇ PDF'), dl('md', '⬇ MD'));
      this.meta.append(box);
    }
    const frame = document.createElement('iframe');
    frame.className = 'desk-frame';
    frame.title = rep.title;
    frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
    frame.referrerPolicy = 'no-referrer';
    frame.src = rep.link ?? 'about:blank';
    frame.onload = () => {
      if (rep.read) return;
      rep.read = Date.now(); // Tiny HQ marked it read when it served the page
      this.onRead?.();
    };
    this.body.replaceChildren(frame);
  }

  // The coffee room's board: each tip with an × for the owner (it goes, and never comes back).
  showBoard(meta: string, tips: { id: string; kind: string; text: string; from: string; seen: number }[], remove: (id: string) => Promise<string | null>, empty = 'Nothing yet: no room has posted a tip.'): void {
    this.el.classList.remove('hidden');
    this.sheet.classList.remove('reading');
    this.back.hidden = true;
    this.title.textContent = 'Coffee room board';
    this.meta.textContent = meta;
    const sections: [string, string][] = [['owner', 'How you like to work'], ['tip', 'Useful tips'], ['bug', 'Bugs and traps'], ['mac', 'The Mac and its tools']];
    const page = document.createElement('article');
    page.className = 'report coffee-board';
    for (const [kind, heading] of sections) {
      const mine = tips.filter((t) => t.kind === kind).sort((a, b) => b.seen - a.seen);
      if (!mine.length) continue;
      const h = document.createElement('h3');
      h.textContent = heading;
      const ul = document.createElement('ul');
      for (const t of mine) {
        const li = document.createElement('li');
        const text = document.createElement('span');
        text.textContent = t.text;
        const who = document.createElement('small');
        who.textContent = ` ${t.from}${t.seen > 1 ? ` · confirmed ${t.seen}×` : ''}`;
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'ghost tip-x';
        x.textContent = '×';
        x.title = 'Remove this tip; it won\'t come back';
        x.onclick = async () => {
          x.disabled = true;
          const err = await remove(t.id);
          if (err) {
            x.disabled = false;
            who.textContent = ` ${err}`;
          } else li.remove();
        };
        li.append(text, who, x);
        ul.append(li);
      }
      page.append(h, ul);
    }
    if (!page.children.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = empty;
      page.append(p);
    }
    this.body.replaceChildren(page);
    this.el.scrollTop = 0;
  }

  // Any page in the same reader.
  showPage(title: string, meta: string, html: string): void {
    this.el.classList.remove('hidden');
    this.sheet.classList.remove('reading');
    this.back.hidden = true;
    this.title.textContent = title;
    this.meta.textContent = meta;
    const page = document.createElement('article');
    page.className = 'report';
    page.innerHTML = html; // made by the office from Markdown, everything escaped (src/team/desk.ts)
    this.body.replaceChildren(page);
    this.el.scrollTop = 0;
  }

  // A link straight to one report (…/#desk=<id>): the desk opens with that report in it.
  async open(id: string): Promise<void> {
    await this.show();
    const rep = this.findReport(id);
    if (rep) this.go({ path: rep.folder, file: rep });
    else this.body.prepend(line("Couldn't find that report: here's the desk."));
  }

  private findReport(id: string): DeskReport | undefined {
    const walk = (f: Folder): DeskReport | undefined => f.reports.find((r) => r.id === id) ?? f.folders.map(walk).find(Boolean);
    return this.top && walk(this.top);
  }
}

// A big tile, like a file browser's icon view: the icon, the name, one line under it.
function tile(kind: 'folder' | 'file', name: string, sub: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `desk-tile ${kind}`;
  const n = document.createElement('span');
  n.className = 'desk-tile-name';
  n.textContent = name;
  const s = document.createElement('span');
  s.className = 'desk-tile-sub';
  s.textContent = sub;
  b.append(icon(kind), n, s);
  return b;
}

function badge(text: string): HTMLElement {
  const s = document.createElement('span');
  s.className = 'desk-tile-badge';
  s.textContent = text;
  return s;
}

const short = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function line(text: string): HTMLElement {
  const p = document.createElement('p');
  p.className = 'muted';
  p.textContent = text;
  return p;
}
