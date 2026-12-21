// test/ui-chat-widgets-column.test.mjs — the column of a chat's widgets (plan 02 C8, 02-2a2): it loads the stored
// column for the chat on screen, paints it in the stored order, folds and hides with Undo, opens a row's file, and
// follows the signal and a chat switch. jsdom, a fake `fetch`, `storage`, `notify` and a fake panel ctx.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createChatWidgets } from '../ui/public/chat/widgets-column.mjs';
import { BUTTON_SPEC, STRAY_SPEC } from '../tools/button-audit.mjs';
import { moment } from './helpers/run-line-fixtures.mjs';

const A = 'ask_0000000a';
const B = 'ask_0000000b';
const RUN = '3f9a1c2e';
const ATT = { id: 'att_00000001', name: 'brief.md', bytes: 12, kind: 'text', mime: 'text/markdown' };

const fileRow = (path) => ({ label: path, state: 'done', open: { artifact: { run: RUN, path } } });
const PLANS = { id: 'plans', title: 'Plans', rows: [fileRow('p1t1-plan.md'), fileRow('p1t2-plan.md')] };
const NOTES = { id: 'notes', title: 'Notes', rows: [{ label: 'Brief', open: { attachment: ATT.id } }, { label: 'Gone file', open: { attachment: 'att_99999999' } }] };
const BUILD = { id: 'build', title: 'Build', rows: [{ label: 'Build it', bind: { run: 'c3d4e5f6' } }] };
const doc0 = (widgets, extra = {}) => ({ rev: 1, widgets, folded: [], hidden: [], holds: {}, ...extra });

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const deferred = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await tick(); };

/**
 * A page with the panel's children, a fake panel ctx and the column mounted on it.
 * `docs[threadId]` is what GET answers (a function of the call count may hold it); `posts` answers each POST;
 * `follows[threadId]` the runs the chat follows. `storage`, and a chip and a head slot (`slots`) when a case needs them.
 */
function rig({ docs = {}, post = () => json(200, { rev: 2 }), pageW = 1216, chatsW = 340, thread = A,
  view = 'thread', resizeObserver = null, runStore = null, other = () => null, follows = {}, storage = null,
  slots = false, fonts = null } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div class="chat-page" data-chat-page data-widgets="none">'
    + '<aside class="chat-history"></aside><div class="chat-convo"><textarea class="ask-input"></textarea></div>'
    + '<aside class="chat-widgets" id="chat-widgets"></aside></div></body></html>',
  { url: 'http://localhost:4317/' });
  const win = dom.window;
  const doc = win.document;
  Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
  if (resizeObserver) win.ResizeObserver = resizeObserver;
  const page = doc.querySelector('.chat-page');
  const width = { page: pageW };
  Object.defineProperty(page, 'clientWidth', { get: () => width.page, configurable: true });
  const column = doc.querySelector('.chat-widgets');

  const calls = [];
  const gets = (id) => calls.filter((c) => c.method === 'GET' && c.url === `/api/ask/threads/${id}/widgets`).length;
  const fetch = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const call = { url: String(url), method, body: opts.body ? JSON.parse(opts.body) : null };
    calls.push(call);
    if (method === 'POST') return post(call);
    const fl = String(url).match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})\/follows$/)?.[1];
    if (fl) return json(200, { follows: follows[fl] || [] });   // no runs followed, unless the case says
    const id = String(url).match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})\/widgets$/)?.[1];
    if (!id && other(call.url)) return other(call.url);
    const d = docs[id];
    const ans = typeof d === 'function' ? await d(gets(id)) : d;
    return ans && typeof ans.status === 'number' ? ans : json(200, ans || doc0([]));
  };
  const toasts = [];
  const opened = [];
  const state = { thread, view };
  const watchers = new Set();
  const ctx = {
    doc, win,
    threadId: () => state.thread,
    view: () => state.view,
    host: () => 'page',
    chatsPushWidth: () => chatsW,
    watch: (fn) => { watchers.add(fn); return () => watchers.delete(fn); },
    announce: () => {},
    attachment: (id) => (id === ATT.id ? { ...ATT } : null),
    revealCard: () => {},
  };
  const host = createChatWidgets({
    fetch,
    storage: storage || { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    now: () => 1_000_000,
    runStore,
    openFile: (run, path) => opened.push(['file', run, path]),
    openRun: (ref) => opened.push(['run', ref]),
    openGroup: (id) => opened.push(['group', id]),
    openAttachment: (threadId, att) => opened.push(['attachment', threadId, att]),
    notify: (o) => { toasts.push(o); return { el: null, close() {} }; },
  });
  if (fonts) Object.defineProperty(doc, 'fonts', { value: fonts, configurable: true });
  const chip = slots ? doc.createElement('div') : null;
  const head = slots ? doc.createElement('div') : null;
  if (slots) { chip.hidden = true; page.append(chip, head); }
  const handle = host.mount({ page, column, scrim: null, chip, head }, ctx);
  return {
    win, doc, page, column, chip, head, calls, gets, toasts, opened, handle, ctx, width,
    cards: () => [...column.querySelectorAll(':scope > section.chat-widget')],
    ids: () => [...column.querySelectorAll(':scope > section.chat-widget')].map((s) => s.dataset.widget),
    go: (id) => { state.thread = id; state.view = id ? 'thread' : 'home'; },
    emitThread: () => { for (const fn of [...watchers]) fn('thread'); },
    watchers,
  };
}

test('column: paints the stored order', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS, NOTES]) } });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.ids(), ['plans', 'notes'], 'the answer\'s order: the browser never sorts');
  assert.equal(r.page.dataset.widgets, 'column', 'pageW 1216, chatsW 340: 596 left');
  const [plans] = r.cards();
  assert.equal(plans.getAttribute('aria-label'), 'Plans');
  // Two rows, both done: the head's sub-line says the count, with one segment per row under the head. A folded card
  // says the same in its head (see the stored fold below).
  assert.equal(plans.dataset.hero, 'count');
  const segs = plans.querySelector(':scope > .chat-widget-segs');
  assert.equal(segs.hidden, false);
  assert.deepEqual([...segs.querySelectorAll('.chat-widget-seg')].map((x) => x.dataset.state), ['done', 'done']);
  assert.equal(plans.querySelector('.chat-widget-fold > .chat-widget-sub').textContent, '2 of 2', 'the count, in the head');
  assert.equal(plans.querySelector('.chat-widget-hero'), null, 'no figure');
  assert.deepEqual([...plans.children].map((n) => n.className), ['chat-widget-head', 'chat-widget-segs', 'chat-widget-rows'],
    'the head, the segments, the rows');
  // Each row names its mark: a done row, and an unmarked row that opens a file (its glyph).
  const marks = (card) => [...card.querySelectorAll('.chat-widget-row')].map((x) => x.dataset.mark);
  assert.deepEqual(marks(plans), ['done', 'done']);
  // Notes: two unmarked rows, each opening a file attached to the chat. Its head says how many files it holds.
  const notes = r.cards()[1];
  assert.deepEqual(marks(notes), ['file', 'file']);
  assert.equal(notes.dataset.hero, 'files');
  assert.equal(notes.querySelector('.chat-widget-sub').textContent, '2 files');
  assert.equal(notes.querySelector('.chat-widget-segs').hidden, true, 'no segments for files');
  assert.equal(r.gets(A), 1);
  // A bound row shows "…" until its facts come (02-2b). One row with no mark and nothing to open: nothing is counted.
  const r2 = rig({ docs: { [A]: doc0([BUILD]) } });
  r2.handle.relayout();
  await settle();
  assert.equal(r2.cards()[0].querySelector('.chat-widget-text').textContent, 'Build it');
  assert.equal(r2.cards()[0].hasAttribute('data-hero'), false);
  assert.equal(r2.cards()[0].querySelector(':scope > .chat-widget-segs').hidden, true);
  assert.deepEqual(marks(r2.cards()[0]), ['none']);
  r.handle.destroy();
  r2.handle.destroy();
});

test('column: where there is no room, no column (a page with no chip slot draws no chip)', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS]) }, pageW: 1056 });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'none', '436 left: the chip, drawn as nothing on a page with no chip slot');
  r.width.page = 1216;
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'column', 'the window widened');
  assert.equal(r.gets(A), 1, 'a width change asks nothing');
  r.handle.destroy();
});

test('column: relayout with nothing changed fetches and writes nothing', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS, NOTES]) } });
  r.handle.relayout();
  await settle();
  const records = [];
  const mo = new r.win.MutationObserver((rs) => records.push(...rs));
  mo.observe(r.page, { attributes: true, childList: true, subtree: true, characterData: true });
  for (let i = 0; i < 3; i++) r.handle.relayout();
  await settle();
  assert.equal(r.gets(A), 1);
  assert.deepEqual(records.map((x) => `${x.type}:${x.attributeName || ''}`), []);
  mo.disconnect();
  r.handle.destroy();
});

test('column: the signal of another chat is ignored; a newer rev loads again; an older one does not', async () => {
  const docs = { [A]: doc0([PLANS], { rev: 3 }) };
  const r = rig({ docs });
  r.handle.relayout();
  await settle();
  r.handle.onSignal({ type: 'ask-widgets', threadId: B, rev: 9 });
  await settle();
  assert.equal(r.gets(A) + r.gets(B), 1, 'another chat');
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 3 });
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 2 });
  await settle();
  assert.equal(r.gets(A), 1, 'the same or an older rev');
  docs[A] = doc0([PLANS, NOTES], { rev: 4 });
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 4 });
  await settle();
  assert.equal(r.gets(A), 2);
  assert.deepEqual(r.ids(), ['plans', 'notes']);
  r.handle.destroy();
});

test('column: a thread switch clears at once and drops a late answer', async () => {
  const held = deferred();
  const docs = {
    [A]: (n) => (n === 1 ? doc0([PLANS]) : held.p.then(() => doc0([PLANS, NOTES], { rev: 2 }))),
    [B]: doc0([BUILD]),
  };
  const r = rig({ docs });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.ids(), ['plans']);
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 2 });   // A's second GET is held
  await settle();
  assert.equal(r.gets(A), 2);
  r.go(B);
  r.handle.relayout();                                               // syncView: the wanted thread, at once
  assert.deepEqual(r.ids(), [], 'cleared at once');
  assert.equal(r.page.dataset.widgets, 'none');
  r.emitThread();                                                    // the panel's watch after B loaded
  await settle();
  assert.equal(r.gets(B), 1, 'one GET for B: the watch does not ask again');
  assert.deepEqual(r.ids(), ['build']);
  held.release();
  await settle();
  assert.deepEqual(r.ids(), ['build'], 'nothing of A is drawn');
  // A late answer that lands before B's is dropped too.
  const held2 = deferred();
  const docs2 = { [A]: () => held2.p.then(() => doc0([PLANS])), [B]: doc0([BUILD]) };
  const r2 = rig({ docs: docs2 });
  r2.handle.relayout();
  r2.go(B);
  r2.handle.relayout();
  held2.release();
  await settle();
  assert.deepEqual(r2.ids(), ['build']);
  r.handle.destroy();
  r2.handle.destroy();
});

test('column: an older answer of the same chat paints nothing', async () => {
  const held = deferred();
  const docs = { [A]: (n) => (n === 1 ? held.p.then(() => doc0([PLANS], { rev: 1 })) : doc0([PLANS, NOTES], { rev: 2 })) };
  const r = rig({ docs });
  r.handle.relayout();                                               // the first GET is held
  r.handle.reload();                                                 // a newer one answers first
  await settle();
  assert.deepEqual(r.ids(), ['plans', 'notes']);
  held.release();
  await settle();
  assert.deepEqual(r.ids(), ['plans', 'notes'], 'the older answer is dropped');
  r.handle.destroy();
});

test('column: leaving the thread for home clears the column', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS]) } });
  r.handle.relayout();
  await settle();
  r.go(null);
  r.handle.relayout();
  assert.deepEqual(r.ids(), []);
  assert.equal(r.page.dataset.widgets, 'none');
  assert.equal(r.gets(A), 1);
  r.handle.destroy();
});

test('column: a reconnect loads again', async () => {
  const docs = { [A]: doc0([PLANS], { rev: 1 }) };
  const r = rig({ docs });
  r.handle.relayout();
  await settle();
  docs[A] = doc0([PLANS, NOTES], { rev: 2 });                         // the signal was lost while offline
  r.handle.reload();
  await settle();
  assert.equal(r.gets(A), 2);
  assert.deepEqual(r.ids(), ['plans', 'notes']);
  r.handle.destroy();
});

test('column: a new card rises in once', async () => {
  const docs = { [A]: doc0([PLANS], { rev: 1 }), [B]: doc0([NOTES]) };
  const r = rig({ docs });
  r.handle.relayout();
  await settle();
  const first = r.cards()[0];
  assert.ok(first.hasAttribute('data-enter'), 'first sight of plans in this chat');
  first.dispatchEvent(new r.win.Event('animationend', { bubbles: true }));
  assert.equal(first.hasAttribute('data-enter'), false, 'dropped once the rise ran: a hide and show never replays it');
  docs[A] = doc0([PLANS, NOTES], { rev: 2 });
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 2 });
  await settle();
  const [plans, notes] = r.cards();
  assert.equal(plans, first, 'the same element');
  assert.equal(plans.hasAttribute('data-enter'), false);
  assert.ok(notes.hasAttribute('data-enter'), 'notes is new');
  r.go(B); r.handle.relayout(); await settle();
  r.go(A); r.handle.relayout(); await settle();
  assert.deepEqual(r.ids(), ['plans', 'notes']);
  assert.ok(r.cards().every((c) => !c.hasAttribute('data-enter')), 'not after a reload of the same chat in the page');
  r.handle.destroy();
});

test('column: fold posts and reverts on failure', async () => {
  let answer = json(200, { rev: 2 });
  const r = rig({ docs: { [A]: doc0([PLANS]) }, post: () => answer });
  r.handle.relayout();
  await settle();
  const fold = () => r.cards()[0].querySelector('.chat-widget-fold');
  fold().click();
  assert.equal(r.cards()[0].hasAttribute('data-folded'), true, 'flipped at once');
  assert.equal(fold().getAttribute('aria-expanded'), 'false');
  assert.equal(r.cards()[0].querySelector('.chat-widget-segs').hidden, true, 'folded: the segments go');
  assert.equal(r.cards()[0].querySelector('.chat-widget-sub').textContent, '2 of 2', 'and the head keeps the count');
  const posted = r.calls.filter((c) => c.method === 'POST');
  assert.deepEqual(posted.map((c) => [c.url, c.body]), [[`/api/ask/threads/${A}/widgets/plans`, { folded: true }]]);
  await settle();
  assert.equal(r.cards()[0].hasAttribute('data-folded'), true, 'kept after the answer');
  answer = json(500, { error: 'disk full' });
  fold().click();
  assert.equal(r.cards()[0].hasAttribute('data-folded'), false);
  await settle();
  assert.deepEqual(r.calls.filter((c) => c.method === 'POST').at(-1).body, { folded: false });
  assert.equal(r.cards()[0].hasAttribute('data-folded'), true, 'flipped back');
  assert.equal(fold().getAttribute('aria-expanded'), 'false');
  assert.equal(r.cards()[0].querySelector('.chat-widget-segs').hidden, true, 'the segments with it');
  assert.equal(r.cards()[0].querySelector('.chat-widget-sub').textContent, '2 of 2');
  assert.deepEqual(r.toasts.map((t) => [t.tone, t.title, t.detail, t.subject]),
    [['err', 'Could not fold the widget.', 'disk full', `chat:${A}`]]);
  r.handle.destroy();
});

test('column: a stored fold paints folded', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS, NOTES], { folded: ['notes'] }) } });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.cards().map((c) => c.hasAttribute('data-folded')), [false, true]);
  assert.deepEqual(r.cards().map((c) => c.querySelector('.chat-widget-rows').hidden), [false, true]);
  r.handle.destroy();
  // A folded card with a count: the segments hide with the rows, and the head keeps the count.
  const r2 = rig({ docs: { [A]: doc0([PLANS, NOTES], { folded: ['plans'] }) } });
  r2.handle.relayout();
  await settle();
  const [plans] = r2.cards();
  assert.equal(plans.hasAttribute('data-folded'), true);
  assert.equal(plans.dataset.hero, 'count', 'it still has a count');
  assert.equal(plans.querySelector('.chat-widget-segs').hidden, true, 'not drawn while folded');
  assert.equal(plans.querySelector('.chat-widget-fold > .chat-widget-sub').textContent, '2 of 2', 'the count, in the fold button');
  assert.equal(plans.querySelector('.chat-widget-fold').getAttribute('aria-expanded'), 'false');
  r2.handle.destroy();
});

test('column: hide, Undo, and gone', async () => {
  const answers = [];
  const docs = { [A]: doc0([PLANS, NOTES, BUILD]) };
  const r = rig({ docs, post: (call) => answers.shift()?.(call) ?? json(200, { rev: 2 }) });
  r.handle.relayout();
  await settle();
  r.cards()[0].querySelector('.chat-widget-fold').focus();
  r.cards()[0].querySelector('.chat-widget-hide').click();
  assert.deepEqual(r.ids(), ['notes', 'build'], 'removed at once');
  assert.equal(r.doc.activeElement, r.cards()[0].querySelector('.chat-widget-fold'), 'the next card\'s fold button');
  assert.deepEqual(r.calls.filter((c) => c.method === 'POST').map((c) => [c.url, c.body]),
    [[`/api/ask/threads/${A}/widgets/plans`, { hidden: true }]]);
  await settle();
  const t = r.toasts.at(-1);
  assert.deepEqual([t.tone, t.title, t.detail, t.key, t.subject, t.action.label], ['info', 'Hidden', 'Plans', 'chat-widget-hidden', `chat:${A}`, 'Undo']);

  docs[A] = doc0([PLANS, NOTES, BUILD], { rev: 3 });
  t.action.run();
  await settle();
  assert.deepEqual(r.calls.filter((c) => c.method === 'POST').at(-1).body, { hidden: false });
  assert.deepEqual(r.ids(), ['plans', 'notes', 'build'], 'back, as the server reads it');

  // Gone: the chat changed what is shown since.
  r.cards()[2].querySelector('.chat-widget-hide').click();
  await settle();
  assert.equal(r.doc.activeElement, r.doc.querySelector('textarea.ask-input'), 'the last card: the composer');
  answers.push(() => json(409, { error: 'gone' }));
  r.toasts.at(-1).action.run();
  await settle();
  assert.deepEqual([r.toasts.at(-1).tone, r.toasts.at(-1).title, r.toasts.at(-1).detail, r.toasts.at(-1).subject],
    ['warn', "It can't come back now.", 'The chat changed what is shown since. Ask the chat to show it again.', `chat:${A}`]);

  // A refused hide puts the card back.
  answers.push(() => json(500, { error: 'disk full' }));
  r.cards()[0].querySelector('.chat-widget-hide').click();
  assert.deepEqual(r.ids(), ['notes']);
  await settle();
  assert.deepEqual(r.ids(), ['plans', 'notes']);
  assert.deepEqual([r.toasts.at(-1).tone, r.toasts.at(-1).title, r.toasts.at(-1).detail, r.toasts.at(-1).subject],
    ['err', 'Could not hide the widget.', 'disk full', `chat:${A}`]);
  r.handle.destroy();
});

test('column: opening', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS, NOTES]) } });
  r.handle.relayout();
  await settle();
  const [plans, notes] = r.cards();
  plans.querySelector('button.chat-widget-row').click();
  const [brief, gone] = notes.querySelectorAll('button.chat-widget-row');
  brief.click();
  gone.click();
  assert.deepEqual(r.opened, [['file', RUN, 'p1t1-plan.md'], ['attachment', A, ATT]]);
  assert.deepEqual(r.toasts.map((t) => [t.tone, t.title, t.subject]), [['info', 'This file is no longer in the chat.', `chat:${A}`]]);
  r.handle.destroy();
});

test('column: bound rows read "…" and open nothing until their facts come (02-2b)', async () => {
  const r = rig({ docs: { [A]: doc0([{ id: 'many', title: 'Many', rows: [
    ...Array.from({ length: 11 }, (_, i) => ({ label: `Row ${i}` })), { bind: { run: 'c3d4e5f6' } }, { bind: { run: 'd4e5f6a7' } }] }]) } });
  r.handle.relayout();
  await settle();
  const card = r.cards()[0];
  assert.equal(card.querySelectorAll('button.chat-widget-row').length, 0);
  const more = card.querySelector('.chat-widget-more');
  assert.equal(more.tagName, 'DIV', 'a cut row not loaded has no target');
  assert.equal(more.textContent, '+2 more');
  r.handle.destroy();
});

test('column: 404 means no widgets; another failure keeps what is shown', async () => {
  const docs = { [A]: doc0([PLANS]) };
  const r = rig({ docs });
  r.handle.relayout();
  await settle();
  docs[A] = json(500, { error: 'boom' });
  r.handle.reload();
  await settle();
  assert.deepEqual(r.ids(), ['plans'], 'a 500 keeps what is shown');
  docs[A] = () => Promise.reject(new Error('offline'));
  r.handle.reload();
  await settle();
  assert.deepEqual(r.ids(), ['plans'], 'a network failure too');
  docs[A] = json(404, { error: 'Not found' });
  r.handle.reload();
  await settle();
  assert.deepEqual(r.ids(), []);
  assert.equal(r.page.dataset.widgets, 'none');
  r.handle.destroy();
});

test('column: every button of a card is a .btn or a control the button audit knows', async () => {
  const many = { id: 'many', title: 'Many', rows: [...Array.from({ length: 12 }, (_, i) => fileRow(`p${i}.md`)), { bind: { run: 'c3d4e5f6' } }] };
  const r = rig({ docs: { [A]: doc0([PLANS, NOTES, many]) } });
  r.handle.relayout();
  await settle();
  const buttons = [...r.column.querySelectorAll('button')];
  assert.ok(buttons.length > 6);
  const controls = BUTTON_SPEC.controls.join(',');
  assert.deepEqual(buttons.filter((b) => !b.classList.contains('btn') && !b.closest(controls)).map((b) => b.className), []);
  const allow = STRAY_SPEC.allow.join(',');
  assert.deepEqual(buttons.filter((b) => !b.classList.contains('btn') && !b.matches(allow)).map((b) => b.className), [],
    'a live audit counts no stray');
  r.handle.destroy();
});

test('column: a card draws its main button last, and a press goes to the button that was pressed', async () => {
  const GO = { id: 'go', title: 'Go', rows: [{ label: 'One' }], buttons: [{ id: 'start', label: 'Start' }, { id: 'later', label: 'Later' }] };
  const r = rig({ docs: { [A]: doc0([GO]) } });
  r.handle.relayout();
  await settle();
  const btns = () => [...r.cards()[0].querySelectorAll(':scope > .chat-widget-btns > button')];
  assert.deepEqual(btns().map((b) => [b.dataset.button, b.className, b.textContent]),
    [['later', 'btn btn-pill btn-soft', 'Later'], ['start', 'btn btn-primary btn-pill btn-accent', 'Start']],
    'the stored first button is the main one: primary, and last in the row (at the right)');
  assert.equal(r.cards()[0].lastElementChild.className, 'chat-widget-btns', 'the buttons close the card');
  const presses = () => r.calls.filter((c) => c.method === 'POST').map((c) => c.url);
  btns()[1].click();
  await settle();
  assert.deepEqual(presses(), [`/api/ask/threads/${A}/widgets/go/buttons/start/press`], 'the last in the row is the stored first');
  // A press on a button's words: the button is found by its id, never by its place in the row.
  btns()[0].querySelector('.chat-widget-btn-label').click();
  await settle();
  assert.deepEqual(presses(), [`/api/ask/threads/${A}/widgets/go/buttons/start/press`, `/api/ask/threads/${A}/widgets/go/buttons/later/press`]);
  r.handle.destroy();
});

test('column: destroy stops listening', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS]) } });
  r.handle.destroy();
  assert.equal(r.watchers.size, 0);
  r.handle.relayout();
  await settle();
  assert.equal(r.calls.length, 0);
});

test('column: a bound run moves on a store poke with no widget request', async () => {
  // A run the tab holds (02-2b): its row reads the live store and moves on the store's poke, with no chat turn.
  const snaps = new Map();
  const subs = new Set();
  const step = (status, active) => ({ status, stepper: { version: 2, graph: { nodes: [
    { id: 'n_a', kind: 'agent', key: 'key_a', label: 'Split', ports: { inputs: [], outputs: [], await: true } }], wires: [] } },
  steps: [], active });
  snaps.set('r7', { runId: 'r7', pipelineId: 'c3d4e5f6', title: 'Build', status: 'running', terminal: false,
    run: step('running', [{ nodeId: 'n_a', executionId: 'x:n_a:1' }]) });
  const runStore = {
    get: (id) => snaps.get(id) || null,
    byPipeline: (pid) => [...snaps.values()].find((x) => x.pipelineId === pid) || null,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
  const r = rig({ docs: { [A]: doc0([BUILD]) }, runStore });
  r.handle.relayout();
  await settle();
  const end = () => r.cards()[0].querySelector('.chat-widget-word').textContent;
  assert.equal(r.cards()[0].querySelector('.chat-widget-text').textContent, 'Build it');
  assert.equal(end(), 'Working · Split', 'the held run\'s word and step');
  snaps.set('r7', { ...snaps.get('r7'), status: 'stopped', terminal: true, run: step('stopped', []) });
  for (const fn of [...subs]) fn('r7', 'state');
  await settle();
  assert.equal(end(), 'Stopped', 'moved with the run');
  assert.deepEqual(r.calls.map((c) => c.url), [`/api/ask/threads/${A}/widgets`, `/api/ask/threads/${A}/follows`],
    'the chat\'s two reads (its widgets, the runs it follows); no widget request, no run request');
  // The row opens the fullest reference the facts know.
  r.cards()[0].querySelector('button.chat-widget-row').click();
  assert.deepEqual(r.opened, [['run', { pipelineId: 'c3d4e5f6', runId: 'r7' }]]);
  r.handle.destroy();
  assert.equal(subs.size, 0, 'destroy lets the store go');
});

test('column: leaving the chat forgets the bound runs: no re-read once no chat shows', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flush = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
  const RUN_URL = '/api/ask/runs/c3d4e5f6';
  const state = { id: 'c3d4e5f6', title: 'Saved', status: 'running', projectKey: 'proj-0001', target: 'project', steps: [], active: [] };
  const r = rig({ docs: { [A]: doc0([BUILD]) }, other: (url) => (url === RUN_URL ? json(200, { state, live: null }) : null) });
  r.handle.relayout();
  await flush();
  const reads = () => r.calls.filter((c) => c.url === RUN_URL).length;
  assert.equal(reads(), 1, 'a run the tab does not hold is read once');
  t.mock.timers.tick(30_000);
  await flush();
  assert.equal(reads(), 2, 'a running run is read again while a card binds it');
  r.go(null);
  r.handle.relayout();
  t.mock.timers.tick(120_000);
  await flush();
  assert.equal(reads(), 2, 'no chat on screen: nothing binds it any more');
  r.handle.destroy();
});

test('column: a reload asks a failed fact read again at once', async () => {
  const RUN_URL = '/api/ask/runs/c3d4e5f6';
  const state = { id: 'c3d4e5f6', title: 'Saved', status: 'running', projectKey: 'proj-0001', target: 'project', steps: [], active: [] };
  let up = false;
  const r = rig({ docs: { [A]: doc0([BUILD]) }, other: (url) => (url === RUN_URL ? json(up ? 200 : 500, up ? { state, live: null } : {}) : null) });
  r.handle.relayout();
  await settle();
  const reads = () => r.calls.filter((c) => c.url === RUN_URL).length;
  assert.equal(reads(), 1);
  const word = () => r.cards()[0].querySelector('.chat-widget-word')?.textContent ?? '';
  assert.equal(word(), '', 'not loaded');
  up = true;
  r.handle.reload();                 // the socket came back
  await settle();
  assert.equal(reads(), 2, 'read again with the column, not 30 s later');
  assert.match(word(), /^Working/);
  r.handle.destroy();
});

test('column: Undo after a chat switch posts to its own chat and paints nothing here', async () => {
  const docs = { [A]: doc0([PLANS, NOTES]), [B]: doc0([BUILD]) };
  const r = rig({ docs });
  r.handle.relayout();
  await settle();
  r.cards()[0].querySelector('.chat-widget-hide').click();
  await settle();
  const undo = r.toasts.at(-1);
  assert.equal(undo.action.label, 'Undo');
  r.go(B);
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.ids(), ['build']);
  const before = r.calls.length;
  undo.action.run();
  await settle();
  const after = r.calls.slice(before);
  assert.deepEqual(after.filter((c) => c.method === 'POST').map((c) => [c.url, c.body]),
    [[`/api/ask/threads/${A}/widgets/plans`, { hidden: false }]], 'one POST, to the chat it was hidden in');
  assert.equal(after.filter((c) => c.method === 'GET').length, 0, 'the chat on screen is not loaded over');
  assert.deepEqual(r.ids(), ['build'], 'only this chat\'s cards');
  r.handle.destroy();
});

test('column: a hide or fold that fails after a chat switch rolls back nothing and says nothing here', async () => {
  const gate = deferred();
  const docs = { [A]: doc0([PLANS, NOTES]), [B]: doc0([{ ...PLANS, title: 'Plans of B' }]) };
  const r = rig({ docs, post: () => gate.p.then(() => json(500, { error: 'disk full' })) });
  r.handle.relayout();
  await settle();
  r.cards()[0].querySelector('.chat-widget-fold').click();            // plans folds, its POST held
  r.cards()[1].querySelector('.chat-widget-hide').click();            // notes hides, its POST held
  assert.equal(r.calls.filter((c) => c.method === 'POST').length, 2);
  r.go(B);
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.ids(), ['plans']);
  const card = r.cards()[0];
  assert.equal(card.hasAttribute('data-folded'), false);
  gate.release();
  await settle();
  assert.deepEqual(r.ids(), ['plans'], 'no rollback paint');
  assert.equal(r.cards()[0].hasAttribute('data-folded'), false, 'B\'s same-id card is not flipped');
  assert.equal(r.cards()[0].getAttribute('aria-label'), 'Plans of B');
  assert.deepEqual(r.toasts, [], 'no toast on B');
  r.handle.destroy();
});

test('column: the column writes no card height and reads none (cards are as tall as what they hold)', async () => {
  const P = '3f9a1c2e';
  const snaps = new Map([['r7', { source: 'live', runId: 'r7', pipelineId: P, title: 'Team invites', projectKey: null,
    workspaceId: null, projectDir: '/w/app', status: 'running', pendingQuestion: null, terminal: false, branch: 'feat/x', run: moment(3) }]]);
  const runStore = {
    get: (id) => snaps.get(id) || null,
    byPipeline: (pid) => [...snaps.values()].find((x) => x.pipelineId === pid) || null,
    subscribe() { return () => {}; },
  };
  const follow = { key: 'card:card_1a2b3c4d', kind: 'run', run: P, liveId: 'r7', sequence: null, title: 'Team invites',
    project: 'worca', origin: 'card', cardId: 'card_1a2b3c4d', ended: false, at: '2026-12-05T11:00:00.000Z' };
  const fontsReady = deferred();
  const r = rig({ docs: { [A]: doc0([PLANS, NOTES]) }, follows: { [A]: [follow] }, runStore, fonts: { ready: fontsReady.p } });
  // Every card's laid-out height is counted where it is read (a card would be 200px tall).
  let reads = 0;
  const proto = r.win.HTMLElement.prototype;
  Object.defineProperty(proto, 'offsetHeight', { configurable: true, get() {
    if (this.matches('.chat-widget, .chat-run-card')) reads += 1;
    return 200;
  } });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'column');
  assert.ok(r.column.querySelector('.chat-run-card'), 'the run\'s card is painted');
  r.cards().at(-1).querySelector('.chat-widget-fold').click();          // a fold
  await settle();
  Object.defineProperty(r.column, 'clientWidth', { get: () => 320, configurable: true });
  r.handle.relayout();                                                   // a new width
  fontsReady.release();                                                  // the fonts come
  await settle();
  assert.equal(r.column.querySelectorAll('[data-size]').length, 0, 'no card carries a size');
  assert.equal(reads, 0, 'no card\'s height is read');
  r.handle.destroy();
});
