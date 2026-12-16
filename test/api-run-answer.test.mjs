// test/api-run-answer.test.mjs — POST /api/runs/:id/answer (ui/routes/runs/control.mjs) and the stop it answers through
// POST /api/answer. Moved from test/api-shape-first.test.mjs (plan 08, 08-5, G5) when that file went: the route stays.
// Boot = the server-mock-mode recipe (temp home + WORCA_MOCK BEFORE the dynamic import; listen on the MODULE server).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';

useTempHome(after);
useSandboxHome(after);

let srv, base, runs, answerRun;
const JSONH = { 'Content-Type': 'application/json' };
const post = (p, b) => fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(b) });
const savedMock = process.env.WORCA_MOCK;

before(async () => {
  process.env.WORCA_MOCK = '1';
  const mod = await import('../ui/server.mjs');
  ({ runs, answerRun } = mod);
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) {
    await Promise.race([
      new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  if (savedMock === undefined) delete process.env.WORCA_MOCK; else process.env.WORCA_MOCK = savedMock;
});

/** A live run stand-in holding a plan approval stop. */
function fakePlanRun(id, answer) {
  runs.set(id, { id, kind: 'run', status: 'running', events: [], orch: { answer }, pendingQuestion: { id: 'plan-n_refine-1', kind: 'plan' } });
}

test('the plan route answers the held id and refuses the rest', async () => {
  const calls = [];
  const answer = (qid, payload, by) => { calls.push({ qid, payload, by }); return true; };
  fakePlanRun('answer-route-run', answer);
  try {
    let r = await post('/api/runs/answer-route-run/answer', { id: 'plan-n_refine-1', decision: 'approve' });
    assert.equal(r.status, 200, await r.text());
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].payload, { decision: 'approve' });

    fakePlanRun('answer-route-run', answer);   // the answer settled the held id; hold it again
    r = await post('/api/runs/answer-route-run/answer', { id: 'plan-n_refine-1', decision: 'revise', feedback: 'f', source: 'check' });
    assert.equal(r.status, 200, await r.text());
    assert.deepEqual(calls[1].payload, { decision: 'revise', feedback: 'f', source: 'check' });

    r = await post('/api/runs/answer-route-run/answer', { id: 'some-other-id', decision: 'approve' });
    assert.equal(r.status, 409);
    await r.body?.cancel();
    r = await post('/api/runs/no-such-run/answer', { id: 'plan-n_refine-1', decision: 'approve' });
    assert.equal(r.status, 404);
    await r.body?.cancel();
    assert.equal(calls.length, 2, 'refused answers never reached the run');
  } finally { runs.delete('answer-route-run'); }
});

test('an invalid answer is a 422 with the run\'s field errors', async () => {
  const errors = [{ path: 'feedback', code: 'required', message: 'revise needs feedback text' }];
  fakePlanRun('answer-422-run', () => { throw Object.assign(new Error('invalid'), { code: 'INVALID_ANSWER', errors }); });
  try {
    const r = await post('/api/runs/answer-422-run/answer', { id: 'plan-n_refine-1', decision: 'revise' });
    assert.equal(r.status, 422);
    assert.deepEqual((await r.json()).errors, errors);
  } finally { runs.delete('answer-422-run'); }
});

test('an answer that throws anything but INVALID_ANSWER is a 500 on /api/answer and /api/runs/:id/answer', async () => {
  fakePlanRun('answer-boom-run', () => { throw Object.assign(new Error('boom'), { code: 'OTHER', status: 403 }); });
  try {
    let r = await post('/api/answer', { runId: 'answer-boom-run', id: 'plan-n_refine-1', payload: { decision: 'approve' } });
    assert.equal(r.status, 500);
    await r.body?.cancel();
    r = await post('/api/runs/answer-boom-run/answer', { id: 'plan-n_refine-1', decision: 'approve' });
    assert.equal(r.status, 500);
    await r.body?.cancel();
  } finally { runs.delete('answer-boom-run'); }
});

test('a held plan is also answered through POST /api/answer (never stranded)', async () => {
  const calls = [];
  fakePlanRun('answer-stranded-run', (qid, payload) => { calls.push({ qid, payload }); return true; });
  try {
    const r = await post('/api/answer', { runId: 'answer-stranded-run', id: 'plan-n_refine-1', payload: { decision: 'approve' } });
    assert.equal(r.status, 200, await r.text());
    assert.equal(calls.length, 1);
  } finally { runs.delete('answer-stranded-run'); }
});

/** A run holding a gate that takes only 'continue' / 'another' for 'gate-1', like run-harness.mjs's validator. */
function fakeGateRun(id) {
  const pq = { id: 'gate-1', kind: 'gate' };
  const orch = { answer: (qid, payload) => qid === 'gate-1' && ['continue', 'another'].includes(payload?.decision) };
  const entry = { id, kind: 'run', status: 'running', events: [], orch, pendingQuestion: pq };
  runs.set(id, entry);
  return { entry, pq };
}

test('answerRun returns false and keeps the question when the run refuses the answer; true when it takes it', () => {
  const { entry, pq } = fakeGateRun('answer-fn-run');
  try {
    assert.equal(answerRun('answer-fn-run', 'gate-1', { decision: 'bogus' }), false);
    assert.equal(entry.pendingQuestion, pq);
    assert.equal(answerRun('answer-fn-run', 'gate-404', { decision: 'continue' }), false);
    assert.equal(entry.pendingQuestion, pq);
    assert.equal(answerRun('answer-fn-run', 'gate-1', { decision: 'continue' }), true);
    assert.equal(entry.pendingQuestion, null);
  } finally { runs.delete('answer-fn-run'); }
});

test('POST /api/answer answers 409 for a gate decision the gate does not allow and for an unknown question id; the question stays; a valid answer still resolves it', async () => {
  const { entry, pq } = fakeGateRun('answer-409-run');
  try {
    let r = await post('/api/answer', { runId: 'answer-409-run', id: 'gate-1', payload: { decision: 'bogus' } });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /answer was not taken/);
    assert.equal(entry.pendingQuestion, pq);
    r = await post('/api/answer', { runId: 'answer-409-run', id: 'gate-404', payload: { decision: 'continue' } });
    assert.equal(r.status, 409);
    await r.body?.cancel();
    assert.equal(entry.pendingQuestion, pq);
    r = await post('/api/answer', { runId: 'answer-409-run', id: 'gate-1', payload: { decision: 'continue' } });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal(entry.pendingQuestion, null);
  } finally { runs.delete('answer-409-run'); }
});

test('POST /api/runs/:id/answer answers 409 when the run refuses the plan decision and keeps the plan stop', async () => {
  fakePlanRun('answer-refused-run', () => false);
  try {
    const r = await post('/api/runs/answer-refused-run/answer', { id: 'plan-n_refine-1', decision: 'approve' });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /answer was not taken/);
    assert.equal(runs.get('answer-refused-run').pendingQuestion.id, 'plan-n_refine-1');
  } finally { runs.delete('answer-refused-run'); }
});
