// test/ask-api-chat-widgets-turn.test.mjs
// Plan 01 C9 at the server (01-3): startAskTurn hands the widgets switch to the turn once — the tools, the Widgets
// section, the context line; on in every chat but the workflow editor's, with no flag set — and the turn's origin (a
// person's message, an event); a set_widgets that changed the column becomes one `ask-widgets` frame; under agent
// isolation askAgentRelay builds the tools in the server. Boot = test/ask-api-agent-always.test.mjs (WORCA_MOCK; the turn read from _testing.askJobs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';

useTempHome(after);

let homeDir, prevHome, srv, base, mod, widgets, checker, conversations;
const JSONH = { 'Content-Type': 'application/json' };
const MODEL = { model: 'claude-opus-5-5', effort: 'high' };
const post = (p, body, headers = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { ...JSONH, ...headers }, body: JSON.stringify(body) });
const idle = async () => {
  for (let i = 0; i < 500 && [...mod._testing.askJobs.values()].some((j) => j.status === 'running'); i++) await new Promise((r) => setTimeout(r, 10));
};
/** The turn of the job that answers `messageId` (a chat's later turn replaces its job). */
const turnOf = async (threadId, pred = () => true) => {
  for (let i = 0; i < 500; i++) {
    const t = mod._testing.askJobs.get(threadId)?.turn;
    if (t && pred(t)) return t;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('no turn');
};
const P = { id: 'plans', title: 'Plans', rows: [{ label: 'Draft', state: 'done' }, { label: 'Review' }] };

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-askwidgets-'));
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  delete process.env.WORCA_FLAGS;   // no flag gates widgets
  mod = await import('../ui/server.mjs');
  widgets = await import('../src/core/chat-widgets/store.mjs');
  checker = await import('../src/shared/chat-widgets/check.mjs');
  conversations = await import('../src/core/chat/conversations.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});

after(async () => {
  for (const [, job] of mod._testing.askJobs) { try { job.turn?.stop?.(); } catch { /* reap */ } }
  if (srv) await Promise.race([
    new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
    new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
  ]);
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  delete process.env.WORCA_MOCK;
  delete process.env.WORCA_FLAGS;
  await rm(homeDir, { recursive: true, force: true });
});

/** A chat with one stored widget, one message from the person, its turn. */
async function personTurn(body = {}, { stored = true } = {}) {
  await idle();
  const { thread } = await (await post('/api/ask/threads', body)).json();
  if (stored) widgets.writeWidgetList(thread.id, checker.checkWidgetInput({ widgets: [P] }).widgets, { tierOf: () => 3 });
  const r = await post(`/api/ask/threads/${thread.id}/messages`, { text: 'hi', ...MODEL, context: { view: 'chat', pinned: false } });
  assert.equal(r.status, 202, await r.text());
  const turn = await turnOf(thread.id);
  await idle();
  return { thread, turn };
}

const hasAll = (turn, what) => {
  assert.equal(turn.widgets, true, `${what}: the switch`);
  assert.match(turn.systemPrompt, /\n## Widgets\n/, `${what}: the section`);
  assert.match(turn.prompt, /widgets: plans "Plans"/, `${what}: the context line`);
};

test('a person\'s turn, with no flag set: widgets on, origin person, the section and the line', async () => {
  assert.equal(process.env.WORCA_FLAGS, undefined);
  const { turn } = await personTurn();
  hasAll(turn, 'a person\'s turn');
  assert.equal(turn.turnOrigin, 'person');
});

test('a chat bound to a channel gets them', async () => {
  await idle();
  const { thread } = await (await post('/api/ask/threads', {})).json();
  conversations.createConversation({ plugin: 'telegram-chat', channelId: 'main', platform: 'telegram', parentChatId: 'C1', chatId: `T-${thread.id}`,
    ownerUserId: 'U1', worcaIdentity: 'local', askThreadId: thread.id });
  widgets.writeWidgetList(thread.id, checker.checkWidgetInput({ widgets: [P] }).widgets, { tierOf: () => 3 });
  const r = await post(`/api/ask/threads/${thread.id}/messages`, { text: 'hi', ...MODEL, context: { view: 'chat', pinned: false } });
  assert.equal(r.status, 202, await r.text());
  const turn = await turnOf(thread.id);
  await idle();
  hasAll(turn, 'a channel-bound chat');
  assert.equal(turn.turnOrigin, 'person');
});

test('the workflow editor\'s chat (composer mode) does not get them', async () => {
  await idle();
  const { thread } = await (await post('/api/ask/threads', { mode: 'composer' })).json();
  widgets.writeWidgetList(thread.id, checker.checkWidgetInput({ widgets: [P] }).widgets, { tierOf: () => 3 });
  const composer = { sessionId: 'cs_ab12cd34', docToken: 'd_ab12cd34', graph: { name: 'x', nodes: [], wires: [] }, selection: null, drafts: [] };
  const r = await post(`/api/ask/threads/${thread.id}/messages`, { text: 'Build a workflow', ...MODEL, context: {}, composer });
  assert.equal(r.status, 202, await r.text());
  const turn = await turnOf(thread.id);
  await idle();
  assert.equal(turn.widgets, false);
  assert.doesNotMatch(turn.systemPrompt, /## Widgets/);
  assert.doesNotMatch(turn.prompt, /widgets: plans/);
});

test('an event turn is origin event', async () => {
  const { thread, turn: first } = await personTurn();
  const r = await mod._testing.startScopeEventTurn(thread.id, { text: '[worca event] something happened', notice: 'Something happened.' });
  assert.ok(r && r.assistantMessageId, JSON.stringify(r));
  const turn = await turnOf(thread.id, (t) => t !== first);
  await idle();
  assert.equal(turn.turnOrigin, 'event');
  assert.equal(turn.widgets, true, 'the event turn has the tools; only `show` is refused to it');
});

test('every tool write that changed the column sends ask-widgets', async () => {
  const { thread, turn } = await personTurn({}, { stored: false });
  const got = [];
  const ws = { OPEN: 1, readyState: 1, send: (t) => got.push(JSON.parse(t)) };
  mod._testing.sockets.add(ws);
  try {
    turn.deps.onWidgetMutation({ rev: 4 });
    assert.deepEqual(got.filter((f) => f.type === 'ask-widgets'), [{ type: 'ask-widgets', threadId: thread.id, rev: 4 }]);
    turn.deps.onWidgetMutation({ rev: 5 });
    assert.deepEqual(got.filter((f) => f.type === 'ask-widgets').map((f) => f.rev), [4, 5]);
  } finally { mod._testing.sockets.delete(ws); }
});

test('agent isolation: askAgentRelay builds the widget tools in the server only when the turn has them', async () => {
  await idle();
  const { thread } = await (await post('/api/ask/threads', {})).json();
  const names = async (o) => {
    const relay = mod._testing.askAgentRelay({ threadId: thread.id, reader: null, ...o });
    try {
      const line = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      const r = await post('/api/ask/relay', { line }, { 'x-worca-relay': relay.token });
      assert.equal(r.status, 200, await r.clone().text());
      const out = (await r.json()).out.map((l) => JSON.parse(l)).find((m) => m.id === 1);
      return out.result.tools.map((t) => t.name);
    } finally { relay.dispose(); }
  };
  const on = await names({ widgets: true, turnOrigin: 'person' });
  assert.ok(on.includes('set_widgets') && on.includes('get_widgets'), on.join(','));
  const off = await names({});
  assert.ok(!off.includes('set_widgets') && !off.includes('get_widgets'));
  // The origin is the relay's argument: a person's turn may bring a widget back (`show`), an event's may not.
  const show = async (turnOrigin) => {
    const relay = mod._testing.askAgentRelay({ threadId: thread.id, reader: null, widgets: true, turnOrigin });
    try {
      const line = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'set_widgets', arguments: { widgets: [P], show: ['plans'] } } });
      const r = await post('/api/ask/relay', { line }, { 'x-worca-relay': relay.token });
      return JSON.parse((await r.json()).out.map((l) => JSON.parse(l)).find((m) => m.id === 2).result.content[0].text);
    } finally { relay.dispose(); }
  };
  assert.equal((await show('person')).ok, true);
  assert.deepEqual((await show(null)).errors.map((e) => e.code), ['show_not_asked']);
});
