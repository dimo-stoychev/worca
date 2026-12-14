// test/ask-api-run-question.test.mjs — a run's question as its own card in the chat that follows it (plan 06, C4 to
// C7; README S21; chat flow D16) over WORCA_MOCK: a followed run asks (any origin) → one `run-question` card and no
// waiting notice; a run that already asks when a chat starts to follow it gets its card once; a quiet follower posts
// none; only a card's or a sequence's run wakes the chat. The answer flips the card (by you, with the line "You
// answered", or elsewhere); a pause, stop or failure closes it; a boot sweep closes what is left. A fake EventEmitter
// orchestrator drives the follower; a runs-Map entry takes the answer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

import { useTempHome } from './helpers/temp-home.mjs';
import { _resetForTests as closeDbForTests } from '../src/core/db.mjs';
import {
  createThread, appendMessage, linkRun, listMessages, findCard, findRunQuestionCards, sweepRunQuestionCards,
} from '../src/core/ask/store.mjs';
import { renderCardPost } from '../src/core/chat/card-render.mjs';
import { CLOSED_WORDS } from '../src/shared/run-question.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';

useTempHome(after);

let homeDir, srv, wsBase, mod, wake, prevHome;

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-runq-'));
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  mod = await import('../ui/server.mjs');
  wake = await import('../ui/routes/chat/run-events.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  wsBase = `ws://127.0.0.1:${srv.address().port}/ws`;
});

/** Every chat turn the wakes started has ended. */
const idle = async () => {
  for (let i = 0; i < 1000 && [...mod._testing.askJobs.values()].some((j) => j.status === 'running'); i++) await new Promise((r) => setTimeout(r, 10));
};

after(async () => {
  // A card's question wakes its chat (run-events.mjs): a mock turn no test here waits for. With no live run every wake
  // that has not started is refused (its question is not open); the turns that did start must end BEFORE WORCA_MOCK
  // goes: a turn reads it when it is built, a few awaits after it starts, and without it spawns the real claude.
  mod.runs.clear();
  await idle();
  for (const [, job] of mod._testing.askJobs) { try { job.turn?.stop?.(); } catch { /* reap */ } }
  if (srv) {
    await Promise.race([
      new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  delete process.env.WORCA_MOCK;
  closeDbForTests();
  await rm(homeDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
});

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

const STEPPER = { version: 2, graph: { nodes: [{ id: 'n_split', label: 'Split' }] }, steps: [] };
const PQ = (id = 'q1', over = {}) => ({ type: 'question', id, kind: 'clarify', nodeId: 'n_split', agent: 'splitter',
  questions: [{ id: 'q', question: 'Write these four plans?' }], ...over });
const ANSWER = { answers: [{ id: 'q', question: 'Write these four plans?', choice: 'Yes, all four' }] };
let n = 0;

/** A fake orchestrator of pipeline `pid` that records its answers. */
function fakeOrch(pid) {
  const orch = new EventEmitter();
  orch.state = { id: pid, title: 'Plan team accounts', status: 'running', stepper: STEPPER };
  orch.getState = () => ({ ...orch.state });
  orch.answered = [];
  orch.answer = (id, payload, by) => { orch.answered.push({ id, payload, by }); return true; };
  return orch;
}

/** A chat whose run proposal card started run `runId` (pipeline `pid`), linked with `origin`; a live runs-Map entry for
 *  the run and a follower (`quiet`: a pull request's fix run's) on its fake orchestrator. */
function setup({ origin = 'card', card = { title: 'Plan team accounts', brief: 'Plan it', workflowId: 'wf_default' }, createdBy = null, quiet = false } = {}) {
  n += 1;
  const pid = `3f9a1c${String(n).padStart(2, '0')}`;
  const runId = `uuid-run-${n}`;
  const thread = createThread({ createdBy });
  const cardId = `card_0000${String(n).padStart(4, '0')}`;
  appendMessage(thread.id, { role: 'assistant', text: '', status: 'done',
    blocks: [{ kind: 'card', id: cardId, state: 'started', runId, card }] });
  linkRun(thread.id, { runId, cardId, pipelineId: pid, status: 'running', origin });
  const orch = new EventEmitter();
  orch.state = { id: pid, title: 'Plan team accounts', status: 'running', stepper: STEPPER };
  orch.getState = () => ({ ...orch.state });
  const answered = [];
  orch.answer = (id, payload, by) => { answered.push({ id, payload, by }); return true; };
  const entry = { id: runId, runId, kind: 'run', orch, pipelineId: pid, title: 'Plan team accounts', status: 'running',
    startedAt: new Date().toISOString(), events: [], pendingQuestion: null };
  mod.runs.set(runId, entry);
  mod._testing.attachAskFollower(orch, { threadId: thread.id, runId, cardId, ...(quiet ? { quiet } : {}) });
  const ask = (q) => { entry.pendingQuestion = q; orch.emit('question', q); };
  return { thread, pid, runId, cardId, orch, entry, ask, answered };
}

/** A live run (pipeline row and runs-Map entry) that already asks `PQ()`: its question event went out before any chat
 *  followed it. No chat link yet. */
function askingRun() {
  n += 1;
  const pid = `3f9a1c${String(n).padStart(2, '0')}`;
  const runId = `uuid-run-${n}`;
  seedPipelineRow({ id: pid, title: 'Plan team accounts', status: 'running', startedAt: new Date().toISOString() });
  const orch = fakeOrch(pid);
  const entry = { id: runId, runId, kind: 'run', orch, pipelineId: pid, title: 'Plan team accounts', status: 'running',
    startedAt: new Date().toISOString(), events: [], pendingQuestion: PQ() };
  mod.runs.set(runId, entry);
  return { pid, runId, orch, entry };
}
const QCARD = (s) => ({ type: 'run-question', run: s.pid, runId: s.runId, questionId: 'q1', step: 'Split',
  questionKind: 'clarify', summary: 'A question from Split' });
const tick = () => new Promise((r) => setImmediate(r));
const rowsOf = (threadId) => listMessages(threadId);
const qCards = (threadId) => rowsOf(threadId).flatMap((m) => (m.blocks || []).filter((b) => b && b.kind === 'card' && b.card && b.card.type === 'run-question'));
const waitingNotices = (threadId) => rowsOf(threadId).filter((m) => m.role === 'system' && /is waiting for your answer/.test(m.text));
const youAnswered = (threadId) => rowsOf(threadId).filter((m) => m.role === 'system' && (m.blocks || []).some((b) => b.kind === 'notice' && b.lead === 'You answered'));
const wakes = (threadId) => rowsOf(threadId).filter((m) => m.role === 'user' && (m.blocks || []).some((b) => b.kind === 'notice' && b.event === 'run'));

test('a run started from a card asks: one run-question card, no waiting notice', async () => {
  const s = setup();
  const ws = new WebSocket(`${wsBase}?threadId=${s.thread.id}`, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(String(d))); } catch { /* ignore */ } });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  try {
    s.ask(PQ());
    const [block] = qCards(s.thread.id);
    assert.ok(block, 'a run-question card is posted');
    assert.match(block.id, /^card_[0-9a-f]{8}$/);
    assert.equal(block.state, 'proposed');
    assert.deepEqual(Object.keys(block.card).sort(), ['questionId', 'questionKind', 'run', 'runId', 'step', 'summary', 'type']);
    assert.deepEqual(block.card, { type: 'run-question', run: s.pid, runId: s.runId, questionId: 'q1', step: 'Split',
      questionKind: 'clarify', summary: 'A question from Split' });
    const row = rowsOf(s.thread.id).find((m) => (m.blocks || []).includes(block) || (m.blocks || []).some((b) => b.id === block.id));
    assert.deepEqual([row.role, row.text, row.status], ['assistant', '', 'done']);
    assert.deepEqual(waitingNotices(s.thread.id), [], 'no "is waiting for your answer" row');
    const frame = await waitFor(() => frames.find((f) => f.type === 'ask-message' && f.message && (f.message.blocks || []).some((b) => b.id === block.id)));
    assert.equal(frame.unread, true);
    assert.deepEqual(findRunQuestionCards(s.pid, 'q1').map((c) => [c.threadId, c.block.id]), [[s.thread.id, block.id]]);
  } finally { ws.close(); }
});

test('a tracked run\'s question posts its card and no waiting notice; the answer flips it', () => {
  // D16: every followed run, not only a card's or a sequence's (a feature's run is followed the same way).
  for (const origin of ['track', 'feature']) {
    const s = setup({ origin });
    s.ask(PQ());
    assert.deepEqual(qCards(s.thread.id).map((b) => [b.state, b.card]), [['proposed', QCARD(s)]], origin);
    assert.deepEqual(waitingNotices(s.thread.id), [], origin);
    mod.answerRun(s.runId, 'q1', ANSWER, 'local');
    assert.deepEqual(qCards(s.thread.id).map((b) => [b.state, b.card.by]), [['answered', 'you']], origin);
    assert.equal(youAnswered(s.thread.id).length, 1, origin);
  }
});

test('a run that already asks when the chat starts to track it gets its card, once', () => {
  const r = askingRun();
  const thread = createThread({});
  const out = mod._testing.askTrackRun(thread.id, { id: r.runId }, null);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(qCards(thread.id).map((b) => [b.state, b.card]), [['proposed', QCARD(r)]]);
  assert.deepEqual(waitingNotices(thread.id), []);
  // Another place attaches a follower to the same run in the same chat (a feature's run, a resume): the chat already
  // holds an open card for the question, so no second one.
  mod._testing.attachAskFollower(r.orch, { threadId: thread.id, runId: r.runId, cardId: null });
  assert.equal(qCards(thread.id).length, 1);
  // A second chat that tracks the run gets its own card.
  const other = createThread({});
  assert.equal(mod._testing.askTrackRun(other.id, { id: r.runId }, null).ok, true);
  assert.equal(qCards(other.id).length, 1);
  assert.equal(qCards(thread.id).length, 1);
  // The answer flips both.
  mod.answerRun(r.runId, 'q1', ANSWER, 'local');
  assert.deepEqual(r.orch.answered.map((a) => a.id), ['q1']);
  for (const t of [thread, other]) assert.deepEqual(qCards(t.id).map((b) => [b.state, b.card.by]), [['answered', 'you']]);
  // Only an OPEN card counts: the same question open again (a resumed run asks it anew) and a follower attached after
  // its event gets a new card beside the answered one.
  r.entry.pendingQuestion = PQ();
  mod._testing.attachAskFollower(r.orch, { threadId: thread.id, runId: r.runId, cardId: null });
  assert.deepEqual(qCards(thread.id).map((b) => b.state), ['answered', 'proposed']);
  // A run whose pipeline is not known yet: no card, which could never be found again (each attach would post one).
  {
    const t = createThread({});
    const orch = fakeOrch(undefined);
    n += 1;
    const runId = `uuid-run-${n}`;
    mod.runs.set(runId, { id: runId, runId, kind: 'run', orch, pipelineId: null, title: 'x', status: 'running', events: [], pendingQuestion: PQ() });
    linkRun(t.id, { runId, pipelineId: null, status: 'running' });
    for (let i = 0; i < 2; i += 1) mod._testing.attachAskFollower(orch, { threadId: t.id, runId, cardId: null });
    assert.deepEqual(qCards(t.id), []);
  }
  // A run with no open question gets no card when it is tracked.
  const quietRun = askingRun();
  quietRun.entry.pendingQuestion = null;
  const third = createThread({});
  assert.equal(mod._testing.askTrackRun(third.id, { id: quietRun.runId }, null).ok, true);
  assert.deepEqual(qCards(third.id), []);
});

test('a tracked run\'s question does not wake the chat; a card\'s does', async () => {
  const started = [];
  wake._testing.start = async (o) => { started.push(o.threadId); return { ok: true, assistantMessageId: null, job: null }; };
  try {
    const t = setup({ origin: 'track' });
    t.ask(PQ());
    const c = setup({ origin: 'card' });
    c.ask(PQ());
    await waitFor(() => started.includes(c.thread.id));
    await tick(); await tick();
    assert.equal(qCards(t.thread.id).length, 1, 'the tracked run still gets its card');
    assert.deepEqual(started.filter((id) => id === t.thread.id), [], 'no wake for a tracked run');
    assert.deepEqual(wakes(t.thread.id), []);
  } finally { wake._testing.start = null; }
});

test('a quiet follower posts no question card', () => {
  // A pull request's fix run follows quietly (resumeRun's askLinkIsPrFix): the run asks, and nothing lands in its chat.
  const s = setup({ origin: 'track', quiet: true });
  s.ask(PQ());
  assert.deepEqual(qCards(s.thread.id), []);
  assert.deepEqual(waitingNotices(s.thread.id), []);
  // Attached again while the question is open (a resume of that fix run): still none.
  mod._testing.attachAskFollower(s.orch, { threadId: s.thread.id, runId: s.runId, cardId: s.cardId, quiet: true });
  assert.deepEqual(qCards(s.thread.id), []);
  // A follower that is not quiet, attached now, posts the open question's card.
  mod._testing.attachAskFollower(s.orch, { threadId: s.thread.id, runId: s.runId, cardId: s.cardId });
  assert.deepEqual(qCards(s.thread.id).map((b) => [b.state, b.card]), [['proposed', QCARD(s)]]);
});

test('a fourth question still gets its card', () => {
  const s = setup();
  for (const id of ['q1', 'q2', 'q3', 'q4']) s.ask(PQ(id));
  assert.deepEqual(qCards(s.thread.id).map((b) => b.card.questionId), ['q1', 'q2', 'q3', 'q4']);
  assert.deepEqual(waitingNotices(s.thread.id), []);
});

test('answered by the chat\'s owner: the card is answered by you and one line follows', async () => {
  const s = setup();
  s.ask(PQ());
  const [block] = qCards(s.thread.id);
  const out = mod.answerRun(s.runId, 'q1', ANSWER, 'local');
  assert.equal(out, undefined);
  assert.deepEqual(s.answered, [{ id: 'q1', payload: ANSWER, by: 'local' }]);
  const now = findCard(s.thread.id, block.id).block;
  assert.equal(now.state, 'answered');
  assert.equal(now.card.by, 'you');
  const lines = youAnswered(s.thread.id);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'You answered: Write these four plans? Yes, all four');
  assert.deepEqual(lines[0].blocks, [{ kind: 'notice', lead: 'You answered', text: 'Write these four plans? Yes, all four' }]);
  // Resolved once: a second resolution finds nothing open and adds nothing.
  assert.equal(mod.resolvePending(s.entry, { reason: 'answered' }), false);
  assert.equal(youAnswered(s.thread.id).length, 1);
});

test('on a shared deployment another person\'s answer reads Answered elsewhere, with no line', () => {
  process.env.WORCA_IDENTITY_HEADER = 'X-Forwarded-User';
  try {
    const a = setup({ createdBy: 'ada' });
    a.ask(PQ());
    mod.answerRun(a.runId, 'q1', ANSWER, 'bob');
    const [ba] = qCards(a.thread.id);
    assert.deepEqual([ba.state, ba.card.by], ['answered', 'elsewhere']);
    assert.deepEqual(youAnswered(a.thread.id), []);
    // The owner answering on the same deployment is "you".
    const b = setup({ createdBy: 'ada' });
    b.ask(PQ());
    mod.answerRun(b.runId, 'q1', ANSWER, 'ada');
    const [bb] = qCards(b.thread.id);
    assert.deepEqual([bb.state, bb.card.by], ['answered', 'you']);
    assert.equal(youAnswered(b.thread.id).length, 1);
  } finally { delete process.env.WORCA_IDENTITY_HEADER; }
});

test('Away mode and a recovery that settled itself: Answered elsewhere, no line', () => {
  for (const reason of ['night-mode', 'network-back']) {
    const s = setup();
    s.ask(PQ('q1', { kind: 'recovery' }));
    assert.equal(mod.resolvePending(s.entry, { id: 'q1', reason }), true);
    const [b] = qCards(s.thread.id);
    assert.deepEqual([b.state, b.card.by], ['answered', 'elsewhere'], reason);
    assert.deepEqual(youAnswered(s.thread.id), [], reason);
  }
});

test('a pause, a stop and a failure close the card with their words; a restart\'s boot sweep closes what is left', async () => {
  for (const reason of ['paused', 'stopped', 'error', 'done']) {
    const s = setup();
    s.ask(PQ());
    mod.resolvePending(s.entry, { reason });
    const [b] = qCards(s.thread.id);
    const want = reason === 'done' ? 'other' : reason;
    assert.deepEqual([b.state, b.card.reason], ['closed', want], reason);
    assert.ok(CLOSED_WORDS[b.card.reason], reason);
    assert.equal(b.card.by, undefined, reason);
  }
  const open = setup();
  open.ask(PQ('q1'));
  const other = setup();
  other.ask(PQ('q7'));
  const count = sweepRunQuestionCards();
  assert.ok(count >= 2, `swept ${count}`);
  for (const s of [open, other]) {
    const [b] = qCards(s.thread.id);
    assert.deepEqual([b.state, b.card.reason], ['closed', 'restart']);
  }
  assert.equal(sweepRunQuestionCards(), 0, 'nothing left open');
  // The server's boot runs the sweep in bootMaintenance's synchronous head (review cycle 1, issue 4): a card open before
  // the boot is closed before its first await; a run that asks while the boot's later sweeps await keeps its card open.
  const stale = setup();
  stale.ask(PQ('q3'));
  const boot = mod.bootMaintenance();
  const [sb] = qCards(stale.thread.id);
  assert.deepEqual([sb.state, sb.card.reason], ['closed', 'restart'], 'swept before the first await');
  const live = setup();
  live.ask(PQ('q4'));
  await boot;
  const [lb] = qCards(live.thread.id);
  assert.equal(lb.state, 'proposed', 'a question asked during the boot stays open');
});

test('a resumed run that asks the same question again gets a new card; the closed one stays closed', () => {
  const s = setup();
  s.ask(PQ());
  mod.resolvePending(s.entry, { reason: 'paused' });
  // The resume builds a new orchestrator and a fresh follower on the same link.
  const orch2 = new EventEmitter();
  orch2.state = { ...s.orch.state };
  orch2.getState = () => ({ ...orch2.state });
  orch2.answer = () => true;
  s.entry.orch = orch2;
  mod._testing.attachAskFollower(orch2, { threadId: s.thread.id, runId: s.runId, cardId: s.cardId });
  s.entry.pendingQuestion = PQ();
  orch2.emit('question', PQ());
  const cards = qCards(s.thread.id);
  assert.deepEqual(cards.map((b) => b.state), ['closed', 'proposed']);
  mod.answerRun(s.runId, 'q1', ANSWER, 'local');
  assert.deepEqual(qCards(s.thread.id).map((b) => [b.state, b.card.reason || b.card.by]), [['closed', 'paused'], ['answered', 'you']]);
});

test('the cards: line names it', async () => {
  const s = setup();
  s.ask(PQ());
  const [b] = qCards(s.thread.id);
  const ctx = await mod._testing.resolveAskContext(s.thread.id, {});
  assert.ok(ctx.cards.some((c) => c.id === b.id && c.type === 'run-question' && c.state === 'proposed' && c.summary === 'A question from Split'),
    JSON.stringify(ctx.cards));
});

test('a chat channel gets one plain line', () => {
  const links = { thread: 'https://w.example/#chat/ask_0123abcd', run: (id) => `https://w.example/#running/${id}` };
  const issue = () => 'ref';
  const block = { kind: 'card', id: 'card_00000001', state: 'proposed', card: { type: 'run-question', run: '3f9a1c2e', runId: 'uuid-1',
    questionId: 'q1', step: 'Split', questionKind: 'clarify', summary: 'A question from Split' } };
  const p = renderCardPost(block, { issue, links });
  assert.equal(p.text, '**A question from Split**\nAnswer it in worca.');
  assert.deepEqual(p.controls, [{ kind: 'link', label: 'Open run', url: 'https://w.example/#running/uuid-1' }]);
  const done = renderCardPost({ ...block, state: 'answered', card: { ...block.card, by: 'you' } }, { issue, links });
  assert.equal(done.text, '**A question from Split**\n_answered_');
  assert.deepEqual(done.controls, []);
});
