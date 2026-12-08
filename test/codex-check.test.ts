import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexAnswersById, codexLine, codexRefusal, mergeAsked, mergePr, mergePrs } from '../src/team/codex-check.ts';

// A merge button must not go up with Codex's findings unanswered.
test('a merge button waits for Codex to review the newest commit and for an answer to each open comment', () => {
  assert.deepEqual(mergePr('Merge octo/app#86 (colour fix)? | Merge | Wait'), { repo: 'octo/app', n: 86 });
  assert.equal(mergePr('Keep the CLI speed-up? | Keep | Drop'), undefined);
  assert.equal(mergePr('Post a comment on octo/app#86?'), undefined);
  const head = 'a'.repeat(40);
  const thread = { id: '2468013579', where: 'Sources/Export.swift:120', title: 'P1 Keep alpha through the LUT' };
  assert.equal(codexRefusal({ head, usesCodex: false, open: [] }), undefined); // repo without Codex
  assert.match(codexRefusal({ head, usesCodex: true, open: [] })!, /hasn't reviewed/);
  assert.match(codexRefusal({ head, usesCodex: true, reviewed: 'b'.repeat(40), status: 'completed', open: [] })!, /last reviewed bbbbbbb.*now at aaaaaaa.*gh pr ready/s);
  assert.match(codexRefusal({ head, usesCodex: true, reviewed: head, status: 'in_progress', open: [] })!, /hasn't finished/);
  assert.equal(codexRefusal({ head, usesCodex: true, reviewed: head, status: 'completed', open: [] }), undefined);
  const f = { head, usesCodex: true, reviewed: head, status: 'completed', open: [thread] };
  assert.match(codexRefusal(f)!, /1 open comment.*2468013579/s);
  assert.match(codexRefusal(f, '2468013579:')!, /open comment/); // an id with no answer is not an answer
  assert.match(codexRefusal(f, '12468013579: fixed in abc1234')!, /open comment/); // another comment's id
  assert.equal(codexRefusal(f, '2468013579: fixed in abc1234'), undefined);
  assert.equal(codexLine(f, '2468013579: fixed in abc1234'), 'Codex reviewed aaaaaaa; its comments: 2468013579: fixed in abc1234');
});

// The independent review of 7c4dce0: other spellings, several PRs, hyphenated conflicts, ids inside answers.
test('every PR a merge button names is found, and one id never answers another', () => {
  assert.deepEqual(mergePrs('o/r#79 is closed; merge o/r#80?').map((p) => p.n), [79, 80]);
  assert.deepEqual(mergePrs('Merge https://github.com/o/r/pull/80?'), [{ repo: 'o/r', n: 80 }]);
  assert.equal(mergeAsked('Merge PR #80?'), true); // asked, but no owner/repo: ask refuses it
  assert.deepEqual(mergePrs('Merge PR #80?'), []);
  assert.equal(mergeAsked('Resolve merge-conflicts in o/r#5?'), false);
  assert.equal(mergeAsked('Resolve merge conflicts in o/r#5?'), false);
  const given = codexAnswersById('4778942534: 4778942544: fixed; 4778942555: fixed in abc1234');
  assert.equal(given.has('4778942534'), false);
  assert.equal(given.has('4778942544'), false);
  assert.equal(given.get('4778942555'), 'fixed in abc1234');
});
