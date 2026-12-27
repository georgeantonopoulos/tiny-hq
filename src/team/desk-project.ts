// One running report per project on the owner's desk: a short update with screenshots after each new
// feature or fix, newest on top, so nobody has to hunt through a pile of separate reports.
//
// The page is <root>/<project>.md at the top of the desk. Each `desk update` puts one dated update on
// top; what was there stays below. Updates that no longer fit move to Archive/, never away. The page
// keeps its id, so a job's --desk id and the owner's place on the desk stay the same.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ARCHIVE, archived, changeIndex, deskDir, deskRoot, listDesk, loadIndex, locked, oneLine, type Report, safeName } from './desk.ts';

export const MAX_WORDS = 120; // in one update, captions included
export const MAX_HEADLINE = 90;
export const MAX_UPDATES = 30; // on the page; older ones go to the archive
export const MAX_PAGE = 12_000_000; // characters, pictures included
export const MAX_UPDATE = 6_000_000;

const PICTURE = /!\[([^\]]*)\]\([^)\s]*\)/g;
// An update starts with its headline and, on the next line, when it was written.
const START = /^(?=## [^\n]+\n\*\d{1,2} [A-Z][a-z]+ \d{4}, \d{2}:\d{2}\*$)/m;

const stamp = (t: number) => {
  const d = new Date(t);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  return `${d.getDate()} ${month} ${d.getFullYear()}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export const splitUpdates = (md: string): string[] => md.split(START).map((x) => x.trim()).filter(Boolean);
const headlineOf = (update: string) => /^## ([^\n]+)/.exec(update)?.[1]?.trim() ?? '';
// The same headline is a correction only while the first one is fresh; next week's "Bug fixes" is news.
const CORRECTION_MS = 24 * 3_600_000;
const writtenAt = (update: string) => Date.parse((/^## [^\n]+\n\*([^*\n]+)\*/.exec(update)?.[1] ?? '').replace(',', ''));

export function wordCount(md: string): number {
  return md.replace(PICTURE, ' $1 ').replace(/```\w*/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

// Why an update can't go on the page as it is, or undefined.
export function updateRefused(headline: string, body: string, noPicture?: string): string | undefined {
  const h = headline.trim();
  if (!h) return 'the update needs a headline: what is new or fixed';
  if (h.length > MAX_HEADLINE) return `the headline is ${h.length} characters; keep it to ${MAX_HEADLINE}`;
  if (!body.trim()) return 'the update is empty';
  if ((body.match(/^```/gm) ?? []).length % 2) return 'a ``` block is not closed, so every update below it would show as code. Close it';
  const n = wordCount(body);
  if (n > MAX_WORDS) return `the update is ${n} words; keep it to ${MAX_WORDS} at most, captions included. Say what is new or fixed and let the pictures show it`;
  if (!/!\[[^\]]*\]\(data:image\//.test(body) && !noPicture?.trim()) return 'the update has no picture. Add a screenshot of the new feature or the fix (before and after): a line ![what they are looking at](shot.png). Nothing to see in this one? --no-picture "<why>"';
  if (body.length > MAX_UPDATE) return 'the pictures are too big for one update (6 MB): use fewer or smaller ones';
  return undefined;
}

// An update's own headings sit under its headline; code blocks are left as they are.
function demote(md: string): string {
  let code = false;
  return md
    .split('\n')
    .map((l) => {
      if (/^```/.test(l)) code = !code;
      return code ? l : l.replace(/^#{1,2}(?=\s)/, '###');
    })
    .join('\n');
}

const write = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = join(dirname(file), `.${process.pid}-${Date.now()}.tmp`);
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
};

const freePath = (root: string, path: string): string => {
  const dot = path.lastIndexOf('.');
  let p = path;
  for (let n = 2; existsSync(join(root, p)); n++) p = `${path.slice(0, dot)} (${n})${path.slice(dot)}`;
  return p;
};

export interface Project {
  room: string; // the room's folder: what the page is filed by
  name: string; // the page's title
  from: string;
}

// Puts one update on top of the project's page, making the page the first time. The same headline
// again within a day replaces that update, so a correction doesn't leave the wrong version below it.
export function updateProject(dataDir: string, project: Project, headline: string, body: string, now = Date.now()): Report & { archivedUpdates: number; replaced: boolean } {
  const root = deskRoot(dataDir);
  return locked(dataDir, 'update', () => {
    // The page is read, then written back: without the drive that would lose what the owner already has.
    if (!existsSync(dirname(root))) throw new Error("the synced desk folder isn't there right now, so the page can't be read; try again in a few minutes");
    listDesk(dataDir); // follow a page the owner moved in Finder
    const old = loadIndex(dataDir).find((r) => r.project === project.room);
    const h = oneLine(headline, 200);
    const there = old?.path && existsSync(join(root, old.path)) ? old.path : undefined;
    const before = there ? splitUpdates(readFileSync(join(root, there), 'utf8')) : [];
    const same = (u: string) => headlineOf(u).toLowerCase() === h.toLowerCase() && now - writtenAt(u) < CORRECTION_MS;
    const updates = [`## ${h}\n*${stamp(now)}*\n\n${demote(body.trim())}`, ...before.filter((u) => !same(u))];
    const dropped = before.filter(same);
    if (dropped.length) write(join(deskDir(dataDir), 'replaced', `${old!.id}-${now}.md`), dropped.join('\n\n'));

    const path = there ?? freePath(root, `${safeName(project.name, 80) || 'Project'}.md`);
    const rolled: string[] = [];
    const size = () => updates.reduce((n, u) => n + u.length + 2, 0);
    while (updates.length > 1 && (updates.length > MAX_UPDATES || size() > MAX_PAGE)) rolled.unshift(updates.pop()!);
    if (rolled.length) {
      const name = basename(path, '.md'); // the page's own name, so two projects called alike keep two archives
      const month = new Date(now).toISOString().slice(0, 7);
      const text = rolled.join('\n\n');
      // The month's file, or its next part once that is full.
      for (let part = 1; ; part++) {
        const file = join(root, `${ARCHIVE}/${name}/${name}, earlier updates (${month}${part > 1 ? `, part ${part}` : ''}).md`);
        const had = existsSync(file) ? readFileSync(file, 'utf8') : '';
        if (had && had.length + text.length >= MAX_PAGE) continue;
        write(file, had ? `${text}\n\n${had}` : text);
        break;
      }
    }

    write(join(root, path), `${updates.join('\n\n')}\n`);
    const id = old?.id ?? Math.random().toString(36).slice(2, 10).padEnd(8, '0');
    const entry: Report = { id, title: oneLine(project.name, 140), from: project.from, at: now, project: project.room, latest: h, path };
    changeIndex(dataDir, (list) => [entry, ...list.filter((x) => x.id !== id)].slice(0, 2000));
    return { ...entry, archivedUpdates: rolled.length, replaced: dropped.length > 0 };
  });
}

// Moves reports into Archive/<the folder they were in>/. Nothing is deleted: each keeps its id, title,
// read mark and link. A project's running page stays. Returns the ones moved.
export function archiveReports(dataDir: string, ids: string[]): { id: string; title: string; path: string }[] {
  const root = deskRoot(dataDir);
  return locked(dataDir, 'update', () => {
    const all = listDesk(dataDir).reports;
    const moved: { id: string; title: string; path: string }[] = [];
    for (const id of ids) {
      const r = all.find((x) => x.id === id);
      if (!r) throw new Error(`no report ${id} on the desk`);
      if (r.project) throw new Error(`${id} is ${r.title}'s running page; it stays on the desk`);
    }
    for (const id of new Set(ids)) {
      const r = all.find((x) => x.id === id)!;
      if (!r.path || archived(r.path)) continue;
      // A folder tree filed by mistake (Users/…/Dev/<project>) becomes just its last name, which also
      // keeps everything within the depth the desk shows.
      const kind = r.folder.split('/').length > 2 ? r.folder.split('/').pop()! : r.folder;
      const to = freePath(root, [ARCHIVE, kind, basename(r.path)].filter(Boolean).join('/'));
      mkdirSync(dirname(join(root, to)), { recursive: true, mode: 0o700 });
      renameSync(join(root, r.path), join(root, to));
      moved.push({ id, title: r.title, path: to });
      // A file the owner put there has no entry, and its id comes from its path: give it one.
      const { folder: _, ...entry } = r;
      changeIndex(dataDir, (list) => (list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? { ...x, path: to } : x)) : [...list, { ...entry, path: to }]));
      dropEmptied(root, dirname(r.path));
    }
    return moved;
  });
}

// The folder a report just left, and those above it, once nothing but Finder's own notes is in them.
// Other empty folders are the owner's.
function dropEmptied(root: string, folder: string): void {
  for (let f = folder; f && f !== '.'; f = dirname(f)) {
    const dir = join(root, f);
    if (readdirSync(dir).some((n) => n !== '.DS_Store')) return;
    rmSync(join(dir, '.DS_Store'), { force: true });
    rmdirSync(dir);
  }
}
