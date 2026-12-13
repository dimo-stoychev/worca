// test/api-run-answer.test.mjs — POST /api/runs/:id/answer (ui/routes/runs/control.mjs) and the stop it answers through
// POST /api/answer. Moved from test/api-shape-first.test.mjs (plan 08, 08-5, G5) when that file went: the route stays.
// Boot = the server-mock-mode recipe (temp home + WORCA_MOCK BEFORE the dynamic import; listen on the MODULE server).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';

useTempHome(after);
useSandboxHome(after);

let srv, base, runs;
const JSONH = { 'Content-Type': 'application/json' };
const post = (p, b) => fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(b) });
const savedMock = process.env.WORCA_MOCK;

before(async () => {
  process.env.WORCA_MOCK = '1';
  const mod = await import('../ui/server.mjs');
  ({ runs } = mod);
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
