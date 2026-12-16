// test/api-chat-widgets-press.test.mjs — a widget button's press (plan 01 C10, README S11, S12): it checks the button's
// proposal with checkThreadProposal (turn: null) on a real project and thread, posts "You pressed" and the card, holds
// the button and starts no turn. No flag gates it: `WORCA_FLAGS` is emptied before the server is imported. A widget whose
// button the set-time check would refuse is written straight through the store.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appServer } from './helpers/app-server.mjs';
import { _resetForTests } from '../src/core/db.mjs';

const KEYS = ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_PROJECTS_ROOT', 'WORCA_IDENTITY_HEADER',
  'WORCA_IDENTITY_TRUSTED_PROXIES', 'WORCA_FLAGS', 'WORCA_AGENT_USER', 'WORCA_AGENT_HOME'];
let home, srv, base, prev, mod, store, widgets, checker, projects, projectDir, projectKey;

function gitInit(dir) {
  const g = (a) => spawnSync('git', a, { cwd: dir });
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']);
  writeFileSync(join(dir, 'README.md'), '# x\n');
  g(['add', '-A']); g(['commit', '-qm', 'init']);
}

before(async () => {
  home = await mkdtemp(join(tmpdir(), 'worca-cc-widgetpress-'));
  prev = {};
  for (const k of KEYS) prev[k] = process.env[k];
  process.env.HOME = home; process.env.USERPROFILE = home; delete process.env.WORCA_HOME;
  for (const k of ['WORCA_PROJECTS_ROOT', 'WORCA_IDENTITY_HEADER', 'WORCA_IDENTITY_TRUSTED_PROXIES', 'WORCA_AGENT_USER', 'WORCA_AGENT_HOME']) delete process.env[k];
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  delete process.env.WORCA_FLAGS;
  _resetForTests();
  mod = await import('../ui/server.mjs');
  store = await import('../src/core/ask/store.mjs');
  widgets = await import('../src/core/chat-widgets/store.mjs');
  checker = await import('../src/shared/chat-widgets/check.mjs');
  projects = await import('../src/core/projects.mjs');
  projectDir = join(home, 'demo');
  mkdirSync(projectDir);
  gitInit(projectDir);
  projectKey = (await projects.addProject({ name: 'demo', path: projectDir })).find((p) => p.name === 'demo').key;
  srv = appServer(mod.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  _resetForTests();
  for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await rm(home, { recursive: true, force: true });
});

const call = async (method, path, body) => {
  const res = await fetch(`${base}${path}`, {
    method, headers: { 'Content-Type': 'application/json', connection: 'close' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const frames = () => {
  const got = [];
  const ws = { OPEN: 1, readyState: 1, send: (t) => got.push(JSON.parse(t)) };
  mod._testing.sockets.add(ws);
  return { all: () => got, widgetFrames: () => got.filter((f) => f.type === 'ask-widgets'), close: () => mod._testing.sockets.delete(ws) };
};
const button = (input = { title: 'Build it', brief: 'Build the plans' }) => ({ id: 'build', label: 'Build it', propose: { tool: 'propose_run', input } });
const P = (b = button()) => ({ id: 'plans', title: 'Plans', rows: [{ label: 'Draft', state: 'done' }, { label: 'Review' }], buttons: [b] });
const canon = (...ws) => {
  const r = checker.checkWidgetInput({ widgets: ws });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.widgets;
};
/** A chat pinned to the project, its widget written straight through the store. */
const chatWith = (widget = P(), key = projectKey) => {
  const id = store.createThread({ title: 'chat' }).id;
  store.updateThread(id, { context: { pinned: true, projectKey: key } });
  widgets.writeWidgetList(id, canon(widget), { tierOf: () => 3 });
  return id;
};
const press = (id, w = 'plans', b = 'build') => call('POST', `/api/ask/threads/${id}/widgets/${w}/buttons/${b}/press`, {});
const cardRows = (id) => store.listMessages(id).filter((m) => (m.blocks || []).some((b) => b.kind === 'card'));
const holdOf = (id) => widgets.readWidgetDoc(id).holds['plans/build'];

test('a press posts You pressed and the card, holds the button, starts no turn', async () => {
  const id = chatWith();
  const f = frames();
  try {
    const r = await press(id);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body), ['cardId']);
    const { cardId } = r.body;
    assert.match(cardId, /^card_[0-9a-f]{8}$/);
    const msgs = store.listMessages(id);
    assert.equal(msgs.length, 2);
    const [user, assistant] = msgs;
    assert.equal(user.role, 'user');
    assert.equal(user.text, 'The person pressed the widget button "Build it". Its proposal card follows.');
    assert.deepEqual(user.blocks, [{ kind: 'notice', synthetic: true, lead: 'You pressed', text: 'Build it' }]);
    assert.equal(assistant.role, 'assistant');
    assert.equal(assistant.status, 'done');
    const [block] = assistant.blocks;
    assert.equal(block.id, cardId);
    assert.equal(block.state, 'proposed');
    assert.deepEqual(block.from, { widget: 'plans', button: 'build' });
    assert.equal(block.card.projectKey, projectKey, 'the stored chat scope fills the target');
    assert.deepEqual(holdOf(id), { card: cardId, state: 'waiting' });
    assert.equal(mod._testing.askJobs.has(id), false, 'no turn');
    const sent = f.all().filter((x) => x.threadId === id);
    assert.deepEqual(sent.map((x) => x.type), ['ask-message', 'ask-message', 'ask-widgets']);
    assert.deepEqual(sent.slice(0, 2).map((x) => x.message.id), [user.id, assistant.id]);
    assert.deepEqual(f.widgetFrames(), [{ type: 'ask-widgets', threadId: id, rev: widgets.readWidgetDoc(id).rev }]);
  } finally { f.close(); }
});

test('a second press shows the open card', async () => {
  const id = chatWith();
  const { cardId } = (await press(id)).body;
  const again = await press(id);
  assert.deepEqual([again.status, again.body], [200, { cardId, open: true }]);
  assert.equal(store.listMessages(id).length, 2, 'no new row');
});

test('a stale hold is cleared and the press goes on as a fresh one (Δ3)', async () => {
  // The held card is missing.
  const id = chatWith();
  widgets.holdButton(id, 'plans', 'build', 'card_00000000');
  const r = await press(id);
  assert.equal(r.status, 200);
  assert.notEqual(r.body.cardId, 'card_00000000');
  assert.equal(r.body.open, undefined);
  assert.deepEqual(holdOf(id), { card: r.body.cardId, state: 'waiting' });
  // The held card's state no longer holds (released with no hook, e.g. by an older server).
  store.updateCardBlock(id, r.body.cardId, { state: 'dismissed' });
  const r2 = await press(id);
  assert.equal(r2.status, 200);
  assert.notEqual(r2.body.cardId, r.body.cardId);
  assert.deepEqual(holdOf(id), { card: r2.body.cardId, state: 'waiting' });
  assert.equal(cardRows(id).length, 2);
  // A stale hold is cleared even when the fresh check then refuses: the button reads ready, not waiting.
  const refused = chatWith(P(), 'gone-00000009');
  widgets.holdButton(refused, 'plans', 'build', 'card_00000000');
  assert.equal((await press(refused)).status, 409);
  assert.equal(holdOf(refused), undefined);
});

test('two presses at once post one card', async () => {
  // Four windows at once, so the presses overlap the first one's check.
  const id = chatWith();
  const answers = await Promise.all([press(id), press(id), press(id), press(id)]);
  const posted = answers.filter((x) => x.status === 200 && !x.body.open);
  assert.equal(posted.length, 1, JSON.stringify(answers));
  assert.deepEqual(Object.keys(posted[0].body), ['cardId']);
  for (const other of answers.filter((x) => x !== posted[0])) {
    assert.ok((other.status === 409 && other.body.error === 'pressing') || (other.status === 200 && other.body.open === true
      && other.body.cardId === posted[0].body.cardId), JSON.stringify(other));
  }
  assert.equal(cardRows(id).length, 1);
});

test('a proposal that no longer holds posts nothing', async () => {
  const id = chatWith(P(), 'gone-00000009');
  const f = frames();
  try {
    const r = await press(id);
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'refused');
    assert.match(r.body.reason, /gone-00000009/);
    assert.deepEqual(store.listMessages(id), []);
    assert.equal(holdOf(id), undefined, 'the button stays ready');
    assert.deepEqual(f.widgetFrames(), []);
  } finally { f.close(); }
});

test('a reply being written refuses the press', async () => {
  const id = chatWith();
  mod._testing.askJobs.set(id, { status: 'running' });
  try {
    assert.deepEqual(await press(id), { status: 409, body: { error: 'busy' } });
    assert.deepEqual(store.listMessages(id), []);
  } finally { mod._testing.askJobs.delete(id); }
});

test('ids, the thread and the button: 400 and 404 before any store call', async () => {
  const id = chatWith();
  assert.deepEqual(await call('POST', '/api/ask/threads/nope/widgets/plans/buttons/build/press', {}), { status: 400, body: { error: 'invalid thread id' } });
  assert.deepEqual(await press(id, 'Bad!', 'build'), { status: 400, body: { error: 'invalid widget id' } });
  assert.deepEqual(await press(id, 'plans', 'Bad!'), { status: 400, body: { error: 'invalid button id' } });
  assert.deepEqual(await press('ask_00000000'), { status: 404, body: { error: 'thread not found' } });
  assert.deepEqual(await press(id, 'plans', 'other'), { status: 404, body: { error: 'no such button' } });
  assert.deepEqual(await press(id, 'notes', 'build'), { status: 404, body: { error: 'no such button' } });
  widgets.setWidgetHidden(id, 'plans', true, { tierOf: () => 3 });
  assert.deepEqual(await press(id), { status: 404, body: { error: 'no such button' } }, 'a hidden widget is not shown');
  assert.deepEqual(store.listMessages(id), []);
});

test("a card's outcome is recorded and each change sends a frame, with no flag set", async () => {
  const id = chatWith();
  const { cardId } = (await press(id)).body;
  const f = frames();
  try {
    mod._testing.flipCard(id, cardId, { state: 'started' });
    assert.deepEqual(holdOf(id), { card: cardId, state: 'starting' });
    assert.deepEqual(f.widgetFrames(), [{ type: 'ask-widgets', threadId: id, rev: widgets.readWidgetDoc(id).rev }]);
  } finally { f.close(); }
  const g = frames();
  try {
    mod._testing.flipCard(id, cardId, { state: 'scheduled' });
    assert.deepEqual(holdOf(id), { card: cardId, state: 'scheduled' });
    assert.deepEqual(g.widgetFrames(), [{ type: 'ask-widgets', threadId: id, rev: widgets.readWidgetDoc(id).rev }]);
  } finally { g.close(); }
});

test('after a decline a press supersedes the old card', async () => {
  const id = chatWith();
  const a = (await press(id)).body.cardId;
  mod._testing.flipCard(id, a, { state: 'dismissed' });
  assert.equal(holdOf(id), undefined, 'the decline released the button');
  const b = (await press(id)).body.cardId;
  assert.notEqual(a, b);
  const old = store.findCard(id, a).block;
  assert.equal(old.state, 'superseded');
  assert.equal(old.supersededBy, b);
  assert.equal(store.findCard(id, b).block.state, 'proposed');
  assert.deepEqual(holdOf(id), { card: b, state: 'waiting' });
  // A card of the button that started and failed is no proposal any more: a newer press leaves it as it is.
  mod._testing.flipCard(id, b, { state: 'started' });
  mod._testing.flipCard(id, b, { state: 'failed', error: 'no run' });
  assert.equal(holdOf(id), undefined, 'failed: ready');
  const c = (await press(id)).body.cardId;
  assert.equal(store.findCard(id, b).block.state, 'failed');
  assert.equal(store.findCard(id, b).block.supersededBy, undefined);
  assert.equal(store.findCard(id, a).block.supersededBy, b, 'an already superseded card keeps its newer card');
  assert.deepEqual(holdOf(id), { card: c, state: 'waiting' });
});

test("a button's proposal with replaces is refused at the press", async () => {
  const id = chatWith(P(button({ title: 'Build it', brief: 'Build the plans', replaces: 'card_00000001' })));
  const r = await press(id);
  assert.deepEqual([r.status, r.body], [409, { error: 'refused', reason: "replaces is only for the chat's own proposals" }]);
  assert.deepEqual(store.listMessages(id), []);
  assert.equal(holdOf(id), undefined);
});

test('a run sequence button: the card flips started with its sequence and the button becomes its row', async () => {
  const id = chatWith();
  const { cardId } = (await press(id)).body;
  mod._testing.flipCard(id, cardId, { state: 'started', sequenceId: 'seq_0123456789ab' });
  const doc = widgets.readWidgetDoc(id);
  assert.deepEqual(doc.holds, {});
  assert.deepEqual(doc.widgets[0].buttons, []);
  assert.deepEqual(doc.widgets[0].rows.at(-1), { bind: { group: 'seq_0123456789ab' }, label: 'Build it' });
});

test("the follower learns the run's pipeline id: the button becomes a live row of the run", async () => {
  const { EventEmitter } = await import('node:events');
  const mkOrch = () => { const o = new EventEmitter(); o.state = {}; o.getState = () => ({ ...o.state }); return o; };
  const id = chatWith();
  const { cardId } = (await press(id)).body;
  mod._testing.flipCard(id, cardId, { state: 'started', runId: 'uuid-WIDGET' });
  store.linkRun(id, { runId: 'uuid-WIDGET', cardId, origin: 'card' });
  // A sequence member's link has no card id (S16): it never swaps a button.
  store.linkRun(id, { runId: 'uuid-MEMBER', origin: 'sequence' });
  const member = mkOrch();
  mod._testing.attachAskFollower(member, { threadId: id, runId: 'uuid-MEMBER', cardId: null });
  member.emit('state', { id: '0a0b0c0d', status: 'running' });
  assert.deepEqual(holdOf(id), { card: cardId, state: 'starting' });
  const f = frames();
  const orch = mkOrch();
  try {
    mod._testing.attachAskFollower(orch, { threadId: id, runId: 'uuid-WIDGET', cardId });
    orch.emit('state', { id: '3f9a1c2e', status: 'running' });
    const doc = widgets.readWidgetDoc(id);
    assert.deepEqual(doc.holds, {});
    assert.deepEqual(doc.widgets[0].buttons, []);
    assert.deepEqual(doc.widgets[0].rows.at(-1), { bind: { run: '3f9a1c2e' }, label: 'Build it' });
    assert.deepEqual(f.widgetFrames(), [{ type: 'ask-widgets', threadId: id, rev: doc.rev }]);
  } finally {
    f.close();
    orch.emit('done', { status: 'stopped' });
    member.emit('done', { status: 'stopped' });
  }
});

test("a turn keeps the widget by id while its run's pipeline id lands: the run's row stays, the button does not come back, a press starts nothing", async () => {
  const { defaultWidgetDeps } = await import('../src/core/ask/widget-deps.mjs');
  const id = chatWith();
  const { cardId } = (await press(id)).body;
  mod._testing.flipCard(id, cardId, { state: 'started', runId: 'uuid-KEEP' });
  assert.deepEqual(holdOf(id), { card: cardId, state: 'starting' });
  const tools = defaultWidgetDeps({ threadId: id, env: { WORCA_ASK_WIDGETS: '1' } }).chatWidgets;
  // set_widgets reads the column and resolves { id: 'plans' } before its first await; the swap lands inside that await
  // (in classic mode the tool child is another process, so it can land at any time).
  const pending = tools.set({ widgets: [{ id: 'plans' }, { id: 'notes', title: 'Notes', rows: [{ label: 'One' }, { label: 'Two' }] }] },
    { turnOrigin: 'person' });
  widgets.swapButton(id, cardId, { run: '3f9a1c2e' });
  const r = await pending;
  assert.equal(r.ok, true, JSON.stringify(r));
  const doc = widgets.readWidgetDoc(id);
  const plans = doc.widgets.find((w) => w.id === 'plans');
  assert.deepEqual(plans.buttons, []);
  assert.deepEqual(plans.rows.at(-1), { bind: { run: '3f9a1c2e' }, label: 'Build it' });
  assert.deepEqual(doc.holds, {});
  assert.deepEqual(doc.widgets.map((w) => w.id).sort(), ['notes', 'plans']);
  assert.deepEqual(await press(id), { status: 404, body: { error: 'no such button' } });
  assert.equal(cardRows(id).length, 1, 'no second card, no second run');
});

/** A chat whose widget the person's own turn wrote: a press of its button starts the card (chat flow C5). */
const personChat = () => {
  const id = store.createThread({ title: 'chat' }).id;
  store.updateThread(id, { context: { pinned: true, projectKey } });
  widgets.writeWidgetList(id, canon(P()), { origin: 'person', whole: ['plans'], tierOf: () => 3 });
  return id;
};
/** Worca's starts, counted and never run. */
const countStarts = () => {
  const start = mod.autoStarter.start;
  const seen = [];
  mod.autoStarter.start = async (a) => { seen.push(a.cardId); return { started: true }; };
  return { seen, restore: () => { mod.autoStarter.start = start; } };
};

test("D20: a turn sends the widget whole with the button it read before the run's row landed: a press opens that card and starts nothing", async () => {
  const { defaultWidgetDeps } = await import('../src/core/ask/widget-deps.mjs');
  const id = personChat();
  const starts = countStarts();
  try {
    const first = await press(id);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const { cardId } = first.body;
    assert.deepEqual(starts.seen, [cardId], 'precondition: the person\'s own button starts at the press');
    mod._testing.flipCard(id, cardId, { state: 'started', runId: 'uuid-WHOLE', starting: null });
    const tools = defaultWidgetDeps({ threadId: id, env: { WORCA_ASK_WIDGETS: '1' } }).chatWidgets;
    const read = (await tools.get()).widgets.find((w) => w.id === 'plans');
    assert.deepEqual(read.buttons.map((b) => b.state), ['starting']);
    // The run's first state: the button becomes the run's row and its hold ends.
    widgets.swapButton(id, cardId, { run: '3f9a1c2e' });
    // The turn marks the rows done and sends the widget whole, as the tool says to change one widget, with the button it read.
    const resend = { id: 'plans', title: read.title, rows: read.rows.map((r) => ({ label: r.label, state: 'done' })),
      buttons: read.buttons.map((b) => ({ id: b.id, label: b.label, propose: b.propose })) };
    const set = await tools.set({ widgets: [resend] }, { turnOrigin: 'person' });
    assert.equal(set.ok, true, JSON.stringify(set));
    const doc = widgets.readWidgetDoc(id);
    assert.deepEqual([doc.widgets[0].buttons.map((b) => b.id), holdOf(id), doc.writers.plans], [['build'], undefined, 'person'],
      'precondition: the button is back, with no hold, as the person\'s');
    assert.deepEqual(await press(id), { status: 200, body: { cardId, open: true } });
    assert.deepEqual(starts.seen, [cardId], 'no second start');
    assert.equal(cardRows(id).length, 1, 'no second card');
    // The card is shown before the proposal is checked again: a scope that no longer holds still opens it.
    store.updateThread(id, { context: { pinned: true, projectKey: 'gone-00000009' } });
    assert.deepEqual(await press(id), { status: 200, body: { cardId, open: true } });
    store.updateThread(id, { context: { pinned: true, projectKey } });
    // A new proposal on that button is a new offer: its press posts its card and starts it; the started card stays.
    widgets.writeWidgetList(id, canon(P(button({ title: 'Build it', brief: 'Build the plans again' }))), { origin: 'person', whole: ['plans'], tierOf: () => 3 });
    const fresh = await press(id);
    assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
    assert.notEqual(fresh.body.cardId, cardId);
    assert.equal(fresh.body.open, undefined);
    assert.deepEqual(starts.seen, [cardId, fresh.body.cardId]);
    assert.deepEqual([store.findCard(id, cardId).block.state, store.findCard(id, cardId).block.supersededBy], ['started', undefined]);
  } finally { starts.restore(); }
});

test('D20: a card of the button that starts while a new press is checked: the press opens it and posts nothing', async () => {
  const id = chatWith();   // a woken turn's button: the press posts its card and starts nothing
  const a = (await press(id)).body.cardId;
  widgets.setHoldState(id, a, null);   // the hold is gone (a rewrite in another spelling drops it)
  // The route reads askInFlight twice: before the check and right after it. The card starts in that window.
  const jobs = mod._testing.askJobs;
  let reads = 0;
  const get = jobs.get;
  jobs.get = function (key) {
    if (key === id && ++reads === 2) mod._testing.flipCard(id, a, { state: 'started', runId: 'uuid-DURING' });
    return get.call(this, key);
  };
  let r;
  try { r = await press(id); } finally { delete jobs.get; }
  assert.deepEqual(r, { status: 200, body: { cardId: a, open: true } });
  assert.equal(cardRows(id).length, 1, 'no second card');
  assert.equal(store.findCard(id, a).block.state, 'started');
});

test('a button that changed or went while its proposal was checked: 409 changed, 404 no such button; nothing posted', async () => {
  // The route reads askInFlight twice: before the check and right after it. The second read is the window.
  const jobs = mod._testing.askJobs;
  const during = async (id, change) => {
    let reads = 0;
    const get = jobs.get;
    jobs.get = function (key) {
      if (key === id && ++reads === 2) change();
      return get.call(this, key);
    };
    try { return await press(id); } finally { delete jobs.get; }
  };
  const id = chatWith();
  const changed = await during(id, () => widgets.writeWidgetList(id, canon(P(button({ title: 'Build it', brief: 'Something else' }))), { tierOf: () => 3 }));
  assert.deepEqual(changed, { status: 409, body: { error: 'changed' } });
  assert.deepEqual(store.listMessages(id), []);
  assert.equal(holdOf(id), undefined);
  const gone = await during(id, () => widgets.writeWidgetList(id, [], { tierOf: () => 3 }));
  assert.deepEqual(gone, { status: 404, body: { error: 'no such button' } });
  assert.deepEqual(store.listMessages(id), []);
  const id2 = chatWith();
  const busy = await during(id2, () => jobs.set(id2, { status: 'running' }));
  jobs.delete(id2);
  assert.deepEqual(busy, { status: 409, body: { error: 'busy' } });
  assert.deepEqual(store.listMessages(id2), []);
});

test("a button's comment ids are parked on its card, as a turn's proposal does", async () => {
  const { seedPipeline } = await import('./helpers/db-seed.mjs');
  const diff = await import('../src/core/diff-comments.mjs');
  const PATCH = 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-a\n+b\n';
  const seeded = await seedPipeline(projectDir, { title: 'Prior run', status: 'done' });
  writeFileSync(join(seeded.dir, 'diff-patch.patch'), PATCH);
  const comment = diff.addDiffComment({ storeKey: seeded.key, pipelineId: seeded.id, patchText: PATCH,
    path: 'a.js', side: 'new', line: 1, body: 'fix me', author: 'user' });
  const id = chatWith(P(button({ title: 'Build it', brief: 'Build the plans', commentIds: [comment.id] })));
  const r = await press(id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(diff.peekPendingCardComments(r.body.cardId), [comment.id]);
});

test("a press while the same button's press is being checked: 409 pressing, one card", async () => {
  // Deterministic overlap: the route handler itself is called for the second press from inside the first press's
  // first askInFlight read, which comes after the first press took the button and before its proposal check.
  const PATH = '/api/ask/threads/:id/widgets/:widgetId/buttons/:buttonId/press';
  const layer = mod.app.router.stack.find((l) => l.route && l.route.path === PATH);
  assert.ok(layer, 'the press route is registered');
  const handler = layer.route.stack.at(-1).handle;
  const id = chatWith();
  const jobs = mod._testing.askJobs;
  const second = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  let inner = null;
  const get = jobs.get;
  jobs.get = function (key) {
    if (key === id && !inner) inner = handler({ params: { id, widgetId: 'plans', buttonId: 'build' }, headers: {}, body: {} }, second);
    return get.call(this, key);
  };
  let first;
  try { first = await press(id); } finally { delete jobs.get; }
  await inner;
  assert.equal(first.status, 200);
  assert.deepEqual([second.code, second.body], [409, { error: 'pressing' }]);
  assert.equal(cardRows(id).length, 1);
  // The key is released once the press is answered: the next press shows the open card.
  assert.deepEqual((await press(id)).body, { cardId: first.body.cardId, open: true });
});
