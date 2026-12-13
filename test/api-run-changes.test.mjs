// test/api-run-changes.test.mjs — Ask for changes on a plain run over the server (plan 08, C5): the /changes route,
// a round's start and marker, propose_changes, a Watch PR fix round and the guardrails a card-started run inherits.
// The route cases of api-shape-first that need no feature moved here (08-3, Δ4), with its boot and helpers.
// Boot = the server-mock-mode recipe (temp home + WORCA_MOCK BEFORE the dynamic import; listen on the MODULE server).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { addV60Shaper } from './helpers/upgrade-snapshot.mjs';
import { readRunTags } from '../src/core/run-tags-store.mjs';
import { editRunLabels, readRunLabels } from '../src/core/run-labels-store.mjs';
import { createThread, linkRun as askLinkRun, listMessages } from '../src/core/ask/store.mjs';

useTempHome(after);
useSandboxHome(after);

let srv, base, wsBase, runs;
const JSONH = { 'Content-Type': 'application/json' };
const post = (p, b) => fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(b) });
const savedMock = process.env.WORCA_MOCK;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  process.env.WORCA_MOCK = '1';
  const mod = await import('../ui/server.mjs');
  ({ runs } = mod);
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  wsBase = `ws://127.0.0.1:${srv.address().port}/ws`;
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

const settled = new Set(['done', 'stopped', 'error', 'paused', 'interrupted']);
async function untilSettled(runId, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const e = runs.get(runId);
    if (e && settled.has(String(e.status || ''))) return e;
    await sleep(50);
  }
  throw new Error(`run ${runId} never settled`);
}

const { execSync: sh } = await import('node:child_process');
const blocksOf = (threadId) => listMessages(threadId).flatMap((m) => m.blocks || []).filter((b) => b && b.kind === 'card');
async function pipelineOfRun(runId, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const e = runs.get(runId); if (e && e.pipelineId) return e.pipelineId; await sleep(50); }
  throw new Error(`run ${runId} has no pipeline`);
}
const branchRow = (pid) => JSON.parse(getDb().prepare('SELECT branch FROM pipelines WHERE id = ?').get(pid)?.branch || 'null');
/** The run's branch record once its worktree is set up, then the run is stopped: these cases read only the stored
 *  marker, and a run under the suite's fresh HOME waits at its Clarify questions. */
async function branchThenStop(runId, ms = 90000) {
  const pid = await pipelineOfRun(runId, ms);
  const t0 = Date.now();
  while (!branchRow(pid)?.worktreeDir && Date.now() - t0 < ms) await sleep(50);
  const e = runs.get(runId);
  if (e && !settled.has(String(e.status || ''))) await post('/api/stop', { runId });
  await untilSettled(runId);
  return { pid, branch: branchRow(pid) };
}
/** A finished plain run on `feat/x` in a real repo, with PR 41 open and a thread that follows it. */
async function doneRunWithPr(tag) {
  const { persistPrState } = await import('../src/core/artifacts.mjs');
  const dir = gitDir(tag);
  sh('git branch feat/x', { cwd: dir });
  const src = sh('git rev-parse --abbrev-ref HEAD', { cwd: dir }).toString().trim();
  const { id } = await seedPipeline(dir, { title: 'Add a chart', status: 'done', branch: { source: src, feature: 'feat/x' } });
  persistPrState(id, { url: 'https://github.com/o/r/pull/41', number: 41, state: 'OPEN' });
  const thread = createThread();
  askLinkRun(thread.id, { runId: `run-${id}`, pipelineId: id, cardId: 'card_s5000001' });
  return { dir, id, thread };
}

const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; while (!(await fn())) { if (Date.now() > end) throw new Error('timed out'); await sleep(25); } };

test('s5: /changes posts a changes card with the run\'s PR; foreign verbs 400; Not now declines once', async () => {
  const { id, thread } = await doneRunWithPr('s5-changes');
  const r = await post(`/api/ask/threads/${thread.id}/changes`, { pipelineId: id, text: 'make it blue' });
  assert.equal(r.status, 201, await r.clone().text());
  const card = blocksOf(thread.id).at(-1);
  assert.equal(card.card.type, 'changes');
  assert.equal(card.card.landing.target.pr.number, 41);
  assert.equal(card.card.landing.title, 'Changes to Add a chart · same branch, same PR');
  const url = `/api/ask/threads/${thread.id}/cards/${card.id}`;
  assert.equal((await post(url, { verb: 'ship-one' })).status, 400);
  const nn = await post(url, { verb: 'not-now' });
  assert.equal(nn.status, 200);
  assert.equal((await nn.json()).block.state, 'declined');
  assert.equal((await post(url, { verb: 'not-now' })).status, 409);
});

test('s5: a round starts tag-exempt with its origin\'s bare-key tag (saved before key:value) and carries round 2', async () => {
  const { id, thread } = await doneRunWithPr('s5-round');
  getDb().prepare("INSERT INTO run_tags (pipeline_id, key, value) VALUES (?, 'acme', '')").run(id);
  await post(`/api/ask/threads/${thread.id}/changes`, { pipelineId: id, text: 'make it blue' });
  const card = blocksOf(thread.id).at(-1);
  assert.deepEqual(card.card.run.tags, ['acme']);
  const r = await post(`/api/ask/threads/${thread.id}/cards/${card.id}`, { verb: 'start' });
  assert.equal(r.status, 200, await r.clone().text());
  const block = (await r.json()).block;
  assert.deepEqual([block.state, block.card.result.round, block.card.result.pr], ['applied', 2, 41]);
  const { branch } = await branchThenStop(block.card.result.runId);
  assert.deepEqual(branch.roundOf, { pipelineId: id, round: 2, request: 'make it blue' });
  // The HTTP body cannot claim either: `_cardStart` from a body is not the exemption, `roundOf` from a body is no marker.
  const dir = gitDir('s5-body');
  const bad = await post('/api/run', { prompt: 'x', projectDir: dir, _cardStart: true, tags: ['acme'] });
  assert.equal(bad.status, 400, await bad.clone().text());
  const plain = await post('/api/run', { prompt: 'x', projectDir: dir, roundOf: { pipelineId: id, round: 2, request: 'x' } });
  assert.equal(plain.status, 200, await plain.clone().text());
  const { runId } = await plain.json();
  assert.equal((await branchThenStop(runId)).branch.roundOf, undefined);
});

test('s2: a round started from a run with tags and labels carries both', async () => {
  const { id, thread } = await doneRunWithPr('s2-round');
  getDb().prepare("INSERT INTO run_tags (pipeline_id, key, value) VALUES (?, 'client', 'acme')").run(id);
  editRunLabels(id, ['hotfix']);
  await post(`/api/ask/threads/${thread.id}/changes`, { pipelineId: id, text: 'make it blue' });
  const card = blocksOf(thread.id).at(-1);
  assert.deepEqual([card.card.run.tags, card.card.run.labels], [['client:acme'], ['hotfix']]);
  const r = await post(`/api/ask/threads/${thread.id}/cards/${card.id}`, { verb: 'start' });
  assert.equal(r.status, 200, await r.clone().text());
  const block = (await r.json()).block;
  const { pid } = await branchThenStop(block.card.result.runId);
  assert.deepEqual([readRunTags(pid), readRunLabels(pid)], [['client:acme'], ['hotfix']]);
});

test('propose_changes (askChangesAction) posts the same changes card /reply posted: the run\'s PR, round 2', async () => {
  const { _testing: t } = await import('../ui/server.mjs');
  const { id, thread } = await doneRunWithPr('s5-tool-changes');
  const r = t.askChangesAction({ kind: 'changes', pipelineId: id, request: 'make it blue' }, thread.id);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.block.state, 'proposed');
  assert.equal(r.block.card.type, 'changes');
  assert.equal(r.block.card.landing.title, 'Changes to Add a chart · same branch, same PR');
  assert.equal(r.block.card.landing.target.pr.number, 41);
  assert.equal(r.block.card.landing.start, 'Start round 2');
  assert.equal(t.askChangesAction({ kind: 'changes', pipelineId: 'beef0001', request: 'x' }, thread.id).notice, 'Not applied: this chat does not follow run beef0001');
  assert.equal(listMessages(thread.id).length, 0, 'askChangesAction itself appends nothing: the turn stores the block');
});

test('the turn context follows the chat\'s newest run link: ctx.followed holds its run facts and the header says so (plan 08, 08-8a)', async () => {
  const { _testing: t } = await import('../ui/server.mjs');
  const { buildContextHeader } = await import('../src/core/ask/prompt.mjs');
  const { id, thread } = await doneRunWithPr('s5-followed');
  const ctx = await t.resolveAskContext(thread.id, {});
  assert.equal(Object.hasOwn(ctx, 'shape'), false, 'the old key is gone');
  assert.deepEqual(ctx.followed, { run: { id, title: 'Add a chart', status: 'done', finished: true, pr: { number: 41, state: 'open' }, rounds: 1 } });
  assert.match(buildContextHeader(ctx), new RegExp(`^followed run ${id} "Add a chart" done PR #41 open$`, 'm'));
  assert.equal(Object.hasOwn(await t.resolveAskContext(createThread().id, {}), 'followed'), false, 'a chat that follows no run has no line');
});

// Plan 08, C7 (08-5, D18): features are closed, so every finished run takes Ask for changes as a plain run.
/** Make the run slice 1 of a shipped old Shaper feature, by its rows (the Shaper's own code is not needed). The tables
 *  are an older home's: a fresh one has none since 08-12a. */
function shippedFeatureOf(pid, fid) {
  addV60Shaper(getDb());
  const now = new Date().toISOString();
  getDb().prepare(`INSERT INTO shape_features (id, title, project_dir, origin_pipeline_id, outline, workflow_id, status, ship_mode,
    created_at, updated_at) VALUES (?, 'Charts', '/p', ?, '{"why":"w","slices":[]}', 'wf_shape', 'active', 'one', ?, ?)`).run(fid, pid, now, now);
  getDb().prepare("INSERT INTO shape_feature_slices (feature_id, idx, title, pipeline_id) VALUES (?, 1, 'Part 1', ?)").run(fid, pid);
}

test('a run of a shipped feature gets a plain card: featureId null, no shape in card.run, landing round', async () => {
  const { id, thread } = await doneRunWithPr('s5-shipped-feature');
  shippedFeatureOf(id, 'f_shipped_1');
  const r = await post(`/api/ask/threads/${thread.id}/changes`, { pipelineId: id, text: 'make it blue' });
  assert.equal(r.status, 201, await r.clone().text());
  const card = blocksOf(thread.id).at(-1).card;
  assert.equal(card.type, 'changes');
  assert.equal(card.featureId, null);
  assert.equal(card.pipelineId, id);
  assert.equal(card.run.shape, undefined);
  assert.equal(card.landing.kind, 'round');
  assert.equal(card.landing.title, 'Changes to Add a chart · same branch, same PR');
});

test('a body with only featureId answers 409', async () => {
  const { id, thread } = await doneRunWithPr('s5-feature-only');
  shippedFeatureOf(id, 'f_shipped_2');
  const r = await post(`/api/ask/threads/${thread.id}/changes`, { featureId: 'f_shipped_2', text: 'make it blue' });
  assert.equal(r.status, 409);
  assert.deepEqual(await r.json(), { error: 'this run has no single branch to change' });
  assert.equal(blocksOf(thread.id).length, 0);
});

test('s5: a Watch PR fix run started through prWatcherDeps is stored as round 2 of the PR\'s run; no block in its thread', async () => {
  const { _testing: testing } = await import('../ui/server.mjs');
  const { id, dir, thread } = await doneRunWithPr('s5-fix');
  const before = blocksOf(thread.id).length;
  const runId = `fix-${id}`;
  const r = await testing.prWatcherDeps.startRun({ prompt: 'fix it', projectDir: dir, mock: true, featureBranch: 'feat/x', syncBeforeStart: false },
    { startedBy: 'pr-watch', runId, roundOf: { pipelineId: id, request: 'fix failing checks', kinds: ['checks'] } });   // no pr_watch_runs reservation here
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { pid, branch } = await branchThenStop(runId);
  assert.deepEqual(branch.roundOf, { pipelineId: id, round: 2, request: 'fix failing checks', by: 'watch', kinds: ['checks'] });
  const got = await (await fetch(`${base}/api/ask/runs/${id}`)).json();
  assert.deepEqual(got.extras.rounds.map((x) => [x.round, x.pipelineId, x.by]), [[2, pid, 'watch']]);
  assert.equal(blocksOf(thread.id).length, before);
});

// ── Guardrails of card-started runs: inherited from the run they change; a Chat card never lands on Permissive by default ──
const { prepare: dbPrepare, GUARDRAILS_DEFAULT_META_KEY } = await import('../src/core/db.mjs');
/** Run `fn` on an install whose default set is Permissive (a pre-v81 install). */
async function onPermissiveDefault(fn) {
  dbPrepare('INSERT OR REPLACE INTO store_meta (key, kind, data) VALUES (?, ?, ?)').run(GUARDRAILS_DEFAULT_META_KEY, 'setting', JSON.stringify('permissive'));
  try { return await fn(); } finally { dbPrepare('DELETE FROM store_meta WHERE key = ?').run(GUARDRAILS_DEFAULT_META_KEY); }
}
const setGuardrails = (pid, id) => getDb().prepare('UPDATE pipelines SET guardrails_id = ? WHERE id = ?').run(id, pid);
/** The set the started run's orchestrator holds, and the note it got about a refused Permissive default; then stop it. */
async function startedGuardrails(runId) {
  const e = runs.get(runId);
  const got = { id: e.orch.guardrailsId, note: e.orch._guardrailsNote || null };
  await branchThenStop(runId);
  return got;
}
const startCard = async (threadId, cardId, body) => {
  const r = await post(`/api/ask/threads/${threadId}/cards/${cardId}`, body);
  assert.equal(r.status, 200, await r.clone().text());
  return (await r.json()).block.card.result.runId;
};

test('guardrails: on a Permissive-default install a round inherits Normal from the Normal run it changes', async () => {
  await onPermissiveDefault(async () => {
    const { id, thread } = await doneRunWithPr('gr-round');
    setGuardrails(id, 'normal');
    await post(`/api/ask/threads/${thread.id}/changes`, { pipelineId: id, text: 'make it blue' });
    const card = blocksOf(thread.id).at(-1);
    assert.equal(card.card.run.guardrailsId, 'normal');
    assert.deepEqual(await startedGuardrails(await startCard(thread.id, card.id, { verb: 'start' })), { id: 'normal', note: null });
  });
});

test('guardrails: a follow-up from a Changes card (merged PR) inherits the changed run\'s set', async () => {
  const { persistPrState } = await import('../src/core/artifacts.mjs');
  await onPermissiveDefault(async () => {
    const { id, thread } = await doneRunWithPr('gr-follow');
    persistPrState(id, { url: 'https://github.com/o/r/pull/41', number: 41, state: 'MERGED' });
    setGuardrails(id, 'secure');
    await post(`/api/ask/threads/${thread.id}/changes`, { pipelineId: id, text: 'add a legend' });
    const card = blocksOf(thread.id).at(-1);
    assert.equal(card.card.landing.kind, 'follow-up');
    assert.deepEqual(await startedGuardrails(await startCard(thread.id, card.id, { verb: 'start' })), { id: 'secure', note: null });
  });
});

test('guardrails: a Changes round from a run with no stored set lands on Normal, not the Permissive default, and says so', async () => {
  await onPermissiveDefault(async () => {
    const { id, thread } = await doneRunWithPr('gr-legacy');
    await post(`/api/ask/threads/${thread.id}/changes`, { pipelineId: id, text: 'make it blue' });
    const card = blocksOf(thread.id).at(-1);
    assert.equal(Object.hasOwn(card.card.run, 'guardrailsId'), false);
    const runId = await startCard(thread.id, card.id, { verb: 'start' });
    const e = runs.get(runId);
    await waitFor(() => e.events.some((ev) => ev.type === 'log' && /Guardrails: Normal/.test(ev.text || '')), 60000);
    const pid = await pipelineOfRun(runId);
    const audit = () => getDb().prepare('SELECT text FROM pipeline_events WHERE pipeline_id = ?').all(pid).map((r) => r.text);
    await waitFor(() => audit().some((t) => /Guardrails: Normal, not Permissive/.test(t)), 60000);
    const got = await startedGuardrails(runId);
    assert.equal(got.id, 'normal');
    assert.match(got.note, /Guardrails: Normal, not Permissive: the install default is Permissive/);
  });
});

test('guardrails: a Changes round from a run stored on Permissive starts on Normal and says why', async () => {
  const { id, thread } = await doneRunWithPr('gr-perm');
  setGuardrails(id, 'permissive');
  await post(`/api/ask/threads/${thread.id}/changes`, { pipelineId: id, text: 'make it blue' });
  const card = blocksOf(thread.id).at(-1);
  assert.equal(card.card.run.guardrailsId, 'permissive');
  const got = await startedGuardrails(await startCard(thread.id, card.id, { verb: 'start' }));
  assert.equal(got.id, 'normal');
  assert.match(got.note, /the run it changes is on Permissive/);
});
