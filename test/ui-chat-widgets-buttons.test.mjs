// test/ui-chat-widgets-buttons.test.mjs — a widget's buttons in the column and the chip (plan 02 C12, C13, 02-4): the
// four states, the press and each of its answers (README S11), one in-flight guard per button shared by the chip and the
// card, a press answered after a chat switch (Δ1), a button that cannot be pressed staying focusable (Δ2), what a screen
// reader hears, and a card's tab order. The button's face is the square card's (redesign 2026-12-09): its state in
// `data-state`, a clock while it is scheduled, three dots while it starts or its press is out, the main button last in
// the card's row. jsdom, a fake `fetch` whose press answers can be held, a fake panel ctx.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createChatWidgets } from '../ui/public/chat/widgets-column.mjs';

const A = 'ask_0000000a';
const B = 'ask_0000000b';
const CARD = 'card_1a2b3c4d';
const RUN = '3f9a1c2e';
const fileRow = (path) => ({ label: path, state: 'done', open: { artifact: { run: RUN, path } } });
const BUILD_ALL = { id: 'build-all', label: 'Build all in a row', propose: { title: 'Build all' } };
const PLANS = { id: 'plans', title: 'Plans', rows: [fileRow('p1t1-plan.md'), { label: 'Note' }, fileRow('p1t2-plan.md')], buttons: [BUILD_ALL] };
const TWO = { ...PLANS, buttons: [BUILD_ALL, { id: 'one', label: 'Build one', propose: { title: 'One' } }] };
const NOTES = { id: 'notes', title: 'Notes', rows: [{ label: 'Brief' }] };
const doc0 = (widgets, extra = {}) => ({ rev: 1, widgets, folded: [], hidden: [], holds: {}, ...extra });
const held = (state, key = 'plans/build-all') => ({ [key]: { card: CARD, state } });
const PRESS = `/api/ask/threads/${A}/widgets/plans/buttons/build-all/press`;
const PRESS_ONE = `/api/ask/threads/${A}/widgets/plans/buttons/one/press`;

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const deferred = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await tick(); };

/**
 * The panel's page with every slot of the widgets, a fake ctx and the column mounted on it. `docs[thread]` is what the
 * widgets GET answers (a function of the call count may vary it); `press(call)` answers each press POST.
 */
function rig({ docs = {}, press = () => json(200, { cardId: CARD }), pageW = 1216, chatsW = 340, thread = A,
  pressTimeoutMs = 15000 } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div class="chat-page" data-chat-page data-widgets="none">'
    + '<aside class="chat-history"></aside><div class="chat-convo"><header class="chat-head"><span class="chat-widgets-head"></span></header>'
    + '<div class="ask-composer"><div class="chat-widgets-chip" data-chat-widgets-chip role="group" aria-label="Widgets" hidden></div>'
    + '<div class="ask-queue" hidden></div><div class="ask-composer-box"><textarea class="ask-input"></textarea></div></div></div>'
    + '<aside class="chat-widgets" id="chat-widgets" aria-label="Widgets"></aside><div class="chat-widgets-scrim" hidden></div>'
    + '</div></body></html>', { url: 'http://localhost:4317/' });
  const win = dom.window;
  const doc = win.document;
  Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
  const page = doc.querySelector('.chat-page');
  const width = { page: pageW };
  Object.defineProperty(page, 'clientWidth', { get: () => width.page, configurable: true });
  const column = doc.querySelector('.chat-widgets');
  const chip = doc.querySelector('.chat-widgets-chip');
  const calls = [];
  const gets = (id) => calls.filter((c) => c.method === 'GET' && c.url === `/api/ask/threads/${id}/widgets`).length;
  const presses = () => calls.filter((c) => c.method === 'POST' && /\/press$/.test(c.url));
  const fetch = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const call = { url: String(url), method, body: opts.body === undefined ? undefined : opts.body };
    calls.push(call);
    if (method === 'POST' && /\/press$/.test(call.url)) return press(call);
    if (method === 'POST') return json(200, { rev: 2 });
    const id = String(url).match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})\/widgets$/)?.[1];
    const d = docs[id];
    const ans = typeof d === 'function' ? d(gets(id)) : d;
    return json(200, ans || doc0([]));
  };
  const toasts = [];
  const said = [];
  const revealed = [];
  const state = { thread };
  const ctx = {
    doc, win,
    threadId: () => state.thread,
    view: () => (state.thread ? 'thread' : 'home'),
    host: () => 'page',
    chatsPushWidth: () => chatsW,
    watch: () => () => {},
    announce: (text) => said.push(text),
    attachment: () => null,
    revealCard: (id) => { revealed.push(id); return true; },
    closeChats: () => {},
  };
  const host = createChatWidgets({
    fetch, storage: null, now: () => 1_000_000,
    openFile() {}, openRun() {}, openGroup() {}, openAttachment() {},
    notify: (o) => { toasts.push(o); return { el: null, close() {} }; },
    pressTimeoutMs,
  });
  const handle = host.mount({ page, column, scrim: doc.querySelector('.chat-widgets-scrim'), chip, head: doc.querySelector('.chat-widgets-head') }, ctx);
  const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  return {
    win, doc, page, column, chip, handle, ctx, width, calls, gets, presses, toasts, said, revealed, click,
    card: (id = 'plans') => column.querySelector(`:scope > section.chat-widget[data-widget="${id}"]`),
    button: (id = 'build-all', w = 'plans') => column.querySelector(`:scope > section[data-widget="${w}"] > .chat-widget-btns > button[data-button="${id}"]`),
    chipButton: () => chip.querySelector(':scope > button.btn'),
    go: (id) => { state.thread = id; },
  };
}
/** A button's face (widget-card.mjs paintButtonFace): its words, the three dots, the clock. */
const labelOf = (b) => b.querySelector(':scope > span.chat-widget-btn-label');
const dotsOf = (b) => b.querySelector(':scope > span.chat-widget-btn-dots');
const clockOf = (b) => b.querySelector(':scope > .chat-widget-btn-ic');
const ready = (b, label = 'Build all in a row') => {
  assert.equal(b.textContent, label);
  assert.equal(labelOf(b).textContent, label, 'its words in a span of their own');
  assert.equal(b.dataset.state, 'ready');
  assert.equal(b.children.length, 1, 'its words alone: no dots, no clock');
  assert.equal(b.hasAttribute('aria-busy'), false, 'not busy');
  assert.equal(b.hasAttribute('aria-disabled'), false, 'pressable');
  assert.equal(b.disabled, false);
};
const busy = (b, label = 'Build all in a row') => {
  assert.equal(b.textContent, label, 'the label stays');
  assert.equal(b.dataset.state, 'ready', 'its press is out: no hold yet, so its state is still its own');
  assert.ok(dotsOf(b), 'three dots while the press is out');
  assert.deepEqual([...b.children], [labelOf(b), dotsOf(b)], 'the dots after the label');
  assert.equal(dotsOf(b).getAttribute('aria-hidden'), 'true');
  assert.equal(b.getAttribute('aria-busy'), 'true');
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(b.disabled, false, 'focusable (Δ2)');
};

test('buttons: the four states', async () => {
  const states = ['ready', 'waiting', 'starting', 'scheduled'];
  const r = rig({ docs: { [A]: (n) => doc0([TWO], { rev: n, holds: n === 1 || n > states.length ? {} : held(states[n - 1]) }) } });
  r.handle.relayout();
  await settle();
  ready(r.button());
  assert.equal(r.button().className, 'btn btn-primary btn-pill btn-accent');
  ready(r.button('one'), 'Build one');
  assert.equal(r.button('one').className, 'btn btn-pill btn-soft');
  const main = r.button();
  for (const [n, label] of [[2, 'Waiting for your answer'], [3, 'Starting'], [4, 'Scheduled']]) {
    r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: n });
    await settle();
    const b = r.button();
    assert.equal(b, main, `${label}: the same element`);
    assert.equal(b.textContent, label);
    assert.equal(labelOf(b).textContent, label);
    assert.equal(b.dataset.state, states[n - 1], `${label}: the state is said in data-state`);
    assert.equal(b.getAttribute('aria-disabled'), 'true', `${label}: not pressable`);
    assert.equal(b.hasAttribute('aria-busy'), false, `${label}: held by its card, no press is out`);
    assert.equal(b.disabled, false, `${label}: never disabled (Δ2)`);
    assert.equal(b.className, 'btn btn-primary btn-pill btn-accent');
    // Starting draws three dots after its word (so the word has no "…"); Scheduled a clock before it.
    assert.equal(!!dotsOf(b), label === 'Starting', `${label}: dots only while it starts`);
    assert.equal(!!clockOf(b), label === 'Scheduled', `${label}: a clock only while it is scheduled`);
    if (label === 'Starting') assert.equal(b.lastElementChild, dotsOf(b));
    if (label === 'Scheduled') assert.equal(b.firstElementChild, clockOf(b));
    ready(r.button('one'), 'Build one');
  }
  // The hold goes: ready again, its own words alone.
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 5 });
  await settle();
  assert.equal(r.button(), main);
  ready(r.button());
  r.handle.destroy();
});

test('buttons: the main button stands last in the card\'s row, at the right; each button posts its own press and has its own guard', async () => {
  const hold = deferred();
  const r = rig({ docs: { [A]: (n) => doc0([TWO], { rev: n, holds: n >= 2 ? held('waiting', 'plans/one') : {} }) },
    press: (call) => (call.url === PRESS_ONE ? hold.p : json(200, { cardId: CARD })) });
  r.handle.relayout();
  await settle();
  const row = () => [...r.card().querySelectorAll(':scope > .chat-widget-btns > button')];
  assert.deepEqual(row().map((b) => [b.dataset.button, b.className]), [['one', 'btn btn-pill btn-soft'], ['build-all', 'btn btn-primary btn-pill btn-accent']],
    'the widget\'s first button is the main one, and the last in the row');
  // The first in the row is the second button: a press on it is its own, found by its id and not by its place.
  r.click(row()[0]);
  busy(r.button('one'), 'Build one');
  ready(r.button());
  // The main one, pressed while the other's press is out: one guard per button, so it posts too.
  r.click(row()[1]);
  await settle();
  assert.deepEqual(r.presses().map((c) => c.url), [PRESS_ONE, PRESS]);
  assert.deepEqual(r.revealed, [CARD], 'the main button\'s answer');
  busy(r.button('one'), 'Build one');
  ready(r.button());
  hold.release(json(200, { cardId: CARD }));
  await settle();
  ready(r.button('one'), 'Build one');
  assert.deepEqual(r.revealed, [CARD, CARD]);
  // A hold on the second button alone: it waits, the main one stays ready and in its place.
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 2 });
  await settle();
  assert.deepEqual(row().map((b) => [b.dataset.button, b.dataset.state]), [['one', 'waiting'], ['build-all', 'ready']]);
  assert.equal(r.button('one').textContent, 'Waiting for your answer');
  assert.equal(r.button('one').className, 'btn btn-pill btn-soft', 'the class is kept in every state');
  ready(r.button());
  r.handle.destroy();
});

test('buttons: a press reveals its card; open: true the same', async () => {
  let answer = json(200, { cardId: CARD });
  const r = rig({ docs: { [A]: doc0([PLANS]) }, press: () => answer });
  r.handle.relayout();
  await settle();
  r.click(r.button());
  await settle();
  assert.deepEqual(r.presses().map((c) => [c.url, c.body]), [[PRESS, undefined]], 'a POST with no body');
  assert.deepEqual(r.revealed, [CARD]);
  ready(r.button());
  answer = json(200, { cardId: CARD, open: true });
  r.click(r.button());
  await settle();
  assert.deepEqual(r.revealed, [CARD, CARD], 'a second press finds the card open: shown again');
  assert.deepEqual(r.toasts, []);
  assert.equal(r.gets(A), 1, 'the hold comes with the next signal: no GET of its own');
  r.handle.destroy();
});

test('buttons: busy, refused, network and no answer, with C12\'s words; the button is ready again after each', async () => {
  let answer;
  const r = rig({ docs: { [A]: doc0([PLANS]) }, press: () => answer(), pressTimeoutMs: 30 });
  r.handle.relayout();
  await settle();
  const cases = [
    [() => json(409, { error: 'busy' }), { tone: 'warn', title: 'The chat is replying. Try again in a moment.' }],
    [() => json(409, { error: 'refused', reason: 'the project is gone' }), { tone: 'warn', title: "This can't be started any more: the project is gone" }],
    [() => { throw new Error('Failed to fetch'); }, { tone: 'err', title: 'Could not press "Build all in a row".', detail: 'Failed to fetch' }],
    [() => new Promise(() => {}), { tone: 'err', title: 'Could not press "Build all in a row".', detail: 'No answer' }],
  ];
  for (const [ans, want] of cases) {
    answer = ans;
    r.toasts.length = 0;
    r.click(r.button());
    await new Promise((res) => setTimeout(res, 60));
    await settle();
    assert.equal(r.toasts.length, 1, want.title);
    const { tone, title, detail } = r.toasts[0];
    assert.deepEqual({ tone, title, ...(want.detail ? { detail } : {}) }, want);
    ready(r.button());
  }
  assert.deepEqual(r.revealed, []);
  assert.equal(r.gets(A), 1, 'none of them loads the column again');
  r.handle.destroy();
});

test('buttons: pressing shows nothing; changed and no such button load the column again', async () => {
  let answer;
  const r = rig({ docs: { [A]: doc0([PLANS]) }, press: () => answer });
  r.handle.relayout();
  await settle();
  answer = json(409, { error: 'pressing' });
  r.click(r.button());
  await settle();
  assert.deepEqual(r.toasts, [], 'pressed in another window: nothing is said');
  assert.equal(r.gets(A), 1, 'no new GET: the hold comes with the signal');
  ready(r.button());
  for (const [i, ans] of [json(409, { error: 'changed' }), json(404, { error: 'no such button' }), json(404, { error: 'Not found' })].entries()) {
    answer = ans;
    r.click(r.button());
    await settle();
    assert.equal(r.gets(A), 2 + i, 'one GET of the widgets');
    assert.deepEqual(r.toasts, [], 'and nothing is said');
  }
  assert.deepEqual(r.revealed, []);
  r.handle.destroy();
});

test('buttons: a double press posts once; the busy label stays; a held button posts nothing (Δ2)', async () => {
  const hold = deferred();
  let n = 0;
  const r = rig({ docs: { [A]: (k) => doc0([PLANS], { rev: k, holds: k >= 2 ? held('waiting') : {} }) },
    press: () => { n += 1; return hold.p; } });
  r.handle.relayout();
  await settle();
  const b = r.button();
  b.focus();
  r.click(b);
  busy(r.button());
  r.click(r.button());
  await settle();
  assert.equal(n, 1, 'two presses post once');
  busy(r.button());
  assert.equal(r.button(), b, 'the same element');
  assert.equal(r.doc.activeElement, b, 'the focus stays on the button, never <body>');
  hold.release(json(200, { cardId: CARD }));
  await settle();
  ready(r.button());
  assert.deepEqual(r.revealed, [CARD]);
  // The hold arrives with the signal: the button reads Waiting, and a click on it posts nothing.
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 2 });
  await settle();
  assert.equal(r.button().textContent, 'Waiting for your answer');
  assert.equal(r.doc.activeElement, b, 'still focused');
  r.click(r.button());
  await settle();
  assert.equal(n, 1, 'a held state posts nothing');
  assert.equal(r.button().hasAttribute('aria-busy'), false, 'and never turns busy');
  r.handle.destroy();
});

test('buttons: the chip\'s button and the card\'s share one guard', async () => {
  const hold = deferred();
  let n = 0;
  const r = rig({ docs: { [A]: (k) => doc0([TWO, NOTES], { rev: k, holds: k >= 2 ? held('starting') : {} }) },
    pageW: 1056, press: () => { n += 1; return hold.p; } });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'chip');
  const cb = r.chipButton();
  assert.ok(cb, 'the first widget\'s first button, in the chip');
  assert.equal(r.chip.lastElementChild, cb, 'after the chip\'s left part');
  assert.equal(cb.className, 'btn btn-primary btn-pill btn-accent', 'primary while ready');
  assert.equal(cb.dataset.button, 'build-all');
  ready(cb);
  r.click(cb);
  busy(r.chipButton());
  busy(r.button());
  r.click(r.button());
  await settle();
  assert.equal(n, 1, 'one press for the chip and the card together');
  hold.release(json(200, { cardId: CARD }));
  await settle();
  ready(r.chipButton());
  ready(r.button());
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 2 });
  await settle();
  // One painter draws the face on the chip and on the card: the same words, the same state, the same dots.
  for (const b of [r.chipButton(), r.button()]) {
    assert.equal(b.textContent, 'Starting');
    assert.equal(b.dataset.state, 'starting');
    assert.deepEqual([...b.children], [labelOf(b), dotsOf(b)], 'its word, then three dots');
    assert.equal(dotsOf(b).children.length, 3);
    assert.equal(b.getAttribute('aria-disabled'), 'true');
    assert.equal(b.hasAttribute('aria-busy'), false);
  }
  assert.equal(r.chipButton(), cb, 'the chip\'s button is the same element through every state');
  assert.equal(r.chipButton().className, 'btn btn-pill btn-soft', 'no longer primary once held');
  assert.equal(r.button().className, 'btn btn-primary btn-pill btn-accent', 'the card\'s keeps its class');
  r.click(r.chipButton());
  await settle();
  assert.equal(n, 1, 'a held chip button posts nothing');
  // The column again: the chip and its button hide with it.
  r.width.page = 1216;
  r.handle.relayout();
  assert.equal(r.chip.hidden, true);
  r.handle.destroy();
});

test('buttons: a press answered after a chat switch reveals nothing; after a reload of the same chat it reveals (Δ1)', async () => {
  let hold = deferred();
  const r = rig({ docs: { [A]: doc0([PLANS]), [B]: doc0([NOTES]) }, press: () => hold.p });
  r.handle.relayout();
  await settle();
  r.click(r.button());
  r.go(B);
  r.handle.relayout();
  await settle();
  hold.release(json(200, { cardId: CARD }));
  await settle();
  assert.deepEqual(r.revealed, [], 'the answer is for chat A, and B is on screen');
  assert.deepEqual(r.toasts, []);
  r.go(A);
  r.handle.relayout();
  await settle();
  ready(r.button());
  // The same chat read again (a reconnect) while the press is out: the answer still reveals.
  hold = deferred();
  r.click(r.button());
  r.handle.reload();
  await settle();
  busy(r.button());
  hold.release(json(200, { cardId: CARD }));
  await settle();
  assert.deepEqual(r.revealed, [CARD]);
  ready(r.button());
  // A refusal for a chat left behind says nothing here either.
  hold = deferred();
  r.click(r.button());
  r.go(B);
  r.handle.relayout();
  await settle();
  hold.release(json(409, { error: 'busy' }));
  await settle();
  assert.deepEqual(r.toasts, []);
  // The panel already shows another chat and the column is not told yet: the answer is still chat A's.
  r.go(A);
  r.handle.relayout();
  await settle();
  hold = deferred();
  r.click(r.button());
  r.go(B);
  hold.release(json(200, { cardId: CARD }));
  await settle();
  assert.deepEqual(r.revealed, [CARD], 'nothing more revealed: B is the chat on screen');
  r.handle.destroy();
});

test('buttons: a state change is announced; a new widget once; rows that move say nothing', async () => {
  const states = [{}, held('waiting'), held('waiting'), held('starting'), held('scheduled'), {}];
  const rows = (k) => (k === 3 ? [...PLANS.rows, { label: 'Moved' }] : PLANS.rows);
  const r = rig({ docs: { [A]: (k) => doc0([{ ...PLANS, rows: rows(k) }], { rev: k, holds: states[k - 1] }), [B]: doc0([NOTES]) } });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.said, ['Shown beside the chat: Plans'], 'shown for the first time in this chat');
  const expect = ['Shown beside the chat: Plans'];
  for (const [k, words] of [[2, 'Build all in a row: waiting for your answer'], [3, null], [4, 'Build all in a row: starting'],
    [5, 'Build all in a row: scheduled'], [6, 'Build all in a row: ready']]) {
    r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: k });
    await settle();
    if (words) expect.push(words);
    assert.deepEqual(r.said, expect, `rev ${k}`);
  }
  // A chat switch and back: the widget is not new in this chat, and nothing changed state.
  r.go(B);
  r.handle.relayout();
  await settle();
  r.go(A);
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.said, [...expect, 'Shown beside the chat: Notes'], 'only B\'s first widget is said');
  r.handle.destroy();
});

test('buttons: the tab order of a card: fold, ×, the rows that open, the buttons as they stand in their row (the main one last, at the right)', async () => {
  const r = rig({ docs: { [A]: doc0([TWO]) } });
  r.handle.relayout();
  await settle();
  const focusable = [...r.card().querySelectorAll('button, [tabindex]')].filter((el) => !el.closest('[hidden]') && el.tabIndex >= 0);
  assert.deepEqual(focusable.map((el) => el.getAttribute('aria-label') || el.querySelector('.chat-widget-name')?.textContent || el.textContent), [
    'Plans', 'Hide Plans', 'Open p1t1-plan.md', 'Open p1t2-plan.md', 'Build one', 'Build all in a row',
  ]);
  assert.ok(focusable[0].classList.contains('chat-widget-fold'));
  // The segments between the head and the rows hold nothing to stop on.
  assert.equal(r.card().querySelector(':scope > .chat-widget-segs').querySelectorAll('button, a, [tabindex]').length, 0);
  assert.ok(focusable.slice(-2).every((el) => el.parentElement.classList.contains('chat-widget-btns')));
  r.handle.destroy();
});
