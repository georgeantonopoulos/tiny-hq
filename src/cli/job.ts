// manager/job: the open jobs the office keeps moving (see src/team/jobs.ts).
//   job list
//   job propose <id> "<project folder>" "<title>" --done "<what finished looks like>" [--check "<item>"]...
//   job add <id> "<project folder>" "<title>" --done "<what finished looks like>" [--check "<item>"]...
//   job check <id> add "<item>" | done <number> "<proof>"
//   job wait <id> "<the one thing the owner must do>" --why <reason> --tried "<what was tried>"   (the office stops nudging)
//   job hold <id> "<what we're waiting for>" --until <time>   (waiting on an outside event, not the owner: no nudges, no button, resumes by itself)
//   job go <id>                                       (the owner did their part / start a proposed task: back on)
//   job show <id>                                     (the job and its brief)
//   job note <id> "<what happened>"                   (a dated Progress line in the brief)
//   job owe <id> "<what you promised>"                (a promise in a report: part of the job until delivered)
//   job delivered <id> <number> "<where it is>"
//   job ready <id> "<what you checked, how, and on which device>"   (triggers verification; closes to done once verified)
//   job done <id> --desk <report id>                  (refused while a promise or checklist item is open, or without a desk report filed since the job began)
//   job remove <id>
// Writes ~/.tiny-hq/manager/jobs.json.

import { heldLine, waitsForList } from '../team/ask-list.ts';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DATA_DIR, MANAGER_DIR, MANAGER_NOTES_DIR } from '../paths.ts';
import { addSaid, loadWords, recentToManager, wordsPath } from '../team/owner-words.ts';
import { checkOnlyOwner, takeOnlyOwner } from '../team/only-owner.ts';
import { addAsk, asksPath, loadAsks, updateAsks } from '../team/asks.ts';
import { normTarget } from '../team/posts.ts';
import { holdWatch, holdWatchId, loadSchedule, saveSchedule, schedulePath } from '../team/schedule.ts';
import { listDesk } from '../team/desk.ts';
import { isStopped, deskMissing, freshStart, briefPath, briefTemplate, CHECK_EVERY, MAX_ITEMS, MAX_OWED, MAX_WORDS, openItems, openOwed, trimOwed, describeJobs, emptySections, jobsPath, loadJobs, parseUntil, updateJobs, validJob, type CheckItem, type Job } from '../team/jobs.ts';

const path = jobsPath(MANAGER_NOTES_DIR);
const [cmd, ...rest] = process.argv.slice(2);
const CLI_NAME = '~/.tiny-hq/manager/job';
// `--desk <report id>` on ready and done: the report the room put on the owner's desk for this job.
const takeDesk = (): string | undefined => {
  const i = rest.indexOf('--desk');
  if (i < 0) return undefined;
  const id = rest[i + 1]?.trim();
  rest.splice(i, 2);
  return id || undefined;
};
const fail = (msg: string): never => {
  console.error(msg);
  process.exit(2);
};
const jobs = loadJobs(path);
const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p;
const find = (id: string | undefined): Job => jobs.find((j) => j.id === id) ?? fail(`No job called "${id}". Try: job list`);
// Only this one job changes; any other job changed meanwhile (the office nudging) is kept.
const put = (j: Job) => updateJobs(path, (all) => [...all.filter((x) => x.id !== j.id), j]);
// A held job's own watch on the timetable (src/team/schedule.ts holdWatch).
const SCHEDULE = schedulePath(MANAGER_NOTES_DIR);
const JOB_CLI = resolve(dirname(process.argv[1] ?? '.'), '../../manager/job');
const dropWatch = (id: string) => {
  const tasks = loadSchedule(SCHEDULE);
  if (tasks.some((t) => t.id === holdWatchId(id))) saveSchedule(SCHEDULE, tasks.filter((t) => t.id !== holdWatchId(id)));
};

switch (cmd) {
  case 'list':
  case undefined:
    console.log(describeJobs(jobs, base, Date.now(), loadAsks(asksPath(MANAGER_NOTES_DIR))));
    break;
  case 'propose':
  case 'add': {
    const proposed = cmd === 'propose';
    const checkTexts: string[] = [];
    const args: string[] = [];
    for (let k = 0; k < rest.length; k++) {
      if (rest[k] === '--check') {
        const v = rest[k + 1]?.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
        if (!v) fail('Each --check needs an item description: --check "<what must be verified>"');
        checkTexts.push(v!);
        k++;
      } else args.push(rest[k]!);
    }
    const i = args.indexOf('--done');
    if (i < 0) fail(`usage: job ${cmd} <id> "<project folder>" "<title>" --done "<what finished looks like>" [--check "<item>"]...`);
    const [id, folder, title] = args.slice(0, i);
    const done = args.slice(i + 1).join(' ');
    let room = '';
    try {
      room = realpathSync(resolve(folder ?? ''));
    } catch {
      fail(`No such folder: ${folder}`);
    }
    const old = jobs.find((x) => x.id === id);
    const now = Date.now();
    const items: CheckItem[] | undefined = checkTexts.length
      ? checkTexts.slice(0, MAX_ITEMS).map((text) => ({ text, at: now }))
      : old?.items;
    // The owner's own words go with an active job: their last lines to your manager, and those of any task the
    // office opened from their typing in this room (that task closes into this one). Proposed tasks wait for their Go.
    const autos = proposed ? [] : jobs.filter((x) => x.auto && x.status !== 'done' && x.status !== 'proposed' && x.room === room && x.id !== id);
    const said = proposed ? (old?.words ?? []) : addSaid([...(old?.words ?? []), ...autos.flatMap((a) => a.words ?? [])], recentToManager(loadWords(wordsPath(DATA_DIR)), now)).slice(-MAX_WORDS);
    const j = validJob({
      id,
      room,
      title,
      done,
      status: proposed ? 'proposed' : 'active',
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
      owed: old?.owed,
      ...(items?.length ? { items } : {}),
      ...(said.length ? { words: said } : {}),
    });
    if (!j) fail('Not added: check the id (lowercase-with-dashes), the folder, a title and a --done line.');
    put(j!);
    for (const a of autos) put({ ...a, status: 'done', settledAt: now, updatedAt: now });
    if (autos.length) console.log(`Folded Tiny HQ's own task${autos.length > 1 ? 's' : ''} for this room into ${j!.id}: ${autos.map((a) => a.id).join(', ')}.`);
    const bp = briefPath(MANAGER_NOTES_DIR, j!.id);
    if (!existsSync(bp)) {
      mkdirSync(dirname(bp), { recursive: true, mode: 0o700 });
      writeFileSync(bp, briefTemplate(j!), { mode: 0o600 });
    }
    if (proposed) {
      console.log(`Proposed ${j!.id} in ${base(room)}. It waits for the owner's Go on the room's card (tap the room) and on the whiteboard; nothing was started.`);
    } else {
      console.log(`${old ? 'Updated' : 'Added'} ${j!.id} in ${base(room)}. Tiny HQ will keep it moving until: job done ${j!.id}`);
      const empty = emptySections(readFileSync(bp, 'utf8'));
      if (empty.length) console.log(`Brief: ${bp}\nFill in before you hand it over (Write tool): ${empty.join(', ')}. Then tell the room: "Job ${j!.id}: read ${bp} first."`);
    }
    break;
  }
  case 'check': {
    const j = find(rest[0]);
    const sub = rest[1];
    if (sub === 'add') {
      const text = rest.slice(2).join(' ').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
      if (!text) fail('usage: job check <id> add "<item>"');
      const cur = j.items ?? [];
      if (cur.some((c) => c.text.toLowerCase() === text.toLowerCase())) {
        console.log(`Already on ${j.id}'s checklist: ${text}`);
        break;
      }
      if (cur.length >= MAX_ITEMS) fail(`${j.id} already has ${MAX_ITEMS} checklist items.`);
      const items = [...cur, { text, at: Date.now() }];
      put({ ...j, items, updatedAt: Date.now(), ...(j.status === 'done' || j.status === 'ready' ? { status: 'active' as const } : {}) });
      console.log(`Added checklist item (${items.length}) on ${j.id}: ${text}`);
      break;
    }
    if (sub === 'done') {
      const n = Number(rest[2]);
      const item = Number.isInteger(n) && n >= 1 ? j.items?.[n - 1] : undefined;
      if (!item) fail(`usage: job check <id> done <number> "<proof>"\n${(j.items ?? []).map((c, idx) => `  ${idx + 1}. ${c.done ? '[x] ' : '[ ] '}${c.text}`).join('\n') || '  no checklist items'}`);
      const proof = rest.slice(3).join(' ').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
      if (!proof) fail('Say how you verified it: job check <id> done <number> "<proof>"');
      const items = (j.items ?? []).map((c) => (c === item ? { ...c, done: true, doneAt: Date.now(), proof } : c));
      put({ ...j, items, updatedAt: j.status === 'done' ? j.updatedAt : Date.now() });
      const left = items.filter((c) => !c.done).length;
      console.log(`Checked off (${n}) on ${j.id}: ${item!.text}.${left ? ` ${left} left.` : ' Checklist complete.'}`);
      break;
    }
    fail('usage: job check <id> add "<item>" | job check <id> done <number> "<proof>"');
  }
  case 'wait': {
    const proof = takeOnlyOwner(rest);
    // A post: the button carries the exact text and where it goes, and the owner's Approve gives
    // the one-time pass, so they never have to click twice.
    let words = proof.rest;
    const flag = (name: string) => {
      const i = words.indexOf(name);
      if (i < 0) return undefined;
      const v = words[i + 1] ?? '';
      words = [...words.slice(0, i), ...words.slice(i + 2)];
      return v;
    };
    const postText = flag('--text');
    const postTarget = flag('--target');
    const urgent = flag('--urgent'); // shown at once, not at the owner's 09:00 / 17:00 list (src/team/ask-list.ts)
    const j = find(words[0]);
    const what = words.slice(1).join(' ').trim();
    if (!what) fail('usage: job wait <id> "<the one thing the owner must do>" --why <reason> --tried "<what was tried>" [--urgent "<why it can\'t wait for the 09:00 / 17:00 list>"]');
    if (urgent !== undefined && urgent.trim().length < 8) fail('--urgent needs the reason it can\'t wait for the owner\'s 09:00 / 17:00 list: --urgent "<why it can\'t wait>".');
    // Only the owner's things reach the owner (src/team/only-owner.ts).
    const refused = checkOnlyOwner(proof.why, proof.tried, what);
    if (refused) fail(`Not waiting on the owner: ${j.id} stays active.\n${refused}`);
    const isPost = proof.why!.trim().toLowerCase() === 'post';
    if (isPost && (!postText?.trim() || !normTarget(postTarget)))
      fail(`Not waiting on the owner: ${j.id} stays active.\nA post needs its exact text and where it goes on the button, so their Approve can let it through: job wait ${j.id} "<what the owner approves>" --why post --tried "<...>" --text "<the exact text>" --target <owner/repo#N, owner/repo for a new issue, or the page URL>`);
    const { holdFor: _hf, holdUntil: _hu, ...unheld } = j;
    dropWatch(j.id);
    put({ ...unheld, status: 'waiting', waitingFor: what.slice(0, 300), updatedAt: Date.now(), lastNudge: undefined, nudgesToday: 0 });
    // The owner never types commands or chats for a yes: it's a button over the room lead's head.
    let folder = j.room;
    try {
      folder = realpathSync(j.room);
    } catch {
      /* keep as written */
    }
    const asks = updateAsks(asksPath(MANAGER_NOTES_DIR), (all) => addAsk(all, folder, what, Date.now(), undefined, undefined, j.id, undefined, false, undefined, { why: proof.why!.trim().toLowerCase(), tried: proof.tried!.slice(0, 400), ...(urgent ? { urgent } : {}), ...(isPost ? { post: postText, target: normTarget(postTarget) } : {}) }));
    const rides = asks.find((a) => a.forJob === j.id);
    const isManager = (f: string) => f === realpathSync(MANAGER_DIR);
    if (rides) {
      const held = waitsForList(rides, isManager) ? ` ${heldLine(rides.since ?? rides.createdAt)}` : '';
      console.log(`${j.id} is waiting on the owner: ${what}. The room already has its own question over its head ("${rides.question.slice(0, 80)}"), so the owner sees only that one.${held} Their answer goes to the room and puts the job back to work. Don't also ask them in chat. The office checks ${CHECK_EVERY} whether it's done; when it is: job go ${j.id}`);
      break;
    }
    const mine = asks.find((a) => a.job === j.id);
    if (mine && waitsForList(mine, isManager)) {
      console.log(`${j.id} is waiting on the owner: ${what}. ${heldLine(mine.since ?? mine.createdAt)} Approve is typed into the room's chat and puts the job back to work. The office checks ${CHECK_EVERY} whether it's done; when it is: job go ${j.id}`);
      break;
    }
    console.log(`${j.id} is waiting on the owner: ${what}. The owner sees it as an Approve / No button over the room's head; Approve is typed into the room's chat and puts the job back to work. Don't also ask them in chat. The office checks ${CHECK_EVERY} whether it's done; when it is: job go ${j.id}`);
    break;
  }
  case 'hold': {
    const j = find(rest[0]);
    const i = rest.indexOf('--until');
    const what = (i < 0 ? rest.slice(1) : rest.slice(1, i)).join(' ').trim();
    const until = i < 0 ? undefined : parseUntil(rest.slice(i + 1).join(' '), Date.now());
    if (!what || i < 0) fail('usage: job hold <id> "<what we are waiting for>" --until <time>   (time: 03:00 | "2026-11-08 03:00" | "in 3h")');
    if (!until) fail('Could not read --until, or it is not within the next 14 days. Use 03:00, "2026-11-08 03:00" or "in 3h".');
    const { waitingFor: _w, ...held } = j;
    put({ ...freshStart(held), status: 'active', holdFor: what.slice(0, 300), holdUntil: until!, updatedAt: Date.now(), lastNudge: undefined, nudgesToday: 0, stuckDay: undefined });
    updateAsks(asksPath(MANAGER_NOTES_DIR), (all) => all.filter((a) => a.job !== j.id));
    const watch = holdWatch(j.id, j.title, what.slice(0, 300), until!, JOB_CLI);
    saveSchedule(SCHEDULE, [...loadSchedule(SCHEDULE).filter((t) => t.id !== watch.id), watch]);
    console.log(`${j.id} is held until ${new Date(until!).toLocaleString('en-GB')}: waiting for ${what}. No nudges and no button for the owner; it resumes by itself then. Tiny HQ added a watch for it to the timetable ("${watch.title}"): the checker looks once, when the hold ends, and the watch goes when the job does. To end the hold early: job go ${j.id}`);
    break;
  }
  case 'rank': {
    // The owner's order for the 5-hour guard (src/team/five-hour.ts): 1 goes first. "none" clears it.
    const j = find(rest[0]);
    const n = rest[1] === 'none' ? undefined : Number(rest[1]);
    if (rest[1] !== 'none' && (!Number.isInteger(n) || n! < 1 || n! > 99)) fail('usage: job rank <id> <1-99|none>   (1 goes first when the 5-hour guard lets only some rooms work)');
    const { rank: _r, ...back } = j;
    put({ ...back, ...(n !== undefined ? { rank: n } : {}), updatedAt: Date.now() });
    console.log(n !== undefined ? `${j.id} is #${n}: when the 5-hour window runs low, its room keeps working before unranked or later-ranked ones.` : `${j.id} has no rank now.`);
    break;
  }
  case 'go': {
    const j = find(rest[0]);
    const { waitingFor: _w, holdFor: _hf, holdUntil: _hu, stuckDay: _sd, noSessionDay: _nd, ...back } = j;
    put({ ...freshStart(back), status: 'active', updatedAt: Date.now(), lastNudge: undefined, nudgesToday: 0 });
    updateAsks(asksPath(MANAGER_NOTES_DIR), (all) => all.filter((a) => a.job !== j.id));
    dropWatch(j.id);
    console.log(`${j.id} is active again.`);
    break;
  }
  case 'owe': {
    const j = find(rest[0]);
    const what = rest.slice(1).join(' ').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!what) fail('usage: job owe <id> "<what you promised>"');
    if (openOwed(j).some((o) => o.what.toLowerCase() === what.toLowerCase())) {
      console.log(`Already owed on ${j.id}: ${what}`);
      break;
    }
    if (openOwed(j).length >= MAX_OWED) fail(`${j.id} already has ${MAX_OWED} undelivered promises on it: deliver some first.`);
    const before = j.owed ?? [];
    const owed = trimOwed([...before, { what, at: Date.now() }]);
    put({ ...j, owed, updatedAt: Date.now(), ...(j.status === 'done' ? { status: 'active' as const } : {}) });
    console.log(`Owed on ${j.id} (${owed.length}): ${what}. The job can't be marked done until you deliver it and run: job delivered ${j.id} ${owed.length} "<where it is>"`);
    if (owed.length < before.length + 1) console.log(`Old delivered items were cleared, so the numbers changed. Still owed: ${owed.map((o, i) => (o.delivered ? '' : `(${i + 1}) ${o.what.slice(0, 80)}`)).filter(Boolean).join('; ')}`);
    break;
  }
  case 'delivered': {
    const j = find(rest[0]);
    const n = Number(rest[1]);
    const item = Number.isInteger(n) && n >= 1 ? j.owed?.[n - 1] : undefined;
    if (!item) fail(`usage: job delivered <id> <number> "<where it is>"\n${(j.owed ?? []).map((o, i) => `  ${i + 1}. ${o.delivered ? '(delivered) ' : ''}${o.what}`).join('\n') || '  nothing owed'}`);
    const how = rest.slice(2).join(' ').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!how) fail('Say where it is (a file path, the message you sent, a link): job delivered <id> <number> "<where it is>"');
    put({ ...j, owed: (j.owed ?? []).map((o) => (o === item ? { ...o, delivered: Date.now(), how } : o)), updatedAt: j.status === 'done' ? j.updatedAt : Date.now() }); // a done job keeps its time, so its check isn't sent twice
    const left = openOwed(j).filter((o) => o !== item).length; // not "- 1": this one may already have been delivered
    console.log(`Delivered on ${j.id}: ${item!.what}.${left ? ` Still owed: ${left}.` : ' Nothing else owed.'}`);
    break;
  }
  case 'ready': {
    const j = find(rest[0]);
    const desk = takeDesk();
    const proof = rest.slice(1).join(' ').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!proof) fail('usage: job ready <id> "<what you checked, how, and on which device>"');
    const itemsLeft = openItems(j);
    if (itemsLeft.length)
      fail(`Not ready: ${j.id} still has unchecked items:\n${itemsLeft.map((c) => `  ${(j.items ?? []).indexOf(c) + 1}. ${c.text}`).join('\n')}\nVerify each, run job check ${j.id} done <number> "<proof>", then job ready ${j.id} "<proof>".`);
    const owedNow = openOwed(j);
    if (owedNow.length)
      fail(`Not ready: ${j.id} still owes what was promised:\n${owedNow.map((o) => `  ${(j.owed ?? []).indexOf(o) + 1}. ${o.what}`).join('\n')}\nDeliver each, run job delivered ${j.id} <number> "<where it is>", then job ready ${j.id} "<proof>".`);
    // Sent back after its report was filed: the same report, updated in place, still counts.
    const noDesk = j.deskReport && !desk ? undefined : deskMissing(j, listDesk(DATA_DIR).reports, desk, CLI_NAME);
    if (noDesk) fail(`Not ready: ${noDesk.replace(` done ${j.id} --desk`, ` ready ${j.id} "<proof>" --desk`)}`);
    const { waitingFor: _w, holdFor: _hf, holdUntil: _hu, ...fin } = j;
    put({ ...fin, status: 'ready', readyProof: proof, ...(desk ? { deskReport: desk } : {}), updatedAt: Date.now() });
    updateAsks(asksPath(MANAGER_NOTES_DIR), (all) => all.filter((a) => a.job !== fin.id));
    dropWatch(j.id);
    console.log(`${j.id} is marked ready for verification. Once Tiny HQ's check passes, it closes to done automatically.`);
    break;
  }
  case 'done': {
    const desk = takeDesk();
    const j = find(rest[0]);
    if (j.status === 'done') {
      console.log(`${j.id} is already done.`); // no rewrite: Tiny HQ's work check (src/team/work-check.ts) reads it once
      break;
    }
    const itemsLeft = openItems(j);
    if (itemsLeft.length)
      fail(`Not done: ${j.id} still has unchecked items:\n${itemsLeft.map((c) => `  ${(j.items ?? []).indexOf(c) + 1}. ${c.text}`).join('\n')}\nVerify each, run job check ${j.id} done <number> "<proof>", then job done ${j.id}.`);
    const cwd = realpathSync(process.cwd());
    const settledAt = [MANAGER_DIR].some((d) => cwd === realpathSync(d) || cwd.startsWith(`${realpathSync(d)}/`)) ? Date.now() : undefined;
    // Your manager dropping a job Tiny HQ had stopped also drops what its check found missing.
    if (settledAt && isStopped(j) && j.owed) j.owed = j.owed.filter((o) => !o.check || o.delivered);
    const owedNow = openOwed(j);
    if (owedNow.length)
      fail(`Not done: ${j.id} still owes what was promised:\n${owedNow.map((o) => `  ${(j.owed ?? []).indexOf(o) + 1}. ${o.what}`).join('\n')}\nDeliver each, run job delivered ${j.id} <number> "<where it is>", then job done ${j.id}.`);
    // A job marked ready already carries its report.
    const noDesk = j.deskReport && !desk ? undefined : deskMissing(j, listDesk(DATA_DIR).reports, desk, CLI_NAME);
    if (noDesk) fail(`Not done: ${noDesk}`);
    const { waitingFor: _w, holdFor: _hf, holdUntil: _hu, ...fin } = j;
    // Your manager closes a job after looking at it, so Tiny HQ doesn’t check it over again.
    put({ ...fin, status: 'done', settledAt, ...(desk ? { deskReport: desk } : {}), updatedAt: Date.now() });
    updateAsks(asksPath(MANAGER_NOTES_DIR), (all) => all.filter((a) => a.job !== fin.id));
    dropWatch(j.id);
    console.log(settledAt ? `${j.id} is done.` : `${j.id} is done. Once the room is quiet, Tiny HQ checks the work against the owner's words and sends it back if something is missing.`);
    break;
  }
  case 'show': {
    const j = find(rest[0]);
    console.log(describeJobs([j], base));
    const bp = briefPath(MANAGER_NOTES_DIR, j.id);
    try {
      const brief = readFileSync(bp, 'utf8');
      console.log(`\n${brief}`);
      const empty = emptySections(brief);
      if (empty.length) console.log(`\n(Brief still empty: ${empty.join(', ')}. Ask the manager.)`);
    } catch {
      console.log(`\nNo brief yet at ${bp}.`);
    }
    break;
  }
  case 'note': {
    const j = find(rest[0]);
    const text = rest.slice(1).join(' ').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 500);
    if (!text) fail('usage: job note <id> "<what happened>"');
    const bp = briefPath(MANAGER_NOTES_DIR, j.id);
    if (!existsSync(bp)) {
      mkdirSync(dirname(bp), { recursive: true, mode: 0o700 });
      writeFileSync(bp, briefTemplate(j), { mode: 0o600 });
    }
    const stamp = new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    appendFileSync(bp, `- ${stamp}: ${text}\n`);
    console.log(`Noted in ${bp}.`);
    break;
  }
  case 'remove':
    find(rest[0]);
    updateJobs(path, (all) => all.filter((x) => x.id !== rest[0]));
    dropWatch(rest[0]!);
    console.log(`Removed ${rest[0]}.`);
    break;
  default:
    fail('usage: job list | propose ... | add ... | check <id> add|done ... | show <id> | note <id> "<what>" | wait <id> "<what>" --why <reason> --tried "<what>" | hold <id> "<what>" --until <time> | go <id> | owe <id> "<what>" | delivered <id> <n> "<where>" | ready <id> "<proof>" | done <id> | remove <id>');
}
