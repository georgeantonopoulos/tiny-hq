import { onReveal } from './bubbles.ts';
import { renderLinks } from './quick-links.ts';
import type { Room } from '../../src/office/layout.ts';
import { Api, AuthError, forgetToken, isRemote, takeToken } from './api.ts';
import { Office, ago } from './office.ts';
import { TerminalPanel } from './terminal.ts';
import { Board } from './board.ts';
import { Timetable } from './timetable.ts';
import { RoomPage } from './room-page.ts';
import { Desk } from './desk.ts';
import { renderUsage, wireMic } from './topbar.ts';
import { startHappenings, type Gag } from './whimsy.ts';
import { rollOuting, type Outing } from './outings.ts';
import { Sound, wireSoundSwitch } from './sound.ts';
import { wireAwakeSwitch } from './awake.ts';
import { wireAnimSwitch } from './anim-switch.ts';
import { Strip } from './strip.ts';
import { darker, lookFor, MANAGER_TIE, paintCanvas, personPixels, withRoomLook } from './sprites.ts';

const MANAGER_WHO = { personality: 'Runs Tiny HQ: hands out the jobs, keeps the whiteboard, and reports back.', palette: { skin: '#e8b48f', hair: '#6b4a2f', shirt: '#3f6fb5' } };

const $ = (id: string) => document.getElementById(id) as HTMLElement;

const MANAGER_LINES = (owner: string): string[] => [
  `Morning, ${owner}. Let's circle back on everything.`,
  'Whiteboard is clean. For now. It knows what it did.',
  'Mug is full. Synergy is high. The plant is cautiously optimistic.',
  `Door is open, ${owner}. Metaphorically. The actual door is shy.`,
  `Welcome back, ${owner}. The coffee machine has prepared a short presentation.`,
];


// The locked door. Over Tailscale it explains pairing (a new phone, or one
// that was forgotten or not used for 30 days).
function showLocked(): void {
  if (isRemote()) {
    $('locked-how').textContent = "This device isn't paired (or was forgotten). On the Mac, in ~/.tiny-hq/app, make a pairing link and open it here within 10 minutes:";
    $('locked-cmd').textContent = 'tiny-hq pair';
  }
  $('locked').classList.remove('hidden');
}

async function start(): Promise<void> {
  const token = await takeToken();
  if (!token) return showLocked();
  const api = new Api(token);
  // A path in a bubble or on a button opens Finder there.
  onReveal((path) => void api.reveal(path));
  const office = new Office();
  const terminal = new TerminalPanel(api, () => requestAnimationFrame(() => office.relayout()));
  // Each tab wears its person's colour from the floor (The manager's blue, each lead's shirt).
  terminal.colourFor = (path) => {
    const f = office.current;
    if (!f) return undefined;
    if (path === managerPath) return f.agents.find((a) => a.id === 'manager')?.palette.shirt;
    return f.rooms.find((r) => r.project?.path === path)?.lead?.palette.shirt;
  };
  // The room whose chat tab is open gets a ring in the tab's colour on the floor.
  terminal.onOpenTab = (path, colour) => {
    const f = office.current;
    const id = !path || !f ? undefined : path === managerPath ? f.rooms.find((r) => r.kind === 'manager')?.id : f.rooms.find((r) => r.project?.path === path)?.id;
    office.showOpenTab(id, colour);
  };
  const card = $('card');
  let managerPath = '';
  let sessions: Record<string, 'busy' | 'idle'> = {};
  let waiting: Record<string, { kind: string; text: string }> = {}; // blocked rooms: what they wait on

  // The room card: who works here, what they're doing, which model, and the way in.
  function showCard(room: Room): void {
    card.replaceChildren();
    const el = (tag: string, cls = '', text = '') => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text) e.textContent = text;
      return e;
    };
    const x = el('button', 'card-x', '×') as HTMLButtonElement;
    x.title = 'Close';
    x.onclick = () => card.classList.add('hidden');
    card.append(x);
    if (room.kind === 'archive') {
      card.append(el('h2', '', room.name), el('p', 'card-quip', `${room.count} quieter projects are filed here. They get a room when they get busy again.`));
      card.classList.remove('hidden');
      return;
    }
    if (room.kind === 'lounge') {
      card.append(el('h2', '', room.name), el('p', 'card-quip', 'Nobody has a job in here. Everyone is welcome, the coffee is free, and the manager is always "just popping in".'));
      card.classList.remove('hidden');
      return;
    }
    const isManager = room.kind === 'manager';
    const id = isManager ? 'manager' : `lead:${room.id}`;
    const who = isManager ? { name: managerName(), ...MANAGER_WHO } : room.lead;
    // Header: their face, their name, and where they work.
    const head = el('div', 'card-head');
    const face = document.createElement('canvas');
    face.width = 36;
    face.height = 48;
    face.className = 'card-face';
    if (who) paintFace(face, who, isManager, room);
    const title = el('div', 'card-title');
    title.append(el('h2', '', who?.name ?? room.name), el('div', 'card-where', isManager ? 'Manager · the whole office' : `${room.name} · ${shortPath(room.project?.path ?? '')}`));
    head.append(face, title);
    card.append(head);
    if (who?.personality) card.append(el('p', 'card-quip', who.personality));
    // What they're up to right now.
    const st = sessions[id];
    const wait = waiting[id];
    const chip = el(
      'div',
      `card-status ${wait ? 'blocked' : (st ?? 'off')}`,
      wait ? `Blocked, waiting for you: ${wait.text}` : st === 'busy' ? 'Working now' : st === 'idle' ? 'At their desk, waiting for you' : 'Not in yet: opening the room starts them',
    );
    card.append(chip);
    // Tasks your manager proposed for this room, each with its Go: your manager tells you a proposal
    // waits on the room's card, so the card must show a button for it.
    if (!isManager && room.project) {
      const box = el('div', 'card-proposals');
      card.append(box);
      const folder = room.project.path;
      void api.board().then((b) => {
        if ('error' in b) return;
        const mine = (b.jobs ?? []).filter((j) => j.status === 'proposed' && (j.folder ? j.folder === folder : j.room === room.name));
        for (const j of mine) {
          const row = el('div', 'card-proposal');
          row.append(el('div', 'card-proposal-title', `Proposed: ${j.title}`), el('div', 'card-proposal-done', j.done));
          const btns = el('div', 'row');
          const go = el('button', '', 'Go') as HTMLButtonElement;
          const no = el('button', 'ghost', 'Not now') as HTMLButtonElement;
          const say = el('div', 'card-note');
          go.onclick = async () => {
            go.disabled = no.disabled = true;
            say.textContent = 'Starting…';
            const r = await api.boardStart(j.id);
            if ('error' in r) {
              go.disabled = no.disabled = false;
              say.textContent = r.error;
              return;
            }
            say.textContent = 'Started in the room.';
            btns.remove();
          };
          no.onclick = async () => {
            go.disabled = no.disabled = true;
            const r = await api.boardDismiss(j.room, j.title, j.id);
            if ('error' in r) {
              go.disabled = no.disabled = false;
              say.textContent = r.error;
              return;
            }
            row.remove();
          };
          btns.append(go, no);
          row.append(btns, say);
          box.append(row);
        }
      });
    }
    if (room.project) {
      const pr = room.project;
      const facts = [pr.language, `${pr.recentSessions} chats this month`, `active ${ago(pr.lastActive)}`].filter(Boolean).join(' · ');
      const meta = el('div', 'card-meta', facts);
      const gh = /github\.com[/:]([^/]+\/[^/.]+)/.exec(pr.remote ?? '');
      if (gh) {
        const a = el('a', '', 'GitHub ↗') as HTMLAnchorElement;
        a.href = `https://github.com/${gh[1]}`;
        a.target = '_blank';
        a.rel = 'noopener';
        meta.append(document.createTextNode(' · '), a);
      }
      card.append(meta);
    }
    // Which model their Claude runs on.
    const modelRow = el('div', 'card-models');
    modelRow.append(el('span', 'card-label', 'Model'));
    const note = el('div', 'card-note');
    if (isManager) modelRow.append(el('span', 'seg on pinned', 'Opus · pinned'));
    else {
      const current = room.model ?? 'opus';
      for (const m of ['opus', 'sonnet', 'haiku'] as const) {
        const b = el('button', `seg${m === current ? ' on' : ''}`, m[0]!.toUpperCase() + m.slice(1)) as HTMLButtonElement;
        b.onclick = async () => {
          for (const o of modelRow.querySelectorAll('.seg')) o.classList.toggle('on', o === b);
          note.textContent = 'Telling them…';
          const r = await api.setModel(room.project!.path, m);
          if ('error' in r) note.textContent = r.error;
          else {
            room.model = m;
            office.setModel(id, m);
            note.textContent = r.applied === 'now' ? `Switched: they're on ${b.textContent} now.` : st === 'busy' ? `They're mid-task: ${b.textContent} from their next conversation.` : `Their next conversation starts on ${b.textContent}.`;
          }
        };
        modelRow.append(b);
      }
    }
    card.append(modelRow, note);
    // The way in.
    const actions = el('div', 'row');
    const path = isManager ? managerPath : room.project!.path;
    const label = isManager ? `Talk to ${managerName()}` : 'Open Claude';
    const open = el('button', '', label) as HTMLButtonElement;
    open.onclick = () => {
      card.classList.add('hidden');
      void terminal.open(path, isManager ? managerName() : `${who?.name.split(' ')[0] ?? room.name} · ${room.name}`);
    };
    const fresh = el('button', 'ghost', 'New conversation') as HTMLButtonElement;
    fresh.onclick = () => {
      card.classList.add('hidden');
      void terminal.open(path, isManager ? managerName() : `${who?.name.split(' ')[0] ?? room.name} · ${room.name}`, 'new');
    };
    actions.append(open, fresh);
    card.append(actions);
    card.classList.remove('hidden');
  }

  // ~/Dev/x instead of /Users/owner/Dev/x.
  const shortPath = (p: string) => p.replace(/^\/Users\/[^/]+/, '~');

  // The manager's name, as the owner chose it in setup.
  const managerName = () => office.current?.names?.manager ?? 'Manager';

  // Who a person id is, as the owner sees them on the floor.
  const nameOf = (id: string): string => {
    if (id === 'manager') return managerName();
    const room = office.current?.rooms.find((r) => `lead:${r.id}` === id);
    return room?.lead?.name.split(' ')[0] ?? room?.name ?? id;
  };

  // The same face on their card and in the top bar.
  const paintFace = (canvas: HTMLCanvasElement, who: NonNullable<Room['lead']>, isManager: boolean, room?: Room): void =>
    paintCanvas(canvas, personPixels(who.palette, isManager ? MANAGER_TIE : darker(who.palette.shirt), 'idle', isManager ? lookFor('Manager') : withRoomLook(lookFor(who.name), office.characterOf(room?.project?.path))));
  const strip = new Strip($('strip'), (id) => office.visit(id), (id, canvas) => {
    const room = office.current?.rooms.find((r) => id === `lead:${r.id}`);
    const who = id === 'manager' ? { name: managerName(), ...MANAGER_WHO } : room?.lead;
    if (!who) return false;
    paintFace(canvas, who, id === 'manager', room);
    return true;
  });
  office.onWaiting = () => strip.show(office.waiting(), office.working());

  const handlers = {
    onRoom: (room: Room) => showCard(room),
    onManager: () => {
      const room = office.current?.rooms.find((r) => r.kind === 'manager');
      if (room) showCard(room);
    },
    onBoard: () => {
      card.classList.add('hidden');
      void api.board().then((notes) => board.show(office.current, sessions, notes));
    },
    onTimetable: () => {
      card.classList.add('hidden');
      void timetable.show();
    },
    onRoomPage: (folder: string, n: number, name: string) => {
      card.classList.add('hidden');
      void roomPage.open(folder, n, name);
    },
    onDesk: () => {
      card.classList.add('hidden');
      void desk.show();
    },
    onCoffee: () => {
      card.classList.add('hidden');
      void api.coffee().then((b) => {
        if ('error' in b) return desk.showPage('Coffee room board', b.error, '');
        const when = b.lastAt ? `last post ${ago(b.lastAt)}` : 'no post yet';
        desk.showBoard(`${b.tips} tips${b.twoRooms ? ' from two or more rooms' : ''}${b.waiting ? ` (${b.waiting} more wait for a second room)` : ''} · ${when} · × removes one for good`, b.list ?? [], (id) => api.coffeeRemove(id), b.waiting ? 'Nothing yet: no tip has come up in two rooms.' : undefined);
      });
    },
    onEmpty: () => card.classList.add('hidden'),
  };
  const board = new Board();
  board.onAction = async (room, next) => {
    const r = await api.boardAction(room, next);
    return 'error' in r ? r.error : null;
  };
  board.onDismiss = async (room, text, job) => {
    const r = await api.boardDismiss(room, text, job);
    return 'error' in r ? r.error : null;
  };
  board.onGoal = async (folder, goal) => {
    const r = await api.boardGoal(folder, goal);
    return 'error' in r ? r.error : null;
  };
  board.onStart = async (jobId) => {
    const r = await api.boardStart(jobId);
    return 'error' in r ? r.error : null;
  };
  board.onBringBack = async (room, text) => {
    const r = await api.boardDismiss(room, text, undefined, true);
    return 'error' in r ? r.error : null;
  };
  const timetable = new Timetable(api);
  const roomPage = new RoomPage((folder, n) => api.roomPage(folder, n));
  const desk = new Desk(api);
  desk.onRead = () => void pollOnce().catch(() => undefined);

  await office.mount($('floor'), handlers);
  // A link straight to a report (…/#desk=<id>, e.g. from the manager on the phone) opens it.
  const deskLink = /(?:^#|&)desk=([a-z0-9]{8,16})/.exec(location.hash)?.[1];
  if (deskLink) void desk.open(deskLink);

  async function load(refresh: boolean): Promise<void> {
    $('status').textContent = refresh ? 'Re-scanning projects…' : 'Taking the register…';
    const floor = await api.floor(refresh);
    managerPath = (floor as typeof floor & { managerPath?: string }).managerPath ?? '';
    office.render(floor, handlers);
    terminal.renderTabs(); // colours come from the floor
    // The office's own name on the sign (settings), in the top bar and the tab.
    const officeName = floor.names?.office ?? 'Tiny HQ';
    $('office-name').textContent = officeName;
    document.title = officeName;
    office.showSessions(sessions);
    const projects = floor.rooms.filter((r) => r.kind === 'project').length;
    const archived = floor.rooms.find((r) => r.kind === 'archive')?.count ?? 0;
    $('status').textContent = ''; // the strip beside it says who needs the owner
    $('refresh').title = `Re-scan projects (${projects} project rooms${archived ? ` · ${archived} in the archive` : ''}, scanned ${ago(floor.generatedAt)})`;
  }

  // Who's working: checked while the page is open and visible, never in the background.
  // The manager's latest reply goes in their speech bubble once, when it's new.
  const heard: Record<string, string> = {};
  let firstPoll = true;
  // Office sounds: quiet chimes for news, questions and finished jobs (src: sound.ts).
  const sound = new Sound();
  wireSoundSwitch($('sound') as HTMLButtonElement, sound);
  wireAwakeSwitch($('awake') as HTMLButtonElement, (on) => api.awake(on));
  // Animations: off by default (a still office is calmer to work beside), on with the switch; remembered per browser.
  wireAnimSwitch($('anim') as HTMLButtonElement, (on) => office.setAnimated(on));
  const asksSeen = new Set<string>(); // every question ever seen: one that comes back never chimes twice
  let lastDone = 0; // the latest job finish seen
  // Back from a hidden tab: catch up silently (what changed meanwhile may be hours old).
  let quietCatchUp = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) quietCatchUp = true;
    // Back on the tab: check at once, so an office update reloads the page before the owner clicks
    // anything (a tab left in the background otherwise keeps running old code for a while).
    else void poll().catch(() => undefined);
  });
  let polling = false;
  async function poll(): Promise<void> {
    if (document.hidden || polling) return; // never stack checks if the Mac is slow to answer
    polling = true;
    try {
      await pollOnce();
    } finally {
      polling = false;
    }
  }
  let coffeeSeen = 0;
  let matchSeen = 0;
  let pageBuild = '';
  // Only a field with text in it holds back a reload: focus alone stays on the chat box after a
  // line is sent, so the page would keep running old code indefinitely.
  const isTyping = (): boolean => {
    const a = document.activeElement as HTMLElement | null;
    if (!a) return false;
    if (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') return (a as HTMLInputElement).value.trim() !== '';
    return a.isContentEditable && (a.textContent ?? '').trim() !== '';
  };
  async function pollOnce(): Promise<void> {
    const r = await api.sessions().catch((err: unknown) => {
      if (err instanceof AuthError) throw err;
      return null;
    });
    if (!r) return;
    // The office was updated since this page loaded: reload it, so it never runs old code against
    // the new office (an old tab could show every desk report as gone). Not while the owner is
    // typing; then on the next poll after they stop.
    if (r.build) {
      if (!pageBuild) pageBuild = r.build;
      else if (r.build !== pageBuild && !isTyping()) return location.reload();
    }
    sessions = r.sessions;
    waiting = r.waiting;
    office.showSessions(sessions);
    office.showModels(r.models); // a /model typed in a room's chat shows on its badge and card
    office.showDesk(r.deskUnread);
    // A coffee post in the last 10 minutes that hasn't been shown yet: the room that posted walks over.
    if (r.coffee && r.coffee.at !== coffeeSeen) {
      if (Date.now() - r.coffee.at < 10 * 60_000) office.coffeeBreak(r.coffee.who, new Date(r.coffee.at).toISOString());
      coffeeSeen = r.coffee.at;
    }
    // A table tennis match called in the last 10 minutes (manager/pingpong): two idle people play.
    if (r.pingpong && r.pingpong.at !== matchSeen) {
      if (Date.now() - r.pingpong.at < 10 * 60_000 && office.tableTennis(r.pingpong.players)) noteOuting('pingpong', r.pingpong.at);
      matchSeen = r.pingpong.at;
    }
    // Someone needs the owner's yes: Approve / No over their head.
    office.showAsks(r.asks, async (askId, answer) => {
      const res = await api.answer(askId, answer);
      return 'error' in res ? res.error : null;
    }, (sha) => api.askStill(sha));
    // A sound for what's new since the last look: a question over a news chime, a finished job over both.
    // A held question (a clock, not urgent) makes no sound: it comes with the owner's list.
    const askIds = Object.values(r.asks ?? {}).filter((a) => !a.held).map((a) => a.id);
    // Stopped on a permission prompt in their room: a hand over their head until it's answered.
    const newlyBlocked = office.showBlocked(Object.fromEntries(Object.entries(waiting).map(([id, w]) => [id, w.text])));
    const newQuestion = askIds.some((id) => !asksSeen.has(id)) || newlyBlocked.length > 0;
    for (const id of askIds) asksSeen.add(id);
    const newDone = !firstPoll && !!r.lastDone && r.lastDone > lastDone;
    if (r.lastDone && r.lastDone > lastDone) lastDone = r.lastDone;
    let newNews = false;
    for (const [id, line] of Object.entries(r.said)) {
      office.pictures(id, line.at, line.images ?? 0, (who, i) => api.saidImage(who, i));
      if (heard[id] === line.at) continue;
      if (!firstPoll) newNews = true;
      heard[id] = line.at;
      if (firstPoll) {
        // Page just opened: a "!" over whoever has something the owner hasn't read.
        office.update(id, line.text, line.at);
        continue;
      }
      // Sent to someone on the floor: they walk over with it.
      if (line.to) office.deliver(id, line.to, line.text, line.at);
      else office.heard(id, line.text, line.at);
      terminal.activity(`${nameOf(id)}: ${line.text}`);
    }
    if (firstPoll || quietCatchUp) {
      // The first look, or the first after a hidden spell: everything here is old news.
      sound.arm();
      quietCatchUp = false;
    } else if (newDone) sound.play('done');
    else if (newQuestion) sound.play('question');
    else if (newNews) sound.play('message');
    firstPoll = false;
    // A "…" over whoever is working right now.
    office.keepBubbles(sessions);
    // While a terminal covers the floor, its header says who's working.
    const working = Object.entries(sessions).filter(([, st]) => st === 'busy').map(([id]) => nameOf(id));
    terminal.working(working);
  }

  $('refresh').addEventListener('click', () => void load(true).catch(fail));
  // The usage board, re-read every minute (the office reads the usage meter every 5).
  const usage = () => void api.usage().then((m) => renderUsage($('usage'), m));
  usage();
  setInterval(usage, 60_000);
  // The one microphone: the browser turns speech into text, and the words go to the manager.
  wireMic($('mic') as HTMLButtonElement, (text) => api.say(text), (text) => ($('status').textContent = text), (on) => sound.play(on ? 'micOn' : 'micOff'));
  window.addEventListener('resize', () => office.fit());
  // Each room's flair (written by Tiny HQ for each project); re-read every 10 minutes, and a
  // change redraws the floor where it is.
  office.setFlair(await api.flair());
  setInterval(() => void api.flair().then((f) => office.setFlair(f)), 60_000); // a room that styles itself shows its change within a minute
  await load(false);
  terminal.restore(); // back in the session the owner was last in
  const lines = MANAGER_LINES(office.current?.names?.owner ?? 'friend');
  office.say(lines[Math.floor(Math.random() * lines.length)]!, 6000);
  void poll().catch(fail);
  setInterval(() => void poll().catch(fail), 5_000);
  // The quick links along the bottom of the floor; re-read every 10 minutes (icons arrive late).
  const links = () => void api.links().then((l) => renderLinks($('dock'), l, location.hostname, (n) => api.launchLink(n)));
  links();
  setInterval(links, 10 * 60_000);
  // Little happenings on the floor, never over anything real; Haiku's written ones re-read hourly.
  let gags: Gag[] = [];
  const readGags = () => void api.gags().then((g) => (gags = g));
  readGags();
  setInterval(readGags, 60 * 60_000);
  startHappenings({
    cast: () => office.cast(),
    gags: () => gags,
    // About every other happening gets its little boing.
    happen: (h) => {
      const shown = office.happen(h.id, h.text, h.prop, h.anim);
      if (shown && Math.random() < 0.5) sound.play('whimsy');
      return shown;
    },
    isFree: (id) => office.isFree(id),
  });
  // The floor's own outings (outings.ts): a roll a minute for a table tennis match or the food
  // truck or a coffee chat, only while the page is in view, so a hidden tab doesn't use them up.
  setInterval(() => {
    if (document.hidden) return;
    const kind = rollOuting(new Date(), lastOutings(), Math.random);
    if (!kind) return;
    const came = kind === 'pingpong' ? office.tableTennis(undefined, true) : kind === 'truck' ? office.foodTruck() : office.coffeeChat();
    if (came) noteOuting(kind);
  }, 60_000);
  // From the browser's console: office.foodTruck(), office.tableTennis(), office.coffeeChat().
  Object.assign(window, { office });
  document.addEventListener('visibilitychange', () => void poll().catch(fail));
}

// When each outing last came, kept in this browser so a reload doesn't bring them straight back.
const OUTINGS_KEY = 'office.outings';
function lastOutings(): Partial<Record<Outing, number>> {
  try {
    return JSON.parse(localStorage.getItem(OUTINGS_KEY) ?? '{}') as Partial<Record<Outing, number>>;
  } catch {
    return {};
  }
}
function noteOuting(kind: Outing, at = Date.now()): void {
  try {
    localStorage.setItem(OUTINGS_KEY, JSON.stringify({ ...lastOutings(), [kind]: at }));
  } catch {
    // private mode: outings just come a little more often
  }
}

// Over Tailscale the page never throws its key away: it is replaced only by a new pairing link, so
// a refusal or an unreachable Mac (asleep, VPN, office restarting) ends in a reload that tries
// again, not in a device that has to be paired again.
let retrying = false;
function fail(err: unknown): void {
  const msg = String((err as Error)?.message ?? err);
  $('status').textContent = `Something went wrong: ${msg}`;
  if (err instanceof AuthError) {
    if (!isRemote()) forgetToken();
    showLocked();
  }
  if (isRemote() && !retrying) {
    retrying = true;
    setTimeout(() => location.reload(), err instanceof AuthError ? 60_000 : 15_000);
  }
}

start().catch(fail);
