// test/ui-pause-resume.test.mjs — pause/resume UI affordances (jsdom).
// Harness mirrors the boot() of test/ui-subagent-state.test.mjs: boot index.html,
// stub WebSocket/fetch, import app.js with a cache-buster, reach internals via
// window.__np. Adds a fetchCalls recorder + an /api/resume stub, and can drive
// the History DETAIL screen — Resume lives there now, not on the list card.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { checkRows } from './helpers/rows.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';

// Release each booted window after its test (see test/helpers/jsdom-release.mjs).
const trackDom = useDomRelease(afterEach);

const appPath = fileURLToPath(new URL('../ui/public/app.js', import.meta.url));
const PROJECT = '/tmp/proj';

async function bootLive({ fetchHandler } = {}) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/' }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  const wsBox = { ws: null };
  window.WebSocket = class {
    constructor() { this.readyState = 1; this._listeners = {}; wsBox.ws = this; }
    send() {} close() {}
    addEventListener(t, fn) { (this._listeners[t] ||= []).push(fn); }
  };
  const fetchCalls = [];
  window.fetch = (url, opts) => {
    fetchCalls.push({ url: String(url), opts });
    if (fetchHandler) { const r = fetchHandler(String(url), opts || {}); if (r) return r; }
    if (String(url).includes('/api/resume')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, runId: 'r-new', pipelineId: 'p1' }) });
    }
    if (String(url).includes('/api/projects')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ projects: [{ name: 'proj', path: PROJECT, exists: true }] }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ config: { steps: {}, customModels: [] }, models: [], efforts: [] }) });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  globalThis.window = window; globalThis.document = window.document;
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await new Promise((r) => setTimeout(r, 0));
  const showHistory = () => { window.location.hash = 'history'; window.dispatchEvent(new window.Event('hashchange')); };
  // The card no longer expands — open the run's DETAIL screen (#history/<key>/<id>).
  const showDetail = (key, id) => { window.location.hash = `history/${key}/${id}`; window.dispatchEvent(new window.Event('hashchange')); };
  const settle = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
  // One server frame, as the socket delivers it.
  const dispatch = (msg) => (wsBox.ws._listeners.message || []).forEach((fn) => fn({ data: JSON.stringify(msg) }));
  return { window, fetchCalls, showHistory, showDetail, settle, dispatch };
}

// MOST-SPECIFIC FIRST: the keyed detail URL has the list URL as a prefix.
const historyArms = (row) => (url) => {
  if (url.endsWith(`/api/history/k/${row.id}`)) {
    return Promise.resolve({ ok: true, status: 200,
      json: async () => ({ state: { id: row.id, title: row.title, status: row.status, steps: [] } }) });
  }
  if (url.endsWith('/api/history')) {
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ pipelines: [row], live: [] }) });
  }
  return null;
};

test('paused and pausing land in the amber paused family (histStatusMeta and statusPill, ahead of the question state)', async () => {
  const { window } = await bootLive();
  const { histStatusMeta, statusPill } = window.__np;
  await checkRows([
    { name: 'histStatusMeta: paused and pausing both land in the amber paused family', run: async () => {
      assert.deepEqual(histStatusMeta({ status: 'paused' }), { family: 'paused', word: 'Paused' });
      assert.deepEqual(histStatusMeta({ status: 'pausing' }), { family: 'paused', word: 'Pausing…' });
    } },
    { name: 'statusPill: pausing/paused map to amber, ahead of the question state', run: async () => {
      assert.deepEqual(statusPill({ status: 'pausing', pendingQuestion: null }), { family: 'amber', text: 'Pausing…' });
      assert.deepEqual(statusPill({ status: 'paused', pendingQuestion: null }), { family: 'amber', text: 'Paused' });
    } },
  ]);
});

test('E2/2.3: a done run that was forced past open issues, or never reached End, says so in its status', async () => {
  const { window } = await bootLive();
  const { histStatusMeta, statusPill } = window.__np;
  assert.deepEqual(statusPill({ status: 'done', openIssues: [{ nodeId: 'n_review', count: 2 }], endReached: true }),
    { family: 'amber', text: 'Done · 2 open issues' });
  assert.deepEqual(statusPill({ status: 'done', endReached: false }), { family: 'amber', text: 'Done · End not reached' });
  assert.deepEqual(statusPill({ status: 'done', endReached: true }), { family: 'green', text: 'Done' });
  assert.deepEqual(statusPill({ status: 'paused', pauseReason: 'time_limit' }), { family: 'amber', text: 'Paused · time limit' });
  assert.equal(histStatusMeta({ status: 'done', openIssueCount: 1 }).word, 'Done · 1 open issue');
  assert.equal(histStatusMeta({ status: 'done' }).word, 'Done');
});

test('a paused run shows a wired Resume button on its detail screen', async () => {
  const row = { id: 'p1', title: 't', status: 'paused', projectKey: 'k' };
  const ctx = await bootLive({ fetchHandler: historyArms(row) });
  ctx.showHistory();
  await ctx.settle();
  ctx.showDetail('k', 'p1');
  await ctx.settle();
  const btn = ctx.window.document.querySelector('#hist-detail .hd-resume');
  assert.ok(btn, 'resume button present');
  assert.equal(btn.hidden, false, 'visible on paused records');
  btn.click();
  await ctx.settle(5);
  const call = ctx.fetchCalls.find((c) => c.url.includes('/api/resume'));
  assert.ok(call, 'click posts /api/resume');
  assert.deepEqual(JSON.parse(call.opts.body), { pipelineId: 'p1', baseCheck: true });
});

test('a done run hides the Resume button on its detail screen', async () => {
  const row = { id: 'p2', title: 't', status: 'done', projectKey: 'k' };
  const ctx = await bootLive({ fetchHandler: historyArms(row) });
  ctx.showHistory();
  await ctx.settle();
  ctx.showDetail('k', 'p2');
  await ctx.settle();
  assert.equal(ctx.window.document.querySelector('#hist-detail .hd-resume').hidden, true);
});

// A deferred fetch answer: the test decides when the server "replies".
function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

test('Pause shows Pausing… at the click, before the server answers, and a stale running frame does not undo it', async () => {
  const reply = deferred();
  const { window } = await bootLive({ fetchHandler: (url) => (url.includes('/api/pause') ? reply.promise : null) });
  const np = window.__np;
  const r = np.upsertRun({ runId: 'r1', pipelineId: 'p1', title: 't', projectDir: PROJECT, status: 'running' });
  await checkRows([
    { name: 'the click flips the run to pausing at once', run: async () => {
      const done = np.pauseRun('r1', null);
      assert.equal(r.status, 'pausing');
      assert.deepEqual(np.statusPill(r), { family: 'amber', text: 'Pausing…' });
      assert.equal(np.runDotClass(r), 'grey-pulse');
      // A frame the server sent before it took the pause still says running.
      np.onState(r, { status: 'running' });
      assert.equal(r.status, 'pausing', 'a stale running frame keeps Pausing…');
      reply.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
      assert.equal(await done, null);
      np.onState(r, { status: 'pausing' });
      np.onState(r, { status: 'paused' });
      assert.equal(r.status, 'paused', 'the server status takes over');
      assert.equal(r.pausePending, false);
    } },
  ]);
});

test('a taken Pause whose pausing status never arrives stops holding running back after PAUSE_HOLD_MS', async () => {
  const { window } = await bootLive({ fetchHandler: (url) => (url.includes('/api/pause')
    ? Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) }) : null) });
  const np = window.__np;
  const r = np.upsertRun({ runId: 'r1', pipelineId: 'p1', title: 't', projectDir: PROJECT, status: 'running' });
  const held = [];
  const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => (ms === 30000 ? held.push(fn) : origSetTimeout(fn, ms, ...a));
  try {
    await checkRows([
      { name: 'a running status inside the hold keeps Pausing…; one after it applies', run: async () => {
        assert.equal(await np.pauseRun('r1', null), null);
        np.onState(r, { status: 'running' });
        assert.equal(r.status, 'pausing', 'inside the hold a running status is a stale one');
        assert.equal(held.length, 1, 'one hold timer');
        held[0]();
        np.onState(r, { status: 'running' });
        assert.equal(r.status, 'running', 'the run did not take the pause: it reads Running again');
      } },
      { name: 'an old hold never ends a newer Pause\'s hold', run: async () => {
        held.length = 0;
        assert.equal(await np.pauseRun('r1', null), null);
        const old = held[0];
        np.onState(r, { status: 'pausing' });
        np.onState(r, { status: 'running' });
        assert.equal(await np.pauseRun('r1', null), null);
        old();
        np.onState(r, { status: 'running' });
        assert.equal(r.status, 'pausing', 'the second Pause is still held');
      } },
    ]);
  } finally { globalThis.setTimeout = origSetTimeout; }
});

test('History detail header pip: the tab\'s run unless the saved row ended a run the tab still holds parked', async () => {
  const { window } = await bootLive();
  const { hdShownStatus } = window.__np;
  await checkRows([
    { name: 'no run in this tab: the saved row', run: () => assert.deepEqual(hdShownStatus(null, 'done'), { status: 'done' }) },
    { name: 'a live run beats a lagging row', run: () => assert.deepEqual(hdShownStatus({ status: 'running' }, 'paused'), { status: 'running' }) },
    { name: 'a run that parked in this tab beats a row still reading running', run: () => assert.deepEqual(hdShownStatus({ status: 'paused' }, 'running'), { status: 'paused' }) },
    { name: 'stopped from another tab or the CLI: the row', run: () => assert.deepEqual(hdShownStatus({ status: 'paused' }, 'stopped'), { status: 'stopped' }) },
    { name: 'an interrupted copy the row says is done: the row', run: () => assert.deepEqual(hdShownStatus({ status: 'interrupted' }, 'done'), { status: 'done' }) },
    { name: 'a Resume in flight: Resuming…', run: () => assert.deepEqual(hdShownStatus({ status: 'paused', resumePending: true }, 'stopped'), { status: 'paused', resumePending: true }) },
  ]);
});

test('a refused Pause puts the run back to running', async () => {
  const { window } = await bootLive({ fetchHandler: (url) => (url.includes('/api/pause')
    ? Promise.resolve({ ok: false, status: 400, json: async () => ({ error: 'cannot pause' }) }) : null) });
  const np = window.__np;
  const r = np.upsertRun({ runId: 'r1', pipelineId: 'p1', title: 't', projectDir: PROJECT, status: 'running' });
  await checkRows([
    { name: 'the refusal reverts pausing to running, and later frames apply again', run: async () => {
      assert.equal(await np.pauseRun('r1', null), 'cannot pause');
      assert.equal(r.status, 'running');
      assert.equal(r.pausePending, false);
      np.onState(r, { status: 'running' });
      assert.equal(r.status, 'running');
    } },
  ]);
});

test('Resume shows Resuming… on the parked run until the server answers', async () => {
  const reply = deferred();
  const { window } = await bootLive({ fetchHandler: (url) => (url.includes('/api/resume') ? reply.promise : null) });
  const np = window.__np;
  const r = np.upsertRun({ runId: 'r1', pipelineId: 'p1', title: 't', projectDir: PROJECT, status: 'paused' });
  await checkRows([
    { name: 'the click shows Resuming… while the request is in flight', run: async () => {
      const done = np.resumeRunFromCard('r1', null, { navigate: false });
      assert.equal(r.resumePending, true);
      assert.deepEqual(np.statusPill(r), { family: 'amber', text: 'Resuming…' });
      assert.equal(np.runDotClass(r), 'grey-pulse');
      assert.equal(np.askRunStore.byPipeline('p1').resumePending, true, 'the chat card reads it too');
      reply.resolve({ ok: true, status: 200, json: async () => ({ ok: true, runId: 'r-new', pipelineId: 'p1' }) });
      await done;
      assert.equal(np.getRun('r1'), undefined, 'the paused copy is dropped');
      assert.equal(np.getRun('r-new').status, 'starting');
    } },
  ]);
});

test('a refused Resume puts the run back to Paused', async () => {
  const { window } = await bootLive({ fetchHandler: (url) => (url.includes('/api/resume')
    ? Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'boom' }) }) : null) });
  const np = window.__np;
  const r = np.upsertRun({ runId: 'r1', pipelineId: 'p1', title: 't', projectDir: PROJECT, status: 'paused' });
  await checkRows([
    { name: 'the failure clears Resuming…', run: async () => {
      await np.resumeRunFromCard('r1', null, { navigate: false });
      assert.equal(r.resumePending, false);
      assert.deepEqual(np.statusPill(r), { family: 'amber', text: 'Paused' });
    } },
  ]);
});

test('the History / chat resume path (resumePipeline) shows Resuming… on an interrupted copy and clears it on failure', async () => {
  const replyHold = deferred();
  const { window } = await bootLive({ fetchHandler: (url) => (url.includes('/api/resume') ? replyHold.promise : null) });
  const np = window.__np;
  const r = np.upsertRun({ runId: 'r1', pipelineId: 'p1', title: 't', projectDir: PROJECT, status: 'interrupted' });
  await checkRows([
    { name: 'an interrupted copy reads Resuming… while the request runs, Interrupted again after a failure', run: async () => {
      // An interrupted copy is not "paused": the chat card resumes it through resumePipeline.
      const done = np.chatRunControls.resume({ pipelineId: 'p1', runId: 'r1' });
      await new Promise((res) => setTimeout(res, 0));
      assert.equal(r.resumePending, true);
      assert.deepEqual(np.statusPill(r), { family: 'amber', text: 'Resuming…' });
      replyHold.resolve({ ok: false, status: 500, json: async () => ({ error: 'boom' }) });
      await done;
      assert.equal(r.resumePending, false);
      assert.deepEqual(np.statusPill(r), { family: 'amber', text: 'Interrupted' });
    } },
  ]);
});

test('#1090: the start reply\'s late starting does not undo a running the socket already delivered', async () => {
  const { window } = await bootLive();
  const np = window.__np;
  // The server broadcasts the new run's frames before it answers POST /api/run (measured ~0.1 ms apart).
  const r = np.upsertRun({ runId: 'r1', pipelineId: 'p1', title: 't', projectDir: PROJECT, status: 'starting' });
  np.onState(r, { status: 'running' });
  // Then the reply lands and beginRun records the run as it knew it at the click.
  np.upsertRun({ runId: 'r1', title: 't', projectDir: PROJECT, status: 'starting', local: true });
  assert.equal(r.status, 'running', 'the Runs row keeps the status the server sent');
  // A run the page meets first through its own start still begins as Starting.
  const fresh = np.upsertRun({ runId: 'r2', title: 'u', projectDir: PROJECT, status: 'starting', local: true });
  assert.equal(fresh.status, 'starting');
});

// ── The paused run's Resume, saved and live (plan 08, 08-7b: the Shaper's held resumes, its "Resume after run N" and its
// turn words left with the old Shaper; these are the rows of today's words that stay) ───────────────────────────────
const answer = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
/** Boot with run 6 paused. `box.resume`, when set, answers POST /api/resume. */
async function bootSix() {
  const box = { resume: null };
  const history = historyArms({ id: 'p6', title: 't', status: 'paused', projectKey: 'k' });
  const ctx = await bootLive({ fetchHandler: (url) => (url.includes('/api/resume') && box.resume ? box.resume : history(url)) });
  return { ...ctx, box };
}
/** Open run 6's saved page → its Resume button and what it reads. */
async function savedSix(ctx) {
  ctx.showHistory();
  await ctx.settle();
  ctx.showDetail('k', 'p6');
  await ctx.settle(8);
  const btn = ctx.window.document.querySelector('#hist-detail .hd-resume');
  assert.ok(btn && !btn.hidden, 'the saved paused run offers Resume');
  return { btn, label: () => btn.textContent.trim() };
}
/** Open run 6's live page, its run in this tab with `status` → the .rd-pause button and what it reads. */
async function liveSix(ctx, status = 'paused') {
  ctx.window.__np.upsertRun({ runId: 'r6', pipelineId: 'p6', title: 't', projectDir: PROJECT, status });
  ctx.window.location.hash = 'running/r6';
  ctx.window.dispatchEvent(new ctx.window.Event('hashchange'));
  await ctx.settle(8);
  const btn = ctx.window.document.querySelector('#run-detail .rd-pause');
  assert.ok(btn, 'the live run page has its Pause/Resume button');
  return { btn, label: () => btn.textContent.trim() };
}
const MENU = { saved: '#hist-detail .hd-resume-menu .resume-on-saved small', live: '#run-detail .rd-resume-menu .resume-on-saved small' };
const SIX_PAGES = [['saved', savedSix], ['live', liveSix]];

test('a paused run\'s Resume reads "Resume" on the saved and the live page, and More ways to resume "Where it left off"', async () => {
  for (const [page, open] of SIX_PAGES) {
    const ctx = await bootSix();
    const { label } = await open(ctx);
    assert.equal(label(), 'Resume', page);
    assert.equal(ctx.window.document.querySelector(MENU[page]).textContent, 'Where it left off', page);
  }
});

/** The toasts on screen, as {tone, title, detail, action}. */
const toasts = (ctx) => [...ctx.window.document.querySelectorAll('#toasts .toast')].map((t) => ({
  tone: ['info', 'ok', 'warn', 'err'].find((c) => t.classList.contains(c)),
  title: t.querySelector('.tt')?.textContent ?? '', detail: t.querySelector('.td')?.textContent ?? '',
  action: t.querySelector('.toast-act')?.textContent ?? null,
}));

test('a press refused on cost keeps today\'s toast, with Retry, on the saved and the live page', async () => {
  for (const [page, open] of SIX_PAGES) {
    const ctx = await bootSix();
    const { btn } = await open(ctx);
    ctx.box.resume = Promise.resolve(answer({ error: 'total cost limit reached', budget: { blocked: true } }, 403));
    btn.click();
    await ctx.settle(8);
    assert.equal(ctx.fetchCalls.filter((c) => c.url.includes('/api/resume')).length, 1, 'one press, one POST');
    assert.deepEqual(toasts(ctx), [{ tone: 'err', title: 'Could not resume the run', detail: 'total cost limit reached', action: 'Retry' }], page);
  }
});

test('project page Runs card: a running run counts once, as running now, never also as paused', async () => {
  const { window } = await bootLive();
  const { projectRunsLine } = window.__np;
  // The history row of a run that is going now (status running / starting, or flagged live) is the same run the
  // live count names: it must not also read "1 paused".
  assert.equal(projectRunsLine([{ status: 'running' }], 1), '1 running now');
  assert.equal(projectRunsLine([{ status: 'starting' }], 1), '1 running now');
  assert.equal(projectRunsLine([{ status: 'paused', live: true }], 0), '1 paused');
  assert.equal(projectRunsLine([{ status: 'done' }, { status: 'running' }, { status: 'paused' }], 1), '1 done · 1 paused · 1 running now');
  assert.equal(projectRunsLine([{ status: 'failed' }, { status: 'aborted' }], 0), '1 stopped · 1 error');
});
