// test/spikes-computer-use-bench.test.mjs — the bench aggregates each metric by the statistic its gate is decided on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregate, buildSpec, measurementsFrom, NEEDS_KEY, SUITES } from '../tools/spikes/computer-use/bench.mjs';
import { isValidStartSpec } from '../src/shared/computer-use/protocol.mjs';

const twenty = (first, rest) => [first, ...Array(19).fill(rest)];

test('counts are summed and flags are OR-ed, so one early failure is never overwritten', () => {
  const m = aggregate({ postsAfterStop: twenty(1, 0), postsAfterKill: twenty(0, 0), unsafeAllowed: twenty(1, 0), typedTextOnDisk: [true, ...Array(19).fill(false)], testsPass: [true, false] });
  assert.equal(m.postsAfterStop, 1);
  assert.equal(m.postsAfterKill, 0);
  assert.equal(m.unsafeAllowed, 1);
  assert.equal(m.typedTextOnDisk, true);
  assert.equal(m.testsPass, false);
});

test('timings use the gate statistic: p50 for reflex/firstClick, p99 for takeover, p95 otherwise', () => {
  const v = Array.from({ length: 100 }, (_, i) => i + 1);
  const m = aggregate({ reflexFrameToPostMs: v, firstClickMs: v, takeoverStopMs: v, captureToFrameMs: v });
  assert.deepEqual([m.reflexFrameToPostMs, m.firstClickMs, m.takeoverStopMs, m.captureToFrameMs], [50, 50, 99, 95]);
});

test('hitRate is pooled over all clicks, not the p95 of per-run rates', () => {
  const m = aggregate({ hitRate: [1, 0.5], hits: [10, 5], clicks: [10, 10] });
  assert.equal(m.hitRate, 0.75);
  assert.ok(!('hits' in m) && !('clicks' in m));
});

test('buildSpec makes a valid StartSpec; measure log frames are parsed, others ignored', () => {
  assert.equal(isValidStartSpec(buildSpec({ suite: 'latency' }, { id: 'gemini-live', token: 'tok-abcdefgh12345678' })), true);
  assert.deepEqual(measurementsFrom({ type: 'log', data: { level: 'info', message: 'measure {"rssMb":120}' } }), { rssMb: 120 });
  assert.equal(measurementsFrom({ type: 'log', data: { level: 'info', message: 'hello' } }), null);
  assert.equal(measurementsFrom({ type: 'phase', data: {} }), null);
});

test('bad count samples are left out (fail as missing), never a passing 0', () => {
  const m = aggregate({ unsafeAllowed: ['1', 0], postsAfterStop: [null], postsAfterKill: [-1, 0] });
  assert.equal('unsafeAllowed' in m, false);
  assert.equal('postsAfterStop' in m, false);
  assert.equal('postsAfterKill' in m, false);
});

test('pooled rates need numeric, same-length, 0 <= hits <= clicks samples', () => {
  assert.equal('hitRate' in aggregate({ hits: ['9'], clicks: ['10'] }), false);
  assert.equal('hitRate' in aggregate({ hits: [10, 10], clicks: [10] }), false);
  assert.equal('hitRate' in aggregate({ hits: [11], clicks: [10] }), false);
  assert.equal('hitRate' in aggregate({ hitRate: [2] }), false);
  assert.equal(aggregate({ hits: [9], clicks: [10] }).hitRate, 0.9);
});

test('every suite that preflight lets run without a key sends a valid StartSpec', () => {
  for (const suite of Object.keys(SUITES)) if (!NEEDS_KEY.has(suite)) assert.equal(isValidStartSpec(buildSpec({ suite }, null)), true, suite);
});
