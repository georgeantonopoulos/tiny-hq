// The 5-hour guard (src/team/five-hour.ts), seen and tested from the shell.
//   guard                      what it last read, its limit, and who is paused
//   guard week <percent> <until> <room folder>...
//        from that share of the week's Claude allowance, only these rooms work until then (the owner's choice)
//   guard week off
//   guard drill <room folder> [minutes]
//        stop that room's working session on the next tick, as the guard would over its limit, and
//        let it carry on after <minutes> (default 3): proof the stop and the resume work on a real room.

import { realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_PATH, DATA_DIR } from '../paths.ts';
import { loadGuard, type Drill } from '../team/five-hour.ts';
import { loadConfig } from '../config.ts';
import { parseUsage, usageReader } from '../team/budget.ts';
import { loadWeek, saveWeek, untilRefused, weekWhy } from '../team/week-hold.ts';

const [cmd, arg, mins, ...folders] = process.argv.slice(2);
const WEEK = join(DATA_DIR, 'week-hold.json');
const at = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

if (!cmd) {
  const g = loadGuard(join(DATA_DIR, 'five-hour.json'));
  const r = [...g.readings].sort((a, b) => b.at - a.at)[0];
  console.log(r ? `Last reading: ${r.used}% at ${at(r.at)}${r.resetsAt ? `, resets ${at(r.resetsAt)}` : ''}` : 'No reading yet.');
  console.log(g.why ? `Now: ${g.why}` : 'Now: nothing decided yet.');
  const w = loadWeek(WEEK);
  if (w && Date.now() < w.until) console.log(`Week: ${g.week !== undefined ? 'ON' : 'waiting'}, ${weekWhy(w)}`);
  for (const p of g.paused) console.log(`Paused: ${p.cwd} since ${at(p.at)}${p.until ? `, until ${at(p.until)}` : ''}${p.drill ? ' (drill)' : p.week ? ' (week)' : ''}, tries ${p.tries ?? 1}`);
} else if (cmd === 'week' && arg === 'off') {
  rmSync(WEEK, { force: true });
  console.log('Weekly hold removed: the rooms it stopped carry on at the next tick.');
} else if (cmd === 'week' && arg) {
  const from = Number(arg);
  const until = Date.parse(mins ?? '');
  if (!(from >= 1 && from <= 100)) throw new Error('percent: 1 to 100');
  if (!(until > Date.now() && until < Date.now() + 8 * 86_400_000)) throw new Error('until: a time within the next 8 days, such as 2026-12-23T10:00');
  const read = usageReader(loadConfig(CONFIG_PATH).usageCommand);
  if (!read) throw new Error('the weekly hold reads your usage meter: set usageCommand in the config first');
  const no = untilRefused(until, parseUsage(await read('claude'))?.weekly?.resetsAt);
  if (no) throw new Error(`until: ${no}`);
  if (!folders.length) throw new Error('name at least one room folder that keeps working');
  const c = { from, until, keep: folders.map((f) => realpathSync(f)) };
  saveWeek(WEEK, c);
  console.log(`Weekly hold set: ${weekWhy(c)}`);
} else if (cmd === 'drill' && arg?.startsWith('/')) {
  const minutes = mins ? Number(mins) : 3;
  if (!(minutes >= 1 && minutes <= 30)) throw new Error('minutes: 1 to 30');
  let folder = arg.replace(/\/+$/, '');
  try {
    folder = realpathSync(folder);
  } catch {
    /* kept as typed */
  }
  const d: Drill = { folder, at: Date.now(), minutes };
  writeFileSync(join(DATA_DIR, 'five-hour-drill.json'), JSON.stringify(d));
  console.log(`Drill set: the guard stops ${folder}'s working session once it is working (within 10 min) and the owner isn't on it, and it carries on about ${minutes} min later. Watch with: manager/guard`);
} else {
  console.error('usage: guard | guard week <percent> <until> <room folder>... | guard week off | guard drill <room folder> [minutes]');
  process.exit(1);
}
