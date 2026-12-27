// The floor room a session or folder belongs to: the session's own room, else the room the folder is
// in or is a worktree or clone of. Shared by manager/ask (buttons) and manager/desk (project pages).

import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, MANAGER_DIR } from '../paths.ts';
import { tagFile } from '../team/leads.ts';
import { roomOfFolder, roomOfSession } from './room-of-folder.ts';
import { floorPath, loadSeats } from './seats.ts';

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

// undefined: no room. Without a floor record, the folder itself.
export function officeRoom(f: string, session?: string): string | undefined {
  const seats = loadSeats(floorPath(DATA_DIR));
  if (!seats) return f;
  const rooms = [...seats.seated, MANAGER_DIR].map(real);
  return (session ? roomOfSession(session, rooms) : undefined) ?? roomOfFolder(f, rooms);
}

export const isManagerRoom = (room: string) => real(room) === real(MANAGER_DIR);

// Who sits there and what the room is called, from its name tag; the folder's own name without one.
export function roomLabel(room: string, dataDir = DATA_DIR): { name: string; person?: string } {
  if (isManagerRoom(room)) return { name: 'Tiny HQ', person: 'your manager' };
  try {
    const m = /You are (.+?), the person at the desk of the (.+?) room\./.exec(readFileSync(tagFile(join(dataDir, 'tags'), room), 'utf8'));
    if (m) return { name: m[2]!, person: m[1]! };
  } catch {}
  return { name: (room.split('/').filter(Boolean).pop() ?? room).replace(/[-_]+/g, ' ') };
}
