// test/server-mock-mode.test.mjs
// The server's mock mode (#510): WORCA_MOCK / ORCH_MOCK force EVERY run to mock, whatever the
// request says, so the WS hello tells the UI (`serverMock`) and the UI locks its Mock switch on.
// Read per connection, so one import covers all three environments.
// Boot = the ask-api-threads recipe (temp home BEFORE the dynamic import; listen on the MODULE
// server so /ws upgrades work).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';

import { useTempHome } from './helpers/temp-home.mjs';
import { checkRows } from './helpers/rows.mjs';
import { gitDir } from './helpers/git-dir.mjs';

useTempHome(after);

let srv, wsBase;
const saved = { WORCA_MOCK: process.env.WORCA_MOCK, ORCH_MOCK: process.env.ORCH_MOCK };

before(async () => {
  delete process.env.WORCA_MOCK;
  delete process.env.ORCH_MOCK;
  const mod = await import('../ui/server.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  wsBase = `ws://127.0.0.1:${srv.address().port}/ws`;
});

after(async () => {
  if (srv) {
    await Promise.race([
      new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

function hello() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsBase);
    const t = setTimeout(() => { ws.terminate(); reject(new Error('no hello')); }, 3000);
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type !== 'hello') return;
      clearTimeout(t);
      ws.close();
      resolve(msg);
    });
    ws.on('error', (e) => { clearTimeout(t); reject(e); });
  });
}

// Each row sets its env, reads one hello, then clears both vars (the per-row reset the
// old afterEach did between tests).
const withMockEnv = (env, fn) => async () => {
  Object.assign(process.env, env);
  try { await fn(); } finally { delete process.env.WORCA_MOCK; delete process.env.ORCH_MOCK; }
};

test('hello: serverMock follows WORCA_MOCK / ORCH_MOCK per connection (unset → false, WORCA_MOCK=1 → true, ORCH_MOCK=1 → true, WORCA_MOCK=0 → false)', async () => {
  await checkRows([
    { name: 'hello: serverMock is false when neither WORCA_MOCK nor ORCH_MOCK is set', run: withMockEnv({}, async () => {
      assert.equal((await hello()).serverMock, false);
    }) },
    { name: 'hello: serverMock is true with WORCA_MOCK=1', run: withMockEnv({ WORCA_MOCK: '1' }, async () => {
      assert.equal((await hello()).serverMock, true);
    }) },
    { name: 'hello: serverMock is true with ORCH_MOCK=1, the same as WORCA_MOCK', run: withMockEnv({ ORCH_MOCK: '1' }, async () => {
      assert.equal((await hello()).serverMock, true);
    }) },
    { name: 'hello: a falsy WORCA_MOCK is off', run: withMockEnv({ WORCA_MOCK: '0' }, async () => {
      assert.equal((await hello()).serverMock, false);
    }) },
  ]);
});

test('hello: a run entry carries settled, false while the server still finishes it', async () => {
  const { runs } = await import('../ui/server.mjs');
  runs.set('settled-a', { id: 'settled-a', kind: 'run', status: 'done', projectDir: '/tmp/p', title: 'a', settled: true });
  runs.set('settled-b', { id: 'settled-b', kind: 'run', status: 'done', projectDir: '/tmp/p', title: 'b' });
  try {
    const h = await hello();
    const by = Object.fromEntries(h.runs.map((r) => [r.runId, r.settled]));
    assert.equal(by['settled-a'], true);
    assert.equal(by['settled-b'], false);
  } finally { runs.delete('settled-a'); runs.delete('settled-b'); }
});

test('a run that ends sends one pipelines-changed frame naming it as settledRunId (the client flips settled on it)', async () => {
  const { runs } = await import('../ui/server.mjs');
  const frames = [];
  const ws = new WebSocket(wsBase);
  ws.on('message', (data) => { const m = JSON.parse(String(data)); if (m.type === 'pipelines-changed') frames.push(m); });
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  process.env.WORCA_MOCK = '1';
  try {
    const dir = gitDir('settled-frame');
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectDir: dir, prompt: 'x', mock: true, humanInLoop: false }) });
    assert.equal(r.status, 200, await r.clone().text());
    const { runId } = await r.json();
    for (let i = 0; i < 600 && !runs.get(runId)?.orch?.state?.branch?.feature; i++) await new Promise((res) => setTimeout(res, 50));
    runs.get(runId).orch.stop();
    for (let i = 0; i < 600 && !frames.some((f) => f.settledRunId === runId); i++) await new Promise((res) => setTimeout(res, 50));
    assert.equal(frames.filter((f) => f.settledRunId === runId).length, 1, 'one settle frame for the run');
    assert.equal(runs.get(runId).settled, true);
  } finally { delete process.env.WORCA_MOCK; ws.close(); }
});
