// test/api-chat-thread-cards-run-link.test.mjs — a run started from a Changes card (round or follow-up) is linked to the
// chat thread and gets its `progress` run line, like track_run's. Boot = test/api-run-changes.test.mjs's mock recipe.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { createThread, linkRun as askLinkRun, listMessages, listRunLinks } from '../src/core/ask/store.mjs';

useTempHome(after);
useSandboxHome(after);

let srv, base, runs;
const JSONH = { 'Content-Type': 'application/json' };
const post = (p, b) => fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(b) });
const savedMock = process.env.WORCA_MOCK;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  process.env.WORCA_MOCK = '1';
  const mod = await import('../ui/server.mjs');
  ({ runs } = mod);
  await (await import('../src/core/settings.mjs')).setChatPrefs({ replyToRuns: false });
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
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
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; while (!(await fn())) { if (Date.now() > end) throw new Error('timed out'); await sleep(25); } };
async function stopRun(runId) {
  const e = runs.get(runId);
  if (e && !settled.has(String(e.status || ''))) await post('/api/stop', { runId });
  await untilSettled(runId);
}
/** A finished plain run on `feat/x` with a PR (open, or merged) and a thread that follows it. */
async function doneRunWithPr(tag, state = 'OPEN') {
  const { persistPrState } = await import('../src/core/artifacts.mjs');
  const dir = gitDir(tag);
  sh('git branch feat/x', { cwd: dir });
  const src = sh('git rev-parse --abbrev-ref HEAD', { cwd: dir }).toString().trim();
  const { id } = await seedPipeline(dir, { title: 'Add a chart', status: 'done', branch: { source: src, feature: 'feat/x' } });
  persistPrState(id, { url: 'https://github.com/o/r/pull/41', number: 41, state });
  const thread = createThread();
  askLinkRun(thread.id, { runId: `run-${id}`, pipelineId: id, cardId: 'card_s5000001' });
  return { id, thread };
}
async function changesCard(id, thread) {
  const r = await post(`/api/ask/threads/${thread.id}/changes`, { pipelineId: id, text: 'add a legend' });
  assert.equal(r.status, 201, await r.clone().text());
  return blocksOf(thread.id).at(-1);
}
async function startAndAssertLinked(kind, state, tag) {
  const { id, thread } = await doneRunWithPr(tag, state);
  const card = await changesCard(id, thread);
  assert.equal(card.card.landing.kind, kind);
  const r = await post(`/api/ask/threads/${thread.id}/cards/${card.id}`, { verb: 'start' });
  assert.equal(r.status, 200, await r.clone().text());
  const block = (await r.json()).block;
  assert.equal(block.state, 'applied');
  const R = block.card.result.runId;
  const links = listRunLinks(thread.id).filter((l) => l.runId === R);
  assert.equal(links.length, 1);
  assert.equal(links[0].origin, 'card');
  const progress = blocksOf(thread.id).filter((b) => b.card.type === 'progress' && b.card.runId === R);
  assert.equal(progress.length, 1);
  assert.equal(progress[0].state, 'tracked');
  assert.equal(progress[0].id, links[0].cardId);
  assert.ok(progress[0].card.title);
  assert.deepEqual(progress[0].card.changes, { cardId: card.id, kind }, 'the line names the Changes card that started it');
  assert.ok(progress[0].card.projectKey);
  await waitFor(() => listRunLinks(thread.id).find((l) => l.runId === R)?.pipelineId);
  assert.equal(listRunLinks(thread.id).find((l) => l.runId === R).pipelineId, await pipelineOfRun(R));
  await stopRun(R);
}

test('Start follow-up on a Changes card links the run to the chat and posts its run line', async () => {
  await startAndAssertLinked('follow-up', 'MERGED', 'cl-follow');
});

test('Start round on a Changes card links the round to the chat and posts its run line', async () => {
  await startAndAssertLinked('round', 'OPEN', 'cl-round');
});

test('Not now on a Changes card links nothing', async () => {
  const { id, thread } = await doneRunWithPr('cl-notnow');
  const card = await changesCard(id, thread);
  const before = [listRunLinks(thread.id).length, blocksOf(thread.id).length];
  const r = await post(`/api/ask/threads/${thread.id}/cards/${card.id}`, { verb: 'not-now' });
  assert.equal(r.status, 200);
  assert.deepEqual([listRunLinks(thread.id).length, blocksOf(thread.id).filter((b) => b.card.type !== 'changes').length],
    [before[0], before[1] - 1]);
  assert.equal(blocksOf(thread.id).filter((b) => b.card.type === 'progress').length, 0);
});

test('a second Start on an applied Changes card answers 409 and links nothing more', async () => {
  const { id, thread } = await doneRunWithPr('cl-twice');
  const card = await changesCard(id, thread);
  const url = `/api/ask/threads/${thread.id}/cards/${card.id}`;
  const first = await post(url, { verb: 'start' });
  assert.equal(first.status, 200, await first.clone().text());
  const R = (await first.json()).block.card.result.runId;
  const counts = () => [listRunLinks(thread.id).length, blocksOf(thread.id).length];
  const c1 = counts();
  assert.equal((await post(url, { verb: 'start' })).status, 409);
  assert.deepEqual(counts(), c1);
  await stopRun(R);
});
