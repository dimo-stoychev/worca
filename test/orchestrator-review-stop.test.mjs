// test/orchestrator-review-stop.test.mjs — what a reviewer stop does and does not change:
// it beats blocking issues, a clean verdict still ends done, routing without the field is as before,
// Away mode does not continue it, and a malformed field is ignored with a warning.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { readPipelineStateById } from '../src/core/artifacts.mjs';
import { readNightDecisions } from '../src/core/night/store.mjs';
import { gitDir } from './helpers/git-dir.mjs';

useTempHome(after);

function outsOf(ctx) {
  const o = {};
  for (const p of ctx.ports.outputs || []) o[p.id] = { path: ctx.outputs?.[p.id]?.path ?? null, type: p.type };
  return o;
}
const okClarifier = async (ctx) => ({ outputs: outsOf(ctx), verdict: null, summary: '' });
const crit = (n) => Array.from({ length: n }, (_, i) => ({ severity: 'critical', title: `bad ${i}` }));

/** A run whose verifier answers with `verdicts` in order (the last repeats); counts producer runs. */
async function runWith(verdicts, extra = {}) {
  const seen = { producer: 0, verifier: 0, questions: [] };
  const orch = createOrchestrator({
    projectDir: gitDir('rstop-o'), workflowId: 'wf_default', prompt: 'demo', auto: true, claude: { mock: true }, ...extra,
    runners: {
      clarifier: okClarifier,
      producer: async (ctx) => { if (ctx.node?.key === 'implementer' || ctx.nodeId === 'n_impl') seen.producer += 1; return { outputs: outsOf(ctx), verdict: null, summary: 'ok' }; },
      verifier: async (ctx) => {
        const v = verdicts[Math.min(seen.verifier, verdicts.length - 1)];
        seen.verifier += 1;
        return { outputs: outsOf(ctx), verdict: v, summary: '' };
      },
    },
  });
  orch.on('question', (q) => seen.questions.push(q));
  const res = await orch.run();
  return { orch, res, seen };
}

test('a stop beats blocking issues: one producer run, no question, End not reached', { timeout: 120000 }, async () => {
  const { orch, res, seen } = await runWith([{ issues: crit(2), summary: '', stopped: { reason: 'stop now' } }]);
  assert.equal(res.status, 'stopped');
  assert.equal(seen.producer, 1);
  assert.equal(seen.verifier, 1);
  assert.deepEqual(seen.questions.filter((q) => q.kind === 'gate'), []);
  assert.equal(orch.getState().endReached, false);
});

test('a clean verdict still ends done, with no reviewStop', { timeout: 120000 }, async () => {
  const { orch, res } = await runWith([{ issues: [], summary: '' }]);
  assert.equal(res.status, 'done', res.error);
  assert.equal(orch.getState().reviewStop, undefined);
  assert.equal(readPipelineStateById(orch.getState().id).reviewStop, undefined);
});

test('without the field: minor passes, critical loops as today', { timeout: 120000 }, async () => {
  const minor = await runWith([{ issues: [{ severity: 'minor', title: 'nit' }], summary: '' }]);
  assert.equal(minor.res.status, 'done');
  const loop = await runWith([{ issues: crit(1), summary: '' }, { issues: [], summary: '' }]);
  assert.equal(loop.res.status, 'done', loop.res.error);
  assert.ok(loop.seen.producer >= 2, 'a critical verdict re-runs the producer');
});

test('Away mode does not continue a stopped run', { timeout: 120000 }, async () => {
  const clock = { now: () => Date.parse('2026-09-27T12:00:00Z'), setTimeout: () => 1, clearTimeout: () => {} };
  const { orch, res, seen } = await runWith([{ issues: crit(1), summary: '', stopped: { reason: 'stop now' } }],
    { nightMode: true, nightClock: clock });
  assert.equal(res.status, 'stopped');
  assert.equal(seen.questions.length, 0);
  assert.deepEqual(readNightDecisions(orch.getState().id), []);
  assert.equal(seen.verifier, 1);
});

test('a malformed stopped field does not stop the run (its warning is pinned in test/exec-io-stopped.test.mjs)', { timeout: 120000 }, async () => {
  const { res } = await runWith([{ issues: [], summary: '', stopped: true }]);
  assert.equal(res.status, 'done', res.error);
});
