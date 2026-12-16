// test/design-chat-thread.test.mjs
// Design P5 Task 2: a design points at one chat (designs.thread_id), a plain thread with no mode. POST /api/design
// makes it untitled (its first message titles it as any chat's; the design keeps its brief's name), POST /api/ask/threads
// {mode:'design', designId} recreates it (a plain thread titled from the design) once Settings › Delete all chat history
// removed it, DELETE /api/design/:id keeps it, and a design's total is its builds plus its chat. One in-process server on the mock engine (test/helpers/design-chat-boot.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootDesignChat } from './helpers/design-chat-boot.mjs';

const { call, mod, openWs, waitFrame } = await bootDesignChat(after);
// After the boot, so these open the boot's WORCA_HOME.
const { designIdForThread } = await import('../src/core/design/chat-thread.mjs');
const { getDesign } = await import('../src/core/design/store.mjs');
const { getDb } = await import('../src/core/db.mjs');
test('POST /api/design makes an untitled plain chat its design points at: its first message titles it', async () => {
  const r = await call('POST', '/api/design', { kind: 'web', title: 'ShipRadar' });
  assert.equal(r.status, 201);
  const t = (await call('GET', `/api/ask/threads/${r.body.threadId}`)).body.thread;
  assert.deepEqual([t.mode ?? null, t.title, t.context.pinned, t.designId], [null, null, false, r.body.design.id]);
  assert.equal(designIdForThread(t.id), r.body.design.id);
});
test('POST /api/ask/threads mode design: only for a design whose chat is gone', async () => {
  assert.equal((await call('POST', '/api/ask/threads', { mode: 'design' })).status, 404);
  const d = (await call('POST', '/api/design', { kind: 'web', title: 'A' })).body;
  const again = await call('POST', '/api/ask/threads', { mode: 'design', designId: d.design.id });
  assert.deepEqual([again.status, again.body.threadId], [409, d.threadId]);
  await call('DELETE', '/api/ask/threads');                         // Settings › Delete all chat history
  assert.equal((await call('GET', `/api/design/${d.design.id}`)).status, 200, 'the design survives');
  const made = await call('POST', '/api/ask/threads', { mode: 'design', designId: d.design.id });
  assert.equal(made.status, 201);
  assert.deepEqual([made.body.thread.mode ?? null, made.body.thread.title], [null, 'A'], 'a plain titled chat');
  assert.equal(getDesign(d.design.id).threadId, made.body.thread.id);
});
test('DELETE /api/design/:id keeps its chat, a plain chat with no design', async () => {
  const d = (await call('POST', '/api/design', { kind: 'web', title: 'B' })).body;
  assert.equal((await call('DELETE', `/api/design/${d.design.id}`)).status, 200);
  const r = await call('GET', `/api/ask/threads/${d.threadId}`);
  assert.equal(r.status, 200, 'the chat stays');
  assert.deepEqual([r.body.thread.title ?? null, r.body.thread.designId], [null, undefined]);
  assert.equal(designIdForThread(d.threadId), null);
});
test('a design total is builds plus chat', async () => {
  const d = (await call('POST', '/api/design', { kind: 'web', title: 'C' })).body;
  getDb().prepare('INSERT INTO design_cost_ledger (design_id, amount_usd, ts) VALUES (?, 4.2, ?)').run(d.design.id, Date.now());
  getDb().prepare('UPDATE ask_threads SET totals = ? WHERE id = ?').run(JSON.stringify({ costUsd: 0.5 }), d.threadId);
  const row = (await call('GET', '/api/design')).body.find((x) => x.id === d.design.id);
  assert.equal(row.costUsd, 4.7);
  assert.equal((await call('GET', `/api/design/${d.design.id}`)).body.design.costUsd, 4.7);
});

// Guards the rows above leave open (mutation check).
const { createDesignThread } = await import('../src/core/design/chat-thread.mjs');

test('a Design-button design renamed before its chat has a title names the chat too, so the title call changes nothing', async () => {
  const d = (await call('POST', '/api/design', { kind: 'web', title: 'First' })).body;
  assert.equal((await call('PATCH', `/api/design/${d.design.id}`, { title: 'Picked' })).status, 200);
  assert.equal((await call('GET', `/api/ask/threads/${d.threadId}`)).body.thread.title, 'Picked');
});
const deleteChat = async (threadId) => assert.equal((await call('DELETE', `/api/ask/threads/${threadId}`)).status, 200);

test('a design in a project gets its thread scoped to that project', () => {
  const t = createDesignThread({ design: { title: 'P', projectKey: 'shop-00000001' }, by: 'local' });
  assert.deepEqual([t.mode ?? null, t.title, t.context], [null, 'P', { pinned: true, projectKey: 'shop-00000001' }]);
});
test('a design whose chat is gone counts no chat spend', async () => {
  const d = (await call('POST', '/api/design', { kind: 'web', title: 'E' })).body;
  getDb().prepare('INSERT INTO design_cost_ledger (design_id, amount_usd, ts) VALUES (?, 1.25, ?)').run(d.design.id, Date.now());
  await deleteChat(d.threadId);
  assert.equal((await call('GET', '/api/design')).body.find((x) => x.id === d.design.id).costUsd, 1.25);
  assert.equal((await call('GET', `/api/design/${d.design.id}`)).body.design.costUsd, 1.25);
});
test('POST /api/ask/threads mode design: 404 while the design flag is off', async () => {
  const d = (await call('POST', '/api/design', { kind: 'web', title: 'F' })).body;
  await deleteChat(d.threadId);
  const prev = process.env.WORCA_FLAGS;
  process.env.WORCA_FLAGS = '-design';
  try {
    const off = await call('POST', '/api/ask/threads', { mode: 'design', designId: d.design.id });
    assert.deepEqual([off.status, off.body], [404, { error: 'not found' }]);
  } finally { process.env.WORCA_FLAGS = prev; }
  assert.equal((await call('POST', '/api/ask/threads', { mode: 'design', designId: d.design.id })).status, 201);
});
test('POST /api/ask/threads mode design: another person\'s design reads 404', async () => {
  const prev = { header: process.env.WORCA_IDENTITY_HEADER, proxies: process.env.WORCA_IDENTITY_TRUSTED_PROXIES };
  process.env.WORCA_IDENTITY_HEADER = 'x-test-user';
  process.env.WORCA_IDENTITY_TRUSTED_PROXIES = '127.0.0.1,::1';
  try {
    const alice = { 'x-test-user': 'alice@example.com' };
    const bob = { 'x-test-user': 'bob@example.com' };
    const c = await call('POST', '/api/design', { kind: 'web', title: 'G' }, alice);
    assert.equal(c.status, 201);
    assert.equal(c.body.design.createdBy, 'alice@example.com');
    assert.equal((await call('DELETE', `/api/ask/threads/${c.body.threadId}`, undefined, alice)).status, 200);
    const asBob = await call('POST', '/api/ask/threads', { mode: 'design', designId: c.body.design.id }, bob);
    assert.deepEqual([asBob.status, asBob.body], [404, { error: 'design not found' }]);
    assert.equal((await call('POST', '/api/ask/threads', { mode: 'design', designId: c.body.design.id }, alice)).status, 201);
  } finally {
    for (const [k, v] of [['WORCA_IDENTITY_HEADER', prev.header], ['WORCA_IDENTITY_TRUSTED_PROXIES', prev.proxies]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});

// Several designs per chat (v110): the active design, the chat's list, a tool's target, the per-chat open build.
const cht = await import('../src/core/design/chat-thread.mjs');
const dstore = await import('../src/core/design/store.mjs');
const askStore = await import('../src/core/ask/store.mjs');
const seedChat = () => askStore.createThread({ title: 'several' });
const seedDesign = (threadId, title, createdAt, kind = 'web') => {
  const d = dstore.createDesign({ kind, title, threadId });
  getDb().prepare('UPDATE designs SET created_at = ? WHERE id = ?').run(createdAt, d.id);
  return d;
};

test('designIdForThread: the stored pick while it is the chat\'s, else the newest, else null', () => {
  const t = seedChat();
  assert.equal(cht.designIdForThread(t.id), null, 'no design');
  const a = seedDesign(t.id, 'A', '2026-01-01T00:00:00.000Z');
  assert.equal(cht.designIdForThread(t.id), a.id, 'one design, no pick');
  const b = seedDesign(t.id, 'B', '2026-02-01T00:00:00.000Z');
  assert.equal(cht.designIdForThread(t.id), b.id, 'two designs, no pick: the newest');
  askStore.setActiveDesign(t.id, a.id);
  assert.equal(cht.designIdForThread(t.id), a.id, 'the pick: the older');
  const other = seedChat();
  const foreign = seedDesign(other.id, 'X', '2026-03-01T00:00:00.000Z');
  askStore.setActiveDesign(t.id, foreign.id);
  assert.equal(cht.designIdForThread(t.id), b.id, 'a pick of another chat: this chat\'s newest');
  askStore.setActiveDesign(t.id, 'd_00000000dead');
  assert.equal(cht.designIdForThread(t.id), b.id, 'a deleted pick: the newest');
  assert.equal(cht.designIdForThread(''), null);
  assert.equal(cht.designIdForThread(42), null);
});

test('designIdsForThread and designsForThread list the chat\'s designs oldest first, and nothing of another chat', () => {
  const t = seedChat();
  const b = seedDesign(t.id, 'Second', '2026-02-01T00:00:00.000Z', 'pitch');
  const a = seedDesign(t.id, 'First', '2026-01-01T00:00:00.000Z');
  seedDesign(seedChat().id, 'Elsewhere', '2026-01-15T00:00:00.000Z');
  assert.deepEqual(cht.designIdsForThread(t.id), [a.id, b.id]);
  assert.deepEqual(cht.designsForThread(t.id), [{ id: a.id, title: 'First', kind: 'web' }, { id: b.id, title: 'Second', kind: 'pitch' }]);
  assert.deepEqual([cht.designIdsForThread(''), cht.designsForThread(null)], [[], []]);
});

test('selectThreadDesign: active by default; a listed id; refusals', () => {
  const t = seedChat();
  assert.deepEqual(cht.selectThreadDesign(t.id), { ok: false, code: 'NO_DESIGN', error: 'this chat has no design' });
  const a = seedDesign(t.id, 'A', '2026-01-01T00:00:00.000Z');
  const b = seedDesign(t.id, 'B', '2026-02-01T00:00:00.000Z');
  for (const none of [undefined, null, '']) assert.deepEqual(cht.selectThreadDesign(t.id, none), { ok: true, id: b.id });
  assert.deepEqual(cht.selectThreadDesign(t.id, a.id), { ok: true, id: a.id });
  const bad = { ok: false, code: 'BAD_INPUT', error: 'designId must be a design id (d_ and 12 hex digits)' };
  for (const v of ['x', 42, 'd_ABCDEF012345']) assert.deepEqual(cht.selectThreadDesign(t.id, v), bad, String(v));
  const foreign = seedDesign(seedChat().id, 'X', '2026-03-01T00:00:00.000Z');
  assert.deepEqual(cht.selectThreadDesign(t.id, foreign.id), { ok: false, code: 'NOT_IN_CHAT', error: `design ${foreign.id} is not a design of this chat` });
});

test('openBuildInThread: an open or paused build on any design of the chat; exceptDesignId skips it; a done build is not open', () => {
  const t = seedChat();
  const a = seedDesign(t.id, 'A', '2026-01-01T00:00:00.000Z');
  const b = seedDesign(t.id, 'B', '2026-02-01T00:00:00.000Z');
  assert.equal(cht.openBuildInThread(t.id), null, 'no build');
  const ba = dstore.createBuild({ designId: a.id, kind: 'first', brief: 'a page' });
  dstore.updateBuild(ba.id, { status: 'done' });
  assert.equal(cht.openBuildInThread(t.id), null, 'a done build is not open');
  const bb = dstore.createBuild({ designId: b.id, kind: 'first', brief: 'a deck' });
  const open = cht.openBuildInThread(t.id);
  assert.deepEqual([open.designId, open.title, open.build.id], [b.id, 'B', bb.id]);
  assert.equal(cht.openBuildInThread(t.id, { exceptDesignId: b.id }), null, 'its own build is skipped');
  dstore.updateBuild(bb.id, { status: 'paused' });
  assert.equal(cht.openBuildInThread(t.id, { exceptDesignId: a.id }).build.status, 'paused', 'paused counts');
  dstore.updateBuild(bb.id, { status: 'stopped' });
  assert.equal(cht.openBuildInThread(t.id), null);
});

test('attachDesignToThread points the design at the chat and makes it active, all or nothing', () => {
  const t = seedChat();
  const first = seedDesign(t.id, 'First', '2026-01-01T00:00:00.000Z');
  const home = seedChat();
  const d = seedDesign(home.id, 'Moved', '2025-01-01T00:00:00.000Z');
  const row = cht.attachDesignToThread(d.id, t.id);
  assert.equal(row.threadId, t.id);
  assert.equal(getDesign(d.id).threadId, t.id);
  assert.equal(askStore.getThread(t.id).activeDesignId, d.id, 'the attached design is active, older or not');
  assert.equal(cht.designIdForThread(t.id), d.id);
  assert.notEqual(first.id, d.id);
  assert.throws(() => cht.attachDesignToThread(d.id, 'ask_0000dead'), /thread not found/);
  assert.equal(getDesign(d.id).threadId, t.id, 'rolled back: the design still points at its chat');
});

test('POST /api/design for a second design: the Library start makes its own chat with that design active', async () => {
  const first = (await call('POST', '/api/design', { kind: 'web', title: 'One' })).body;
  const second = (await call('POST', '/api/design', { kind: 'web', title: 'Two' })).body;
  assert.notEqual(first.threadId, second.threadId, 'a chat of its own');
  assert.equal(askStore.getThread(second.threadId).activeDesignId, second.design.id, 'the pick is written');
  assert.equal(askStore.getThread(first.threadId).activeDesignId, first.design.id);
});

test('DELETE of the active design of a two-design chat: the chat falls back to the other, and a design-attached frame names it', async () => {
  const d = (await call('POST', '/api/design', { kind: 'web', title: 'Kept' })).body;
  const extra = dstore.createDesign({ kind: 'web', title: 'Gone', threadId: d.threadId });
  cht.attachDesignToThread(extra.id, d.threadId);
  assert.equal(cht.designIdForThread(d.threadId), extra.id, 'precondition: the new one is active');
  const frames = [];
  await openWs((f) => frames.push(f));
  assert.equal((await call('DELETE', `/api/design/${extra.id}`)).status, 200);
  const f = await waitFrame(frames, (x) => x.type === 'design-attached' && x.threadId === d.threadId);
  assert.deepEqual(f, { type: 'design-attached', threadId: d.threadId, designId: d.design.id });
  assert.equal(askStore.getThread(d.threadId).activeDesignId, null, 'the stale pick is cleared');
  assert.equal((await call('GET', `/api/ask/threads/${d.threadId}`)).body.thread.designId, d.design.id);
});

test('DELETE of the last design: the frame\'s designId is null', async () => {
  const d = (await call('POST', '/api/design', { kind: 'web', title: 'Only' })).body;
  const frames = [];
  await openWs((f) => frames.push(f));
  assert.equal((await call('DELETE', `/api/design/${d.design.id}`)).status, 200);
  const f = await waitFrame(frames, (x) => x.type === 'design-attached' && x.threadId === d.threadId);
  assert.deepEqual(f, { type: 'design-attached', threadId: d.threadId, designId: null });
});
