// test/api-computer-use.test.mjs
// The run UI's computer-use contract over HTTP and /ws: the flag gate, review/takeover/handback/steer/stop, Stop all,
// status, the `cu` frames (runId + seq), the one replayed `state` on subscribe and the live summary in `hello`.
// The live session is a controller double registered in the process-wide registry; the controller itself is covered
// by computer-use-controller.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { rm } from 'node:fs/promises';
import { WebSocket } from 'ws';
import { useTempHome } from './helpers/temp-home.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { registerLive, unregisterLive } from '../src/core/computer-use/registry.mjs';
import { isHalted, clearHalt } from '../src/core/computer-use/halt.mjs';
import { CuControlError } from '../src/core/computer-use/controller.mjs';

useTempHome(after);
let homeDir, userHome, srv, base, wsBase, mod;
const prev = {};
const JSONH = { 'Content-Type': 'application/json' };
const RUN = 'cu-run';

const api = async (method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: JSONH, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  let json = null;
  try { json = await r.json(); } catch { /* an empty body */ }
  return { status: r.status, body: json };
};
const snapshot = (over = {}) => ({ sid: 'sess-t', nodeId: 'n1', executionId: 'e1', mode: 'attended', provider: 'gemini-live', model: 'm', state: 'running', endStatus: null, startedAt: new Date().toISOString(), review: null, takenOver: null, counts: {}, usage: {}, usd: 0, budgetUsd: 2, lastSay: null, ...over });

/** A controller double that enforces the same refusals the real one does. */
function fakeController() {
  const calls = [];
  const c = {
    sid: 'sess-t', calls, stopped: false, killed: false, review: { reviewId: 'r1' }, takenOver: false,
    snapshot: () => snapshot(c.snapOver),
    snapOver: {},
    records: () => Array.from({ length: 250 }, (_, i) => ({ n: i })),
    reply(reviewId, decision, by) {
      if (!c.review || c.review.reviewId !== reviewId) throw new CuControlError('stale-review', 'That review is no longer open.');
      calls.push(['reply', reviewId, decision, by]); c.review = null;
    },
    takeover(by) { calls.push(['takeover', by]); },
    handback(note, by) { if (!c.takenOver) throw new CuControlError('not-live', 'The person is not in control.'); calls.push(['handback', note, by]); },
    steer(text, by) { if (/token/.test(text)) throw new CuControlError('goalSecret'); calls.push(['steer', text, by]); },
    stop(reason, by) { c.stopped = true; calls.push(['stop', reason, by]); },
    kill: async () => { c.killed = true; unregisterLive(c.sid); },
  };
  return c;
}

function openWs() {
  const ws = new WebSocket(wsBase, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
  const msgs = [];
  ws.on('message', (d) => { try { msgs.push(JSON.parse(String(d))); } catch { /* ignore */ } });
  return { ws, msgs, opened: new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); }) };
}
async function waitFor(pred, ms = 5000) {
  const t0 = Date.now();
  for (;;) {
    const v = pred();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

before(async () => {
  homeDir = tmpDir('worca-cc-cuapi-');
  userHome = tmpDir('worca-cc-cuapi-home-');
  prev.WORCA_HOME = process.env.WORCA_HOME;
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_FLAGS']) { prev[k] = process.env[k]; }
  process.env.HOME = userHome; process.env.USERPROFILE = userHome;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  mod = await import('../ui/server.mjs');
  srv = mod.server;   // the WebSocket upgrade lives on the app's own server
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  base = `http://127.0.0.1:${port}`;
  wsBase = `ws://127.0.0.1:${port}/ws`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  delete process.env.WORCA_MOCK;
  await rm(homeDir, { recursive: true, force: true });
  await rm(userHome, { recursive: true, force: true });
});

/** A wired run entry whose orchestrator hands out `ctrl` (or nothing). */
function liveRun(ctrl) {
  const orch = new EventEmitter();
  orch.state = { steps: [], subAgents: [] };
  orch.getState = () => ({ id: 'p1', steps: [] });
  orch.cuController = () => ctrl;
  const entry = { id: RUN, kind: 'run', orch, events: [], status: 'running', pendingQuestion: null };
  mod.runs.set(RUN, entry);
  mod._testing.wireRun(entry);
  return entry;
}
const dropRun = () => mod.runs.delete(RUN);

const RUN_ROUTES = [
  ['GET', `/api/runs/${RUN}/computer-use`], ['POST', `/api/runs/${RUN}/computer-use/review`, { reviewId: 'r1', decision: 'proceed' }],
  ['POST', `/api/runs/${RUN}/computer-use/takeover`, {}], ['POST', `/api/runs/${RUN}/computer-use/handback`, {}],
  ['POST', `/api/runs/${RUN}/computer-use/steer`, { text: 'x' }], ['POST', `/api/runs/${RUN}/computer-use/stop`, {}],
  ['POST', '/api/computer-use/clear-halt', {}], ['GET', '/api/computer-use/status'],
];

test('flag off: every run-scoped route, clear-halt and status are 404; Stop all still works', async () => {
  liveRun(null);
  try {
    for (const [m, p, b] of RUN_ROUTES) assert.equal((await api(m, p, b)).status, 404, `${m} ${p}`);
    const k = await api('POST', '/api/computer-use/kill', {});
    assert.equal(k.status, 200);
    assert.equal(k.body.killed, 0);
    assert.equal(isHalted(), true);
  } finally { dropRun(); await clearHalt({}); }
});

test('flag on: review, takeover, handback, steer and stop answer as the contract says', async () => {
  process.env.WORCA_FLAGS = 'computerUse';
  const ctrl = fakeController();
  liveRun(ctrl);
  try {
    const p = (s, b) => api('POST', `/api/runs/${RUN}/computer-use/${s}`, b);
    assert.equal((await p('review', { reviewId: 'r1' })).status, 400);
    assert.equal((await p('review', { reviewId: 'r1', decision: 'maybe' })).status, 400);
    assert.deepEqual((await p('review', { reviewId: 'r1', decision: 'proceed' })).body, { ok: true });
    const stale = await p('review', { reviewId: 'r1', decision: 'cancel' });
    assert.equal(stale.status, 409);
    assert.deepEqual(stale.body, { error: 'stale-review', message: 'That review has already closed.' });
    assert.equal((await p('takeover', {})).status, 202);
    const hb = await p('handback', {});
    assert.equal(hb.status, 409);
    assert.deepEqual(hb.body, { error: 'not-taken-over', message: 'The person does not have control.' });
    ctrl.takenOver = true;
    assert.equal((await p('handback', { note: 'ok' })).status, 202);
    assert.equal((await p('handback', { note: 'x'.repeat(501) })).status, 400);
    assert.equal((await p('steer', { text: 'click the blue one' })).status, 202);
    const secret = await p('steer', { text: 'use this token' });
    assert.equal(secret.status, 422);
    assert.equal(secret.body.error, 'goalSecret');
    assert.ok(secret.body.message.length > 0);
    assert.equal((await p('steer', { text: 'x'.repeat(2001) })).status, 400);
    assert.equal((await p('stop', { reason: 'enough' })).status, 202);
    assert.ok(ctrl.stopped);
    assert.ok(ctrl.calls.some((c) => c[0] === 'reply' && c[2] === 'proceed'));
  } finally { dropRun(); delete process.env.WORCA_FLAGS; }
});

test('unattended session: takeover and handback answer 409 unattended and never reach the controller', async () => {
  process.env.WORCA_FLAGS = 'computerUse';
  const ctrl = fakeController();
  ctrl.snapOver = { mode: 'unattended', sandbox: { backend: 'docker', id: 'c1' } };
  ctrl.takenOver = true;
  liveRun(ctrl);
  try {
    for (const s of ['takeover', 'handback']) {
      const r = await api('POST', `/api/runs/${RUN}/computer-use/${s}`, {});
      assert.deepEqual([r.status, r.body], [409, { error: 'unattended', message: 'This session runs in a sandbox; there is no screen to take over. Stop it or answer its reviews.' }], s);
    }
    assert.ok(!ctrl.calls.some((c) => c[0] === 'takeover' || c[0] === 'handback'));
  } finally { dropRun(); delete process.env.WORCA_FLAGS; }
});

test('flag on, nothing live: 409 not-live; an unknown run is 404; GET returns the last 200 records of a live session', async () => {
  process.env.WORCA_FLAGS = 'computerUse';
  liveRun(null);
  try {
    for (const s of ['takeover', 'stop']) {
      const r = await api('POST', `/api/runs/${RUN}/computer-use/${s}`, {});
      assert.deepEqual([r.status, r.body], [409, { error: 'not-live', message: 'No computer-use session is running in this run.' }], s);
    }
    assert.equal((await api('POST', `/api/runs/${RUN}/computer-use/review`, { reviewId: 'r', decision: 'proceed' })).status, 409);
    assert.equal((await api('GET', '/api/runs/nope/computer-use')).status, 404);
    dropRun();
    liveRun(fakeController());
    const g = await api('GET', `/api/runs/${RUN}/computer-use`);
    assert.equal(g.status, 200);
    assert.equal(g.body.snapshot.sid, 'sess-t');
    assert.equal(g.body.records.length, 200);
    assert.equal(g.body.records[199].n, 249);
  } finally { dropRun(); delete process.env.WORCA_FLAGS; }
});

test('Stop all halts, ends the live session, and clear-halt lifts it; status reports it', async () => {
  process.env.WORCA_FLAGS = 'computerUse';
  const ctrl = fakeController();
  registerLive(ctrl);
  liveRun(ctrl);
  try {
    const live = await api('GET', '/api/computer-use/status');
    assert.equal(live.status, 200);
    assert.deepEqual(live.body.live, [{ runId: RUN, sid: 'sess-t', state: 'running' }]);
    assert.equal(live.body.flag, true);
    assert.equal(live.body.halted, false);
    assert.equal(live.body.runtime.installed, false);
    const k = await api('POST', '/api/computer-use/kill', {});
    assert.deepEqual(k.body, { killed: 1 });
    assert.ok(ctrl.killed);
    const after = await api('GET', '/api/computer-use/status');
    assert.equal(after.body.halted, true);
    assert.ok(after.body.haltedAt);
    assert.deepEqual(after.body.live, []);
    assert.equal((await api('POST', '/api/computer-use/clear-halt', {})).status, 200);
    assert.equal(isHalted(), false);
    assert.equal((await api('GET', '/api/computer-use/status')).body.halted, false);
  } finally { unregisterLive('sess-t'); dropRun(); delete process.env.WORCA_FLAGS; }
});

test('/ws: cu frames carry runId and seq, subscribe replays one cu state, hello carries the live summary', async () => {
  const orchEntry = liveRun(fakeController());
  const { ws, msgs, opened } = openWs();
  try {
    await opened;
    const snap = snapshot({ state: 'review', review: { reviewId: 'r1', actionId: 'a1', reason: 'x', onTimeout: 'cancel', deadline: 1 } });
    orchEntry.orch.emit('cu', { ev: 'state', snapshot: snap, nodeId: 'n1', executionId: 'e1' });
    orchEntry.orch.emit('cu', { ev: 'usage', usd: 0.5, budgetUsd: 2, usage: {} });
    const frames = await waitFor(() => { const f = msgs.filter((m) => m.type === 'cu' && m.runId === RUN); return f.length >= 2 ? f : null; });
    assert.equal(frames[0].ev, 'state');
    assert.equal(frames[0].snapshot.state, 'review');
    assert.ok(Number.isInteger(frames[0].seq) && frames[1].seq > frames[0].seq);
    assert.equal(orchEntry.computerUse.state, 'review', 'the entry keeps the last snapshot');

    msgs.length = 0;
    ws.send(JSON.stringify({ type: 'subscribe', runId: RUN }));
    await waitFor(() => msgs.some((m) => m.type === 'state'));
    const replayed = msgs.filter((m) => m.type === 'cu' && m.ev === 'state' && m.snapshot);
    assert.ok(replayed.length >= 1);
    assert.equal(replayed.at(-1).snapshot.sid, 'sess-t');
    assert.equal(msgs.filter((m) => m.type === 'cu' && m.ev === 'usage').length, 1, 'the buffer still replays the usage tick once');

    const hello = (await (async () => {
      const h = openWs();
      await h.opened;
      const m = await waitFor(() => h.msgs.find((x) => x.type === 'hello'));
      h.ws.close();
      return m;
    })());
    const row = hello.runs.find((r) => r.runId === RUN);
    assert.deepEqual(row.computerUse, { state: 'review', review: true, takenOver: false });

    // An ended session is no longer replayed as the synthetic state frame.
    orchEntry.orch.emit('cu', { ev: 'state', snapshot: snapshot({ state: 'ended', endStatus: 'completed' }) });
    const before = msgs.length;
    ws.send(JSON.stringify({ type: 'subscribe', runId: RUN }));
    await waitFor(() => msgs.slice(before).some((m) => m.type === 'state'));
    const after = msgs.slice(before).filter((m) => m.type === 'cu' && m.ev === 'state' && m.seq === undefined);
    assert.equal(after.length, 0, 'no synthetic state for an ended session');
  } finally { ws.close(); dropRun(); }
});

test('settings: a computerUse block is validated, keys merge and the halt fields stay the kill switch\'s', async () => {
  const bad = await api('POST', '/api/settings', { computerUse: { realDesktop: true } });
  assert.equal(bad.status, 400);
  const ok = await api('POST', '/api/settings', { computerUse: { runtimeBin: '/opt/cu/bin', halted: true, keys: { 'gemini-live': '${GEMINI_API_KEY}' } } });
  assert.equal(ok.status, 200);
  const { computerUseSettings } = await import('../src/core/settings.mjs');
  const s = computerUseSettings();
  assert.equal(s.runtimeBin, '/opt/cu/bin');
  assert.equal(s.halted, false, 'a patch cannot set the halt');
  assert.equal(s.keys['gemini-live'], '${GEMINI_API_KEY}');
  assert.equal((await api('POST', '/api/settings', { computerUse: { keys: { 'gemini-live': 'AIzaSyD-literal-secret-key-123456789012345' } } })).status, 400);
});
