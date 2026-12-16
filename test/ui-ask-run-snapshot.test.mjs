// test/ui-ask-run-snapshot.test.mjs — chat flow plan C7: the REST snapshot (snapshotFromState over GET /api/ask/runs/:id)
// keeps the run facts it used to drop, and the response's `live` (what the server holds of a live run) fills in what a
// saved row cannot know: the open question, what each agent does now, why a start failed, the wait and the clock. A
// card beside the chat reads them from `snap.run`, as it reads a run the tab holds (app.js askRunSnapshot: `run: r`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotFromState } from '../ui/public/ask-run-card.mjs';
import { modelInput } from '../ui/public/chat/run-model-input.mjs';
import { runModel } from '../src/shared/run-model.mjs';

const STATE = (over = {}) => ({ id: 'abcd1234', title: 'Seats', projectKey: 'proj-00000001', projectDir: '/repos/proj', status: 'running',
  stepper: null, steps: [], active: [], totalActiveMs: 65_000, startedAt: '2026-12-05T10:00:00Z', ...over });
const PAUSE = { kind: 'pause', by: 'local', at: '2026-12-05T10:30:00.000Z' };
const ASKING = { id: 'q1', kind: 'questions', heading: 'A question from Plan', text: 'Count pending invites as seats?', count: 1,
  nodeId: 'n_plan', executionId: 'x:n_plan:1' };
const ACTIVITY = { 'x:n_plan:1': { text: 'Read src/core/seats.mjs', desc: '', at: '2026-12-05T10:31:00.000Z' } };
/** `live` as the route answers it for an entry with no state, no question, no tool line and no error. */
const LIVE_NULLS = { runId: 'uuid-LIVE', status: 'running', activity: {}, asking: null, error: null, setupStage: null, execEnvWaiting: null,
  lastAction: null, pauseReason: null, limitResetAt: null, elapsedMs: null, elapsedSince: null };
const KEPT = ['wireDeliveries', 'gate', 'elapsedMs', 'elapsedSince', 'setupStage', 'lastAction', 'limitResetAt'];
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

test('the snapshot keeps wireDeliveries, gate and the elapsed time', () => {
  const gate = { wireId: 'w3', fromNode: 'n_rev', toNode: 'n_impl', askId: 'g1' };
  const s = snapshotFromState(STATE({ wireDeliveries: { w1: 2, w3: 1 }, gate, elapsedMs: 40_000, elapsedSince: 1764930000000,
    setupStage: 'Checking the setup', lastAction: PAUSE, limitResetAt: '2026-12-05T15:00:00.000Z' }), { now: 0 });
  assert.deepEqual(pick(s.run, KEPT), { wireDeliveries: { w1: 2, w3: 1 }, gate, elapsedMs: 40_000, elapsedSince: 1764930000000,
    setupStage: 'Checking the setup', lastAction: PAUSE, limitResetAt: '2026-12-05T15:00:00.000Z' });
  // A saved row carries none of them (rowToState: no anchor on the wire, no setup stage): each is null, never undefined.
  const bare = snapshotFromState(STATE(), { now: 0 }).run;
  for (const k of KEPT) assert.ok(Object.hasOwn(bare, k) && bare[k] === null, `${k} is null on a row without it`);
});

test('live fills the question and the activity', () => {
  const live = { ...LIVE_NULLS, activity: ACTIVITY, asking: ASKING, setupStage: 'Waiting for a free run slot (3 of 3 in use)',
    execEnvWaiting: true, lastAction: PAUSE, pauseReason: 'usage_limit', limitResetAt: '2026-12-05T15:00:00.000Z', elapsedMs: 5_000,
    elapsedSince: 1764930000000 };
  const s = snapshotFromState(STATE({ elapsedMs: 40_000, setupStage: null, pauseReason: 'error' }), { now: 0, live });
  assert.deepEqual(s.run.pendingQuestion, ASKING);
  assert.deepEqual(s.run.activity, ACTIVITY);
  assert.deepEqual(pick(s.run, ['setupStage', 'execEnvWaiting', 'lastAction', 'pauseReason', 'limitResetAt', 'elapsedMs', 'elapsedSince']), {
    setupStage: 'Waiting for a free run slot (3 of 3 in use)', execEnvWaiting: true, lastAction: PAUSE, pauseReason: 'usage_limit',
    limitResetAt: '2026-12-05T15:00:00.000Z', elapsedMs: 5_000, elapsedSince: 1764930000000 });
  assert.equal(s.pendingQuestion, null, "the old cards' question slot is untouched: it draws only a full question event");
  // The one model reads the live question: the run needs its person.
  assert.equal(runModel(modelInput(s, s.status, null)).state, 'needs-you');
  assert.equal(runModel(modelInput(snapshotFromState(STATE(), { now: 0 }), 'running', null)).state, 'starting',
    'without live: no step has started yet, and nothing asks');
});

test("a failed start's message rides live.error", () => {
  const s = snapshotFromState(STATE({ status: 'error' }), { now: 0, live: { ...LIVE_NULLS, status: 'error', error: 'agent "ghost" is not installed' } });
  assert.equal(s.run.error, 'agent "ghost" is not installed');
});

test("a null in live keeps the saved row's value, and no live adds nothing", () => {
  const state = STATE({ elapsedMs: 40_000, elapsedSince: null, setupStage: 'Checking the setup', lastAction: PAUSE, pauseReason: 'cost_pipeline',
    limitResetAt: '2026-12-05T15:00:00.000Z' });
  const kept = snapshotFromState(state, { now: 0, live: LIVE_NULLS }).run;
  assert.deepEqual(pick(kept, ['elapsedMs', 'elapsedSince', 'setupStage', 'lastAction', 'pauseReason', 'limitResetAt', 'pendingQuestion']), {
    elapsedMs: 40_000, elapsedSince: null, setupStage: 'Checking the setup', lastAction: PAUSE, pauseReason: 'cost_pipeline',
    limitResetAt: '2026-12-05T15:00:00.000Z', pendingQuestion: null });
  assert.deepEqual(kept.activity, {}, 'an empty activity is still the live answer');
  assert.equal('error' in kept || 'execEnvWaiting' in kept, false, 'a null error and wait are left out');
  for (const live of [undefined, null]) {
    const run = snapshotFromState(state, { now: 0, live }).run;
    assert.deepEqual(snapshotFromState(state, { now: 0 }).run, run, `live ${live}: the same run as no live at all`);
    assert.equal('activity' in run || 'error' in run || 'execEnvWaiting' in run, false, `live ${live}: nothing added`);
  }
});
