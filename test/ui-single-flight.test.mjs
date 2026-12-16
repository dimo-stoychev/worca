import test from 'node:test';
import assert from 'node:assert/strict';
import { createSingleFlight } from '../ui/public/single-flight.mjs';

const gate = () => { let go; const p = new Promise((r) => { go = r; }); return { p, go }; };

test('calls in the same tick share one run', async () => {
  let n = 0;
  const f = createSingleFlight({ run: async () => { n += 1; } });
  await Promise.all([f.call(), f.call(), f.call()]);
  assert.equal(n, 1);
  assert.equal(f.pending(), false);
});

test('calls during a run give exactly one follow-up, and a caller resolves after it', async () => {
  const gates = [gate(), gate()];
  const log = [];
  let n = 0;
  const f = createSingleFlight({ run: async () => { const i = n++; log.push(`start${i}`); await gates[i]?.p; log.push(`end${i}`); } });
  const first = f.call();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(f.pending(), true);
  const a = f.call().then(() => log.push('a'));
  const b = f.call().then(() => log.push('b'));
  gates[0].go();
  await first;
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(log, ['start0', 'end0', 'start1'], 'one follow-up, started after the first ended');
  gates[1].go();
  await Promise.all([a, b]);
  assert.equal(n, 2);
  assert.deepEqual(log.slice(3, 4), ['end1']);
  assert.equal(f.pending(), false);
});

test('a rejected run still lets the next call run', async () => {
  let n = 0;
  const f = createSingleFlight({ run: async () => { n += 1; if (n === 1) throw new Error('boom'); } });
  await f.call();
  await f.call();
  assert.equal(n, 2);
});
