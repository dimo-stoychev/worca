// test/api-job-refusals.test.mjs — a job with no model (Claude Code signed out, its role empty) answers 409
// model-role-unset on the run overview and PR description routes, and generateOverview itself throws the refusal.
// In-process like test/api-pinpoint-model.test.mjs; nothing is spawned (the refusal comes before any runner call).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';

const whome = useTempHome(after);
let srv, base, config, seedPipeline, proj;
const prev = {};
const KEYS = ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_MOCK'];
before(async () => {
  for (const k of KEYS) prev[k] = process.env[k];
  process.env.HOME = whome; process.env.USERPROFILE = whome;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  delete process.env.WORCA_MOCK;
  config = await import('../src/core/config.mjs');
  ({ seedPipeline } = await import('./helpers/db-seed.mjs'));
  const mod = await import('../ui/server.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  proj = gitDir('jobref');
  config._setRoleAuthForTests('signed-out');
});
after(async () => {
  config?._resetRoleAuthForTests();
  if (srv) await Promise.race([new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }), new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); })]);
  for (const k of KEYS) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  if (proj) rmSync(proj, { recursive: true, force: true });
});
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const REFUSED = (j) => assert.deepEqual([j.code, j.role, /Set the Quick jobs role in Models › Jobs/.test(j.error)], ['model-role-unset', 'quick', true], JSON.stringify(j));

test('POST /api/runs/:id/overview: no model for the overview job answers 409 model-role-unset', async () => {
  const { id, key } = await seedPipeline(proj, { title: 'overview refusal', status: 'done' });
  const r = await post(`/api/runs/${id}/overview?key=${encodeURIComponent(key)}`);
  assert.equal(r.status, 409);
  REFUSED(await r.json());
});

test('POST /api/pr/describe: no model for the PR description job answers 409 model-role-unset', async () => {
  const { id, key } = await seedPipeline(proj, { title: 'describe refusal', status: 'done' });
  const r = await post('/api/pr/describe', { id, projectKey: key });
  assert.equal(r.status, 409);
  REFUSED(await r.json());
});

test('generateOverview throws the job refusal before it reads or spawns anything', async () => {
  const { generateOverview } = await import('../src/core/overview-agent.mjs');
  const { JobModelRefusal } = await import('../src/core/model-roles.mjs');
  const { id, key } = await seedPipeline(proj, { title: 'overview direct', status: 'done' });
  let spawned = 0;
  await assert.rejects(generateOverview(key, id, { runClaudeImpl: async () => { spawned += 1; return { text: '' }; } }),
    (e) => e instanceof JobModelRefusal && e.status === 409 && e.code === 'model-role-unset');
  assert.equal(spawned, 0);
});
