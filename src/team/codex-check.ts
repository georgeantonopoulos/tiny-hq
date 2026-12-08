// A merge button waits for Codex, so no pull request goes up for the owner's Merge with Codex's
// findings unanswered.
// Before `manager/ask` lets a merge button up for owner/repo#N, Tiny HQ reads the PR on GitHub:
//   - Codex reviewed the PR's newest commit (its review-state comment names that commit) and finished;
//   - every Codex comment thread still open has an answer on the button: --codex "<id>: <fixed in
//     <commit> | why it is left>; ...". The answers go on the button under the question.
// A repo where Codex has never commented is not held up. Codex reviews when a PR is opened or marked
// ready, not on each push: after new commits, `gh pr ready <N> --undo` then `gh pr ready <N>` asks it
// again (no comment is posted, so no post button is needed).
import { execFileSync } from 'node:child_process';

export interface CodexThread {
  id: string; // the first comment's number on GitHub
  where: string; // file:line
  title: string; // the finding's first line, badges removed
}
export interface CodexFacts {
  head: string; // the PR's newest commit
  usesCodex: boolean; // Codex has commented on this PR or a recent one in the repo
  reviewed?: string; // the commit Codex's review-state comment names
  status?: string; // that review's status ("completed" when done)
  open: CodexThread[]; // Codex threads not marked resolved
}

const MERGE_WORD = /\bmerg(e|es|ing)\b(?![ -]conflicts?)/i;
const CODE_REF = /#\d+|\/pull\/\d+|\bPRs?\b|\bpull request/i;
// A button asking to merge a pull request (a merge word and a PR in sight).
export const mergeAsked = (text: string): boolean => MERGE_WORD.test(text) && CODE_REF.test(text);
// Every PR a merge button names, as owner/repo#N or a github.com pull link. A merge button naming
// none this way is refused by `ask` (it can't be checked).
export function mergePrs(text: string): { repo: string; n: number }[] {
  if (!mergeAsked(text)) return [];
  const out = new Map<string, { repo: string; n: number }>();
  for (const m of text.matchAll(/(?:github\.com\/)?\b([\w.-]+\/[\w.-]+)(?:#|\/pull\/)(\d+)\b/g)) out.set(`${m[1]}#${m[2]}`, { repo: m[1]!, n: Number(m[2]) });
  return [...out.values()];
}
// The first PR named (kept for callers that want one).
export const mergePr = (text: string) => mergePrs(text)[0];

// --codex "<id>: <answer>; <id>: <answer>": the answer given for each comment id. An answer is at
// least 3 characters and is not itself another id.
export function codexAnswersById(answers = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of answers.split(/;|\n/)) {
    const m = part.match(/^\s*(\d{4,})\s*:\s*(.*)$/);
    if (!m) continue;
    const a = m[2]!.trim();
    if (a.replace(/\s/g, '').length >= 3 && !/^\d{4,}\s*:/.test(a)) out.set(m[1]!, a);
  }
  return out;
}

export const CODEX_RULE =
  'Before a merge button, Codex must have reviewed the PR\'s newest commit and each of its open comments must be fixed or answered: after new commits run `gh pr ready <N> --undo` then `gh pr ready <N>` and wait for its review, then put each open Codex comment\'s answer on the button with --codex "<id>: fixed in <commit> | <why it is left>; ...".';

// undefined: the button may go up. Otherwise what to tell the room.
export function codexRefusal(f: CodexFacts, answers = ''): string | undefined {
  if (!f.usesCodex) return undefined;
  const short = (s?: string) => (s ?? '').slice(0, 7);
  if (!f.reviewed) return `Codex hasn't reviewed this PR yet. Wait for its review (or run \`gh pr ready <N> --undo\` then \`gh pr ready <N>\` to ask for one). ${CODEX_RULE}`;
  if (f.reviewed !== f.head) return `Codex last reviewed ${short(f.reviewed)}, but the PR is now at ${short(f.head)}. Run \`gh pr ready <N> --undo\` then \`gh pr ready <N>\` to have it review the newest commit, and wait for that review. ${CODEX_RULE}`;
  if (f.status !== 'completed') return `Codex's review of ${short(f.head)} hasn't finished (${f.status ?? 'no status'}). Wait for it, then ask again.`;
  const given = codexAnswersById(answers);
  const unanswered = f.open.filter((t) => !given.has(t.id));
  if (!unanswered.length) return undefined;
  return `Codex has ${unanswered.length} open comment${unanswered.length > 1 ? 's' : ''} with no answer on the button. Fix each (commit, then have Codex review again) or say why it is left, with --codex "<id>: <answer>; ...":\n${unanswered.map((t) => `  ${t.id}  ${t.where}  ${t.title}`).join('\n')}`;
}

// What goes on the button under the question, so the owner sees Codex was dealt with.
export function codexLine(f: CodexFacts, answers = ''): string | undefined {
  if (!f.usesCodex) return undefined;
  return f.open.length ? `Codex reviewed ${f.head.slice(0, 7)}; its comments: ${answers.trim()}` : `Codex reviewed ${f.head.slice(0, 7)}: no open comments.`;
}

const CODEX_LOGIN = /codex/i;
const STATE = /codex-review-state:v1 (\{.*?\})\s*-->/;
const gh = (args: string[]) => execFileSync('gh', args, { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });

// Read the facts from GitHub. Throws when GitHub can't be read.
// Undefined when owner/repo#N is an issue, not a pull request.
export function readCodexFacts(repo: string, n: number): CodexFacts | undefined {
  let head: string;
  try {
    head = gh(['api', `repos/${repo}/pulls/${n}`, '-q', '.head.sha']).trim();
  } catch (e) {
    const err = String((e as { stderr?: unknown }).stderr ?? '') + String((e as Error).message);
    if (/HTTP 404|Not Found/i.test(err) && /issues/.test(gh(['api', `repos/${repo}/issues/${n}`, '-q', '.html_url']))) return undefined;
    throw e;
  }
  const comments = JSON.parse(gh(['api', `repos/${repo}/issues/${n}/comments?per_page=100`])) as { user?: { login?: string }; body?: string }[];
  const [owner, name] = repo.split('/');
  let reviewed: string | undefined;
  let status: string | undefined;
  let usesCodex = false;
  for (const c of comments) {
    if (!CODEX_LOGIN.test(c.user?.login ?? '')) continue;
    usesCodex = true;
    const m = (c.body ?? '').match(STATE);
    if (!m) continue;
    try {
      const s = JSON.parse(m[1]!) as { code_review?: { commit_sha?: string; status?: string } };
      reviewed = s.code_review?.commit_sha ?? undefined;
      status = s.code_review?.status ?? undefined;
    } catch {}
  }
  const q = 'query($o:String!,$r:String!,$n:Int!,$after:String){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{isResolved path line originalLine comments(first:1){nodes{databaseId author{login} body}}}}}}}';
  const open: CodexThread[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const data = JSON.parse(gh(['api', 'graphql', '-f', `query=${q}`, '-f', `o=${owner}`, '-f', `r=${name}`, '-F', `n=${n}`, ...(after ? ['-f', `after=${after}`] : [])]));
    const threads = data?.data?.repository?.pullRequest?.reviewThreads;
    for (const t of threads?.nodes ?? []) {
      const c = t.comments?.nodes?.[0];
      if (!c || !CODEX_LOGIN.test(c.author?.login ?? '')) continue;
      usesCodex = true;
      if (t.isResolved) continue;
      const title = String(c.body ?? '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/<[^>]+>|\*\*/g, '').split('\n').map((l: string) => l.trim()).find((l: string) => l.length > 3) ?? '';
      open.push({ id: String(c.databaseId), where: `${t.path}:${t.line ?? t.originalLine ?? '?'}`, title: title.slice(0, 120) });
    }
    if (!threads?.pageInfo?.hasNextPage) break;
    after = threads.pageInfo.endCursor;
  }
  if (!usesCodex) {
    // A PR Codex hasn't reached yet, in a repo where it reviews: look at the repo's recent comments.
    const recent = JSON.parse(gh(['api', `repos/${repo}/issues/comments?sort=created&direction=desc&per_page=100`])) as { user?: { login?: string } }[];
    usesCodex = recent.some((c) => CODEX_LOGIN.test(c.user?.login ?? ''));
  }
  return { head, usesCodex, ...(reviewed ? { reviewed } : {}), ...(status ? { status } : {}), open };
}
