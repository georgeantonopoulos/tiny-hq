// One running report per project on the owner's desk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARCHIVE, deskRoot, fileReport, inlinePictures, listDesk, loadIndex, saveIndex } from '../src/team/desk.ts';
import { archiveReports, MAX_PAGE, MAX_UPDATES, splitUpdates, updateProject, updateRefused } from '../src/team/desk-project.ts';
import { type DeskReport, deskOrder, deskTree } from '../web/app/desk.ts';

const PIC = '![The kiln](data:image/png;base64,iVBORw0KGgo=)';
const grove = { room: '/r/Webshop', name: 'Webshop', from: 'Nova' };
const desk = () => {
  const d = mkdtempSync(join(tmpdir(), 'desk-project-'));
  mkdirSync(join(d, 'desk')); // the synced drive is there
  return d;
};
const T = Date.UTC(2026, 11, 25, 12);

test('each update goes on top of the one page, which keeps its id and turns unread', () => {
  const d = desk();
  const a = updateProject(d, grove, 'A kiln', `${PIC}\n\nIt melts sand.`, T);
  const file = join(deskRoot(d), 'Webshop.md');
  saveIndex(d, loadIndex(d).map((r) => ({ ...r, read: T + 1 })));
  const b = updateProject(d, grove, 'Ropes hold', '# Now\nthey do', T + 60_000);
  assert.equal(b.id, a.id);
  const md = readFileSync(file, 'utf8');
  assert.ok(md.indexOf('## Ropes hold') < md.indexOf('## A kiln'));
  assert.match(md, /### Now/, "an update's own headings sit under its headline");
  assert.equal(splitUpdates(md).length, 2);
  const [r, ...more] = listDesk(d).reports;
  assert.equal(more.length, 0);
  assert.equal(r!.read, undefined);
  assert.equal(r!.latest, 'Ropes hold');
  assert.equal(r!.folder, '');
});

test('the same headline again replaces that update and keeps the old words', () => {
  const d = desk();
  updateProject(d, grove, 'A kiln', 'first', T);
  updateProject(d, grove, 'Ropes hold', 'x', T + 1);
  assert.equal(updateProject(d, grove, 'a KILN', 'second', T + 2).replaced, true);
  const parts = splitUpdates(readFileSync(join(deskRoot(d), 'Webshop.md'), 'utf8'));
  assert.equal(parts.length, 2);
  assert.match(parts[0]!, /second/);
  assert.equal(readdirSync(join(d, 'desk', 'replaced')).length, 1);
});

test('the oldest updates move to the archive, none lost', () => {
  const d = desk();
  for (let i = 0; i < MAX_UPDATES + 3; i++) updateProject(d, grove, `Update ${i}`, `body ${i}.`, T + i);
  const root = deskRoot(d);
  assert.equal(splitUpdates(readFileSync(join(root, 'Webshop.md'), 'utf8')).length, MAX_UPDATES);
  const old = readFileSync(join(root, 'Archive', 'Webshop', 'Webshop, earlier updates (2026-12).md'), 'utf8');
  assert.deepEqual(splitUpdates(old).map((u) => u.split('\n')[0]), ['## Update 2', '## Update 1', '## Update 0']);
});

test('a page the owner moved is followed, and an old page with its own headings stays whole', () => {
  const d = desk();
  const a = updateProject(d, grove, 'The story so far', 'Intro\n\n## Section\n\ntext', T);
  mkdirSync(join(deskRoot(d), 'Games'));
  renameSync(join(deskRoot(d), 'Webshop.md'), join(deskRoot(d), 'Games', 'Webshop.md'));
  const b = updateProject(d, grove, 'New', 'x', T + 1);
  assert.equal(b.id, a.id);
  assert.equal(b.path, 'Games/Webshop.md');
  assert.equal(splitUpdates(readFileSync(join(deskRoot(d), b.path!), 'utf8')).length, 2);
});

test('two projects of the same name keep two pages', () => {
  const d = desk();
  const a = updateProject(d, grove, 'A', 'x', T);
  const b = updateProject(d, { ...grove, room: '/old/Webshop' }, 'B', 'x', T);
  assert.notEqual(a.path, b.path);
});

test('an update is refused when it is long, or has no picture and no reason', () => {
  assert.equal(updateRefused('A kiln', `${PIC}\n\nIt melts sand.`), undefined);
  assert.match(updateRefused('A kiln', 'words only')!, /no picture/);
  assert.equal(updateRefused('A kiln', 'words only', 'a speed-up, nothing to see'), undefined);
  assert.match(updateRefused('A kiln', `${PIC}\n\n${'word '.repeat(150)}`)!, /120 at most/);
  assert.match(updateRefused(' ', PIC)!, /headline/);
});

test('a filed report never replaces a running page', () => {
  const d = desk();
  const p = updateProject(d, { ...grove, name: 'Webshop kiln progress' }, 'A', 'x', T);
  assert.notEqual(fileReport(d, 'Webshop kiln progress', 'y', 'Nova', T + 1).id, p.id);
  assert.throws(() => fileReport(d, 'Z', 'y', 'Nova', T + 1, undefined, undefined, false, p.id), /desk update/);
});

test('archiving moves reports and keeps their id and page; running pages stay', () => {
  const d = desk();
  const r = fileReport(d, 'Old tax review', 'numbers', 'Lena', T, undefined, 'Money');
  const same = fileReport(d, 'Old tax review', 'other', 'Someone else', T, undefined, 'Money');
  const page = updateProject(d, grove, 'A', 'x', T);
  const stray = join(deskRoot(d), 'Users', 'g', 'Dev');
  mkdirSync(stray, { recursive: true });
  writeFileSync(join(stray, 'note.md'), 'hi');
  const strayId = listDesk(d).reports.find((x) => x.path?.endsWith('note.md'))!.id;
  assert.throws(() => archiveReports(d, [page.id]), /stays on the desk/);
  assert.equal(archiveReports(d, [r.id, same.id, strayId, r.id]).length, 3);
  const now = listDesk(d).reports;
  const words = (id: string) => readFileSync(join(deskRoot(d), now.find((x) => x.id === id)!.path!), 'utf8');
  assert.equal(now.length, 4);
  for (const id of [r.id, same.id]) assert.equal(now.find((x) => x.id === id)!.folder, 'Archive/Money');
  assert.equal(now.find((x) => x.id === strayId)!.folder, 'Archive/Dev');
  assert.match(words(r.id), /numbers/);
  assert.match(words(same.id), /other/);
  assert.ok(!existsSync(join(deskRoot(d), 'Money')) && !existsSync(join(deskRoot(d), 'Users')), 'emptied folders go');
  assert.deepEqual(archiveReports(d, [r.id]), [], 'already there');
  assert.notEqual(fileReport(d, 'Old tax review', 'new', 'Lena', T + 1).id, r.id, 'a new report leaves the archived one alone');
});

test('the desk shows project pages first and the archive last', () => {
  const rep = (id: string, folder: string, project?: string) => ({ id, title: id, from: '', at: 1, folder, ...(project ? { project } : {}) }) as DeskReport;
  const top = deskTree({ root: '', folders: ['Archive', 'Archive/Money', 'Security'], reports: [rep('loose', ''), rep('page', '', '/r'), rep('x', 'Archive/Money'), rep('y', 'Security')] });
  assert.deepEqual(deskOrder(top).map((x) => ('reports' in x ? x.name : x.id)), ['page', 'Security', 'loose', 'Archive']);
});

test('desk add from a room needs the words the owner asked with', () => {
  const d = desk();
  const room = realpathSync(mkdtempSync(join(tmpdir(), 'room-')));
  writeFileSync(join(d, 'floor.json'), JSON.stringify({ seated: [room], away: [] }));
  writeFileSync(join(room, 'r.md'), 'hello');
  const cli = (...a: string[]) =>
    spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', new URL('../src/cli/desk.ts', import.meta.url).pathname, ...a], { cwd: room, env: { ...process.env, CM_DATA_DIR: d, CLAUDE_CODE_SESSION_ID: '' }, encoding: 'utf8' });
  assert.match(cli('add', 'T', 'r.md').stderr, /one report[\s\S]*desk update/);
  assert.equal(listDesk(d).reports.length, 0);
  cli('add', 'T', 'r.md', '--asked', 'write me a guide');
  assert.equal(listDesk(d).reports.length, 1);
  assert.match(cli('update', 'New thing', 'r.md').stderr, /no picture/);
  cli('update', 'New thing', 'r.md', '--no-picture', 'nothing to see');
  assert.equal(listDesk(d).reports.find((r) => r.project === room)?.latest, 'New thing');
});

test('the rooms are told', () => {
  for (const f of ['skills/theoffice/SKILL.md', 'agents/worker-brief.md']) assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /manager\/desk update/, f);
});

test('a headline used again days later is a new update, not a correction', () => {
  const d = desk();
  updateProject(d, grove, 'Bug fixes', 'first', T);
  assert.equal(updateProject(d, grove, 'Bug fixes', 'second', T + 7 * 86_400_000).replaced, false);
  assert.equal(splitUpdates(readFileSync(join(deskRoot(d), 'Webshop.md'), 'utf8')).length, 2);
});

test('a screenshot under its macOS name is taken; an open code block is refused', () => {
  const d = desk();
  const png = Buffer.from('iVBORw0KGgo=', 'base64');
  writeFileSync(join(d, 'Screenshot 2026-12-25 at 18.00.00 (2).png'), png);
  writeFileSync(join(d, 'b.png'), png);
  const md = inlinePictures('![k](Screenshot 2026-12-25 at 18.00.00 (2).png) and ![b](b.png)', d);
  assert.equal(md.match(/data:image\/png/g)?.length, 2);
  assert.match(updateRefused('H', `${PIC}\n\n\`\`\`bars\nA: 1`) ?? '', /not closed/);
});

test('archiving leaves an empty folder the owner made', () => {
  const d = desk();
  const r = fileReport(d, 'Old one', 'x', 'Nova', T, 'oldreport1', 'Research and answers');
  mkdirSync(join(deskRoot(d), 'Mine'));
  archiveReports(d, [r.id]);
  assert.ok(existsSync(join(deskRoot(d), 'Mine')));
  assert.ok(!existsSync(join(deskRoot(d), 'Research and answers')));
});

test('a full month in the archive goes on in part 2, and keeps filling it', () => {
  const d = desk();
  const big = 'x'.repeat(MAX_PAGE / 2.2);
  for (let i = 0; i < 7; i++) updateProject(d, grove, `U${i}`, `${big}`, T + i);
  const files = readdirSync(join(deskRoot(d), 'Archive', 'Webshop'));
  assert.equal(files.length, 3, files.join());
  const all = files.flatMap((f) => splitUpdates(readFileSync(join(deskRoot(d), 'Archive', 'Webshop', f), 'utf8')));
  assert.equal(all.length, 5);
});

test('every change to the desk index goes through changeIndex', () => {
  const src = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  const calls = src.flatMap((f) => readFileSync(join('src', f), 'utf8').match(/saveIndex\(/g) ?? []);
  assert.equal(calls.length, 2); // its definition, and changeIndex
});

test('two projects with the same name keep their old updates apart', () => {
  const d = mkdtempSync(join(tmpdir(), 'desk-twins-'));
  for (const room of ['/srv/a/shop', '/srv/b/shop'])
    for (let i = 0; i < MAX_UPDATES + 1; i++) updateProject(d, { room, name: 'Shop', from: 'Nova' }, `Update ${i}`, `from ${room}`, T + i);
  const archives = join(deskRoot(d), ARCHIVE);
  assert.deepEqual(readdirSync(archives).sort(), ['Shop', 'Shop (2)']);
  for (const [dir, room] of [['Shop', '/srv/a/shop'], ['Shop (2)', '/srv/b/shop']] as const)
    for (const f of readdirSync(join(archives, dir))) assert.ok(readFileSync(join(archives, dir, f), 'utf8').includes(`from ${room}`), dir);
});
