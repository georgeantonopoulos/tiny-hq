// Where each kind of line Tiny HQ sends your manager by itself goes. One declaration: every
// sender of these names its kind and goes through `toManager` (src/daemon/main.ts), and
// test/manager-mail.test.ts fails if a kind is left without a home or never used.
//
// manager: typed into your manager's chat (or queued in the outbox until it can be).
// evening: one line in the owner's evening note, once a day; nobody is woken.
// drop:    only logged; nobody needs it.
export type Route = 'manager' | 'evening' | 'drop';

export const MANAGER_MAIL = {
  // Tiny HQ's work check (src/team/work-check.ts): a job that needs eyes on a real screen or that it couldn't judge,
  // and one sent back as often as allowed that still doesn't pass (told once). A send-back itself is not told.
  workCheckBack: 'manager',
  jobDoneCheck: 'manager',
  // The owner typed a goal in a room's chat and Tiny HQ opened a task for it: your manager keeps track.
  roomGoal: 'manager',
  // The same kind of button or permission prompt reached the owner twice in 7 days (src/team/repeat-asks.ts): your manager removes the routine.
  repeatAsk: 'manager',
  // Claude's sign-in ends within 2 days (src/team/signin.ts).
  signinEnding: 'manager',
  weekHold: 'manager', // the weekly hold came on (src/team/week-hold.ts)
  // The 5-hour guard stopped rooms to keep the owner's 5-hour window from running out (src/team/five-hour.ts);
  // the page's usage bar shows it live.
  fiveHourPause: 'evening',
  // A room the guard paused that only your manager may send back (an on-call room with no job to nudge).
  fiveHourResume: 'manager',
  // The guard can't read the 5-hour window while the last reading was 60% or more: once a window.
  fiveHourBlind: 'manager',
} as const satisfies Record<string, Route>;

export type Mail = keyof typeof MANAGER_MAIL;
export const routeOf = (kind: Mail): Route => MANAGER_MAIL[kind];
