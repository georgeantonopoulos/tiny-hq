// The repeat-button watch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { askKind, promptKind, noteReaches, repeatLine, REPEAT_WINDOW_MS } from '../src/team/repeat-asks.ts';
import { MANAGER_MAIL } from '../src/team/manager-mail.ts';

const DAY = 24 * 60 * 60_000;

test('two Codex review buttons on different PRs are one kind; a release, a payment or a password never counts', () => {
  const a = askKind({ why: 'post', question: 'May I ask Codex on PR #44?', post: '@codex review', target: 'sam/webshop#44' });
  const b = askKind({ why: 'post', question: 'Post the Codex ask on #113?', post: '@codex review', target: 'sam/webshop#113' });
  assert.ok(a);
  assert.equal(a, b);
  assert.equal(askKind({ why: 'choice', question: 'Merge PR #5 at 6e76c8a?' }), askKind({ why: 'choice', question: 'Merge PR #113 at abc1234?' }));
  assert.equal(askKind({ why: 'post', question: 'Release?', post: 'release webshop at abc1234', target: 'release:webshop' }), undefined);
  assert.equal(askKind({ why: 'pay', question: 'Pay £9 for the domain?' }), undefined);
  assert.equal(askKind({ why: 'password', question: 'Type your password' }), undefined);
});

test('permission prompts are grouped by tool and the command, not its arguments', () => {
  const a = promptKind({ tool: 'Bash', what: 'gh pr comment 113 -R sam/webshop --body "@codex review"' });
  const b = promptKind({ tool: 'Bash', what: 'cd /Users/x/Dev/webshop && gh pr comment 5 --body "x"' });
  assert.equal(a, 'prompt Bash: gh pr comment');
  assert.equal(a, b);
  assert.notEqual(a, promptKind({ tool: 'Bash', what: 'gh issue create --title x' }));
  assert.equal(promptKind({ tool: 'AskUserQuestion', what: '' }), undefined);
});

test('the second of a kind within 7 days tells your manager once a week; one alone, or one a fortnight ago, does not', () => {
  const now = 100 * DAY;
  const r = (id: string, at: number) => ({ id, at, kind: 'prompt Bash: gh pr comment', room: 'webshop', what: 'Bash: gh pr comment 113' });
  let out = noteReaches({ seen: [], told: {} }, [r('a', now - 14 * DAY)], now);
  assert.equal(out.repeats.length, 0);
  out = noteReaches(out.state, [r('b', now - DAY)], now);
  assert.equal(out.repeats.length, 0, 'the old one has aged out');
  out = noteReaches(out.state, [r('c', now), r('c', now)], now);
  assert.equal(out.repeats.length, 1);
  assert.equal(out.repeats[0]!.reaches.length, 2);
  assert.match(repeatLine(out.repeats[0]!.kind, out.repeats[0]!.reaches), /permission prompt reached the owner 2 times/);
  out = noteReaches(out.state, [r('d', now + DAY)], now + DAY);
  assert.equal(out.repeats.length, 0, 'told already this week');
  out = noteReaches(out.state, [r('e', now + REPEAT_WINDOW_MS + 2 * DAY), r('f', now + REPEAT_WINDOW_MS + 2 * DAY)], now + REPEAT_WINDOW_MS + 2 * DAY);
  assert.equal(out.repeats.length, 1, 'a week later it can come again');
});

test('the watch runs each tick and goes to your manager', () => {
  assert.equal(MANAGER_MAIL.repeatAsk, 'manager');
  const main = readFileSync(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  assert.match(main, /\['repeat watch', repeatWatch\]/);
  assert.match(main, /toManager\('repeatAsk'/);
});
