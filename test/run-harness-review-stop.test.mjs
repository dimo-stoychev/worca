// test/run-harness-review-stop.test.mjs — a reviewer verdict carrying `stopped` ends the run `stopped`
// (fresh run and resumed run), keeps the reason on the row and writes the audit line.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { readPipelineForResume, readPipelineStateById } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { gitDir } from './helpers/git-dir.mjs';

useTempHome(after);

const REASON = 'The base check failed; the plan says stop.';
function outsOf(ctx) {
  const o = {};
  for (const p of ctx.ports.outputs || []) o[p.id] = { path: ctx.outputs?.[p.id]?.path ?? null, type: p.type };
  return o;
}
const okClarifier = async (ctx) => ({ outputs: outsOf(ctx), verdict: null, summary: '' });
const stoppingWith = (reason) => async (ctx) => ({ outputs: outsOf(ctx), verdict: { issues: [], summary: '', stopped: { reason } }, summary: '' });
const stoppingVerifier = stoppingWith(REASON);

function pausingOnce(getOrch, seen) {
  return async (ctx) => {
    if (seen.paused) return { outputs: outsOf(ctx), verdict: null, summary: 'ok' };
    seen.paused = true;
    queueMicrotask(() => getOrch().pause());
    return new Promise((_r, rej) => {
      const onAbort = () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); };
      if (ctx.signal.aborted) onAbort();
      else ctx.signal.addEventListener('abort', onAbort, { once: true });
    });
  };
}

function auditOf(id) {
  return getDb().prepare('SELECT text FROM pipeline_events WHERE pipeline_id = ?').all(id).map((r) => r.text);
}

function assertStopped(orch, res, events) {
  const id = orch.getState().id;
  assert.equal(res.status, 'stopped', res.error);
  assert.equal(events.at(-1).status, 'stopped');
  const saved = readPipelineForResume(id);
  assert.equal(saved.row.status, 'stopped');
  assert.equal(saved.row.resume_point, null);
  assert.equal(readPipelineStateById(id).reviewStop.reason, REASON);
  assert.ok(auditOf(id).some((t) => t.includes('Pipeline **stopped** by the reviewer')));
}

test('a fresh run whose verifier stops ends stopped, with the reason saved', { timeout: 120000 }, async () => {
  const orch = createOrchestrator({
    projectDir: gitDir('rstop'), workflowId: 'wf_default', prompt: 'demo', auto: true, claude: { mock: true },
    runners: { verifier: stoppingVerifier, clarifier: okClarifier },
  });
  const events = [];
  orch.on('done', (e) => events.push(e));
  const res = await orch.run();
  assertStopped(orch, res, events);
  assert.equal(orch.getState().endReached, false);
});

test('a long reason: the audit line holds 500 characters and ends "…", the saved reason is kept whole', { timeout: 120000 }, async () => {
  const long = 'k'.repeat(1200);
  const orch = createOrchestrator({
    projectDir: gitDir('rstop-long'), workflowId: 'wf_default', prompt: 'demo', auto: true, claude: { mock: true },
    runners: { verifier: stoppingWith(long), clarifier: okClarifier },
  });
  assert.equal((await orch.run()).status, 'stopped');
  const id = orch.getState().id;
  assert.equal(readPipelineStateById(id).reviewStop.reason, long);
  const line = auditOf(id).find((t) => t.includes('by the reviewer'));
  assert.ok(line.endsWith(`${'k'.repeat(499)}…`), line.slice(-8));
});

test('a resumed run whose verifier stops ends stopped through the resume twin', { timeout: 120000 }, async () => {
  const dir = gitDir('rstop-resume');
  const seen = {};
  let orch;
  orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo', auto: true, claude: { mock: true },
    runners: { producer: pausingOnce(() => orch, seen), verifier: async (c) => ({ outputs: outsOf(c), verdict: { issues: [], summary: '' }, summary: '' }), clarifier: okClarifier },
  });
  assert.equal((await orch.run()).status, 'paused');
  const saved = readPipelineForResume(orch.getState().id);
  const orch2 = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', auto: true, claude: { mock: true }, resume: saved,
    runners: { producer: pausingOnce(() => orch2, seen), verifier: stoppingVerifier, clarifier: okClarifier },
  });
  const events = [];
  orch2.on('done', (e) => events.push(e));
  const res = await orch2.resume();
  assertStopped(orch2, res, events);
});
