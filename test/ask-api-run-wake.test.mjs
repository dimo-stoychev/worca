// test/ask-api-run-wake.test.mjs — the chat replies by itself when a run it started asks or ends (plan 06 C12, S22;
// the plan of record's 06-3 Δ2-Δ5, Δ11, Δ12) over WORCA_MOCK with no flag set. A fake EventEmitter
// orchestrator drives the follower; a runs-Map entry holds the run's open question. HOME and USERPROFILE are temp dirs
// set BEFORE the server import: chat.replyToRuns and Away mode are written to settings.json under HOME.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

import { _resetForTests as closeDbForTests } from '../src/core/db.mjs';
import { createThread, appendMessage, linkRun, listMessages, updateThread, setArchived, getThread } from '../src/core/ask/store.mjs';
import { RUN_EVENT_LIMITS, RUN_EVENT_SLOT_WAIT_MS } from '../src/core/ask/run-events.mjs';
import { buildAskSpawnOptions } from '../src/core/ask/spawn.mjs';
import { createPipeline, recordArtifact } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { gitDir } from './helpers/git-dir.mjs';

const ENV_KEYS = ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_MOCK', 'WORCA_FLAGS', 'WORCA_BROKER_URL'];
const prevEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
let homeDir, srv, wsBase, mod, wake, settings;

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-runwake-'));
  Object.assign(process.env, { HOME: homeDir, USERPROFILE: homeDir, WORCA_HOME: join(homeDir, 'wh'), WORCA_TEST_ALLOW_HOME_FALLBACK: '1',
    WORCA_MOCK: '1' });
  delete process.env.WORCA_FLAGS;
  delete process.env.WORCA_BROKER_URL;
  closeDbForTests();
  mod = await import('../ui/server.mjs');
  wake = await import('../ui/routes/chat/run-events.mjs');
  settings = await import('../src/core/settings.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  wsBase = `ws://127.0.0.1:${srv.address().port}/ws`;
  // General: one manual MCP server every chat turn gets (test/ask-api-mcp.test.mjs): a woken turn must not.
  const { addManualServer, putMember } = await import('../src/core/mcp/store.mjs');
  const def = await addManualServer('docs', { type: 'http', url: 'https://docs.example.com/mcp', fields: [], description: 'Team docs' });
  await putMember('general', 'manual:docs', { enabled: true, values: {} }, { def });
});

after(async () => {
  await idle();
  for (const [, job] of mod._testing.askJobs) { try { job.turn?.stop?.(); } catch { /* reap */ } }
  mod.runs.clear();
  if (srv) {
    await Promise.race([
      new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  for (const k of ENV_KEYS) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  closeDbForTests();
  await rm(homeDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
});

const idle = async () => {
  for (let i = 0; i < 1000 && [...mod._testing.askJobs.values()].some((j) => j.status === 'running'); i++) await new Promise((r) => setTimeout(r, 10));
};
const tick = () => new Promise((r) => setImmediate(r));
async function waitFor(pred, ms = 10000) {
  const t0 = Date.now();
  for (;;) {
    const v = await pred();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 15));
  }
}

const STEPPER = { version: 2, graph: { nodes: [{ id: 'n_split', label: 'Split' }] }, steps: [] };
const PQ = (id = 'q1', over = {}) => ({ type: 'question', id, kind: 'clarify', nodeId: 'n_split', agent: 'splitter',
  questions: [{ id: 'q', question: 'Write these four plans?' }], ...over });
const CARD = { title: 'Plan team accounts', brief: 'Plan it', workflowId: 'wf_default' };
let n = 0;

/** A chat whose proposal card started run `runId` (pipeline `pid`), linked with `origin`; a live runs-Map entry and a
 *  follower on its fake orchestrator. `context` is the chat's stored context. */
function setup({ origin = 'card', card = CARD, context = null, follow = true, thread: shared = null, pid: givenPid = null } = {}) {
  n += 1;
  const pid = givenPid || `7e5a1c${String(n).padStart(2, '0')}`;
  const runId = `uuid-wake-${n}`;
  const thread = shared || createThread({});
  if (context) updateThread(thread.id, { context });
  const cardId = `card_1000${String(n).padStart(4, '0')}`;
  appendMessage(thread.id, { role: 'assistant', text: '', status: 'done',
    blocks: [{ kind: 'card', id: cardId, state: 'started', runId, card }] });
  linkRun(thread.id, { runId, cardId, pipelineId: pid, status: 'running', origin });
  const orch = new EventEmitter();
  orch.state = { id: pid, title: 'Plan team accounts', status: 'running', stepper: STEPPER };
  orch.getState = () => ({ ...orch.state });
  orch.answer = () => true;
  const entry = { id: runId, runId, kind: 'run', orch, pipelineId: pid, title: 'Plan team accounts', status: 'running',
    startedAt: new Date().toISOString(), events: [], pendingQuestion: null, projectDir: homeDir };
  mod.runs.set(runId, entry);
  if (follow) mod._testing.attachAskFollower(orch, { threadId: thread.id, runId, cardId });
  const ask = (q) => { entry.pendingQuestion = q; orch.emit('question', q); };
  return { thread, pid, runId, cardId, orch, entry, ask };
}
const rowsOf = (threadId) => listMessages(threadId);
const wakes = (threadId) => rowsOf(threadId).filter((m) => m.role === 'user' && (m.blocks || []).some((b) => b.kind === 'notice' && b.event === 'run'));
const couldNot = (threadId) => rowsOf(threadId).filter((m) => m.role === 'system' && /^Chat could not reply to an event: /.test(m.text));
/** Hold the chat busy (askInFlight) while `fn` runs: a wake then waits in askDeferred. */
const busy = (threadId) => { const j = { status: 'running', events: [], seq: 0 }; mod._testing.askJobs.set(threadId, j); return () => { if (mod._testing.askJobs.get(threadId) === j) mod._testing.askJobs.delete(threadId); }; };
const fakeOk = () => async () => ({ ok: true, assistantMessageId: null, job: null });

test('a run asks: one turn, its row quiet with event run, turnOrigin run-event, context scope and time zone only', async () => {
  await idle();
  const s = setup({ context: { view: 'run', runId: 'other', pinned: false, timeZone: 'Europe/Sofia' } });
  s.ask(PQ());
  const [row] = await waitFor(() => { const w = wakes(s.thread.id); return w.length ? w : null; });
  const turn = await waitFor(() => mod._testing.askJobs.get(s.thread.id)?.turn);
  assert.equal(row.text.split('\n')[0], `[worca event] run ${s.pid} "Plan team accounts" asks the person: A question from Split.`);
  assert.deepEqual(row.blocks, [{ kind: 'notice', synthetic: true, quiet: true, event: 'run', text: 'Run "Plan team accounts" asked a question' }]);
  assert.equal(turn.turnOrigin, 'run-event');
  assert.deepEqual(turn.limitsCap, RUN_EVENT_LIMITS);
  assert.equal(turn.timeZone, 'Europe/Sofia');
  // Δ2: no MCP server and no 500 from the prompt input: the spawn holds only the worca grant.
  assert.equal(turn.mcp, null);
  assert.deepEqual(buildAskSpawnOptions({ thread: { id: s.thread.id }, turn: { prompt: '', systemPrompt: '' }, mcpConfigPath: '/x/mcp.json',
    scratchDir: '/x', registry: turn.mcp }).mcpServerGrants, ['mcp__worca']);
  await idle();
  assert.deepEqual(getThread(s.thread.id).context, { timeZone: 'Europe/Sofia', pinned: false },
    'the turn\'s context is the chat\'s scope and time zone only (the page fields are gone)');
  assert.equal(wakes(s.thread.id).length, 1);
  assert.deepEqual(couldNot(s.thread.id), []);
});

test('a run started from a card wakes its chat with no flag set; the gate never answers flag', async () => {
  await idle();
  assert.equal(process.env.WORCA_FLAGS, undefined);
  const s = setup();
  s.ask(PQ());
  await waitFor(() => wakes(s.thread.id).length === 1);
  await idle();
  assert.deepEqual(couldNot(s.thread.id), []);
  // With the switch off the gate's first answer is the setting: no flag is read before it.
  await settings.setChatPrefs({ replyToRuns: false });
  try {
    const t = setup();
    const ended = { kind: 'ended', runId: t.runId, pipelineId: t.pid, status: 'done' };
    assert.deepEqual(await wake.startRunEventTurn(t.thread.id, ended, { origin: 'card' }), { skipped: 'setting' });
  } finally { await settings.setChatPrefs({ replyToRuns: true }); }
});

test('a woken turn in a chat with an MCP server gets no grant for it, and the chat\'s own setting is unchanged', async () => {
  await idle();
  const s = setup();
  assert.equal(getThread(s.thread.id).mcpOff, null);
  s.ask(PQ());
  const turn = await waitFor(() => mod._testing.askJobs.get(s.thread.id)?.turn);
  assert.equal(turn.mcp, null, 'General\'s docs server is not in the turn');
  assert.equal(await turn.deps.mcpJoinNotice(), '', 'M2 (noMcp): a worktree change mid-turn says nothing about MCP servers');
  assert.ok(!turn.systemPrompt.includes('## MCP servers'), 'the prompt has no MCP section');
  assert.deepEqual(buildAskSpawnOptions({ thread: { id: s.thread.id }, turn: { prompt: '', systemPrompt: '' }, mcpConfigPath: '/x/mcp.json',
    scratchDir: '/x', registry: turn.mcp }).mcpServerGrants, ['mcp__worca']);
  await idle();
  assert.equal(getThread(s.thread.id).mcpOff, null, 'mcpOff is neither read nor written');
  assert.deepEqual(couldNot(s.thread.id), []);
});

test('nothing starts with the switch off, for a tracked run, in an archived chat, in a chat bound to a channel, past the cost limit, for a recovery question, when Away mode will answer', async () => {
  await idle();
  const none = async (s, why) => { await tick(); await tick(); await idle(); assert.deepEqual(wakes(s.thread.id), [], why); assert.deepEqual(couldNot(s.thread.id), [], why); };
  // The switch off.
  await settings.setChatPrefs({ replyToRuns: false });
  try { const s = setup(); s.ask(PQ()); await none(s, 'switch off'); } finally { await settings.setChatPrefs({ replyToRuns: true }); }
  // A tracked run (and a feature's run): its question card only (chat flow D16), no wake.
  for (const origin of ['track', 'feature']) { const s = setup({ origin }); s.ask(PQ()); s.orch.emit('done', { status: 'done' }); await none(s, origin); }
  // An archived chat.
  { const s = setup(); setArchived(s.thread.id, true); s.ask(PQ()); await none(s, 'archived'); }
  // A chat bound to a chat channel.
  {
    const s = setup();
    const { createConversation } = await import('../src/core/chat/conversations.mjs');
    createConversation({ plugin: 'slack-chat', channelId: 'main', platform: 'slack', parentChatId: 'C1', chatId: `C1-${n}`, ownerUserId: 'U1',
      worcaIdentity: 'local', askThreadId: s.thread.id });
    s.ask(PQ());
    await none(s, 'channel');
  }
  // Past the cost limit.
  {
    const { recordAskCostDelta } = await import('../src/core/cost-budget.mjs');
    const s = setup();
    await settings.setTotalCostLimitUsd(1);
    try {
      recordAskCostDelta({ threadId: s.thread.id, messageId: 'msg_wake0001', amountUsd: 1.5 });
      s.ask(PQ());
      await none(s, 'budget');
    } finally { await settings.setTotalCostLimitUsd(null); }
  }
  // A recovery question.
  { const s = setup(); s.ask(PQ('r1', { kind: 'recovery' })); await none(s, 'recovery'); }
  // Away mode will answer it ("I'm away now").
  {
    const s = setup();
    s.orch.state.night = { optIn: false, override: 'auto', openedAt: new Date().toISOString() };
    await settings.setNightModeToggle('on');
    try { s.ask(PQ()); await none(s, 'away'); } finally { await settings.setNightModeToggle('auto'); }
  }
  // Each gate's reason, straight from the starter.
  const s = setup({ follow: false });
  const ev = { kind: 'ended', pipelineId: s.pid, runId: s.runId, title: 'Plan team accounts', status: 'done', by: 'worca' };
  assert.deepEqual(await wake.startRunEventTurn(s.thread.id, ev, { origin: 'track' }), { skipped: 'origin' });
  assert.deepEqual(await wake.startRunEventTurn(s.thread.id, ev, { origin: 'sequence' }), { skipped: 'member' });
  assert.deepEqual(await wake.startRunEventTurn('ask_ffffffff', ev, { origin: 'card' }), { skipped: 'archived' });
});

test('a run ends done, failed or stopped by Worca: one turn each; stopped by the person or paused: none', async () => {
  const cases = [
    [{ status: 'done' }, null, 1, `ended: done.`],
    ['error', null, 1, 'ended: failed: boom.'],
    [{ status: 'stopped' }, 'worca', 1, 'ended: stopped.'],
    [{ status: 'stopped' }, 'automation', 1, 'ended: stopped.'],
    [{ status: 'stopped' }, 'ada', 0, null],
    [{ status: 'paused' }, null, 0, null],
  ];
  for (const [payload, by, count, words] of cases) {
    await idle();
    const s = setup();
    if (by) s.orch.state.lastAction = { by };
    if (payload === 'error') s.orch.emit('error', { message: 'boom' }); else s.orch.emit('done', payload);
    await tick();
    await idle();
    const w = wakes(s.thread.id);
    assert.equal(w.length, count, JSON.stringify([payload, by]));
    if (words) assert.equal(w[0].text.split('\n')[0], `[worca event] run ${s.pid} "Plan team accounts" ${words}`);
  }
});

test('two events of one run while a reply runs: one turn after it, with the newer event', async () => {
  await idle();
  const s = setup();
  const release = busy(s.thread.id);
  try {
    s.ask(PQ('q1'));
    await tick();
    s.ask(PQ('q2', { questions: [{ id: 'q', question: 'And the billing page?' }] }));
    await tick();
    assert.equal(mod.askDeferred.get(s.thread.id)?.length, 1, 'one starter waits for the chat');
  } finally { release(); }
  await mod._testing.drainAskDeferred(s.thread.id);
  await idle();
  const w = wakes(s.thread.id);
  assert.equal(w.length, 1);
  assert.match(w[0].text, /\n- And the billing page\?\n/);
  assert.deepEqual(couldNot(s.thread.id), []);
});

test('a question answered before its turn starts: no turn', async () => {
  await idle();
  const s = setup();
  const release = busy(s.thread.id);
  try { s.ask(PQ('q1')); await tick(); s.entry.pendingQuestion = null; } finally { release(); }
  await mod._testing.drainAskDeferred(s.thread.id);
  await idle();
  assert.deepEqual(wakes(s.thread.id), []);
  assert.deepEqual(couldNot(s.thread.id), [], 'and no notice');
});

test('the seventh wake of one run within an hour is dropped; the twenty-first of one chat too', async () => {
  await idle();
  let t = 1_000_000_000_000;
  wake._testing.now = () => t;
  wake._testing.start = fakeOk();
  try {
    const s = setup({ follow: false });
    const ended = (pipelineId) => ({ kind: 'ended', pipelineId, runId: s.runId, title: 'T', status: 'done', by: 'worca' });
    for (let i = 0; i < 6; i++) assert.equal((await wake.startRunEventTurn(s.thread.id, ended(s.pid), { origin: 'card' })).ok, true, `run wake ${i + 1}`);
    assert.deepEqual(await wake.startRunEventTurn(s.thread.id, ended(s.pid), { origin: 'card' }), { skipped: 'rate' });
    t += 3_600_001;
    assert.equal((await wake.startRunEventTurn(s.thread.id, ended(s.pid), { origin: 'card' })).ok, true, 'an hour later it wakes again');
    const c = setup({ follow: false });
    for (let i = 0; i < 20; i++) assert.equal((await wake.startRunEventTurn(c.thread.id, ended(`aa00${String(i).padStart(4, '0')}`), { origin: 'card' })).ok, true, `chat wake ${i + 1}`);
    assert.deepEqual(await wake.startRunEventTurn(c.thread.id, ended('bb000000'), { origin: 'card' }), { skipped: 'rate' });
    assert.deepEqual(couldNot(c.thread.id), [], 'a dropped wake posts nothing');
  } finally { wake._testing.now = () => Date.now(); wake._testing.start = null; }
});

test('three turns running: the wake waits and starts when one ends; after ten minutes it gives up with the notice', async () => {
  await idle();
  let t = Date.now();
  wake._testing.now = () => t;
  const others = ['ask_0f0f0f01', 'ask_0f0f0f02', 'ask_0f0f0f03'].map(busy);
  try {
    const s = setup();
    s.orch.emit('done', { status: 'done' });
    await tick(); await tick();
    assert.deepEqual(wakes(s.thread.id), [], 'no slot: the wake waits');
    assert.deepEqual(couldNot(s.thread.id), []);
    others.pop()();
    wake.runEventsSlotFreed();
    await waitFor(() => wakes(s.thread.id).length === 1);
    await idle();
    others.push(busy('ask_0f0f0f03'));
    const g = setup();
    g.orch.emit('done', { status: 'done' });
    await tick(); await tick();
    t += RUN_EVENT_SLOT_WAIT_MS + 1;
    others.pop()();
    wake.runEventsSlotFreed();
    await waitFor(() => couldNot(g.thread.id).length === 1);
    assert.equal(couldNot(g.thread.id)[0].text, 'Chat could not reply to an event: at most 3 turns may run at once');
    assert.deepEqual(wakes(g.thread.id), []);
    wake.runEventsSlotFreed();
    await tick();
    assert.equal(couldNot(g.thread.id).length, 1, 'dropped once');
  } finally { for (const r of others) r(); wake._testing.now = () => Date.now(); }
  await idle();
});

test('a chat on an engine the broker cannot serve: no turn, the notice Chat could not reply to an event: …', async () => {
  await idle();
  const s = setup();
  updateThread(s.thread.id, { engine: 'codex' });
  process.env.WORCA_BROKER_URL = 'http://127.0.0.1:9';
  try {
    s.orch.emit('done', { status: 'done' });
    await waitFor(() => couldNot(s.thread.id).length);
    await tick();
    const c = couldNot(s.thread.id);
    assert.equal(c.length, 1, 'one notice');
    assert.match(c[0].text, /^Chat could not reply to an event: This chat runs on OpenAI Codex: /);
    assert.deepEqual(wakes(s.thread.id), []);
    assert.equal(mod._testing.askJobs.get(s.thread.id)?.status === 'running', false);
  } finally { delete process.env.WORCA_BROKER_URL; }
});

test('the starter checks the person\'s own credential on a shared deployment (source pin: equivalent in mock mode)', () => {
  const src = readFileSync(fileURLToPath(new URL('../ui/routes/chat/run-events.mjs', import.meta.url)), 'utf8');
  assert.match(src, /askSharedOwner\(thread\) \? await askCredentialGate\(chatActorReq\(thread\.createdBy\), model\) : null/);
  assert.match(src, /askChatEngineGate\(threadId, thread\)/);
});

test('a reply with text sends one ask-message with unread true; a reply with no text sends none', async () => {
  await idle();
  const s = setup();
  const ws = new WebSocket(`${wsBase}?threadId=${s.thread.id}`, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(String(d))); } catch { /* ignore */ } });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  try {
    s.orch.emit('done', { status: 'done' });
    const turn = await waitFor(() => mod._testing.askJobs.get(s.thread.id)?.turn);
    await idle();
    const reply = rowsOf(s.thread.id).find((m) => m.id === turn.assistantMessageId);
    assert.ok(reply.text.trim(), 'the mock replied with text');
    const unread = await waitFor(() => { const f = frames.filter((x) => x.type === 'ask-message' && x.unread === true && x.message?.id === turn.assistantMessageId); return f.length ? f : null; });
    assert.equal(unread.length, 1);
    // No text: the start answers ok with a turn that ends on an empty reply.
    const q = setup();
    const ws2 = new WebSocket(`${wsBase}?threadId=${q.thread.id}`, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
    const frames2 = [];
    ws2.on('message', (d) => { try { frames2.push(JSON.parse(String(d))); } catch { /* ignore */ } });
    await new Promise((res, rej) => { ws2.on('open', res); ws2.on('error', rej); });
    const silent = new EventEmitter();
    let msg = null;
    wake._testing.start = async ({ threadId }) => {
      msg = appendMessage(threadId, { role: 'assistant', text: '', status: 'done', blocks: [] });
      return { ok: true, assistantMessageId: msg.id, job: { turn: silent } };
    };
    try {
      q.orch.emit('done', { status: 'done' });
      await waitFor(() => msg);
      silent.emit('done', { status: 'done' });
      await new Promise((r) => setTimeout(r, 100));
      assert.deepEqual(frames2.filter((x) => x.type === 'ask-message' && x.unread === true), []);
    } finally { wake._testing.start = null; ws2.close(); }
  } finally { ws.close(); }
});

test('Δ3: Away mode armed right after the question event (the harness\'s order) gets no wake', async () => {
  await idle();
  await settings.setNightModeToggle('on');
  try {
    const s = setup();
    const q = PQ();
    s.orch.emit('question', q);                 // run-harness emits first …
    s.entry.pendingQuestion = q;                // … then sets the pending question and arms Away mode
    s.orch.state.night = { optIn: false, override: 'auto', openedAt: new Date().toISOString() };
    await tick(); await tick();
    await idle();
    assert.deepEqual(wakes(s.thread.id), []);
  } finally { await settings.setNightModeToggle('auto'); }
  // The same order with Away off still wakes: the starter reads the pending question one macrotask after the event,
  // so it finds the question the harness set right after emitting it.
  await idle();
  const s = setup();
  const q = PQ();
  s.orch.emit('question', q);
  s.entry.pendingQuestion = q;
  await tick(); await tick();
  await idle();
  assert.equal(wakes(s.thread.id).length, 1, 'a question set after its event still wakes the chat');
});

test('Δ11: a wake whose start throws posts the notice and never rejects', async () => {
  await idle();
  let rejections = 0;
  const count = () => { rejections += 1; };
  process.on('unhandledRejection', count);
  wake._testing.start = async () => { throw new Error('boom'); };
  try {
    const s = setup();
    s.ask(PQ());
    await waitFor(() => couldNot(s.thread.id).length);
    await tick();
    assert.deepEqual(couldNot(s.thread.id).map((m) => m.text), ['Chat could not reply to an event: boom']);
    const r = await wake.startRunEventTurn(s.thread.id, { kind: 'ended', pipelineId: s.pid, runId: s.runId, title: 'T', status: 'done', by: 'worca' }, { origin: 'card' });
    assert.deepEqual(r, { skipped: true }, 'it resolves');
    // A throw before the starter (here a gate reading a malformed event) resolves too, with the same notice.
    assert.deepEqual(await wake.startRunEventTurn(s.thread.id, null, { origin: 'card' }), { skipped: true }, 'a throwing gate resolves');
    const said = couldNot(s.thread.id).map((m) => m.text);
    assert.equal(said.length, 3, 'the asked wake, the ended call and the throwing gate each say so once');
    assert.match(said[2], /^Chat could not reply to an event: /);
    await tick();
    assert.equal(rejections, 0);
    // A wake parked on a full slot list that throws once a slot frees: the drain says so too (runStarter's own catch;
    // the drain loop's catch would swallow it with no notice).
    let calls = 0;
    wake._testing.start = async () => { calls += 1; if (calls === 1) return { ok: false, status: 429, error: 'full' }; throw new Error('boom late'); };
    const p = setup();
    p.orch.emit('done', { status: 'done' });
    await tick(); await tick();
    assert.deepEqual(couldNot(p.thread.id), [], 'parked, nothing said yet');
    wake.runEventsSlotFreed();
    await waitFor(() => couldNot(p.thread.id).length);
    assert.deepEqual(couldNot(p.thread.id).map((m) => m.text), ['Chat could not reply to an event: boom late']);
    await tick();
    assert.equal(rejections, 0);
  } finally { wake._testing.start = null; process.off('unhandledRejection', count); }
});

test('Δ5: a deferred wake that fails says so once', async () => {
  await idle();
  wake._testing.start = async () => { throw new Error('boom'); };
  try {
    const s = setup();
    const release = busy(s.thread.id);
    try { s.orch.emit('done', { status: 'done' }); await tick(); } finally { release(); }
    await mod._testing.drainAskDeferred(s.thread.id);
    assert.deepEqual(couldNot(s.thread.id).map((m) => m.text), ['Chat could not reply to an event: boom']);
  } finally { wake._testing.start = null; }
});

const endedEv = (s) => ({ kind: 'ended', pipelineId: s.pid, runId: s.runId, title: 'Plan team accounts', status: 'done', by: 'worca' });

test('M1: two runs of one chat end in the same tick: two turns, one after the other, no notice', async () => {
  await idle();
  const a = setup();
  const b = setup({ thread: a.thread });
  a.orch.emit('done', { status: 'done' });
  b.orch.emit('done', { status: 'done' });
  await waitFor(() => wakes(a.thread.id).length === 2);
  await idle();
  assert.deepEqual(wakes(a.thread.id).map((w) => w.text.split('\n')[0]).sort(), [a, b].map((x) => `[worca event] run ${x.pid} "Plan team accounts" ended: done.`).sort());
  assert.deepEqual(couldNot(a.thread.id), []);
});

test('M1: the starter checks again after its awaits: a turn started meanwhile defers it, an archive or an answer drops it', async () => {
  await idle();
  // Another turn of the chat starts while the starter awaits (its model pick): the wake waits for it, then starts.
  const s = setup({ follow: false });
  const p = wake.startRunEventTurn(s.thread.id, endedEv(s), { origin: 'card' });
  const release = busy(s.thread.id);
  let r;
  try {
    r = await p;
    assert.equal(r.deferred, true, JSON.stringify(r));
    assert.equal(mod.askDeferred.get(s.thread.id)?.length, 1, 'it waits for the chat');
  } finally { release(); }
  await mod._testing.drainAskDeferred(s.thread.id);
  await idle();
  assert.equal(wakes(s.thread.id).length, 1);
  assert.deepEqual(couldNot(s.thread.id), []);
  // The chat archived while the starter awaits.
  const g = setup({ follow: false });
  const pg = wake.startRunEventTurn(g.thread.id, endedEv(g), { origin: 'card' });
  setArchived(g.thread.id, true);
  assert.deepEqual(await pg, { skipped: true });
  // The switch turned off while the starter awaits.
  const o = setup({ follow: false });
  const po = wake.startRunEventTurn(o.thread.id, endedEv(o), { origin: 'card' });
  const off = settings.setChatPrefs({ replyToRuns: false });
  try { await off; assert.deepEqual(await po, { skipped: true }); } finally { await settings.setChatPrefs({ replyToRuns: true }); }
  // The question answered while the starter awaits.
  const q = setup({ follow: false });
  q.entry.pendingQuestion = { id: 'q1' };
  const pq = wake.startRunEventTurn(q.thread.id, { kind: 'asked', pipelineId: q.pid, runId: q.runId, title: 'T',
    question: { id: 'q1', kind: 'clarify', heading: 'H', lines: ['x'] } }, { origin: 'card' });
  q.entry.pendingQuestion = null;
  assert.deepEqual(await pq, { skipped: true });
  await idle();
  for (const x of [g, o, q]) { assert.deepEqual(wakes(x.thread.id), []); assert.deepEqual(couldNot(x.thread.id), []); }
});

test('M1: a start refused 409 turn in flight waits for the chat instead of dropping the wake', async () => {
  await idle();
  let calls = 0;
  wake._testing.start = async () => { calls += 1; return calls === 1 ? { ok: false, status: 409, error: 'turn in flight' } : { ok: true, assistantMessageId: null, job: null }; };
  try {
    const s = setup({ follow: false });
    const r = await wake.startRunEventTurn(s.thread.id, endedEv(s), { origin: 'card' });
    assert.deepEqual(r, { ok: true, deferred: true });
    assert.equal(mod.askDeferred.get(s.thread.id)?.length, 1);
    await mod._testing.drainAskDeferred(s.thread.id);
    assert.equal(calls, 2, 'started once the chat was free');
    assert.deepEqual(couldNot(s.thread.id), []);
  } finally { wake._testing.start = null; }
});

test('M2: a wake parked on a full slot list starts when a real turn ends (settleJob frees the slot)', async () => {
  await idle();
  const others = ['ask_0f0f0f11', 'ask_0f0f0f12'].map(busy);
  try {
    const t = createThread({});
    const sent = await fetch(`http://127.0.0.1:${srv.address().port}/api/ask/threads/${t.id}/messages`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello MOCK_SLOW', model: 'claude-opus-5-5', effort: 'high', context: { view: 'chat', pinned: false } }) });
    assert.equal(sent.status, 202);
    await sent.arrayBuffer();
    const s = setup();
    s.orch.emit('done', { status: 'done' });
    await tick(); await tick();
    assert.deepEqual(wakes(s.thread.id), [], 'three turns run: the wake waits');
    await waitFor(() => wakes(s.thread.id).length === 1, 15000);   // no runEventsSlotFreed() by hand
    assert.deepEqual(couldNot(s.thread.id), []);
  } finally { for (const r of others) r(); }
  await idle();
});

test('M2: an ended run that wrote a plan index: the woken text names it, the open plans and the widget line', async () => {
  await idle();
  const dir = gitDir('runwake-plans');
  try {
    const p = await createPipeline(dir, { prompt: 'Plan team accounts', title: 'Plan team accounts' });
    getDb().prepare('UPDATE pipelines SET status = ? WHERE id = ?').run('done', p.id);
    const at = (rel, iso) => getDb().prepare('UPDATE artifacts SET created_at = ? WHERE pipeline_id = ? AND rel_path = ?').run(iso, p.id, rel);
    await writeFile(join(p.dir, 'report.md'), '# Report\n');
    recordArtifact(p.id, 'result', 'report.md');
    at('report.md', '2026-12-04T10:00:00.000Z');
    for (const [id, i] of [['p1t1', 1], ['p2t1', 2]]) {
      await writeFile(join(p.dir, `${id}-plan.md`), `# ${id}\n`);
      recordArtifact(p.id, 'plan', `${id}-plan.md`);
      at(`${id}-plan.md`, `2026-12-04T10:0${i}:00.000Z`);
    }
    await writeFile(join(p.dir, 'plans.json'), JSON.stringify({ task: 'Plan team accounts', plans: [
      { id: 'p1t1', order: 1, title: 'Roles', file: 'p1t1-plan.md', dependsOn: [], status: 'ready' },
      { id: 'p2t1', order: 2, title: 'Invites', file: 'p2t1-plan.md', dependsOn: ['p1t1'], status: 'open' },
    ], sweep: { changed: [], open: [{ plan: 'p2t1', what: 'Who may invite?' }] } }));
    recordArtifact(p.id, 'index', 'plans.json');
    recordArtifact(p.id, 'result', 'plans.json');
    at('plans.json', '2026-12-04T10:05:00.000Z');
    const head = [
      `[worca event] run ${p.id} "Plan team accounts" ended: done.`,
      'Result file: plans.json.',
      'It is a plan index: one plan is built with propose_run and plan, several with propose_run_sequence and fromRun.',
    ];
    const widget = 'A widget can list the plans, each row opening its file, with one button that carries that proposal.';
    const tail = [
      '1 of its plans have open points: Invites. Tell the person before you offer to build.',
      'Files: plans.json (index), p2t1-plan.md (plan), p1t1-plan.md (plan)',
    ];
    await idle();
    const s = setup({ pid: p.id });
    s.orch.emit('done', { status: 'done' });
    const [w] = await waitFor(() => { const x = wakes(s.thread.id); return x.length ? x : null; });
    const lines = w.text.split('\n');
    assert.deepEqual(lines.slice(0, -1), [...head, widget, ...tail], 'the widget line with no flag set');
    await idle();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('chat flow C17: an ended run\'s woken text names its pull request and its change (endFacts reads them)', async () => {
  await idle();
  const dir = gitDir('runwake-pr');
  try {
    const p = await createPipeline(dir, { prompt: 'Team accounts', title: 'Team accounts' });
    getDb().prepare('UPDATE pipelines SET status = ?, pr_url = ?, pr_number = ?, pr_state = ? WHERE id = ?')
      .run('done', 'https://github.com/acme/web/pull/42', 42, 'OPEN', p.id);
    await writeFile(join(p.dir, 'results.json'), JSON.stringify({ summary: { linesAdded: 822, linesRemoved: 120, filesNew: 4, filesChanged: 10 } }));
    await writeFile(join(p.dir, 'report.md'), '# Report\n');
    recordArtifact(p.id, 'result', 'report.md');
    await writeFile(join(p.dir, 'notes.md'), '# Notes\n');
    recordArtifact(p.id, 'md', 'notes.md');
    await idle();
    const s = setup({ pid: p.id });
    s.orch.emit('done', { status: 'done' });
    const [w] = await waitFor(() => { const x = wakes(s.thread.id); return x.length ? x : null; });
    assert.deepEqual(w.text.split('\n').slice(0, -1), [
      `[worca event] run ${p.id} "Plan team accounts" ended: done.`,   // the title of setup()'s run
      'Result file: report.md.',
      'Pull request: https://github.com/acme/web/pull/42 (open).',
      'Changed: +822 −120 in 14 files.',
      'Files: notes.md (md)',
    ]);
    await idle();
    // A run with neither a stored pull request nor a results.json: neither line.
    const q = await createPipeline(dir, { prompt: 'Team accounts 2', title: 'Team accounts 2' });
    getDb().prepare('UPDATE pipelines SET status = ? WHERE id = ?').run('done', q.id);
    const t = setup({ pid: q.id });
    t.orch.emit('done', { status: 'done' });
    const [v] = await waitFor(() => { const x = wakes(t.thread.id); return x.length ? x : null; });
    assert.ok(!/Pull request:|Changed:/.test(v.text), v.text);
    await idle();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/** A real pipelines row of this source (and starter) in a git dir; → its id. */
async function outsideRow(dir, source, startedBy = null) {
  const p = await createPipeline(dir, { prompt: 'Fix #7: the issue text', title: 'Fix #7' });
  getDb().prepare('UPDATE pipelines SET source_type = ?, started_by = ? WHERE id = ?').run(source, startedBy, p.id);
  return p.id;
}

test('chat flow C2: a run from outside marks the chat when it wakes it; a run the person started does not', async () => {
  await idle();
  const dir = gitDir('runwake-outside');
  try {
    for (const [source, startedBy, marked] of [['plugin', null, true], ['github', null, true], ['prompt', 'pr-watch', true], ['prompt', null, false]]) {
      const pid = await outsideRow(dir, source, startedBy);
      await idle();
      const s = setup({ pid });
      s.orch.emit('done', { status: 'done' });
      await waitFor(() => wakes(s.thread.id).length === 1);
      await idle();
      assert.equal(Boolean(getThread(s.thread.id).readOutside), marked, `${source} ${startedBy}`);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('chat flow C2: an asked event of a tracker run marks the chat when it wakes it', async () => {
  await idle();
  const dir = gitDir('runwake-outside-ask');
  try {
    const s = setup({ pid: await outsideRow(dir, 'plugin') });
    assert.equal(getThread(s.thread.id).readOutside, null);
    s.ask(PQ());
    await waitFor(() => wakes(s.thread.id).length === 1);
    await idle();
    assert.ok(getThread(s.thread.id).readOutside);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('chat flow C2: a wake the gate refuses marks nothing, also when the gate shuts while the wake waits', async () => {
  await idle();
  const dir = gitDir('runwake-outside-gate');
  try {
    await settings.setChatPrefs({ replyToRuns: false });
    try {
      const s = setup({ pid: await outsideRow(dir, 'plugin') });
      s.orch.emit('done', { status: 'done' });
      await tick(); await tick(); await idle();
      assert.deepEqual(wakes(s.thread.id), []);
      assert.equal(getThread(s.thread.id).readOutside, null, 'refused by the follower');
    } finally { await settings.setChatPrefs({ replyToRuns: true }); }
    // The wake waits for the busy chat; the switch turns off meanwhile: the starter's own gate drops it, unmarked.
    const s = setup({ pid: await outsideRow(dir, 'plugin') });
    const release = busy(s.thread.id);
    try {
      try { s.orch.emit('done', { status: 'done' }); await tick(); } finally { release(); }
      await settings.setChatPrefs({ replyToRuns: false });
      await mod._testing.drainAskDeferred(s.thread.id);
      await idle();
      assert.deepEqual(wakes(s.thread.id), []);
      assert.equal(getThread(s.thread.id).readOutside, null, 'refused by the starter\'s gate');
    } finally { await settings.setChatPrefs({ replyToRuns: true }); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('M2: a deferred wake whose switch turned off while it waited posts nothing (not even an engine notice)', async () => {
  await idle();
  const s = setup();
  const release = busy(s.thread.id);
  updateThread(s.thread.id, { engine: 'codex' });
  process.env.WORCA_BROKER_URL = 'http://127.0.0.1:9';
  try {
    try { s.orch.emit('done', { status: 'done' }); await tick(); } finally { release(); }
    await settings.setChatPrefs({ replyToRuns: false });
    await mod._testing.drainAskDeferred(s.thread.id);
    await idle();
    assert.deepEqual(wakes(s.thread.id), []);
    assert.deepEqual(couldNot(s.thread.id), [], 'the gate is read before the engine check');
  } finally { delete process.env.WORCA_BROKER_URL; await settings.setChatPrefs({ replyToRuns: true }); }
});

test('M2 (noMcp): a woken turn mounts no skill from the sets, where a person\'s turn in the same chat does', async () => {
  await idle();
  const keep = { m: process.env.WORCA_CLAUDE_MANAGED_SETTINGS, c: process.env.CLAUDE_CONFIG_DIR };
  // Hermetic host facts (test/ask-api-skills.test.mjs): never this machine's Claude Code settings.
  process.env.WORCA_CLAUDE_MANAGED_SETTINGS = join(homeDir, 'no-managed-settings.json');
  process.env.CLAUDE_CONFIG_DIR = join(homeDir, 'claude-config');
  const { stageImport } = await import('../src/core/skills-registry/import.mjs');
  const { commitImport } = await import('../src/core/skills-registry/library.mjs');
  const { loadSkillCatalog } = await import('../src/core/skills-registry/catalog.mjs');
  const { putSkillMember } = await import('../src/core/mcp/store.mjs');
  const st = await stageImport({ kind: 'paste', name: 'wake-notes', content: '---\nname: wake-notes\ndescription: wake help\n---\nSteps.\n' }, {});
  await commitImport(st.dir, 'wake-notes');
  const entry = (await loadSkillCatalog()).find((e) => e.id === 'skill:library:wake-notes');
  await putSkillMember('general', entry.id, { enabled: true }, { entry });
  try {
    const s = setup();
    s.orch.emit('done', { status: 'done' });
    const turn = await waitFor(() => mod._testing.askJobs.get(s.thread.id)?.turn);
    assert.equal(turn.skills, null, 'no skill in a woken turn');
    await idle();
    // The control: a person's message in the same chat mounts it.
    const sent = await fetch(`http://127.0.0.1:${srv.address().port}/api/ask/threads/${s.thread.id}/messages`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello', model: 'claude-opus-5-5', effort: 'high', context: { view: 'chat', pinned: false } }) });
    assert.equal(sent.status, 202);
    await sent.arrayBuffer();
    const own = await waitFor(() => { const j = mod._testing.askJobs.get(s.thread.id); return j && j.turn !== turn ? j.turn : null; });
    assert.ok(own.skills?.mounted?.some((m) => m.name === 'wake-notes'), 'a person\'s turn mounts the General skill');
    await idle();
  } finally {
    await putSkillMember('general', entry.id, { enabled: false }, { entry }).catch(() => {});
    for (const [k, v] of [['WORCA_CLAUDE_MANAGED_SETTINGS', keep.m], ['CLAUDE_CONFIG_DIR', keep.c]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('M1: a starter that finds the chat busy after its awaits does not call start at all; a newer wake of the run replaces it', async () => {
  await idle();
  let calls = 0;
  wake._testing.start = async ({ text }) => { calls += 1; return { ok: true, assistantMessageId: null, job: null, text }; };
  try {
    const s = setup({ follow: false });
    const p = wake.startRunEventTurn(s.thread.id, endedEv(s), { origin: 'card' });
    const release = busy(s.thread.id);
    try { assert.deepEqual(await p, { ok: true, deferred: true }); assert.equal(calls, 0, 'no start while another turn runs'); } finally { release(); }
    await mod._testing.drainAskDeferred(s.thread.id);
    assert.equal(calls, 1);
  } finally { wake._testing.start = null; }
  // While the first starter awaits, the run's newer event arrives and waits for the busy chat: one turn, with it.
  await idle();
  const q = setup({ follow: false });
  const first = wake.startRunEventTurn(q.thread.id, endedEv(q), { origin: 'card' });
  const release = busy(q.thread.id);
  let second;
  try {
    second = await wake.startRunEventTurn(q.thread.id, { ...endedEv(q), status: 'failed', message: 'newer' }, { origin: 'card' });
    assert.deepEqual(second, { deferred: true });
    assert.deepEqual(await first, { skipped: true }, 'the older starter leaves it to the newer wake');
    assert.equal(mod.askDeferred.get(q.thread.id)?.length, 1);
  } finally { release(); }
  await mod._testing.drainAskDeferred(q.thread.id);
  await idle();
  const w = wakes(q.thread.id);
  assert.equal(w.length, 1);
  assert.match(w[0].text.split('\n')[0], /ended: failed: newer\.$/);
});
