<p align="center"><img src="docs/banner.svg" alt="Tiny HQ: a little office for your Claude Code projects" width="100%"></p>

<p align="center">
  <img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-f2b544?style=for-the-badge&labelColor=26232c">
  <img alt="macOS" src="https://img.shields.io/badge/macOS-only-d99a55?style=for-the-badge&labelColor=26232c">
  <img alt="Node 22.17+" src="https://img.shields.io/badge/node-22.17%2B-4f9a5c?style=for-the-badge&labelColor=26232c">
  <img alt="Works with Claude Code" src="https://img.shields.io/badge/works%20with-Claude%20Code-3f6fb5?style=for-the-badge&labelColor=26232c">
</p>

# Tiny HQ

A little office for your Claude Code projects.

<p align="center"><img src="docs/office.png" alt="The Tiny HQ floor: a room for your manager, your desk and a room for each project. One project room is framed in blue because it is asking a question, one is warmly lit while it works and one is dim" width="90%"></p>

Every busy project gets a room, and each room is that project's own Claude Code session. A manager (also Claude, with a name and style you pick) hands out work, keeps a whiteboard, and makes sure jobs get finished. When a session needs you, a question mark appears over its head: tap it and answer with a button instead of digging through chats.

<p align="center"><a href="../../releases/download/v0.3.0/tiny-hq-tour.mp4"><img src="docs/tour-preview.gif" alt="A tour of Tiny HQ: question buttons over the rooms" width="80%"></a><br><a href="../../releases/download/v0.3.0/tiny-hq-tour.mp4"><b>Watch the 90-second tour</b></a><br><sub>Recorded with 0.3.0; the floor has changed a bit since.</sub></p>

It runs on your Mac, on your own Claude Code plan. There is no server of ours, no account and no API key.

## What you get

- **A room per project,** found from your Claude Code history and your project folders. Bigger rooms for busier projects. A room keeps its spot until you send it to the archive cupboard; new projects only take free spots.
- **See who needs you at a glance.** Rooms are lit by what is happening in them: dim when nobody is working, warmly lit while someone works, framed in colour when one needs you. The top bar lists who is waiting.
- **A manager** who hands work to the right room, writes a brief for every job, nudges rooms that go quiet, and reports back in a speech bubble.
- **Jobs that get finished.** Each job has a "done when" line and can carry a checklist; Tiny HQ keeps it moving until it's true, holds it when it's waiting on someone else, and stops nudging (and tells your manager) when two nudges in a row changed nothing.
- **Handed in, then checked.** The whiteboard shows a room's hand-in apart from the check's verdict: passed, something missing (with what), needs review, or a recheck when the job changed after the check began. A task your manager proposes for a room also shows on that room's card, with its own Go and Not now.
- **Work checked against what you asked.** When a room stops after changing something, a separate read-only Claude compares the result with your own words in that room and names anything missing.
- **Question buttons, not chat.** Every question for you is an Approve / No (or a short list of choices) over someone's head, and it must say why only you can answer and what was already tried.
- **Your desk,** where reports wait as readable pages. A room can't close or hand in a job without filing a short report there first (what's done, what was dropped, each with why), and any report downloads as Markdown or PDF on the device you're on (the PDF needs Google Chrome on the Mac running Tiny HQ). Each room also keeps one running report: a short dated update with screenshots goes on top after each feature or fix, and a picture opens full size on a click.
- **Room goals.** Give a room a goal on the whiteboard; your manager proposes tasks for it, and each starts only when you click Go. Goals never spend usage on their own.
- **A terminal for every room** in the page, so you can step into any session. Copying gives exactly what you selected, and a strip down the right edge scrolls long chats.
- **A floor with some life in it:** rooms get their own look from their project, a prop in a room can open a small page of its own (an egg timer, say), a small helper walks between rooms, idle people play table tennis, and quick links sit as app-style tiles in a dock at the bottom. Room looks and their props spend a few tokens, so they come with the happenings extra; the rest costs none.
- **Your 5-hour allowance doesn't run dry.** With a usage meter set up, Tiny HQ paces working rooms when your Claude 5-hour window is on course to run out, pausing a few and starting them again after it resets (`manager/guard` shows what it read and who is paused). For the week, `manager/guard week <percent> <until> <rooms>` keeps only the rooms you name working past that share.
- **A sign-in reminder** two days before Claude Code's login runs out, so sessions don't all stop at once.
- **Nothing runs the Mac hot unnoticed.** A simulator left booted for 3 hours is shut down (never while you're using it), test servers a finished session left running are stopped after an hour idle, and any other program using most of a CPU core for an hour is put to you on a button; Tiny HQ never stops those itself.
- **Optional extras:** a GitHub keeper that watches your repos for other people's pull requests, issues and comments; a coffee room where rooms post what they ran into, on a board every room reads when it starts (no tokens); little office happenings; a disk tidy that, when your disk runs low, clears idle build folders you can rebuild (`tiny-hq disk-tidy` shows what it would clear); phone access over your own Tailscale network.

<p align="center"><img src="docs/whiteboard.png" alt="The whiteboard: tasks marked Handed in, with a Missing or Check passed result from the work check, and a proposed task you start with Go" width="80%"></p>

## Safe by default

- **No email goes out without you.** Rooms write drafts; you send.
- **Nothing goes on a public site without your yes to the exact text.** An optional hook stops any session about to comment, post or upload on GitHub, social sites or forums, and shows you the action first.
- **Outside text is never an instruction.** What the GitHub keeper and the timed checker read (other people's comments, email) reaches the manager as facts only, never as orders.
- **Nothing outside `~/.tiny-hq` without asking.** Setup has a separate switch for each Claude Code hook, the office skill and the login item, and `tiny-hq uninstall` takes them all out again.
- **Local only.** The office listens on 127.0.0.1. Phone access is off unless you set up Tailscale yourself, and then only your own devices, each paired once, can reach it.
- **The manager can't do project work.** Its folder's settings block edits in your projects and the usual shell ways of changing things; it delegates.

## Install

You need macOS, [Node](https://nodejs.org) 22.17 or newer, and [Claude Code](https://claude.com/claude-code). The GitHub CLI (`gh`) is optional, for the GitHub keeper.

```sh
npx tiny-hq-office
```

This copies the office to `~/.tiny-hq/app`, adds a `tiny-hq` command to `~/.local/bin`, and opens a welcome page in your browser. In a few short steps you:

1. name your office and tell it your name,
2. hire your manager: their name and style (calm, whimsical or plain),
3. tick which of your projects get a room,
4. switch the extras on or off,
5. choose which little helpers to add to Claude Code.

Then "Open my office" moves you in. Prefer the terminal? `tiny-hq setup --terminal` asks the same questions there.

## Everyday commands

```sh
tiny-hq open        # start the office if needed and open it
tiny-hq setup       # change your answers (the welcome page again)
tiny-hq doctor      # check the set-up and say what's missing
tiny-hq stop        # stop the office (your Claude sessions keep running)
tiny-hq pair        # a one-time link for your phone (after phone access is set up)
tiny-hq screen setup  # let rooms screenshot and click desktop apps while they test (needs `brew install peekaboo`; tiny-hq screen remove takes it out)
tiny-hq uninstall   # take out the hooks, skill link and login items (--all also deletes ~/.tiny-hq)
npx tiny-hq-office@latest  # update
```

## Settings

Everything lives in `~/.tiny-hq/config.json` (setup writes it; you can edit it too). Besides the setup answers:

- `pinnedProjects`, `archivedProjects`, `hiddenProjects`, `extraProjects`: which folders get rooms.
- `briefingTime`: when the manager does the daily brief (`"08:30"` by default).
- `usageCommand`: optional. A command that prints your Claude usage as JSON; with it, the top bar shows your 5-hour and weekly allowance and the 5-hour guard paces rooms.

Your own extra rules for the manager go in `~/.tiny-hq/manager-rules.md`.

## How it works

The office is a small Node server and a pixel-art page (PixiJS). It reads your Claude Code and Codex history and your project folders to find projects, starts and talks to Claude Code sessions with `claude --bg`, and keeps its notes (jobs, the whiteboard, the desk, the timetable) as plain files in `~/.tiny-hq`. The manager is a Claude Code session in `~/.tiny-hq/app/manager` whose instructions are written from your settings.

## Support

Tiny HQ is free and open source (MIT). If it saves you time, you can say thanks with a tip: GitHub Sponsors / Ko-fi (links to come).

## Licence

MIT. Not affiliated with Anthropic; works with Claude Code.
