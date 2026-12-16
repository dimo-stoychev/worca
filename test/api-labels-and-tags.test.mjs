// test/api-labels-and-tags.test.mjs — PUT /api/runs/:id/tags also takes a one-change body ({ set } / { remove }).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { appServer } from './helpers/app-server.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { tmpDir } from './helpers/tmp.mjs';

let homeDir, prevHome, prevEnv, srv, base, runs, insertRunTags, readRunTags, readTagEvents;
const put = (id, body) => fetch(`${base}/api/runs/${id}/tags`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

before(async () => {
  homeDir = tmpDir('worca-cc-labels-and-tags-');
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  prevEnv = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, WORCA_TEST_ALLOW_HOME_FALLBACK: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK };
  process.env.HOME = homeDir; process.env.USERPROFILE = homeDir; process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  const mod = await import('../ui/server.mjs');
  ({ runs } = mod);
  ({ insertRunTags, readRunTags, readTagEvents } = await import('../src/core/run-tags-store.mjs'));
  srv = appServer(mod.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  for (const [k, v] of Object.entries(prevEnv || {})) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await rm(homeDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
});

test('set on a live run writes one event and updates the live entry', async () => {
  seedPipelineRow({ id: 'e0000001' });
  insertRunTags('e0000001', ['client:acme']);
  const live = { pipelineId: 'e0000001', status: 'running', tags: ['client:acme'] };
  runs.set('live-e1', live);
  try {
    const res = await put('e0000001', { set: 'client:globex' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { tags: ['client:globex'], changed: true });
    assert.deepEqual(live.tags, ['client:globex']);
    assert.equal(readTagEvents('e0000001').length, 1);
  } finally { runs.delete('live-e1'); }
});

test('set client keeps team set by another request; remove drops a key', async () => {
  seedPipelineRow({ id: 'e0000002' });
  insertRunTags('e0000002', ['team:web']);
  await put('e0000002', { set: 'client:acme' });
  assert.deepEqual(readRunTags('e0000002'), ['client:acme', 'team:web']);
  assert.deepEqual(await (await put('e0000002', { remove: 'team' })).json(), { tags: ['client:acme'], changed: true });
});

test('bad set: 400, no event; empty and mixed bodies 400; unknown run 404', async () => {
  seedPipelineRow({ id: 'e0000003' });
  assert.equal((await put('e0000003', { set: 'client:' })).status, 400);
  assert.equal((await put('e0000003', { set: 5 })).status, 400);
  assert.equal((await put('e0000003', { remove: 5 })).status, 400);
  assert.equal(readTagEvents('e0000003').length, 0);
  const none = await put('e0000003', {});
  assert.equal(none.status, 400);
  assert.deepEqual(await none.json(), { error: 'tags must be a list of strings' });
  assert.equal((await put('e0000003', { tags: [], set: 'a:b' })).status, 400);
  assert.equal((await put('ffffffff', { set: 'a:b' })).status, 404);
});
