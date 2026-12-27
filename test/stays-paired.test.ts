// A paired laptop or phone stays paired. Pairing links survive an office restart and can last up to a day (for one sent by email);
// the page keeps its key through a passing refusal and tries again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Devices, PAIR_LINK_MAX_MS } from '../src/daemon/remote.ts';

test('a pairing link survives an office restart, works once, and runs out', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cm-pair-'));
  let now = 1_000_000;
  const code = new Devices(join(dir, 'devices.json'), () => now).offer(10 * 3600_000);
  assert.match(code, /^[0-9a-f]{48}$/, 'the page reads a 48-hex code from the link');
  assert.ok(!readFileSync(join(dir, 'devices-links.json'), 'utf8').includes(code), 'only a hash is kept');
  now += 9 * 3600_000;
  const after = new Devices(join(dir, 'devices.json'), () => now); // a restarted office
  assert.equal(after.redeem(code), true);
  assert.equal(after.redeem(code), false, 'once only');
  const late = after.offer(10 * 60_000);
  now += 11 * 60_000;
  assert.equal(after.redeem(late), false, 'expired');
  const long = after.offer(7 * 24 * 3600_000);
  now += PAIR_LINK_MAX_MS + 1;
  assert.equal(after.redeem(long), false, 'never more than a day');
});

test('the page keeps its key over Tailscale through a refusal', () => {
  const api = readFileSync(new URL('../web/app/api.ts', import.meta.url), 'utf8');
  assert.ok(!/status === 403\) throw new AuthError/.test(api), 'a 403 is a passing fault, not an unknown key');
  const main = readFileSync(new URL('../web/app/main.ts', import.meta.url), 'utf8');
  const fail = /function fail\([\s\S]*?\n}/.exec(main)?.[0] ?? '';
  assert.match(fail, /if \(!isRemote\(\)\) forgetToken\(\)/, 'only the Mac tab forgets its token');
  assert.match(fail, /location\.reload\(\)/, 'a remote page tries again by itself');
});
