// Your manager's whiteboard: a calm, scannable board with three views:
// - Focus (default): only rooms with open tasks, proposed tasks, or a goal, in clean cards with 1-line task rows.
// - All rooms: compact 1-line rows for every room on the floor, with inline goal editing.
// - Activity & notes: last-24h stats, your manager's notebook archive, and dismissed items.
// Read from structured office data; no tokens.

import type { Floor } from '../../src/office/layout.ts';
import { dismissKey, parseNotebook, sectionFor, type Section } from './notebook.ts';
import type { BoardJob, DismissedItem } from './api.ts';

type BoardNotes = {
  notebook: string;
  updatedAt: number;
  jobs?: BoardJob[];
  dismissed?: DismissedItem[];
  goals?: Record<string, string>;
  shares?: Record<string, number>;
  office?: string[];
};

type Tab = 'focus' | 'rooms' | 'notes';

export class Board {
  private readonly el = document.getElementById('board')!;
  private readonly body = document.getElementById('board-body')!;
  private readonly meta = document.getElementById('board-meta')!;
  private activeTab: Tab = 'focus';

  // The owner clicks Action on a legacy notebook suggestion: your manager gets it as a job to hand out.
  onAction?: (room: string, next: string) => Promise<string | null>;
  // The owner clicks 1-click Go on a proposed task: starts directly in the room (no automatic goal steps).
  onStart?: (jobId: string) => Promise<string | null>;
  // The owner clicks × on a suggestion or task: drops it (and stops active work if already running).
  onDismiss?: (room: string, text: string, job?: string) => Promise<string | null>;
  // The owner sets or clears a room's goal (folder: the room's project folder).
  onGoal?: (folder: string, goal: string) => Promise<string | null>;
  // The owner brings a dismissed item back from the Dismissed list.
  onBringBack?: (room: string, text: string) => Promise<string | null>;

  constructor() {
    document.getElementById('board-close')!.onclick = () => this.hide();
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.hide(); // the dimmed backdrop
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.el.classList.contains('hidden')) this.hide();
    });
  }

  hide(): void {
    this.el.classList.add('hidden');
  }

  show(floor: Floor | undefined, sessions: Record<string, 'busy' | 'idle'>, notes: BoardNotes | { error: string }): void {
    this.el.classList.remove('hidden');
    if ('error' in notes) {
      this.meta.textContent = '';
      this.body.replaceChildren(p('muted', `Couldn't read the whiteboard: ${notes.error}`));
      return;
    }
    const allJobs = notes.jobs ?? [];
    const activeCount = allJobs.filter((j) => j.status !== 'proposed').length;
    const propCount = allJobs.filter((j) => j.status === 'proposed').length;
    const summaryParts = [
      activeCount ? `${activeCount} open` : null,
      propCount ? `${propCount} proposed` : null,
      notes.updatedAt ? `updated ${ago(notes.updatedAt)}` : null,
    ].filter(Boolean);
    this.meta.textContent = summaryParts.join(' · ');

    const floorRooms = (floor?.rooms ?? []).filter((r): r is typeof r & { project: NonNullable<typeof r.project> } => r.kind === 'project' && !!r.project);
    const goals = notes.goals ?? {};
    const jobsForRoom = (room: (typeof floorRooms)[number]) =>
      allJobs.filter((j) => (j.folder ? j.folder === room.project.path : j.room === room.name));
    const focusRooms = floorRooms
      .filter((r) => jobsForRoom(r).length > 0 || !!goals[r.project.path])
      .sort((a, b) => {
        const score = (r: (typeof floorRooms)[number]) => {
          const js = jobsForRoom(r);
          if (js.some((j) => j.status === 'waiting' && j.buttonUp !== false)) return 4;
          if (js.some((j) => j.status !== 'proposed')) return 3;
          if (js.length) return 2;
          return 1;
        };
        return score(b) - score(a);
      });

    const gone = new Set((notes.dismissed ?? []).map((d) => dismissKey(d.room, d.text)));
    const ui: CardUi = { onAction: this.onAction, onStart: this.onStart, onDismiss: this.onDismiss, onGoal: this.onGoal, gone };
    const sections = parseNotebook(notes.notebook);

    // Tab bar: Focus (default), All rooms, Activity & notes.
    const tabs = document.createElement('div');
    tabs.className = 'board-tabs';
    tabs.setAttribute('role', 'tablist');
    const content = document.createElement('div');
    content.className = 'board-view';

    const renderTab = (tab: Tab) => {
      this.activeTab = tab;
      for (const b of tabs.querySelectorAll('button')) {
        const on = b.dataset.tab === tab;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      }
      if (tab === 'focus') content.replaceChildren(renderFocus(focusRooms, floorRooms, allJobs, goals, sessions, notes.shares ?? {}, ui));
      else if (tab === 'rooms') content.replaceChildren(renderAllRooms(floorRooms, jobsForRoom, goals, sessions, notes.shares ?? {}, ui));
      else content.replaceChildren(renderNotes(notes, floorRooms, sections, ui, this.onBringBack));
    };

    const tabDefs: { id: Tab; label: string }[] = [
      { id: 'focus', label: `Focus (${focusRooms.length})` },
      { id: 'rooms', label: `All rooms (${floorRooms.length})` },
      { id: 'notes', label: 'Activity & notes' },
    ];
    for (const t of tabDefs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'board-tab';
      b.dataset.tab = t.id;
      b.setAttribute('role', 'tab');
      b.textContent = t.label;
      b.onclick = () => renderTab(t.id);
      tabs.append(b);
    }

    this.body.replaceChildren(tabs, content);
    renderTab(this.activeTab);
  }
}

interface CardUi {
  onAction?: (room: string, next: string) => Promise<string | null>;
  onStart?: (jobId: string) => Promise<string | null>;
  onDismiss?: (room: string, text: string, job?: string) => Promise<string | null>;
  onGoal?: (folder: string, goal: string) => Promise<string | null>;
  gone: Set<string>;
}

type ProjectRoom = NonNullable<Floor['rooms'][number]> & { project: NonNullable<Floor['rooms'][number]['project']> };

function renderFocus(
  focusRooms: ProjectRoom[],
  allRooms: ProjectRoom[],
  allJobs: BoardJob[],
  goals: Record<string, string>,
  sessions: Record<string, 'busy' | 'idle'>,
  shares: Record<string, number>,
  ui: CardUi,
): HTMLElement {
  const wrap = document.createElement('div');
  const placed = new Set<string>();
  const grid = document.createElement('div');
  grid.className = 'board-grid';

  for (const room of focusRooms) {
    const roomJobs = allJobs.filter((j) => (j.folder ? j.folder === room.project.path : j.room === room.name));
    for (const j of roomJobs) placed.add(j.id);
    const st = sessions[`lead:${room.id}`];
    const status = st === 'busy' ? 'working' : st === 'idle' ? 'in' : 'out';
    grid.append(focusCard(room, status, goals[room.project.path] ?? '', shares[room.project.path], roomJobs, ui));
  }

  // Off-floor open or proposed tasks (e.g. archived projects or Tiny HQ's own folder).
  const onFloorPaths = new Set(allRooms.map((r) => r.project.path));
  const extraJobs = allJobs.filter((j) => !placed.has(j.id) && (!j.folder || !onFloorPaths.has(j.folder)));
  if (extraJobs.length) {
    const c = document.createElement('section');
    c.className = 'board-tile';
    const head = document.createElement('div');
    head.className = 'board-tile-head';
    const h = document.createElement('h3');
    h.textContent = 'Office & other';
    head.append(h);
    c.append(head);
    const list = document.createElement('div');
    list.className = 'btask-list';
    for (const j of extraJobs) list.append(taskRow(j, ui, true));
    c.append(list);
    grid.append(c);
  }

  if (!grid.children.length) {
    wrap.append(p('board-empty', 'All clear — no open tasks, proposals, or goals right now. Switch to All rooms to set a goal.'));
    return wrap;
  }
  wrap.append(grid);
  return wrap;
}

function focusCard(
  room: ProjectRoom,
  status: 'working' | 'in' | 'out',
  goal: string,
  share: number | undefined,
  roomJobs: BoardJob[],
  ui: CardUi,
): HTMLElement {
  const c = document.createElement('section');
  c.className = 'board-tile';

  const head = document.createElement('div');
  head.className = 'board-tile-head';
  const dot = document.createElement('span');
  dot.className = `dot ${status}`;
  dot.title = status === 'working' ? 'Working now' : status === 'in' ? 'Session open' : 'Idle / closed';
  const h = document.createElement('h3');
  h.textContent = room.name;
  const meta = document.createElement('span');
  meta.className = 'board-tile-meta';
  const lead = room.lead?.name.split(' ')[0];
  const pct = share !== undefined && share >= 1 ? `${Math.round(share)}%` : null;
  meta.textContent = [lead, pct].filter(Boolean).join(' · ');
  if (share !== undefined) meta.title = shareText(share);
  head.append(dot, h, meta);
  c.append(head);

  c.append(goalRow(room.project.path, goal, ui.onGoal));

  const active = roomJobs.filter((j) => j.status !== 'proposed');
  const proposed = roomJobs.filter((j) => j.status === 'proposed');
  if (active.length || proposed.length) {
    const list = document.createElement('div');
    list.className = 'btask-list';
    for (const j of [...active, ...proposed]) list.append(taskRow(j, ui));
    c.append(list);
  } else {
    c.append(p('board-quiet', 'No active tasks yet — your manager can propose next steps for 1-click Go.'));
  }

  return c;
}

function taskPill(j: BoardJob): { label: string; tone: string } {
  if (j.status === 'proposed') return { label: 'Proposed', tone: 'proposed' };
  if (j.status === 'waiting') return j.buttonUp === false ? { label: 'No button up', tone: 'muted' } : { label: 'Needs you', tone: 'wait' };
  if (j.status === 'ready') return { label: 'Handed in', tone: 'muted' };
  if (j.holdFor && j.holdUntil) return { label: 'On hold', tone: 'muted' };
  return { label: 'Working', tone: 'active' };
}

function checkPill(j: BoardJob) {
  if (j.status === 'proposed') return;
  const c = j.check;
  if (!c) return j.status === 'ready' ? { label: 'Awaiting review', tone: 'wait' } : undefined;
  const labels = {
    full: 'Check passed', missing: 'Missing', eyes: 'Needs review', cant: 'Inconclusive', checking: 'Checking',
  };
  const gaps = c.missing ? (c.state === 'missing' ? ` · ${c.missing}` : ` · Earlier missing: ${c.missing}`) : '';
  const label = c.older && c.state === 'full' ? 'Recheck needed' : `${c.older ? 'Earlier · ' : ''}${labels[c.state]}${gaps}`;
  const tone = c.state === 'missing' || c.missing ? 'danger' : c.older ? 'wait' : c.state === 'full' ? 'ok' : c.state === 'checking' ? 'muted' : 'wait';
  return { label, tone };
}

function taskRow(j: BoardJob, ui: CardUi, showRoom = false): HTMLElement {
  const details = document.createElement('details');
  details.className = `btask ${j.status === 'proposed' ? 'is-proposed' : ''}`;

  const sum = document.createElement('summary');
  sum.className = 'btask-row';

  const pillInfo = taskPill(j);
  const pill = document.createElement('span');
  pill.className = `bpill bpill-${pillInfo.tone}`;
  pill.textContent = pillInfo.label;

  const title = document.createElement('span');
  title.className = 'btask-title';
  title.textContent = showRoom ? `${j.room}: ${j.title}` : j.title;

  const actions = document.createElement('span');
  actions.className = 'btask-actions';
  actions.onclick = (e) => e.stopPropagation();

  if (j.items?.length) {
    const done = j.items.filter((i) => i.done).length;
    const badge = document.createElement('span');
    badge.className = 'board-badge';
    badge.textContent = `${done}/${j.items.length}`;
    badge.title = `${done} of ${j.items.length} checklist items verified`;
    actions.append(badge);
  }

  if (j.status === 'proposed' && ui.onStart) {
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'board-action board-go';
    go.textContent = 'Go';
    go.title = 'Start this task directly in the room';
    go.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      go.disabled = true;
      go.textContent = '…';
      const err = await ui.onStart!(j.id);
      if (err) {
        go.disabled = false;
        go.textContent = 'Retry';
        go.title = err;
        return;
      }
      go.textContent = 'Started';
      pill.textContent = 'Working';
      pill.className = 'bpill bpill-active';
      details.classList.remove('is-proposed');
    };
    actions.append(go);
  }

  if (ui.onDismiss) {
    const tip = j.status === 'proposed' ? 'Drop this proposal' : "Drop this task: your manager tells the room to stop";
    const x = dismissButton(tip, () => ui.onDismiss!(j.room, j.title, j.id), [details]);
    actions.append(x);
  }

  sum.append(pill, title, actions);
  const review = checkPill(j);
  if (review) {
    const badge = document.createElement('span');
    badge.className = `bpill bpill-${review.tone} btask-review`;
    badge.textContent = review.label;
    sum.append(badge);
  }
  details.append(sum);

  // Only "Waiting on you" gets a tight 1-line callout outside the fold so you see what needs your tap.
  if (j.status === 'waiting' && j.waitingFor) {
    details.append(p('btask-wait-line', j.buttonUp === false ? `No button is up for this (answered or closed). The room said: ${j.waitingFor}` : j.waitingFor));
  }

  // Everything heavy (done-when essay, hold timing, ready proof, checklist) lives cleanly inside the fold.
  const body = document.createElement('div');
  body.className = 'btask-detail';
  if (j.holdFor && j.holdUntil) {
    body.append(p('btask-meta', `Holding for ${j.holdFor} · resumes ${new Date(j.holdUntil).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`));
  }
  if (review) {
    const c = j.check;
    if (!c) body.append(p('btask-meta', 'The room handed this in. No check has been recorded yet.'));
    else {
      const reason = {
        missing: c.items?.length ? 'Missing from the work' : 'The check found gaps, but the details are unavailable.',
        full: 'The check passed.', checking: 'The check is still running.',
        eyes: c.text || 'A person needs to verify the result.',
        cant: c.text || 'The check could not confirm the result. No reason was recorded.',
      }[c.state];
      body.append(p('btask-meta', `${new Date(c.at).toLocaleString('en-GB')} · ${reason}`));
      if (c.older) body.append(p('btask-meta', 'This check started before the latest job update. That update still needs checking.'));
      if (c.items?.length) {
        if (c.state !== 'missing') body.append(p('btask-meta', 'Earlier findings still to confirm'));
        const gaps = document.createElement('ul');
        gaps.className = 'btask-gaps';
        for (const item of c.items) {
          const li = document.createElement('li');
          li.textContent = item;
          gaps.append(li);
        }
        body.append(gaps);
      }
    }
  }
  if (j.readyProof) body.append(p('btask-meta', `Room report: ${j.readyProof}`));
  body.append(p('btask-done', j.auto ? 'Opened from your chat in this room.' : `Done when: ${j.done}`));
  if (j.items?.length) {
    const ul = document.createElement('ul');
    ul.className = 'btask-checks';
    for (const item of j.items) {
      const li = document.createElement('li');
      li.className = item.done ? 'checked' : '';
      li.textContent = `${item.done ? '✓' : '○'} ${item.text}${item.proof ? ` — ${item.proof}` : ''}`;
      ul.append(li);
    }
    body.append(ul);
  }
  details.append(body);
  return details;
}

function renderAllRooms(
  rooms: ProjectRoom[],
  jobsForRoom: (r: ProjectRoom) => BoardJob[],
  goals: Record<string, string>,
  sessions: Record<string, 'busy' | 'idle'>,
  shares: Record<string, number>,
  ui: CardUi,
): HTMLElement {
  const list = document.createElement('div');
  list.className = 'board-room-list';
  for (const room of rooms) {
    const row = document.createElement('div');
    row.className = 'board-room-row';
    const st = sessions[`lead:${room.id}`];
    const status = st === 'busy' ? 'working' : st === 'idle' ? 'in' : 'out';
    const top = document.createElement('div');
    top.className = 'board-tile-head';
    const dot = document.createElement('span');
    dot.className = `dot ${status}`;
    const name = document.createElement('strong');
    name.textContent = room.name;
    const js = jobsForRoom(room);
    const share = shares[room.project.path];
    const info = document.createElement('span');
    info.className = 'board-tile-meta';
    info.textContent = [
      room.lead?.name.split(' ')[0],
      js.length ? `${js.length} task${js.length === 1 ? '' : 's'}` : null,
      `active ${ago(room.project.lastActive)}`,
      share !== undefined && share >= 1 ? `${Math.round(share)}%` : null,
    ].filter(Boolean).join(' · ');
    if (share !== undefined) info.title = shareText(share);
    top.append(dot, name, info);
    row.append(top, goalRow(room.project.path, goals[room.project.path] ?? '', ui.onGoal));
    list.append(row);
  }
  return list;
}

function renderNotes(
  notes: BoardNotes,
  floorRooms: ProjectRoom[],
  sections: Section[],
  ui: CardUi,
  onBringBack?: (room: string, text: string) => Promise<string | null>,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'board-notes-view';

  if (notes.office?.length) {
    const c = document.createElement('section');
    c.className = 'board-tile';
    const h = document.createElement('h3');
    h.textContent = 'Last 24 hours';
    c.append(h, ...notes.office.map((l) => p('btask-meta', l)));
    wrap.append(c);
  }

  if (sections.length) {
    const c = document.createElement('section');
    c.className = 'board-tile';
    const h = document.createElement('h3');
    h.textContent = "Your manager's notebook";
    c.append(h);
    const used = new Set<Section>();
    const ordered: { title: string; section: Section }[] = [];
    for (const r of floorRooms) {
      const s = sectionFor(r, sections);
      if (s && !used.has(s)) {
        used.add(s);
        ordered.push({ title: r.name, section: s });
      }
    }
    for (const s of sections) if (!used.has(s) && s.lines.length) ordered.push({ title: s.title, section: s });
    for (const { title, section } of ordered) {
      const d = document.createElement('details');
      d.className = 'board-note-fold';
      const sum = document.createElement('summary');
      sum.textContent = `${title} (${section.lines.length})`;
      const ul = document.createElement('ul');
      for (const l of section.lines) {
        if (/^next:/i.test(l)) {
          const text = l.replace(/^next:\s*/i, '');
          if (ui.gone.has(dismissKey(title, text))) continue;
          const li = rich('', l, 'li');
          if (ui.onAction && !/^nothing\b/i.test(text)) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'board-link';
            b.textContent = 'Action';
            b.onclick = async () => {
              b.disabled = true;
              b.textContent = 'Sent';
              const err = await ui.onAction!(title, text);
              if (err) {
                b.disabled = false;
                b.textContent = 'Retry';
                b.title = err;
              }
            };
            li.append(' ', b);
          }
          ul.append(li);
        } else {
          ul.append(rich('', l, 'li'));
        }
      }
      d.append(sum, ul);
      c.append(d);
    }
    wrap.append(c);
  }

  if (notes.dismissed?.length) wrap.append(dismissedCard(notes.dismissed, onBringBack));
  return wrap;
}

// This room's share of the week's Claude use, from Tiny HQ's hourly measurement.
export const shareText = (pct: number): string => (pct >= 1 ? `${Math.round(pct)}% of this week's use` : pct > 0 ? "under 1% of this week's use" : "none of this week's use");

function goalRow(
  folder: string,
  goal: string,
  onGoal?: (folder: string, goal: string) => Promise<string | null>,
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'board-goal';
  const text = document.createElement('span');
  text.className = goal ? 'board-goal-text' : 'board-goal-text muted';
  text.textContent = goal ? goal : 'No goal';
  row.append(text);
  if (!onGoal) return row;
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'board-link';
  edit.textContent = goal ? 'Edit' : '+ Goal';
  edit.title = 'Set the goal for this room (your manager proposes tasks toward it for your 1-click Go)';
  edit.onclick = () => {
    const form = document.createElement('form');
    form.className = 'board-goal-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 200;
    input.value = goal;
    input.placeholder = 'e.g. 1.5 in the App Store, 100 paying users';
    input.setAttribute('aria-label', 'Goal for this room');
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'board-action board-go';
    save.textContent = 'Save';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'board-link';
    cancel.textContent = 'Cancel';
    cancel.onclick = () => form.replaceWith(row);
    form.append(input, save, cancel);
    form.onsubmit = async (e) => {
      e.preventDefault();
      save.disabled = true;
      save.textContent = 'Saving…';
      const err = await onGoal(folder, input.value);
      if (err) {
        save.disabled = false;
        save.textContent = 'Retry';
        save.title = err;
        return;
      }
      form.replaceWith(goalRow(folder, input.value.replace(/\s+/g, ' ').trim().slice(0, 200), onGoal));
    };
    row.replaceWith(form);
    input.focus();
  };
  row.append(edit);
  return row;
}

// Everything the owner dismissed, folded away, each with Bring back (your manager is told, a job reopens).
function dismissedCard(items: DismissedItem[], onBringBack?: (room: string, text: string) => Promise<string | null>): HTMLElement {
  const c = document.createElement('section');
  c.className = 'board-tile';
  const d = document.createElement('details');
  d.className = 'board-note-fold';
  const sum = document.createElement('summary');
  sum.textContent = `Dismissed (${items.length})`;
  const ul = document.createElement('ul');
  for (const it of items) {
    const li = rich('', `${it.room}: ${it.text}${it.job ? ' (task)' : ''}`, 'li');
    if (onBringBack) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'board-link';
      b.textContent = 'Bring back';
      b.title = it.job ? 'Reopen the task; your manager tells the room to carry on' : 'Your manager may suggest it again';
      b.onclick = async () => {
        b.disabled = true;
        b.textContent = 'Restoring…';
        const err = await onBringBack(it.room, it.text);
        if (!err) {
          li.remove();
          const left = ul.children.length;
          if (left) sum.textContent = `Dismissed (${left})`;
          else c.remove();
        } else {
          b.disabled = false;
          b.textContent = 'Retry';
          b.title = err;
        }
      };
      li.append(' ', b);
    }
    ul.append(li);
  }
  d.append(sum, ul);
  c.append(d);
  return c;
}

// The × on a task. Gone from the board once saved.
function dismissButton(tip: string, go: () => Promise<string | null>, rows: HTMLElement[]): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'board-dismiss';
  b.textContent = '×';
  b.title = tip;
  b.setAttribute('aria-label', tip);
  b.onclick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    b.disabled = true;
    const err = await go();
    if (!err) for (const r of rows) r.remove();
    else {
      b.disabled = false;
      b.title = `Didn't go through: ${err}`;
    }
  };
  return b;
}

function p(cls: string, text: string): HTMLElement {
  const e = document.createElement('p');
  e.className = cls;
  e.textContent = text;
  return e;
}

// **bold** and `code`, built as elements (never innerHTML).
function rich(cls: string, text: string, tag = 'p'): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const part of text.split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**')) {
      const b = document.createElement('strong');
      b.textContent = part.slice(2, -2);
      e.append(b);
    } else if (part.startsWith('`') && part.endsWith('`')) {
      const k = document.createElement('code');
      k.textContent = part.slice(1, -1);
      e.append(k);
    } else e.append(part);
  }
  return e;
}

function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
