// test/verify-schedules-cdp.test.mjs: the Schedules page real-browser proof (tools/verify-schedules-cdp.mjs) keeps its
// 18 checks, its two scratch homes, its --root / --report-only flags and its npm script. CI does not run the proof.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('verify:schedules keeps its checks', () => {
  const src = readFileSync(new URL('../tools/verify-schedules-cdp.mjs', import.meta.url), 'utf8');
  for (let n = 1; n <= 18; n++) assert.match(src, new RegExp(`check\\(${n}, `), `check ${n}`);
  for (const needle of ['--root', '--report-only', 'SCHEDULES_SHOTS', 'WORCA_HOME', 'auditButtons', 'auditType',
    'Input.dispatchKeyEvent', 'Input.dispatchMouseEvent', 'Emulation.setDeviceMetricsOverride', 'DOM.getBoxModel',
    'board1-1440', 'board2-1440', 'board3-1440', 'board4-1440', 'board5-1440', 'board9-390', 'board10-390']) {
    assert.ok(src.includes(needle), needle);
  }
  assert.ok(!/from '\.\.\/test\//.test(src), 'tools never import test/');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['verify:schedules'], 'node tools/verify-schedules-cdp.mjs');
});
