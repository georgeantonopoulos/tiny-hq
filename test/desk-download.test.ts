// The desk offers any report as an md or pdf download on the device in use. The signed report link with .md or .pdf hands back a file download.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadName, fileReport, reportPdf, reportSource, unreadCount } from '../src/team/desk.ts';

test('the source download is the Markdown as filed, named after the title, and leaves it unread', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deskdl-'));
  fileReport(dir, 'Tax: 2025/26 "review"', '# Hi\n\nYour refund is £3,349.80.', 'Lena', 1, 'aaaaaaaa');
  const f = reportSource(dir, 'aaaaaaaa')!;
  assert.equal(f.name, 'Tax 2025 26 review.md');
  assert.match(f.type, /^text\/markdown/);
  assert.match(f.body.toString(), /£3,349\.80/);
  assert.equal(unreadCount(dir), 1);
  assert.equal(reportSource(dir, 'zzzzzzzz'), undefined);
});

test("a room's own .html page downloads as itself", () => {
  const dir = mkdtempSync(join(tmpdir(), 'deskdl-'));
  fileReport(dir, 'Chart', '<!doctype html><p>hi', 'Room', 1, 'bbbbbbbb', undefined, true);
  const f = reportSource(dir, 'bbbbbbbb')!;
  assert.equal(f.name, 'Chart.html');
  assert.match(f.type, /^text\/html/);
});

test('the PDF is the designed page, made once and kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'deskdl-'));
  fileReport(dir, 'Money', '# Money\n\nAll fine.', 'Lena', 1, 'cccccccc');
  const seen: string[] = [];
  const render = async (html: string) => (seen.push(html), Buffer.from('%PDF-1.7 fake'));
  const a = (await reportPdf(dir, 'cccccccc', render))!;
  const b = (await reportPdf(dir, 'cccccccc', render))!;
  assert.equal(a.name, 'Money.pdf');
  assert.equal(a.type, 'application/pdf');
  assert.equal(seen.length, 1, 'second download comes from the kept copy');
  assert.match(seen[0]!, /^<!doctype html>.*All fine/s);
  assert.equal(b.body.toString(), '%PDF-1.7 fake');
  assert.equal(await reportPdf(dir, 'cccccccc', async () => undefined).then((x) => x?.name), 'Money.pdf');
  const failDir = mkdtempSync(join(tmpdir(), 'deskdl-'));
  fileReport(failDir, 'X', 'x', 'L', 1, 'dddddddd');
  assert.equal(await reportPdf(failDir, 'dddddddd', async () => undefined), undefined, 'a failed print is no file');
});

test('the desk shows PDF and MD download buttons on an open report', () => {
  const src = readFileSync(new URL('../web/app/desk.ts', import.meta.url), 'utf8');
  assert.match(src, /dl\('pdf'/);
  assert.match(src, /dl\('md'/);
  assert.equal(downloadName('  ', 'md'), 'report.md');
});
