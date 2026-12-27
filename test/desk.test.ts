import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyFlatReports, deskRoot, fileReport, moveDesk, folderFor, listDesk, listReports, openReport, renderMarkdown, shortRoot, unreadCount } from '../src/team/desk.ts';
import { layoutFloor } from '../src/office/layout.ts';

// A report the owner asks for waits on their desk as a readable page.
test("reports land on the owner's desk, newest first, unread until they open one", () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-'));
  fileReport(dir, 'Atlas sales', '# Sales\n\n10 paid copies', 'Cora', 1, 'aaaaaaaa');
  fileReport(dir, 'Lumen review', 'All good', 'Manager', 2, 'bbbbbbbb');
  assert.deepEqual(listReports(dir).map((r) => r.title), ['Lumen review', 'Atlas sales']);
  assert.equal(unreadCount(dir), 2);
  const r = openReport(dir, 'aaaaaaaa', 5)!;
  assert.match(r.html, /<h1>Sales<\/h1>/);
  assert.equal(r.read, 5);
  assert.equal(unreadCount(dir), 1);
  assert.equal(openReport(dir, '../../etc', 5), undefined, 'ids are checked: no paths');
  assert.throws(() => fileReport(dir, ' ', 'x', 'Manager'), /title/);
});

test('reports are Markdown made into safe HTML: nothing a session writes can run in the page', () => {
  const html = renderMarkdown(['## Last 30 days', '', '| Metric | Value |', '|---|---|', '| Sales | **$29** |', '', '- one', '- two', '', '<script>alert(1)</script> <img src=x onerror=alert(1)>', '[ok](https://apple.com) [bad](javascript:alert(1))', '`<b>`'].join('\n'));
  assert.match(html, /<h2>Last 30 days<\/h2>/);
  assert.match(html, /<table>.*<th>Metric<\/th>.*<td class="num"><strong>\$29<\/strong><\/td>/s);
  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.doesNotMatch(html, /<script|<img|onerror=alert\(1\)>|href="javascript/i);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<a href="https:\/\/apple.com" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.match(html, /<code>&lt;b&gt;<\/code>/);
});

test("The owner's desk is a room on the floor, and the page opens it", () => {
  const floor = layoutFloor([]);
  assert.ok(floor.rooms.some((r) => r.id === 'desk' && r.kind === 'desk'));
  const office = readFileSync(new URL('../web/app/office.ts', import.meta.url), 'utf8');
  assert.match(office, /room\.kind === 'desk'\) handlers\.onDesk/);
  const main = readFileSync(new URL('../web/app/main.ts', import.meta.url), 'utf8');
  assert.match(main, /office\.showDesk\(r\.deskUnread\)/);
  // The manager and the rooms are told to use it.
  assert.match(readFileSync(new URL('../manager/CLAUDE.template.md', import.meta.url), 'utf8'), /\{\{cli\}\}\/desk add/);
  assert.match(readFileSync(new URL('../skills/theoffice/SKILL.md', import.meta.url), 'utf8'), /manager\/desk add/);
});

// Reports grouped by what they are, as real files that can sit in a synced folder.
test('each report is a real file in a folder for what it is, inside the synced desk folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-'));
  const drive = mkdtempSync(join(tmpdir(), 'drive-'));
  // An old flat report, from before the folders.
  fileReport(dir, 'Atlas sales: last 30 days', '# Sales', 'Cora', Date.UTC(2026, 10, 10), 'aaaaaaaa');
  writeFileSync(join(dir, 'desk', 'where.json'), JSON.stringify({ root: join(drive, 'Office Desk') }));
  // Moving the desk copies it into the tree; the original stays.
  assert.equal(copyFlatReports(dir), 1);
  assert.ok(existsSync(join(drive, 'Office Desk', 'Money and sales', 'Atlas sales- last 30 days (2026-11-10).md')));
  assert.ok(existsSync(join(dir, 'desk', 'aaaaaaaa.md')), 'the original stays');
  assert.equal(copyFlatReports(dir), 0, 'copied once');
  fileReport(dir, 'Evening note, 17 Nov', 'x', 'The office', Date.UTC(2026, 10, 17), 'bbbbbbbb');
  fileReport(dir, 'npm package: security scan', 'x', 'Sam', Date.UTC(2026, 10, 12), 'cccccccc');
  fileReport(dir, 'Garden app answers', 'x', 'Pip', Date.UTC(2026, 10, 13), 'dddddddd', 'Garden app');
  assert.deepEqual(
    listDesk(dir).reports.map((r) => [r.id, r.folder]),
    [['bbbbbbbb', 'Evening notes'], ['dddddddd', 'Garden app'], ['cccccccc', 'Security'], ['aaaaaaaa', 'Money and sales']],
  );
  // The owner moves one in Finder and adds a file and a folder of their own: the desk shows the disk.
  mkdirSync(join(drive, 'Office Desk', 'Archive'));
  renameSync(join(drive, 'Office Desk', 'Security'), join(drive, 'Office Desk', 'Archive', 'Security'));
  writeFileSync(join(drive, 'Office Desk', 'My notes.md'), '# Mine');
  mkdirSync(join(drive, 'Office Desk', 'Empty one'));
  symlinkSync('/etc/hosts', join(drive, 'Office Desk', 'sneaky.md'));
  const after = listDesk(dir);
  const sec = after.reports.find((r) => r.id === 'cccccccc')!;
  assert.equal(sec.folder, 'Archive/Security', 'a moved report keeps who filed it');
  assert.equal(sec.from, 'Sam');
  const mine = after.reports.find((r) => r.title === 'My notes')!;
  assert.equal(mine.folder, '');
  assert.match(openReport(dir, mine.id)!.html, /<h1>Mine<\/h1>/);
  assert.ok(after.folders.includes('Empty one'));
  assert.ok(!after.reports.some((r) => r.title === 'sneaky'), 'symlinks are never read');
  assert.equal(openReport(dir, 'cccccccc', 9)!.read, 9);
  assert.equal(folderFor('Atlas: changes since v0.2.41'), 'Releases and changes');
  assert.equal(folderFor('Audit of the manager, 13 Nov'), 'Office');
  assert.equal(folderFor('Weekly answers', 'Manager'), 'Office');
  assert.equal(folderFor('Μελέτη: Το Ιερό Πυρ'), 'Research and answers');
});

test('when the synced drive is away, a report waits in the office and goes over later', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-'));
  const drive = join(mkdtempSync(join(tmpdir(), 'drive-')), 'My Drive');
  mkdirSync(join(dir, 'desk'), { recursive: true });
  writeFileSync(join(dir, 'desk', 'where.json'), JSON.stringify({ root: join(drive, 'Office Desk') }));
  const r = fileReport(dir, 'Usage leak', 'x', 'Tess', 1, 'eeeeeeee');
  assert.equal(r.path, undefined);
  assert.ok(existsSync(join(dir, 'desk', 'eeeeeeee.md')));
  assert.equal(listDesk(dir).reports[0]!.id, 'eeeeeeee', 'still on the desk');
  mkdirSync(drive);
  assert.equal(copyFlatReports(dir), 1);
  assert.equal(listDesk(dir).reports[0]!.folder, 'Office');
});

test('the desk shows its root under the synced drive\'s own name', () => {
  assert.equal(shortRoot('/Users/sam/Library/Mobile Documents/com~apple~CloudDocs/Office Desk', '/Users/sam'), 'iCloud Drive/Office Desk');
  assert.equal(shortRoot('/Users/sam/Library/CloudStorage/GoogleDrive-x@y.z/My Drive/Desk', '/Users/sam'), 'Google Drive/My Drive/Desk');
  assert.equal(shortRoot('/Users/sam/.tiny-hq/desk/folders', '/Users/sam'), '~/.tiny-hq/desk/folders');
});

test('the page draws the desk as folders of tiles', () => {
  const page = readFileSync(new URL('../web/app/desk.ts', import.meta.url), 'utf8');
  assert.match(page, /export function deskTree/);
  assert.match(page, /desk-tiles/);
});

test('moving the desk to another folder takes the reports already filed with it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-'));
  fileReport(dir, 'Atlas sales', '# Sales', 'Cora', 1, 'aaaaaaaa');
  fileReport(dir, 'Lumen review', 'All good', 'Manager', 2, 'bbbbbbbb');
  const to = join(dir, 'synced', 'Desk');
  mkdirSync(join(dir, 'synced'));
  assert.equal(moveDesk(dir, to), 2);
  assert.deepEqual(listReports(dir).map((r) => r.title).sort(), ['Atlas sales', 'Lumen review'], 'nothing drops off the page');
  assert.equal(unreadCount(dir), 2);
  assert.match(openReport(dir, 'aaaaaaaa', 5)!.html, /Sales/);
  assert.equal(moveDesk(dir, to), 0, 'moving again copies nothing twice');
  assert.throws(() => moveDesk(dir, join(dir, 'not-mounted', 'Desk')), /isn't there/);
});

test("moving the desk takes a project page's older updates too", () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-'));
  fileReport(dir, 'Atlas sales', '# Sales', 'Cora', 1, 'aaaaaaaa');
  const where = join('Archive', 'Atlas', 'Atlas, earlier updates (2026-01).md');
  const from = deskRoot(dir);
  mkdirSync(join(from, 'Archive', 'Atlas'), { recursive: true });
  writeFileSync(join(from, where), '## Older');
  const to = join(dir, 'synced', 'Desk');
  mkdirSync(join(dir, 'synced'));
  moveDesk(dir, to);
  assert.equal(readFileSync(join(to, where), 'utf8'), '## Older');
});

test('each keyboard room button says which room it is', () => {
  assert.match(readFileSync(new URL('../web/app/office.ts', import.meta.url), 'utf8'), /setAttribute\('aria-label', r\.name\)/);
});

// A document on the same topic is updated, not filed again as a new version.
test('a report on the same topic replaces the earlier one: one page, unread again, old text kept', async () => {
  const { topicOf } = await import('../src/team/desk.ts');
  const dir = mkdtempSync(join(tmpdir(), 'desk-'));
  const day = 86_400_000;
  const a = fileReport(dir, 'CEO pipeline meeting: cost-cutting done + next (live board)', 'one', 'Bea', 10 * day, 'aaaaaaaa');
  openReport(dir, a.id, 10 * day + 1);
  const b = fileReport(dir, "CEO pipeline meeting v4: one-minute 'say this' at the top", 'four', 'Bea', 10 * day + 5, 'bbbbbbbb');
  assert.equal(b.id, 'aaaaaaaa', 'same topic, same sender: same report');
  assert.equal(b.replaced, true);
  const list = listReports(dir);
  assert.equal(list.length, 1);
  assert.equal(list[0]!.read, undefined, 'unread again');
  assert.match(openReport(dir, 'aaaaaaaa', 10 * day + 6)!.html, /four/);
  assert.ok(existsSync(join(dir, 'desk', 'replaced')), 'the old text is kept in Tiny HQ');
  // Versions marks and "(current)" don't make a new topic.
  assert.equal(topicOf('Lumen 1.7 launch plan and drafts (current)'), topicOf('Lumen 1.7 launch plan and drafts'));
  // A different sender, another topic, or older than 14 days: a new report.
  fileReport(dir, 'CEO pipeline meeting: notes', 'x', 'Manager', 10 * day + 7, 'cccccccc');
  fileReport(dir, 'Lumen 1.7 full test pass list', 'x', 'Bea', 10 * day + 8, 'dddddddd');
  fileReport(dir, 'CEO pipeline meeting v9', 'x', 'Bea', 30 * day, 'eeeeeeee');
  assert.equal(listReports(dir).length, 4);
  // Tiny HQ's own reports share prefixes across different jobs: only the same title replaces.
  fileReport(dir, 'Sent back three times: job one', 'x', 'Tiny HQ', 31 * day, 'ffffffff');
  fileReport(dir, 'Sent back three times: job two', 'x', 'Tiny HQ', 31 * day + 1, 'gggggggg');
  assert.equal(listReports(dir).length, 6);
  // --update names the report outright.
  assert.equal(fileReport(dir, 'Anything at all', 'y', 'Manager', 31 * day + 2, 'hhhhhhhh', undefined, false, 'cccccccc').id, 'cccccccc');
  assert.throws(() => fileReport(dir, 'x', 'y', 'Manager', 31 * day + 3, 'iiiiiiii', undefined, false, 'zzzzzzzz'), /no report zzzzzzzz/);
});

// Reports should be fun to read, not admin docs: pictures go in the page.
test('a report shows its pictures: inlined at filing, drawn as captioned figures, a missing one refused', async () => {
  const { inlinePictures, accentFor } = await import('../src/team/desk.ts');
  const dir = mkdtempSync(join(tmpdir(), 'desk-pic-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  writeFileSync(join(dir, 'shot.png'), png);
  const md = inlinePictures('Intro line.\n\n![The stage from inside](shot.png)\n', dir);
  assert.match(md, /!\[The stage from inside\]\(data:image\/png;base64,/);
  assert.throws(() => inlinePictures('![x](nope.png)', dir), /picture not found: nope\.png/);
  const html = renderMarkdown(md);
  assert.match(html, /<figure[^>]*><img src="data:image\/png;base64,[^"]+"[^>]*>.*<figcaption>The stage from inside<\/figcaption><\/figure>/s);
  const outside = renderMarkdown('![x](https://example.com/a.png)');
  assert.doesNotMatch(outside, /<img/, 'no picture is fetched from outside');
  assert.match(outside, /Picture not attached/);
  const stats = renderMarkdown('```stats\n7× | faster exports\n0 | lost frames\n```');
  assert.match(stats, /class="stats"/);
  assert.match(stats, /7×/);
  assert.equal(accentFor('Research and answers'), accentFor('Research and answers'));
});

// A room filing with --folder given as a disk path: the report went many folders down, past what
// the page shows, so it was counted unread and could never be opened.
test('a folder given as a disk path files under its last name, and the count matches what the page shows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-'));
  const drive = mkdtempSync(join(tmpdir(), 'drive-'));
  mkdirSync(join(dir, 'desk'), { recursive: true });
  writeFileSync(join(dir, 'desk', 'where.json'), JSON.stringify({ root: join(drive, 'Office Desk') }));
  mkdirSync(join(drive, 'Office Desk'));
  fileReport(dir, 'Cost list', 'x', 'your manager', 1, 'cccccccc', '/Volumes/Macintosh HD/Users/x/Documents/Old/Servers/Notes');
  assert.ok(existsSync(join(drive, 'Office Desk', 'Notes', 'Cost list (1970-01-01).md')));
  fileReport(dir, 'Deep', 'x', 'your manager', 2, 'dddddddd', 'a/b/c/d/e/f');
  assert.ok(existsSync(join(drive, 'Office Desk', 'a/b/c/d', 'Deep (1970-01-01).md')), 'cut to the depth the page shows');
  assert.equal(unreadCount(dir), listReports(dir).filter((r) => !r.read).length);
  // An old report already past that depth isn't counted: it can't be seen.
  const deep = join(drive, 'Office Desk', 'v/w/x/y/z');
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, 'Old.md'), 'x');
  const idx = JSON.parse(readFileSync(join(dir, 'desk', 'index.json'), 'utf8'));
  idx.push({ id: 'eeeeeeee', title: 'Old', from: 'your manager', at: 3, path: 'v/w/x/y/z/Old.md' });
  writeFileSync(join(dir, 'desk', 'index.json'), JSON.stringify(idx));
  assert.equal(unreadCount(dir), 2);
  assert.equal(listReports(dir).filter((r) => !r.read).length, 2);
});
