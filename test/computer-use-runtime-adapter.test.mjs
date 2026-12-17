import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertRuntimeAdapter, createWireRuntime, CuProtocolError, CU_SECRET_MIN } from '../src/core/computer-use/runtime-adapter.mjs';
import { startFakeCuRuntime, fakeCuRuntimeBin } from './helpers/fake-cu-runtime.mjs';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/computer-use/protocol/valid/${n}.json`, import.meta.url), 'utf8')).message;
const strip = ({ type, data }) => ({ type, data });
const SECRET = 'a'.repeat(CU_SECRET_MIN);
const spec = fx('start-spec');

const SCRIPT = [
  { after: 'start', send: [strip(fx('hello')), strip(fx('phase')), strip(fx('action-proposed-click')), strip(fx('action-decision')), strip(fx('action-done')), strip(fx('usage')), strip(fx('review-request'))] },
  { after: 'frame:review.reply', send: [strip(fx('result'))] },
];

async function withFake(opts, fn) {
  const rt = await startFakeCuRuntime({ secret: SECRET, ...opts });
  const handle = await createWireRuntime().attach({ baseUrl: rt.baseUrl, secret: SECRET });
  try { await fn(rt, handle); } finally { await handle.close(); await rt.close(); }
}

async function drain(session) {
  const out = [];
  try { for await (const f of session.frames) out.push(f); } catch (err) { return { out, err }; }
  return { out, err: null };
}

test('assertRuntimeAdapter rejects missing launch/attach and bad names', () => {
  const ok = createWireRuntime();
  assert.equal(assertRuntimeAdapter(ok), ok);
  assert.throws(() => assertRuntimeAdapter({ ...ok, launch: undefined }), /runtime adapter "worca-native": launch is missing/);
  assert.throws(() => assertRuntimeAdapter({ ...ok, attach: undefined }), /attach is missing/);
  assert.throws(() => assertRuntimeAdapter({ ...ok, name: 'Bad Name' }), /runtime adapter "Bad Name": name must match/);
});

test('launch does the stdin hello; the secret is not in argv, env or stdout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cu-'));
  try {
    const recordFile = join(dir, 'rec.json');
    const bin = fakeCuRuntimeBin(dir, { recordFile });
    const handle = await createWireRuntime().launch({ binPath: bin, env: {}, timeoutMs: 10000 });
    try {
      assert.equal((await handle.health()).ok, true);
      const rec = JSON.parse(readFileSync(recordFile, 'utf8'));
      assert.deepEqual(rec.argv.slice(0, 2), ['serve', '--stdio-hello']);
      assert.ok(!JSON.stringify(rec).match(/[0-9a-f]{64}/), 'a 32-byte hex secret must not appear in argv/env');
    } finally { await handle.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an API v2 runtime is refused with the exact message', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cu-'));
  try {
    const bin = fakeCuRuntimeBin(dir, { apiVersion: 2 });
    await assert.rejects(createWireRuntime().launch({ binPath: bin, timeoutMs: 10000 }), (e) => {
      assert.ok(e instanceof CuProtocolError);
      assert.equal(e.kind, 'protocol');
      assert.equal(e.message, 'The computer-use runtime speaks API v2; this worca needs v1.');
      return true;
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a scripted session arrives in order, review.reply reaches the runtime and result() resolves', async () => {
  await withFake({ script: SCRIPT }, async (rt, handle) => {
    const session = await handle.startSession(spec);
    const got = [];
    for await (const f of session.frames) {
      got.push(f.type);
      if (f.type === 'review.request') session.send({ type: 'review.reply', data: { reviewId: 'r1', decision: 'proceed' } });
    }
    assert.deepEqual(got, ['hello', 'phase', 'action.proposed', 'action.decision', 'action.done', 'usage', 'review.request', 'result']);
    assert.equal((await session.result()).status, 'done');
    assert.equal((await session.status()).sid, 'sess-1');
    const reply = rt.frames.find((f) => f.type === 'review.reply');
    assert.equal(reply.data.decision, 'proceed');
    assert.equal(reply.seq, 1);
    assert.throws(() => session.send({ type: 'review.reply', data: { reviewId: 'r1', decision: 'maybe' } }), CuProtocolError);
  });
});

for (const [label, opts] of [['binary', { binary: true }], ['oversize', { oversize: true }], ['seq-gap', { seqGap: true }], ['huge (over maxPayload)', { huge: true }]]) {
  test(`${label} frame ends the stream with a protocol error and stops the session`, async () => {
    await withFake({ ...opts, script: [{ after: 'start', send: [strip(fx('hello')), strip(fx('phase')), strip(fx('phase'))] }] }, async (rt, handle) => {
      const session = await handle.startSession(spec);
      const { err } = await drain(session);
      assert.ok(err instanceof CuProtocolError);
      assert.equal(err.kind, 'protocol');
      await new Promise((r) => setTimeout(r, 100));
      assert.ok(rt.rest.some((c) => c.path === '/v1/sessions/sess-1/stop'));
      assert.ok(!err.message.includes(SECRET));
    });
  });
}

test('15 s without a pong kills the runtime then closes', async () => {
  await withFake({ noPong: true }, async (rt, handle) => {
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
    let session;
    try {
      session = await handle.startSession(spec);
      for (let i = 0; i < 3; i++) mock.timers.tick(5000);
    } finally { mock.timers.reset(); }
    const { err } = await drain(session);
    assert.ok(err instanceof CuProtocolError);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(rt.rest.some((c) => c.path === '/v1/kill'));
  });
});

test('busy gives the plain message and no error contains the secret', async () => {
  await withFake({ busy: true }, async (rt, handle) => {
    await assert.rejects(handle.startSession(spec), (e) => {
      assert.equal(e.kind, 'internal');
      assert.equal(e.message, 'The computer-use runtime is already running a session.');
      assert.ok(!e.message.includes(SECRET));
      return true;
    });
  });
  await assert.rejects(createWireRuntime().attach({ baseUrl: 'http://127.0.0.1:1', secret: SECRET }), (e) => !e.message.includes(SECRET));
  await assert.rejects(createWireRuntime().attach({ baseUrl: 'http://127.0.0.1:1', secret: 'short' }), CuProtocolError);
});

test('result() called before the end waits for the result frame instead of polling a 409', async () => {
  await withFake({ script: SCRIPT }, async (rt, handle) => {
    const session = await handle.startSession(spec);
    const pending = session.result();
    for await (const f of session.frames) {
      if (f.type === 'review.request') {
        await new Promise((r) => setTimeout(r, 150));
        session.send({ type: 'review.reply', data: { reviewId: 'r1', decision: 'proceed' } });
      }
    }
    assert.equal((await pending).status, 'done');
  });
});

test('a runtime that keeps logging to stdout after ready is not frozen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cu-'));
  try {
    const bin = fakeCuRuntimeBin(dir, { chatty: 4000, script: [{ after: 'start', send: [strip(fx('hello')), strip(fx('result'))] }] });
    const lines = [];
    const handle = await createWireRuntime().launch({ binPath: bin, log: (l) => lines.push(l), timeoutMs: 10000 });
    try {
      const session = await handle.startSession(spec);
      const { err } = await drain(session);
      assert.equal(err, null);
      assert.equal((await session.result()).status, 'done');
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(lines.filter((l) => l.startsWith('noise')).length > 100, 'stdout lines reach log');
    } finally { await handle.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('send() cannot override the envelope fields', async () => {
  await withFake({ script: [{ after: 'start', send: [strip(fx('hello'))] }] }, async (rt, handle) => {
    const session = await handle.startSession(spec);
    session.send({ v: 9, sid: 'other', seq: 77, type: 'review.reply', data: { reviewId: 'r1', decision: 'proceed' } });
    await new Promise((r) => setTimeout(r, 100));
    const f = rt.frames.find((x) => x.type === 'review.reply');
    assert.equal(f.seq, 1);
    assert.equal(f.sid, 'sess-1');
    assert.equal(f.v, 1);
  });
});

test('the runtime\'s own start refusals reach the caller with their reason, scrubbed', async () => {
  const cases = [
    [{ status: 412, body: { error: 'overlay', message: 'the overlay could not be shown: no display' } }, 'internal', /overlay.*no display/],
    [{ status: 500, body: { error: 'provider', message: `Model authentication failed: the API key was refused. ${SECRET}` } }, 'provider', /Model authentication failed/],
    [{ status: 412, body: { error: 'policy', message: 'attended mode needs the takeover watch' } }, 'policy', /takeover watch/],
    [{ status: 500, body: { error: 'permission', message: 'the event tap was refused' } }, 'permission', /event tap/],
    [{ status: 412, body: { error: 'judge', message: 'cannot reach the requested judge' } }, 'internal', /judge/],
  ];
  for (const [refuse, kind, re] of cases) {
    await withFake({ refuse }, async (rt, handle) => {
      await assert.rejects(handle.startSession(spec), (e) => {
        assert.ok(e instanceof CuProtocolError);
        assert.equal(e.kind, kind);
        assert.match(e.message, re);
        assert.ok(!e.message.includes(SECRET), 'the secret is scrubbed');
        assert.ok(!/status \d{3}/.test(e.message), 'not the bare status text');
        return true;
      });
    });
  }
});
