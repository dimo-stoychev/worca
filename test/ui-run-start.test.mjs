import test from 'node:test';
import assert from 'node:assert/strict';
import { postRunStart } from '../ui/public/chat/run-start.mjs';

// A fake fetch answering from a list, in order; it records every body it was sent.
function fakeFetch(answers) {
  const sent = [];
  const fetch = async (url, init) => {
    assert.equal(url, '/api/run');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['Content-Type'], 'application/json');
    sent.push(JSON.parse(init.body));
    const a = answers.shift();
    if (!a) throw new Error('no answer left');
    if (a.throws) throw a.throws;
    return { ok: a.status < 400, status: a.status, json: async () => { if (a.body === undefined) throw new SyntaxError('no json'); return a.body; } };
  };
  return { fetch, sent };
}
const never = () => { throw new Error('not expected'); };
const BODY = { prompt: 'p', askThreadId: 't', askCardId: 'c' };

test('an ok start returns its data', async () => {
  const { fetch, sent } = fakeFetch([{ status: 200, body: { runId: 'r1' } }]);
  assert.deepEqual(await postRunStart(BODY, { fetch, chooseSyncRefusal: never, askTwoChoice: never }), { ok: true, data: { runId: 'r1' } });
  assert.deepEqual(sent, [BODY]);
  const empty = fakeFetch([{ status: 202 }]);
  assert.deepEqual(await postRunStart(BODY, { fetch: empty.fetch, chooseSyncRefusal: never, askTwoChoice: never }), { ok: true, data: null });
});

test('sync-diverged asks once and resends with syncPolicy', async () => {
  const asked = [];
  const { fetch, sent } = fakeFetch([{ status: 409, body: { code: 'sync-diverged', error: 'diverged' } }, { status: 200, body: { runId: 'r1' } }]);
  const r = await postRunStart(BODY, { fetch, chooseSyncRefusal: async (b) => { asked.push(b.code); return 'rebase'; }, askTwoChoice: never });
  assert.deepEqual(r, { ok: true, data: { runId: 'r1' } });
  assert.deepEqual(asked, ['sync-diverged']);
  assert.deepEqual(sent, [BODY, { ...BODY, syncPolicy: 'rebase' }]);
  const failed = fakeFetch([{ status: 409, body: { code: 'sync-fetch-failed' } }, { status: 200, body: {} }]);
  await postRunStart(BODY, { fetch: failed.fetch, chooseSyncRefusal: async () => 'skip', askTwoChoice: never });
  assert.equal(failed.sent[1].syncPolicy, 'skip');
});

test('a declined dialog returns Start cancelled.', async () => {
  for (const [first, choose, ask] of [
    [{ status: 409, body: { code: 'sync-diverged' } }, async () => null, never],
    [{ status: 409, body: { code: 'RUN_IN_PROGRESS', error: 'busy' } }, never, async () => false],
    [{ status: 409, body: { code: 'engine-refused', overridable: true, error: 'no hooks' } }, never, async () => false],
  ]) {
    const { fetch, sent } = fakeFetch([first]);
    assert.deepEqual(await postRunStart(BODY, { fetch, chooseSyncRefusal: choose, askTwoChoice: ask }), { ok: false, error: 'Start cancelled.' });
    assert.equal(sent.length, 1, 'nothing resent');
  }
});

test('RUN_IN_PROGRESS resends with confirmAttachedRunning', async () => {
  const asked = [];
  const { fetch, sent } = fakeFetch([{ status: 409, body: { code: 'RUN_IN_PROGRESS', error: 'A run is going.' } }, { status: 200, body: { runId: 'r2' } }]);
  const r = await postRunStart(BODY, { fetch, chooseSyncRefusal: never, askTwoChoice: async (o) => { asked.push(o); return true; } });
  assert.equal(r.ok, true);
  assert.deepEqual(asked, [{ title: 'A feature is already running', action: 'Run again', text: 'A run is going.' }]);
  assert.deepEqual(sent[1], { ...BODY, confirmAttachedRunning: true });
  const noText = fakeFetch([{ status: 409, body: { code: 'RUN_IN_PROGRESS' } }, { status: 200, body: {} }]);
  const seen = [];
  await postRunStart(BODY, { fetch: noText.fetch, chooseSyncRefusal: never, askTwoChoice: async (o) => { seen.push(o.text); return true; } });
  assert.deepEqual(seen, ['An attached feature already has a run in progress. Start another run anyway?']);
  const notConflict = fakeFetch([{ status: 400, body: { code: 'RUN_IN_PROGRESS', error: 'odd' } }]);
  assert.deepEqual(await postRunStart(BODY, { fetch: notConflict.fetch, chooseSyncRefusal: never, askTwoChoice: never }), { ok: false, error: 'odd', code: 'RUN_IN_PROGRESS' },
    'only a 409 asks');
});

test('engine-refused overridable resends with allowUnguardedEngine', async () => {
  const asked = [];
  const { fetch, sent } = fakeFetch([{ status: 409, body: { code: 'engine-refused', overridable: true, error: 'Codex cannot enforce it.' } }, { status: 200, body: {} }]);
  assert.equal((await postRunStart(BODY, { fetch, chooseSyncRefusal: never, askTwoChoice: async (o) => { asked.push(o); return true; } })).ok, true);
  assert.deepEqual(asked, [{ title: 'Start without some guardrails?', text: 'Codex cannot enforce it.', action: 'Allow unguarded' }]);
  assert.deepEqual(sent[1], { ...BODY, allowUnguardedEngine: true });
  const card = fakeFetch([{ status: 409, body: { code: 'GUARDRAILS_CARD_ENGINE', error: 'moved to Normal' } }, { status: 200, body: {} }]);
  await postRunStart(BODY, { fetch: card.fetch, chooseSyncRefusal: never, askTwoChoice: async () => true });
  assert.equal(card.sent[1].allowUnguardedEngine, true);
  const fixed = fakeFetch([{ status: 409, body: { code: 'engine-refused', overridable: false, error: 'never on this engine' } }]);
  assert.deepEqual(await postRunStart(BODY, { fetch: fixed.fetch, chooseSyncRefusal: never, askTwoChoice: never }),
    { ok: false, error: 'never on this engine', code: 'engine-refused' }, 'a refusal the consent cannot lift keeps the server\'s line');
});

test('every resend is built from the last body sent', async () => {
  const { fetch, sent } = fakeFetch([
    { status: 409, body: { code: 'sync-diverged' } },
    { status: 409, body: { code: 'RUN_IN_PROGRESS' } },
    { status: 409, body: { code: 'engine-refused', overridable: true } },
    { status: 200, body: { runId: 'r3' } },
  ]);
  const r = await postRunStart(BODY, { fetch, chooseSyncRefusal: async () => 'merge', askTwoChoice: async () => true });
  assert.deepEqual(r, { ok: true, data: { runId: 'r3' } });
  assert.deepEqual(sent.at(-1), { ...BODY, syncPolicy: 'merge', confirmAttachedRunning: true, allowUnguardedEngine: true });
});

test('source-branch-required returns its members', async () => {
  const { fetch } = fakeFetch([{ status: 400, body: { code: 'source-branch-required', error: 'Pick a source branch', members: [{ projectKey: 'a' }] } }]);
  assert.deepEqual(await postRunStart(BODY, { fetch, chooseSyncRefusal: never, askTwoChoice: never }),
    { ok: false, error: 'Pick a source branch', code: 'source-branch-required', members: [{ projectKey: 'a' }] });
});

test('a throw returns network error, with the caught error for actionError', async () => {
  const boom = new TypeError('Failed to fetch');
  const { fetch } = fakeFetch([{ throws: boom }]);
  const r = await postRunStart(BODY, { fetch, chooseSyncRefusal: never, askTwoChoice: never });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'network error');
  assert.equal(r.cause, boom, 'the caught error itself (05-2a Δ5)');
  const late = fakeFetch([{ status: 409, body: { code: 'RUN_IN_PROGRESS' } }, { throws: boom }]);
  const r2 = await postRunStart(BODY, { fetch: late.fetch, chooseSyncRefusal: never, askTwoChoice: async () => true });
  assert.deepEqual([r2.ok, r2.error, r2.cause], [false, 'network error', boom], 'a resend that throws too');
});

test('else the server\'s error, or request failed (<status>)', async () => {
  const a = fakeFetch([{ status: 422, body: { error: 'Workflow is gone' } }]);
  assert.deepEqual(await postRunStart(BODY, { fetch: a.fetch, chooseSyncRefusal: never, askTwoChoice: never }), { ok: false, error: 'Workflow is gone' });
  const b = fakeFetch([{ status: 502 }]);
  assert.deepEqual(await postRunStart(BODY, { fetch: b.fetch, chooseSyncRefusal: never, askTwoChoice: never }), { ok: false, error: 'request failed (502)' });
  const c = fakeFetch([{ status: 403, body: { error: 'total cost limit reached', code: 'BUDGET' } }]);
  assert.deepEqual(await postRunStart(BODY, { fetch: c.fetch, chooseSyncRefusal: never, askTwoChoice: never }),
    { ok: false, error: 'total cost limit reached', code: 'BUDGET' });
});
