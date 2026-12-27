#!/usr/bin/env node
// PermissionRequest hook (global, in ~/.claude/settings.json): Claude Code is about to show a
// permission prompt, so this session is now waiting for the owner. Notes it in
// ~/.tiny-hq/waiting/<session_id>.json for the office, which puts a hand over that
// room's head (Claude Code still reports a session at a permission prompt as "working",
// so without this a room could sit on a prompt with nothing over its head).
// Each prompt is also added to waiting/prompts.jsonl for the repeat watch: the note keeps only the
// latest, and a second prompt within a minute would be lost.
// Decides one thing only: a room's call to Claude's computer-use tool is turned down with a
// pointer to peekaboo (COMPUTER_USE below); every other prompt shows as normal. Best effort.

import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isRoom } from './room-ask-guard.mjs';

const dir = join(process.env.CM_DATA_DIR ?? join(homedir(), '.tiny-hq'), 'waiting');

function note(input, now = Date.now()) {
  const id = typeof input?.session_id === 'string' ? input.session_id : '';
  if (!/^[0-9a-f-]{8,64}$/i.test(id)) return undefined;
  const tool = typeof input.tool_name === 'string' ? input.tool_name.slice(0, 80) : 'a tool';
  const ti = input.tool_input ?? {};
  const what = typeof ti.command === 'string' ? ti.command : typeof ti.file_path === 'string' ? ti.file_path : typeof ti.url === 'string' ? ti.url : '';
  return { id, row: { at: now, tool, what: what.replace(/\s+/g, ' ').trim().slice(0, 120), cwd: typeof input.cwd === 'string' ? input.cwd : '' } };
}

// Claude's own screen tool (computer-use) can't work in Tiny HQ's rooms: they run in the
// background, and macOS gives Accessibility and Screen Recording to the owner's terminal, not to
// them, so a room's call would sit on a "needs macOS permissions" prompt until the owner came back.
// The room guide already says never to use it; this turns the request down so nobody waits on it.
// peekaboo holds those grants, through the screen helper. The owner's own sessions are untouched.
export const COMPUTER_USE =
  'Turned down by Tiny HQ: Claude\'s computer-use tool doesn\'t work in Tiny HQ\'s rooms (background sessions have no macOS Accessibility or Screen Recording grant), so it only stops you on a prompt the owner has to clear. Use peekaboo instead: `~/.tiny-hq/app/manager/screen on --by "<your name>"`, then `peekaboo list windows --app <App>`, `peekaboo image --window-id <id> --path /tmp/shot.png` (read the picture) and `peekaboo see --app <App>` to look, and `~/.tiny-hq/app/manager/screen click|type|scroll|hotkey ... --app "<App>"` to act. Don\'t call computer-use again.';

export function turnDown(input) {
  const tool = typeof input?.tool_name === 'string' ? input.tool_name : '';
  if (!tool.startsWith('mcp__computer-use__')) return undefined;
  return isRoom(process.env.CLAUDE_PROJECT_DIR || input.cwd || '') ? COMPUTER_USE : undefined;
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const no = turnDown(input);
  if (no) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: no } } }));
    process.exit(0);
  }
  const n = note(input);
  if (n) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `${n.id}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(n.row), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    appendFileSync(join(dir, 'prompts.jsonl'), `${JSON.stringify({ id: n.id, ...n.row })}\n`, { mode: 0o600 });
  }
} catch {
  /* never in the way of the prompt */
}
process.exit(0);
