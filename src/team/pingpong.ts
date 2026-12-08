// A table tennis match on the floor between two idle workers. manager/pingpong writes the call; the page reads it from
// /api/sessions and plays the match (web/app/office.ts tableTennis). Costs no tokens.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../paths.ts';

export const PINGPONG_PATH = join(DATA_DIR, 'pingpong.json');

export interface MatchCall {
  at: number;
  players?: string[]; // "lead:<room>" ids; left out, the page picks two idle people
}

export function callMatch(players: string[] = [], path = PINGPONG_PATH, now = Date.now()): MatchCall {
  const call: MatchCall = { at: now, ...(players.length ? { players: players.slice(0, 2) } : {}) };
  writeFileSync(path, JSON.stringify(call));
  return call;
}

export function lastMatch(path = PINGPONG_PATH): MatchCall | undefined {
  try {
    const m = JSON.parse(readFileSync(path, 'utf8')) as MatchCall;
    if (typeof m.at !== 'number') return undefined;
    return { at: m.at, ...(Array.isArray(m.players) ? { players: m.players.filter((p) => typeof p === 'string').slice(0, 2) } : {}) };
  } catch {
    return undefined;
  }
}
