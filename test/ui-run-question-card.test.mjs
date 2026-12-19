// test/ui-run-question-card.test.mjs — plan 06 (C8): a run's question as its own chat card. Proposed: the heading, the
// run page's own panel (mounted through controls.paintQuestion) and View run, repainted on the run's frames, answered
// through the chat's own delegate (controls.answer); answered by you draws nothing (the "You answered" line is the one
// line); answered elsewhere and closed read their receipt.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { RUN_QUESTION_TYPE, buildRunQuestionCard, registerRunQuestionCard } from '../ui/public/chat/run-question-card.mjs';
import { chatCardBuilder, _resetChatExtensions } from '../ui/public/chat/extensions.mjs';
import { registerAskRenderer } from '../ui/public/ask/registry.mjs';
import { CLOSED_WORDS } from '../src/shared/run-question.mjs';

const doms = [];
afterEach(() => { for (const d of doms.splice(0)) d.window.close(); _resetChatExtensions(); });
const settle = () => new Promise((r) => setTimeout(r, 0));

registerAskRenderer('clarify', { render() {}, collect: (panel) => ({ answers: ((panel && panel.__answers) || []) }) });

const CARD = { type: 'run-question', run: '3f9a1c2e', runId: 'uuid-1', questionId: 'q1', step: 'Split', questionKind: 'clarify', summary: 'A question from Split' };
const block = (state = 'proposed', over = {}) => ({ kind: 'card', id: 'card_0000000e', state, card: { ...CARD, ...over } });
const PQ = { id: 'q1', kind: 'clarify', nodeId: 'n_split', questions: [{ id: 'q', question: 'Write these four plans?' }] };

function fakeStore() {
  const snaps = new Map();
  const subs = new Set();
  return { snaps, subs,
    get: (id) => snaps.get(id) || null,
    byPipeline: (pid) => [...snaps.values()].find((s) => s.pipelineId === pid) || null,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    poke(runId, type = 'state') { for (const fn of [...subs]) fn(runId, type); } };
}

function rig({ answer = async () => true, held = true } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  doms.push(dom);
  const store = fakeStore();
  if (held) store.snaps.set('uuid-1', { runId: 'uuid-1', pipelineId: '3f9a1c2e', pendingQuestion: PQ });
  const log = { painted: [], released: [], answered: [] };
  const controls = {
    paintQuestion(ref, host) {
      log.painted.push(ref);
      const panel = host.querySelector('.qpanel');
      panel.innerHTML = '<button class="qopt">Yes, all four</button><div class="qpanel-foot"><button class="btn btn-primary" data-qpanel-submit>Submit</button></div>';
      panel.__answers = [{ id: 'q', question: 'Write these four plans?', choice: 'Yes, all four' }];
      panel.classList.remove('hidden');
      return { id: 'q1', kind: 'clarify', heading: 'A question from Split', step: 'Split' };
    },
    releaseQuestion(host) { log.released.push(host); const p = host.querySelector('.qpanel'); if (p) { p.innerHTML = ''; p.classList.add('hidden'); } },
    answer(ref, qid, payload) { log.answered.push([ref, qid, payload]); return answer(); },
  };
  const ctx = { doc: dom.window.document, win: dom.window, runStore: store };
  return { dom, doc: dom.window.document, store, controls, ctx, log };
}

test('proposed: the heading, the run page\'s panel and View run; the panel repaints on the run\'s frames', () => {
  const r = rig();
  const { el, dispose } = buildRunQuestionCard(block(), r.ctx, r.controls);
  r.doc.body.appendChild(el);
  assert.ok(el.matches('section.chat-rc-q.chat-run-q'));
  assert.equal(el.getAttribute('aria-label'), 'A question from Split');
  assert.equal(el.dataset.questionId, 'q1');
  assert.equal(el.querySelector('h3.chat-rc-q-head').textContent, 'A question from Split');
  const panel = el.querySelector('.qpanel');
  assert.equal(panel.classList.contains('hidden'), false);
  assert.ok(panel.querySelector('[data-qpanel-submit]'));
  assert.equal(el.querySelector('.chat-run-q-wait').hidden, true);
  const view = el.querySelector('a.chat-run-q-run');
  assert.deepEqual([view.textContent, view.getAttribute('href')], ['View run', '#running/uuid-1']);
  assert.deepEqual(r.log.painted, [{ runId: 'uuid-1', pipelineId: '3f9a1c2e' }]);
  // A frame of this run repaints; another run's frame does not.
  r.store.poke('uuid-1');
  assert.equal(r.log.painted.length, 2);
  r.store.poke('uuid-other');
  assert.equal(r.log.painted.length, 2);
  // The run moved on to another question: this card's panel goes, the wait line shows.
  r.store.snaps.set('uuid-1', { runId: 'uuid-1', pipelineId: '3f9a1c2e', pendingQuestion: { ...PQ, id: 'q2' } });
  r.store.poke('uuid-1');
  assert.equal(r.log.painted.length, 2);
  assert.equal(panel.classList.contains('hidden'), true);
  assert.equal(el.querySelector('.chat-run-q-wait').hidden, false);
  assert.equal(el.querySelector('h3.chat-rc-q-head').textContent, 'A question from Split');
  dispose();
});

test('proposed while the tab does not hold the question: the heading and …, no panel', () => {
  const r = rig({ held: false });
  const { el } = buildRunQuestionCard(block(), r.ctx, r.controls);
  assert.equal(el.querySelector('h3.chat-rc-q-head').textContent, 'A question from Split');
  const wait = el.querySelector('p.chat-run-q-wait');
  assert.deepEqual([wait.textContent, wait.hidden], ['…', false]);
  assert.equal(el.querySelector('.qpanel').classList.contains('hidden'), true);
  assert.deepEqual(r.log.painted, []);
  // The run arrives in this tab (its hello): the panel paints.
  r.store.snaps.set('uuid-1', { runId: 'uuid-1', pipelineId: '3f9a1c2e', pendingQuestion: PQ });
  r.store.poke('uuid-1');
  assert.equal(r.log.painted.length, 1);
  assert.equal(wait.hidden, true);
  assert.equal(el.querySelector('.qpanel').classList.contains('hidden'), false);
});

test('the panel sits in the chat\'s question body (the red disc of a failed step keys on it); a card with its own head says its title once', () => {
  const r = rig();
  const hosts = [];
  const paint = r.controls.paintQuestion;
  let own = false;
  r.controls.paintQuestion = (ref, host) => { hosts.push(host); const q = paint(ref, host); return own ? { ...q, stepCard: true } : q; };
  const { el } = buildRunQuestionCard(block(), r.ctx, r.controls);
  const body = el.querySelector(':scope > .chat-rc-qbody');
  assert.ok(body, 'the body');
  assert.ok(body.querySelector(':scope > .qpanel'), 'the panel inside it');
  assert.deepEqual(hosts, [body], 'the renderer paints into the body');
  const head = el.querySelector('h3.chat-rc-q-head');
  assert.equal(head.hidden, false, 'a plain question: its heading');
  own = true;
  r.store.poke('uuid-1');
  assert.equal(head.hidden, true, 'a gate, a failed step or an agreement says its title in its own head');
  // The run moved on: the wait line and the card\'s heading again.
  r.store.snaps.set('uuid-1', { runId: 'uuid-1', pipelineId: '3f9a1c2e', pendingQuestion: { ...PQ, id: 'q2' } });
  r.store.poke('uuid-1');
  assert.deepEqual([head.hidden, head.textContent], [false, 'A question from Split']);
  assert.ok(r.log.released.includes(body), 'the body is released');
});

test('a renderer that paints another question than the card\'s leaves the panel hidden', () => {
  const r = rig();
  r.controls.paintQuestion = (ref, host) => { r.log.painted.push(ref); host.querySelector('.qpanel').classList.remove('hidden'); return { id: 'q9', heading: 'Other' }; };
  const { el } = buildRunQuestionCard(block(), r.ctx, r.controls);
  assert.equal(el.querySelector('.qpanel').classList.contains('hidden'), true);
  assert.equal(el.querySelector('.chat-run-q-wait').hidden, false);
  assert.equal(el.querySelector('h3.chat-rc-q-head').textContent, 'A question from Split');
  assert.ok(r.log.released.length >= 1);
});

test('Submit makes one answer call with the card\'s ids; a false or failed answer shows the card\'s error line', async () => {
  for (const [name, answer, failed] of [['ok', async () => true, false], ['false', async () => false, true], ['throws', async () => { throw new Error('offline'); }, true]]) {
    const r = rig({ answer });
    const { el } = buildRunQuestionCard(block(), r.ctx, r.controls);
    r.doc.body.appendChild(el);
    el.querySelector('[data-qpanel-submit]').click();
    await settle();
    assert.deepEqual(r.log.answered, [[{ runId: 'uuid-1', pipelineId: '3f9a1c2e' }, 'q1',
      { answers: [{ id: 'q', question: 'Write these four plans?', choice: 'Yes, all four' }] }]], name);
    const err = el.querySelector('.chat-rc-q-err');
    assert.equal(err.hidden, !failed, name);
    if (failed) assert.equal(err.textContent, 'Answer not sent. It is still in the form; check the connection and send it again.');
  }
  // Not held: a click sends nothing.
  const r = rig();
  const { el } = buildRunQuestionCard(block(), r.ctx, r.controls);
  r.store.snaps.set('uuid-1', { runId: 'uuid-1', pipelineId: '3f9a1c2e', pendingQuestion: { ...PQ, id: 'q2' } });
  const btn = el.querySelector('[data-qpanel-submit]');
  btn.click();
  await settle();
  assert.deepEqual(r.log.answered, []);
});

test("an answer refused with a reason shows Not sent and the reason on the card's error line", async () => {
  const REASON = 'the answer was not taken: the question is no longer pending';
  const r = rig({ answer: async () => REASON });
  const { el } = buildRunQuestionCard(block(), r.ctx, r.controls);
  r.doc.body.appendChild(el);
  el.querySelector('[data-qpanel-submit]').click();
  await settle();
  const err = el.querySelector('.chat-rc-q-err');
  assert.equal(err.hidden, false);
  assert.equal(err.textContent, `Not sent: ${REASON}`);
  // the same element is reused: a later throw reads the connection text again
  r.controls.answer = () => { throw new Error('offline'); };
  el.querySelector('[data-qpanel-submit]').click();
  await settle();
  assert.equal(err.hidden, false);
  assert.match(err.textContent, /^Answer not sent\./);
});

test('answered by you draws nothing; answered elsewhere reads Answered elsewhere; closed reads its reason', () => {
  const r = rig();
  const you = buildRunQuestionCard(block('answered', { by: 'you' }), r.ctx, r.controls).el;
  assert.ok(you.matches('div.chat-run-q'));
  assert.equal(you.hidden, true);
  assert.equal(you.childNodes.length, 0);
  const elsewhere = buildRunQuestionCard(block('answered', { by: 'elsewhere' }), r.ctx, r.controls).el;
  assert.equal(elsewhere.querySelector('.chat-rc-receipt').textContent, 'Answered elsewhere');
  for (const reason of ['paused', 'stopped', 'error', 'restart', 'other']) {
    const c = buildRunQuestionCard(block('closed', { reason }), r.ctx, r.controls).el;
    assert.equal(c.querySelector('.chat-rc-receipt').textContent, CLOSED_WORDS[reason], reason);
  }
  assert.equal(buildRunQuestionCard(block('closed', { reason: 'nope' }), r.ctx, r.controls).el.querySelector('.chat-rc-receipt').textContent, 'Not answered.');
  // v3 Δ9: the card route can dismiss it; it reads closed.
  assert.equal(buildRunQuestionCard(block('dismissed'), r.ctx, r.controls).el.querySelector('.chat-rc-receipt').textContent, CLOSED_WORDS.other);
  assert.deepEqual(r.log.painted, [], 'no settled card mounts a panel');
  assert.equal(r.store.subs.size, 0, 'no settled card listens to the run');
});

test('dispose drops the subscription and releases the panel', async () => {
  const r = rig();
  const { el, dispose } = buildRunQuestionCard(block(), r.ctx, r.controls);
  assert.equal(r.store.subs.size, 1);
  dispose();
  assert.equal(r.store.subs.size, 0);
  assert.ok(r.log.released.includes(el.querySelector('.chat-rc-qbody')));
  // After dispose a click sends nothing (the delegate is gone).
  el.querySelector('[data-qpanel-submit]')?.click();
  await settle();
  assert.deepEqual(r.log.answered, []);
});

test('registerRunQuestionCard registers the type with its controls', () => {
  const r = rig();
  assert.equal(RUN_QUESTION_TYPE, 'run-question');
  registerRunQuestionCard({ controls: r.controls });
  const build = chatCardBuilder('run-question');
  assert.equal(typeof build, 'function');
  const { el } = build(block(), r.ctx);
  assert.equal(el.querySelector('h3.chat-rc-q-head').textContent, 'A question from Split');
  assert.equal(r.log.painted.length, 1);
});
