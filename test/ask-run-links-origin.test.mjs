// test/ask-run-links-origin.test.mjs — where a chat's run link came from (plan 06, S20) over WORCA_MOCK, with the setup
// of test/ask-api-cards.test.mjs: a card's Start links with origin `card`, track_run with `track`, and a later track_run
// keeps `card`. attachAskFollower reads the link's origin once and hands every follower event to runFollowerEvent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { WebSocket } from 'ws';

import { useTempHome } from './helpers/temp-home.mjs';
import { setCurrentSourceBranch, useSandboxHome } from './helpers/source-branch-current.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { _resetForTests as closeDbForTests } from '../src/core/db.mjs';
import { createThread, linkRun, listRunLinks } from '../src/core/ask/store.mjs';

useTempHome(after);
useSandboxHome(after);

const origCwd = process.cwd();
let cwdSandbox = null;
let homeDir, srv, base, wsBase, mod, prevHome, projectDir, projectKey;
const JSONH = { 'Content-Type': 'application/json' };
const MODEL = { model: 'claude-opus-5-5', effort: 'high' };

function gitInit(dir) {
  const g = (a) => spawnSync('git', a, { cwd: dir });
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']);
  writeFileSync(join(dir, 'README.md'), '# x\n');
  g(['add', '-A']); g(['commit', '-qm', 'init']);
}

before(async () => {
  cwdSandbox = mkdtempSync(join(tmpdir(), 'worca-cc-linkorigin-cwd-'));
  gitInit(cwdSandbox);
  process.chdir(cwdSandbox);
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-linkorigin-'));
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  mod = await import('../ui/server.mjs');
  await (await import('../src/core/settings.mjs')).setChatPrefs({ replyToRuns: false, runStart: 'ask' });   // no flag gates the chat's reply to a card's run: off in this HOME; these cards wait for Start (chat flow C5)
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  wsBase = `ws://127.0.0.1:${srv.address().port}/ws`;
  projectDir = mkdtempSync(join(tmpdir(), 'worca-cc-linkorigin-proj-'));
  gitInit(projectDir);
  const { addProject, listProjects } = await import('../src/core/projects.mjs');
  await addProject({ name: 'demo', path: projectDir });
  await setCurrentSourceBranch(projectDir);   // the card names no branch
  projectKey = (await listProjects()).find((p) => p.path === projectDir).key;
});

after(async () => {
  for (const [, job] of mod._testing.askJobs) { try { job.turn?.stop?.(); } catch { /* reap */ } }
  await stopAndSettle(mod.runs).catch(() => {});
  mod.runs.clear();
  if (srv) {
    await Promise.race([
      new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  delete process.env.WORCA_MOCK;
  process.chdir(origCwd);
  closeDbForTests();
  const reap = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
  if (cwdSandbox) await reap(cwdSandbox);
  await reap(homeDir);
  await reap(projectDir);
});

const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(body) });
const WAIT_FOR_MS = process.platform === 'win32' ? 60000 : 10000;
function waitFor(pred, timeoutMs = WAIT_FOR_MS) {
  return new Promise((res, rej) => {
    const t0 = Date.now();
    (function tick() {
      const v = pred();
      if (v) return res(v);
      if (Date.now() - t0 > timeoutMs) return rej(new Error('waitFor timed out'));
      setTimeout(tick, 15);
    })();
  });
}

/** One mock turn that proposes a run card for the project; returns the thread and the proposed card block. */
async function proposeCard() {
  const thread = (await (await post('/api/ask/threads', {})).json()).thread;
  const ws = new WebSocket(`${wsBase}?threadId=${thread.id}`, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
  const msgs = [];
  ws.on('message', (d) => { try { msgs.push(JSON.parse(String(d))); } catch { /* ignore */ } });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const r = await post(`/api/ask/threads/${thread.id}/messages`, { text: 'propose a run for this project', ...MODEL, context: { projectKey } });
  assert.equal(r.status, 202);
  await waitFor(() => msgs.some((m) => m.threadId === thread.id && m.type === 'ask-done'));
  ws.close();
  const frame = msgs.find((m) => m.threadId === thread.id && m.type === 'ask-card');
  assert.ok(frame, 'the mock propose scenario produced a card');
  return { thread, card: frame.block };
}

test("a card's Start links with origin card; track_run links with track; a later track_run keeps card", async () => {
  const { thread, card } = await proposeCard();
  const start = await post('/api/run', {
    projectDir, prompt: card.card.brief, workflowId: card.card.workflowId,
    guardrailsId: card.card.guardrailsId, title: card.card.title,
    askThreadId: thread.id, askCardId: card.id,
  });
  assert.equal(start.status, 200);
  const { runId } = await start.json();
  try {
    const [link] = listRunLinks(thread.id);
    assert.equal(link.runId, runId);
    assert.equal(link.origin, 'card', 'the card\'s Start says where the link came from');

    // track_run on the same (live) run: the link row is patched, never re-made, so it keeps `card`.
    await waitFor(() => mod.runs.get(runId)?.pipelineId);
    const again = mod._testing.askTrackRun(thread.id, { id: runId }, null);
    assert.equal(again.ok, true);
    assert.deepEqual(listRunLinks(thread.id).map((l) => [l.runId, l.origin]), [[runId, 'card']]);

    // track_run on another run makes a `track` link.
    const { id: oldId } = await seedPipeline(projectDir, { title: 'Old run', status: 'done', steps: [] });
    assert.equal(mod._testing.askTrackRun(thread.id, { id: oldId }, null).ok, true);
    assert.equal(listRunLinks(thread.id).find((l) => l.runId === oldId).origin, 'track');
  } finally {
    await stopAndSettle(mod.runs, (e) => e.id === runId);
  }
});

test('attachAskFollower reads the link\'s origin and hands each event to runFollowerEvent with it', async () => {
  const runEvents = await import('../ui/routes/chat/run-events.mjs');
  const seen = [];
  runEvents._testing.seen = (link, event) => seen.push({ link, event });
  const mkOrch = () => { const o = new EventEmitter(); o.state = {}; o.getState = () => ({ ...o.state }); return o; };
  try {
    const t = createThread();
    linkRun(t.id, { runId: 'uuid-CARD', cardId: 'card_00000001', origin: 'card' });
    const orch = mkOrch();
    mod._testing.attachAskFollower(orch, { threadId: t.id, runId: 'uuid-CARD', cardId: 'card_00000001' });
    const question = { id: 'q1', kind: 'clarify', questions: [{ id: 'a', question: 'Which?' }] };
    orch.emit('question', question);
    orch.state = { lastAction: { kind: 'stop', by: 'ada' } };
    orch.emit('done', { status: 'stopped' });
    const link = { threadId: t.id, runId: 'uuid-CARD', cardId: 'card_00000001', origin: 'card' };
    assert.deepEqual(seen, [
      { link, event: { kind: 'asked', question } },
      { link, event: { kind: 'ended', status: 'stopped', by: 'person' } },
    ]);

    // A follower whose link row is missing (or old, NULL) reads `track`; the origin is read once, at attach.
    seen.length = 0;
    const t2 = createThread();
    const orch2 = mkOrch();
    mod._testing.attachAskFollower(orch2, { threadId: t2.id, runId: 'uuid-NOLINK', cardId: null });
    linkRun(t2.id, { runId: 'uuid-NOLINK', origin: 'card' });
    orch2.emit('done', { status: 'done' });
    assert.deepEqual(seen, [{ link: { threadId: t2.id, runId: 'uuid-NOLINK', cardId: null, origin: 'track' }, event: { kind: 'ended', status: 'done', by: 'worca' } }]);
  } finally {
    runEvents._testing.seen = null;
  }
});
