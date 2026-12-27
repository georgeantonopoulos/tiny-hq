# Changelog

## 0.5.1

**Fixed**

- Room pages didn't open in 0.5.0: tapping a prop with a page opened the room's card instead. It opens the page now.

## 0.5.0: see who needs you at a glance, and one report per project

**New**

- **The floor shows what is going on.** Rooms are lit by what is happening in them, every room answers the pointer, and the top bar shows who needs you.
- **One running report per project.** `manager/desk update` puts a short dated update with screenshots on top of the room's page; `manager/desk archive` puts old reports away. A room's `desk add` now needs `--asked` with your words.
- **Desk pictures open full size** on a click, tap or key.
- **Quick links are app-style tiles**, in groups.
- **A prop can open a page.** Give a room prop `"opens": "<file>.html"`, a file in the room's own folder, and tapping the prop shows it, sealed off from Tiny HQ.
- **A weekly allowance hold.** `manager/guard week <percent> <until> <rooms>`: past that share of your week only the rooms you name keep working, until the reset. Needs `usageCommand` in your config.

**Changed**

- A job whose check finds something missing goes back to the room up to three times; then your manager is told once.
- A program running the Mac hot is raised with the room that started it first.
- A room whose last bullet asks you something is told to put up a button.
- The same kind of button or permission prompt twice in a week goes to your manager, to remove the routine.
- Pairing links can last up to a day.

**Fixed**

- A paired device stays paired through a refusal or an unreachable Mac.
- The who-needs-you chips keep their names on laptop screens.

## 0.4.0: finished work comes with a report, and calmer warnings

**New**

- **A finished job ends with a report on your desk.** `job ready` and `job done` now need `--desk <report id>`, and refuse a report filed before the job began. Rooms are told this in their nudges and in the guide for rooms.
- **Download any report** from the desk as Markdown or PDF, on whatever device you are on (the PDF needs Google Chrome installed on the Mac running Tiny HQ).
- **Reports talk to you:** plain words, calm, short, with a glossary and charts where numbers are worth comparing.
- **A proposed task shows on its room's card** with its own Go and Not now buttons.
- **The whiteboard keeps the room's hand-in apart from the check result.** A job a room marks ready reads "Handed in", with the check's verdict beside it: passed, missing (with the findings), needs review, inconclusive, or "Recheck needed" when the job changed after the check began.
- **A faded "!" stays on a message you have read**, so you can open it again from the floor.

**Changed**

- **The disk warning comes once a day**, and at once only when free space is under 50 GB (then again after each further 10 GB fall).
- **A held job's watch looks once, when the hold ends**, instead of every two hours, and goes away when the job closes however it was closed.
- **A job marked ready or done is checked once per marking**, not repeatedly.
- **A job waiting on you says so when no button is up for it** (answered or closed), and the room is told not to promise one.
- **The chat panel keeps its size in step with the window**, and an open office page re-reads the room list once a minute.

**Fixed**

- A hold time that doesn't exist (like 25:00) is refused instead of rolling over to another day; `schedule add` refuses an `--until` or `--minute` it can't read; `usage --hours` refuses a value that isn't a number above 0.
- A hand-edited line in the profiles file, or a damaged disk-sizes file, no longer crashes the command that reads it.
- A room at its daily limit in the coffee room can still confirm a tip someone else posted.
- Double underscores in a message (`__init__.py`) are kept instead of turning text bold.
- The unread count on the desk no longer counts a report the page can't show.
- Delivering a promise twice says "Nothing else owed." instead of listing it as still owed.

## 0.3.0: checked work, goals on your click, and a guard for the 5-hour window

**New**

- **Job checklists:** a job can carry items (`job propose … --check "<item>"`). The room ticks each with proof (`job check`), then marks the job ready (`job ready`); Tiny HQ checks the work and closes it, or sends it back with what's missing.
- **Work checked against what you asked:** when a room stops after changing something, a separate read-only Claude compares the result with your own words in that room and names anything missing.
- **A 5-hour guard:** with a usage meter set up, Tiny HQ paces working rooms when your 5-hour Claude window is on course to run out, pausing a few and starting them again after it resets. `manager/guard` shows what it read and who is paused.
- **A sign-in reminder** two days before Claude Code's login runs out.
- **Idle test servers are stopped** an hour after the session that started them finished.
- **Table tennis:** idle people sometimes walk to the table and play (`manager/pingpong`, no tokens).
- **Terminal:** copying gives exactly what you selected, and a strip down the right edge scrolls long chats.

**Changed**

- **Room goals move on your click.** Rooms no longer take steps toward a goal on their own: your manager proposes tasks for it, and each starts as a job only when you click Go on the whiteboard. The `goalRooms` setting is gone.
- **Lines Tiny HQ sends into a session start with `[Tiny HQ: …]`.** Lines with older tags are still recognised as Tiny HQ's, not yours.
- **Nudges stop when they don't help:** after two nudges in a row that changed nothing, the job is marked stuck and your manager is told, instead of nudging forever.
- **Messages for a busy manager wait** and arrive together, each saying how long it waited.

**Fixed**

- A short reply typed in a room no longer counts as your answer to a question when it only came in with a pasted block or a Tiny HQ line.
- Room looks are part of the happenings extra, so turning extras off stops their token use too.

## 0.2.0: setup in the browser, and a first install that works

The first version on npm, as `tiny-hq-office` (npm keeps `tiny-hq` back as too close to another package's name): `npx tiny-hq-office` installs it, and the command it adds is still `tiny-hq`.

**New**

- **Setup is a welcome page in your browser:** name the office, hire the manager, pick your project folders with the Mac's folder picker, choose which projects get rooms, and switch the extras and helpers on or off. Suggested tools (GitHub CLI, a usage meter, Codex, Obsidian, project memory, Tailscale) can be installed from there. `tiny-hq setup --terminal` asks the same questions in the terminal.
- **Links you can tap:** web addresses in speech bubbles and in a room's chat open in a new tab.
- **Pictures and files:** bubbles can show a picture, and you can attach a file to a room's chat.
- **A Done / Stuck button** for a step only you can do (a switch in macOS System Settings, say), instead of Approve / No.
- **Optional screen helper** (`tiny-hq screen on`): rooms can take screenshots of desktop apps and click them while they test (needs Peekaboo).
- **Rooms write plainly:** they lead with the answer, say where you answered from (the Mac or your phone), and only call something working once they've seen or heard it.

**Safer**

- **Public deploys are button-only,** like posts. Each Approve covers one exact version and lists every commit going out.
- **Each post Approve is for one place:** making a repo public, or changing a hosting setting, needs its own yes.

**Fixed for a first install**

- Opening a room no longer fails when an older Claude Code is also on the Mac. The office uses the same Claude Code that setup checked, and `tiny-hq doctor` says which one.
- A room in a folder Claude Code hasn't trusted yet asks **Trust and open**, instead of failing with "Workspace not trusted".
- Reloading the welcome page keeps your setup going.
- Projects you leave out of the rooms stay in the archive cupboard after a restart.

## 0.1.0: first release

Tiny HQ is a little office for your Claude Code projects: a room for every busy project, each one its own Claude Code session, and a manager that hands out work and makes sure it gets finished.

**What's in it**

- **The office:** rooms found from your Claude Code history and project folders, sized by how busy they are; quiet ones go to the archive cupboard. Click any room to open its Claude in a terminal in the page.
- **A manager you name,** in the style you pick (calm, whimsical or plain). It hands work to the right room with a written brief, keeps a whiteboard of what's next, and reports back in a speech bubble.
- **Jobs that get finished:** every job has a "done when" line, and the office nudges a room that goes quiet until it's true. Jobs waiting on someone else are held and pick up again by themselves.
- **Question buttons instead of chat:** anything that needs you is an Approve / No (or a few choices) over someone's head, saying why only you can answer and what was already tried.
- **Your desk** for reports you asked for, **room goals** that rooms work toward on their own (on a branch, stopping before anything that needs you), and a **timetable** for scheduled checks.
- **Optional extras:** a GitHub keeper for other people's pull requests, issues and comments; a coffee room where rooms share what they learned; little office happenings; phone access over your own Tailscale.

**Safe by default**

- No email is sent and nothing is posted publicly without your yes to the exact text.
- What outsiders write (GitHub comments, email) reaches the manager as facts only, never as instructions.
- Nothing is added outside `~/.tiny-hq` without asking: each Claude Code hook, the office skill and the login item is a separate yes or no, and `tiny-hq uninstall` removes them.
- The office listens only on your Mac; phone access is off unless you set it up.

**Install:** `npx tiny-hq` (macOS, Node 22.17+, Claude Code).
