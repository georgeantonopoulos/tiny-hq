// The owner's desk: reports they asked for, waiting for them as readable pages, not lost in a
// chat bubble. The manager and rooms file a report with `manager/desk add`; the office shows them
// as a folder tree, newest first, unread ones marked. Reports are Markdown, turned into HTML here:
// everything is escaped first and only a small set of tags is made, so nothing a session writes
// can run in the office page.
//
// Each report is a real file, <root>/<folder>/<title> (<date>).md, grouped by what it is, so the
// reports outlive the office and can sit in a synced folder (iCloud Drive, Dropbox, Google Drive)
// that is backed up online. <root> is named in <dataDir>/desk/where.json ({"root": "/abs/path"},
// set with `desk where`); without it the folders stay inside the office's own data. The tree on
// the page is whatever is on disk: folders the owner makes, renames or fills in Finder show up
// too. The office keeps only who filed each report and whether the owner has read it, in
// <dataDir>/desk/index.json (by id, with the file's path under <root>). Reports filed before
// folders were flat <dataDir>/desk/<id>.md files; `copyFlatReports` copies them into the tree and
// leaves the originals where they were, so nothing is lost and old ids keep opening.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';

export interface Report {
  id: string;
  title: string;
  from: string; // who filed it (the manager, or a room's person); '' for a file the owner put there themselves
  at: number;
  read?: number; // when the owner first opened it
  project?: string; // the room this page is the one running report of (desk-project.ts)
  latest?: string; // that page's newest headline, shown on its tile
  path?: string; // the file under the desk folder, '/'-separated; missing while it's only in the office
}

// What the page gets: a report and the folder it sits in ('' for the top of the desk).
export type DeskEntry = Report & { folder: string };

const ID = /^[a-z0-9]{8,16}$/;
export const oneLine = (s: string, n: number) => s.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

export const deskDir = (dataDir: string) => join(dataDir, 'desk');

// The synced folder the reports live in. Without where.json they stay inside the office's own data.
export function deskRoot(dataDir: string): string {
  try {
    const w = JSON.parse(readFileSync(join(deskDir(dataDir), 'where.json'), 'utf8')) as { root?: unknown };
    if (typeof w.root === 'string' && w.root.startsWith('/')) return w.root;
  } catch {}
  return join(deskDir(dataDir), 'folders');
}

// The desk folder as the page shows it: the synced drive's own name rather than its long path.
export function shortRoot(root: string, home: string): string {
  return root
    .replace(/^.*\/Library\/Mobile Documents\/com~apple~CloudDocs(\/|$)/, 'iCloud Drive$1')
    .replace(/^.*\/Library\/CloudStorage\/GoogleDrive-[^/]+\//, 'Google Drive/')
    .replace(/^.*\/Library\/CloudStorage\/Dropbox[^/]*\//, 'Dropbox/')
    .replace(home, '~');
}

// ---- Which folder a report goes in: what it is ----

const KINDS: [RegExp, string][] = [
  [/\bevening note\b/i, 'Evening notes'],
  [/\bsecurity\b|\bscan\b|vulnerab|\bCVE\b/i, 'Security'],
  [/\bsales\b|revenue|\btax\b|invoice|payment|\bmoney\b|spending|\bbank\b|\bbudget\b|\bVAT\b|\bexpenses?\b/i, 'Money and sales'],
  [/release|changes? since|changelog|what changed|what broke|\bchanges\b|\bupdates?\b|\bv\d+\.\d+/i, 'Releases and changes'],
  [/\boffice\b|\bmanager\b|tidy-up|\busage\b/i, 'Office'],
];

export function folderFor(title: string, from = ''): string {
  for (const [re, folder] of KINDS) if (re.test(title)) return folder;
  if (/^(the )?(manager|office)$/i.test(from)) return 'Office';
  return 'Research and answers';
}

// A folder or file name that is safe on every disk and synced drive: no slashes, no leading dot.
export const safeName = (s: string, n: number) =>
  oneLine(s.normalize('NFC'), n)
    .replace(/[/\\:*?"<>|]+/g, '-')
    .replace(/^[.\s-]+/, '')
    .trim();

const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

// ---- The index: who filed what, and what the owner has read ----

export function loadIndex(dataDir: string): Report[] {
  try {
    const raw = JSON.parse(readFileSync(join(deskDir(dataDir), 'index.json'), 'utf8')) as Report[];
    return (Array.isArray(raw) ? raw : []).filter((r) => r && ID.test(r.id) && typeof r.title === 'string');
  } catch {
    return [];
  }
}

export function saveIndex(dataDir: string, list: Report[]): void {
  const dir = deskDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, `index.json.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(list, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, join(dir, 'index.json'));
}

// One holder at a time, across Tiny HQ and every room's manager/desk. 'update' is held while a page
// is rewritten; 'index' only for the moment the index is changed, so Tiny HQ never waits long.
export function locked<T>(dataDir: string, name: 'update' | 'index', work: () => T): T {
  const lock = join(deskDir(dataDir), `${name}.lock`);
  const died = name === 'index' ? 5_000 : 60_000; // held longer than this: left by a run that died
  mkdirSync(deskDir(dataDir), { recursive: true, mode: 0o700 });
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      try {
        if (Date.now() - statSync(lock).mtimeMs > died) rmSync(lock, { recursive: true, force: true });
      } catch {}
      if (i > 100) throw new Error('another update is being written; try again in a minute');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  try {
    return work();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

// The only way the index is changed: read and written back in one held moment, so what another
// process filed meanwhile is never dropped.
export function changeIndex(dataDir: string, change: (list: Report[]) => Report[]): void {
  locked(dataDir, 'index', () => saveIndex(dataDir, change(loadIndex(dataDir))));
}

// Every folder and Markdown file under the desk folder, '/'-separated. Symlinks and hidden names
// are skipped, so nothing outside the folder can be pulled in. The page shows reports at most
// DEPTH folders down; the unread count and filing use the same limit, so nothing is counted unseen.
const DEPTH = 4;
const shown = (path: string) => path.split('/').length - 1 <= DEPTH;
function scan(root: string, depth = DEPTH): { files: string[]; folders: string[] } {
  const files: string[] = [];
  const folders: string[] = [];
  const walk = (dir: string, rel: string, d: number) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const n of names) {
      if (n.startsWith('.')) continue;
      let st;
      try {
        st = lstatSync(join(dir, n));
      } catch {
        continue;
      }
      const r = (rel ? `${rel}/${n}` : n).normalize('NFC'); // same form as the titles the index keeps
      if (st.isDirectory() && d > 0) {
        folders.push(r);
        walk(join(dir, n), r, d - 1);
      } else if (st.isFile() && REPORT_FILE.test(n)) files.push(r);
    }
  };
  walk(root, '', depth);
  return { files, folders: folders.sort((a, b) => a.localeCompare(b)) };
}

// A report is Markdown (the office designs the page) or a whole .html page a room made itself.
const REPORT_FILE = /\.(md|html?)$/i;
const isHtml = (file: string) => /\.html?$/i.test(file);
// A report kept only in the office: <dataDir>/desk/<id>.md or .html.
export function flatFile(dataDir: string, id: string): string | undefined {
  for (const ext of ['md', 'html']) {
    const f = join(deskDir(dataDir), `${id}.${ext}`);
    if (existsSync(f)) return f;
  }
  return undefined;
}

const idForPath = (path: string) => createHash('sha1').update(path).digest('hex').slice(0, 12);
export const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

// The desk as it is on disk, matched to the index. A report moved to another folder in Finder keeps
// its title and read mark (matched by file name); a file the owner put there themselves is listed under
// its file name. Newest first.
export function listDesk(dataDir: string): { root: string; folders: string[]; reports: DeskEntry[] } {
  const root = deskRoot(dataDir);
  const index = loadIndex(dataDir);
  const { files, folders } = scan(root);
  const onDisk = new Set(files);
  const byPath = new Map(index.filter((r) => r.path).map((r) => [r.path!, r]));
  const out: DeskEntry[] = [];
  const moved = new Map<string, string>(); // id -> its new path
  for (const f of files) {
    let r = byPath.get(f);
    if (!r) {
      // Moved, or its folder renamed, in Finder: the same file name, its old path gone.
      const name = basename(f);
      r = index.find((x) => x.path && basename(x.path) === name && !onDisk.has(x.path));
      if (r) {
        byPath.delete(r.path!);
        r.path = f;
        byPath.set(f, r);
        moved.set(r.id, f);
      }
    }
    if (r) {
      out.push({ ...r, folder: folderOf(f) });
      continue;
    }
    let at = Date.now();
    try {
      at = statSync(join(root, f)).mtimeMs;
    } catch {}
    out.push({ id: idForPath(f), title: basename(f).replace(REPORT_FILE, ''), from: '', at, read: at, path: f, folder: folderOf(f) });
  }
  // Reports still only in the office (the synced folder wasn't there when they were filed).
  for (const r of index) if (!r.path && flatFile(dataDir, r.id)) out.push({ ...r, folder: '' });
  if (moved.size) changeIndex(dataDir, (list) => list.map((x) => (moved.has(x.id) ? { ...x, path: moved.get(x.id) } : x)));
  return { root, folders, reports: out.sort((a, b) => b.at - a.at) };
}

export const listReports = (dataDir: string): DeskEntry[] => listDesk(dataDir).reports;

// Where a new report's file goes: <folder>/<title> (<date>).md (or .html), never over another file.
function placeFor(root: string, folder: string, title: string, at: number, id: string, ext = 'md'): string {
  // A folder given as a disk path (/Volumes/…/Notes, ~/…) means its last name, not that path
  // rebuilt inside the desk (otherwise a report filed several folders down is never shown and stays unread).
  const asked = /^[/~]/.test(folder.trim()) ? (folder.trim().split('/').filter(Boolean).pop() ?? '') : folder;
  const f =
    asked
      .split('/')
      .map((p) => safeName(p, 60))
      .filter(Boolean)
      .slice(0, DEPTH)
      .join('/') || 'Research and answers';
  const name = safeName(title, 100) || 'Report';
  const path = `${f}/${name} (${ymd(at)}).${ext}`;
  return existsSync(join(root, path)) ? `${f}/${name} (${ymd(at)}, ${id}).${ext}` : path;
}

// ---- One document per topic: a document is updated, not filed again as a new version ----

// Old reports live under Archive/ (desk-project.ts); a new one never takes a filed-away one's place.
export const ARCHIVE = 'Archive';
export const archived = (path?: string) => !!path && path.startsWith(`${ARCHIVE}/`);

// What a report is about: its title without version marks ("v3", "(current)", "(links checked)"),
// and only the part before a colon when that part names something on its own (12 letters or more).
// Tiny HQ's own reports (evening notes, "Sent back three times: <job>") share prefixes across
// different things, so for them the whole title counts.
export function topicOf(title: string, from = ''): string {
  const norm = (x: string) =>
    x
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\bv\d+\b/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s:,.\-–—]+|[\s:,.\-–—]+$/g, '');
  const whole = norm(title);
  if (/^Tiny HQ$/i.test(from.trim())) return whole;
  const head = norm(title.split(':')[0] ?? '');
  return head.length >= 12 ? head : whole;
}

// The report a new one replaces: the same sender's report on the same topic from the last 14 days.
export const SAME_TOPIC_DAYS = 14;
export function sameTopic(list: Report[], title: string, from: string, now = Date.now()): Report | undefined {
  const t = topicOf(title, from);
  const who = from.trim().toLowerCase();
  return list
    .filter((r) => !r.project && !archived(r.path) && r.from.trim().toLowerCase() === who && now - r.at < SAME_TOPIC_DAYS * 86_400_000 && topicOf(r.title, r.from) === t)
    .sort((a, b) => b.at - a.at)[0];
}

// The text a report had before it was replaced, kept in Tiny HQ (never on the desk) in case.
function keepOld(dataDir: string, file: string, id: string, now: number): void {
  try {
    const dir = join(deskDir(dataDir), 'replaced');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    renameSync(file, join(dir, `${id}-${now}${file.slice(file.lastIndexOf('.'))}`));
  } catch {}
}

// `html` true: the report is a whole page a room made itself (charts and all), shown sandboxed.
// A report on the same topic as one the same sender filed in the last 14 days (or the one named by
// `replace`) takes that report's place: same id, marked unread again, the old text kept in Tiny HQ.
export function fileReport(dataDir: string, title: string, markdown: string, from: string, now = Date.now(), id = Math.random().toString(36).slice(2, 10).padEnd(8, '0'), folder?: string, html = false, replace?: string): Report & { replaced?: boolean } {
  const ext = html ? 'html' : 'md';
  const t = oneLine(title, 140);
  if (!t) throw new Error('a report needs a title');
  if (!markdown.trim()) throw new Error('the report is empty');
  if (markdown.replace(PICTURE_DATA, '').length > 400_000) throw new Error('the report is too long (400 KB of text at most)');
  if (markdown.length > 15_000_000) throw new Error('the pictures are too big (15 MB at most in one report)');
  const who = oneLine(from, 60) || 'the office';
  const root = deskRoot(dataDir);
  const index = loadIndex(dataDir);
  const old = replace ? index.find((x) => x.id === replace) : sameTopic(index, t, who, now);
  if (replace && !old) throw new Error(`no report ${replace} on the desk to update`);
  if (old?.project) throw new Error(`${old.id} is a project's running page: add to it with desk update, which keeps what is there`);
  if (old) {
    id = old.id;
    if (old.path) keepOld(dataDir, join(root, old.path), id, now);
    const flat = flatFile(dataDir, id);
    if (flat) keepOld(dataDir, flat, id, now);
  }
  const r: Report & { replaced?: boolean } = { id, title: t, from: who, at: now, ...(old ? { replaced: true } : {}) };
  try {
    if (!existsSync(dirname(root))) throw new Error('the synced drive is not there');
    const keepFolder = old?.path && !archived(old.path) ? folderOf(old.path) : undefined;
    const path = placeFor(root, folder?.trim() || keepFolder || folderFor(t, who), t, now, id, ext);
    mkdirSync(dirname(join(root, path)), { recursive: true, mode: 0o700 });
    writeFileSync(join(root, path), markdown, { mode: 0o600 });
    r.path = path;
  } catch {
    // The synced drive isn't there (not running, or unplugged): keep it in the office; copyFlatReports moves it over later.
    mkdirSync(deskDir(dataDir), { recursive: true, mode: 0o700 });
    writeFileSync(join(deskDir(dataDir), `${id}.${ext}`), markdown, { mode: 0o600 });
  }
  const { replaced: _, ...entry } = r;
  changeIndex(dataDir, (list) => [entry, ...list.filter((x) => x.id !== id)].slice(0, 2000));
  return r;
}

// Reports that are only in the office (filed before the folders, or while the drive was away)
// copied into the tree, each into the folder for what it is. The originals stay where they were.
// Returns how many were copied.
export function copyFlatReports(dataDir: string): number {
  const root = deskRoot(dataDir);
  if (!existsSync(dirname(root))) return 0; // the synced drive isn't there: try again later
  const copied = new Map<string, string>();
  for (const r of loadIndex(dataDir)) {
    if (r.path) continue;
    const src = flatFile(dataDir, r.id);
    if (!src) continue;
    try {
      const path = placeFor(root, folderFor(r.title, r.from), r.title, r.at, r.id, isHtml(src) ? 'html' : 'md');
      mkdirSync(dirname(join(root, path)), { recursive: true, mode: 0o700 });
      copyFileSync(src, join(root, path));
      copied.set(r.id, path);
    } catch {}
  }
  if (copied.size) changeIndex(dataDir, (list) => list.map((x) => (copied.has(x.id) && !x.path ? { ...x, path: copied.get(x.id) } : x)));
  return copied.size;
}

// Points the desk at a new folder and copies the reports already filed in the old one across,
// at the same place in the tree, so none drop off the page. The old files stay where they were.
// Refuses a folder whose parent isn't there (a synced drive that isn't mounted, a typo).
export function moveDesk(dataDir: string, to: string): number {
  if (!existsSync(dirname(to))) throw new Error(`${dirname(to)} isn't there`);
  const from = deskRoot(dataDir);
  mkdirSync(deskDir(dataDir), { recursive: true, mode: 0o700 });
  writeFileSync(join(deskDir(dataDir), 'where.json'), JSON.stringify({ root: to }, null, 2) + '\n', { mode: 0o600 });
  let n = 0;
  if (from !== to) {
    for (const r of loadIndex(dataDir)) {
      if (!r.path) continue;
      const src = join(from, r.path);
      const dst = join(to, r.path);
      try {
        if (!lstatSync(src).isFile() || existsSync(dst)) continue;
        mkdirSync(dirname(dst), { recursive: true, mode: 0o700 });
        copyFileSync(src, dst);
        n++;
      } catch {}
    }
    copyEarlierUpdates(from, to);
  }
  return n + copyFlatReports(dataDir);
}

// A project page's older updates roll into Archive/<page>/ files that the index doesn't list: a desk
// that moves takes them along.
function copyEarlierUpdates(from: string, to: string): void {
  let names: string[] = [];
  try {
    names = readdirSync(join(from, ARCHIVE));
  } catch {
    return; // nothing archived yet
  }
  for (const name of names) {
    try {
      for (const file of readdirSync(join(from, ARCHIVE, name))) {
        if (!file.startsWith(`${name}, earlier updates (`)) continue;
        const src = join(from, ARCHIVE, name, file);
        const dst = join(to, ARCHIVE, name, file);
        if (!lstatSync(src).isFile() || existsSync(dst)) continue;
        mkdirSync(dirname(dst), { recursive: true, mode: 0o700 });
        copyFileSync(src, dst);
      }
    } catch {
      // not a folder, or unreadable: the rest still move
    }
  }
}

// The file behind a report, only if it really is inside the desk folder (no symlinks out of it).
function fileOf(dataDir: string, r: Report): string | undefined {
  try {
    if (!r.path) {
      return flatFile(dataDir, r.id);
    }
    const root = deskRoot(dataDir);
    const full = join(root, r.path);
    if (lstatSync(full).isSymbolicLink()) return undefined;
    const real = realpathSync(full);
    return real.startsWith(realpathSync(root) + sep) ? real : undefined;
  } catch {
    return undefined;
  }
}

// One report as a page, marked read the first time the owner opens it.
// `mark` false only looks (desk add checking the office can open what it filed): the owner's unread stays.
export function openReport(dataDir: string, id: string, now = Date.now(), mark = true): (DeskEntry & { html: string }) | undefined {
  if (!ID.test(id)) return undefined;
  const r = listDesk(dataDir).reports.find((x) => x.id === id);
  if (!r) return undefined;
  const file = fileOf(dataDir, r);
  if (!file) return undefined;
  const index = loadIndex(dataDir);
  if (mark && index.some((x) => x.id === id && !x.read)) changeIndex(dataDir, (list) => list.map((x) => (x.id === id ? { ...x, read: now } : x)));
  const html = isHtml(file) ? '<p>This report is its own page: open it from the desk, it opens in a new tab.</p>' : renderMarkdown(readFileSync(file, 'utf8'));
  return { ...r, read: r.read ?? (mark ? now : undefined), html };
}

// One report as a whole page for its own browser tab, so a report reads as a finished document
// rather than a panel inside the office. Markdown goes into the office's one designed template,
// so a room writes short Markdown and pays nothing for the looks. A room's own .html page comes back
// as it is, with `sandboxed` set: the office serves it in a sandbox with no way to reach the office
// or the internet. Marks the report read.
export function reportPage(dataDir: string, id: string, now = Date.now(), mark = true): { html: string; sandboxed: boolean } | undefined {
  const r = openReport(dataDir, id, now, mark);
  if (!r) return undefined;
  const file = fileOf(dataDir, r);
  if (!file) return undefined;
  if (isHtml(file)) return { html: readFileSync(file, 'utf8'), sandboxed: true };
  return { html: thumbnails(pageFor(r, renderMarkdown(readFileSync(file, 'utf8')))), sandboxed: false };
}

// ---- A signed link to one report, so a plain new tab can open it (no token in a header) ----

const LINK_MS = 12 * 3_600_000;
const sign = (secret: string, id: string, exp: number) => createHmac('sha256', secret).update(`desk:${id}:${exp}`).digest('hex').slice(0, 32);
export const reportLink = (secret: string, id: string, now = Date.now()) => {
  const e = now + LINK_MS;
  return `/desk/${id}?e=${e}&k=${sign(secret, id, e)}`;
};
export function linkValid(secret: string, id: string, e: string | null, k: string | null, now = Date.now()): boolean {
  const exp = Number(e);
  if (!ID.test(id) || !Number.isFinite(exp) || exp < now || exp > now + LINK_MS || !k || !/^[0-9a-f]{32}$/.test(k)) return false;
  return timingSafeEqual(Buffer.from(k), Buffer.from(sign(secret, id, exp)));
}

// Tiny HQ's one report template, laid out like a magazine page (reports should be fun
// to read, not admin docs): a big serif headline, the opening paragraph as a lede, pictures
// wide with their captions, key numbers as big stat cards, each folder its own colour. Light and
// dark, readable on the phone, prints cleanly. Nothing loads from outside: only its own styles and
// pictures carried in the report.
const ACCENTS = [
  ['#c2410c', '#fb923c'], // ember
  ['#0f766e', '#2dd4bf'], // teal
  ['#4338ca', '#a5b4fc'], // indigo
  ['#be185d', '#f472b6'], // magenta
  ['#a16207', '#facc15'], // amber
  ['#1d4ed8', '#60a5fa'], // blue
  ['#15803d', '#4ade80'], // green
];
export function accentFor(folder: string): [string, string] {
  let h = 0;
  for (const c of folder.split('/')[0] ?? '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ACCENTS[h % ACCENTS.length] as [string, string];
}

function pageFor(r: DeskEntry, body: string): string {
  const when = new Date(r.at).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const [light, dark] = accentFor(r.folder || r.from || 'desk');
  // The opening paragraph reads as the lede; a picture before the first section is the hero.
  let html = body.replace(/^((?:(?!<p>)[\s\S])*?)<p>/, (m, pre: string) => (/<h2|<table|<ul|<ol/.test(pre) ? m : `${pre}<p class="lede">`));
  const firstFig = html.indexOf('<figure');
  const firstH2 = html.indexOf('<h2');
  if (firstFig >= 0 && (firstH2 < 0 || firstFig < firstH2)) html = html.slice(0, firstFig) + '<figure class="hero"' + html.slice(firstFig + 7);
  const kicker = r.folder ? esc(r.folder.split('/').pop()!) : 'Your desk';
  const byline = [r.from ? `By ${esc(r.from)}` : '', esc(when)].filter(Boolean).join('<span class="dot">·</span>');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="referrer" content="no-referrer"><title>${esc(r.title)}</title><style>:root{--accent:${light};--accent-d:${dark}}${PAGE_CSS}</style></head><body><main><header><p class="kicker"><span>${kicker}</span></p><h1 class="title">${esc(r.title)}</h1><p class="byline">${byline}</p></header><article>${html}</article><footer>Your desk</footer></main></body></html>`;
}

// On screen each picture is a thumbnail; a click opens it over the whole page, and another click, Esc
// or the phone's back gesture shuts it. The page may run no scripts, so the browser's own popover does
// it, and the thumbnail is that popover while shut: each picture is in the page once. The PDF keeps its
// pictures full size.
export function thumbnails(page: string): string {
  let n = 0;
  return page
    .replace(/<figure(?: class="hero")?><img /g, () => `<figure class="shot"><div class="slot"><div class="zoom" popover id="pic${++n}"><button type="button" popovertarget="pic${n}" title="Enlarge or shrink"><img `)
    .replace(/ loading="lazy">(?:<figcaption>([\s\S]*?)<\/figcaption>)?<\/figure>/g, (_, cap?: string) => ` loading="lazy"></button>${cap ? `<p class="cap">${cap}</p>` : ''}</div></div>${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>`);
}

const PAGE_CSS = `
:root{--bg:#f7f3ea;--paper:#fffdf7;--ink:#1b1d21;--soft:#5f646c;--line:#e6dfd0;--code:#efe9dc;--a:var(--accent);--wash:color-mix(in srgb,var(--a) 10%,var(--paper));color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#121317;--paper:#1a1c21;--ink:#ecebe7;--soft:#a0a4ab;--line:#2c2f36;--code:#24272d;--a:var(--accent-d);color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:1060px;margin:0 auto;padding:max(40px,env(safe-area-inset-top)) 24px 72px}
header{max-width:760px;margin:0 auto 8px;padding:24px 0 30px}
.kicker{margin:0 0 18px}
.kicker span{display:inline-block;background:var(--a);color:#fff;font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;padding:6px 12px;border-radius:999px}
@media (prefers-color-scheme:dark){.kicker span{color:#111}}
h1.title{margin:0;font-family:ui-serif,"New York","Iowan Old Style",Georgia,serif;font-weight:700;font-size:clamp(34px,6vw,58px);line-height:1.06;letter-spacing:-.02em}
.byline{margin:18px 0 0;color:var(--soft);font-size:14.5px}
.byline .dot{margin:0 8px;color:var(--a)}
article{overflow-wrap:anywhere}
article>*{max-width:760px;margin-left:auto;margin-right:auto}
article>h1:first-child{display:none}
.lede{font-size:clamp(19px,2.4vw,23px);line-height:1.5;color:var(--ink);margin-top:6px;margin-bottom:28px}
.lede::first-letter{float:left;font-family:ui-serif,"New York",Georgia,serif;font-size:3.3em;line-height:.85;padding:6px 10px 0 0;color:var(--a);font-weight:700}
h1,h2,h3,h4{line-height:1.2}
article h1,article h2{font-family:ui-serif,"New York","Iowan Old Style",Georgia,serif;font-weight:700;letter-spacing:-.01em}
article h1{font-size:32px;margin:48px auto 12px}
article h2{font-size:clamp(25px,3.4vw,32px);margin:56px auto 14px}
article h2::before{content:"";display:block;width:44px;height:5px;border-radius:3px;background:var(--a);margin-bottom:16px}
article h3{font-size:19px;margin:30px auto 8px;color:var(--a)}
article h4{font-size:13px;margin:24px auto 6px;color:var(--soft);text-transform:uppercase;letter-spacing:.1em}
p,ul,ol{margin-top:14px;margin-bottom:14px}
ul,ol{padding-left:1.3em}
li{margin:6px 0}
li::marker{color:var(--a)}
strong{font-weight:680}
a{color:var(--a);text-underline-offset:3px}
hr{border:0;height:1px;background:var(--line);margin:44px auto}
code{font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--code);padding:1px 6px;border-radius:6px}
pre{background:var(--code);padding:16px 18px;border-radius:12px;overflow-x:auto}
pre code{padding:0;background:none}
blockquote{margin:30px auto;padding:6px 0 6px 22px;border-left:5px solid var(--a);font-family:ui-serif,"New York",Georgia,serif;font-size:clamp(20px,2.6vw,25px);line-height:1.4}
figure{margin:40px auto}
article>figure{max-width:1010px}
figure img{display:block;width:100%;height:auto;border-radius:16px;background:var(--code);box-shadow:0 1px 2px rgba(0,0,0,.08),0 12px 40px -12px rgba(0,0,0,.28)}
figcaption{max-width:760px;margin:14px auto 0;padding-left:14px;border-left:3px solid var(--a);color:var(--soft);font-size:15px;line-height:1.5}
figcaption b{color:var(--ink)}
figure.hero{margin-top:8px;max-width:1060px}
.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:22px;max-width:1010px;margin:40px auto}
.gallery figure{margin:0}
.gallery figcaption{margin-left:0}
.missing{max-width:760px;padding:14px 18px;border:2px dashed var(--line);border-radius:14px;color:var(--soft);font-size:14.5px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;max-width:1010px;margin:34px auto}
.stat{background:var(--paper);border:1px solid var(--line);border-top:5px solid var(--a);border-radius:14px;padding:18px 20px}
.stat .sv{font-family:ui-serif,"New York",Georgia,serif;font-size:clamp(30px,4vw,42px);font-weight:700;line-height:1.05;color:var(--a);font-variant-numeric:tabular-nums}
.stat .sl{margin-top:8px;font-size:14px;color:var(--soft);line-height:1.35}
.table{overflow-x:auto;margin:26px auto;border-radius:14px;background:var(--paper);border:1px solid var(--line)}
table{border-collapse:collapse;width:100%;font-size:15px}
th{text-align:left;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--soft);font-weight:700;border-bottom:2px solid var(--a)}
th,td{padding:11px 16px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:break-word}
tr:last-child td{border-bottom:0}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
td.num{font-weight:650}
.bars{margin:26px auto;display:grid;gap:10px}
.bar{display:grid;grid-template-columns:minmax(80px,32%) 1fr auto;gap:12px;align-items:center;font-size:15px}
.bar .track{height:16px;background:var(--code);border-radius:8px;overflow:hidden}
.bar .fill{display:block;height:100%;background:var(--a);border-radius:8px}
.bar .val{font-variant-numeric:tabular-nums;font-weight:650;min-width:3ch;text-align:right}
.tiles{display:grid;gap:12px;margin:26px auto}
.tile{display:flex;gap:16px;align-items:center;padding:18px 20px;border-radius:16px;border:1px solid var(--line);background:var(--wash)}
.tile:nth-child(2){background:color-mix(in srgb,#3b82f6 14%,var(--paper))}
.tile:nth-child(3){background:color-mix(in srgb,#f97316 14%,var(--paper))}
.tile .ti{font-size:34px;line-height:1}
.tile .tl{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--soft);font-weight:700}
.tile .tt{font-size:18px;font-weight:600;line-height:1.35}
figure.shot{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:flex-start;max-width:760px;margin:22px auto}
.shot .slot{flex:0 0 min(100%,300px);aspect-ratio:16/10}
.shot figcaption{flex:1 1 220px;max-width:none;margin:0;font-size:14.5px}
.gallery:has(.shot){grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:18px;max-width:760px;margin:22px auto}
.gallery .shot{display:block;margin:0}
.gallery .shot figcaption{margin-top:10px}
.zoom{display:block;position:static;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:none;color:inherit;overflow:visible}
.zoom button{display:block;width:100%;height:100%;margin:0;padding:0;border:0;background:none;border-radius:10px;cursor:zoom-in}
.zoom button:focus-visible{outline:3px solid var(--a);outline-offset:3px}
.zoom img{width:100%;height:100%;object-fit:cover;object-position:top;border-radius:10px;border:1px solid var(--line);box-shadow:0 6px 18px -10px rgba(0,0,0,.35)}
.zoom .cap{display:none}
.zoom:popover-open{display:flex;flex-direction:column;position:fixed;inset:0;width:100%;height:100%;background:#0d0e11;color:#ecebe7;overflow:auto;overscroll-behavior:contain}
.zoom:popover-open button{flex:1 0 auto;height:auto;border-radius:0;cursor:zoom-out}
.zoom:popover-open button:focus-visible{outline-offset:-3px}
.zoom:popover-open button::after{content:"×";position:fixed;top:12px;right:12px;width:44px;height:44px;border-radius:50%;background:rgba(0,0,0,.65);color:#fff;font:28px/42px system-ui;text-align:center}
.zoom:popover-open img{width:auto;height:auto;min-width:min(100%,640px);max-width:100%;margin:0 auto;border:0;border-radius:0;background:none;box-shadow:none}
.zoom:popover-open .cap{display:block;margin:0;padding:12px 20px max(14px,env(safe-area-inset-bottom));text-align:center;font-size:15px;line-height:1.45}
.zoom .cap a{color:inherit}
.zoom .cap code{color:inherit;background:rgba(255,255,255,.16)}
details{margin:28px auto;border:1px solid var(--line);border-radius:14px;padding:4px 18px;background:var(--paper)}
summary{cursor:pointer;padding:12px 0;font-weight:650;color:var(--a)}
footer{max-width:760px;margin:72px auto 0;padding-top:18px;border-top:1px solid var(--line);color:var(--soft);font-size:12px;letter-spacing:.14em;text-transform:uppercase}
@media (max-width:600px){body{font-size:16.5px}main{padding:18px 16px 48px}header{padding:10px 0 18px}figure img{border-radius:12px}figure{margin:28px auto}.stats{grid-template-columns:1fr 1fr;gap:10px}.stat{padding:14px}.bar{grid-template-columns:1fr auto}.bar .track{grid-column:1/-1;order:3}.gallery:has(.shot){grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:14px}}
@media print{figure.shot{display:block}.shot .slot{aspect-ratio:auto}.zoom,.zoom button,.zoom img{height:auto}}
@media print{body{background:#fff}main{max-width:none;padding:0}figure img{box-shadow:none}}
`;

// Asked on every status poll, so it reads the index and checks only the unread files, rather than
// walking the whole synced folder. A file the owner put there themselves is never unread.
export function unreadCount(dataDir: string): number {
  const root = deskRoot(dataDir);
  return loadIndex(dataDir).filter((r) => !r.read && (r.path ? shown(r.path) && existsSync(join(root, r.path)) : flatFile(dataDir, r.id))).length;
}

// ---- Pictures in a Markdown report (reports fun to read, not admin docs) ----

// A picture already in the report: a data URI of an image, nothing else.
const PICTURE_DATA = /data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+/g;
const PICTURE_LINE = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/;

// `desk add` puts each picture a report names (`![caption](shot.png)`, a path from the report's own
// folder, absolute or ~/) into the report itself, made a sensible size, so the page needs nothing
// from outside and the file on Drive is whole. A picture that isn't there stops the filing: the room
// fixes the path rather than the owner getting a page with a hole in it.
export function inlinePictures(md: string, baseDir: string): string {
  const missing: string[] = [];
  // Spaces and one pair of brackets are fine: "Screenshot 2026-12-25 at 18.00.00 (2).png".
  const out = md.replace(/!\[([^\]]*)\]\(([^()\n]+(?:\([^()\n]*\)[^()\n]*)*)\)/g, (m, cap: string, raw: string) => {
    const src = raw.trim().replace(/^<(.*)>$/, '$1').replace(/\s+"[^"]*"$/, '');
    if (/^(data:|https?:)/i.test(src)) return m;
    const path = src.startsWith('~/') ? join(process.env.HOME ?? '', src.slice(2)) : isAbsolute(src) ? src : resolve(baseDir, src);
    if (!existsSync(path) || !statSync(path).isFile()) {
      missing.push(src);
      return m;
    }
    return `![${cap}](${pictureData(path)})`;
  });
  if (missing.length) throw new Error(`picture${missing.length === 1 ? '' : 's'} not found: ${missing.join(', ')} (paths are from the report's own folder)`);
  return out;
}

// One picture as a data URI: small PNGs and GIFs as they are, anything else made a JPEG at most
// 1800 px on its long side (sips, on every Mac).
function pictureData(path: string): string {
  const ext = extname(path).toLowerCase();
  const size = statSync(path).size;
  if ((ext === '.png' || ext === '.gif') && size < 700_000) return `data:image/${ext.slice(1)};base64,${readFileSync(path).toString('base64')}`;
  const out = join(tmpdir(), `desk-pic-${process.pid}-${Math.random().toString(36).slice(2)}.jpg`);
  try {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82', '-Z', '1800', path, '--out', out], { stdio: 'ignore' });
    return `data:image/jpeg;base64,${readFileSync(out).toString('base64')}`;
  } catch {
    if (['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) return `data:image/${ext === '.jpg' ? 'jpeg' : ext.slice(1)};base64,${readFileSync(path).toString('base64')}`;
    throw new Error(`could not read the picture ${basename(path)}`);
  } finally {
    rmSync(out, { force: true });
  }
}

// ---- Markdown to HTML: headings, paragraphs, lists, tables, quotes, code, bold, italics, links ----

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function inline(text: string): string {
  const codes: string[] = [];
  let s = esc(text).replace(/`([^`]+)`/g, (_, c: string) => `\u0000${codes.push(`<code>${c}</code>`) - 1}\u0000`);
  // Links: http(s) and mailto only, opened in a new tab.
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label: string, url: string) => (/^(https?:|mailto:)/i.test(url) ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>` : m));
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre: string, url: string) => `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]!);
}

// A table cell that is just a number, an amount or a percentage (bold or not).
const NUMBER = /^\**[-+−]?[£$€]?\s?\d[\d,]*(\.\d+)?\s?(%|[kKmM]|£|€)?\**$/;
const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function renderMarkdown(md: string): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (/^```bars\s*$/.test(l)) {
      // A bar chart from plain lines "Label: 1,200" (a room gets a chart for a few words of Markdown).
      const items: { label: string; text: string; n: number }[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]!); i++) {
        const m = /^\s*(.+?)\s*[:|]\s*(.+?)\s*$/.exec(lines[i]!);
        const n = m && /\d/.test(m[2]!) ? Number(m[2]!.replace(/[^\d.-]/g, '')) : NaN;
        if (m && Number.isFinite(n)) items.push({ label: m[1]!, text: m[2]!, n: Math.abs(n) });
      }
      i++;
      const max = Math.max(...items.map((x) => x.n), 0) || 1;
      out.push(`<div class="bars">${items.map((x) => `<div class="bar"><span>${inline(x.label)}</span><span class="track"><span class="fill" style="width:${Math.max(1, Math.round((x.n / max) * 100))}%"></span></span><span class="val">${esc(x.text)}</span></div>`).join('')}</div>`);
      continue;
    }
    if (/^```tiles\s*$/.test(l)) {
      // Big coloured tiles from lines "emoji | label | text": the evening note's top three.
      const tiles: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]!); i++) {
        const [icon, label, ...text] = lines[i]!.split('|').map((c) => c.trim());
        if (label) tiles.push(`<div class="tile"><span class="ti">${esc(icon ?? '')}</span><div><div class="tl">${inline(label)}</div><div class="tt">${inline(text.join(' | '))}</div></div></div>`);
      }
      i++;
      out.push(`<div class="tiles">${tiles.join('')}</div>`);
      continue;
    }
    if (/^```stats\s*$/.test(l)) {
      // Big number cards from lines "value | what it is": the figures that matter, at a glance.
      const stats: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]!); i++) {
        const [value, ...label] = lines[i]!.split('|').map((c) => c.trim());
        if (value) stats.push(`<div class="stat"><div class="sv">${inline(value)}</div><div class="sl">${inline(label.join(' | '))}</div></div>`);
      }
      i++;
      out.push(`<div class="stats">${stats.join('')}</div>`);
      continue;
    }
    if (PICTURE_LINE.test(l)) {
      // Pictures, each with its caption (the text in the brackets); side by side when they come together.
      const figs: string[] = [];
      for (; i < lines.length && PICTURE_LINE.test(lines[i]!); i++) {
        const m = PICTURE_LINE.exec(lines[i]!);
        if (!m) continue;
        const [, cap, src] = m;
        const ok = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(src!);
        figs.push(ok ? `<figure><img src="${src}" alt="${esc(cap!)}" loading="lazy">${cap!.trim() ? `<figcaption>${inline(cap!)}</figcaption>` : ''}</figure>` : `<p class="missing">🖼 Picture not attached: ${esc(cap || src!)}</p>`);
      }
      out.push(figs.length > 1 ? `<div class="gallery">${figs.join('')}</div>` : figs[0]!);
      continue;
    }
    const fold = /^```fold\s+(.*)$/.exec(l);
    if (fold) {
      // A section folded shut: click to open.
      const body: string[] = [];
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i]!); i++) body.push(lines[i]!);
      i++;
      out.push(`<details><summary>${inline(fold[1]!)}</summary>${renderMarkdown(body.join('\n'))}</details>`);
      continue;
    }
    if (/^```/.test(l)) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]!); i++) body.push(lines[i]!);
      i++;
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) {
      out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`);
      i++;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) {
      out.push('<hr>');
      i++;
      continue;
    }
    if (isRow(l) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]!) && lines[i + 1]!.includes('-')) {
      const head = cells(l);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && isRow(lines[i]!); i++) rows.push(cells(lines[i]!));
      // A column of numbers lines up on the right, so amounts read at a glance.
      const numCol = head.map((_, c) => rows.some((r) => r[c]) && rows.every((r) => !r[c] || NUMBER.test(r[c]!)));
      const cls = (c: number) => (numCol[c] ? ' class="num"' : '');
      out.push(`<div class="table"><table><thead><tr>${head.map((c, n) => `<th${cls(n)}>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, n) => `<td${cls(n)}>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d/.test(l);
      const items: string[] = [];
      for (; i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i]!); i++) items.push(`<li>${inline(lines[i]!.replace(/^\s*([-*+]|\d+[.)])\s+/, ''))}</li>`);
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^>\s?/.test(l)) {
      const q: string[] = [];
      for (; i < lines.length && /^>\s?/.test(lines[i]!); i++) q.push(lines[i]!.replace(/^>\s?/, ''));
      out.push(`<blockquote>${inline(q.join(' '))}</blockquote>`);
      continue;
    }
    if (!l.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|```|>|\s*([-*+]|\d+[.)])\s+)/.test(lines[i]!) && !PICTURE_LINE.test(lines[i]!) && !isRow(lines[i]!); i++) para.push(lines[i]!);
    if (!para.length) para.push(lines[i++]!); // a stray table row: show it as text
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('\n');
}

// ---- Download a report as a file, on whatever device you are on ----
// `md` gives the report's own source: its Markdown, pictures carried inside it, or a room's own
// .html page as it is. `pdf` is the page as you see it, printed by the Mac's Chrome with no network,
// kept by content so a second download is instant. Either goes to whatever device asked.
export type Download = { body: Buffer; type: string; name: string };

export const downloadName = (title: string, ext: string) =>
  `${title.replace(/[\\/:*?"<>|\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'report'}.${ext}`;

export function reportSource(dataDir: string, id: string): Download | undefined {
  const r = openReport(dataDir, id, Date.now(), false);
  const file = r && fileOf(dataDir, r);
  if (!r || !file) return undefined;
  const html = isHtml(file);
  return { body: readFileSync(file), type: html ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8', name: downloadName(r.title, html ? 'html' : 'md') };
}

export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// HTML in, PDF out, through headless Chrome cut off from the network. Undefined on any failure.
export function chromePdf(html: string, chrome = CHROME, timeoutMs = 60_000): Promise<Buffer | undefined> {
  return new Promise((done) => {
    if (!existsSync(chrome)) return done(undefined);
    const work = mkdtempSync(join(tmpdir(), 'desk-pdf-'));
    const page = join(work, 'page.html');
    const out = join(work, 'page.pdf');
    writeFileSync(page, html);
    const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', `--user-data-dir=${join(work, 'profile')}`, '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=127.0.0.1:9', '--virtual-time-budget=4000', '--no-pdf-header-footer', `--print-to-pdf=${out}`, pathToFileURL(page).href];
    execFile(chrome, args, { timeout: timeoutMs }, () => {
      let pdf: Buffer | undefined;
      try {
        pdf = readFileSync(out);
        if (pdf.subarray(0, 5).toString() !== '%PDF-') pdf = undefined;
      } catch {
        pdf = undefined;
      }
      rmSync(work, { recursive: true, force: true });
      done(pdf);
    });
  });
}

export async function reportPdf(dataDir: string, id: string, render: (html: string) => Promise<Buffer | undefined> = (h) => chromePdf(h)): Promise<Download | undefined> {
  const r = openReport(dataDir, id, Date.now(), false);
  const file = r && fileOf(dataDir, r);
  if (!r || !file) return undefined;
  const html = isHtml(file) ? readFileSync(file, 'utf8') : pageFor(r, renderMarkdown(readFileSync(file, 'utf8')));
  const cache = join(deskDir(dataDir), '.pdf');
  const kept = join(cache, `${createHash('sha256').update(html).digest('hex').slice(0, 32)}.pdf`);
  let body: Buffer | undefined = existsSync(kept) ? readFileSync(kept) : undefined;
  if (!body) {
    body = await render(html);
    if (!body) return undefined;
    mkdirSync(cache, { recursive: true });
    writeFileSync(kept, body);
  }
  return { body, type: 'application/pdf', name: downloadName(r.title, 'pdf') };
}
