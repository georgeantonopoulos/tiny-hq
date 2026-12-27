// Quick links: taskbar-style icons along the bottom of the floor. Each opens its page in a new tab.
// `{here}` is the address this page was opened at, so a page served by the Mac opens from the Mac
// and from a phone alike. The list is ~/.tiny-hq/links.json.
export interface QuickLink {
  name: string;
  url: string;
  emoji: string;
  icon?: string; // the site's own icon, as a data: URL, once Tiny HQ has fetched it
  launchable?: boolean; // a program on the Mac serves it: Tiny HQ starts it on a click if needed
  fill?: boolean; // the icon is a whole app icon: it fills its tile
  group?: string; // a line is drawn where this changes
}

export const linkHref = (url: string, here: string): string => url.replace(/\{here\}/g, here);

// The bar folds away. A toggle at its left end; the choice is kept on this device.
const FOLD_KEY = 'office.dock.folded';
const isFolded = (): boolean => {
  try {
    return localStorage.getItem(FOLD_KEY) === '1';
  } catch {
    return false;
  }
};

function foldButton(dock: HTMLElement): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'dock-fold';
  const show = (folded: boolean) => {
    dock.classList.toggle('folded', folded);
    b.textContent = folded ? '›' : '‹';
    b.title = folded ? 'Show quick links' : 'Hide quick links';
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-expanded', String(!folded));
  };
  b.addEventListener('click', () => {
    const folded = !dock.classList.contains('folded');
    try {
      localStorage.setItem(FOLD_KEY, folded ? '1' : '0');
    } catch {
      /* private mode: folds for this visit only */
    }
    show(folded);
  });
  show(isFolded());
  return b;
}

// Edge fades where the browser has no scroll-driven animations (style.css does it otherwise).
function watchEdges(row: HTMLElement): void {
  if (typeof CSS === 'undefined' || CSS.supports('animation-timeline', 'scroll()')) return;
  const [first, last] = [row.firstElementChild, row.lastElementChild];
  if (!first || !last) return;
  const seen = new IntersectionObserver(
    (es) => {
      for (const e of es) row.classList.toggle(e.target === first ? 'more-start' : 'more-end', e.intersectionRatio < 1);
    },
    { root: row, threshold: 1, rootMargin: '1px' },
  );
  seen.observe(first);
  seen.observe(last);
}

const FAILED_MS = 8000;
const drawn = new WeakMap<HTMLElement, string>();

export function renderLinks(dock: HTMLElement, links: QuickLink[], here: string, launch?: (name: string) => Promise<{ ok: boolean; error?: string }>): void {
  // Re-read every 10 minutes: an unchanged list is left alone, so the bar keeps its place and an
  // icon still starting its program keeps showing it.
  const now = JSON.stringify([links, here]);
  if (drawn.get(dock) === now) return;
  // A program is starting, or its failure is still being read: the new list waits for the next look.
  if (links.length && dock.querySelector('.starting, .failed')) return;
  drawn.set(dock, now);
  const focused = dock.querySelector<HTMLElement>('.dock-link:focus')?.dataset.name;
  const at = dock.querySelector('.dock-row')?.scrollLeft ?? 0;
  dock.replaceChildren();
  dock.hidden = links.length === 0;
  if (!links.length) return;
  const row = document.createElement('div');
  row.className = 'dock-row';
  dock.append(foldButton(dock), row);
  let group = links[0]!.group;
  for (const l of links) {
    if (l.group !== group) {
      group = l.group;
      const line = document.createElement('span');
      line.className = 'dock-line';
      row.append(line);
    }
    const a = document.createElement('a');
    a.className = 'dock-link';
    a.href = linkHref(l.url, here);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = l.name;
    a.dataset.name = l.name;
    const tile = document.createElement('span');
    tile.className = 'dock-tile';
    const emoji = () => {
      tile.textContent = l.emoji;
      tile.classList.remove('fill');
      tile.classList.add('emoji');
    };
    if (l.icon && l.icon.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.src = l.icon;
      img.alt = '';
      img.onerror = () => {
        img.remove();
        emoji();
      };
      tile.classList.toggle('fill', !!l.fill);
      tile.append(img);
    } else emoji();
    tile.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'dock-label';
    label.textContent = l.name;
    if (l.launchable && launch) {
      // Open the tab now (a later window.open is blocked), start the program, then point the tab at it.
      a.addEventListener('click', (e) => {
        e.preventDefault();
        if (a.classList.contains('starting')) return;
        const win = window.open('about:blank', '_blank');
        a.classList.remove('failed');
        a.classList.add('starting');
        a.title = l.name;
        label.textContent = 'Starting…';
        void launch(l.name)
          .catch(() => ({ ok: false, error: 'Tiny HQ did not answer' }))
          .then((r: { ok: boolean; error?: string }) => {
            a.classList.remove('starting');
            label.textContent = l.name;
            if (r.ok) {
              if (win) win.location.href = a.href;
              else window.open(a.href, '_blank', 'noopener');
              return;
            }
            win?.close();
            a.classList.add('failed');
            label.textContent = "Didn't start";
            a.title = `${l.name}: ${r.error ?? 'could not start'}`;
            setTimeout(() => {
              if (!a.classList.contains('failed')) return;
              a.classList.remove('failed');
              label.textContent = l.name;
            }, FAILED_MS);
          });
      });
    }
    a.append(tile, label);
    row.append(a);
  }
  row.scrollLeft = at;
  if (focused) [...row.querySelectorAll<HTMLElement>('.dock-link')].find((a) => a.dataset.name === focused)?.focus({ preventScroll: true });
  watchEdges(row);
}
