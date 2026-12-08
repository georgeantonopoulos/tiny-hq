// manager/pingpong: two idle people on the floor walk to the table tennis table and play a match.
//   manager/pingpong                       the page picks two idle people
//   manager/pingpong <room-id> <room-id>   these two (room ids as on the floor)

import { callMatch } from '../team/pingpong.ts';

const ids = process.argv.slice(2).map((a) => (a.startsWith('lead:') ? a : `lead:${a}`));
if (ids.length === 1 || ids.length > 2) {
  console.error('Usage: manager/pingpong [<room-id> <room-id>]');
  process.exit(2);
}
const call = callMatch(ids);
console.log(`match called${call.players ? ` for ${call.players.join(' and ')}` : ' (two idle people)'}: Tiny HQ page plays it within a few seconds`);
