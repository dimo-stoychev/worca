// test/ui-chat-widgets-chip.test.mjs — the chip, the sheet and the head's button of a chat's widgets (plan 02 C11, C13,
// 02-3): where the column has no room the cards fold into one strip above the message box; a press opens the same
// aside as a sheet over the page; the chat head's Widgets button closes the column for this chat and opens it again.
// The sheet's first focus is the first run's fold (the top row of its run card: a group has no fold button of its own),
// else the first widget's; the chip's button wears the card button's face (widget-card.mjs paintButtonFace).
// jsdom, a fake `fetch`, a fake `storage` and a fake panel ctx with the panel's slots (scrim, chip, head).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createChatWidgets } from '../ui/public/chat/widgets-column.mjs';
import { WIDGETS_KEY } from '../ui/public/chat/widgets-layout.mjs';
import { BUTTON_SPEC, STRAY_SPEC } from '../tools/button-audit.mjs';
import { ICONS } from '../ui/public/icons.mjs';
import { moment } from './helpers/run-line-fixtures.mjs';

const A = 'ask_0000000a';
const B = 'ask_0000000b';
const BUILD = { id: 'build', title: 'Build', rows: [{ label: 'Compile', state: 'done' }, { label: 'Link', state: 'ask' }] };
const PLANS = { id: 'plans', title: 'Plans', rows: [{ label: 'One', state: 'done' }] };
const doc0 = (widgets, extra = {}) => ({ rev: 1, widgets, folded: [], hidden: [], holds: {}, ...extra });
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const deferred = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await tick(); };

/** A Map-backed localStorage. */
function memStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, m };
}

/** The panel's page with every slot of the widgets (C7), a fake ctx and the column mounted on it. `post(call)` answers
 *  each POST (a 200 by default); `other(url)` any GET that is neither the widgets nor the follows read. */
function rig({ docs = {}, pageW = 1056, chatsW = 340, thread = A, host = 'page', storage = memStorage(), winW = 1440, follows = {},
  runStore = null, now = () => 1_000_000, post = () => json(200, { rev: 2 }), other = () => null } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div class="chat-page" data-chat-page data-widgets="none">'
    + '<aside class="chat-history"></aside><div class="chat-convo"><header class="chat-head"><button class="opener-elsewhere">x</button>'
    + '<span class="chat-widgets-head"></span></header>'
    + '<div class="ask-composer"><div class="chat-widgets-chip" data-chat-widgets-chip role="group" aria-label="Widgets" hidden></div>'
    + '<div class="ask-queue" hidden></div><div class="ask-composer-box"><textarea class="ask-input"></textarea></div></div></div>'
    + '<aside class="chat-widgets" id="chat-widgets" aria-label="Widgets"></aside><div class="chat-widgets-scrim" hidden></div>'
    + '</div></body></html>', { url: 'http://localhost:4317/' });
  const win = dom.window;
  const doc = win.document;
  Object.defineProperty(win, 'innerWidth', { value: winW, configurable: true });
  const page = doc.querySelector('.chat-page');
  const width = { page: pageW };
  Object.defineProperty(page, 'clientWidth', { get: () => width.page, configurable: true });
  const column = doc.querySelector('.chat-widgets');
  const scrim = doc.querySelector('.chat-widgets-scrim');
  const chip = doc.querySelector('.chat-widgets-chip');
  const head = doc.querySelector('.chat-widgets-head');
  const calls = [];
  const fetch = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const call = { url: String(url), method, body: opts.body ? JSON.parse(opts.body) : null };
    calls.push(call);
    if (method === 'POST') return post(call);
    const fid = String(url).match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})\/follows$/)?.[1];
    if (fid) return json(200, { follows: follows[fid] || [] });   // the runs the chat follows (C10): none by default
    const id = String(url).match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})\/widgets$/)?.[1];
    if (!id && other(call.url)) return other(call.url);
    return json(200, docs[id] || doc0([]));
  };
  const state = { thread, host, chats: 0 };
  const ctx = {
    doc, win,
    threadId: () => state.thread,
    view: () => (state.thread ? 'thread' : 'home'),
    host: () => state.host,
    chatsPushWidth: () => chatsW,
    watch: () => () => {},
    announce: () => {},
    attachment: () => null,
    revealCard: () => {},
    closeChats: () => { state.chats += 1; },
  };
  const host0 = createChatWidgets({
    fetch, storage, now, runStore,
    openFile() {}, openRun() {}, openGroup() {}, openAttachment() {}, notify() {},
  });
  const handle = host0.mount({ page, column, scrim, chip, head }, ctx);
  const press = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  const escape = (target) => {
    const e = new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    target.dispatchEvent(e);
    return e;
  };
  return {
    win, doc, page, column, scrim, chip, head, handle, ctx, width, state, storage, calls, press, escape,
    open: () => chip.querySelector('button.chat-widgets-chip-open'),
    toggle: () => head.querySelector('button.chat-widgets-toggle'),
    sheet: () => page.dataset.widgetsSheet === 'open',
    go: (id) => { state.thread = id; },
  };
}

test('chip: shows the first widget\'s mark, title and +N; named "Show widgets: Build and 1 more"', async () => {
  const r = rig({ docs: { [A]: doc0([BUILD, PLANS]) } });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'chip', 'pageW 1056, chatsW 340: 436 left');
  assert.equal(r.chip.hidden, false);
  const open = r.open();
  assert.ok(open, 'the chip\'s left part');
  assert.equal(open.type, 'button');
  assert.equal(open.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(open.getAttribute('aria-controls'), 'chat-widgets');
  assert.equal(open.getAttribute('aria-expanded'), 'false');
  assert.equal(open.getAttribute('aria-label'), 'Show widgets: Build and 1 more');
  assert.equal(open.querySelector('.chat-widgets-chip-title').textContent, 'Build');
  const more = open.querySelector('.chat-widgets-chip-more');
  assert.equal(more.textContent, '+1');
  assert.equal(more.hidden, false);
  const dot = open.querySelector('.chat-widgets-chip-mark > .status-dot');
  assert.ok(dot, 'the first widget\'s mark is the shared status dot');
  assert.equal(dot.dataset.state, 'needs-you', 'widgetMark: a row that asks outranks a done one');
  assert.deepEqual([...r.chip.children], [open], 'the button part stays empty in M2 (Δ6)');
  // The column again: the chip hides.
  r.width.page = 1216;
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'column');
  assert.equal(r.chip.hidden, true);
  r.handle.destroy();
});

test('chip: one widget reads "Show widgets: {title}"; no +N; no mark for written rows with no state', async () => {
  const r = rig({ docs: { [A]: doc0([{ id: 'notes', title: 'Notes', rows: [{ label: 'One' }] }]) } });
  r.handle.relayout();
  await settle();
  assert.equal(r.open().getAttribute('aria-label'), 'Show widgets: Notes');
  assert.equal(r.open().querySelector('.chat-widgets-chip-more').hidden, true);
  assert.equal(r.open().querySelector('.chat-widgets-chip-mark').children.length, 0, 'no mark');
  r.handle.destroy();
});

test('chip: a followed run counts as a card and comes first: its mark, its title, no button; the sheet opens on its fold', async () => {
  const P = '3f9a1c2e';
  const run = moment(3);
  const snap = { source: 'live', runId: 'r7', pipelineId: P, title: 'Team invites', projectKey: null, workspaceId: null, projectDir: '/w',
    status: run.status, pendingQuestion: null, terminal: false, branch: 'feat/x', run };
  const runStore = { get: (id) => (id === 'r7' ? snap : null), byPipeline: (pid) => (pid === P ? snap : null), subscribe: () => () => {} };
  const GO = { id: 'go', title: 'Go', rows: [{ label: 'One' }], buttons: [{ id: 'start', label: 'Start' }] };
  const follow = { key: 'card:card_1a2b3c4d', kind: 'run', run: P, liveId: 'r7', sequence: null, title: 'Team invites',
    project: 'worca', origin: 'card', cardId: 'card_1a2b3c4d', ended: false, at: '2026-12-05T11:00:00.000Z' };
  const r = rig({ docs: { [A]: doc0([GO, PLANS]) }, follows: { [A]: [follow] }, runStore });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'chip');
  const open = r.open();
  assert.equal(open.getAttribute('aria-label'), 'Show widgets: Team invites and 2 more', 'a group and two widgets');
  assert.equal(open.querySelector('.chat-widgets-chip-title').textContent, 'Team invites');
  assert.equal(open.querySelector('.chat-widgets-chip-more').textContent, '+2');
  assert.equal(open.querySelector('.chat-widgets-chip-mark > .status-dot').dataset.state, 'working', 'the run card\'s state');
  assert.equal(r.chip.querySelector('.btn'), null, 'a group first: no button in the chip');
  r.press(open);
  assert.equal(r.sheet(), true);
  // The group has no fold button of its own: its fold is the top row of the run's card, the run's name.
  const fold = r.column.querySelector(':scope > .chat-run-group > section.chat-run-card h3.chat-run-title > button.chat-run-fold');
  assert.ok(fold, 'the run card\'s top row');
  assert.equal(fold.querySelector('.chat-run-name').textContent, 'Team invites');
  assert.equal(r.doc.activeElement, fold, 'the first focus: the group\'s fold, before any widget\'s');
  assert.equal(r.column.querySelector('.chat-run-group-fold'), null, 'no fold button outside the card');
  r.handle.destroy();
  // With no follow, the chip is the first widget's again, button and all.
  const r2 = rig({ docs: { [A]: doc0([GO, PLANS]) } });
  r2.handle.relayout();
  await settle();
  assert.equal(r2.open().querySelector('.chat-widgets-chip-title').textContent, 'Go');
  assert.equal(r2.chip.querySelector('.btn')?.textContent, 'Start');
  assert.equal(r2.chip.querySelector('.btn > .chat-widget-btn-label')?.textContent, 'Start', 'the label in its own span');
  r2.handle.destroy();
});

test('chip: the sheet\'s first focus is the run\'s fold even before the run\'s facts come, and while its group is folded', async () => {
  const follow = { key: 'card:card_1a2b3c4d', kind: 'run', run: 'deadbeef', liveId: null, sequence: null, title: 'Team invites',
    project: 'worca', origin: 'card', cardId: 'card_1a2b3c4d', ended: false, at: '2026-12-05T11:00:00.000Z' };
  // The run's read never answers: the card is its top row alone, and that row is the fold.
  const read = deferred();
  const r = rig({ docs: { [A]: doc0([PLANS]) }, follows: { [A]: [follow] }, other: (url) => (url === '/api/ask/runs/deadbeef' ? read.p : null) });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'chip');
  const card = r.column.querySelector(':scope > .chat-run-group > section.chat-run-card');
  assert.ok(card, 'the card is in the group before its facts');
  assert.equal(card.dataset.empty, 'true');
  r.press(r.open());
  assert.equal(r.sheet(), true);
  assert.equal(r.doc.activeElement, card.querySelector('.chat-run-fold'), 'the fold of a card with no facts yet');
  r.handle.closeSheet();
  r.handle.destroy();
  // A folded group: the fold is still the first focus, never a widget hidden under it or the loose card after it.
  const about = { id: 'about', title: 'About', about: { run: 'deadbeef' }, rows: [{ label: 'One' }] };
  const r2 = rig({ docs: { [A]: { ...doc0([about, PLANS]), groupFold: { 'card:card_1a2b3c4d': 'folded' } } }, follows: { [A]: [follow] },
    other: (url) => (url === '/api/ask/runs/deadbeef' ? json(404, { error: 'not found' }) : null) });
  r2.handle.relayout();
  await settle();
  const g = r2.column.querySelector(':scope > .chat-run-group');
  assert.equal(g.dataset.folded, 'true');
  assert.equal(g.querySelector(':scope > section.chat-widget').hidden, true, 'the docked widget is hidden');
  r2.press(r2.open());
  const fold2 = g.querySelector('.chat-run-fold');
  assert.equal(fold2.getAttribute('aria-expanded'), 'false');
  assert.equal(r2.doc.activeElement, fold2);
  r2.handle.destroy();
});

test('chip: the button\'s face is the card button\'s: its words in a span, data-state, three dots while it starts or its press is out, a clock while scheduled', async () => {
  const GO = { id: 'go', title: 'Go', rows: [{ label: 'One' }], buttons: [{ id: 'start', label: 'Start' }, { id: 'later', label: 'Later' }] };
  const held = (state) => ({ 'go/start': { card: 'card_1a2b3c4d', state } });
  const docs = { [A]: doc0([GO]) };
  let gate = deferred();
  const r = rig({ docs, post: () => gate.p });
  r.handle.relayout();
  await settle();
  const btn = () => r.chip.querySelector(':scope > button.btn');
  /** The button as it reads: its class, its state, its parts in order, its words, and whether it can be pressed. */
  const face = () => {
    const b = btn();
    return { cls: b.className, state: b.dataset.state, parts: [...b.children].map((n) => n.className.split(' ').at(-1)),
      label: b.querySelector(':scope > .chat-widget-btn-label').textContent, text: b.textContent,
      off: b.getAttribute('aria-disabled'), busy: b.getAttribute('aria-busy') };
  };
  const first = btn();
  assert.ok(first, 'the first widget\'s first button');
  assert.equal(first.type, 'button');
  assert.equal(first.dataset.button, 'start');
  assert.equal(r.chip.lastElementChild, first, 'after the chip\'s left part');
  assert.deepEqual(face(), { cls: 'btn btn-primary btn-pill btn-accent', state: 'ready', parts: ['chat-widget-btn-label'], label: 'Start', text: 'Start',
    off: null, busy: null }, 'ready: its own label, primary');
  // Its press is out: three dots after the words, and it cannot be pressed again. It stays ready and primary.
  r.press(first);
  assert.deepEqual(face(), { cls: 'btn btn-primary btn-pill btn-accent', state: 'ready', parts: ['chat-widget-btn-label', 'chat-widget-btn-dots'],
    label: 'Start', text: 'Start', off: 'true', busy: 'true' }, 'busy');
  const dots = btn().querySelector(':scope > .chat-widget-btn-dots');
  assert.equal(dots.getAttribute('aria-hidden'), 'true', 'the dots are not read');
  assert.equal(dots.children.length, 3);
  assert.equal(btn(), first, 'the same button, repainted');
  gate.release(json(200, {}));
  await settle();
  assert.deepEqual(face(), { cls: 'btn btn-primary btn-pill btn-accent', state: 'ready', parts: ['chat-widget-btn-label'], label: 'Start', text: 'Start',
    off: null, busy: null }, 'answered: ready again, the dots gone');
  // The hold comes with the next signal: each held state has its words, and is no longer primary.
  const hold = async (state, rev) => {
    docs[A] = doc0([GO], { rev, holds: state ? held(state) : {} });
    r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev });
    await settle();
    return face();
  };
  assert.deepEqual(await hold('starting', 2), { cls: 'btn btn-pill btn-soft', state: 'starting', parts: ['chat-widget-btn-label', 'chat-widget-btn-dots'],
    label: 'Starting', text: 'Starting', off: 'true', busy: null }, 'starting: the dots say it moves, no "…" in the words');
  assert.deepEqual(await hold('scheduled', 3), { cls: 'btn btn-pill btn-soft', state: 'scheduled', parts: ['chat-widget-btn-ic', 'chat-widget-btn-label'],
    label: 'Scheduled', text: 'Scheduled', off: 'true', busy: null }, 'scheduled: a clock before the words');
  assert.ok(btn().querySelector(':scope > .chat-widget-btn-ic svg'), 'the clock is an icon');
  assert.deepEqual(await hold('waiting', 4), { cls: 'btn btn-pill btn-soft', state: 'waiting', parts: ['chat-widget-btn-label'],
    label: 'Waiting for your answer', text: 'Waiting for your answer', off: 'true', busy: null }, 'waiting: words alone');
  // A held button posts nothing.
  const posts = () => r.calls.filter((c) => c.method === 'POST').length;
  const before = posts();
  r.press(btn());
  await settle();
  assert.equal(posts(), before, 'held: no press is posted');
  assert.deepEqual(await hold(null, 5), { cls: 'btn btn-primary btn-pill btn-accent', state: 'ready', parts: ['chat-widget-btn-label'], label: 'Start', text: 'Start',
    off: null, busy: null }, 'the hold gone: ready and primary again');
  assert.equal(btn(), first, 'one button through every state');
  // The card's own first button reads the same (one face for both), and it is drawn last in its row.
  r.width.page = 1216;
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'column');
  const cardBtns = [...r.column.querySelectorAll('section.chat-widget[data-widget="go"] .chat-widget-btns > button')];
  assert.deepEqual(cardBtns.map((b) => [b.dataset.button, b.dataset.state, b.querySelector(':scope > .chat-widget-btn-label').textContent]),
    [['later', 'ready', 'Later'], ['start', 'ready', 'Start']], 'the main button last');
  r.handle.destroy();
});

test('chip: a group\'s clock stands still while the sheet is closed, and ticks while it is open', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const P = '3f9a1c2e';
  let clock = Date.parse('2026-12-05T12:00:00.000Z');
  const run = { ...moment(3), elapsedMs: 60_000, elapsedSince: new Date(clock).toISOString() };
  const snap = { source: 'live', runId: 'r7', pipelineId: P, title: 'Team invites', projectKey: null, workspaceId: null, projectDir: '/w',
    status: run.status, pendingQuestion: null, terminal: false, branch: 'feat/x', run };
  const runStore = { get: (id) => (id === 'r7' ? snap : null), byPipeline: (pid) => (pid === P ? snap : null), subscribe: () => () => {} };
  const follow = { key: 'card:card_1a2b3c4d', kind: 'run', run: P, liveId: 'r7', sequence: null, title: 'Team invites',
    project: 'worca', origin: 'card', cardId: 'card_1a2b3c4d', ended: false, at: '2026-12-05T11:00:00.000Z' };
  const r = rig({ docs: { [A]: doc0([PLANS]) }, follows: { [A]: [follow] }, runStore, now: () => clock });
  r.handle.relayout();
  for (let i = 0; i < 30; i++) await Promise.resolve();
  assert.equal(r.page.dataset.widgets, 'chip');
  const time = () => r.column.querySelector('.chat-run-group .chat-run-time').textContent;
  const before = time();
  clock += 3000;
  t.mock.timers.tick(3000);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(time(), before, 'the sheet closed: nothing to repaint');
  r.press(r.open());
  assert.equal(r.sheet(), true);
  clock += 1000;
  t.mock.timers.tick(1000);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.notEqual(time(), before, 'the sheet open: it ticks');
  r.handle.destroy();
});

test('chip: no button when no widget has one', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS]) } });
  r.handle.relayout();
  await settle();
  assert.equal(r.chip.hidden, false);
  assert.equal(r.chip.querySelector('.btn'), null, 'no button in the chip');
  r.handle.destroy();
});

test('chip: opens the sheet, focus moves in, Escape and the scrim close it and give focus back', async () => {
  const r = rig({ docs: { [A]: doc0([BUILD, PLANS]) } });
  r.handle.relayout();
  await settle();
  assert.equal(r.column.getAttribute('role'), null, 'no dialog while closed (Δ1)');
  assert.equal(r.handle.sheetOpen(), false);
  const open = r.open();
  open.focus();
  r.press(open);
  assert.equal(r.page.dataset.widgetsSheet, 'open');
  assert.equal(r.handle.sheetOpen(), true);
  assert.equal(r.state.chats, 1, 'opening the sheet closes the Chats overlay (Δ3)');
  assert.equal(r.column.getAttribute('role'), 'dialog', 'a dialog only while open');
  assert.equal(r.column.getAttribute('aria-label'), 'Widgets');
  assert.equal(open.getAttribute('aria-expanded'), 'true');
  assert.equal(r.scrim.hidden, false);
  const firstFold = r.column.querySelector('section.chat-widget .chat-widget-fold');
  assert.equal(r.doc.activeElement, firstFold, 'focus moves to the first card\'s fold button');
  assert.equal(r.toggle().getAttribute('aria-pressed'), 'true', 'the sheet shows');

  // Escape on the sheet closes it and gives focus back.
  const e = r.escape(firstFold);
  assert.equal(e.defaultPrevented, true);
  assert.equal(r.sheet(), false);
  assert.equal(r.column.getAttribute('role'), null);
  assert.equal(r.scrim.hidden, true);
  assert.equal(open.getAttribute('aria-expanded'), 'false');
  assert.equal(r.doc.activeElement, open, 'focus back on what opened it');
  assert.equal(r.toggle().getAttribute('aria-pressed'), 'false');

  // The scrim closes it too.
  r.press(open);
  assert.equal(r.sheet(), true);
  r.press(r.scrim);
  assert.equal(r.sheet(), false);
  assert.equal(r.doc.activeElement, open);

  // An Escape the panel already handled (its onDocKeydown closed the sheet first) is not handled again.
  r.press(open);
  const other = r.doc.querySelector('.opener-elsewhere');
  const handled = new r.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  handled.preventDefault();
  r.column.querySelector('.chat-widget-fold').dispatchEvent(handled);
  assert.equal(r.sheet(), true, 'a default-prevented Escape is the panel\'s');
  other.focus();
  r.handle.closeSheet();
  assert.equal(r.sheet(), false, 'closeSheet() on the handle');
  assert.equal(r.doc.activeElement, open, 'and gives focus back to the opener');
  r.handle.destroy();
});

test('chip: the sheet closes by itself when the mode becomes column or none', async () => {
  const r = rig({ docs: { [A]: doc0([BUILD]) } });
  r.handle.relayout();
  await settle();
  r.press(r.open());
  assert.equal(r.sheet(), true);
  r.width.page = 1216;
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'column');
  assert.equal(r.sheet(), false, 'room again: the column');
  assert.equal(r.column.getAttribute('role'), null);
  r.width.page = 1056;
  r.handle.relayout();
  r.press(r.open());
  assert.equal(r.sheet(), true);
  r.go(null);
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'none');
  assert.equal(r.sheet(), false, 'off the chat: none');
  assert.equal(r.scrim.hidden, true);
  r.handle.destroy();
});

test('chip: the head\'s button closes the column for this chat and opens it again; a closed chat never opens by itself', async () => {
  const storage = memStorage();
  const r = rig({ docs: { [A]: doc0([BUILD]), [B]: doc0([PLANS]) }, pageW: 1216, storage });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'column', 'default open: the first widget shows in the column by itself');
  const toggle = r.toggle();
  assert.ok(toggle.matches('button.btn.btn-quiet.btn-icon.chat-head-btn.chat-widgets-toggle'));
  assert.equal(toggle.type, 'button');
  assert.equal(toggle.getAttribute('aria-label'), 'Widgets');
  assert.equal(toggle.title, 'Widgets');
  assert.equal(toggle.getAttribute('aria-controls'), 'chat-widgets');
  assert.equal(toggle.querySelectorAll('svg > rect').length, 4, 'the widgets icon: four squares');
  assert.equal(toggle.getAttribute('aria-pressed'), 'true', 'the column shows: the part fills the squares');
  r.press(toggle);
  assert.equal(r.page.dataset.widgets, 'chip', 'column → closed, the chip');
  assert.equal(r.sheet(), false);
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(JSON.parse(storage.getItem(WIDGETS_KEY)), { v: 1, closed: [A] }, 'kept per chat in the browser');
  // Another chat keeps its own: B opens by itself.
  r.go(B);
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'column', 'B was never closed');
  // Back on A: it stays closed, however much room there is, and a signal never opens it.
  r.go(A);
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'chip', 'a closed chat never opens by itself');
  r.handle.onSignal({ type: 'ask-widgets', threadId: A, rev: 5 });
  await settle();
  assert.equal(r.page.dataset.widgets, 'chip');
  // A second mount (a reload) reads the same list.
  const r2 = rig({ docs: { [A]: doc0([BUILD]) }, pageW: 1216, storage });
  r2.handle.relayout();
  await settle();
  assert.equal(r2.page.dataset.widgets, 'chip', 'after a reload too');
  r2.handle.destroy();
  // The head's button is the only way back: open, then the column when there is room.
  r.press(toggle);
  assert.equal(r.page.dataset.widgets, 'column');
  assert.equal(r.sheet(), false);
  assert.deepEqual(JSON.parse(storage.getItem(WIDGETS_KEY)), { v: 1, closed: [] });
  // Closed with no room: open, then the sheet.
  r.press(toggle);
  r.width.page = 1056;
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'chip');
  r.press(toggle);
  assert.equal(JSON.parse(storage.getItem(WIDGETS_KEY)).closed.includes(A), false, 'opened for this chat');
  assert.equal(r.page.dataset.widgets, 'chip', 'no room');
  assert.equal(r.sheet(), true, '…so the sheet');
  // The head's button closes the sheet.
  r.press(toggle);
  assert.equal(r.sheet(), false);
  // The chip for want of room: the head's button opens the sheet, and writes nothing.
  const before = storage.getItem(WIDGETS_KEY);
  r.press(toggle);
  assert.equal(r.sheet(), true);
  assert.equal(storage.getItem(WIDGETS_KEY), before);
  r.handle.destroy();
});

test('chip: the head\'s button is hidden while there is no widget and in the side column', async () => {
  const r = rig({ docs: { [A]: doc0([]), [B]: doc0([BUILD]) }, pageW: 1216 });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'none');
  assert.equal(r.toggle().hidden, true, 'no widget');
  assert.equal(r.chip.hidden, true);
  r.go(B);
  r.handle.relayout();
  await settle();
  assert.equal(r.toggle().hidden, false);
  r.state.host = 'dock';
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'chip', 'the side column always shows the chip');
  assert.equal(r.toggle().hidden, true, 'the side column\'s head has no Widgets button');
  assert.equal(r.chip.hidden, false);
  r.handle.destroy();
});

test('chip: the chip\'s button and the head\'s are a .btn or a control the button audit knows by name (Δ4)', async () => {
  const r = rig({ docs: { [A]: doc0([BUILD]) } });
  r.handle.relayout();
  await settle();
  const buttons = [r.open(), r.toggle()];
  const controls = BUTTON_SPEC.controls.join(',');
  assert.deepEqual(buttons.filter((b) => !b.classList.contains('btn') && !b.closest(controls)).map((b) => b.className), []);
  assert.ok(STRAY_SPEC.allow.includes('button.chat-widgets-chip-open'), 'by its exact name');
  assert.equal(STRAY_SPEC.allow.some((a) => /chip"?\]/.test(a) && a.includes('*=')), false, 'never a chip wildcard');
  const allow = STRAY_SPEC.allow.join(',');
  assert.deepEqual(buttons.filter((b) => !b.classList.contains('btn') && !b.matches(allow)).map((b) => b.className), [],
    'a live audit counts no stray');
  // The head's icon (widgets): four rounded squares, two by two, its own glyph. They carry no fill of their own: the
  // part fills them while the button is pressed (test/ui-chat-widgets-css.test.mjs).
  assert.ok(Object.hasOwn(ICONS, 'widgets'));
  assert.equal(Object.hasOwn(ICONS, 'panel-right'), false, 'the old glyph left with its only use');
  const squares = [...ICONS.widgets.matchAll(/<rect x="(\d+)" y="(\d+)" width="7" height="7" rx="1\.6"><\/rect>/g)].map((m) => `${m[1]},${m[2]}`);
  assert.deepEqual(squares, ['3,3', '14,3', '3,14', '14,14']);
  assert.equal(ICONS.widgets.replace(/<rect [^>]*><\/rect>/g, ''), '', 'nothing but the four squares');
  assert.doesNotMatch(ICONS.widgets, /fill=/);
  assert.equal(Object.keys(ICONS).find((k) => ICONS[k] === ICONS.widgets), 'widgets', 'copies no earlier glyph');
  const keys = Object.keys(ICONS);
  // Right after issue, and before briefcase (dev's run-page and Chat home glyphs sit between them since the merge).
  assert.equal(keys[keys.indexOf('widgets') - 1], 'issue');
  assert.ok(keys.indexOf('widgets') < keys.indexOf('briefcase'), 'between issue and briefcase');
  assert.equal(r.toggle().querySelectorAll('svg > rect').length, 4, 'the toggle draws it');
  r.handle.destroy();
});
