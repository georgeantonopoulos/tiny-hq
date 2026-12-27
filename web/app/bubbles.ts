// What people on the floor have for the owner, as page elements on top of the office
// canvas (readable at any zoom, nothing in a room can cover them).
//
// Over each head, a marker:
//   ?  they need the owner to answer something: tap it for the question, with Approve / No
//      or, for a multiple-choice question, one button per option.
//   !  they said something new: tap it to read the whole message in a bubble that
//      scrolls inside itself when it's long. Once read, it stays as a faded "!" that
//      opens the same message again (clicking away must not lose it for good), until they
//      start working or say something new.
//   ✋ their Claude is stopped on a permission prompt (or its own question) in their room:
//      tap it to open the room and answer there (otherwise only the room card says so).
//   …  they're working right now (dots like a typing indicator): tap to open their room.
// One bubble is open at a time; × or tapping the empty floor closes it. What the owner
// has read is remembered on this device, so a "!" doesn't come back after a reload.
//
// Short passing lines (The manager's hello when the page opens) still pop up by themselves
// and go after a few seconds.

import { isRemote } from './api.ts';
import { isPath, LINK_RE } from './term-links.ts';

export interface Speaker {
  id: string;
  name: string;
  role: string; // room or job, shown next to the name
  colour: string; // name tag colour (their shirt)
  // Where the top of their head is now, in floor pixels, or null if not drawn;
  // `foot`: just below them, where a bubble goes when there's no room above.
  anchor(): { x: number; y: number; foot?: number; wall?: number; half?: number; left?: boolean } | null;
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export interface AskInfo {
  id: string;
  question: string;
  tried?: string; // what the asker already tried (every button for the owner says it)
  more?: number; // their older questions, waiting behind this newest one
  options?: string[]; // multiple choice; otherwise Approve / No
  post?: string; // a public post's exact text: Approve lets only this go up, once
  target?: string; // where it goes (owner/repo#N, owner/repo, a page): Approve is for there only
  still?: string; // the SHA-256 of that file, when the office has a still frame of it to show
  held?: number; // not urgent: comes up with the owner's list at this time; a small clock until then, answerable early
  media?: string; // the one file the post carries (its name and size): Approve lets only that file up, and the post can't go without it
  looks?: string[]; // pictures of the change the button carries (--look), by SHA-256
  noLook?: string; // a merge button with nothing to look at: why
  deploy?: { changes: string; proven: string; commits: string[] }; // a deploy: what changes, what was proven where, the commits going out
  hands?: boolean; // a step only the owner's hands can do: Done, I did it / Stuck
  password?: boolean; // a sign-in only the owner can do: Done, I did it / You sign in (saved passkey or password manager) / No
}

// ignore: the owner's "Ignore" takes the question down and tells nobody.
export type Answer = { yes: boolean } | { choice: number } | { signIn: true } | { ignore: true };

interface Person {
  speaker: Speaker;
  line?: { text: string; at: string };
  ask?: AskInfo;
  blocked?: string; // what their session is stopped on, waiting for the owner in the room
  running: boolean;
  working: boolean; // their session is busy right now
  mark: HTMLDivElement;
  shape: string; // what the marker shows now, to skip rebuilding it every poll
}

interface Panel {
  id: string;
  mode: 'msg' | 'ask';
  el: HTMLDivElement;
  key: string; // the line's time or the ask's id it shows
}

interface Flash {
  el: HTMLDivElement;
  text: HTMLSpanElement;
  full: string;
  shown: number;
  until: number;
  speaker: Speaker;
}

const READ_KEY = 'cm-read'; // person id -> time of the line the owner read
const OLD_DISMISSED_KEY = 'cm-bubbles-dismissed'; // before markers: person id -> the line they closed
const CHARS_PER_SEC = 55;
const MAX_MESSAGE = 6000;

// Nothing the owner sees changed. `held` counts: at list time the same question stops being held,
// and an open page must turn its 🕐 into a "?".
export function sameAsk(a: AskInfo, b: AskInfo): boolean {
  return a.id === b.id && a.question === b.question && a.more === b.more && (a.options ?? []).join('\n') === (b.options ?? []).join('\n') && a.tried === b.tried && a.password === b.password && a.hands === b.hands && a.post === b.post && a.target === b.target && a.media === b.media && a.still === b.still && (a.looks ?? []).join() === (b.looks ?? []).join() && a.noLook === b.noLook && a.held === b.held && JSON.stringify(a.deploy) === JSON.stringify(b.deploy);
}

export class Bubbles {
  onAnswer?: (askId: string, answer: Answer) => Promise<string | null>; // null: done; string: what went wrong

  onChange?: () => void; // who is waiting may have changed (told once, after the current work)
  private told = false;

  private readonly host: HTMLElement;
  private readonly people = new Map<string, Person>();
  private readonly flashes = new Map<string, Flash>();
  private panel?: Panel;
  private readonly answered = new Set<string>(); // question ids the owner answered here
  private readonly onTap: (id: string) => void;
  private readonly read: Record<string, string> = load(READ_KEY);
  private readonly oldDismissed: Record<string, string> = load(OLD_DISMISSED_KEY);

  constructor(floor: HTMLElement, onTap: (id: string) => void) {
    this.host = document.createElement('div');
    this.host.className = 'bubbles';
    floor.append(this.host);
    this.onTap = onTap;
  }

  // ---- Their latest message ----

  // Has the owner read this line of theirs (on this device)?
  isRead(id: string, text: string, at: string): boolean {
    if (this.read[id] === at) return true;
    // Closed in the old bubbles (kept as their 260-character version): counts as read.
    const old = this.oldDismissed[id];
    if (old === undefined) return false;
    const plain = tidy(text);
    return old === (plain.length > 260 ? `${plain.slice(0, 259)}…` : plain);
  }

  // Pictures their latest message points at: how many, for which message, and how to fetch one.
  private pictures = new Map<string, { at: string; n: number }>();
  loadPicture?: (who: string, i: number) => Promise<string | undefined>;
  loadStill?: (sha: string) => Promise<string | undefined>; // a post button's still frame
  // One loaded copy of each picture of a person's current message, reused when the bubble reopens and
  // released (revoked) once their message changes, so pictures never pile up in the page's memory.
  private picUrls = new Map<string, Promise<string | undefined>>();
  private picture(id: string, at: string, i: number): Promise<string | undefined> {
    const key = `${id}\n${at}\n${i}`;
    let url = this.picUrls.get(key);
    if (!url) {
      url = this.loadPicture!(id, i).catch(() => undefined);
      this.picUrls.set(key, url);
    }
    return url;
  }
  private dropPictures(id: string, at: string): void {
    for (const [key, url] of this.picUrls) {
      if (!key.startsWith(`${id}\n${at}\n`)) continue;
      this.picUrls.delete(key);
      void url.then((u) => u && URL.revokeObjectURL(u)); // also one still loading when the message changed
    }
  }
  setPictures(id: string, at: string, n: number): void {
    const was = this.pictures.get(id);
    if (was && (was.at !== at || n === 0)) this.dropPictures(id, was.at); // a new message: the old pictures go
    if (n > 0) this.pictures.set(id, { at, n });
    else this.pictures.delete(id);
    if ((was?.n ?? 0) !== n && this.panel?.id === id && this.panel.mode === 'msg') this.openMessage(id);
  }

  // Their latest message. New ones get a "!" until the owner opens them.
  update(speaker: Speaker, text: string, at: string): void {
    const p = this.person(speaker);
    if (p.line?.at === at && p.line.text === text) return;
    this.endHappening(speaker.id);
    p.line = { text, at };
    p.running = true;
    // Open on them already: it's in front of the owner, so it's read.
    if (this.panel?.id === speaker.id && this.panel.mode === 'msg') this.openMessage(speaker.id);
    this.refreshMark(p, true);
  }

  // Who has a session running now (kept for the open bubble's sake). An unread
  // message or an open question stays until the owner has seen it, session or not.
  setRunning(running: Set<string>): void {
    for (const [id, p] of this.people) {
      p.running = running.has(id);
      this.refreshMark(p);
      if (!this.wanted(p)) this.forget(id);
    }
  }

  // Who is working right now: a "…" over them while they are.
  setWorking(working: Speaker[]): void {
    const ids = new Set(working.map((s) => s.id));
    for (const s of working) {
      const p = this.person(s);
      if (!p.working) {
        this.endHappening(s.id);
        p.working = true;
        this.refreshMark(p);
      }
    }
    for (const [id, p] of this.people) {
      if (ids.has(id) || !p.working) continue;
      p.working = false;
      this.refreshMark(p);
      if (!this.wanted(p)) this.forget(id);
    }
  }

  // Who is stopped on a permission prompt (or Claude's own question), by id: what it waits on.
  // Returns the ids that are newly blocked, for a chime.
  setBlocked(blocked: Record<string, string>, speakerOf: (id: string) => Speaker | undefined): string[] {
    const fresh: string[] = [];
    for (const [id, text] of Object.entries(blocked)) {
      const s = speakerOf(id);
      if (!s) continue;
      const p = this.person(s);
      if (p.blocked === text) continue;
      if (p.blocked === undefined) fresh.push(id);
      this.endHappening(id);
      p.blocked = text;
      this.refreshMark(p, true);
    }
    for (const [id, p] of this.people) {
      if (p.blocked === undefined || id in blocked) continue;
      p.blocked = undefined;
      this.refreshMark(p);
      if (!this.wanted(p)) this.forget(id);
    }
    return fresh;
  }

  // ---- Questions for the owner ----

  ask(speaker: Speaker, ask: AskInfo): void {
    // Answered from this page: a check that left before the answer landed can still list it. Ignore that.
    if (this.answered.has(ask.id)) return;
    const p = this.person(speaker);
    if (p.ask && sameAsk(p.ask, ask)) return;
    this.endHappening(speaker.id);
    // A held question coming due at list time pops like a new one (its 🕐 turns into a "?").
    const isNew = p.ask?.id !== ask.id || (!!p.ask?.held && !ask.held);
    p.ask = ask;
    if (this.panel?.id === speaker.id && this.panel.mode === 'ask' && this.panel.key !== ask.id) {
      // A different question replaced the one on screen: show the new one (unless they're mid-answer).
      // The same one coming back (a failed answer put it back) keeps its card and its error note.
      if (!this.panel.el.classList.contains('busy')) this.openAsk(speaker.id);
    }
    this.refreshMark(p, isNew);
  }

  clearAsk(id: string): void {
    const p = this.people.get(id);
    if (!p?.ask) return;
    p.ask = undefined;
    if (this.panel?.id === id && this.panel.mode === 'ask' && !this.panel.el.classList.contains('busy')) this.close();
    this.refreshMark(p);
    if (!this.wanted(p)) this.forget(id);
  }

  askIds(): string[] {
    return [...this.people].filter(([, p]) => p.ask).map(([id]) => id);
  }

  // ---- Short passing lines (a hello): pop up, type out, go ----

  // Real news for someone: a whimsical happening over them steps aside at once.
  private endHappening(id: string): void {
    const f = this.flashes.get(id);
    if (!f || !f.el.classList.contains('happening')) return;
    f.el.remove();
    this.flashes.delete(id);
  }

  // Free for a passing happening (src: whimsy.ts): nothing real is showing over them or open
  // on the floor (no question, no unread message, not working, no line already up).
  isFree(id: string): boolean {
    if (this.panel || this.flashes.has(id)) return false;
    const p = this.people.get(id);
    return !p || (!p.ask && !p.blocked && !p.working && !(p.line && !this.isRead(id, p.line.text, p.line.at)));
  }

  // `happening`: a whimsical moment from the floor, told by a narrator (italic, no name tag),
  // so it never reads like something the person really said.
  say(speaker: Speaker, raw: string, ms = 6000, happening = false): void {
    const full = tidy(raw).slice(0, 260);
    if (!full) return;
    let f = this.flashes.get(speaker.id);
    if (f && f.el.classList.contains('happening') !== happening) {
      f.el.remove();
      this.flashes.delete(speaker.id);
      f = undefined;
    }
    if (!f) {
      const el = document.createElement('div');
      el.className = `bubble flash${speaker.id === 'manager' ? ' manager' : ''}${happening ? ' happening' : ''}`;
      const text = document.createElement('span');
      text.className = 'said';
      if (happening) el.append(text);
      else el.append(nameTag(speaker), text);
      el.addEventListener('click', () => this.onTap(speaker.id));
      this.host.append(el);
      f = { el, text, full, shown: 0, until: 0, speaker };
      this.flashes.set(speaker.id, f);
    }
    f.speaker = speaker;
    f.full = full;
    f.shown = 0;
    f.until = performance.now() + ms;
    f.el.classList.remove('leaving');
  }

  // ---- The open bubble ----

  close(): void {
    if (!this.panel) return;
    const id = this.panel.id;
    this.panel.el.remove();
    this.panel = undefined;
    const p = this.people.get(id);
    if (p) {
      this.refreshMark(p);
      if (!this.wanted(p)) this.forget(id);
    }
  }

  private openMessage(id: string): void {
    const p = this.people.get(id);
    if (!p?.line) return;
    const el = this.panelShell(p, p.speaker.name);
    el.classList.add('msg');
    const body = document.createElement('div');
    body.className = 'said scroll';
    linkify(body, readable(p.line.text));
    el.append(body);
    const pics = this.pictures.get(id);
    if (pics && pics.at === p.line.at && this.loadPicture) {
      const row = document.createElement('div');
      row.className = 'pics';
      for (let i = 0; i < pics.n; i++) {
        const img = document.createElement('img');
        img.alt = `Picture ${i + 1} from ${p.speaker.name}`;
        img.title = 'Tap to see it full size';
        row.append(img);
        void this.picture(id, pics.at, i).then((url) => {
          if (url) img.src = url;
          else img.remove();
        });
        img.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!img.src) return;
          const big = document.createElement('div');
          big.className = 'pic-full';
          const full = document.createElement('img');
          full.src = img.src;
          full.alt = img.alt;
          big.append(full);
          big.addEventListener('click', () => big.remove());
          document.body.append(big);
        });
      }
      body.append(row);
    }
    const keep = this.panel?.id === id && this.panel.mode === 'msg' ? this.panel.el.querySelector('.scroll')?.scrollTop : undefined;
    this.show({ id, mode: 'msg', el, key: p.line.at });
    if (keep !== undefined) body.scrollTop = keep; // the same bubble refreshed: don't jump to the top
    this.read[id] = p.line.at;
    delete this.oldDismissed[id];
    save(READ_KEY, this.read);
    save(OLD_DISMISSED_KEY, this.oldDismissed);
    this.refreshMark(p);
  }

  private openAsk(id: string): void {
    const p = this.people.get(id);
    const ask = p?.ask;
    if (!p || !ask) return;
    const el = this.panelShell(p, `${p.speaker.name} asks`);
    el.classList.add('ask');
    const q = document.createElement('div');
    q.className = 'q scroll';
    linkify(q, ask.question);
    if (ask.post) {
      // The exact words that would go public: what they approve is exactly this.
      const label = document.createElement('small');
      label.className = 'tried';
      label.textContent = ask.target
        ? `Exact text to post on ${ask.target} (Approve lets only this go up, once, only there):`
        : 'Exact text to post (no place named, so Approve lets it go up nowhere; the room must ask again with --target):';
      const body = document.createElement('blockquote');
      body.className = 'post-text';
      body.textContent = ask.post;
      q.append(document.createElement('br'), label, body);
      if (ask.media) {
        const m = document.createElement('small');
        m.className = 'tried';
        m.textContent = `With this file attached (only this file, and the post can't go without it): ${ask.media}`;
        q.append(m);
        // What the file shows: a button that only names the file lets the wrong one be approved.
        if (ask.still && this.loadStill) {
          const img = document.createElement('img');
          img.className = 'post-still';
          img.alt = `Still frame of ${ask.media}`;
          q.append(img);
          void this.loadStill(ask.still).then((src) => (src ? (img.src = src) : img.remove()));
        } else {
          const none = document.createElement('small');
          none.className = 'tried';
          none.textContent = '(No still frame of this file: check its name before you approve.)';
          q.append(document.createElement('br'), none);
        }
      }
      // A deploy: what changes for people, what was proven on which device, and the
      // exact commits going out since the last approved deploy.
      if (ask.deploy) {
        const part = (title: string, text: string) => {
          const t = document.createElement('small');
          t.className = 'tried';
          t.textContent = title;
          const b = document.createElement('div');
          b.className = 'post-text';
          b.textContent = text;
          q.append(document.createElement('br'), t, b);
        };
        part('What changes for people:', ask.deploy.changes);
        part('Proven (seen or heard, on which device):', ask.deploy.proven);
        if (ask.deploy.commits.length) part(`Commits going out (${ask.deploy.commits.length}):`, ask.deploy.commits.join('\n'));
      }
    }
    if (ask.held) {
      const h = document.createElement('small');
      h.className = 'tried';
      h.textContent = `Not urgent: this comes with your ${hhmm(ask.held)} list. Answer now if you like.`;
      q.append(document.createElement('br'), h);
    }
    if (ask.tried) {
      const t = document.createElement('small');
      t.className = 'tried';
      linkify(t, `${ask.hands ? 'More: ' : 'Already tried: '}${ask.tried}`);
      q.append(document.createElement('br'), t);
    }
    // What the change looks like (--look: pictures before the owner is asked to merge).
    // Tap a picture to see it full width.
    if (ask.looks?.length && this.loadStill) {
      const label = document.createElement('small');
      label.className = 'tried';
      label.textContent = ask.looks.length === 1 ? 'What it looks like (tap to enlarge):' : `What it looks like, ${ask.looks.length} pictures (tap to enlarge):`;
      q.append(document.createElement('br'), label);
      for (const sha of ask.looks) {
        const img = document.createElement('img');
        img.className = 'post-still look-still';
        img.alt = 'Picture of the change';
        img.addEventListener('click', () => img.classList.toggle('big'));
        q.append(img);
        void this.loadStill(sha).then((src) => (src ? (img.src = src) : img.remove()));
      }
    } else if (ask.noLook) {
      const n = document.createElement('small');
      n.className = 'tried';
      n.textContent = `No pictures: ${ask.noLook}`;
      q.append(document.createElement('br'), n);
    }
    const row = document.createElement('div');
    row.className = ask.options ? 'ask-row choices' : 'ask-row';
    const note = document.createElement('small');
    note.className = 'note';
    if (ask.more) note.textContent = `${ask.more} older question${ask.more === 1 ? '' : 's'} from ${p.speaker.name} after this one`;
    const answer = async (a: Answer) => {
      if (!this.onAnswer || el.classList.contains('busy')) return;
      el.classList.add('busy');
      for (const x of row.querySelectorAll('button')) (x as HTMLButtonElement).disabled = true;
      note.textContent = 'Telling them…';
      const err = await this.onAnswer(ask.id, a);
      el.classList.remove('busy');
      if (err) {
        note.textContent = err;
        for (const x of row.querySelectorAll('button')) (x as HTMLButtonElement).disabled = false;
        return;
      }
      // Answered: the question goes (the next one, if any, arrives with the next check).
      this.answered.add(ask.id);
      if (p.ask?.id === ask.id) p.ask = undefined;
      if (this.panel?.el === el) this.close();
      else {
        this.refreshMark(p);
        if (!this.wanted(p)) this.forget(id);
      }
    };
    const btn = (label: string, cls: string, a: Answer) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        void answer(a);
      });
      return b;
    };
    if (ask.options) ask.options.forEach((o, i) => row.append(btn(o, 'pick', { choice: i })));
    else if (ask.password) {
      // Approve could read as "go ahead, type my password", so these say what the click means.
      const how = document.createElement('small');
      how.className = 'tried';
      how.textContent = 'Do this yourself, then press Done. Away from the Mac? "You sign in" lets them use only a saved passkey or password manager.';
      q.append(document.createElement('br'), how);
      row.append(btn('Done, I did it', 'yes', { yes: true }), btn('You sign in', 'pick', { signIn: true }), btn('No', 'no', { yes: false }));
    } else if (ask.hands) {
      // Approve reads as "the office will do it", so this says the click can't do the step.
      const how = document.createElement('small');
      how.className = 'tried';
      how.textContent = 'Only you can do this, on the Mac. Do the steps, then press Done. Stuck tells the room to help.';
      q.prepend(how, document.createElement('br'));
      row.append(btn('Done, I did it', 'yes', { yes: true }), btn('Stuck', 'no', { yes: false }));
    } else row.append(btn('Approve', 'yes', { yes: true }), btn('No', 'no', { yes: false }));
    // Every question can be put aside without answering: it goes, and the room hears nothing.
    const ignore = btn('Ignore', 'ignore', { ignore: true });
    ignore.title = 'Take this question down without telling them anything';
    row.append(ignore);
    el.append(q, row, note);
    this.show({ id, mode: 'ask', el, key: ask.id });
  }

  private panelShell(p: Person, title: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = `bubble open${p.speaker.id === 'manager' ? ' manager' : ''}`;
    const head = document.createElement('div');
    head.className = 'head';
    const tag = nameTag(p.speaker, title);
    tag.title = `Open ${p.speaker.name}'s ${p.speaker.id === 'manager' ? 'office' : 'room'}`;
    tag.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onTap(p.speaker.id);
    });
    const x = document.createElement('button');
    x.className = 'x';
    x.type = 'button';
    x.textContent = '×';
    x.title = 'Close';
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
    });
    head.append(tag, x);
    el.append(head);
    // Clicks inside the bubble stay in it (selecting text, scrolling).
    el.addEventListener('click', (e) => e.stopPropagation());
    return el;
  }

  private show(panel: Panel): void {
    const prev = this.panel;
    this.panel = panel;
    this.host.append(panel.el);
    if (prev) {
      prev.el.remove();
      if (prev.id !== panel.id) {
        const p = this.people.get(prev.id);
        if (p) {
          this.refreshMark(p);
          if (!this.wanted(p)) this.forget(prev.id);
        }
      }
    }
    const p = this.people.get(panel.id);
    if (p) this.refreshMark(p);
  }

  // ---- Markers ----

  private person(speaker: Speaker): Person {
    let p = this.people.get(speaker.id);
    if (!p) {
      const mark = document.createElement('div');
      mark.className = 'mark';
      this.host.append(mark);
      p = { speaker, running: true, working: false, mark, shape: '' };
      this.people.set(speaker.id, p);
    }
    p.speaker = speaker;
    return p;
  }

  // Everyone with something for the owner right now, as their markers show it. A question kept
  // for list time isn't waiting on the owner yet.
  waiting(): { id: string; kind: 'stuck' | 'asks' | 'news'; text: string }[] {
    const out: { id: string; kind: 'stuck' | 'asks' | 'news'; text: string }[] = [];
    for (const [id, p] of this.people) {
      if (p.blocked) out.push({ id, kind: 'stuck', text: p.blocked });
      else if (p.ask && !p.ask.held) out.push({ id, kind: 'asks', text: p.ask.question });
      else if (p.line && !this.isRead(id, p.line.text, p.line.at)) out.push({ id, kind: 'news', text: p.line.text });
    }
    return out;
  }

  // Open what they have to say, as a tap on their marker would.
  open(id: string): void {
    const p = this.people.get(id);
    if (!p || this.panel?.id === id) return;
    if (p.blocked) this.onTap(id); // answered in the room itself, as its badge does
    // A question kept for list time gives way to unread news: that's what its chip stands for.
    else if (p.ask && !(p.ask.held && p.line && !this.isRead(id, p.line.text, p.line.at))) this.openAsk(id);
    else if (p.line) this.openMessage(id);
  }

  get openFor(): string | undefined {
    return this.panel?.id;
  }

  private tell(): void {
    if (this.told) return;
    this.told = true;
    queueMicrotask(() => {
      this.told = false;
      this.onChange?.();
    });
  }

  private wanted(p: Person): boolean {
    return !!p.ask || !!p.blocked || p.working || !!p.line || this.panel?.id === p.speaker.id;
  }

  private forget(id: string): void {
    const p = this.people.get(id);
    if (!p || this.panel?.id === id) return;
    p.mark.remove();
    this.people.delete(id);
    this.tell();
  }

  // Rebuild the marker when what it shows changes; `pop`: something new, so it bounces in.
  private refreshMark(p: Person, pop = false): void {
    const id = p.speaker.id;
    const unread = !!p.line && !this.isRead(id, p.line.text, p.line.at);
    this.tell();
    const badges: ('wait' | 'q' | 'new' | 'old' | 'work')[] = [];
    if (p.blocked) badges.push('wait');
    if (p.ask) badges.push('q');
    if (unread) badges.push('new');
    if (p.working) badges.push('work');
    // Read already: a faded "!" brings the message back, until something newer takes its place.
    // Only for a day, so the floor doesn't fill with every room's old news.
    else if (p.line && !unread && !p.ask && !p.blocked && Date.now() - Date.parse(p.line.at) < 24 * 3600_000) badges.push('old');
    const held = p.ask?.held;
    const shape = badges.join(' ') + (p.blocked ? `|${p.blocked}` : '') + (held ? `|held${held}` : '');
    if (shape !== p.shape) {
      p.shape = shape;
      const kids = badges.map((b) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `badge ${b}${b === 'q' && held ? ' held' : ''}`;
        if (b === 'work') btn.append(...[0, 1, 2].map(() => document.createElement('i'))); // three bouncing dots
        else btn.textContent = b === 'wait' ? '✋' : b === 'q' ? (held ? '🕐' : '?') : '!';
        const label = b === 'old' ? `${p.speaker.name}'s last message: read it again` : b === 'wait' ? `${p.speaker.name} is waiting for your OK (${p.blocked}): open their room` : b === 'q' && held ? `${p.speaker.name} has a question for your ${hhmm(held)} list: answer now if you like` : b === 'q' ? `${p.speaker.name} has a question for you` : b === 'new' ? `New from ${p.speaker.name}: read it` : `${p.speaker.name} is working: open their room`;
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (b === 'work' || b === 'wait') return this.onTap(id);
          const mode = b === 'q' ? 'ask' : 'msg';
          if (this.panel?.id === id && this.panel.mode === mode) return this.close(); // tap again: close
          if (mode === 'ask') this.openAsk(id);
          else this.openMessage(id);
        });
        return btn;
      });
      p.mark.replaceChildren(...kids);
    }
    if (pop && ((p.ask && !p.ask.held) || unread || p.blocked)) {
      p.mark.classList.remove('pop');
      void p.mark.offsetWidth; // restart the animation
      p.mark.classList.add('pop');
    }
  }

  // ---- Every frame: follow people, type passing lines, tidy up ----

  tick(dtMs: number): void {
    const now = performance.now();
    const W = this.host.clientWidth;
    const H = this.host.clientHeight;
    for (const [id, f] of this.flashes) {
      if (now > f.until) {
        if (!f.el.classList.contains('leaving')) {
          f.el.classList.add('leaving');
          setTimeout(() => {
            if (this.flashes.get(id) === f && performance.now() > f.until) {
              f.el.remove();
              this.flashes.delete(id);
            }
          }, 250);
        }
      } else if (f.shown < f.full.length) {
        f.shown = Math.min(f.full.length, f.shown + Math.max(1, (CHARS_PER_SEC * dtMs) / 1000));
        f.text.textContent = f.full.slice(0, Math.floor(f.shown));
      }
      this.place(f.el, f.speaker, W, H);
    }
    for (const [id, p] of this.people) {
      // Hidden while their bubble is open, or while a passing line of theirs is up.
      const covered = this.panel?.id === id || (this.flashes.has(id) && !this.flashes.get(id)!.el.classList.contains('leaving'));
      if (!p.shape || covered) {
        p.mark.style.visibility = 'hidden';
        continue;
      }
      this.place(p.mark, p.speaker, W, H, 12, false);
    }
    if (this.panel) {
      const p = this.people.get(this.panel.id);
      if (p) this.place(this.panel.el, p.speaker, W, H);
    }
  }

  // Above the head, kept inside the floor; a bubble's tail points at the speaker.
  private place(el: HTMLElement, speaker: Speaker, W: number, H: number, gap = 12, tail = true): void {
    const a = speaker.anchor();
    // A marker only shows over someone in view (an open bubble is kept on screen instead).
    if (!a || (!tail && (a.x < 0 || a.x > W || a.y < 0 || a.y > H))) {
      el.style.visibility = 'hidden';
      return;
    }
    el.style.visibility = '';
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // Zoomed out, a marker over the head would cover the room's name: it sits beside the head instead.
    const beside = !tail && a.wall !== undefined && a.y - h - gap < a.wall;
    if (!tail) el.classList.toggle('beside', beside);
    if (beside) {
      const off = (a.half ?? 0) + 6;
      const side = Math.round(Math.max(6, Math.min(W - w - 6, a.left ? a.x - off - w : a.x + off)));
      el.classList.toggle('left', !!a.left);
      el.style.transform = `translate(${side}px, ${Math.round(Math.max(a.wall! + 2, a.y - h / 2 + 4))}px)`;
      return;
    }
    const left = Math.max(6, Math.min(W - w - 6, a.x - w / 2));
    // No room above them: hang the bubble below them (tail on top) rather than over their face.
    const below = tail && a.y - h - gap < 6 && a.foot !== undefined && a.foot + gap + h <= H - 6;
    const top = below ? a.foot! + gap : Math.max(6, Math.min(H - h - 6, a.y - h - gap));
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    if (!tail) return;
    el.style.setProperty('--tail', `${Math.round(Math.max(14, Math.min(w - 14, a.x - left)))}px`);
    el.classList.toggle('below', below || top > a.y - h - gap + 1); // under them: tail on top
  }

  // The floor was redrawn: point everyone at their new figure (gone from the floor: dropped).
  rebind(speakerOf: (id: string) => Speaker | undefined): void {
    for (const [id, p] of this.people) {
      const s = speakerOf(id);
      if (s) p.speaker = s;
      else {
        if (this.panel?.id === id) this.close();
        this.forget(id);
      }
    }
    for (const [id, f] of this.flashes) {
      const s = speakerOf(id);
      if (s) f.speaker = s;
    }
  }

  clear(): void {
    this.close();
    for (const f of this.flashes.values()) f.el.remove();
    this.flashes.clear();
    for (const p of this.people.values()) p.mark.remove();
    this.people.clear();
  }
}

function nameTag(s: Speaker, title = s.name): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'tag';
  const tag = document.createElement('b');
  tag.className = 'who';
  tag.style.background = s.colour;
  tag.textContent = title;
  const role = document.createElement('small');
  role.textContent = s.role;
  wrap.append(tag, ' ', role);
  return wrap;
}

function load(key: string): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function save(key: string, d: Record<string, string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(d));
  } catch {
    // private window: remembered until the page reloads
  }
}

// __bold__ marks only: a pair around words, set off by spaces or brackets. Every "__" used to go, which turned
// /x/__init__.py into /x/init.py, so the path shown (and opened in Finder) was not the real one.
const UNDERSCORE_BOLD = /(^|[\s(])__(?=[^\s_])((?:(?!__)[^\n])+)(?<=\S)__(?=[\s),;:!?]|\.(?:\s|$)|$)/gm;

// A passing line: no markdown, one paragraph.
export function tidy(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(UNDERSCORE_BOLD, '$1$2')
    .replace(/\*\*|`|^#+\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/^\*(.+)\*$/s, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// Text with its web addresses as links the owner can tap (on a phone, copying a link out of a bubble
// is hard). Only http(s); each opens in a new tab. Built from text nodes, never HTML.
// File and folder paths too: on the Mac a click opens Finder there; on the phone they stay plain text.
let revealPath: ((path: string) => void) | undefined;
export function onReveal(fn: (path: string) => void): void {
  revealPath = fn;
}
export function linkify(el: HTMLElement, text: string): void {
  el.textContent = '';
  let at = 0;
  for (const m of text.matchAll(LINK_RE)) {
    const path = isPath(m[0]);
    if (path && (!revealPath || isRemote())) continue;
    if (m.index! > at) el.append(text.slice(at, m.index));
    const a = document.createElement('a');
    a.textContent = m[0];
    a.className = 'msg-link';
    if (path) {
      a.href = '#';
      a.title = 'Show in Finder';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        revealPath?.(m[0]);
      });
    } else {
      a.href = m[0];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.addEventListener('click', (e) => e.stopPropagation());
    }
    el.append(a);
    at = m.index! + m[0].length;
  }
  if (at < text.length) el.append(text.slice(at));
}

// A whole message to read: markdown marks gone, but paragraphs, lists and code kept.
export function readable(s: string): string {
  const t = s
    .replace(/```[a-z]*\n?/gi, '')
    .replace(UNDERSCORE_BOLD, '$1$2')
    .replace(/\*\*|`/g, '')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/gm, '$1$2') // *emphasis*
    .replace(/^#+\s*/gm, '')
    .replace(/^(\s*)[-*]\s+/gm, '$1• ')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return t.length > MAX_MESSAGE ? `${t.slice(0, MAX_MESSAGE - 1)}…` : t;
}
