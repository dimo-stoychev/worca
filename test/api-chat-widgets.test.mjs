// test/api-chat-widgets.test.mjs — the widget routes and the `ask-widgets` signal (plan 01 C7, README S8): GET the
// chat's column, POST a fold or a hide. No flag gates them: `WORCA_FLAGS` is emptied before the server is imported.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appServer } from './helpers/app-server.mjs';
import { _resetForTests, prepare } from '../src/core/db.mjs';

const KEYS = ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_PROJECTS_ROOT', 'WORCA_IDENTITY_HEADER',
  'WORCA_IDENTITY_TRUSTED_PROXIES', 'WORCA_FLAGS', 'WORCA_AGENT_USER', 'WORCA_AGENT_HOME'];
let home, srv, base, prev, mod, store, widgets, checker;

before(async () => {
  home = await mkdtemp(join(tmpdir(), 'worca-cc-widgetsapi-'));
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

const call = async (method, path, body, headers = {}) => {
  const res = await fetch(`${base}${path}`, {
    method, headers: { 'Content-Type': 'application/json', connection: 'close', ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const frames = () => {
  const got = [];
  const ws = { OPEN: 1, readyState: 1, send: (t) => got.push(JSON.parse(t)) };
  mod._testing.sockets.add(ws);
  return { widgetFrames: () => got.filter((f) => f.type === 'ask-widgets'), close: () => mod._testing.sockets.delete(ws) };
};
const P = { id: 'plans', title: 'Plans', rows: [{ label: 'Draft', state: 'done' }, { label: 'Review' }] };
const Q = { id: 'notes', title: 'Notes', rows: [{ label: 'One' }, { label: 'Two' }] };
const canon = (...ws) => checker.checkWidgetInput({ widgets: ws }).widgets;
const tier3 = () => 3;
const newChat = (extra = {}) => store.createThread({ title: 'chat', ...extra }).id;
const updatedAt = (id) => prepare('SELECT updated_at FROM ask_threads WHERE id = ?').get(id).updated_at;

test('the widget routes answer with no flag set', async () => {
  const id = newChat();
  assert.equal(process.env.WORCA_FLAGS, undefined);
  const empty = await call('GET', `/api/ask/threads/${id}/widgets`);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body, { rev: 0, widgets: [], folded: [], hidden: [], holds: {}, groupFold: {}, writers: {} });
  widgets.writeWidgetList(id, canon(P), { tierOf: tier3 });
  assert.deepEqual(await call('POST', `/api/ask/threads/${id}/widgets/plans`, { folded: true }), { status: 200, body: { rev: 2 } },
    'the POST route answers too');
});

test('GET answers the document', async () => {
  const id = newChat();
  assert.deepEqual((await call('GET', `/api/ask/threads/${id}/widgets`)).body, { rev: 0, widgets: [], folded: [], hidden: [], holds: {}, groupFold: {}, writers: {} });
  widgets.writeWidgetList(id, canon(P), { tierOf: tier3 });
  const got = await call('GET', `/api/ask/threads/${id}/widgets`);
  assert.equal(got.status, 200);
  assert.deepEqual(got.body, { rev: 1, widgets: canon(P), folded: [], hidden: [], holds: {}, groupFold: {}, writers: {} });
  widgets.setWidgetHidden(id, 'plans', true, { tierOf: tier3 });
  assert.deepEqual((await call('GET', `/api/ask/threads/${id}/widgets`)).body, { rev: 2, widgets: [], folded: [], hidden: ['plans'], holds: {}, groupFold: {}, writers: {} },
    'hidden answers ids only');
});

test('the thread first: a bad id is 400, an unknown thread 404, before any store call', async () => {
  for (const [method, path, body] of [['GET', '/api/ask/threads/nope/widgets'], ['POST', '/api/ask/threads/nope/widgets/plans', { folded: true }],
    ['POST', '/api/ask/threads/nope/widgets/groups/run:1a2b3c4d', { folded: true }], ['GET', '/api/ask/threads/nope/follows']]) {
    const bad = await call(method, path, body);
    assert.equal(bad.status, 400, `${method} ${path}`);
    assert.deepEqual(bad.body, { error: 'invalid thread id' });
  }
  for (const [method, path, body] of [['GET', '/api/ask/threads/ask_ffffffff/widgets'], ['POST', '/api/ask/threads/ask_ffffffff/widgets/plans', { folded: true }],
    ['POST', '/api/ask/threads/ask_ffffffff/widgets/Plans', { nope: 1 }], ['POST', '/api/ask/threads/ask_ffffffff/widgets/groups/run:1a2b3c4d', { folded: true }],
    ['POST', '/api/ask/threads/ask_ffffffff/widgets/groups/nope', { nope: 1 }], ['GET', '/api/ask/threads/ask_ffffffff/follows']]) {
    const gone = await call(method, path, body);
    assert.equal(gone.status, 404, `${method} ${path}`);
    assert.deepEqual(gone.body, { error: 'thread not found' });
  }
});

test('fold and hide', async () => {
  const id = newChat();
  widgets.writeWidgetList(id, canon(P, Q), { tierOf: tier3 });
  const sock = frames();
  try {
    const fold = await call('POST', `/api/ask/threads/${id}/widgets/plans`, { folded: true });
    assert.equal(fold.status, 200);
    assert.deepEqual(fold.body, { rev: 2 });
    assert.deepEqual(sock.widgetFrames(), [{ type: 'ask-widgets', threadId: id, rev: 2 }]);
    const same = await call('POST', `/api/ask/threads/${id}/widgets/plans`, { folded: true });
    assert.deepEqual(same, { status: 200, body: { rev: 2 } });
    assert.equal(sock.widgetFrames().length, 1, 'no change, no frame');
    assert.deepEqual(widgets.readWidgetDoc(id).folded, ['plans']);
    const unfold = await call('POST', `/api/ask/threads/${id}/widgets/plans`, { folded: false });
    assert.deepEqual(unfold.body, { rev: 3 });
    const hide = await call('POST', `/api/ask/threads/${id}/widgets/plans`, { hidden: true });
    assert.deepEqual(hide.body, { rev: 4 });
    assert.deepEqual((await call('GET', `/api/ask/threads/${id}/widgets`)).body.hidden, ['plans']);
    const show = await call('POST', `/api/ask/threads/${id}/widgets/plans`, { hidden: false });
    assert.deepEqual(show.body, { rev: 5 });
    assert.deepEqual((await call('GET', `/api/ask/threads/${id}/widgets`)).body.widgets.map((w) => w.id), ['notes', 'plans']);
    assert.deepEqual(sock.widgetFrames().map((f) => f.rev), [2, 3, 4, 5]);
    // A widget that is not there: nothing changes, no frame.
    assert.deepEqual((await call('POST', `/api/ask/threads/${id}/widgets/other`, { folded: true })).body, { rev: 5 });
    assert.equal(sock.widgetFrames().length, 4);
    // Hide, then an accepted write by the chat: Undo is gone.
    await call('POST', `/api/ask/threads/${id}/widgets/plans`, { hidden: true });
    widgets.writeWidgetList(id, canon({ ...Q, title: 'Notes 2' }), { tierOf: tier3 });
    const rev = widgets.readWidgetDoc(id).rev;
    const gone = await call('POST', `/api/ask/threads/${id}/widgets/plans`, { hidden: false });
    assert.equal(gone.status, 409);
    assert.deepEqual(gone.body, { error: 'gone' });
    assert.equal(widgets.readWidgetDoc(id).rev, rev);
    assert.equal(sock.widgetFrames().length, 5, 'only the hide sent a frame');
  } finally { sock.close(); }
});

test('bodies', async () => {
  const id = newChat();
  widgets.writeWidgetList(id, canon(P), { tierOf: tier3 });
  const rev = widgets.readWidgetDoc(id).rev;
  const want = { error: 'send { folded: true or false } or { hidden: true or false }' };
  for (const body of [{ folded: true, hidden: true }, {}, { folded: 'yes' }, { hidden: 1 }, { folded: true, other: 1 }, [true]]) {
    const r = await call('POST', `/api/ask/threads/${id}/widgets/plans`, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual(r.body, want, JSON.stringify(body));
  }
  for (const widgetId of ['Plans', '1plans', 'a'.repeat(33)]) {
    const r = await call('POST', `/api/ask/threads/${id}/widgets/${widgetId}`, { folded: true });
    assert.equal(r.status, 400, widgetId);
    assert.deepEqual(r.body, { error: 'invalid widget id' });
  }
  assert.equal(widgets.readWidgetDoc(id).rev, rev);
});

test('another person\'s chat is 404', async () => {
  const saved = { h: process.env.WORCA_IDENTITY_HEADER, p: process.env.WORCA_IDENTITY_TRUSTED_PROXIES };
  process.env.WORCA_IDENTITY_HEADER = 'x-test-user';
  process.env.WORCA_IDENTITY_TRUSTED_PROXIES = '127.0.0.1,::1';
  try {
    const id = newChat({ createdBy: 'ada@example.com' });
    widgets.writeWidgetList(id, canon(P), { tierOf: tier3 });
    const bob = { 'x-test-user': 'bob@example.com' };
    for (const [method, path, body] of [['GET', `/api/ask/threads/${id}/widgets`], ['POST', `/api/ask/threads/${id}/widgets/plans`, { folded: true }],
      ['POST', `/api/ask/threads/${id}/widgets/groups/run:1a2b3c4d`, { folded: true }], ['GET', `/api/ask/threads/${id}/follows`]]) {
      const r = await call(method, path, body, bob);
      assert.equal(r.status, 404, `${method} ${path}`);
      assert.deepEqual(r.body, { error: 'thread not found' });
    }
    assert.deepEqual(widgets.readWidgetDoc(id).folded, []);
    assert.deepEqual(widgets.readWidgetDoc(id).groupFold, {});
    const ada = await call('GET', `/api/ask/threads/${id}/widgets`, undefined, { 'x-test-user': 'ada@example.com' });
    assert.equal(ada.status, 200);
    assert.deepEqual(ada.body.widgets.map((w) => w.id), ['plans']);
  } finally {
    for (const [k, v] of [['WORCA_IDENTITY_HEADER', saved.h], ['WORCA_IDENTITY_TRUSTED_PROXIES', saved.p]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});

test('a fold bumps no Last activity', async () => {
  const id = newChat();
  widgets.writeWidgetList(id, canon(P), { tierOf: tier3 });
  const before = updatedAt(id);
  assert.equal((await call('POST', `/api/ask/threads/${id}/widgets/plans`, { folded: true })).status, 200);
  assert.equal((await call('POST', `/api/ask/threads/${id}/widgets/plans`, { hidden: true })).status, 200);
  assert.equal(updatedAt(id), before);
  assert.ok(!('widgets' in store.getThread(id)));
});

test('run groups (chat flow C11): POST folds or opens a group; GET carries the folds', async () => {
  const id = newChat();
  const sock = frames();
  const KEY = 'card:card_1a2b3c4d';
  try {
    const fold = await call('POST', `/api/ask/threads/${id}/widgets/groups/${KEY}`, { folded: true });
    assert.deepEqual(fold, { status: 200, body: { rev: 1 } });
    assert.deepEqual(sock.widgetFrames(), [{ type: 'ask-widgets', threadId: id, rev: 1 }]);
    const same = await call('POST', `/api/ask/threads/${id}/widgets/groups/${encodeURIComponent(KEY)}`, { folded: true });
    assert.deepEqual(same, { status: 200, body: { rev: 1 } }, 'an encoded key is the same key');
    assert.equal(sock.widgetFrames().length, 1, 'no change, no frame');
    const open = await call('POST', `/api/ask/threads/${id}/widgets/groups/${KEY}`, { folded: false });
    assert.deepEqual(open.body, { rev: 2 });
    await call('POST', `/api/ask/threads/${id}/widgets/groups/seq:seq_0123456789ab:2`, { folded: true });   // a sequence's run
    const got = (await call('GET', `/api/ask/threads/${id}/widgets`)).body;
    assert.deepEqual(got.groupFold, { [KEY]: 'open', 'seq:seq_0123456789ab:2': 'folded' });
    assert.deepEqual(sock.widgetFrames().map((f) => f.rev), [1, 2, 3]);
  } finally { sock.close(); }
  const rev = widgets.readWidgetDoc(id).rev;
  for (const key of ['nope', 'card:card_1A2B3C4D', 'run:1a2b3c4', 'seq:seq_0123', 'plans']) {
    const r = await call('POST', `/api/ask/threads/${id}/widgets/groups/${key}`, { folded: true });
    assert.equal(r.status, 400, key);
    assert.deepEqual(r.body, { error: 'invalid group key' }, key);
  }
  for (const body of [{}, { folded: 'yes' }, { hidden: true }, { folded: true, other: 1 }, [true]]) {
    const r = await call('POST', `/api/ask/threads/${id}/widgets/groups/run:1a2b3c4d`, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual(r.body, { error: 'send { folded: true or false }' }, JSON.stringify(body));
  }
  assert.equal(widgets.readWidgetDoc(id).rev, rev);
});

test('who wrote each widget (chat flow C11): set_widgets stores its turn\'s origin; GET carries it', async () => {
  const { defaultWidgetDeps } = await import('../src/core/ask/widget-deps.mjs');
  const id = newChat();
  const tools = defaultWidgetDeps({ threadId: id, env: { WORCA_ASK_WIDGETS: '1' } }).chatWidgets;
  assert.equal((await tools.set({ widgets: [P] }, { turnOrigin: 'person' })).ok, true);
  assert.deepEqual((await call('GET', `/api/ask/threads/${id}/widgets`)).body.writers, { plans: 'person' });
  assert.equal((await tools.set({ widgets: [{ id: 'plans' }, Q] }, { turnOrigin: 'event' })).ok, true);
  assert.deepEqual((await call('GET', `/api/ask/threads/${id}/widgets`)).body.writers, { plans: 'person', notes: 'event' },
    'a widget kept by id keeps its writer');
  assert.equal((await tools.set({ widgets: [{ ...P, title: 'Plans 2' }, { id: 'notes' }] }, {})).ok, true);
  assert.deepEqual((await call('GET', `/api/ask/threads/${id}/widgets`)).body.writers, { plans: 'event', notes: 'event' },
    'no origin is an event');
});
