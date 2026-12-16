// test/api-pinpoint-model.test.mjs — Pinpoint picks its model through the job resolver (AC-6): the Chat slot's model
// (borrowed: never its effort), else the Everyday role with its effort, else Worca's Everyday default at effort low;
// signed out with an empty role it answers 409 model-role-unset before any NDJSON header and spawns nothing.
// In-process like test/api-pinpoint-mock-stream.test.mjs; the spawn is a recording fake (pinpointDeps.run).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';

const whome = useTempHome(after);
let srv, port, deps, saved, config;
const prevAllow = process.env.WORCA_TEST_ALLOW_HOME_FALLBACK;
const calls = [];
before(async () => {
  process.env.HOME = process.env.WORCA_HOME; process.env.USERPROFILE = process.env.WORCA_HOME;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  delete process.env.WORCA_MOCK;
  srv = (await import('../ui/server.mjs')).server;
  ({ pinpointDeps: deps } = await import('../ui/routes/chat/pinpoint.mjs'));
  config = await import('../src/core/config.mjs');
  saved = { ...deps };
  deps.mock = () => false;
  deps.run = async (o) => { calls.push(o); return { text: 'ok' }; };
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  port = srv.address().port;
});
after(async () => {
  if (deps) Object.assign(deps, saved);
  config?._resetRoleAuthForTests();
  if (srv) await new Promise((r) => srv.close(r));
  if (prevAllow === undefined) delete process.env.WORCA_TEST_ALLOW_HOME_FALLBACK; else process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = prevAllow;
});
const writeUser = (obj) => { mkdirSync(join(whome, '.worca-cc'), { recursive: true }); writeFileSync(join(whome, '.worca-cc', 'settings.json'), JSON.stringify(obj)); };
beforeEach(() => { calls.length = 0; writeUser({}); config._setRoleAuthForTests('signed-in'); });

const post = async () => {
  const res = await fetch(`http://127.0.0.1:${port}/api/pinpoint`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'explain', quote: 'rate limits', surface: 'chat' }),
  });
  return { status: res.status, type: res.headers.get('content-type') || '', text: await res.text() };
};

test('Chat slot unset: Pinpoint spawns on the Everyday role\'s model and effort', async () => {
  writeUser({ modelRoles: { claude: { everyday: { model: 'claude-sonnet-5-5', effort: 'high' } } } });
  const r = await post();
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].model, calls[0].effort], ['claude-sonnet-5-5', 'high']);
});

test('Chat slot { model, effort: max }: Pinpoint uses its model at effort low (a borrowed slot)', async () => {
  writeUser({ askModels: { claude: { model: 'claude-opus-5-5', effort: 'max' } }, modelRoles: { claude: { everyday: { model: 'claude-sonnet-5-5', effort: 'high' } } } });
  const r = await post();
  assert.equal(r.status, 200);
  assert.deepEqual([calls[0].model, calls[0].effort], ['claude-opus-5-5', 'low']);
});

test('role empty, signed out: 409 model-role-unset as plain JSON, the runner never called', async () => {
  config._setRoleAuthForTests('signed-out');
  const r = await post();
  assert.equal(r.status, 409);
  assert.match(r.type, /application\/json/);
  const body = JSON.parse(r.text);
  assert.deepEqual([body.code, body.role], ['model-role-unset', 'everyday']);
  assert.match(body.error, /Set the Everyday tasks role in Models › Jobs/);
  assert.equal(calls.length, 0);
});

test('role empty, signed in: Worca\'s Everyday default at effort low', async () => {
  const r = await post();
  assert.equal(r.status, 200);
  assert.deepEqual([calls[0].model, calls[0].effort], ['claude-sonnet-5-5', 'low']);
});
