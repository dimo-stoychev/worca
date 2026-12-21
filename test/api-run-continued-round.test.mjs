// test/api-run-continued-round.test.mjs — POST /api/run: a hand-started conflict fix on an earlier run's head branch
// starts as that run's next round (branch.roundOf, by: 'resolve'); nothing else gets the marker.
import { test, before, after } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);   // outer isolation: the mock run below works ASYNC in-process

let sandboxHome, projectsRoot, srv, base, runs, project, projectDir;
const prevEnv = {};
const JSONH = { 'Content-Type': 'application/json' };
const get = (p) => fetch(`${base}${p}`);
const post = (p, b) => fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(b ?? {}) });
const DAY = () => new Date(Date.now() + 86400000).toISOString();
const settled = new Set(['done', 'stopped', 'error', 'paused', 'interrupted']);
async function untilSettled(runId, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const e = runs.get(runId);
    if (e && settled.has(String(e.status || ''))) return e;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`run ${runId} never settled`);
}
async function untilStepper(entry, ms = 30000) {
  const t0 = Date.now();
  for (;;) {
    const s = entry.orch.getState().stepper;
    if (s && s.graph && Array.isArray(s.graph.nodes) && s.graph.nodes.length) return s;
    if (Date.now() - t0 > ms) throw new Error('the run never built its manifest');
    await new Promise((r) => setTimeout(r, 50));
  }
}

before(async () => {
  sandboxHome = tmpDir('worca-cc-contround-home-');
  projectsRoot = tmpDir('worca-cc-contround-proot-');
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_PROJECTS_ROOT', 'WORCA_MOCK']) prevEnv[k] = process.env[k];
  process.env.HOME = sandboxHome; process.env.USERPROFILE = sandboxHome;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  process.env.WORCA_PROJECTS_ROOT = projectsRoot;
  process.env.WORCA_MOCK = '1';
  const mod = await import('../ui/server.mjs');       // imported ⇒ no port bind
  ({ runs } = mod);
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  const { addProject } = await import('../src/core/projects.mjs');
  projectDir = gitDir('contapi');
  project = (await addProject({ name: 'contapi', path: projectDir })).find((p) => p.name === 'contapi');
});
after(async () => {
  if (srv) await Promise.race([
    new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
    new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
  ]);
  for (const k of Object.keys(prevEnv)) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  await rm(sandboxHome, { recursive: true, force: true, maxRetries: 10 });
  await rm(projectsRoot, { recursive: true, force: true, maxRetries: 10 });
  if (projectDir) await rm(projectDir, { recursive: true, force: true, maxRetries: 10 });
});


const seed = async (id, branch) => {
  for (const b of [branch.feature, branch.source]) if (b && b !== 'dev' && b !== execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: project.path, encoding: 'utf8' }).trim()) execFileSync('git', ['branch', '-f', b], { cwd: project.path });
  const { projectKey } = await import('../src/core/store.mjs');
  seedPipelineRow({ id, projectKey: projectKey(project.path), status: 'done', startedAt: new Date().toISOString(), branch });
};
async function start(b) {
  const r = await post('/api/run', { projectDir: project.path, mock: true, prompt: 'demo task', ...b });
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const { runId } = await r.json();
  const entry = runs.get(runId);
  const t0 = Date.now();
  while (!entry.orch.getState().branch && Date.now() - t0 < 30000) await new Promise((x) => setTimeout(x, 50));
  const branch = entry.orch.getState().branch || {};
  return branch;
}

test('a hand-started conflict fix on an earlier run\'s branch starts as its round, by: resolve', { timeout: 120000 }, async () => {
  await seed('c0nt0001', { source: 'dev', feature: 'feat/old' });
  const branch = await start({ featureBranch: 'feat/old', title: 'Resolve the conflicts with dev' });
  assert.deepEqual({ ...branch.roundOf, request: undefined }, { pipelineId: 'c0nt0001', round: 2, by: 'resolve', request: undefined });
});

test('the same with sameAsSource and sourceBranch: the earlier run\'s branch', { timeout: 120000 }, async () => {
  await seed('c0nt0002', { source: 'feat/same', sameAsSource: true });
  const branch = await start({ sameAsSource: true, sourceBranch: 'feat/same', title: 'Merge dev and resolve conflicts' });
  assert.equal(branch.roundOf?.pipelineId, 'c0nt0002');
  assert.equal(branch.roundOf?.by, 'resolve');
});

test('no marker: a non-conflict title, a rerunOf start, a workspace start, an unrelated branch', { timeout: 180000 }, async () => {
  await seed('c0nt0003', { source: 'dev', feature: 'feat/plain' });
  const noMarker = async (b) => assert.equal('roundOf' in await start(b), false, JSON.stringify(b));
  await noMarker({ featureBranch: 'feat/plain', title: 'Add a conflict dialog' });
  await noMarker({ featureBranch: 'feat/plain', title: 'Resolve the conflicts with dev', rerunOf: 'c0nt0003' });
  await noMarker({ featureBranch: 'feat/unrelated', title: 'Resolve the conflicts with dev' });
  // only the headline counts: a spec that mentions merge conflicts further down is new work
  await noMarker({ featureBranch: 'feat/plain', title: '', prompt: 'Add the conflict banner\nWhen a merge leaves conflicts, resolve the banner text from the file list.' });
});

test('a refused conflict-fix start gives its round number back', { timeout: 120000 }, async () => {
  await seed('c0nt0006', { source: 'dev', feature: 'feat/refused' });
  const r = await post('/api/run', { projectDir: project.path, mock: true, prompt: 'demo task', featureBranch: 'feat/refused', title: 'Resolve the conflicts with dev', sourceBranch: 'no-such-branch-x' });
  assert.ok(r.status >= 400, `refused (${r.status})`);
  await r.arrayBuffer();
  const branch = await start({ featureBranch: 'feat/refused', title: 'Resolve the conflicts with dev' });
  assert.equal(branch.roundOf?.round, 2, 'the refused start held no number');
});

test('no marker on the project\'s default branch, and none for a scheduled start', { timeout: 120000 }, async () => {
  const def = execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: project.path, encoding: 'utf8' }).trim();
  await seed('c0nt0004', { source: def, sameAsSource: true });
  const b = await start({ sameAsSource: true, sourceBranch: def, title: `Merge main into ${def} and resolve the conflicts` });
  assert.equal('roundOf' in b, false, 'a conflict fix on the default branch is nobody\'s round');
  await seed('c0nt0005', { source: 'dev', feature: 'feat/sched' });
  const r = await post('/api/run', { projectDir: project.path, mock: true, prompt: 'demo task', featureBranch: 'feat/sched', title: 'Resolve the conflicts with dev', scheduledFor: DAY() });
  assert.equal(r.status, 202, 'a scheduled start is accepted');
  await r.arrayBuffer();
  const real = await start({ featureBranch: 'feat/sched', title: 'Resolve the conflicts with dev' });
  assert.equal(real.roundOf?.round, 2, 'the scheduled start took no round number');
});

test('an inferred conflict-fix round keeps the run\'s PR choice; it is not PR-exempt', { timeout: 120000 }, async () => {
  await seed('c0nt0007', { source: 'dev', feature: 'feat/prkeep' });
  const r = await post('/api/run', { projectDir: project.path, mock: true, prompt: 'demo task', featureBranch: 'feat/prkeep',
    title: 'Resolve the conflicts with dev', pr: { open: 'draft' } });
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const entry = runs.get((await r.json()).runId);
  const t0 = Date.now();
  let st = entry.orch.getState();
  while (!(st.branch && st.id) && Date.now() - t0 < 30000) { await new Promise((x) => setTimeout(x, 50)); st = entry.orch.getState(); }
  assert.equal(st.branch?.roundOf?.pipelineId, 'c0nt0007', 'still folded as a round');
  const { readRunPrAuto } = await import('../src/core/pr-auto.mjs');
  let pa = readRunPrAuto(st.id);
  while (!pa && Date.now() - t0 < 30000) { await new Promise((x) => setTimeout(x, 50)); pa = readRunPrAuto(st.id); }
  assert.equal(pa?.exempt, undefined, JSON.stringify(pa));
  assert.equal(pa?.open, 'draft');
});
