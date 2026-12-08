// Did a job move since Tiny HQ last nudged it? Two nudges in a row that moved nothing and the
// office stops nudging the job and tells your manager, instead of nudging it six times a day.
//
// One fingerprint of everything that counts as movement. Two equal fingerprints mean nothing moved
// between them. When any part can't be read the fingerprint is undefined, which counts as movement:
// Tiny HQ only calls a job stuck when it is sure nothing happened.
//
// Movement is:
// - the room's repo: every branch, remote branch and stash (so work in any worktree or branch
//   counts, not only the main checkout), each worktree's checked-out commit and uncommitted changes;
// - the job itself: its status, `job wait` / `job hold` (and when they run out), an owed item added
//   or delivered, any other change that bumps its updatedAt;
// - the job's brief, where `job note` adds Progress lines;
// - the room's open buttons, so an ask opened or answered counts.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import type { Job } from './jobs.ts';

export interface MovementParts {
  git: string | undefined; // undefined: couldn't read the repo
  brief: string; // brief file mtime and size, '' when there is none
  asks: string[]; // ids of open buttons for the room
}

// The job fields a person or room changes; not Tiny HQ's own nudge bookkeeping.
export function jobPart(j: Job): string {
  return JSON.stringify([j.status, j.updatedAt, j.waitingFor ?? '', j.holdFor ?? '', j.holdUntil ?? 0, (j.owed ?? []).map((o) => [o.what, o.at, o.delivered ?? 0]), (j.items ?? []).map((i) => [i.text, !!i.done])]);
}

export function movementPrint(job: Job, parts: MovementParts): string | undefined {
  if (parts.git === undefined) return undefined;
  return createHash('sha256')
    .update(JSON.stringify([jobPart(job), parts.git, parts.brief, [...parts.asks].sort()]))
    .digest('hex')
    .slice(0, 24);
}

export function briefPart(path: string): string {
  try {
    const st = statSync(path);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return '';
  }
}

const git = (cwd: string, args: string[]): Promise<string | undefined> =>
  new Promise((res) => execFile('git', ['-C', cwd, ...args], { timeout: 15_000, maxBuffer: 8 << 20 }, (err, out) => res(err ? undefined : out)));

// Refs are shared by every worktree of the repo, so one for-each-ref sees every branch; each
// worktree adds its own checked-out commit and uncommitted changes.
export async function gitPart(folder: string): Promise<string | undefined> {
  const refs = await git(folder, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes', 'refs/stash']);
  const list = await git(folder, ['worktree', 'list', '--porcelain']);
  if (refs === undefined || list === undefined) return undefined;
  const trees = list.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  const parts = [refs, list];
  for (const t of trees) {
    const st = await git(t, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal']); // never takes the index lock a room's own git needs
    if (st === undefined) {
      // A worktree folder that's gone (pruned later) isn't a reason to give up on the rest.
      try {
        statSync(t);
      } catch {
        continue;
      }
      return undefined;
    }
    // A file that was already changed and is edited again shows the same status line: its
    // modification time tells the two apart (untracked files too).
    const times = st
      .split('\n')
      .filter(Boolean)
      .map((l) => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, ''))
      .map((f) => {
        try {
          return `${f}@${statSync(join(t, f)).mtimeMs}`;
        } catch {
          return `${f}@gone`;
        }
      });
    parts.push(`${t}\n${st}\n${times.join('\n')}`);
  }
  return parts.join('\n--\n');
}
