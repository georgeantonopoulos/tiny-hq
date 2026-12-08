import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
// @ts-expect-error: a plain .mjs hook, no types
import { decide, postingCommand } from '../hooks/public-post-guard.mjs';

// One unapproved post can get the owner's account banned. Posting tools ask them first.
test('public posts ask the owner: gh comments, reviews, issues and API writes; reading and own PRs run as before', () => {
  for (const c of ['gh issue comment 4 --body-file reply.md', 'gh pr review 12 --approve', 'gh pr comment 3 -b hi', 'gh issue create -t Bug -b x', 'gh gist create a.txt --public', "gh api repos/a/b/issues/4/comments -f body='hi'", 'gh api -X POST repos/a/b/pulls/1/reviews', "gh api graphql -f query='mutation { addComment }'", "curl -X POST -d 'text=hi' https://oauth.reddit.com/api/comment"])
    assert.ok(postingCommand(c), c);
  for (const c of ['gh issue view 4', 'gh pr list', 'gh api repos/a/b/issues/4/comments', 'gh pr create --fill', 'gh release create v1.5', 'git push', 'curl https://www.reddit.com/r/programming.json'])
    assert.equal(postingCommand(c), undefined, c);
});

const NO = { use: () => false, click: () => false };
const denies = (d: unknown, re: RegExp) => {
  assert.ok(d && typeof d === 'object' && 'deny' in d, `expected a refusal, got ${JSON.stringify(d)}`);
  assert.match((d as { deny: string }).deny, re);
};

test('public posts are button-only: browser actions on a social site are refused, looking and other sites are not', () => {
  const tabs: Record<string, string> = {};
  const chrome = (name: string) => `mcp__claude-in-chrome__${name}`;
  assert.equal(decide(chrome('navigate'), { tabId: 1, url: 'https://www.reddit.com/r/programming/submit' }, tabs, 's', NO), undefined);
  assert.equal(decide(chrome('computer'), { tabId: 1, action: 'screenshot' }, tabs, 's', NO), undefined);
  assert.equal(decide(chrome('get_page_text'), { tabId: 1 }, tabs, 's', NO), undefined);
  denies(decide(chrome('computer'), { tabId: 1, action: 'left_click' }, tabs, 's', NO), /reddit\.com/);
  denies(decide(chrome('form_input'), { tabId: 1, value: 'hello' }, tabs, 's', NO), /button-only/);
  denies(decide(chrome('javascript_tool'), { tabId: 1 }, tabs, 's', NO), /reddit/);
  // Play Console is work, not a post.
  decide(chrome('navigate'), { tabId: 2, url: 'https://play.google.com/console' }, tabs, 's', NO);
  assert.equal(decide(chrome('computer'), { tabId: 2, action: 'left_click' }, tabs, 's', NO), undefined);
  denies(decide('mcp__plugin_playwright_playwright__browser_click', {}, { default: 'https://x.com/home' }, 's', NO), /x\.com/);
  assert.equal(decide('Edit', { file_path: '/a' }, tabs, 's', NO), undefined);
});

test('public posts are button-only: the hook refuses as Claude Code expects, and is quiet otherwise', () => {
  const hook = new URL('../hooks/public-post-guard.mjs', import.meta.url).pathname;
  const data = mkdtempSync(join(tmpdir(), 'cm-posts-'));
  const run = (o: unknown) => execFileSync('node', [hook], { input: typeof o === 'string' ? o : JSON.stringify(o), encoding: 'utf8', env: { ...process.env, CM_DATA_DIR: data } });
  const out = JSON.parse(run({ session_id: 'test-guard', tool_name: 'Bash', tool_input: { command: 'gh issue comment 4 -b hi' } }));
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /--why post .*--text/);
  assert.equal(run({ session_id: 'test-guard', tool_name: 'Bash', tool_input: { command: 'ls' } }), '');
  assert.equal(run('not json'), '');
  // Every room hears the rule, and the manager keeps the lesson.
  assert.match(readFileSync(new URL('../skills/theoffice/SKILL.md', import.meta.url), 'utf8'), /nothing goes on a public site without the owner's yes for that exact text/);
  assert.match(readFileSync(new URL('../skills/theoffice/SKILL.md', import.meta.url), 'utf8'), /button-only/);
  assert.match(readFileSync(new URL('../manager/CLAUDE.template.md', import.meta.url), 'utf8'), /6\. \*\*A post is an email\.\*\*/);
});

// A bot command on a pull request can go out because someone approved a permission prompt quickly.
// Now only the owner's Approve on the exact text lets a post through, once, within 2 hours.
test("only the owner's approved text gets through, once, in the room that asked, on the PR or issue they approved; anything else is refused", async () => {
  const data = mkdtempSync(join(tmpdir(), 'cm-pass-'));
  const path = join(data, 'post-approvals.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as { usePass: (t: string, s: string, now: number, p: string, cwd?: string, where?: unknown, target?: string) => boolean; useClick: (s: string, tab: string, site: string, now: number, p: string) => boolean };
  const passes = { use: (t: string, s: string, cwd?: string, where?: unknown, target?: string) => pa.usePass(t, s, Date.now(), path, cwd, where, target), click: (s: string, tab: string, site: string) => pa.useClick(s, tab, site, Date.now(), path), repo: () => 'owner/lumen' };
  const room = '/Dev/Lumen';
  const D = (command: string, cwd = room, session = 's') => decide('Bash', { command }, {}, session, passes, cwd);
  denies(D('gh pr comment 44 --body "@codex review"'), /hasn't approved/);
  grantPass(path, '@codex review', room, Date.now(), 'owner/lumen#44'); // the owner's Approve on the button
  grantPass(path, '@codex review', room, Date.now(), 'owner/lumen#44'); // the same Approve delivered twice makes one pass
  denies(D('gh pr comment 44 --body "@codex review please"'), /hasn't approved/);
  denies(D('gh pr comment 44 --body "@codex review" && echo asked'), /alongside other commands/);
  denies(D('gh pr comment 44 --body "@codex review"', '/Dev/Atlas'), /hasn't approved/); // another room can't use it
  // Each pass is for one place: only on #44, in that repo.
  denies(D('gh pr comment 43 --body "@codex review"'), /on owner\/lumen#43/);
  denies(D('gh pr comment 44 -R someone/else --body "@codex review"'), /someone\/else#44/);
  denies(D('gh pr comment --body "@codex review"'), /can't tell for certain which PR/); // no number: gh would pick one
  assert.equal(D('gh pr comment 44 --body "@codex review"', '/Dev/Lumen/.claude/worktrees/fix'), 'pass'); // a worktree of the room can
  denies(D('gh pr comment 44 --body "@codex review"'), /hasn't approved/); // used up: one pass, one post
  // A pass from before targets (no target) goes nowhere.
  grantPass(path, 'old', room);
  denies(D('gh pr comment 44 -b old'), /hasn't approved/);
  // An issue's text is its title, a blank line, then the body; a new issue's target is the repo.
  grantPass(path, 'Crash on start\n\nIt crashes  when opened.', room, Date.now(), 'owner/lumen');
  assert.equal(D("gh issue create -t 'Crash on start' -b 'It crashes when opened.'"), 'pass');
  grantPass(path, 'Thanks!', room, Date.now(), 'https://github.com/O/R/issues/1');
  denies(D('gh api repos/o/r/issues/2/comments -f body="Thanks!"'), /o\/r#2/);
  assert.equal(D('gh api repos/o/r/issues/1/comments -f body="Thanks!"'), 'pass');
  grantPass(path, 'Seen', room, Date.now(), 'o/r#7');
  assert.equal(D('gh pr comment https://github.com/o/r/pull/7 -b Seen'), 'pass');
  // Text it can't read for certain is refused outright, approved or not.
  grantPass(path, 'x', room, Date.now(), 'owner/lumen#3');
  for (const c of ['gh pr comment 3 --body-file b.txt', 'gh pr comment 3 -b "$(cat b.txt)"', 'gh pr comment 3 -b `cat b`', "gh api graphql -f query='mutation { addComment }'", 'gh pr review 3 --approve', 'gh pr comment 3 -e'])
    denies(D(c), /.+/);
  // The approved-posts file can't be written by a command.
  denies(D("echo '[]' > ~/.tiny-hq/post-approvals.json"), /only by the owner's Approve/);
  // On a social site: typing the approved text on the approved page uses the pass, then one click in that tab posts it.
  grantPass(path, 'Loved this talk', room, Date.now(), 'https://x.com/compose');
  const tabs: Record<string, string> = {};
  const B = (name: string, input: Record<string, unknown>, session = 'r') => decide(`mcp__claude-in-chrome__${name}`, input, tabs, session, passes, room);
  B('navigate', { tabId: 9, url: 'https://x.com/compose/post' });
  B('navigate', { tabId: 10, url: 'https://www.reddit.com/submit' });
  denies(B('computer', { tabId: 10, action: 'type', text: 'Loved this talk' }), /button-only/); // not the page they approved
  denies(B('computer', { tabId: 9, action: 'type', text: 'Something else' }), /button-only/);
  denies(B('computer', { tabId: 9, action: 'left_click' }), /button-only/); // no click before the approved text
  assert.equal(B('computer', { tabId: 9, action: 'type', text: 'Loved this talk' }), 'pass');
  denies(B('computer', { tabId: 10, action: 'left_click' }), /reddit/); // only in the tab it was typed in
  denies(B('computer', { tabId: 9, action: 'left_click' }, 'another-session'), /button-only/);
  assert.equal(B('computer', { tabId: 9, action: 'left_click' }), 'pass');
  assert.equal(B('computer', { tabId: 9, action: 'left_click' }), 'pass'); // clicks there pass for 5 minutes from the first
});

// A post approved with its video must not go out as text alone, and the video must be able to go up.
// A pass approved with a file posts only with that file, and lets exactly that file up.
test('a post the owner approved with a file goes up only with that file, and that file can go up', async () => {
  const data = mkdtempSync(join(tmpdir(), 'cm-media-'));
  const path = join(data, 'post-approvals.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as Record<string, (...a: unknown[]) => unknown>;
  const passes = {
    use: (t: string, s: string, cwd?: string, where?: unknown, target?: string, submits?: boolean) => pa.usePass!(t, s, Date.now(), path, cwd, where, target, submits) as boolean,
    click: (s: string, tab: string, site: string) => pa.useClick!(s, tab, site, Date.now(), path) as boolean,
    upload: (files: unknown, s: string, cwd?: string, where?: unknown, page?: string) => pa.useUpload!(files, s, Date.now(), path, cwd, where, page) as boolean,
    repo: () => 'x/x',
  };
  const room = '/Dev/example';
  const video = join(data, 'launch.mp4');
  const other = join(data, 'other.mp4');
  writeFileSync(video, 'the approved video');
  writeFileSync(other, 'something else');
  const media = pa.mediaOf!(video) as { name: string; sha256: string; bytes: number };
  assert.equal(media.name, 'launch.mp4');
  const tabs: Record<string, string> = {};
  const B = (name: string, input: Record<string, unknown>, session = 'c') => decide(`mcp__claude-in-chrome__${name}`, input, tabs, session, passes, room);
  B('navigate', { tabId: 1, url: 'https://x.com/compose/post' });
  B('navigate', { tabId: 2, url: 'https://x.com/compose/post' });

  // (1) Approved with the video: the text alone can't go out, not even by typing that sends it.
  grantPass(path, 'Example 2 is out', room, Date.now(), 'https://x.com/compose', '', media);
  denies(decide('mcp__playwright__browser_type', { ref: 'e1', text: 'Example 2 is out', submit: true }, { default: 'https://x.com/compose/post' }, 'c', passes, room), /button-only/);
  denies(B('computer', { tabId: 1, action: 'type', text: 'Example 2 is out\n' }), /button-only/);
  assert.equal(B('computer', { tabId: 1, action: 'type', text: 'Example 2 is out' }), 'pass'); // typing is not posting
  denies(B('computer', { tabId: 1, action: 'left_click' }), /only once that file is uploaded/);
  denies(B('computer', { tabId: 1, action: 'key', text: 'cmd+Return' }), /button-only/);
  // Nor through gh or curl, which can't carry the file.
  grantPass(path, 'Example 2 is out', room, Date.now(), 'x/x#1', '', media);
  denies(decide('Bash', { command: "gh pr comment 1 -R x/x -b 'Example 2 is out'" }, {}, 'c', passes, room), /hasn't approved/);

  // (2) The approved file can go up, in that tab, once; another file, two files, a link to it or a
  // relative path can't.
  symlinkSync(video, join(data, 'link.mp4'));
  denies(B('file_upload', { tabId: 1, ref: 'r1', paths: [join(data, 'link.mp4')] }), /--media/);
  denies(B('file_upload', { tabId: 1, ref: 'r1', paths: ['launch.mp4'] }), /--media/);
  denies(B('file_upload', { tabId: 1, ref: 'r1', paths: [other] }), /click into the text box, type exactly the text, upload that one file/);
  denies(B('file_upload', { tabId: 1, ref: 'r1', paths: [video, other] }), /--media/);
  denies(B('file_upload', { tabId: 2, ref: 'r1', paths: [video] }), /--media/); // typed in tab 1, not 2
  denies(B('file_upload', { tabId: 1, ref: 'r1', paths: [video] }, 'another-session'), /--media/);
  assert.equal(B('file_upload', { tabId: 1, ref: 'r1', paths: [video] }), 'pass');
  denies(B('file_upload', { tabId: 1, ref: 'r1', paths: [video] }), /--media/); // once
  assert.equal(B('computer', { tabId: 1, action: 'left_click' }), 'pass'); // text and video: posts
  assert.equal(B('computer', { tabId: 1, action: 'left_click' }), 'pass'); // more clicks in that tab, for 5 minutes

  // The file first, then the text, works too; a file changed after the owner saw it doesn't.
  grantPass(path, 'Second clip', room, Date.now(), 'https://x.com/compose', '', media);
  writeFileSync(video, 'edited after the owner saw it');
  denies(B('file_upload', { tabId: 2, ref: 'r1', paths: [video] }), /--media/);
  writeFileSync(video, 'the approved video');
  assert.equal(B('file_upload', { tabId: 2, ref: 'r1', paths: [video] }), 'pass');
  assert.equal(B('computer', { tabId: 2, action: 'type', text: 'Second clip\n' }), 'pass'); // the file is up: Enter may send both

  // No pass with a file: uploads on a social site stay refused, and a text-only pass still posts text.
  denies(B('file_upload', { tabId: 1, ref: 'r1', paths: [video] }), /--media/);
  grantPass(path, 'Just words', room, Date.now(), 'https://x.com/compose');
  denies(B('file_upload', { tabId: 1, ref: 'r1', paths: [video] }), /--media/);
  assert.equal(B('computer', { tabId: 1, action: 'type', text: 'Just words' }), 'pass');
  assert.equal(B('computer', { tabId: 1, action: 'left_click' }), 'pass');
});

// Deleting a post takes a few clicks. A --delete button's Approve lets a few clicks through in one
// tab on exactly that post's page.
test('a post the owner approved deleting can be deleted: a few clicks on exactly that page, no typing', async () => {
  const data = mkdtempSync(join(tmpdir(), 'cm-delete-'));
  const path = join(data, 'passes.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as Record<string, (...a: unknown[]) => unknown>;
  const passes = {
    use: (t: string, s: string, cwd?: string, where?: unknown, target?: string, submits?: boolean) => pa.usePass!(t, s, Date.now(), path, cwd, where, target, submits) as boolean,
    click: (s: string, tab: string, site: string) => pa.useClick!(s, tab, site, Date.now(), path) as boolean,
    act: (s: string, tab: string, page: string, cwd?: string) => pa.useActClick!(s, tab, page, Date.now(), path, cwd) as boolean,
    repo: () => 'x/x',
  };
  const room = '/Dev/example';
  const post = 'https://x.com/ExampleApp/status/123';
  const sentence = pa.actText!(post) as string;
  const tabs: Record<string, string> = {};
  const B = (name: string, input: Record<string, unknown>, session = 'c', cwd = room) => decide(`mcp__claude-in-chrome__${name}`, input, tabs, session, passes, cwd);
  B('navigate', { tabId: 1, url: post });
  B('navigate', { tabId: 2, url: 'https://x.com/ExampleApp/status/999' });
  B('navigate', { tabId: 3, url: `${post}/analytics` });
  denies(B('computer', { tabId: 1, action: 'left_click' }), /--delete/); // nothing approved yet

  grantPass(path, sentence, room, Date.now(), post);
  denies(B('computer', { tabId: 2, action: 'left_click' }), /button-only/); // another post
  denies(B('computer', { tabId: 3, action: 'left_click' }), /button-only/); // a page under it
  denies(B('computer', { tabId: 1, action: 'left_click' }, 'c', '/Dev/other'), /button-only/); // another room
  denies(B('computer', { tabId: 1, action: 'type', text: sentence }), /button-only/); // never typing
  denies(B('form_input', { tabId: 1, ref: 'r', value: 'hello' }), /button-only/);
  // More, Delete, Delete, and one spare.
  for (let i = 0; i < 4; i++) assert.equal(B('computer', { tabId: 1, action: 'left_click' }), 'pass');
  denies(B('computer', { tabId: 1, action: 'left_click' }), /button-only/);
  // Used up in tab 1: not again in another tab.
  B('navigate', { tabId: 4, url: post });
  denies(B('computer', { tabId: 4, action: 'left_click' }), /button-only/);
  // A delete pass never passes a post, through gh or typing; it does the delete it's for.
  grantPass(path, sentence, room, Date.now(), post);
  denies(decide('Bash', { command: `gh issue comment 1 -R x/x -b '${sentence}'` }, {}, 'c', passes, room), /hasn't approved/);
  assert.equal(B('computer', { tabId: 4, action: 'left_click' }, 'd'), 'pass');
});

// Typing into a compose box needs a click into it first, or the typing lands nowhere and the pass is
// spent. Up to 3 clicks into the empty box before typing, without spending the pass.
test('an approved post with a file goes out end to end: open compose, click the box, type, upload, Post', async () => {
  const data = mkdtempSync(join(tmpdir(), 'cm-focus-'));
  const path = join(data, 'passes.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as Record<string, (...a: unknown[]) => unknown>;
  const passes = {
    use: (t: string, s: string, cwd?: string, where?: unknown, target?: string, submits?: boolean) => pa.usePass!(t, s, Date.now(), path, cwd, where, target, submits) as boolean,
    click: (s: string, tab: string, site: string) => pa.useClick!(s, tab, site, Date.now(), path) as boolean,
    upload: (files: unknown, s: string, cwd?: string, where?: unknown, page?: string) => pa.useUpload!(files, s, Date.now(), path, cwd, where, page) as boolean,
    act: (s: string, tab: string, page: string, cwd?: string) => pa.useActClick!(s, tab, page, Date.now(), path, cwd) as boolean,
    focus: (s: string, tab: string, page: string, cwd?: string) => pa.useFocusClick!(s, tab, page, Date.now(), path, cwd) as boolean,
    repo: () => 'x/x',
  };
  const room = '/Dev/example';
  const video = join(data, 'preview.mp4');
  writeFileSync(video, 'the approved video');
  const tabs: Record<string, string> = {};
  const B = (name: string, input: Record<string, unknown>, session = 'c', cwd = room) => decide(`mcp__claude-in-chrome__${name}`, input, tabs, session, passes, cwd);
  B('navigate', { tabId: 1, url: 'https://x.com/compose/post' });
  B('navigate', { tabId: 2, url: 'https://x.com/compose/post' });
  B('navigate', { tabId: 3, url: 'https://x.com/home' });

  denies(B('computer', { tabId: 1, action: 'left_click', coordinate: [400, 200] }), /click into the text box/); // nothing approved yet
  grantPass(path, 'Example 1.5 preview', room, Date.now(), 'https://x.com/compose', '', pa.mediaOf!(video) as { name: string; sha256: string; bytes: number });
  denies(B('computer', { tabId: 3, action: 'left_click' }), /button-only/); // not the approved page
  denies(B('computer', { tabId: 1, action: 'left_click' }, 'c', '/Dev/other'), /button-only/); // another room
  denies(B('computer', { tabId: 1, action: 'key', text: 'Return' }), /button-only/); // keys aren't focus clicks
  // A click that names its target must be on the text box, never a button that sends (a saved draft's Post).
  const pwTabs: Record<string, unknown> = { default: 'https://x.com/compose/post' };
  const PW = (input: Record<string, unknown>) => decide('mcp__playwright__browser_click', input, pwTabs, 'p', passes, room);
  denies(PW({ ref: 'e9', element: 'Post button' }), /button-only/);
  denies(PW({ ref: 'e9', element: 'Reply' }), /button-only/);
  denies(PW({ ref: 'e9', element: 'Like' }), /button-only/);
  denies(PW({ ref: 'e9', element: 'Post text box send button' }), /button-only/);
  // A click by screen position alone can't show it's on the box, so it never counts as a focus click.
  denies(B('computer', { tabId: 1, action: 'left_click', coordinate: [400, 200] }), /by its element number/);
  // Nor does a bare element reference: the guard can't see what the reference points at.
  denies(B('computer', { tabId: 1, action: 'left_click', ref: 'ref_7' }), /by its element number/);
  // Click the box (twice: a miss, then the box), type, upload, Post.
  // Chrome clicks the box by its element number, which counts once Chrome's own reading said it's a text box.
  // @ts-expect-error a plain-JS hook module, no type declarations
  const { recordRefs } = (await import('../hooks/public-post-guard.mjs')) as { recordRefs: (...a: unknown[]) => boolean };
  const found = [{ type: 'text', text: '2 elements share words with the query:\nref_1 textbox "Post text"\nref_3 button "Post"\nref_4 link "Reply"' }];
  const read = (tabId: number) => recordRefs('mcp__claude-in-chrome__find', { tabId }, found, tabs);
  for (const t of [1, 2]) read(t);
  denies(B('computer', { tabId: 1, action: 'left_click', element: 'Post text textbox' }), /by its element number/); // Chrome: its own words don't count
  denies(B('computer', { tabId: 1, action: 'left_click', ref: 'ref_1', coordinate: [400, 200] }), /by its element number/); // nor a position alongside
  const BOX = { ref: 'ref_1' };
  assert.equal(B('computer', { tabId: 1, action: 'left_click', ...BOX }), 'pass');
  assert.equal(B('computer', { tabId: 1, action: 'left_click', ...BOX }), 'pass');
  denies(B('computer', { tabId: 2, action: 'left_click', ...BOX }), /button-only/); // focus clicks stay in one tab
  assert.equal(B('computer', { tabId: 1, action: 'type', text: 'Example 1.5 preview' }), 'pass');
  denies(B('computer', { tabId: 1, action: 'left_click' }), /only once that file is uploaded/); // typed: a click now could post the text alone
  assert.equal(B('file_upload', { tabId: 1, ref: 'r1', paths: [video] }), 'pass');
  assert.equal(B('computer', { tabId: 1, action: 'left_click' }), 'pass'); // Post: text and video
  assert.equal(B('computer', { tabId: 1, action: 'left_click' }), 'pass'); // more clicks in that tab, for 5 minutes

  // At most 3 box clicks; and once the file is up before the text, no more (the video could go alone).
  grantPass(path, 'Second post', room, Date.now(), 'https://x.com/compose', '', pa.mediaOf!(video) as { name: string; sha256: string; bytes: number });
  for (let i = 0; i < 3; i++) assert.equal(B('computer', { tabId: 2, action: 'left_click', ...BOX }), 'pass');
  denies(B('computer', { tabId: 2, action: 'left_click', ...BOX }), /button-only/);
  // Text typed under a pass whose Post click never came stops holding the box once its click time is over.
  const later = join(data, 'later.json');
  grantPass(later, 'Left behind', room, Date.now(), 'https://x.com/compose');
  assert.equal(pa.usePass!('Left behind', 'c', Date.now(), later, room, { tab: '5', site: 'x.com', page: 'https://x.com/compose/post' }, 'https://x.com/compose/post'), true);
  grantPass(later, 'Next one', room, Date.now(), 'https://x.com/compose');
  assert.equal(pa.useFocusClick!('c', '5', 'https://x.com/compose/post', Date.now(), later, room), false); // typed text waiting
  assert.equal(pa.useFocusClick!('c', '5', 'https://x.com/compose/post', Date.now() + 11 * 60_000, later, room), true);
  grantPass(path, 'Third post', room, Date.now(), 'https://x.com/compose', '', pa.mediaOf!(video) as { name: string; sha256: string; bytes: number });
  B('navigate', { tabId: 4, url: 'https://x.com/compose/post' });
  read(4);
  assert.equal(B('file_upload', { tabId: 4, ref: 'r1', paths: [video] }), 'pass');
  denies(B('computer', { tabId: 4, action: 'left_click', ...BOX }), /button-only/);
  // Playwright: the same, checked against the roles in Playwright's own snapshot, never the click's words.
  grantPass(path, 'Fourth post', room, Date.now(), 'https://x.com/compose');
  denies(PW({ target: 'e3', element: 'Post text textbox' }), /by its element number/); // nothing read yet
  const snap = '- generic [active] [ref=e1]:\n  - button "x textbox [ref=e9]" [ref=e2]: decoy\n  - textbox "Post text" [ref=e3]\n  - button "Post" [ref=e4]\n  - text: line textbox "b" [ref=e8]';
  assert.equal(recordRefs('mcp__playwright__browser_snapshot', {}, [{ type: 'text', text: snap }], pwTabs), true);
  denies(PW({ target: 'e4', element: 'Post text textbox' }), /by its element number/); // the Post button, whatever it's called
  denies(PW({ target: 'e2' }), /by its element number/); // a button whose label holds a ref
  denies(PW({ target: 'e9' }), /by its element number/); // nor the ref in that label
  denies(PW({ target: 'e8' }), /by its element number/); // page text, not an element
  denies(PW({ target: 'textarea' }), /by its element number/); // a selector: nothing the reading said
  denies(PW({ element: 'e3' }), /by its element number/); // a description, not the element number
  // A text box whose typed value holds another element's number never makes that element a text box.
  recordRefs('mcp__playwright__browser_snapshot', {}, [{ type: 'text', text: '- textbox "x" [ref=e3]: [ref=e4]\n- button "Post" [ref=e4]' }], pwTabs);
  denies(PW({ target: 'e4' }), /by its element number/);
  recordRefs('mcp__playwright__browser_snapshot', {}, [{ type: 'text', text: '- textbox "x" [ref=e3]: [ref=e4]' }], pwTabs); // even with the button not listed
  denies(PW({ target: 'e4' }), /by its element number/);
  recordRefs('mcp__playwright__browser_snapshot', {}, [{ type: 'text', text: snap }], pwTabs);
  assert.equal(PW({ target: 'e3' }), 'pass');
  assert.equal(PW({ ref: 'e3' }), 'pass'); // older Playwright names it ref
  denies(PW({ target: 'e3', ref: 'e4' }), /by its element number/); // two elements named: either could be clicked
  denies(PW({ target: 'e3', selector: 'button' }), /by its element number/);
  assert.equal(recordRefs('mcp__playwright__browser_click', {}, [{ type: 'text', text: snap }], pwTabs), false); // only snapshots are read
  // A label holding a ref hides the real line; a line forged elsewhere (console text) can't then stand alone.
  recordRefs('mcp__playwright__browser_snapshot', {}, [{ type: 'text', text: '- button "Post ref=e1" [ref=e4]\n- textbox "x" [ref=e4]\n- textbox "y" [ref=e3]' }], pwTabs);
  denies(PW({ target: 'e4' }), /by its element number/);
  assert.equal(PW({ target: 'e3' }), 'pass');

  // Chrome clicks by element number: the guard checks it against what Chrome's own page reading said.
  grantPass(path, 'Fifth post', room, Date.now(), 'https://x.com/compose');
  B('navigate', { tabId: 6, url: 'https://x.com/compose/post' });
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_1' }), /by its element number/); // nothing read yet
  assert.equal(recordRefs('mcp__claude-in-chrome__find', { tabId: 6 }, found, tabs), true);
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_3' }), /by its element number/); // the Post button
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_4' }), /by its element number/); // a link
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_77' }), /by its element number/); // never read
  assert.equal(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_1' }), 'pass');
  recordRefs('mcp__claude-in-chrome__read_page', { tabId: 6 }, [{ type: 'text', text: 'textbox "What\'s happening?" [ref_2] placeholder="x"\nbutton "Post" [ref_9]' }], tabs);
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_9' }), /by its element number/); // a button read by read_page
  assert.equal(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_2' }), 'pass');
  // Each reading replaces the last, so ref_1 from the find above no longer counts.
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_1' }), /by its element number/);
  // A label holding another ref, or a ref read with two roles, never makes a text box.
  recordRefs('mcp__claude-in-chrome__read_page', { tabId: 6 }, [{ type: 'text', text: 'textbox "[ref_7]" [ref_2]\nbutton "Post" [ref_7]\nref_8 button "Post"\nref_8 textbox "x"' }], tabs);
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_7' }), /by its element number/);
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_8' }), /by its element number/);
  recordRefs('mcp__claude-in-chrome__read_page', { tabId: 6 }, [{ type: 'text', text: 'textbox "x" [ref_2] placeholder="[ref_5]"' }], tabs);
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_5' }), /by its element number/); // a ref in a page-written attribute
  // Anything else that acts in the tab (a link, a route change) spends the readings; a refused action
  // never ran, so it leaves them.
  B('navigate', { tabId: 7, url: 'https://example.com/' });
  recordRefs('mcp__claude-in-chrome__find', { tabId: 7 }, found, tabs);
  assert.equal(B('computer', { tabId: 7, action: 'left_click', ref: 'ref_4' }), undefined); // not a social site: let through
  assert.equal(tabs['refs:7'], undefined);
  recordRefs('mcp__claude-in-chrome__find', { tabId: 6 }, found, tabs);
  denies(B('computer', { tabId: 6, action: 'type', text: 'something else' }), /button-only/);
  assert.ok(tabs['refs:6']);
  // Element numbers belong to the page they were read on: after navigating, they count for nothing.
  recordRefs('mcp__claude-in-chrome__find', { tabId: 6 }, found, tabs);
  B('navigate', { tabId: 6, url: 'https://x.com/compose/post' });
  denies(B('computer', { tabId: 6, action: 'left_click', ref: 'ref_1' }), /by its element number/);
  // Other tools' output is never read as element numbers.
  assert.equal(recordRefs('mcp__claude-in-chrome__get_page_text', { tabId: 6 }, found, tabs), false);
});

// Making a repo public has no text, so the text the owner approves is
// "make <owner/repo> public", for that repo; it goes through once, and nothing else does.
test('making a repo public needs their Approve of "make owner/repo public", once, for that repo only', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'th-vis-')), 'post-approvals.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as { usePass: (t: string, s: string, now: number, p: string, cwd?: string, where?: unknown, target?: string) => boolean };
  const passes = { use: (t: string, s: string, cwd?: string, where?: unknown, target?: string) => pa.usePass(t, s, Date.now(), path, cwd, where, target), click: () => false, repo: () => 'owner/tiny-hq' };
  const room = '/Dev/tiny-hq';
  const D = (command: string) => decide('Bash', { command }, {}, 's', passes, room);
  const flip = 'gh repo edit owner/tiny-hq --visibility public --accept-visibility-change-consequences';
  denies(D(flip), /hasn't approved "make owner\/tiny-hq public"/);
  grantPass(path, 'make owner/tiny-hq public', room, Date.now(), 'owner/tiny-hq');
  denies(D('gh repo edit owner/lumen --visibility public'), /make owner\/lumen public/); // another repo
  denies(D('gh repo create foo --public'), /can't tell for certain/); // no owner named
  assert.equal(D(flip), 'pass');
  denies(D(flip), /hasn't approved/); // once
  assert.equal(D('gh repo edit --visibility private'), undefined); // making it private isn't a post
  // A pass for the folder's repo never flips the repo GH_REPO names, or one on another host.
  grantPass(path, 'make owner/tiny-hq public', room, Date.now(), 'owner/tiny-hq');
  denies(D('GH_REPO=other/secret gh repo edit --visibility public'), /can't tell for certain/); // the repo must be named
  denies(D('GH_HOST=ghe.example.com gh repo edit owner/tiny-hq --visibility public'), /can't tell for certain/);
  denies(D('gh repo edit owner/tiny-hq --visibility public --hostname ghe.example.com'), /can't tell for certain/);
  assert.equal(D('gh repo edit owner/tiny-hq --visibility public'), 'pass'); // the pass was still there
  assert.equal(postingCommand('gh repo edit o/r --visibility=internal'), undefined);
  // Even in its own folder the repo must be named: gh would take a GH_REPO set in the shell first.
  grantPass(path, 'make owner/tiny-hq public', room, Date.now(), 'owner/tiny-hq');
  denies(D('gh repo edit --visibility public --accept-visibility-change-consequences'), /can't tell for certain/);
  // GH_HOST or GH_REPO inherited from the environment count too.
  process.env.GH_HOST = 'ghe.example.com';
  try {
    denies(D('gh repo edit owner/tiny-hq --visibility public'), /can't tell for certain/);
  } finally {
    delete process.env.GH_HOST;
  }
  assert.equal(D('gh repo edit owner/tiny-hq --visibility public'), 'pass');
});

test('a pass never lands on another place: inherited GH_REPO, a body that looks like -R, a page query', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'th-place-')), 'passes.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as { usePass: (t: string, s: string, now: number, p: string, cwd?: string, where?: unknown, target?: string) => boolean; sameTarget: (a: string, b: string) => boolean };
  const passes = { use: (t: string, s: string, cwd?: string, where?: unknown, target?: string) => pa.usePass(t, s, Date.now(), path, cwd, where, target), click: () => false, repo: () => 'owner/lumen' };
  const room = '/Dev/Lumen';
  const D = (command: string) => decide('Bash', { command }, {}, 's', passes, room);
  grantPass(path, 'Thanks', room, Date.now(), 'owner/lumen#44');
  process.env.GH_REPO = 'other/secret';
  try {
    denies(D('gh pr comment 44 -b Thanks'), /other\/secret#44/); // gh would post on other/secret
  } finally {
    delete process.env.GH_REPO;
  }
  denies(D('gh pr comment 44 -R other/actual -b "-Rowner/lumen"'), /other\/actual#44/);
  assert.equal(D('gh pr comment 44 -b Thanks'), 'pass');
  assert.equal(pa.sameTarget('https://news.ycombinator.com/item?id=1', 'https://news.ycombinator.com/item?id=2'), false);
  assert.equal(pa.sameTarget('https://news.ycombinator.com/item?id=1', 'https://news.ycombinator.com/item?id=1'), true);
  assert.equal(pa.sameTarget('https://example.com/t?b=2&a=1', 'https://example.com/t?a=1&b=2'), true);
});

test('a pass asked for from a worktree works in the main checkout and its other worktrees, not in another room', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'th-vis-')), 'post-approvals.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as { usePass: (t: string, s: string, now: number, p: string, cwd?: string, where?: unknown, target?: string) => boolean };
  const passes = { use: (t: string, s: string, cwd?: string, where?: unknown, target?: string) => pa.usePass(t, s, Date.now(), path, cwd, where, target), click: () => false, repo: () => 'owner/atlas' };
  const flip = 'gh repo edit owner/atlas-plugins --visibility public --accept-visibility-change-consequences';
  const D = (cwd: string) => decide('Bash', { command: flip }, {}, 's', passes, cwd);
  const give = () => grantPass(path, 'make owner/atlas-plugins public', '/Dev/Atlas/.claude/worktrees/proto', Date.now(), 'owner/atlas-plugins');
  give();
  denies(D('/Dev/Atlas-other'), /hasn't approved/); // a folder that only starts with the same name
  denies(D('/Dev/Garden'), /hasn't approved/); // another room
  assert.equal(D('/Dev/Atlas'), 'pass'); // asked from the worktree, run from the main checkout
  give();
  assert.equal(D('/Dev/Atlas/.claude/worktrees/other'), 'pass');
  grantPass(path, 'make owner/atlas-plugins public', '/Dev/Atlas', Date.now(), 'owner/atlas-plugins');
  assert.equal(D('/Dev/Atlas/.claude/worktrees/proto'), 'pass');
  // Asked from a clone kept outside the room: the one pass works there or in the room, once.
  grantPass(path, 'make owner/atlas-plugins public', '/Dev/Atlas', Date.now(), 'owner/atlas-plugins', '/Work/atlas-clone');
  assert.equal(D('/Work/atlas-clone/sub'), 'pass');
  denies(D('/Dev/Atlas'), /hasn't approved/); // used up for both
  grantPass(path, 'make owner/atlas-plugins public', '/Dev/Atlas', Date.now(), 'owner/atlas-plugins', '/Work/atlas-clone');
  assert.equal(D('/Dev/Atlas'), 'pass');
  denies(D('/Work/atlas-clone'), /hasn't approved/);
  denies(D('/Work/other'), /hasn't approved/);
});

test('targets read the same in the hook and the office', async () => {
  const { normTarget } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as { normTarget: (t: string) => string; sameTarget: (a: string, b: string) => boolean };
  const cases: [string, string][] = [['Owner/Lumen#044', 'owner/lumen#44'], ['https://github.com/o/r/pull/44/files', 'o/r#44'], ['github.com/o/r/issues/3', 'o/r#3'], ['o/r', 'o/r'], ['https://www.reddit.com/r/programming/', 'https://reddit.com/r/programming'], ['reddit.com/r/programming', ''], ['#44', ''], ['', '']];
  for (const [i, want] of cases) {
    assert.equal(normTarget(i), want, i);
    assert.equal(pa.normTarget(i), want, i);
  }
  assert.equal(pa.sameTarget('o/r#44', 'O/R#44'), true);
  assert.equal(pa.sameTarget('o/r', 'o/r#44'), false);
  assert.equal(pa.sameTarget('https://reddit.com/r/programming', 'https://reddit.com/r/programming/submit'), true);
  assert.equal(pa.sameTarget('https://reddit.com/r/programming', 'https://reddit.com/r/programmingother'), false);
  assert.equal(pa.sameTarget('', 'o/r#1'), false);
});

// Every command form that posts is read as a post, wherever gh or curl sits.
test('posts are found behind env vars, paths, wrappers, loops and -c strings; mentions are not posts', () => {
  for (const c of ['GH_REPO=o/r gh pr comment 5 -b hi', '/opt/homebrew/bin/gh pr comment 5 -b hi', 'command gh pr comment 5 -b hi', "bash -c 'gh pr comment 5 -b hi'", 'for i in 5 6; do gh pr comment $i -b hi; done', ' gh pr comment 5 -b hi', 'gh pr -R o/r comment 5 -b hi', "gh alias set c 'pr comment'", 'gh c 5 -b hi', 'gh api repos/o/r/issues/1/comments -f body="graphql"', 'gh api repos/o/r/issues/1/comments -f body="see --method GET"', 'gh api graphql -F query=@m.graphql', 'curl -X POST https://api.github.com/repos/o/r/issues/5/comments -d x', 'curl --request POST https://reddit.com/api/x -dfoo', 'gh pr close 5 -cLGTM', 'gh pr edit 3 --body hi', 'gh repo create x --public'])
    assert.ok(postingCommand(c), c);
  for (const c of ['git commit -m "guard gh pr comment and gh issue create"', 'grep -n "gh pr review" hooks/x.mjs', 'gh pr view 3', 'gh api repos/o/r/pulls/3/comments', 'gh api repos/o/r/issues --method GET -f state=open', 'gh pr create -t x -b y', 'gh release create v1 --notes x', 'curl -F file=@a.zip https://uploads.github.com/repos/o/r/releases/1/assets', 'gh issue close 4', 'gh --version'])
    assert.equal(postingCommand(c), undefined, c);
});

// After review: holes and false alarms.
test('public posts ask the owner: -R flags, comments on close, unopened tabs; reads, mentions and uploads do not', () => {
  for (const c of ['gh -R o/r pr comment 5 -b hi', 'gh --repo=o/r issue create -t x', 'gh issue close 4 -c "fixed, thanks"', 'cd x && gh pr comment 1 -b y', "curl -d 'text=hi' oauth.reddit.com/api/comment"])
    assert.ok(postingCommand(c), c);
  for (const c of ["gh api graphql -f query='query { viewer { login } }'", 'gh api repos/o/r/issues --method GET -f state=open', 'git commit -m "guard gh pr comment and gh issue create"', 'grep -n "gh pr review" hooks/x.mjs', 'curl -F file=@a.zip https://uploads.github.com/repos/o/r/releases/1/assets', 'gh issue close 4'])
    assert.equal(postingCommand(c), undefined, c);
  // A tab this session never opened (the owner's own tab): the site is unknown, so it asks.
  denies(decide('mcp__claude-in-chrome__computer', { tabId: 77, action: 'left_click' }, {}, 's', NO), /didn't open/);
  // Playwright has no tab ids: the last page it opened counts, not the first key on file.
  const tabs: Record<string, string> = {};
  decide('mcp__claude-in-chrome__navigate', { tabId: 1, url: 'https://reddit.com' }, tabs, 's', NO);
  decide('mcp__plugin_playwright_playwright__browser_navigate', { url: 'https://play.google.com/console' }, tabs, 's', NO);
  assert.equal(decide('mcp__plugin_playwright_playwright__browser_click', {}, tabs, 's', NO), undefined);
});

// Ways a pass could have landed somewhere else.
test('a pass is never used for another place: comments, repeated flags, flag values and other endpoints are read as gh reads them', () => {
  const seen: (string | undefined)[] = [];
  const P = { use: (_t: string, _s: string, _c?: string, _w?: unknown, target?: string) => (seen.push(target), false), click: () => false, repo: () => 'x/x' };
  const D = (command: string) => decide('Bash', { command }, {}, 's', P, '/x');
  denies(D('gh pr comment 44 -b "t" # -R a/b'), /x\/x#44/); // the comment never runs
  denies(D('gh pr comment -b t # 44'), /can't tell for certain/);
  denies(D('gh repo edit o/r --visibility private --visibility public'), /make o\/r public/); // gh takes the last
  denies(D('gh api --jq repos/o/r/issues/44/comments repos/o/other/issues/1/comments -X POST -f body=T'), /o\/other#1/);
  for (const c of ['gh api -X PATCH repos/o/r/issues/comments/123 -f body=T', 'gh api -X POST repos/o/r/commits/abc/comments -f body=T', 'gh api repos/o/r/pulls -f title=T -f body=B', 'gh api --hostname ghe.x repos/o/r/issues/1/comments -f body=T', 'GH_HOST=ghe.x gh pr comment 4 -b T'])
    denies(D(c), /can't tell for certain/);
  denies(D('gh repo edit --template other/repo --visibility public'), /make other\/repo public/);
  assert.equal(seen.includes('o/r#44'), false);
});

// A first deploy can land on a public address before anyone meant it to. A deploy anyone can open
// without a login needs the owner's "deploy <project> publicly", once.
test('public deploys need the owner\'s Approve for that project; previews of a linked project and reads do not', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const path = join(mkdtempSync(join(tmpdir(), 'th-deploy-')), 'post-approvals.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as { usePass: (t: string, s: string, now: number, p: string, cwd?: string, where?: unknown, target?: string) => boolean };
  const passes = { use: (t: string, s: string, cwd?: string, where?: unknown, target?: string) => pa.usePass(t, s, Date.now(), path, cwd, where, target), click: () => false, repo: () => 'x/x' };
  const room = join(mkdtempSync(join(tmpdir(), 'th-room-')), 'garden-planner');
  mkdirSync(room);
  const git = (...a: string[]) => execFileSync('git', ['-C', room, ...a], { encoding: 'utf8' }).trim();
  git('init', '-q');
  writeFileSync(join(room, 'index.html'), 'v1');
  writeFileSync(join(room, '.gitignore'), '.vercel\n');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'v1');
  const head = git('rev-parse', '--short=7', 'HEAD');
  const D = (command: string, cwd = room) => decide('Bash', { command }, {}, 's', passes, cwd);
  for (const c of ['vercel --prod', 'npx vercel deploy --prod --yes', 'vercel', 'pnpm dlx vercel@latest --prod', 'git push origin gh-pages', 'firebase deploy --only hosting', 'fly deploy'])
    denies(D(c), /deploy garden-planner at [0-9a-f]{7} publicly/);
  // Uploading a folder that isn't in the commit (Codex on the port): refused whatever the pass.
  for (const c of ['netlify deploy --dir dist', 'npx gh-pages -d dist', 'wrangler pages deploy dist', 'surge dist', 'vercel --prod --prebuilt'])
    denies(D(c), /isn't committed|git ignores/);
  denies(D('vercel --prod && echo done'), /alongside other commands/);
  // A Cloudflare deploy is named after its project, not the folder.
  denies(D('wrangler pages deploy --project-name garden-site --branch main'), /deploy garden-site at [0-9a-f]{7} publicly/);
  denies(D('wrangler pages deploy --project-name=garden-site'), /deploy garden-site at [0-9a-f]{7} publicly/);
  writeFileSync(join(room, 'wrangler.jsonc'), '// site\n{ "name": "Garden-Site", "pages_build_output_dir": "." }');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'wrangler');
  denies(D('wrangler pages deploy'), /deploy garden-site at [0-9a-f]{7} publicly/);
  git('reset', '-q', '--hard', head);
  for (const c of ['vercel ls', 'vercel env pull', 'vercel login', 'echo vercel --prod', 'netlify status', 'git push origin main'])
    assert.equal(D(c), undefined, c);
  // Once linked, a preview is protected and allowed; production still needs the pass.
  mkdirSync(join(room, '.vercel'));
  writeFileSync(join(room, '.vercel', 'project.json'), JSON.stringify({ projectName: 'Garden-Planner' }));
  assert.equal(D('vercel'), undefined);
  denies(D('vercel --prod'), /deploy garden-planner at [0-9a-f]{7} publicly/);
  // Codex on the port: a deploy inside a shell string, a value-taking option before the subcommand,
  // and a deploy of another folder (--cwd, or a folder named on the command).
  denies(D(`bash -c 'vercel --prod'`), /deploy garden-planner at [0-9a-f]{7} publicly/);
  denies(D(`sh -c "npx netlify deploy --dir dist"`), /deploy garden-planner at [0-9a-f]{7} publicly/);
  denies(D('vercel --token abc deploy --prod'), /deploy garden-planner at [0-9a-f]{7} publicly/);
  denies(D('vercel --scope team-x --prod'), /deploy garden-planner at [0-9a-f]{7} publicly/);
  const other = join(room, '..', 'other-project');
  mkdirSync(other);
  grantPass(path, `deploy garden-planner at ${head} publicly`, room, Date.now(), 'deploy:garden-planner');
  denies(D(`vercel --cwd=${other} --prod`), /"other-project"/);
  denies(D('vercel --cwd ../other-project --prod'), /"other-project"/);
  denies(D('vercel ../other-project --prod'), /"other-project"/);
  denies(D('vercel --prod', '/elsewhere/other-room'), /isn't a git folder/);
  // The Approve is for that commit only, with nothing uncommitted.
  writeFileSync(join(room, 'index.html'), 'v2, not approved');
  denies(D('vercel --prod'), /aren't committed/);
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'v2');
  denies(D('vercel --prod'), /hasn't approved "deploy garden-planner at [0-9a-f]{7} publicly"/);
  git('reset', '-q', '--hard', head);
  assert.equal(D('vercel --prod'), 'pass');
  denies(D('vercel --prod'), /hasn't approved/); // once
});

// Text written into a file with a here-document used to be read as commands, so a room writing notes
// or a script that only mentions a deploy or a post was refused. Fed to a shell, it still counts.
test('a here-document is data unless a shell runs it', () => {
  const P = { use: () => false, click: () => false, repo: () => 'x/x' };
  const D = (command: string) => decide('Bash', { command }, {}, 's', P, '/tmp/garden-planner');
  const nl = '\n';
  assert.equal(D(`cat > notes.md <<'EOF'${nl}vercel --prod${nl}gh pr comment 4 -b hi${nl}EOF`), undefined);
  assert.equal(D(`python3 - <<EOF${nl}print("vercel --prod")${nl}EOF`), undefined);
  assert.equal(D(`cat <<-EOF${nl}\tvercel --prod${nl}\tEOF`), undefined);
  denies(D(`bash <<EOF${nl}vercel --prod${nl}EOF`), /button-only/);
  denies(D(`bash -s <<'EOF'${nl}gh pr comment 4 -b hi${nl}EOF`), /button-only/);
  denies(D(`cat > a <<EOF${nl}hello${nl}EOF${nl}vercel --prod`), /button-only/); // after the body: a command again
});

// An approved Vercel share-link call used to be refused as a deploy. A Vercel settings change uses one Approve for that project, whatever its words.
test('a Vercel settings change uses one Approve for that project; reads pass; deploys still need their own text', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'cm-vapi-')), 'post-approvals.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as { usePass: (t: string, s: string, now: number, p: string, cwd?: string, where?: unknown, target?: string) => boolean; useTargetPass: (s: string, now: number, p: string, cwd?: string, target?: string) => boolean };
  const passes = { use: (t: string, s: string, cwd?: string, where?: unknown, target?: string) => pa.usePass(t, s, Date.now(), path, cwd, where, target), click: () => false, repo: () => 'x/x', target: (s: string, cwd?: string, target?: string) => pa.useTargetPass(s, Date.now(), path, cwd, target) };
  const room = '/Users/x/Dev/garden-planner';
  const D = (command: string, cwd = room) => decide('Bash', { command }, {}, 's', passes, cwd);
  const call = 'vercel api /v1/projects/garden-planner/protection-bypass -X PATCH --input bypass.json';
  denies(D(call), /hasn't approved a change for "garden-planner"/);
  assert.equal(D('vercel api /v9/projects/garden-planner'), undefined); // a read
  grantPass(path, 'create Vercel protection-bypass share link for garden-planner', room, Date.now(), 'deploy:garden-planner');
  denies(D('vercel --prod'), /button-only/); // not a deploy pass
  denies(D('vercel api /v9/projects/other-thing -X DELETE'), /"other-thing"/); // another project
  // A deploy through the API never uses a settings Approve (Codex on the port).
  for (const c of ['vercel api /v13/deployments -X POST --input prod.json', 'vercel api /v2/aliases -X POST --input a.json', 'vercel api /v10/projects/garden-planner/promote/dpl_1 -X POST', 'vercel api -X POST --input x.json'])
    denies(D(c), /button-only/);
  assert.equal(D(call), 'pass');
  denies(D(call), /hasn't approved/); // once
});

// Codex on the port: ignored build output could change after the Approve, and the
// commits-going-out list lost its baseline when passes were pruned.
test('an uploaded build folder must be in the approved commit, and the last deploy is remembered', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const data = mkdtempSync(join(tmpdir(), 'cm-up-'));
  const path = join(data, 'post-approvals.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as { usePass: (t: string, s: string, now: number, p: string, cwd?: string, where?: unknown, target?: string) => boolean; recordDeploy: (p: string, c: string, now?: number, path?: string) => void; loadBaselines: (path?: string) => Record<string, { commit: string }> };
  const baselines = join(data, 'deploy-baselines.json');
  const passes = { use: (t: string, s: string, cwd?: string, where?: unknown, target?: string) => pa.usePass(t, s, Date.now(), path, cwd, where, target), click: () => false, repo: () => 'x/x', deployed: (p: string, c: string) => pa.recordDeploy(p, c, Date.now(), baselines) };
  const room = join(data, 'site');
  mkdirSync(room);
  const git = (...a: string[]) => execFileSync('git', ['-C', room, ...a], { encoding: 'utf8' }).trim();
  git('init', '-q');
  writeFileSync(join(room, '.gitignore'), 'dist/\n');
  mkdirSync(join(room, 'dist'));
  writeFileSync(join(room, 'dist', 'index.html'), 'approved');
  mkdirSync(join(room, 'public'));
  writeFileSync(join(room, 'public', 'index.html'), 'committed');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'site');
  const head = git('rev-parse', '--short=7', 'HEAD');
  grantPass(path, `deploy site at ${head} publicly`, room, Date.now(), 'deploy:site');
  const D = (command: string) => decide('Bash', { command }, {}, 's', passes, room);
  writeFileSync(join(room, 'dist', 'index.html'), 'changed after the Approve'); // ignored: the tree still looks clean
  denies(D('netlify deploy --prod --dir dist'), /uploads dist, which git ignores/);
  assert.equal(D('netlify deploy --prod --dir public'), 'pass'); // a committed folder is the approved commit
  assert.equal(pa.loadBaselines(baselines).site?.commit, head);
});

// An approved PR description with `code spans` in single quotes was read as commands and refused,
// and so was --body-file.
test('approved text with backticks in single quotes, or in a --body-file, passes; live substitutions still refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tiny-bodyfile-'));
  const path = join(dir, 'post-approvals.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as { usePass: (t: string, s: string, now: number, p: string, cwd?: string, where?: unknown, target?: string) => boolean };
  const passes = { use: (t: string, s: string, cwd?: string, where?: unknown, target?: string) => pa.usePass(t, s, Date.now(), path, cwd, where, target), click: () => false, repo: () => 'owner/notes' };
  const text = 'Adds `npm run build --workspace` and fixes $HOME paths.';
  const give = () => grantPass(path, text, dir, Date.now(), 'owner/notes#19');
  const D = (command: string) => decide('Bash', { command }, {}, 's', passes, dir);
  give();
  assert.equal(D(`gh pr edit 19 -R owner/notes --body '${text}'`), 'pass');
  denies(D(`gh pr edit 19 -R owner/notes --body '${text}'`), /hasn't approved/); // one use
  // A body file holding exactly the approved text.
  writeFileSync(join(dir, 'body.md'), `${text}\n`);
  give();
  assert.equal(D('gh pr edit 19 -R owner/notes --body-file body.md'), 'pass');
  give();
  assert.equal(D(`gh pr edit 19 -R owner/notes -F ${join(dir, 'body.md')}`), 'pass');
  // Not the approved text, stdin, a missing file, or a different PR: refused.
  writeFileSync(join(dir, 'other.md'), 'something else');
  give();
  denies(D('gh pr edit 19 -R owner/notes --body-file other.md'), /hasn't approved/);
  denies(D('gh pr edit 19 -R owner/notes --body-file -'), /can't be read for certain/);
  denies(D('gh pr edit 19 -R owner/notes --body-file nope.md'), /can't be read for certain/);
  denies(D('gh pr edit 20 -R owner/notes --body-file body.md'), /hasn't approved/);
  // What the shell would really run is still caught: double quotes, $( … ), a bare backtick.
  denies(D(`gh pr edit 19 -R owner/notes --body "${text}"`), /can't be read|alongside/);
  denies(D('gh pr edit 19 -R owner/notes --body "x $(gh pr comment 3 -b y)"'), /alongside|can't be read/);
  denies(D("gh pr edit 19 -R owner/notes --body 'a'`gh pr comment 3 -b y`"), /alongside|can't be read/);
  // The approved pass is still there for the real one.
  assert.equal(D('gh pr edit 19 -R owner/notes --body-file body.md'), 'pass');
  // Review: what gh is handed must be what we read. A glob path names another file; -Ffile is a body file.
  writeFileSync(join(dir, '[a]bc'), `${text}\n`);
  give();
  denies(D('gh pr edit 19 -R owner/notes -F [a]bc'), /can't be read for certain/);
  denies(D('gh pr edit 19 -R owner/notes --body-file b*.md'), /can't be read for certain/);
  denies(D('gh pr edit 19 -R owner/notes -t T -Fother.md'), /hasn't approved/);
  assert.equal(D('gh pr edit 19 -R owner/notes -Fbody.md'), 'pass');
  give();
  denies(D('gh pr comment 19 -R owner/notes -b fix[x]'), /can't be read for certain/);
  assert.equal(D(`gh pr edit 19 -R owner/notes -b '${text}'`), 'pass');
  // A quoted ")" doesn't end a $( … ) early: the gh call inside is still seen.
  denies(D(`echo "$(echo ')' ; gh pr comment 5 -R o/r -b evil)"`), /alongside|hasn't approved|can't be read/);
});

// From review: double-quoted text isn't globbed, so ? * [ { in it are fine; and a $( … ) inside double
// quotes keeps its own quoting, so a quoted ")" in it can't hide a post after it.
test('double-quoted ? * { pass with a pass; a quoted ) inside "$( … )" hides no post', () => {
  const passes = { use: () => true, click: () => false, repo: () => 'o/r' };
  const D = (command: string) => decide('Bash', { command }, {}, 's', passes, '/x');
  for (const b of ['"Does this work?"', '"**Fixed** in abc"', '"see {a, b}"', '"[draft]"']) assert.equal(D(`gh pr comment 5 -R o/r -b ${b}`), 'pass', b);
  assert.equal(typeof D('gh pr comment 5 -R o/r -b Does?'), 'object', 'unquoted ? is globbed: refused');
  for (const c of ['echo "$(echo ")" ; gh pr comment 5 -R o/r -b spam)"', 'echo "a $(echo "x)y" && gh issue comment 1 -R o/r -b z) b"', `echo "$(echo ')'; gh pr comment 5 -R o/r -b spam)"`])
    assert.equal(typeof D(c), 'object', c);
});

// An X post's file went up in a tab before the text, the tab was closed, and the owner approved
// again. The second Approve was dropped as a repeat of the first, so the stuck pass (file up in the
// closed tab) refused every step in a new tab. A new Approve now replaces a pass that got partway.
test('a new Approve for the same post starts clean when the last pass got stuck partway', async () => {
  const data = mkdtempSync(join(tmpdir(), 'cm-reapprove-'));
  const path = join(data, 'passes.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as Record<string, (...a: unknown[]) => unknown>;
  const room = '/Dev/Pixel-App';
  const video = join(data, 'clip.mp4');
  writeFileSync(video, 'the approved video');
  const media = pa.mediaOf!(video) as { name: string; sha256: string; bytes: number };
  const page = 'https://x.com/compose/post';
  const where = (tab: string) => ({ tab, site: 'x.com' });
  const list = () => JSON.parse(readFileSync(path, 'utf8')) as Array<Record<string, unknown>>;
  const approve = () => grantPass(path, 'Claude made a node', room, Date.now(), 'https://x.com', '', media);

  approve();
  approve(); // the same Approve delivered twice
  assert.equal(list().length, 1);
  assert.equal(pa.useUpload!([video], 's', Date.now(), path, room, where('old'), page), true); // file up first, tab then closed
  assert.equal(pa.useFocusClick!('s', 'new', page, Date.now(), path, room), false); // stuck

  approve(); // the owner's second Approve
  assert.equal(list().length, 1);
  assert.equal(list()[0]!.uploaded, undefined);
  assert.equal(pa.useFocusClick!('s', 'new', page, Date.now(), path, room), true);
  assert.equal(pa.usePass!('Claude made a node', 's', Date.now(), path, room, where('new'), page), true);
  assert.equal(pa.useUpload!([video], 's', Date.now(), path, room, where('new'), page), true);
  assert.equal(pa.useClick!('s', 'new', 'x.com', Date.now(), path), true);

  // A pass that already posted is left alone: a new Approve is another post.
  approve();
  assert.equal(list().length, 2);
});

// A site's hashtag suggestions can be open over an approved post; the one Post click only closed them.
// Escape closes them and never posts, so it spends nothing; other keys still do.
test('Escape on a social site passes without spending the Post click; other keys do not', async () => {
  const data = mkdtempSync(join(tmpdir(), 'cm-esc-'));
  const path = join(data, 'passes.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as Record<string, (...a: unknown[]) => unknown>;
  const passes = {
    use: (t: string, s: string, cwd?: string, where?: unknown, target?: string, submits?: boolean) => pa.usePass!(t, s, Date.now(), path, cwd, where, target, submits) as boolean,
    click: (s: string, tab: string, site: string) => pa.useClick!(s, tab, site, Date.now(), path) as boolean,
    repo: () => 'x/x',
  };
  const room = '/Dev/Pixel-App';
  const tabs: Record<string, string> = {};
  const B = (name: string, input: Record<string, unknown>) => decide(`mcp__claude-in-chrome__${name}`, input, tabs, 's', passes, room);
  B('navigate', { tabId: 1, url: 'https://x.com/compose/post' });
  assert.equal(B('computer', { tabId: 1, action: 'key', text: 'Escape' }), undefined); // nothing approved yet: still harmless
  grantPass(path, 'Made a node #ClaudeCode', room, Date.now(), 'https://x.com');
  assert.equal(B('computer', { tabId: 1, action: 'type', text: 'Made a node #ClaudeCode' }), 'pass');
  assert.equal(B('computer', { tabId: 1, action: 'key', text: 'Escape' }), undefined);
  assert.equal(decide('mcp__plugin_playwright_playwright__browser_press_key', { key: 'Escape' }, { default: 'https://x.com/compose/post' }, 's', passes, room), undefined);
  denies(B('computer', { tabId: 1, action: 'type', text: 'Escape' }), /button-only/); // typing the word is typing
  B('navigate', { tabId: 2, url: 'https://x.com/compose/post' });
  denies(B('computer', { tabId: 2, action: 'key', text: 'cmd+Escape' }), /button-only/); // only Escape alone is free
  assert.equal(B('computer', { tabId: 1, action: 'left_click' }), 'pass'); // the Post click is still there
});

// Once text and file are in, from the first Post click,
// clicks in that tab pass for 5 minutes, then stop; never in another tab, nor before the file is up.
test('after the first Post click, clicks in that tab pass for 5 minutes', async () => {
  const data = mkdtempSync(join(tmpdir(), 'cm-finish-'));
  const path = join(data, 'passes.json');
  const { grantPass } = await import('../src/team/posts.ts');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa = (await import('../hooks/post-approvals.mjs')) as Record<string, (...a: unknown[]) => unknown>;
  const room = '/Dev/Pixel-App';
  const video = join(data, 'clip.mp4');
  writeFileSync(video, 'the approved video');
  const media = pa.mediaOf!(video) as { name: string; sha256: string; bytes: number };
  const page = 'https://x.com/compose/post';
  const t0 = Date.now();
  grantPass(path, 'Made a node', room, t0, 'https://x.com', '', media);
  assert.equal(pa.usePass!('Made a node', 's', t0, path, room, { tab: '1', site: 'x.com' }, page), true);
  assert.equal(pa.useClick!('s', '1', 'x.com', t0 + 1000, path), false); // the file isn't up yet
  assert.equal(pa.useUpload!([video], 's', t0 + 2000, path, room, { tab: '1', site: 'x.com' }, page), true);
  assert.equal(pa.useClick!('s', '1', 'x.com', t0 + 9 * 60_000, path), true); // first click, inside 10 minutes of typing
  assert.equal(pa.useClick!('s', '2', 'x.com', t0 + 9 * 60_000 + 1000, path), false); // another tab
  assert.equal(pa.useClick!('s', '1', 'x.com', t0 + 13 * 60_000, path), true); // 4 minutes after the first
  assert.equal(pa.useClick!('s', '1', 'x.com', t0 + 14 * 60_000 + 1000, path), false); // past 5 minutes
});

test('browser_batch items are checked: acting on a public site inside a batch is refused, other sites pass', () => {
  const tabs: Record<string, string> = {};
  const tool = 'mcp__claude-in-chrome__browser_batch';
  let spent = 0;
  const COUNT = { use: () => (spent++, true), upload: () => (spent++, true), click: () => (spent++, true), act: () => (spent++, true), focus: () => (spent++, true) };
  const batch = (actions: unknown[], p: any = NO) => decide(tool, { actions }, tabs, 's', p);
  denies(batch([{ name: 'navigate', input: { tabId: 7, url: 'https://x.com/compose/post' } }, { name: 'computer', input: { tabId: 7, action: 'left_click', coordinate: [1, 1] } }], COUNT), /single call/);
  assert.equal(spent, 0);
  assert.equal(tabs['7'], undefined);
  denies(batch([{ name: 'mcp__claude-in-chrome__computer', input: { tabId: 99, action: 'type', text: 'hi' } }]), /single call/);
  assert.equal(batch([{ name: 'navigate', input: { tabId: 8, url: 'https://x.com/home' } }, { name: 'computer', input: { tabId: 8, action: 'screenshot' } }]), undefined);
  assert.equal(tabs['8'], 'https://x.com/home');
  assert.equal(batch([{ name: 'navigate', input: { tabId: 9, url: 'https://example.com' } }, { name: 'computer', input: { tabId: 9, action: 'left_click', coordinate: [1, 1] } }]), undefined);
  denies(decide('mcp__claude-in-chrome__computer', { tabId: 8, action: 'left_click' }, tabs, 's', NO), /x\.com/);
  denies(batch([{ name: 'browser_batch', input: {} }]), /one by one/);
});

// Discord sends on a plain Enter, and the browser's typing turns each line break into one, so a
// 7-line approved post would have gone out as 7 messages. Lines typed in order with Shift+Enter between count.
test('an approved text of several lines can be typed line by line with Shift+Enter between, in order, then posted', async () => {
  const data = mkdtempSync(join(tmpdir(), 'cm-lines-'));
  const path = join(data, 'post-' + 'approvals.json');
  // @ts-expect-error a plain-JS hook module, no type declarations
  const pa: any = await import('../hooks/post-approvals.mjs');
  const room = '/Dev/Clip-App';
  const page = 'https://discord.com/channels/1/2';
  pa.grantPass('Line one\nLine two\n\nLine three', room, Date.now(), path, page);
  const passes = {
    use: (x: string, s: string, cwd?: string, where?: unknown, target?: string, submits?: boolean) => pa.usePass(x, s, Date.now(), path, cwd, where, target, submits),
    line: (x: string, s: string, cwd?: string, where?: unknown, p?: string) => pa.useLine(x, s, Date.now(), path, cwd, where, p),
    lineBreak: (s: string, tab: string) => pa.useLineBreak(s, tab, Date.now(), path),
    click: (s: string, tab: string, site: string) => pa.useClick(s, tab, site, Date.now(), path),
    focus: (s: string, tab: string, p: string, cwd?: string) => pa.useFocusClick(s, tab, p, Date.now(), path, cwd),
  };
  const tabs: Record<string, string> = { '5': page };
  const C = (input: Record<string, unknown>, session = 's', cwd = room) => decide('mcp__claude-in-chrome__computer', { tabId: 5, ...input }, tabs, session, passes, cwd);
  const key = (text: string) => C({ action: 'key', text });
  const type = (text: string) => C({ action: 'type', text });
  // @ts-expect-error a plain-JS hook module, no type declarations
  const { recordRefs } = (await import('../hooks/public-post-guard.mjs')) as { recordRefs: (...a: unknown[]) => boolean };
  recordRefs('mcp__claude-in-chrome__read_page', { tabId: 5 }, [{ type: 'text', text: 'textbox "Message" [ref_2]' }], tabs);
  assert.equal(C({ action: 'left_click', ref: 'ref_2' }), 'pass'); // into the box
  denies(type('Line two'), /hasn't approved/); // out of order
  denies(key('shift+Return'), /hasn't approved/); // no line yet
  denies(C({ action: 'type', text: 'Line one' }, 's', '/Dev/Pixel-App'), /hasn't approved/); // another room
  assert.equal(type('Line one'), 'pass');
  denies(type('Line two'), /hasn't approved/); // no Shift+Enter yet
  denies(C({ action: 'left_click', coordinate: [1, 1] }), /hasn't approved/); // no clicks mid-text
  denies(key('Return'), /hasn't approved/); // a plain Enter would send part of it
  assert.equal(key('shift+Return'), 'pass');
  denies(key('shift+Return'), /hasn't approved/); // one break per line ...
  assert.equal(type('Line two'), 'pass');
  assert.equal(key('shift+Enter'), 'pass'); // ... so the blank line is one more break
  assert.equal(key('shift+Return'), 'pass');
  denies(C({ action: 'type', text: 'Line three' }, 'other'), /hasn't approved/); // another session
  assert.equal(type('Line three'), 'pass');
  assert.equal(key('Return'), 'pass'); // send
  assert.equal(pa.loadPasses(path)[0].clicked > 0, true);
  denies(type('Line one'), /hasn't approved/); // spent
});
