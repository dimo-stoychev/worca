// test/computer-use-halt.test.mjs — the kill-switch latch: a file under the worca root that every process sees.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from './helpers/tmp.mjs';
import { useTempHome } from './helpers/temp-home.mjs';

const home = tmpDir('worca-cu-halt-');
process.env.HOME = home; process.env.USERPROFILE = home;
useTempHome(after);
const H = await import('../src/core/computer-use/halt.mjs');
const S = await import('../src/core/settings.mjs');

const until = async (fn, ms = 4000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };

test('haltAll writes the latch and records who and when; clearHalt clears both', async () => {
  mkdirSync(join(home, '.worca-cc'), { recursive: true }); writeFileSync(S.settingsFile(), '{}');
  assert.equal(H.isHalted(), false);
  await H.haltAll({ by: 'tester' });
  assert.ok(existsSync(H.haltFile()));
  assert.equal(H.isHalted(), true);
  const s = S.computerUseSettings();
  assert.deepEqual([s.halted, s.haltedBy], [true, 'tester']);
  assert.match(s.haltedAt, /^\d{4}-\d{2}-\d{2}T/);
  await H.clearHalt({ by: 'tester' });
  assert.equal(H.isHalted(), false);
  assert.equal(S.computerUseSettings().halted, false);
});

test('isHalted reads the file fresh (a latch written by another process counts)', () => {
  mkdirSync(join(home, '.worca-cc', 'computer-use'), { recursive: true });
  writeFileSync(H.haltFile(), 'x');
  assert.equal(H.isHalted(), true);
});

test('onHalt fires when the latch appears, in a watcher that did not write it, and unsubscribes', async () => {
  await H.clearHalt({ by: 't' });
  let a = 0; let b = 0;
  const offA = H.onHalt(() => { a++; });
  const offB = H.onHalt(() => { b++; });
  writeFileSync(H.haltFile(), 'x');                       // as another process would
  await until(() => a > 0 && b > 0);
  offA(); offB();
  await H.clearHalt({ by: 't' });
  const seen = a;
  writeFileSync(H.haltFile(), 'x');
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(a, seen, 'no call after unsubscribe');
  await H.clearHalt({ by: 't' });
});
