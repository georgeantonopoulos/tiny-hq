// A prop's page: a small game or toy a room keeps in its own folder. A prop in a room's look
// may name one .html file in the room's own folder ("opens"); Tiny HQ serves that one file, as text
// for the page to show in a sealed frame (web/app/room-page.ts), never as a page of its own.
// Only a file a room's look names, only inside that room's folder (links followed, then checked), a
// plain file under 1 MB.

import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { validOpens, type Flair } from '../../web/app/flair-kit.ts';

export const MAX_ROOM_PAGE = 1024 * 1024;

export function roomPage(looks: Record<string, Flair>, room: string, n: number): { name: string; html: string } | undefined {
  const prop = Number.isInteger(n) && n >= 0 ? looks[room]?.props?.[n] : undefined;
  if (!prop?.opens || !validOpens(prop.opens)) return undefined;
  try {
    const root = realpathSync(room);
    const file = realpathSync(join(root, prop.opens));
    if (!file.startsWith(root + sep)) return undefined;
    const st = lstatSync(file);
    if (!st.isFile() || st.size > MAX_ROOM_PAGE) return undefined;
    return { name: prop.name, html: readFileSync(file, 'utf8') };
  } catch {
    return undefined;
  }
}
