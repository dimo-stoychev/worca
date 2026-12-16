// test/design-gate-card-route.test.mjs — the design-gate card: a chat's start_design refused on a gated engine posts a
// card, and the cards route's `design-gate` branch re-runs the start from the card's STORED fields (consent bound to the
// engine shown), through the same create path. One in-process server on the mock engine with the design flag on; the
// run engine is set to codex so the gate answers (copy of the gated fixture of api-design-engine.test.mjs). The G1
// trap: send x-worca-ui-token, or every request answers 403 AGENT_CALLER_BLOCKED when agent isolation is set.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootDesignChat } from './helpers/design-chat-boot.mjs';

const { call, mod } = await bootDesignChat(after);
const TOKEN = () => ({ 'x-worca-ui-token': mod._testing.uiToken() });
const BRIEF = 'A monkey illustration. Playful, for a kids\' page';
const prevFallback = process.env.WORCA_TEST_ALLOW_HOME_FALLBACK;
let store; let designs; let chatThread;

before(async () => {
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  const { setRunEngineSetting } = await import('../src/core/settings.mjs');
  await setRunEngineSetting('codex');
  store = await import('../src/core/ask/store.mjs');
  designs = await import('../src/core/design/store.mjs');
  chatThread = await import('../src/core/design/chat-thread.mjs');
});
after(async () => {
  const { setRunEngineSetting } = await import('../src/core/settings.mjs');
  await setRunEngineSetting(null);
  if (prevFallback === undefined) delete process.env.WORCA_TEST_ALLOW_HOME_FALLBACK; else process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = prevFallback;
});

const bridgeFor = (threadId) => mod._testing.askTabBridge({ threadId });
const tabs = (b, op, input) => call('POST', '/api/ask/tabs', { op, input }, { 'x-worca-ask-tabs': b.token });
const cardsOf = (tid) => store.listMessages(tid).flatMap((m) => m.blocks || []).filter((x) => x.kind === 'card' && x.card?.type === 'design-gate');
const act = (tid, cardId, body) => call('POST', `/api/ask/threads/${tid}/cards/${cardId}`, body, TOKEN());

/** A fresh plain chat with a posted gate card (the tool path: the refusal posts it). */
async function gated(brief = BRIEF) {
  const tid = store.createThread({ title: 'gate' }).id;
  const b = bridgeFor(tid);
  try {
    const r = await tabs(b, 'startDesign', { brief, kind: 'web' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.code, 'GATE');
    assert.match(r.body.error, /card worca put in this chat/);
  } finally { b.dispose(); }
  const [block] = cardsOf(tid);
  assert.ok(block, 'the card is posted');
  return { tid, block };
}
const designsOf = (tid) => chatThread.designIdsForThread(tid);

test('a gated tool call posts a design-gate card with the gate and makes no design', async () => {
  const { tid, block } = await gated();
  assert.equal(block.state, 'gated');
  assert.deepEqual([block.card.engine, block.card.label, block.card.overridable, block.card.kind], ['codex', 'OpenAI Codex', true, 'web']);
  assert.equal(block.card.brief, BRIEF);
  assert.equal(block.card.title, 'A monkey illustration');
  assert.ok(block.card.reasons.length > 0);
  assert.deepEqual(designsOf(tid), []);
});

test('a second gated request replaces the first card', async () => {
  const { tid, block: first } = await gated();
  const b = bridgeFor(tid);
  try { await tabs(b, 'startDesign', { brief: 'A second brief', kind: 'web' }); } finally { b.dispose(); }
  const cards = cardsOf(tid);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards.map((c) => c.state), ['replaced', 'gated']);
  assert.equal(cards[0].id, first.id);
});

test('1: allow with the card\'s engine makes the design on THIS chat, flips the card to started, starts no turn', async () => {
  const { tid, block } = await gated();
  const r = await act(tid, block.id, { decision: 'allow', engine: 'codex' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.block.state, 'started');
  assert.equal(r.body.block.card.designId, r.body.designId);
  assert.deepEqual(designsOf(tid), [r.body.designId]);
  assert.equal(designs.getDesign(r.body.designId).engine, 'codex');
  assert.equal(mod._testing.askJobs.has(tid), false, 'no chat model turn');
  assert.equal(store.listMessages(tid).some((m) => m.role === 'user'), false);
  await mod.designBuilds.settled();
});

test('2: allow with another engine is refused (ENGINE_CHANGED) and makes nothing', async () => {
  const { tid, block } = await gated();
  const r = await act(tid, block.id, { decision: 'allow', engine: 'gemini' });
  assert.deepEqual([r.status, r.body.code], [409, 'ENGINE_CHANGED']);
  assert.deepEqual(designsOf(tid), []);
  assert.equal(cardsOf(tid)[0].state, 'gated');
});

test('3: allow on a non-overridable card is a 400', async () => {
  const { tid, block } = await gated();
  store.updateCardBlock(tid, block.id, { card: { overridable: false } });
  const r = await act(tid, block.id, { decision: 'allow', engine: 'codex' });
  assert.equal(r.status, 400);
  assert.deepEqual(designsOf(tid), []);
});

test('4: claude builds on claude; a claude card refuses it; a bad decision is a 400', async () => {
  const { tid, block } = await gated();
  const r = await act(tid, block.id, { decision: 'claude' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(designs.getDesign(r.body.designId).engine, 'claude');
  const other = await gated();
  store.updateCardBlock(other.tid, other.block.id, { card: { engine: 'claude' } });
  assert.equal((await act(other.tid, other.block.id, { decision: 'claude' })).status, 400);
  await mod.designBuilds.settled();
});

test('4b: a decision outside allow, claude and cancel is a 400 on a non-claude card', async () => {
  const { tid, block } = await gated();
  assert.equal((await act(tid, block.id, { decision: 'yes' })).status, 400);
  assert.equal(cardsOf(tid)[0].state, 'gated');
  assert.deepEqual(designsOf(tid), []);
});

test('5: cancel flips to canceled; a second post is 409 card is canceled', async () => {
  const { tid, block } = await gated();
  const r = await act(tid, block.id, { decision: 'cancel' });
  assert.deepEqual([r.status, r.body.block.state], [200, 'canceled']);
  const again = await act(tid, block.id, { decision: 'cancel' });
  assert.deepEqual([again.status, again.body.error], [409, 'card is canceled']);
});

test('6: two concurrent allows make exactly one design (the first is held inside create)', async () => {
  const { tid, block } = await gated();
  const real = mod.designApi.create;
  let release; const held = new Promise((r) => { release = r; });
  let entered; const inside = new Promise((r) => { entered = r; });
  mod.designApi.create = async (...a) => { entered(); await held; return real(...a); };
  try {
    const first = act(tid, block.id, { decision: 'allow', engine: 'codex' });
    await inside;
    const second = await act(tid, block.id, { decision: 'allow', engine: 'codex' });
    assert.deepEqual([second.status, second.body.error], [409, 'card is being applied']);
    release();
    assert.equal((await first).status, 200);
  } finally { mod.designApi.create = real; release(); }
  assert.equal(designsOf(tid).length, 1);
  await mod.designBuilds.settled();
});

test('6b: a chat-platform Allow is refused (CHAT_REMOTE_REFUSED) and makes nothing', async () => {
  const { tid, block } = await gated();
  const r = await mod._testing.invokeAskCard({ threadId: tid, cardId: block.id, body: { decision: 'allow', engine: 'codex' }, actor: 'ada@example.com' });
  assert.deepEqual([r.status, r.body.code], [403, 'CHAT_REMOTE_REFUSED']);
  assert.equal(cardsOf(tid)[0].state, 'gated');
  assert.deepEqual(designsOf(tid), []);
});

test('6c: an Allow whose build does not begin posts the notice and answers started:false', async () => {
  const { tid, block } = await gated();
  const real = mod.designChatActions.apply;
  mod.designChatActions.apply = async () => ({ ok: false, notice: 'A build could not start: no room.' });
  let r;
  try { r = await act(tid, block.id, { decision: 'allow', engine: 'codex' }); } finally { mod.designChatActions.apply = real; }
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.started, r.body.notice], [false, 'A build could not start: no room.']);
  assert.ok(store.listMessages(tid).some((m) => JSON.stringify(m).includes('A build could not start: no room.')), 'the notice is in the chat');
});

test('6d: a card replaced while its Allow awaits stays replaced', async () => {
  const { tid, block } = await gated();
  const real = mod.designApi.create;
  let release; const held = new Promise((r) => { release = r; });
  let entered; const inside = new Promise((r) => { entered = r; });
  mod.designApi.create = async (...a) => { entered(); await held; return real(...a); };
  let first;
  try {
    first = act(tid, block.id, { decision: 'allow', engine: 'codex' });
    await inside;
    store.updateCardBlock(tid, block.id, { state: 'replaced' });
    release();
    assert.equal((await first).status, 409);
  } finally { mod.designApi.create = real; release(); }
  assert.equal(cardsOf(tid)[0].state, 'replaced');
  await mod.designBuilds.settled();
});

test('6e: an Allow in a chat that already has a finished design still makes a new one (decided)', async () => {
  const { tid, block } = await gated();
  const d = designs.createDesign({ kind: 'web', title: 'Old' }, { by: 'local' });
  chatThread.attachDesignToThread(d.id, tid);
  const r = await act(tid, block.id, { decision: 'allow', engine: 'codex' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(designsOf(tid).length, 2);
  await mod.designBuilds.settled();
});

test('7: a body carrying brief, kind and projectKey is ignored: the stored card wins', async () => {
  const { tid, block } = await gated();
  const r = await act(tid, block.id, { decision: 'allow', engine: 'codex', brief: 'EVIL', kind: 'video', projectKey: 'nope', title: 'EVIL' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = designs.getDesign(r.body.designId);
  assert.deepEqual([d.kind, d.title], ['web', 'A monkey illustration']);
  await mod.designBuilds.settled();
});

test('9: flag off answers 404', async () => {
  const { tid, block } = await gated();
  const keep = process.env.WORCA_FLAGS;
  process.env.WORCA_FLAGS = '-design';
  try { assert.equal((await act(tid, block.id, { decision: 'cancel' })).status, 404); } finally { process.env.WORCA_FLAGS = keep; }
  assert.equal(cardsOf(tid)[0].state, 'gated');
});

test('10: a build already running in the chat refuses with the one-build text and the card stays gated', async () => {
  const { tid, block } = await gated();
  const d = designs.createDesign({ kind: 'web', title: 'Busy' }, { by: 'local' });
  chatThread.attachDesignToThread(d.id, tid);
  designs.createBuild({ designId: d.id, kind: 'first', brief: 'x' });
  const r = await act(tid, block.id, { decision: 'allow', engine: 'codex' });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /one build per chat/);
  assert.doesNotMatch(r.body.error, /^start_design: /);
  assert.equal(cardsOf(tid)[0].state, 'gated');
  assert.deepEqual(designsOf(tid), [d.id]);
});

test('11: a gate that changed answers the new gate body and updates the card fields; the card stays gated', async () => {
  const { tid, block } = await gated();
  // A document on goose is refused even with consent (api-design-engine.test.mjs): the stored card says it can be allowed.
  store.updateCardBlock(tid, block.id, { card: { kind: 'document', engine: 'goose', label: 'Old label', overridable: true, reasons: ['old'] } });
  const r = await act(tid, block.id, { decision: 'allow', engine: 'goose' });
  assert.deepEqual([r.status, r.body.code, r.body.engine], [409, 'engine-refused', 'goose']);
  const [now] = cardsOf(tid);
  assert.equal(now.state, 'gated');
  assert.deepEqual([now.card.label, now.card.overridable, now.card.reasons], [r.body.label, false, r.body.reasons]);
  assert.notEqual(now.card.label, 'Old label');
  assert.deepEqual(designsOf(tid), []);
});
