// The owner's desk (src/team/desk.ts): put a report there for them to read as a page. Each report is a
// real file in a folder for what it is, inside the synced desk folder.
//   desk update "<headline>" <update.md | -> [--no-picture "<why>"]
//     (a room's one running page: the update goes on top, short, with a picture; src/team/desk-project.ts)
//   desk add "<title>" <report.md | -> --asked "<the owner's words>" [--from "<your name>"] [--folder "<folder>"] [--update <id>]
//     (a separate document they asked for; your manager needs no --asked. A report on the same topic as one
//     you filed in the last 14 days replaces it; --update names it)
//   desk archive <id>...   (moves reports into Archive/, nothing is deleted)
//   desk list
//   desk where [<absolute folder>]   (show, or set, the synced folder; reports filed so far are copied in)

import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { DATA_DIR, MANAGER_DIR } from '../paths.ts';
import { officeOpens } from '../team/desk-check.ts';
import { isManagerRoom, officeRoom, roomLabel } from '../office/room-here.ts';
import { floorPath, loadSeats } from '../office/seats.ts';
import { archiveReports, MAX_WORDS, updateProject, updateRefused } from '../team/desk-project.ts';
import { deskRoot, fileReport, folderFor, inlinePictures, listDesk, moveDesk } from '../team/desk.ts';

const [cmd, ...rest] = process.argv.slice(2);
const fail = (m: string): never => {
  console.error(m);
  process.exit(1);
};
const usage = 'usage: desk update "<headline>" <update.md | -> [--no-picture "<why>"] | desk add "<title>" <report.md | report.html | -> [--asked "<the owner\'s words>"] [--from "<your name>"] [--folder "<folder>"] [--update <id>] | desk archive <id>... | desk list | desk where [<folder>]';
const opt = (name: string): string | undefined => {
  const at = rest.indexOf(name);
  return at >= 0 ? (rest.splice(at, 2)[1] ?? '') : undefined;
};

const read = (file: string): string => {
  try {
    return readFileSync(file === '-' ? 0 : file, 'utf8');
  } catch (err) {
    return fail(`couldn't read ${file}: ${err instanceof Error ? err.message : err}`);
  }
};
const baseOf = (file: string) => (file === '-' ? process.cwd() : dirname(resolve(file)));
const room = () => {
  const r = officeRoom(realpathSync(process.cwd()), process.env.CLAUDE_CODE_SESSION_ID);
  return r && isManagerRoom(r) ? MANAGER_DIR : r; // your manager's folder and anything in it share one page
};

if (cmd === 'update') {
  const noPicture = opt('--no-picture');
  const person = opt('--from') ?? process.env.CM_DESK_FROM;
  const [headline, file] = rest;
  if (!headline || !file || rest.length > 2) fail(usage);
  if (/\.html?$/i.test(file!)) fail('an update is short Markdown with pictures, not an .html page');
  const here = room();
  if (!here) fail(`${process.cwd()} isn't a room on the floor, or a worktree or clone of one: run it from your room's folder`);
  try {
    const body = inlinePictures(read(file!), baseOf(file!));
    const no = updateRefused(headline!, body, noPicture);
    if (no) fail(`Not on the desk: ${no}.`);
    const label = roomLabel(here!);
    const r = updateProject(DATA_DIR, { room: here!, name: label.name, from: person || label.person || label.name }, headline!, body);
    const why = await officeOpens(r.id);
    if (why) fail(`NOT CONFIRMED ON THE OWNER'S DESK: the update is on "${r.title}" (${r.id}), but Tiny HQ couldn't open the page: ${why}. Don't tell the owner it's there; tell your manager this line.`);
    if (r.replaced) console.log('It replaced your earlier update with the same headline.');
    if (r.archivedUpdates) console.log(`${r.archivedUpdates} of the oldest updates moved to the archive to keep the page light.`);
    console.log(`On the owner's desk: on top of the ${r.title} page (${r.id}), marked unread.`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
} else if (cmd === 'archive') {
  if (!rest.length) fail(usage);
  try {
    for (const m of archiveReports(DATA_DIR, rest)) console.log(`${m.id}  ${m.path}`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
} else if (cmd === 'list') {
  const { root, reports } = listDesk(DATA_DIR);
  console.log(`Desk folder: ${root}`);
  if (!reports.length) console.log('Nothing on the desk.');
  for (const r of reports) console.log(`${r.id}  ${new Date(r.at).toISOString().slice(0, 16).replace('T', ' ')}  ${r.read ? 'read  ' : 'UNREAD'}  ${r.folder || '(top)'} / ${r.title}${r.from ? ` (from ${r.from})` : ''}`);
} else if (cmd === 'where') {
  const to = rest[0];
  if (to) {
    if (!isAbsolute(to)) fail('give the full path of the folder');
    try {
      console.log(`Copied ${moveDesk(DATA_DIR, to)} report(s) into ${to}.`);
    } catch (err) {
      fail(`can't move the desk there: ${err instanceof Error ? err.message : err}`);
    }
  } else console.log(deskRoot(DATA_DIR));
} else if (cmd === 'add') {
  const from = opt('--from') ?? process.env.CM_DESK_FROM ?? 'Manager';
  const folder = opt('--folder');
  const update = opt('--update');
  const asked = opt('--asked');
  const [title, file] = rest;
  if (!title || !file) fail(usage);
  // A room's news goes on its one page; only a document the owner asked for gets its own.
  const here = loadSeats(floorPath(DATA_DIR)) ? room() : undefined;
  if (here && !isManagerRoom(here) && !asked?.trim())
    fail(`Not filed: each project keeps one report on the owner's desk. Put this on top of yours: manager/desk update "<headline: what is new or fixed>" <update.md>, ${MAX_WORDS} words at most, with a screenshot. Only when the owner asked for a separate document: desk add ... --asked "<their words>".`);
  let md = read(file!);
  try {
    // A .html file is a page the room made itself (charts); anything else is Markdown Tiny HQ designs,
    // with the pictures it names (`![caption](shot.png)`) carried inside it.
    const html = /\.html?$/i.test(file!);
    if (!html) md = inlinePictures(md, baseOf(file!));
    const r = fileReport(DATA_DIR, title!, md, from, undefined, undefined, folder, html, update);
    const where = r.path ? `in "${r.path.slice(0, r.path.lastIndexOf('/'))}"` : `(kept in the office until the synced folder is back; it goes in "${folder || folderFor(r.title, r.from)}")`;
    const why = await officeOpens(r.id);
    if (why) fail(`NOT CONFIRMED ON THE OWNER'S DESK: "${r.title}" (${r.id}) was filed ${where}, but Tiny HQ couldn't open it: ${why}. Don't tell the owner it's there; tell your manager this line.`);
    if (r.replaced) console.log(`Updated in place: it replaced your earlier report on the same topic (${r.id}), so the owner has one page, not two.`);
    console.log(`On the owner's desk: "${r.title}" (${r.id}) ${where}. They'll see it marked unread on the floor; tell them in one line that it's there.`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
} else fail(usage);
