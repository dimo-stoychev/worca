// test/verify-schedules-line-cdp.test.mjs: the "runs wait in line" real-browser proof (tools/verify-schedules-line-cdp.mjs)
// keeps its seven seeded states, its flags (--root, --out, --boards, --report-only), the reduced-motion and phone passes and
// its npm script. CI does not run the proof (it needs Chrome); this keeps its source from shrinking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('verify:schedules-line keeps its states, flags and passes', () => {
  const src = readFileSync(new URL('../tools/verify-schedules-line-cdp.mjs', import.meta.url), 'utf8');
  for (const needle of ['--root', '--out', '--boards', '--report-only', 'SCHEDULES_LINE_SHOTS', 'WORCA_HOME',
    'Emulation.setDeviceMetricsOverride', 'Emulation.setEmulatedMedia', 'prefers-reduced-motion', 'DOM.getBoxModel',
    'elementFromPoint', 'sx-live-halo', '390']) {
    assert.ok(src.includes(needle), needle);
  }
  for (let n = 1; n <= 7; n++) assert.match(src, new RegExp(`'s${n}'`), `state s${n}`);
  assert.ok(!/from '\.\.\/test\//.test(src), 'tools never import test/');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['verify:schedules-line'], 'node tools/verify-schedules-line-cdp.mjs');
});
