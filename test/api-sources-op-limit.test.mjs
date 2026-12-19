// test/api-sources-op-limit.test.mjs — the source panel's wait point: POST /api/sources/call runs an op under the
// source's manifest `timeoutMs`, with nothing in front of callSource giving up sooner. A file of its own: only a real
// child killed at that value proves it, and api-sources.test.mjs runs in mock mode, where no timer is armed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appServer } from './helpers/app-server.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { linkPlugin } from '../src/core/plugin-store.mjs';

useTempHome(after);
const prevMock = process.env.WORCA_MOCK;
delete process.env.WORCA_MOCK;

const MANIFEST = {
  name: 'slow-src',
  version: '0.1.0',
  taskSources: [{ id: 'main', module: './connector/index.mjs', timeoutMs: 5000, inputs: [{ key: 'task', type: 'task-browser' }] }],
};
const CONNECTOR = 'export default () => ({ listTasks() { return new Promise(() => {}); } });\n';

let srv; let base; let pluginDir;

before(async () => {
  pluginDir = await mkdtemp(join(tmpdir(), 'worca-cc-slowsrc-'));
  await writeFile(join(pluginDir, 'worca-cc-plugin.json'), JSON.stringify(MANIFEST));
  await mkdir(join(pluginDir, 'connector'));
  await writeFile(join(pluginDir, 'connector', 'index.mjs'), CONNECTOR);
  await linkPlugin('slow-src', pluginDir);
  const { app } = await import('../ui/server.mjs'); // imported => no port bind
  srv = appServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  if (prevMock !== undefined) process.env.WORCA_MOCK = prevMock;
  await rm(pluginDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test("POST /api/sources/call: a source's timeoutMs is the op's limit (the panel waits for it)", async () => {
  const t0 = Date.now();
  const r = await fetch(`${base}/api/sources/call`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ plugin: 'slow-src', sourceId: 'main', op: 'listTasks' }),
  });
  const body = await r.json();
  const elapsed = Date.now() - t0;
  assert.equal(r.status, 200);
  assert.deepEqual([body.ok, body.error?.kind], [false, 'timeout'], JSON.stringify(body));
  assert.match(body.error.message, /exceeded 5000ms/);
  assert.ok(elapsed >= 4500 && elapsed < 20_000, `answered at the source's 5 s: ${elapsed} ms`);
});
