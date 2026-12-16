// test/ask-panel-progress.test.mjs — a run's line inside the panel (chat flow plan C18): the panel's own drawer of a
// progress block (no builder registered) paints a started proposal or a tracked run from the run store or the server,
// keeps its element across a rebuild, follows the chat's run links (a resume moves the live id), reads once per chat
// load, keeps its last words (D24), routes View run, and takes the panel's one-second tick only while shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import { makePanel } from './helpers/ask-panel-harness.mjs';
import { RUN_REREAD_MS } from '../ui/public/chat/run-source.mjs';
import { snapshotFromState } from '../ui/public/ask-run-card.mjs';
import { registerChatRunLine } from '../ui/public/chat/run-line-row.mjs';
import { _resetChatExtensions } from '../ui/public/chat/extensions.mjs';

const TID = 'ask_00000001', MID = 'askm_00000001', CARD_ID = 'card_00000001';
const PROJECT_CARD = { target: 'project', projectKey: 'proj-00000001', projectName: 'proj', projectDir: '/repos/proj', workspaceId: null, workspaceName: null, members: null,
  workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal', brief: 'Fix the login bug', title: 'Fix login', sourceBranch: '', featureBranch: 'worca/fix-login', sourceBranchByKey: null, note: '', attachments: [] };
const agent = (id, key, color = 'violet') => ({ id, kind: 'agent', key, x: 0, y: 0, label: key[0].toUpperCase() + key.slice(1), color,
  ports: { inputs: [{ id: 'task', type: 'md', loop: false }], outputs: [{ id: 'out', type: 'md', when: 'always' }], await: true } });
const MANIFEST = { version: 2, template: { id: 'wf_t', name: 'T' }, graph: { nodes: [agent('n_plan', 'planner'), agent('n_impl', 'implementer', 'green'),
  { id: 'n_end', kind: 'end', key: null, x: 0, y: 0, label: 'End', color: '', ports: { inputs: [{ id: 'result', type: 'any' }], outputs: [], await: false } }],
  wires: [{ id: 'w1', from: { node: 'n_plan', port: 'out' }, to: { node: 'n_impl', port: 'task' }, loop: false }, { id: 'w2', from: { node: 'n_impl', port: 'out' }, to: { node: 'n_end', port: 'result' }, loop: false }] }, bookends: { preflight: true, done: true } };
const live = (over = {}) => ({ source: 'live', runId: 'run-uuid-1', pipelineId: 'abcd1234', kind: 'run', title: 'Fix login', projectKey: null, workspaceId: null, projectDir: '/repos/proj', projectNames: null,
  status: 'running', pauseReason: null, pendingQuestion: null, live: true, terminal: false, startedAt: 't', elapsedMs: 4000, costUsd: 0.1,
  progress: { done: 0, total: 2 }, active: [{ nodeId: 'n_plan', executionId: 'x:n_plan:1', label: 'Planner', color: 'violet' }], stepper: MANIFEST,
  decor: { version: 2, status: { n_plan: 'active', n_impl: 'pending', n_end: 'pending' }, colors: { n_plan: 'violet', n_impl: 'green', n_end: '' }, footers: {}, totals: {}, liveWireIds: [], loopBadges: {}, gate: null, endResult: null, progress: { done: 0, total: 2 }, nodeIds: ['n_plan', 'n_impl', 'n_end'], wireIds: ['w1', 'w2'], expanded: null }, ...over });
const REST_STATE = { id: 'abcd1234', title: 'Fix login', projectKey: 'proj-00000001', projectDir: '/repos/proj', status: 'done', stepper: MANIFEST, steps: [], totalCostUsd: 1.5, totalActiveMs: 120000, startedAt: 't', endReached: true, result: null, active: [] };

function fakeStore(initial = {}) {
  const byRun = new Map(Object.entries(initial));
  const listeners = new Set();
  return {
    byRun, listeners,
    get: (id) => byRun.get(id) || null,
    byPipeline: (pid) => [...byRun.values()].find((s) => s.pipelineId === pid) || null,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    poke: (id, type = 'state') => { for (const fn of listeners) fn(id, type); },
  };
}
function threadSnap(blocks, runLinks = []) {
  return { thread: { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} },
    messages: [{ id: 'askm_u0000001', threadId: TID, seq: 1, role: 'user', text: 'hi', blocks: [], status: null, createdAt: 't' },
      { id: MID, threadId: TID, seq: 2, role: 'assistant', text: 'ok', blocks, status: 'done', createdAt: 't' }], attachments: [], runLinks, worktrees: [], inFlight: null };
}
async function openWith(blocks, { store = null, runLinks = [], fetchHandler = null, now = null, chatDeps = null } = {}) {
  const ctx = makePanel({ ...(now ? { now } : {}), ...(chatDeps ? { chatDeps } : {}), deps: store ? { runStore: store } : {}, fetchHandler: (url, opts) => {
    if (fetchHandler) { const r = fetchHandler(url, opts); if (r) return r; }
    if (url.startsWith('/api/ask/threads/' + TID)) return { ok: true, status: 200, json: async () => threadSnap(blocks, runLinks) };
    if (url.startsWith('/api/ask/models')) return { ok: true, status: 200, json: async () => ({ models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['high'], custom: false }], efforts: ['high'] }) };
    return { ok: true, status: 200, json: async () => ({}) };
  } });
  ctx.storage.setItem('worca-cc.ask.thread', TID);
  ctx.panel.open();
  for (let i = 0; i < 6; i++) await ctx.tick();
  ctx.flush();
  return ctx;
}
const STARTED = { kind: 'card', id: CARD_ID, state: 'started', runId: 'run-uuid-1', card: PROJECT_CARD };
const TRACKED = { kind: 'card', id: 'card_00000002', state: 'tracked', card: { type: 'progress', pipelineId: 'abcd1234', runId: null, projectKey: 'proj-00000001', workspaceId: null, title: 'Fix login', label: 'proj', status: 'done' } };

/** A run this tab has live, as app.js's run store holds it: the snapshot over the run's own model. */
const liveRun = (status = 'running', over = {}) => {
  const ended = ['done', 'stopped', 'error'].includes(status);
  const state = { ...REST_STATE, status, endReached: status === 'done', active: ended ? [] : [{ nodeId: 'n_plan', executionId: 'x:n_plan:1' }],
    steps: [{ key: 'x:n_plan:1', executionId: 'x:n_plan:1', nodeId: 'n_plan', cycle: 1, status: ended ? 'done' : 'running', activeMs: 1000, startedAt: 't' }] };
  return { ...snapshotFromState(state, { now: 0 }), source: 'live', runId: 'run-uuid-1', live: !ended, terminal: ended, ...over };
};
const LINE = '.rpc-card.rpc-run-line';
const OLD_CARD = '.ask-card.ask-rc, .chat-rc';
const lineOf = (ctx) => ctx.doc.querySelector(`${LINE} .rpc-line[data-line="started"]`);
const reads = (ctx, url) => ctx.fetchCalls.filter((c) => c.url === url).length;

test('the panel draws a progress block as the run\'s line: a started card with no store reads Starting with View run; a tracked card reads once per chat load, paints the server\'s end and keeps it over junk', async () => {
  await checkRows([
    { name: 'started card without a store: Starting, View run, no large card', run: async () => {
      const ctx = await openWith([STARTED]);
      const line = lineOf(ctx);
      assert.ok(line, 'the started state is the run\'s line');
      assert.equal(ctx.doc.querySelector(OLD_CARD), null);
      assert.equal(line.dataset.state, 'starting');
      assert.equal(line.querySelector('.rpc-line-title').textContent, 'Fix login');
      assert.equal(line.querySelector('.rpc-line-act').hidden, false, 'View run');
      ctx.panel.destroy();
    } },
    { name: 'tracked card: one read on build (the chat\'s load finds it out), the server\'s end; a reconnect keeps the element and junk never replaces the last paint', run: async () => {
      let junk = false;
      const ctx = await openWith([TRACKED], { store: fakeStore(), fetchHandler: (url) => {
        if (url === '/api/ask/runs/abcd1234') return junk ? { ok: true, status: 200, json: async () => ({ config: {} }) } : { ok: true, status: 200, json: async () => ({ state: REST_STATE, live: null }) };
        return null;
      } });
      const card = ctx.doc.querySelector(LINE);
      assert.equal(reads(ctx, '/api/ask/runs/abcd1234'), 1, 'one read on build (the loadThread hook finds it already in flight)');
      assert.equal(lineOf(ctx).dataset.state, 'ready');
      junk = true;
      ctx.panel.onHello([]);                      // reconnect → resync → loadThread → read again
      for (let i = 0; i < 6; i++) await ctx.tick();
      ctx.flush();
      assert.equal(reads(ctx, '/api/ask/runs/abcd1234'), 2, 'the reconnect reads the run again');
      assert.equal(ctx.doc.querySelector(LINE), card, 'the resync keeps the cached element');
      assert.equal(lineOf(ctx).dataset.state, 'ready', 'a non-state envelope never replaces the last paint');
      ctx.panel.destroy();
    } },
  ]);
});

test('a started card with a live snapshot paints from the store and repaints in place only on state frames (never log frames)', async () => {
  await checkRows([
    { name: 'paints from the store, repaints in place on done', run: async () => {
      const store = fakeStore({ 'run-uuid-1': liveRun() });
      const ctx = await openWith([STARTED], { store });
      const card = ctx.doc.querySelector(LINE);
      assert.equal(lineOf(ctx).dataset.state, 'working');
      assert.deepEqual(ctx.fetchCalls.filter((c) => c.url.startsWith('/api/ask/runs/')), [], 'a run in the store is never read at build');
      store.byRun.set('run-uuid-1', liveRun('done'));
      store.poke('run-uuid-1', 'done');
      ctx.flush();
      assert.equal(ctx.doc.querySelector(LINE), card, 'same element');
      assert.equal(lineOf(ctx).dataset.state, 'ready');
      ctx.panel.destroy();
    } },
    { name: 'a log frame never repaints; a state frame does', run: async () => {
      const store = fakeStore({ 'run-uuid-1': liveRun() });
      const ctx = await openWith([STARTED], { store });
      store.byRun.set('run-uuid-1', liveRun('paused'));
      store.poke('run-uuid-1', 'log');
      ctx.flush();
      assert.equal(lineOf(ctx).dataset.state, 'working');
      store.poke('run-uuid-1', 'state');
      ctx.flush();
      assert.equal(lineOf(ctx).dataset.state, 'paused');
      ctx.panel.destroy();
    } },
  ]);
});

test('a follower notice (ask-message → full transcript rebuild) re-parents the SAME line card', async () => {
  const store = fakeStore({ 'run-uuid-1': liveRun() });
  const ctx = await openWith([STARTED], { store });
  const card = ctx.doc.querySelector(LINE);
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: { id: 'askm_s0000003', threadId: TID, seq: 3, role: 'system', text: 'Run started — "Fix login"', status: null, createdAt: 't',
    blocks: [{ kind: 'notice', text: 'Run started — "Fix login"', href: '#running/run-uuid-1' }] } });
  ctx.flush();
  assert.equal(ctx.doc.querySelector(LINE), card, 'D10: cached across the structure rebuild');
  assert.equal(ctx.doc.querySelectorAll('.ask-notice').length, 1);
  ctx.panel.destroy();
});

test('the started line learns its pipeline id from the thread\'s run links and, after a resume frame, View run opens the new lineage', async () => {
  const store = fakeStore();
  const opened = [];
  const ctx = await openWith([STARTED], { store, chatDeps: { openRun: (ref) => opened.push(ref) }, runLinks: [{ threadId: TID, runId: 'run-uuid-1', pipelineId: 'abcd1234', cardId: CARD_ID, status: 'paused', phase: null, commentIds: [], createdAt: 't' }],
    fetchHandler: (url) => (url === '/api/ask/runs/abcd1234' ? { ok: true, status: 200, json: async () => ({ state: { ...REST_STATE, status: 'paused' }, live: null }) } : null) });
  assert.equal(reads(ctx, '/api/ask/runs/abcd1234'), 1, 'read by the link\'s pipeline id');
  assert.equal(lineOf(ctx).dataset.state, 'paused');
  // the run resumes elsewhere: a new runId lands in the live map and on the link
  store.byRun.set('run-uuid-2', liveRun('running', { runId: 'run-uuid-2' }));
  ctx.panel.pushServerFrame({ type: 'ask-run-status', threadId: TID, runId: 'run-uuid-2', pipelineId: 'abcd1234', cardId: CARD_ID, status: 'running', phase: 'plan' });
  ctx.flush();
  assert.equal(lineOf(ctx).dataset.state, 'working', 'the new lineage paints from the store');
  lineOf(ctx).querySelector('.rpc-line-act').click();
  assert.deepEqual(opened.map((r) => [r.runId, r.pipelineId]), [['run-uuid-2', 'abcd1234']]);
  ctx.panel.destroy();
});

test('View run only hands the run to app.js (its route hides the page); a started run that failed keeps its line with the reason', async () => {
  const store = fakeStore({ 'run-uuid-1': liveRun() });
  const opened = [];
  const ctx = await openWith([STARTED], { store, chatDeps: { openRun: (ref) => opened.push(ref) } });
  lineOf(ctx).querySelector('.rpc-line-act').click();
  assert.equal(ctx.panel.isOpen(), true, 'View run closes nothing itself');
  assert.deepEqual(opened.map((r) => r.runId), ['run-uuid-1'], 'app.js chatDeps.openRun routes (test/ui-chat-open-run.test.mjs)');
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: { id: MID, threadId: TID, seq: 2, role: 'assistant', text: 'ok', status: 'done', createdAt: 't',
    blocks: [{ ...STARTED, state: 'failed', error: 'Preflight failed' }] } });
  ctx.panel.open();
  ctx.flush();
  const line = lineOf(ctx);
  assert.ok(line, 'failed + runId is a run that errored, not a rejected proposal');
  assert.equal(line.querySelector('.rpc-line-end').textContent, 'Run failed: Preflight failed');
  assert.equal(line.querySelector('.rpc-line-end').hidden, false);
  assert.equal(ctx.doc.querySelector('.ask-card-stub'), null);
  ctx.panel.destroy();
});

test('a read that resolves nothing after the live entry vanished keeps the last words (D24)', async () => {
  const store = fakeStore({ 'run-uuid-1': liveRun() });
  const ctx = await openWith([STARTED], { store, fetchHandler: (url) => (url === '/api/ask/runs/abcd1234' ? { ok: true, status: 200, json: async () => ({ config: {} }) } : null) });
  const word = lineOf(ctx).querySelector('.rpc-line-word').textContent;
  assert.equal(lineOf(ctx).dataset.state, 'working');
  // the acting tab's resume evicts the superseded lineage: nothing live any more, and the server answers junk
  store.byRun.delete('run-uuid-1');
  ctx.panel.close();
  ctx.panel.open();                                   // openSheet → repaintProgressCards({hydrate:true}) → the read
  for (let i = 0; i < 6; i++) await ctx.tick();
  ctx.flush();
  assert.equal(reads(ctx, '/api/ask/runs/abcd1234'), 1, 'the line did read');
  assert.equal(lineOf(ctx).dataset.state, 'working', 'never back to Starting');
  assert.equal(lineOf(ctx).querySelector('.rpc-line-word').textContent, word);
  ctx.panel.destroy();
});

test('the panel\'s one-second tick reads a line\'s run when due, never while the panel is closed or the page or host is hidden', async () => {
  const ticks = [];
  const own = globalThis.setInterval;
  globalThis.setInterval = (fn, ms) => { if (ms === 1000) ticks.push(fn); return own(() => {}, 1 << 30); };
  let t = 1_000_000;
  let ctx;
  try {
    ctx = await openWith([TRACKED], { store: fakeStore(), now: () => t, fetchHandler: (url) => (url === '/api/ask/runs/abcd1234'
      ? { ok: true, status: 200, json: async () => ({ state: { ...REST_STATE, status: 'running', endReached: false }, live: null }) } : null) });
  } finally { globalThis.setInterval = own; }
  assert.equal(ticks.length, 1, 'one run tick for the panel');
  const tick = async () => { ticks[0](); for (let i = 0; i < 4; i++) await ctx.tick(); };
  const n = () => reads(ctx, '/api/ask/runs/abcd1234');
  assert.equal(n(), 1);
  t += RUN_REREAD_MS;
  const card = ctx.doc.querySelector(LINE);
  const host = card.parentNode;
  host.classList.add('hidden');
  await tick();
  assert.equal(n(), 1, 'app.js hides a page with the .hidden class: no read');
  host.classList.remove('hidden');
  host.hidden = true;
  await tick();
  assert.equal(n(), 1, 'a hidden host: no read');
  host.hidden = false;
  ctx.panel.close();
  await tick();
  assert.equal(n(), 1, 'a closed panel: no read');
  ctx.panel.open();
  for (let i = 0; i < 6; i++) await ctx.tick();
  const opened = n();
  t += RUN_REREAD_MS;
  await tick();
  assert.equal(n(), opened + 1, 'shown and due: read again');
  ctx.panel.destroy();
});

test('a line drawn by the registered builder (app.js) takes the panel\'s one-second tick too: due, it reads its run again', async () => {
  _resetChatExtensions();
  registerChatRunLine({ controls: {}, runStore: fakeStore() });
  const ticks = [];
  const own = globalThis.setInterval;
  globalThis.setInterval = (fn, ms) => { if (ms === 1000) ticks.push(fn); return own(() => {}, 1 << 30); };
  let t = 1_000_000;
  const ownNow = Date.now;
  Date.now = () => t;                          // the registered builder reads the real clock, as in app.js
  let ctx;
  try {
    ctx = await openWith([TRACKED], { now: () => t, fetchHandler: (url) => (url === '/api/ask/runs/abcd1234'
      ? { ok: true, status: 200, json: async () => ({ state: { ...REST_STATE, status: 'running', endReached: false }, live: null }) } : null) });
    assert.ok(lineOf(ctx), 'the registered builder drew the line');
    assert.equal(ticks.length, 1, 'the registered line armed the panel tick');
    const n = () => reads(ctx, '/api/ask/runs/abcd1234');
    const first = n();
    t += RUN_REREAD_MS;
    ticks[0]();
    for (let i = 0; i < 4; i++) await ctx.tick();
    assert.equal(n(), first + 1, 'due: read again');
  } finally {
    globalThis.setInterval = own;
    Date.now = ownNow;
    if (ctx) ctx.panel.destroy();
    _resetChatExtensions();
  }
});

test('destroy() drops the run tick and the store subscription', async () => {
  const store = fakeStore({ 'run-uuid-1': liveRun() });
  const ctx = await openWith([STARTED], { store });
  assert.equal(store.listeners.size, 1);
  ctx.panel.destroy();
  assert.equal(store.listeners.size, 0);
});
