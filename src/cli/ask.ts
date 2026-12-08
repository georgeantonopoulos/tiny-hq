// manager/ask: put a yes/no question for the owner on the office floor, as a button
// over your head. Their answer arrives in your own chat as a message from them.
//   ask "<one-line question>" --why <reason> --tried "<what you already tried>"   (from your project folder)
//   ask "<what and where>" --why post --tried "..." --text "<exact text>" --target <owner/repo#N | owner/repo | https://page> [--media <file>]   (a public post: the pass is for that text at that place only; with --media, only together with that one file)
//   ask "<which post and why>" --why post --tried "..." --delete <post URL>   (deleting one post: a few clicks on exactly that page)
//     reason: post | pay | irreversible | choice | permission | hands | camera | password (src/team/only-owner.ts); anything else is refused
//   ask "<question>" --why choice --tried "..." --choices "<option>" "<option>" [...]   (2 to 6: the owner picks one)
//   ask "Merge <owner/repo#N>? ..." ... --codex "<id>: <answer>; ..."   (a merge button: Codex reviewed the newest commit, each open Codex comment answered)
//     and --look <picture> (up to 4, repeat the flag) showing what changes, or --no-look "<why nothing a person sees changes>"
//   --look <picture> works on any button: its still shows on the button
//   ask --room "<room folder>" "<question>" --choices ...   (The manager: the button goes over that room's
//                                 head, and the owner's pick still comes back to your own chat)
//   ask list
//   ask cancel <id>               (one question by its id, from ask list; --room <folder> cancel: the manager's own question over that room)

import { normTarget } from '../team/posts.ts';
import { lookRefusal, makeStill } from '../team/stills.ts';
import { LOOK_MAX } from '../team/asks.ts';
import { execFileSync } from 'node:child_process';
// @ts-expect-error a plain-JS hook module, no type declarations
import { versionOf } from '../../hooks/public-post-guard.mjs';
// @ts-expect-error a plain-JS hook module, no type declarations
import { actText, loadBaselines, mediaOf } from '../../hooks/post-approvals.mjs';

// The commits a deploy adds since the last approved deploy of this project (deploy-baselines.json,
// written when a deploy passes the guard), or the last 10 when there's none.
function commitsSinceLastDeploy(folder: string, name: string, head: string): string[] {
  const last = (loadBaselines() as Record<string, { commit?: string }>)[name]?.commit;
  try {
    const range = last && last !== head ? [`${last}..${head}`] : ['-10', head];
    return execFileSync('git', ['-C', folder, 'log', '--format=%h %s', ...range], { encoding: 'utf8', timeout: 3000 }).trim().split('\n').filter(Boolean).slice(0, 15);
  } catch {
    return [];
  }
}
import { realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { DATA_DIR, MANAGER_DIR, MANAGER_NOTES_DIR } from '../paths.ts';
import { floorPath, loadSeats } from '../office/seats.ts';
import { roomOfFolder, roomOfSession } from '../office/room-of-folder.ts';
import { checkOnlyOwner, takeOnlyOwner } from '../team/only-owner.ts';
import { heldLine, waitsForList } from '../team/ask-list.ts';
import { type CodexFacts, codexLine, codexRefusal, mergeAsked, mergePrs, readCodexFacts } from '../team/codex-check.ts';
import { addAsk, afterCancel, type Ask, asksPath, loadAsks, MAX_OPTIONS, roomIsFull, roomsOwnQuestion, updateAsks, validOptions } from '../team/asks.ts';

const path = asksPath(MANAGER_NOTES_DIR);
// --why / --tried can go anywhere on the line.
const proofArgs = takeOnlyOwner(process.argv.slice(2));
let args = proofArgs.rest;
// --text "<exact text>": the exact words a --why post button asks the owner to approve.
// --target <where>: the PR or issue (owner/repo#N), the repo for a new issue (owner/repo), or the page URL.
let postText: string | undefined;
let postTarget: string | undefined;
let changes: string | undefined;
let proven: string | undefined;
let mediaFile: string | undefined; // --media <file>: the one file a post carries
let deletePage: string | undefined; // --delete <post URL>: the owner's Approve lets the room delete that one post
let codexAnswers: string | undefined; // --codex "<id>: <answer>; ...": an answer per open Codex comment on a merge button
let urgent: string | undefined; // --urgent "<why it can't wait>": shown at once, not at the owner's 09:00 / 17:00 list
// --look <picture>, repeatable: what the change looks like, on the button, so a change a person
// will see is shown to the owner before they are asked to merge it.
const lookFiles: string[] = [];
for (let i = args.indexOf('--look'); i >= 0; i = args.indexOf('--look')) {
  lookFiles.push(args[i + 1] ?? '');
  args = [...args.slice(0, i), ...args.slice(i + 2)];
}
let noLook: string | undefined; // --no-look "<why>": a merge button with nothing to look at says why
for (const [flag, set] of [['--no-look', (v: string) => (noLook = v)], ['--text', (v: string) => (postText = v)], ['--target', (v: string) => (postTarget = v)], ['--changes', (v: string) => (changes = v)], ['--proven', (v: string) => (proven = v)], ['--media', (v: string) => (mediaFile = v)], ['--delete', (v: string) => (deletePage = v)], ['--urgent', (v: string) => (urgent = v)], ['--codex', (v: string) => (codexAnswers = v)]] as const) {
  const i = args.indexOf(flag);
  if (i >= 0) {
    set(args[i + 1] ?? '');
    args = [...args.slice(0, i), ...args.slice(i + 2)];
  }
}
// The room a button is filed under (its question mark shows over that room's head): the asking
// session's own room, else the room the folder is in or is a worktree or clone of (same git repo or
// remote). Without this, a button raised from a worktree kept outside the project showed over
// nobody's head. A folder that is no room can't be shown at all, so it's refused. Without a floor
// record yet, as before.
function floorRoom(f: string, session?: string): string {
  const seats = loadSeats(floorPath(DATA_DIR));
  if (!seats) return f;
  const rooms = [...seats.seated.map((r) => { try { return realpathSync(r); } catch { return r; } }), realpathSync(MANAGER_DIR)];
  const found = (session ? roomOfSession(session, rooms) : undefined) ?? roomOfFolder(f, rooms);
  if (!found) {
    console.error(`No button: ${f} isn't a room on the office floor, or a worktree or clone of one, so the owner would never see it. Run ask from your room's folder (or a worktree of it).`);
    process.exit(2);
  }
  return found;
}
let folder = realpathSync(process.cwd());
let askedFor = false;
const me = process.env.CLAUDE_CODE_SESSION_ID;
// --room: the question is about another room (The manager's daily-brief next move), so it shows over that room's head.
if (args[0] === '--room') {
  try {
    const room = realpathSync(args[1] ?? '');
    if (!statSync(room).isDirectory()) throw new Error('not a folder');
    folder = room;
    askedFor = true;
  } catch {
    console.error(`ask --room: "${args[1] ?? ''}" is not a folder`);
    process.exit(2);
  }
  args = args.slice(2);
  // Filed and cancelled under the floor room itself (a worktree path names its room).
  folder = floorRoom(folder);
  // The owner's answer must come back to the asker, never to the room's own session.
  if (!me) {
    console.error('ask --room needs to run inside a Claude Code session (CLAUDE_CODE_SESSION_ID is not set)');
    process.exit(2);
  }
}
const asks = loadAsks(path);

if (args[0] === 'list') {
  if (!asks.length) console.log('No open questions.');
  for (const a of asks) console.log(`${a.id}  ${a.folder}  ${a.question}${a.options ? `  [${a.options.join(' | ')}]` : ''}`);
} else if (args[0] === 'cancel') {
  const id = args[1] && /^[a-z0-9]{6,16}$/.test(args[1]) ? args[1] : undefined;
  // A bare cancel could take down several buttons, one about something else entirely. Name the question
  // to take down. (`--room <folder> cancel` stays: it only takes down the manager's question over that one room.)
  if (args[1] && !id) {
    console.error('usage: ask cancel <question id from ask list>  (that is not a question id)');
    process.exit(2);
  }
  if (!id && !askedFor) {
    console.error('usage: ask cancel <question id>  (one question at a time; ids from `ask list`)');
    const mine = asks.filter((a) => a.folder === folder || a.sessionId === me);
    for (const a of mine) console.error(`  ${a.id}  ${a.question.slice(0, 100)}`);
    process.exit(2);
  }
  let cancelled = 0;
  updateAsks(path, (all) => {
    const left = afterCancel(all, folder, me, askedFor, id, folder === realpathSync(MANAGER_DIR));
    cancelled = all.length - left.length;
    return left;
  });
  console.log(`Cancelled ${cancelled} open question${cancelled === 1 ? '' : 's'}.`);
} else {
  const at = args.indexOf('--choices');
  const question = (at < 0 ? args : args.slice(0, at)).join(' ').trim();
  const choices = at < 0 ? undefined : validOptions(args.slice(at + 1));
  // A flag that isn't --choices (--help, -h) is not a question for the owner.
  if (!question || question.startsWith('-') || (at >= 0 && !choices)) {
    console.error(`usage: ask "<one-line yes/no question for the owner>" --why <reason> --tried "<what you tried>" | ask "<question>" --why choice --tried "..." --choices "<option>" "<option>" ... (2 to ${MAX_OPTIONS} different options) | ask list | ask cancel`);
    process.exit(2);
  }
  // The room already asks the owner itself: a second button over the same head would ask them twice.
  const room = floorRoom(folder, askedFor ? undefined : me);
  const own = askedFor ? roomsOwnQuestion(asks, room) : undefined;
  if (own) {
    console.error(`Not added: that room already has its own question up for the owner (${own.id}: "${own.question.slice(0, 120)}"). Their answer goes straight to the room; don't ask them the same thing twice. If yours is different, ask the room to add it to its own question, or wait until they have answered.`);
    process.exit(2);
  }
  // Only the owner's things reach the owner: a reason from the short list, and what was already tried.
  const refused = checkOnlyOwner(proofArgs.why, proofArgs.tried, [question, ...(choices ?? [])].join(' | '));
  if (refused) {
    console.error(`No button for the owner.\n${refused}`);
    process.exit(2);
  }
  // A merge button waits for Codex's review of the newest commit, each open comment answered
  // (src/team/codex-check.ts). The answers go on the button for the owner.
  let codexNote: string | undefined;
  const asked = [question, ...(choices ?? [])].join(' | ');
  if (proofArgs.why?.trim().toLowerCase() !== 'post' && mergeAsked(asked)) {
    const noPics = lookRefusal(lookFiles, noLook);
    if (noPics) {
      console.error(`No button for the owner.\n${noPics}`);
      process.exit(2);
    }
    const prs = mergePrs(asked);
    if (!prs.length) {
      console.error('No button for the owner: name the pull request as owner/repo#N (e.g. "Merge octo/app#80?"), so Tiny HQ can check Codex\'s review of it.');
      process.exit(2);
    }
    const notes: string[] = [];
    for (const pr of prs) {
      let facts: CodexFacts | undefined;
      try {
        facts = readCodexFacts(pr.repo, pr.n);
      } catch (e) {
        console.error(`No button for the owner: GitHub couldn't be read to check Codex's review of ${pr.repo}#${pr.n} (${String((e as Error).message).split('\n')[0]}). Try again shortly.`);
        process.exit(2);
      }
      if (!facts) continue; // an issue, not a pull request
      const no = codexRefusal(facts, codexAnswers);
      if (no) {
        console.error(`No button for the owner (${pr.repo}#${pr.n}).\n${no}`);
        process.exit(2);
      }
      const line = codexLine(facts, codexAnswers);
      if (line) notes.push(prs.length > 1 ? `#${pr.n}: ${line}` : line);
    }
    if (notes.length) codexNote = notes.join(' | ');
  }
  const why = proofArgs.why!.trim().toLowerCase();
  // Deleting one post (the post guard refuses every click on a social site without a pass): the button
  // reads "delete the post at <page>"; Approve lets a few clicks through in a tab on exactly that page,
  // never typing.
  if (deletePage !== undefined) {
    const page = normTarget(deletePage);
    if (why !== 'post' || postText !== undefined || postTarget !== undefined || mediaFile !== undefined || choices || !page.startsWith('https://')) {
      console.error('Deleting a post: ask "<which post and why>" --why post --tried "<what you checked>" --delete <the post\'s full https:// URL> (no --text, --target, --media or --choices). Their Approve lets a few clicks through in a tab on exactly that page, within 10 minutes.');
      process.exit(2);
    }
    postText = actText(page);
    postTarget = page;
  }
  // Button-only posts: a post's button carries its exact text; Approve passes only that text.
  if (why === 'post' && (!postText || !postText.trim() || choices)) {
    console.error('A post needs its exact text on the button: ask "<what and where>" --why post --tried "<what you did>" --text "<the exact text to post>" (yes/no, no --choices). The owner approves that text; only it can then be posted, once.');
    process.exit(2);
  }
  // A camera or microphone button is Approve / No: Approve is one capture's pass.
  if (why === 'camera' && choices) {
    console.error('A camera button is yes/no (no --choices): ask "<what for, and the exact command>" --why camera --tried "<what you tried without it>". The owner\'s Approve lets one capture run, once, within 2 hours.');
    process.exit(2);
  }
  // Each pass is for one place.
  if (why === 'post' && !normTarget(postTarget)) {
    console.error('A post needs where it goes on the button too: --target owner/repo#<number> for a PR or issue comment or review, owner/repo for a new issue, or the full https:// URL of the page for another site. The owner approves the text for that place only.');
    process.exit(2);
  }
  // A post with a file: the button shows the file, and the owner's Approve lets only those bytes up
  // with that text, and the text can't go out without them.
  let media: { name: string; sha256: string; bytes: number } | undefined;
  let stillMade = false;
  if (mediaFile !== undefined) {
    if (why !== 'post' || !/^https?:\/\//i.test(normTarget(postTarget))) {
      console.error('--media is for a post on a web page: ask "<what and where>" --why post --tried "<...>" --text "<the exact text>" --target <the page URL> --media <the file>.');
      process.exit(2);
    }
    media = mediaOf(resolve(process.cwd(), mediaFile));
    if (!media) {
      console.error(`--media ${mediaFile}: not a readable file (up to 512 MB). Give the path of the one file to post with the text.`);
      process.exit(2);
    }
    // A still frame on the button, so the owner sees which picture or video it is.
    stillMade = !!makeStill(resolve(process.cwd(), mediaFile), media.sha256, DATA_DIR);
  }
  // The pictures a button carries (--look): each one's still goes on the button.
  if (lookFiles.length > LOOK_MAX || lookFiles.some((f) => !f.trim())) {
    console.error(lookRefusal(lookFiles, noLook) ?? '--look needs the path of a picture after it.');
    process.exit(2);
  }
  const look: { name: string; sha256: string; bytes: number }[] = [];
  for (const f of lookFiles) {
    const m = mediaOf(resolve(process.cwd(), f));
    if (!m || !makeStill(resolve(process.cwd(), f), m.sha256, DATA_DIR, undefined, 1600)) {
      console.error(`--look ${f}: no picture could be made of it. Give the path of a picture (png, jpg) or a video of the change.`);
      process.exit(2);
    }
    look.push(m);
  }
  // A deploy Approve is for one exact version: the text names the
  // project and the commit, the folder must be at that commit with everything committed, and the
  // button says what changes, what was proven on which device, and lists the commits since the last
  // approved deploy of that project.
  let deploy: { changes: string; proven: string; commits: string[] } | undefined;
  const t = normTarget(postTarget);
  if (why === 'post' && t.startsWith('deploy:') && /^deploy\s/i.test(postText ?? '')) {
    const name = t.slice(7);
    const m = new RegExp(`^deploy ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} at ([0-9a-f]{7}) publicly$`).exec((postText ?? '').trim());
    const v = versionOf(folder);
    if (!m || !v.head || m[1] !== v.head) {
      console.error(`A deploy button is for one exact version: commit everything, then run from the project folder\n  ask "<what goes public and why>" --why post --tried "<...>" --text "deploy ${name} at ${v.head ?? '<commit>'} publicly" --target deploy:${name} --changes "<what a person will see or hear differently>" --proven "<what you saw or heard, on which device>"${v.head ? '' : `\n(${v.why})`}`);
      process.exit(2);
    }
    if (!changes?.trim() || !proven?.trim()) {
      console.error('A deploy button says what changes and what was proven: add --changes "<what a person will see or hear differently>" and --proven "<what you saw or heard, on which device; checking what the code asked for is not proof>".');
      process.exit(2);
    }
    deploy = { changes, proven, commits: commitsSinceLastDeploy(folder, name, m[1]!) };
  }
  if (urgent !== undefined && urgent.trim().length < 8) {
    console.error('--urgent needs the reason it can\'t wait for the owner\'s 09:00 / 17:00 list: --urgent "<why it can\'t wait>".');
    process.exit(2);
  }
  {
    const open = loadAsks(path);
    if (roomIsFull(open, room, question)) {
      const up = open.filter((a) => a.folder === room);
      console.error(`This room already has ${up.length} buttons up for the owner (the most it may have). Nothing was added and none was taken down. Wait for their answers, or take one down with \`ask cancel <id>\`:`);
      for (const a of up) console.error(`  ${a.id}  ${a.question.slice(0, 100)}`);
      process.exit(2);
    }
  }
  let filed: Ask | undefined;
  // Claude Code tells its shell which session this is: the answer goes back to exactly this one.
  updateAsks(path, (all) => {
    const next = addAsk(all, room, question, Date.now(), undefined, me, undefined, choices, askedFor, undefined, { why, tried: codexNote ? `${proofArgs.tried!.slice(0, 400)} | ${codexNote}` : proofArgs.tried!.slice(0, 400), ...(urgent ? { urgent } : {}), ...(look.length ? { look } : {}), ...(noLook?.trim() && !look.length ? { noLook: noLook.trim() } : {}), ...(why === 'post' ? { post: postText, target: normTarget(postTarget), ...(media ? { media } : {}), ...(deploy ? { deploy } : {}) } : {}) }, folder);
    filed = next.find((a) => a.folder === room && a.question === question.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200));
    return next;
  });
  // A button that can wait comes up at the owner's next 09:00 or 17:00 list (src/team/ask-list.ts).
  const held = filed && waitsForList(filed, (f) => f === realpathSync(MANAGER_DIR));
  console.log(
    held
      ? heldLine(filed!.since ?? filed!.createdAt)
      : choices
      ? `The owner now sees a question mark over your head; tapping it shows your question with ${choices.length} buttons: ${choices.map((c) => `"${c}"`).join(', ')}. Their pick will arrive in this chat as "The owner chose: ..."; stop here and wait for it.`
      : 'The owner now sees a question mark over your head; tapping it shows your question with Approve / No. Their answer will arrive in this chat as a message from them; stop here and wait for it.',
  );
  if (look.length) console.log(`The button shows ${look.length === 1 ? 'your picture' : `your ${look.length} pictures`} (${look.map((l) => l.name).join(', ')}), so the owner sees the change before they pick.`);
  if (media) console.log(stillMade ? `The button shows a still frame of ${media.name}, so the owner sees which file goes up with the text.` : `No still frame could be made of ${media.name}: the button names the file only. If it is a picture or video, check the path.`);
}
