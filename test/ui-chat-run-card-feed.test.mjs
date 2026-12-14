// test/ui-chat-run-card-feed.test.mjs — what keeps a run's line in the chat fed (chat flow plan C18): the run store's
// frames, the panel's one-second tick, the server's reads of a run this tab gets no frames for and of a finished run's
// facts (chat/run-source.mjs), through the line's card (chat/run-line-row.mjs buildRunLineCard) and its registration as
// the chat's `progress` card (registerChatRunLine); and the panel keeping the line's focused button across a repaint.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { checkRows } from './helpers/rows.mjs';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { snapshotFromState } from '../ui/public/ask-run-card.mjs';
import { buildRunLineCard, registerChatRunLine } from '../ui/public/chat/run-line-row.mjs';
import { RUN_REREAD_MS } from '../ui/public/chat/run-source.mjs';
import { _resetChatExtensions } from '../ui/public/chat/extensions.mjs';
import { makePanel } from './helpers/ask-panel-harness.mjs';

const trackDom = useDomRelease(afterEach);

const agent = (id, key, over = {}) => ({ id, kind: 'agent', key, x: 0, y: 0, label: key[0].toUpperCase() + key.slice(1), color: 'violet',
  ports: { inputs: [{ id: 'task', type: 'md', loop: false }], outputs: [{ id: 'out', type: 'md', when: 'always' }], await: true }, ...over });
const MANIFEST = { version: 2, template: { id: 'wf_t', name: 'T' }, graph: { nodes: [agent('n_plan', 'planner'), agent('n_impl', 'implementer', { x: 300, color: 'green' })],
  wires: [{ id: 'w1', from: { node: 'n_plan', port: 'out' }, to: { node: 'n_impl', port: 'task' }, loop: false }] } };
const step = (over) => ({ key: over.executionId, cycle: over.ordinal ?? 1, status: 'done', activeMs: 1000, costUsd: 0.1, startedAt: '2026-08-26T10:00:00Z', ...over });
const STATE = (over = {}) => ({ id: 'abcd1234', title: 'Fix login', projectKey: 'proj-00000001', projectDir: '/repos/proj', status: 'running', stepper: MANIFEST,
  steps: [step({ executionId: 'x:n_plan:1', nodeId: 'n_plan', ordinal: 1, status: 'running' })], active: [{ nodeId: 'n_plan', executionId: 'x:n_plan:1' }],
  totalCostUsd: 0.1, totalActiveMs: 5000, startedAt: '2026-09-07T10:00:00Z', ...over });
const liveSnap = (over = {}, stateOver = {}) => ({ ...snapshotFromState(STATE(stateOver), { now: 0 }), source: 'live', runId: 'run-uuid-1', ...over });
const doneSnap = (over = {}) => liveSnap({ status: 'done', terminal: true, active: [], ...over }, { status: 'done', active: [] });
const BLOCK = { kind: 'card', id: 'card_00000001', state: 'tracked', card: { type: 'progress', pipelineId: 'abcd1234', runId: 'run-uuid-1', projectKey: 'proj-00000001', title: 'Fix login', label: 'proj' } };
const settle = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const RESULTS = { filesChanged: 1, additions: 2, deletions: 0, checks: 0, topFiles: [{ path: 'a.mjs', additions: 2, deletions: 0, status: 'M' }] };

function fakeStore() {
  const snaps = new Map();
  const subs = new Set();
  return {
    snaps, subs,
    get: (id) => snaps.get(id) || null,
    byPipeline: (pid) => [...snaps.values()].find((s) => s.pipelineId === pid) || null,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    poke(runId, type = 'state') { for (const fn of [...subs]) fn(runId, type); },
  };
}
/** The cards' ctx over a fetch that answers `handler(url)`; `hold()` makes the next reads wait for `release()`. */
function env(handler = null) {
  const dom = trackDom(new JSDOM('<!doctype html><html><body></body></html>'));
  const fetches = [];
  let gate = null;
  const answer = (u) => (handler ? handler(u) : { ok: false, status: 404, json: async () => ({}) });
  const ctx = { doc: dom.window.document, win: dom.window,
    fetch: (u) => {
      const url = String(u);
      fetches.push(url);
      if (!gate) return Promise.resolve(answer(url));
      return gate.promise.then(() => answer(url));
    },
    openRun: () => {}, announce: () => {} };
  return { dom, doc: dom.window.document, ctx, fetches,
    hold() { let release; gate = { promise: new Promise((r) => { release = r; }) }; gate.release = release; },
    async release() { const g = gate; gate = null; g.release(); await settle(); } };
}
/** One line card, built and on the page. */
function line(e, block, { store = fakeStore(), controls = {}, now } = {}) {
  const built = buildRunLineCard(block, e.ctx, { controls, runStore: store, ...(now ? { now } : {}) });
  e.doc.body.appendChild(built.el);
  const q = (sel) => built.el.querySelector(sel);
  return { built, store, q, state: () => q('.rpc-line').dataset.state, word: () => q('.rpc-line-word').textContent };
}

test('the line goes live from the run store, repaints on frames (never on log lines), reads the finished run\'s facts once; its card leaves the registry and the store with dispose', async () => {
  _resetChatExtensions();
  const store = fakeStore();
  store.snaps.set('run-uuid-1', liveSnap());
  const e = env((u) => (u === '/api/ask/runs/abcd1234' ? ok({ state: STATE({ status: 'done', active: [] }), live: null, extras: { results: RESULTS, artifacts: [], moreArtifacts: false, pr: null } }) : null));
  const reg = registerChatRunLine({ controls: {}, runStore: store });
  const built = reg.build(BLOCK, e.ctx);
  e.doc.body.appendChild(built.el);
  const state = () => built.el.querySelector('.rpc-line').dataset.state;
  assert.equal(state(), 'working');
  assert.deepEqual(e.fetches, [], 'a run in the store is never fetched at build');
  assert.equal(reg.size(), 1);
  store.snaps.set('run-uuid-1', doneSnap());
  store.poke('run-uuid-1', 'log');
  await settle();
  assert.equal(state(), 'working', 'a log line repaints nothing');
  store.poke('run-uuid-1', 'state');
  await settle();
  assert.equal(state(), 'ready');
  assert.deepEqual(e.fetches, ['/api/ask/runs/abcd1234'], 'the finished run\'s facts, once');
  store.poke('run-uuid-1', 'state');
  await settle();
  assert.equal(e.fetches.length, 1, 'not again for the same finished status');
  store.poke('run-uuid-1', 'done');
  await settle();
  assert.equal(e.fetches.length, 2, 'a `done` frame reads again: run-harness writes results.json after the status');
  built.dispose();
  assert.equal(reg.size(), 0);
  assert.equal(store.subs.size, 0, 'the card going away unsubscribes');
  _resetChatExtensions();
});

test('a run this tab gets no frames for: read at build, then every 30 s on the panel\'s tick; junk and a failed read never paint over the line', async () => {
  await checkRows([
    { name: 'build reads; the tick reads again only once RUN_REREAD_MS passed', run: async () => {
      let t = 1000;
      const e = env(() => ok({ state: STATE({ status: 'running' }), live: null, extras: null }));
      const l = line(e, BLOCK, { now: () => t });
      await settle();
      assert.equal(e.fetches.length, 1);
      assert.equal(l.state(), 'working', 'painted from the server');
      l.built.handle.tick();
      await settle();
      assert.equal(e.fetches.length, 1, 'not yet due');
      t += RUN_REREAD_MS - 1;
      l.built.handle.tick();
      await settle();
      assert.equal(e.fetches.length, 1, 'still not due');
      t += 1;
      l.built.handle.tick();
      await settle();
      assert.equal(e.fetches.length, 2, 'due: read again');
      l.built.dispose();
    } },
    { name: 'a 200 without the envelope never paints: Starting, the card\'s own title', run: async () => {
      const e = env(() => ok({ config: {} }));
      const l = line(e, BLOCK);
      await settle();
      assert.equal(l.state(), 'starting');
      assert.equal(l.q('.rpc-line-title').textContent, 'Fix login');
      l.built.dispose();
    } },
    { name: 'a read that throws (offline): the next due tick reads again and paints', run: async () => {
      let t = 1000;
      let up = false;
      const e = env(() => { if (!up) throw new Error('offline'); return ok({ state: STATE({ status: 'running' }), live: null, extras: null }); });
      const l = line(e, BLOCK, { now: () => t });
      await settle();
      assert.equal(e.fetches.length, 1);
      assert.equal(l.state(), 'starting');
      up = true;
      t += RUN_REREAD_MS;
      l.built.handle.tick();
      await settle();
      assert.equal(e.fetches.length, 2);
      assert.equal(l.state(), 'working');
      l.built.dispose();
    } },
    { name: 'the tick never reads a run that is live in this tab, and repaints its state from the store', run: async () => {
      let t = Date.parse('2026-09-07T10:00:05Z');
      const store = fakeStore();
      const snap = liveSnap();
      store.snaps.set('run-uuid-1', { ...snap, run: { ...snap.run, elapsedMs: 5000, elapsedSince: t } });
      const e = env();
      const l = line(e, BLOCK, { store, now: () => t });
      assert.equal(l.state(), 'working');
      store.snaps.set('run-uuid-1', { ...snap, status: 'paused', run: { ...snap.run, status: 'paused' } });
      t += 60_000 + RUN_REREAD_MS;
      l.built.handle.tick();
      await settle();
      assert.deepEqual(e.fetches, [], 'never read');
      assert.equal(l.state(), 'paused', 'the line moved on the tick');
      l.built.dispose();
    } },
  ]);
});

test('the line\'s identity: a run id learns its pipeline id from the store; a run link names it before the first read', async () => {
  await checkRows([
    { name: 'from the store: the finished run is read by its pipeline id', run: async () => {
      const store = fakeStore();
      const e = env(() => ok({ state: STATE({ status: 'done', active: [] }), live: null, extras: null }));
      store.snaps.set('run-uuid-9', doneSnap({ runId: 'run-uuid-9' }));
      const l = line(e, { kind: 'card', id: 'card_2', state: 'started', runId: 'run-uuid-9', card: { projectKey: 'proj-00000001', title: 'Fix login' } }, { store });
      await settle();
      assert.deepEqual(e.fetches, ['/api/ask/runs/abcd1234']);
      l.built.dispose();
    } },
    { name: 'from the run links after a reload (ctx.runLinkFor): the first read goes by the pipeline id', run: async () => {
      const e = env((u) => (u === '/api/ask/runs/abcd1234' ? ok({ state: STATE({ status: 'done', active: [] }), live: null, extras: null }) : { ok: false, status: 404, json: async () => ({}) }));
      e.ctx.runLinkFor = ({ cardId }) => (cardId === 'card_3' ? { runId: 'run-uuid-3', pipelineId: 'abcd1234', status: 'done' } : null);
      const l = line(e, { kind: 'card', id: 'card_3', state: 'started', runId: 'run-uuid-3', card: { projectKey: 'proj-00000001', title: 'Fix login' } });
      await settle();
      assert.deepEqual(e.fetches, ['/api/ask/runs/abcd1234'], 'a live run id that is gone would answer 404');
      assert.equal(l.state(), 'ready');
      l.built.dispose();
    } },
  ]);
});

test('a finished run\'s facts: a `done` frame or the person\'s Stop while a read is out reads once more after it; a store-finished run settles on a reconnect hello', async () => {
  await checkRows([
    { name: 'a `done` frame while the facts read is out', run: async () => {
      const store = fakeStore();
      store.snaps.set('run-uuid-1', liveSnap());
      const e = env(() => ok({ state: STATE({ status: 'done', active: [] }), live: null, extras: null }));
      const l = line(e, BLOCK, { store });
      e.hold();
      store.snaps.set('run-uuid-1', doneSnap());
      store.poke('run-uuid-1', 'state');
      await settle();
      assert.equal(e.fetches.length, 1, 'the facts read is out');
      store.poke('run-uuid-1', 'done');
      await settle();
      assert.equal(e.fetches.length, 1, 'held: no second read in parallel');
      await e.release();
      await settle();
      assert.equal(e.fetches.length, 2, 'read once more after it');
      l.built.dispose();
    } },
    { name: 'Stop on a paused run while a read is out', run: async () => {
      let t = 1000;
      let status = 'paused';
      const e = env(() => ok({ state: STATE({ status, active: [] }), live: null, extras: null }));
      const stops = [];
      const l = line(e, BLOCK, { now: () => t, controls: { stop: (ref, done) => stops.push(done) } });
      await settle();
      assert.equal(l.state(), 'paused');
      const stop = l.q('.rpc-line-stop');
      assert.equal(stop.hidden, false, 'a paused run stops');
      e.hold();
      t += RUN_REREAD_MS;
      l.built.handle.tick();
      await settle();
      assert.equal(e.fetches.length, 2, 'a re-read is out');
      stop.click();
      status = 'stopped';
      stops[0]();
      await settle();
      assert.equal(e.fetches.length, 2, 'held');
      await e.release();
      await settle();
      assert.equal(e.fetches.length, 3, 'the stop is read once that read ends');
      assert.equal(l.state(), 'stopped');
      l.built.dispose();
    } },
    { name: 'a reconnect hello alone (a frame with no run id) settles a store-finished run', run: async () => {
      const store = fakeStore();
      store.snaps.set('run-uuid-1', liveSnap());
      const e = env(() => ok({ state: STATE({ status: 'done', active: [] }), live: null, extras: null }));
      const l = line(e, BLOCK, { store });
      store.snaps.set('run-uuid-1', doneSnap());
      store.poke(null, 'hello');
      await settle();
      assert.equal(l.state(), 'ready');
      assert.equal(e.fetches.length, 1);
      l.built.dispose();
    } },
  ]);
});

test('a finished run whose facts were not readable yet gets ONE late read after RUN_REREAD_MS, never a poll; an interrupted run or one with facts gets none', async () => {
  const late = async (status, { results = null } = {}) => {
    let t = 1000;
    const e = env(() => ok({ state: STATE({ status, active: [] }), live: null, extras: results ? { results, artifacts: [], moreArtifacts: false, pr: null } : null }));
    const l = line(e, BLOCK, { now: () => t });
    await settle();
    const n = [e.fetches.length];
    for (const step of [RUN_REREAD_MS, RUN_REREAD_MS, RUN_REREAD_MS]) {
      t += step;
      l.built.handle.tick();
      await settle();
      n.push(e.fetches.length);
    }
    l.built.dispose();
    return n;
  };
  await checkRows([
    ...['done', 'stopped', 'error'].map((status) => ({ name: `${status}, no facts: one late read`, run: async () => {
      assert.deepEqual(await late(status), [1, 2, 2, 2]);
    } })),
    { name: 'interrupted: none', run: async () => { assert.deepEqual(await late('interrupted'), [1, 1, 1, 1]); } },
    { name: 'done with its facts: none', run: async () => { assert.deepEqual(await late('done', { results: RESULTS }), [1, 1, 1, 1]); } },
  ]);
});

test('an `artifact` frame re-reads a finished run with no project (its work/ files are indexed at teardown), never a project run', async () => {
  const run = async (noProject) => {
    const store = fakeStore();
    const extra = noProject ? { projectKey: null, projectDir: null, workMode: 'none' } : {};
    store.snaps.set('run-uuid-1', doneSnap(extra));
    const e = env(() => ok({ state: STATE({ status: 'done', active: [], ...extra }), live: null, extras: null }));
    const l = line(e, BLOCK, { store });
    await settle();
    const before = e.fetches.length;
    store.poke('run-uuid-1', 'artifact');
    await settle();
    l.built.dispose();
    return e.fetches.length - before;
  };
  assert.equal(await run(true), 1);
  assert.equal(await run(false), 0);
});

test('the line keeps its last words: a run the store dropped and the server answers with junk still says what it last said (D24)', async () => {
  const store = fakeStore();
  store.snaps.set('run-uuid-1', liveSnap());
  const e = env(() => ok({ junk: true }));
  const l = line(e, BLOCK, { store });
  const word = l.word();
  assert.equal(l.state(), 'working');
  store.snaps.delete('run-uuid-1');
  store.poke('run-uuid-1', 'state');
  l.built.handle.linkChanged(true);
  await settle();
  assert.equal(l.state(), 'working', 'never back to Starting');
  assert.equal(l.word(), word);
  l.built.dispose();
});

test('before the first snapshot the line has no Stop: Starting, and a run link\'s status (paused) only words it', async () => {
  const stops = [];
  const controls = { stop: (ref) => stops.push(ref) };
  const e = env();
  const l = line(e, BLOCK, { controls });
  assert.equal(l.state(), 'starting');
  assert.equal(l.q('.rpc-line-stop').hidden, true);
  l.built.dispose();
  const e2 = env();
  e2.ctx.runLinkFor = () => ({ runId: 'run-uuid-1', pipelineId: 'abcd1234', status: 'paused' });
  const l2 = line(e2, BLOCK, { controls });
  assert.equal(l2.state(), 'paused', 'the link words it');
  assert.equal(l2.q('.rpc-line-stop').hidden, true, 'never a Stop that acts before the run is known');
  l2.q('.rpc-line-stop').click();
  assert.deepEqual(stops, []);
  l2.built.dispose();
});

test('registerChatRunLine: refreshPipeline reads every finished line of that run again, never another run\'s; a card patch reaches the same element', async () => {
  _resetChatExtensions();
  const e = env((u) => ok({ state: STATE({ id: u.endsWith('beef0001') ? 'beef0001' : 'abcd1234', status: 'done', active: [] }), live: null, extras: null }));
  const reg = registerChatRunLine({ controls: {}, runStore: fakeStore() });
  const a = reg.build(BLOCK, e.ctx);
  const b = reg.build({ ...BLOCK, id: 'card_00000002', card: { ...BLOCK.card, pipelineId: 'beef0001', runId: 'run-uuid-2', title: 'Other' } }, e.ctx);
  e.doc.body.append(a.el, b.el);
  await settle();
  assert.deepEqual(e.fetches.sort(), ['/api/ask/runs/abcd1234', '/api/ask/runs/beef0001']);
  reg.refreshPipeline('abcd1234');
  await settle();
  assert.equal(e.fetches.filter((u) => u.endsWith('abcd1234')).length, 2, 'that run, read again');
  assert.equal(e.fetches.filter((u) => u.endsWith('beef0001')).length, 1, 'never another run');
  const el = a.el;
  a.handle.blockChanged({ ...BLOCK, card: { ...BLOCK.card, title: 'Fix the login' } });
  assert.equal(a.el, el, 'the same element');
  assert.equal(a.el.querySelector('.rpc-line-title').textContent, 'Fix the login');
  a.dispose();
  b.dispose();
  assert.equal(reg.size(), 0);
  _resetChatExtensions();
});

test('S9: the line\'s button the user is in keeps the focus when ask-panel repaints the line\'s row (#958: the panel\'s one column watcher)', async () => {
  _resetChatExtensions();
  const store = fakeStore();
  store.snaps.set('run-uuid-1', liveSnap());
  registerChatRunLine({ controls: {}, runStore: store });
  const TID = 'ask_00000001';
  const snap = { thread: { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} },
    messages: [{ id: 'askm_00000001', threadId: TID, seq: 1, role: 'assistant', text: '', blocks: [BLOCK], status: 'done', createdAt: 't' }],
    attachments: [], runLinks: [], worktrees: [], inFlight: null };
  const ctx = makePanel({ fetchHandler: (url) => ({ ok: true, status: 200, json: async () => (url.startsWith(`/api/ask/threads/${TID}`) ? snap : {}) }) });
  ctx.storage.setItem('worca-cc.ask.thread', TID);
  ctx.panel.open();
  for (let i = 0; i < 6; i++) await ctx.tick();
  ctx.flush();
  const card = ctx.doc.querySelector('.rpc-card.rpc-run-line');
  assert.ok(card, 'the registered line card');
  const field = card.querySelector('.rpc-line-act');
  assert.ok(field, 'View run');
  let seq = 1;
  // #958: the card's own message comes again with a fresh notice: its tail re-renders and re-appends the cached card
  // inside its row, a real move.
  const newRow = async () => {
    seq += 1;
    ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID,
      message: { id: 'askm_00000001', threadId: TID, seq: 1, role: 'assistant', text: '', blocks: [BLOCK, { kind: 'notice', id: `n${seq}`, text: `note ${seq}` }], status: 'done', createdAt: 't' } });
    ctx.flush();
    await ctx.tick();
  };
  await checkRows([
    { name: 'a new row: the button keeps the focus', run: async () => {
      field.focus();
      const row = card.parentNode;
      const removed = [];
      const mo = new ctx.window.MutationObserver((rs) => { for (const r of rs) removed.push(...r.removedNodes); });
      mo.observe(row, { childList: true });
      await newRow();
      mo.disconnect();
      assert.ok(removed.includes(card), 'the card really moved: it was taken out of its row');
      assert.equal(card.parentNode, row, 'and put back into the same row');
      assert.equal(ctx.doc.activeElement, field);
    } },
    { name: 'a blur by code is not undone by an unrelated change; after a press elsewhere a new row leaves the focus alone', run: async () => {
      field.focus();
      field.blur();
      ctx.doc.body.appendChild(ctx.doc.createElement('div'));
      await ctx.tick();
      assert.notEqual(ctx.doc.activeElement, field);
      field.focus();
      ctx.doc.body.dispatchEvent(new ctx.window.Event('pointerdown', { bubbles: true }));
      field.blur();
      await newRow();
      assert.notEqual(ctx.doc.activeElement, field);
    } },
    { name: 'a focus the page moved elsewhere while the card was out stays there', run: async () => {
      field.focus();
      const input = ctx.doc.querySelector('textarea.ask-input');
      card.remove();
      input.focus();
      await newRow();
      assert.equal(ctx.doc.activeElement, input);
    } },
    { name: 'a button that cannot take the focus (busy) ends the watch: enabled again, the next row leaves the focus alone', run: async () => {
      ctx.doc.activeElement.blur();
      field.focus();
      field.disabled = true;
      await newRow();
      assert.notEqual(ctx.doc.activeElement, field);
      field.disabled = false;
      await newRow();
      assert.notEqual(ctx.doc.activeElement, field);
    } },
    { name: 'tabbed out to the composer, which then loses the focus by code: a new row leaves the focus alone', run: async () => {
      field.focus();
      const input = ctx.doc.querySelector('textarea.ask-input');
      input.focus();
      input.blur();
      await newRow();
      assert.notEqual(ctx.doc.activeElement, field);
    } },
    { name: 'focused again after a watch ended: the button is kept again', run: async () => {
      ctx.doc.activeElement.blur();
      field.focus();
      await newRow();
      assert.equal(ctx.doc.activeElement, field);
    } },
    { name: 'Chrome\'s blur while ask-panel moves the card (focusout, no relatedTarget, the button still connected) does not end the watch', run: async () => {
      ctx.doc.activeElement.blur();
      field.focus();
      field.dispatchEvent(new ctx.window.FocusEvent('focusout', { bubbles: true, relatedTarget: null }));   // jsdom fires none on a move
      await newRow();
      assert.equal(ctx.doc.activeElement, field);
    } },
    { name: 'a press inside the button keeps the watch', run: async () => {
      ctx.doc.activeElement.blur();
      field.focus();
      field.dispatchEvent(new ctx.window.Event('pointerdown', { bubbles: true }));
      await newRow();
      assert.equal(ctx.doc.activeElement, field);
    } },
    { name: 'a press on the line outside the button (its title) ends the watch: the blur that follows is not undone', run: async () => {
      ctx.doc.activeElement.blur();
      field.focus();
      card.querySelector('.rpc-line-title').dispatchEvent(new ctx.window.Event('pointerdown', { bubbles: true }));
      field.blur();
      await newRow();
      assert.notEqual(ctx.doc.activeElement, field);
    } },
    { name: 'a focus the page moved elsewhere while the card was out ends the watch: that control losing the focus later leaves the button alone', run: async () => {
      ctx.doc.activeElement.blur();
      field.focus();
      const input = ctx.doc.querySelector('textarea.ask-input');
      card.remove();
      input.focus();
      await newRow();
      assert.equal(ctx.doc.activeElement, input);
      input.blur();
      await newRow();
      assert.notEqual(ctx.doc.activeElement, field);
    } },
    { name: 'the refocus never scrolls the transcript (preventScroll)', run: async () => {
      ctx.doc.activeElement.blur();
      field.focus();
      const seen = [];
      const own = field.focus;
      field.focus = function spy(o) { seen.push(o); return own.call(this, o); };
      try { await newRow(); } finally { delete field.focus; }
      assert.equal(ctx.doc.activeElement, field);
      assert.deepEqual(seen, [{ preventScroll: true }]);
    } },
    { name: 'destroying the panel ends the watch', run: async () => {
      field.focus();
      ctx.panel.destroy();
      ctx.doc.body.appendChild(ctx.panel.root);
      const r = card.parentNode;
      r.removeChild(card); r.appendChild(card); await ctx.tick();
      assert.notEqual(ctx.doc.activeElement, field, 'the watch ended with the panel');
      field.focus();
      r.removeChild(card); r.appendChild(card); await ctx.tick();
      assert.notEqual(ctx.doc.activeElement, field, 'no watcher re-armed');
      ctx.panel.root.remove();
    } },
  ]);
  ctx.panel.destroy();
  _resetChatExtensions();
});
