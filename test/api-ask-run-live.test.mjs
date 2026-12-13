// test/api-ask-run-live.test.mjs — chat flow plan C7: GET /api/ask/runs/:id answers, beside the saved row, what the
// server holds of a live run: what each agent does right now (the run's `→ ` tool lines, kept by wireRun), the open
// question's words, why a start failed, the setup stage, the wait, the last action, the pause and the clock. A card
// beside the chat can then show them for a run this browser tab does not hold. The mock engine writes few tool lines,
// so each live entry is seeded the way test/ask-api-runs.test.mjs seeds one and fed through the real wireRun.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { rm } from 'node:fs/promises';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { _resetForTests as closeDbForTests } from '../src/core/db.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);                       // WORCA_HOME is a temp dir from here on; db.mjs opens lazily
let mod, srv, base;
const tmpDirs = [];
before(async () => {
  mod = await import('../ui/server.mjs');   // DYNAMIC: evaluated after useTempHome() ran
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  mod.runs.clear();
  if (srv) await Promise.race([new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }), new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); })]);
  closeDbForTests();
  for (const d of tmpDirs) await rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
});

const STEPPER = { graph: { nodes: [{ id: 'n_plan', label: 'Plan' }, { id: 'n_impl', label: 'Build' }] } };
/** Every key of `live` for an entry with no orchestrator state, no question, no tool line and no error. */
const NULLS = { activity: {}, asking: null, error: null, setupStage: null, execEnvWaiting: null, lastAction: null,
  pauseReason: null, limitResetAt: null, elapsedMs: null, elapsedSince: null };

async function seeded(state = {}) {
  const d = tmpDir('worca-cc-ask-run-live-');
  tmpDirs.push(d);
  const { id } = await seedPipeline(d, { title: 'Live', status: 'running', steps: [], ...state });
  return { id, dir: d };
}
/** A runs-Map entry as test/ask-api-runs.test.mjs:29 builds one, wired through the server's own wireRun. */
function wired({ id, dir }, overrides = {}) {
  const entry = { id: 'uuid-LIVE', pipelineId: id, orch: new EventEmitter(), projectDir: dir, title: 't', status: 'running',
    startedAt: new Date().toISOString(), events: [], pendingQuestion: null, ...overrides };
  mod.runs.set(entry.id, entry);
  mod._testing.wireRun(entry);
  return entry;
}
const liveOf = async (key) => {
  const r = await fetch(`${base}/api/ask/runs/${key}`);
  assert.equal(r.status, 200);
  return (await r.json()).live;
};

test('a live run answers what each agent does now, the question it asks, its setup stage, its wait and its clock', async () => {
  const row = await seeded();
  const { id } = row;
  const lastAction = { kind: 'resume', by: 'local', at: '2026-12-05T10:00:00.000Z' };
  const orch = Object.assign(new EventEmitter(), { state: { stepper: STEPPER, setupStage: 'Waiting for a free run slot (3 of 3 in use)',
    execEnvWaiting: true, lastAction, pauseReason: null, elapsedMs: 4200, elapsedSince: 1764900000000 } });
  const entry = wired(row, { orch });
  try {
    const log = (line) => orch.emit('log', { source: 'planner', ...line });
    log({ level: 'debug', text: '→ Read src/a.mjs', ts: 'T1', nodeId: 'n_plan', executionId: 'x:n_plan:1' });
    log({ level: 'debug', text: '→ Grep seats', ts: 'T2', executionId: 'x:n_plan:1', sub: true });     // a helper's line
    log({ level: 'info', text: '→ Edit src/b.mjs', ts: 'T3', executionId: 'x:n_plan:1' });               // not a debug line
    log({ level: 'debug', text: '[init] model=claude', ts: 'T4', executionId: 'x:n_plan:1' });          // no arrow
    log({ level: 'debug', text: '→ Write src/c.mjs', ts: 'T5' });                                        // no execution
    log({ level: 'debug', text: '→ Bash npm test', desc: 'Run the invite tests', ts: 'T6', nodeId: 'n_impl', executionId: 'x:n_impl:1' });
    orch.emit('question', { id: 'q1', kind: 'questions', nodeId: 'n_plan', executionId: 'x:n_plan:1',
      questions: [{ id: 'a', question: 'Count pending invites as seats?' }] });
    for (const key of ['uuid-LIVE', id]) {
      assert.deepEqual(await liveOf(key), {
        runId: 'uuid-LIVE', status: 'running',
        activity: { 'x:n_plan:1': { text: 'Read src/a.mjs', desc: '', at: 'T1' },
          'x:n_impl:1': { text: 'Bash npm test', desc: 'Run the invite tests', at: 'T6' } },
        asking: { id: 'q1', kind: 'questions', heading: 'A question from Plan', text: 'Count pending invites as seats?', count: 1,
          nodeId: 'n_plan', executionId: 'x:n_plan:1' },
        error: null, setupStage: 'Waiting for a free run slot (3 of 3 in use)', execEnvWaiting: true, lastAction,
        pauseReason: null, limitResetAt: null, elapsedMs: 4200, elapsedSince: 1764900000000,
      }, key);
    }
  } finally { mod.runs.delete(entry.id); }
});

test("a question's words: a form has no text, and the saved row's manifest names the step when the entry holds none", async () => {
  const row = await seeded({ stepper: STEPPER });
  const { id } = row;
  const entry = wired(row);
  try {
    entry.orch.emit('question', { id: 'q2', kind: 'form', title: 'Pick the plan', nodeId: 'n_impl', executionId: 'x:n_impl:1',
      questions: [{ id: 'a', question: 'Which plan?' }] });
    assert.deepEqual((await liveOf(id)).asking, { id: 'q2', kind: 'form', heading: 'Pick the plan', text: '', count: 1,
      nodeId: 'n_impl', executionId: 'x:n_impl:1' });
    entry.orch.emit('question', { id: 'q3', kind: 'questions', nodeId: 'n_impl', executionId: 'x:n_impl:1',
      questions: [{ id: 'a', question: 'Keep the old seats?' }, { id: 'b', question: 'And the invites?' }] });
    assert.deepEqual((await liveOf(id)).asking, { id: 'q3', kind: 'questions', heading: '2 questions from Build',
      text: 'Keep the old seats?', count: 2, nodeId: 'n_impl', executionId: 'x:n_impl:1' });
  } finally { mod.runs.delete(entry.id); }
});

test('a failed start keeps its message in live.error: the first line, at most 200 characters', async () => {
  const row = await seeded({ status: 'error' });
  const { id } = row;
  const entry = wired(row, { status: 'starting' });
  try {
    entry.orch.emit('error', { message: 'agent "ghost" is not installed\n    at loadAgent (registry.mjs:12)' });
    const live = await liveOf(id);
    assert.equal(live.status, 'error');
    assert.equal(live.error, 'agent "ghost" is not installed');
    entry.orch.emit('error', { message: 'x'.repeat(300) });
    assert.equal((await liveOf(id)).error, 'x'.repeat(200));
  } finally { mod.runs.delete(entry.id); }
});

test('a stray error on a parked run demotes nothing and keeps no message', async () => {
  const row = await seeded({ status: 'paused' });
  const { id } = row;
  const entry = wired(row, { status: 'paused' });
  try {
    entry.orch.emit('error', { message: 'late' });
    const live = await liveOf(id);
    assert.equal(live.status, 'paused');
    assert.equal(live.error, null);
  } finally { mod.runs.delete(entry.id); }
});

test('an entry with no state answers nulls', async () => {
  const row = await seeded();
  const { id } = row;
  // The entry's own pause reason and last action (the hello summary's) are not the live state's: they stay null here.
  const entry = wired(row, { pauseReason: 'cost_pipeline', lastAction: { kind: 'pause', by: 'local', at: '2026-12-05T10:00:00.000Z' } });
  try {
    assert.deepEqual(await liveOf(id), { runId: 'uuid-LIVE', status: 'running', ...NULLS });
  } finally { mod.runs.delete(entry.id); }
});

test('a run whose entry has settled still answers live with its status, its limit and its stopped clock', async () => {
  const row = await seeded({ status: 'paused' });
  const { id } = row;
  const orch = Object.assign(new EventEmitter(), { state: { pauseReason: 'usage_limit', elapsedMs: 9000, elapsedSince: null } });
  const entry = wired(row, { orch });
  try {
    orch.emit('done', { status: 'paused', reason: 'usage_limit', limitEngine: 'claude', limitResetAt: '2026-12-05T15:00:00.000Z' });
    entry.settled = true;
    assert.deepEqual(await liveOf(id), { runId: 'uuid-LIVE', status: 'paused', ...NULLS, pauseReason: 'usage_limit',
      limitResetAt: '2026-12-05T15:00:00.000Z', elapsedMs: 9000 });
    orch.emit('done', { status: 'done' });
    const live = await liveOf(id);
    assert.equal(live.status, 'done');
    assert.equal(live.limitResetAt, null, 'a later finish clears the reset time');
  } finally { mod.runs.delete(entry.id); }
});

test('a run with no entry answers live === null', async () => {
  const row = await seeded({ status: 'done' });
  const { id } = row;
  assert.equal(await liveOf(id), null);
});

// Chat widgets fixes C1: `finishing` says the run's saved ending is in and its teardown has not settled yet.
const finishingOf = async (key) => {
  const r = await fetch(`${base}/api/ask/runs/${key}`);
  assert.equal(r.status, 200);
  return (await r.json()).finishing;
};

test('finishing: true from the saved ending until the run settles; false for a run that works, and for no entry', async () => {
  const ended = await seeded({ status: 'done' });
  const entry = wired(ended, { status: 'done' });
  try {
    assert.equal(await finishingOf(ended.id), true, 'saved done, entry not settled');
    assert.equal(await finishingOf('uuid-LIVE'), true, 'by the live id too');
    entry.settled = true;
    assert.equal(await finishingOf(ended.id), false, 'settled');
  } finally { mod.runs.delete(entry.id); }
  assert.equal(await finishingOf(ended.id), false, 'no entry: a boolean, false');

  const working = await seeded();
  const w = wired(working);
  try {
    assert.equal(await finishingOf(working.id), false, 'a run that still works');
    w.status = 'done';                                  // _setStatus('done') comes before the row is saved
    assert.equal(await finishingOf(working.id), false, 'a live entry already done whose row still says running');
  } finally { mod.runs.delete(w.id); }

  const stopped = await seeded({ status: 'Stopped' });
  const s = wired(stopped, { status: 'stopped' });
  try {
    assert.equal(await finishingOf(stopped.id), true, 'the saved status is read lower-cased');
  } finally { mod.runs.delete(s.id); }
});
