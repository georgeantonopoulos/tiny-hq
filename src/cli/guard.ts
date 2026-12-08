// The 5-hour guard (src/team/five-hour.ts), seen and tested from the shell.
//   guard                      what it last read, its limit, and who is paused
//   guard drill <room folder> [minutes]
//        stop that room's working session on the next tick, as the guard would over its limit, and
//        let it carry on after <minutes> (default 3): proof the stop and the resume work on a real room.

import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../paths.ts';
import { loadGuard, type Drill } from '../team/five-hour.ts';

const [cmd, arg, mins] = process.argv.slice(2);
const at = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

if (!cmd) {
  const g = loadGuard(join(DATA_DIR, 'five-hour.json'));
  const r = [...g.readings].sort((a, b) => b.at - a.at)[0];
  console.log(r ? `Last reading: ${r.used}% at ${at(r.at)}${r.resetsAt ? `, resets ${at(r.resetsAt)}` : ''}` : 'No reading yet.');
  console.log(g.why ? `Now: ${g.why}` : 'Now: nothing decided yet.');
  for (const p of g.paused) console.log(`Paused: ${p.cwd} since ${at(p.at)}${p.until ? `, until ${at(p.until)}` : ''}${p.drill ? ' (drill)' : ''}, tries ${p.tries ?? 1}`);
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
  console.error('usage: guard | guard drill <room folder> [minutes]');
  process.exit(1);
}
