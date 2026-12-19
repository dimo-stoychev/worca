// test/ui-sequence-stop-card.test.mjs — plan 04 C9 (04-3b): a stopped run sequence's one message in the chat. The raised
// card (.rpc-card) with the stop's mark, its head and line, the also line, and Cancel the rest · Skip · Retry; a press
// posts the card's ids to the verb's route; an answered card is one line. Registered with the chat's action cards.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { makePanel, openChat } from './helpers/ask-panel-harness.mjs';
import { _resetChatExtensions } from '../ui/public/chat/extensions.mjs';
import { registerChatActionCards } from '../ui/public/chat/action-cards.mjs';
import { buildSequenceStopCard } from '../ui/public/chat/sequence-stop-card.mjs';

const TID = 'ask_00000001';
const CARD_ID = 'card_0000ab01';
const SEQ = 'seq_0a1b2c3d';
const CARD = { type: 'sequence-stop', sequenceId: SEQ, position: 2, title: 'Invites', reason: 'failed', waiting: 2, alsoSkips: ['Billing page'] };
const block = (over = {}, card = {}) => ({ kind: 'card', id: CARD_ID, state: 'proposed', ...over, card: { ...CARD, ...card } });

beforeEach(() => _resetChatExtensions());

/** A card ctx over its own document; `answer(url, init)` is the fetch's answer. */
function ctxOf(answer = () => ({ ok: true, status: 200, json: async () => ({ ok: true }) })) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const calls = [];
  const ctx = {
    doc: dom.window.document, win: dom.window, threadId: () => TID,
    fetch: async (url, init) => { calls.push({ url, init }); return answer(url, init); },
  };
  return { ctx, calls, doc: dom.window.document };
}
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.Event('click', { bubbles: true }));
const tick = () => new Promise((r) => setTimeout(r, 0));

test('the card is an rpc-card with the failed mark, the head, the line, the also line, and Cancel the rest, Skip, Retry in that order, Retry primary', () => {
  const { ctx } = ctxOf();
  const { el } = buildSequenceStopCard(block(), ctx);
  assert.ok(el.classList.contains('rpc-card') && el.classList.contains('ask-seqstop') && el.classList.contains('is-proposed'));
  assert.equal(el.getAttribute('role'), 'group');
  assert.equal(el.getAttribute('aria-label'), 'Run sequence stopped');
  assert.equal(el.dataset.chatSeqStop, 'proposed');
  const dot = el.querySelector('.ask-seqstop-head .status-dot');
  assert.equal(dot.dataset.state, 'failed', 'failed: the failed mark');
  assert.equal(el.querySelector('.ask-seqstop-head').textContent, '“Invites” failed');
  assert.equal(el.querySelector('.ask-seqstop-line').textContent, '2 runs after it are waiting.');
  assert.equal(el.querySelector('.ask-seqstop-also').textContent, 'Skip also leaves out: Billing page.');
  const err = el.querySelector('.ask-card-err');
  assert.equal(err.getAttribute('aria-live'), 'polite');
  const btns = [...el.querySelectorAll('.ask-seqstop-actions button')];
  assert.deepEqual(btns.map((b) => [b.textContent, b.dataset.seqVerb]), [['Cancel the rest', 'cancel'], ['Skip', 'skip'], ['Retry', 'retry']]);
  assert.ok(btns[0].classList.contains('btn-quiet') && btns.every((b) => b.classList.contains('btn') && b.classList.contains('btn-sm')));
  assert.ok(btns[2].classList.contains('btn-primary') && !btns[1].classList.contains('btn-primary') && !btns[0].classList.contains('btn-primary'));
  assert.ok(el.querySelector('.ask-seqstop-actions > .ask-seqstop-spacer'), 'the spacer sits between Cancel the rest and Skip');
  assert.equal(btns[0].nextElementSibling.className, 'ask-seqstop-spacer');
  // A stopped member reads the stopped mark (stateMark('stopped')); not-started is a failure; no also line without others.
  const stopped = buildSequenceStopCard(block({}, { reason: 'stopped', waiting: 1, alsoSkips: [] }), ctx).el;
  assert.equal(stopped.querySelector('.status-dot').dataset.state, 'waiting');
  assert.equal(stopped.querySelector('.ask-seqstop-head').textContent, '“Invites” was stopped');
  assert.equal(stopped.querySelector('.ask-seqstop-line').textContent, '1 run after it is waiting.');
  assert.equal(stopped.querySelector('.ask-seqstop-also'), null);
  const never = buildSequenceStopCard(block({}, { reason: 'not-started', waiting: 0 }), ctx).el;
  assert.equal(never.querySelector('.status-dot').dataset.state, 'failed');
  assert.equal(never.querySelector('.ask-seqstop-head').textContent, '“Invites” could not start');
  assert.equal(never.querySelector('.ask-seqstop-line').textContent, 'It was the last run.');
});

test('a press posts { askThreadId, askCardId } to the verb\'s route; a refusal shows the error and frees the buttons', async () => {
  let refuse = true;
  const { ctx, calls } = ctxOf(() => (refuse
    ? { ok: false, status: 409, json: async () => ({ error: 'This run sequence is busy. Try again in a moment.' }) }
    : { ok: true, status: 200, json: async () => ({ ok: true }) }));
  const { el } = buildSequenceStopCard(block(), ctx);
  const btn = (v) => el.querySelector(`[data-seq-verb="${v}"]`);
  click(btn('retry'));
  assert.ok(['cancel', 'skip', 'retry'].every((v) => btn(v).disabled), 'a press disables the three');
  await tick(); await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `/api/run-sequences/${SEQ}/retry`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].init.body), { askThreadId: TID, askCardId: CARD_ID });
  assert.equal(el.querySelector('.ask-card-err').textContent, 'This run sequence is busy. Try again in a moment.');
  assert.ok(['cancel', 'skip', 'retry'].every((v) => btn(v).disabled === false), 'a refusal frees them');
  // A thrown fetch reads as an error too, and frees the buttons.
  const off = ctxOf(() => { throw new TypeError('Failed to fetch'); });
  const card2 = buildSequenceStopCard(block(), off.ctx).el;
  click(card2.querySelector('[data-seq-verb="skip"]'));
  await tick(); await tick();
  assert.equal(off.calls[0].url, `/api/run-sequences/${SEQ}/skip`);
  assert.equal(card2.querySelector('.ask-card-err').textContent, 'Failed to fetch');
  assert.equal(card2.querySelector('[data-seq-verb="skip"]').disabled, false);
  // A success needs no repaint (the flip's frame redraws the card): the buttons stay held, the error line cleared.
  refuse = false;
  click(btn('cancel'));
  await tick(); await tick();
  assert.equal(calls.at(-1).url, `/api/run-sequences/${SEQ}/cancel`);
  assert.equal(el.querySelector('.ask-card-err').textContent, '');
  assert.ok(btn('cancel').disabled && btn('retry').disabled);
  // A second press while one is out posts nothing more.
  const n = calls.length;
  click(btn('skip'));
  await tick();
  assert.equal(calls.length, n);
});

test('an applied card is one line: Skipped · Billing data', () => {
  const { ctx } = ctxOf();
  const { el } = buildSequenceStopCard(block({ state: 'applied' }, { title: 'Billing data', result: { verb: 'skip', at: 't' } }), ctx);
  assert.ok(el.classList.contains('ask-card-stub') && el.classList.contains('ask-seqstop-stub'));
  assert.equal(el.querySelector('.ask-seqstop-word').textContent, 'Skipped');
  assert.equal(el.textContent, 'Skipped · Billing data');
  assert.equal(el.querySelectorAll('button').length, 0);
  for (const [verb, word] of [['retry', 'Retried'], ['cancel', 'Canceled the rest'], ['none', 'No longer stopped']]) {
    const line = buildSequenceStopCard(block({ state: 'applied' }, { result: { verb } }), ctx).el;
    assert.equal(line.textContent, `${word} · Invites`, verb);
  }
});

test('a growth stop (chat flow C15): its sentence, no line, no Skip; Cancel the rest, Plan again, and Build anyway for open plans', async () => {
  const { ctx, calls } = ctxOf();
  const text = '“Plan accounts” has 3 plans. 1 still have open points: Billing. Build anyway, or plan again.';
  const grow = (reason, t = text) => block({}, { position: 1, title: 'Plan accounts', reason, waiting: 0, alsoSkips: [], grow: true, text: t });
  const open = buildSequenceStopCard(grow('open-plans'), ctx).el;
  assert.equal(open.querySelector('.ask-seqstop-head').textContent, text, 'the head is the growth sentence');
  assert.equal(open.querySelector('.status-dot').dataset.state, 'failed');
  assert.equal(open.querySelector('.ask-seqstop-line'), null, 'never "It was the last run."');
  assert.equal(open.querySelector('.ask-seqstop-also'), null);
  const btns = (el) => [...el.querySelectorAll('.ask-seqstop-actions button')].map((b) => [b.textContent, b.dataset.seqVerb, b.classList.contains('btn-primary')]);
  assert.deepEqual(btns(open), [['Cancel the rest', 'cancel', false], ['Plan again', 'retry', false], ['Build anyway', 'build', true]]);
  for (const reason of ['no-plans', 'too-many', 'refused']) {
    const el = buildSequenceStopCard(grow(reason, `It is ${reason}.`), ctx).el;
    assert.equal(el.querySelector('.ask-seqstop-head').textContent, `It is ${reason}.`, reason);
    assert.deepEqual(btns(el), [['Cancel the rest', 'cancel', false], ['Plan again', 'retry', true]], reason);
  }
  // Told while the build workflow could not take the plans (noRetry): only Cancel the rest, on a growth stop and on a
  // stop of the planning run alike.
  for (const reason of ['refused', 'open-plans']) {
    const el = buildSequenceStopCard(block({}, { position: 1, title: 'Plan accounts', reason, waiting: 0, alsoSkips: [], grow: true, text, noRetry: true }), ctx).el;
    assert.deepEqual(btns(el), [['Cancel the rest', 'cancel', false]], reason);
  }
  const plannedNo = buildSequenceStopCard(block({}, { position: 1, title: 'Plan accounts', reason: 'failed', waiting: 0, alsoSkips: [], planning: true, noRetry: true }), ctx).el;
  assert.deepEqual(btns(plannedNo), [['Cancel the rest', 'cancel', false]]);
  click(open.querySelector('[data-seq-verb="build"]'));
  await tick();
  assert.deepEqual(calls.map((c) => c.url), [`/api/run-sequences/${SEQ}/build`]);
  // An ordinary stop of the planning run: its head, no line, no Skip (nothing after it to skip yet).
  const planning = buildSequenceStopCard(block({}, { position: 1, title: 'Plan accounts', reason: 'failed', waiting: 0, alsoSkips: [], planning: true }), ctx).el;
  assert.equal(planning.querySelector('.ask-seqstop-head').textContent, '“Plan accounts” failed');
  assert.equal(planning.querySelector('.ask-seqstop-line'), null);
  assert.deepEqual(btns(planning), [['Cancel the rest', 'cancel', false], ['Retry', 'retry', true]]);
  // Answered: a Retry on a growth stop reads Planning again; Build anyway reads Building anyway.
  const answered = (verb, card = {}) => buildSequenceStopCard(block({ state: 'applied' }, { title: 'Plan accounts', result: { verb }, ...card }), ctx).el.textContent;
  assert.equal(answered('retry', { grow: true }), 'Planning again · Plan accounts');
  assert.equal(answered('build', { grow: true }), 'Building anyway · Plan accounts');
  assert.equal(answered('retry'), 'Retried · Plan accounts', 'a plain Retry reads as before');
});

test('registered with the chat\'s action cards: a stored sequence-stop card draws in the chat and its press posts', async () => {
  registerChatActionCards();
  const posts = [];
  const json = (b, status = 200) => ({ ok: status < 400, status, json: async () => b });
  const ctx = makePanel({ fetchHandler: (url, opts) => {
    const method = (opts.method || 'GET').toUpperCase();
    if (url.startsWith('/api/run-sequences/') && method === 'POST') { posts.push({ url, body: JSON.parse(opts.body), headers: opts.headers }); return json({ ok: true }); }
    if (url.split('?')[0] === `/api/ask/threads/${TID}`) {
      return json({ thread: { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} },
        attachments: [], runLinks: [], inFlight: null, messages: [{ id: 'askm_00000001', threadId: TID, seq: 2, role: 'assistant', text: '', status: 'done', createdAt: 't',
          blocks: [block()] }] });
    }
    return json({});
  } });
  await openChat(ctx, TID);
  for (let i = 0; i < 4; i += 1) await ctx.tick();
  ctx.flush();
  const card = ctx.doc.querySelector('.ask-seqstop');
  assert.ok(card, 'the panel drew the registered card');
  assert.equal(card.querySelectorAll('.rpc-card .run-card, .chat-rc').length, 0, 'never a run card');
  card.querySelector('[data-seq-verb="skip"]').click();
  for (let i = 0; i < 3; i += 1) await ctx.tick();
  assert.deepEqual(posts.map((p) => [p.url, p.body]), [[`/api/run-sequences/${SEQ}/skip`, { askThreadId: TID, askCardId: CARD_ID }]]);
});

test('a card the reviewer stopped names it with the reason on one line, the full text in its tooltip; markup in the reason stays text; a person\'s stop and a card stored without a reason read as before', async () => {
  const { readFile } = await import('node:fs/promises');
  const doc = new JSDOM('<!doctype html><body></body>').window.document;
  const ctx = { doc, fetch: async () => ({ ok: true }), threadId: () => 'thread_1' };
  const { el } = buildSequenceStopCard(block({}, { reason: 'stopped', waiting: 1, alsoSkips: [], reviewReason: 'the <b>plan</b> said stop.' }), ctx);
  const head = el.querySelector('.ask-seqstop-head');
  const said = '“Invites” was stopped by the reviewer: the <b>plan</b> said stop';
  assert.equal(head.textContent, said);
  assert.equal(el.querySelector('.ask-seqstop-text').getAttribute('title'), said);
  assert.equal(el.querySelector('b'), null);
  assert.equal(head.dataset.by, 'reviewer');
  const old = buildSequenceStopCard(block({}, { reason: 'stopped', waiting: 1, alsoSkips: [] }), ctx).el;
  assert.equal(old.querySelector('.ask-seqstop-text').hasAttribute('title'), false);
  assert.equal(old.querySelector('.ask-seqstop-head').hasAttribute('data-by'), false);
  assert.equal(old.querySelector('.ask-seqstop-head').textContent, '“Invites” was stopped');
  const css = await readFile(new URL('../ui/public/chat/sequence-stop-card.css', import.meta.url), 'utf8');
  const rule = css.match(/\.ask-seqstop-head\[data-by="reviewer"\] \.ask-seqstop-text\{([^}]*)\}/);
  assert.ok(rule, 'the reviewer rule exists');
  assert.match(rule[1], /white-space:nowrap/);
  assert.match(rule[1], /text-overflow:ellipsis/);
});
