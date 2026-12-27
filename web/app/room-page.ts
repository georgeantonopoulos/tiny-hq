// A prop's page, open over the floor.
// The page comes from the room's own folder as text and runs in a sealed frame: scripts yes, but no
// access to Tiny HQ's page, its address or its storage (the sandbox leaves out same-origin). A
// sealed page has no storage of its own, so a small stand-in for localStorage is put in front of
// its scripts: it starts with what the page saved last time and sends each change out here, where
// it's kept under Tiny HQ's address, one entry per room and prop.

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

/** The page with the storage stand-in put first, so its own scripts find localStorage already there. */
export function withStorage(html: string, saved: Record<string, string>): string {
  const data = JSON.stringify(saved).replace(/</g, '\\u003c');
  const shim = `<script>(function(){var d=${data};function send(){try{parent.postMessage({roomPageSave:d},'*')}catch(e){}}
var s={getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[String(k)]=String(v);send()},
removeItem:function(k){delete d[String(k)];send()},clear:function(){d={};send()},key:function(i){return Object.keys(d)[i]||null}};
Object.defineProperty(s,'length',{get:function(){return Object.keys(d).length}});
var p=new Proxy(s,{get:function(t,k){if(k in t)return t[k];return typeof k==='string'?t.getItem(k)===null?undefined:t.getItem(k):undefined},
set:function(t,k,v){if(k in t)return false;t.setItem(k,v);return true},deleteProperty:function(t,k){t.removeItem(k);return true},
has:function(t,k){return k in t||Object.prototype.hasOwnProperty.call(d,k)},ownKeys:function(){return Object.keys(d)},
getOwnPropertyDescriptor:function(t,k){return Object.prototype.hasOwnProperty.call(d,k)?{value:d[k],enumerable:true,configurable:true,writable:true}:undefined}});
try{Object.defineProperty(window,'localStorage',{value:p,configurable:true})}catch(e){}})();</script>`;
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + shim + html.slice(head.index + head[0].length);
  const doc = /<!doctype[^>]*>/i.exec(html);
  return doc ? html.slice(0, doc.index + doc[0].length) + shim + html.slice(doc.index + doc[0].length) : shim + html;
}

export class RoomPage {
  private readonly el: HTMLDivElement;
  private readonly title: HTMLHeadingElement;
  private frame: HTMLIFrameElement | undefined;
  private key = '';
  private readonly load: (folder: string, n: number) => Promise<{ name: string; html: string } | undefined>;

  constructor(load: (folder: string, n: number) => Promise<{ name: string; html: string } | undefined>) {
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
    const page = await this.load(folder, n);
    if (!page) return;
    this.key = savedKey(folder, n);
    this.title.textContent = page.name || name;
    const f = document.createElement('iframe');
    f.className = 'room-page-frame';
    f.setAttribute('sandbox', 'allow-scripts');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.title = page.name || name;
    f.srcdoc = withStorage(page.html, loadSaved(localStorage, this.key));
    this.frame = f;
    this.el.querySelector('.room-page-box')!.append(f);
    this.el.classList.remove('hidden');
    f.focus();
  }

  close(): void {
    this.frame?.remove();
    this.frame = undefined;
    this.el.classList.add('hidden');
  }
}
