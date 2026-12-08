// The owner's words are read in one place (src/team/owner-words.ts): what they typed, including lines
// typed while a session was busy (filed as a queued command), and never office lines, tool output,
// side conversations or chat summaries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addSaid, loadWords, readFrom, recentToManager, saveWords, scan, typedText, workIn, type Rec } from '../src/team/owner-words.ts';

const at = '2026-11-28T10:00:00.000Z';
const user = (content: unknown, extra: Partial<Rec> = {}): Rec => ({ type: 'user', timestamp: at, message: { content }, ...extra });

test('typedText keeps what the owner typed, queued lines included, and nothing else', () => {
  assert.equal(typedText(user('make the home page show Relight')), 'make the home page show Relight');
  assert.equal(typedText(user([{ type: 'text', text: 'and Defocus' }])), 'and Defocus');
  assert.equal(typedText({ type: 'attachment', timestamp: at, attachment: { type: 'queued_command', prompt: 'not just websites' } }), 'not just websites');
  assert.equal(typedText(user([{ type: 'tool_result', content: 'ok' }])), undefined, 'tool output is not typing');
  assert.equal(typedText(user('x', { isSidechain: true })), undefined);
  assert.equal(typedText(user('x', { isMeta: true })), undefined);
  assert.equal(typedText(user('This session is being continued from a previous conversation...', { isCompactSummary: true })), undefined);
  assert.equal(typedText(user('[Tiny HQ: job "x" is not done yet] ...')), undefined, 'tagged lines are not the owner\'s');
  assert.equal(typedText(user('[Status: job "x" is not done yet] ...')), undefined, 'any bracket tag counts, including ones older versions used');
  assert.equal(typedText(user('The owner chose: Build it')), undefined);
  assert.equal(typedText(user('hello', { origin: { kind: 'task-notification' } })), undefined);
  // Subagent hand-backs, manager delegations and bug triage prompts are not typing either.
  assert.equal(typedText(user('<agent-message from="abc">\n[Subagent hand-back] ...</agent-message>')), undefined);
  assert.equal(typedText(user('Your manager: Job app-crash-8: read /x/app-crash-8.md first.')), undefined);
  assert.equal(typedText(user('You are triaging a bug report sent from the app.')), undefined);
});

test('scan finds the owner\'s lines, drops the answers Tiny HQ typed for them, and notes the last real change', () => {
  const recs: Rec[] = [
    user('where is the relight section?'),
    user('Yes, build the check', { timestamp: '2026-11-28T10:01:00.000Z' }),
    { type: 'assistant', timestamp: '2026-11-28T10:02:00.000Z', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'git status' } }] } },
    { type: 'assistant', timestamp: '2026-11-28T10:03:00.000Z', message: { content: [{ type: 'tool_use', name: 'Edit', input: {} }] } },
    { type: 'assistant', timestamp: '2026-11-28T10:04:00.000Z', message: { content: [{ type: 'tool_use', name: 'Read', input: {} }] } },
  ];
  const r = scan(recs, 'room', ['Yes, build the check']);
  assert.deepEqual(r.said.map((s) => s.text), ['where is the relight section?']);
  assert.equal(r.workAt, Date.parse('2026-11-28T10:03:00.000Z'), 'a read-only git status or a Read is not work');
  assert.equal(workIn({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'git status && rm x' } }] } }), true);
});

test('readFrom reads each chat once, from where it stopped, whole lines only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'words-'));
  const f = join(dir, 'chat.jsonl');
  writeFileSync(f, JSON.stringify(user('one')) + '\n' + JSON.stringify(user('two')) + '\n');
  const a = readFrom(f, undefined)!;
  assert.equal(a.recs.length, 2);
  assert.equal(readFrom(f, a.next)!.recs.length, 0, 'nothing new, nothing read');
  appendFileSync(f, JSON.stringify(user('three')) + '\n' + '{"type":"user","mess'); // a line still being written
  const b = readFrom(f, a.next)!;
  assert.deepEqual(b.recs.map((r) => typedText(r)), ['three']);
  appendFileSync(f, 'age":{"content":"four"},"timestamp":"' + at + '"}\n');
  assert.deepEqual(readFrom(f, b.next)!.recs.map((r) => typedText(r)), ['four'], 'the torn line is read whole next time');
});

test('the words file keeps 14 days per room and a day for your manager, and job add takes the last hour', () => {
  const dir = mkdtempSync(join(tmpdir(), 'words-'));
  const p = join(dir, 'words.json');
  const now = Date.parse(at);
  const w = loadWords(p);
  w.rooms['/r'] = { said: addSaid([], [{ text: 'old', at: now - 15 * 86_400_000, via: 'room' }, { text: 'new', at: now - 1000, via: 'room' }]) };
  w.manager = [{ text: 'yesterday', at: now - 2 * 86_400_000, via: 'manager' }, { text: 'feature it on the home page', at: now - 60_000, via: 'manager' }];
  saveWords(p, w, now);
  const back = loadWords(p);
  assert.deepEqual(back.rooms['/r']!.said.map((s) => s.text), ['new']);
  assert.deepEqual(recentToManager(back, now).map((s) => s.text), ['feature it on the home page']);
  assert.equal(addSaid(back.rooms['/r']!.said, back.rooms['/r']!.said).length, 1, 'a line is kept once');
});

test("one reader of the owner's lines: nothing else parses queued commands or chat summaries", () => {
  const offenders: string[] = [];
  for (const dir of ['src/team', 'src/daemon', 'src/cli', 'src/terminal', 'src/office']) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.ts')) continue;
      const path = `${dir}/${f}`;
      // acks.ts reads the room's reply after a click; scorecard.ts only counts wake-ups.
      if (['src/team/owner-words.ts', 'src/team/acks.ts', 'src/team/scorecard.ts'].includes(path)) continue;
      const src = readFileSync(path, 'utf8');
      if (/isCompactSummary|attachment\?*\.type === 'queued_command'/.test(src)) offenders.push(path);
    }
  }
  assert.deepEqual(offenders, [], 'read the owner\'s lines through typedText in src/team/owner-words.ts');
  assert.match(readFileSync('src/team/asks.ts', 'utf8'), /typedText\(/, 'asks.ts reads the owner\'s lines through typedText');
});
