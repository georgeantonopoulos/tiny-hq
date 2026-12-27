import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findHogs, HOG_WINDOW_MS, isSystem, nameOf, parsePs, seconds, SIM_MAX_MS, simsToStop, type Sample, startsProgram } from '../src/team/runaway.ts';

const SIM = '/private/var/run/com.apple.security.cryptexd/mnt/com.apple.iPhoneOS.SimulatorRuntime-v24/Library/Developer/CoreSimulator/Profiles/Runtimes/iOS 27.2.simruntime/Contents/Resources/RuntimeRoot/System/Library/ExtensionKit/Extensions/WebContentExtension.appex/com.apple.WebKit.WebContent';

test('ps times parse', () => {
  assert.equal(seconds('885:31.32'), 885 * 60 + 31.32);
  assert.equal(seconds('07-05:44:48'), 7 * 86_400 + 5 * 3600 + 44 * 60 + 48);
  assert.equal(seconds('00:26'), 26);
  const p = parsePs(`  644 885:31.32 07-05:44:48 /System/Library/WindowServer -daemon\n56383 5000:00.00 04-03:06:41 ${SIM}\n`);
  assert.equal(p.length, 2);
  assert.equal(p[1]!.command, SIM);
});

test('a simulator left booted is shut down after 3 hours, unless the owner is using it', () => {
  const sims: Record<string, number> = {};
  assert.deepEqual(simsToStop(['a'], sims, false, 0), [], 'first seen now');
  assert.deepEqual(simsToStop(['a', 'b'], sims, false, SIM_MAX_MS - 1), []);
  assert.deepEqual(simsToStop(['a', 'b'], sims, false, SIM_MAX_MS), ['a']);
  simsToStop(['b'], sims, false, SIM_MAX_MS + 1);
  assert.deepEqual(Object.keys(sims), ['b'], 'a shut-down simulator is forgotten, so a new boot gets a fresh 3 hours');
  // The owner at Simulator or Xcode restarts the clock, so 5 minutes after they look away it isn't cut off.
  assert.deepEqual(simsToStop(['b'], sims, true, 10 * SIM_MAX_MS), [], 'the owner at the Simulator');
  assert.deepEqual(simsToStop(['b'], sims, false, 10 * SIM_MAX_MS + 5 * 60_000), []);
  assert.deepEqual(simsToStop(['b'], sims, false, 11 * SIM_MAX_MS), ['b']);
});

test('a program burning most of a core for an hour is reported once; the OS and simulators are not', () => {
  const samples = new Map<number, Sample[]>();
  const told = new Set<number>();
  const at = (min: number, hogCpu: number) => [
    { pid: 1, cpuSec: hogCpu, ageSec: 99_999, command: '/Applications/Foo.app/Contents/MacOS/Foo' },
    { pid: 2, cpuSec: hogCpu, ageSec: 99_999, command: '/System/Library/WindowServer' },
    { pid: 3, cpuSec: hogCpu, ageSec: 99_999, command: SIM },
    { pid: 4, cpuSec: min * 6, ageSec: 99_999, command: '/opt/homebrew/bin/node' }, // 10% of a core
  ];
  let hogs: ReturnType<typeof findHogs> = [];
  for (let min = 0; min <= 60; min += 5) hogs = findHogs(at(min, min * 60 * 0.95), samples, told, min * 60_000);
  assert.deepEqual(hogs.map((h) => h.proc.pid), [1]);
  assert.ok(hogs[0]!.share > 0.9);
  assert.equal(nameOf(hogs[0]!.proc.command), 'Foo');
  told.add(1);
  assert.deepEqual(findHogs(at(65, 65 * 60 * 0.95), samples, told, 65 * 60_000), [], 'told once');
  assert.ok(samples.get(1)!.length <= 14, 'samples stay small');
  // A short burst (a 5-minute build on four cores) is never a hog.
  const s2 = new Map<number, Sample[]>();
  for (let min = 0; min <= 60; min += 5) hogs = findHogs([{ pid: 9, cpuSec: Math.min(min, 5) * 60 * 4, ageSec: 1, command: '/x/rustc' }], s2, new Set(), min * 60_000);
  assert.deepEqual(hogs, []);
  assert.ok(HOG_WINDOW_MS >= 60 * 60_000);
});

test('names read as the owner would say them', () => {
  assert.equal(nameOf('/Applications/Google Chrome.app/Contents/Frameworks/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/x --type=renderer'), 'Google Chrome (Google Chrome Helper (Renderer))');
  assert.equal(nameOf('/Users/sam/.cargo/bin/cargo check'), 'cargo');
  assert.ok(isSystem('/usr/libexec/foo') && isSystem('(kernel_task)') && isSystem('/System/Library/WindowServer'));
  // What rooms start counts, bare names included.
  for (const c of ['node server.js', 'npm run dev', 'claude', 'python3 x.py', '/usr/bin/python3 x.py', '/usr/local/bin/node', '/Applications/Foo.app/x'])
    assert.ok(!isSystem(c), c);
});

// The room that started a hot program is asked first.
import { ASK_WINDOW_MS, ownerByMention, ownerByParent, roomHotLine, searchWord } from '../src/team/runaway.ts';
import { mayReach } from '../src/office/on-call.ts';
import { readFileSync as readSrc } from 'node:fs';

test('owner: a program started by a session belongs to that session, through any number of parents', () => {
  const parents = new Map([[500, 400], [400, 300], [300, 1], [900, 1]]);
  const sessions = [{ pid: 300, name: 'cody' }, { pid: 77, name: 'other' }];
  assert.equal(ownerByParent(500, parents, sessions)?.name, 'cody');
  assert.equal(ownerByParent(900, parents, sessions), undefined, 'launchd child: no parent owner');
  assert.equal(ownerByParent(5, new Map([[5, 6], [6, 5]]), sessions), undefined, 'a loop ends');
  assert.equal(ownerByParent(300, parents, sessions), undefined, 'a hot session is never told to stop itself');
});

test('owner: an app opened with `open` belongs to the session that last started it, within a day', () => {
  const now = 10 * 3600_000;
  const rooms = [
    { s: 'emulator', text: '{"name":"Bash","input":{"command":"open -a PlayBox --args x"}}', at: now - 3600_000 },
    { s: 'talker', text: 'PlayBox is heavy, I will not run it', at: now - 60_000 },
    { s: 'compiler', text: '{"command":"cargo build"}', at: now - 60_000 },
    { s: 'old', text: '{"command":"open -a PlayBox"}', at: now - 30 * 3600_000 },
    { s: 'part', text: '{"command":"open -a PlayBoxX"}', at: now - 60_000 },
  ];
  assert.equal(searchWord('/Applications/PlayBox.app/Contents/MacOS/PlayBox --x'), 'PlayBox');
  assert.equal(ownerByMention('PlayBox', rooms, now, now - 3600_000), 'emulator');
  assert.equal(ownerByMention('PlayBox', rooms, now, now - 20 * 60_000), undefined, 'a copy you opened long after is yours');
  assert.equal(ownerByMention('node', [{ s: 'a', text: '{"command":"node x"}', at: now }], now, now), undefined, 'common names say nothing');
  const main = readSrc(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  assert.match(main, /filter\(\(x\) => !worksIn\(x\.realCwd, MANAGER_DIR\)\)\.map\(\(x\) => \(\{ s: x, \.\.\.transcriptTail/, 'your manager never owns an app by mention');
});

test('owner: the room is asked after 20 minutes, the line tells it to quit unless needed, and it reaches every room', () => {
  assert.ok(ASK_WINDOW_MS <= 20 * 60_000);
  const line = roomHotLine({ proc: { pid: 29368, cpuSec: 0, ageSec: 0, command: '/Applications/PlayBox.app/Contents/MacOS/PlayBox' }, share: 0.82 });
  assert.match(line, /PlayBox \(pid 29368\)/);
  assert.match(line, /quit it now/);
  assert.equal(mayReach('/Users/x/Dev/Game Lab_Mods', 'hot', ['/Users/x/Dev/Game Lab_Mods']), true);
  const main = readSrc(new URL('../src/daemon/main.ts', import.meta.url), 'utf8');
  const fn = main.slice(main.indexOf('async function runaways'), main.indexOf('// The phone door'));
  assert.match(fn, /findHogs\(procs, askSamples, asked, now, ASK_WINDOW_MS\)/);
  assert.match(fn, /typeInto\(owner, roomHotLine\(h\)[^\n]*'hot'\)/);
});

test('owner: only a command that starts the program counts, not one that looks for it or ends it', () => {
  const now = 10 * 3600_000;
  const ran = (command: string) => ownerByMention('PlayBox', [{ s: 'room', text: JSON.stringify({ command }), at: now }], now, now);
  for (const c of ['open -a PlayBox', 'open -na PlayBox --args -x', 'open build/PlayBox.app', 'open -a "PlayBox"', 'cd app && ./out/PlayBox --demo', 'nohup PlayBox &', '/Applications/PlayBox.app/Contents/MacOS/PlayBox']) {
    assert.equal(ran(c), 'room', c);
  }
  for (const c of ['pgrep PlayBox', 'grep -r PlayBox src', 'kill $(pgrep -f PlayBox)', 'ls /Applications/PlayBox.app', 'echo open the PlayBox docs', 'open notes/PlayBox.txt']) {
    assert.equal(ran(c), undefined, c);
  }
});

test('only a command that starts a program counts, whatever it quotes or puts in front', () => {
  for (const c of [
    'DEBUG=1 ./out/PlayBox',
    'env X=1 PlayBox',
    'timeout 60 ./PlayBox',
    './out/PlayBox>log.txt',
    './out/PlayBox 2>&1 &',
    '"/srv/My Apps/PlayBox" --demo',
    'if true; then PlayBox; fi',
    'open -g file.txt -a PlayBox',
    'cd out && nohup ./PlayBox &',
    'open build/PlayBox.app',
  ])
    assert.ok(startsProgram(c, 'PlayBox'), c);
  for (const c of [
    'pgrep -fl "Xcode|PlayBox"',
    'grep -E "(PlayBox|Other)" log',
    'ps aux | grep -E "a|PlayBox"',
    'git commit -m "fix; PlayBox"',
    "cat > notes.txt <<'EOF'\nPlayBox\nEOF",
    'ls out # then; PlayBox',
    'echo hi > PlayBox',
    'kill $(pgrep PlayBox)',
    'open -a TextEdit PlayBox',
  ])
    assert.ok(!startsProgram(c, 'PlayBox'), c);
});

test('owner: the latest launch wins, not the room that was busy last', () => {
  const now = 100 * 3600_000;
  const line = (hoursAgo: number, command: string) => JSON.stringify({ timestamp: new Date(now - hoursAgo * 3600_000).toISOString(), message: { command } });
  const rooms = [
    { s: 'long ago', text: [line(48, 'open -a PlayBox'), line(0, 'ls')].join('\n'), at: now },
    { s: 'earlier', text: [line(5, 'open -a PlayBox'), line(0, 'ls')].join('\n'), at: now },
    { s: 'latest', text: line(1, 'open -a PlayBox'), at: now - 3600_000 },
  ];
  assert.equal(ownerByMention('PlayBox', rooms, now, now - 3600_000), 'latest');
  assert.equal(ownerByMention('PlayBox', rooms.slice(0, 1), now, now - 48 * 3600_000), undefined, 'a launch over a day old says nothing');
});
