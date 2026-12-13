// test/ui-chat-widgets-layout.test.mjs — the width rule of the chat's widgets (plan 02 C10, README S8): a column beside
// the conversation while it keeps 480px, else one chip above the message box; nothing without widgets or off a thread.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  widgetsMode, WIDGETS_COLUMN_W, WIDGETS_MIN_CONVO, WIDGETS_PHONE_MAX,
} from '../ui/public/chat/widgets-layout.mjs';

const WIDE = 1440;
const at = (pageW, chatsW, extra = {}) => widgetsMode({ count: 2, thread: 'ask_t1', pageW, chatsW, winW: WIDE, ...extra });

test('layout: the constants are the one place of the numbers', () => {
  assert.equal(WIDGETS_COLUMN_W, 320, 'the column\'s own 306px (a 286px card in a run group\'s outline) and the scrollbar\'s 14px');
  assert.equal(WIDGETS_MIN_CONVO, 480);
  assert.equal(WIDGETS_PHONE_MAX, 760);
});

test('layout: the width rule at 480', () => {
  const rows = [
    [1216, 340, {}, 'column'], // 556 left
    [1172, 340, {}, 'column'], // 512
    [1056, 340, {}, 'chip'], // 396
    [756, 340, {}, 'chip'],
    [1056, 0, {}, 'column'], // 736
    [1140, 340, {}, 'column'], // 480, the edge
    [1139, 340, {}, 'chip'], // 479
  ];
  for (const [pageW, chatsW, extra, want] of rows) {
    assert.equal(at(pageW, chatsW, extra), want, `pageW ${pageW}, chatsW ${chatsW}, ${JSON.stringify(extra)}`);
  }
  assert.equal(widgetsMode({ count: 1, thread: 'ask_t1', pageW: 1056, winW: WIDE }), 'column', 'chatsW defaults to 0');
});

test('layout: none without widgets or off a thread; chip on a phone (760), in the side column, or when closed', () => {
  assert.equal(at(1216, 0, { count: 0 }), 'none', 'no widget');
  assert.equal(at(1216, 0, { thread: null }), 'none', 'no chat open');
  assert.equal(at(1216, 0, { thread: '' }), 'none', 'no chat open');
  assert.equal(at(1216, 0, { count: 0, dock: true }), 'none', 'none wins over the side column');
  assert.equal(at(1216, 0, { winW: 760 }), 'chip', 'a phone is a window 760px wide or less');
  assert.equal(at(1216, 0, { winW: 761 }), 'column', 'past the phone width the rule decides');
  assert.equal(at(1216, 0, { dock: true }), 'chip', 'the side column');
  assert.equal(at(1216, 0, { closed: true }), 'chip', 'the person closed the cards in this chat');
});

test('layout: the measure is taken on the page, so the column\'s own width never changes the decision', async () => {
  // 02-2a2: the column observes the Chat page and the Chats list, never the conversation, whose width follows the
  // decision (showing the column narrows it; a measure there would fold the column again, and flap).
  const { JSDOM } = await import('jsdom');
  const { createChatWidgets } = await import('../ui/public/chat/widgets-column.mjs');
  const dom = new JSDOM('<!doctype html><body><div class="chat-page" data-widgets="none"><aside class="chat-history"></aside>'
    + '<div class="chat-convo"></div><aside class="chat-widgets"></aside></div></body>');
  const win = dom.window;
  const observers = [];
  win.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.targets = []; this.disconnected = false; observers.push(this); }
    observe(t) { this.targets.push(t); }
    unobserve(t) { this.targets = this.targets.filter((x) => x !== t); }
    disconnect() { this.targets = []; this.disconnected = true; }
  };
  Object.defineProperty(win, 'innerWidth', { value: WIDE, configurable: true });
  const doc = win.document;
  const page = doc.querySelector('.chat-page');
  let pageW = 1216;
  Object.defineProperty(page, 'clientWidth', { get: () => pageW, configurable: true });
  const body = { rev: 1, widgets: [{ id: 'plans', title: 'Plans', rows: [{ label: 'One' }] }], folded: [], hidden: [], holds: {} };
  let gets = 0;
  const host = createChatWidgets({
    fetch: async (url) => {
      gets += 1;
      return { ok: true, status: 200, json: async () => (String(url).endsWith('/follows') ? { follows: [] } : body) };
    },
    storage: null,
    openFile() {}, openRun() {}, openGroup() {}, openAttachment() {}, notify() {},
  });
  const ctx = { doc, win, threadId: () => 'ask_0000000a', view: () => 'thread', host: () => 'page', chatsPushWidth: () => 340,
    watch: () => () => {}, announce() {}, attachment: () => null, revealCard() {} };
  const handle = host.mount({ page, column: doc.querySelector('.chat-widgets'), scrim: null, chip: null, head: null }, ctx);
  assert.equal(observers.length, 1, 'one observer');
  const [ro] = observers;
  assert.deepEqual(ro.targets, [page, doc.querySelector('.chat-history')]);
  assert.ok(!ro.targets.includes(doc.querySelector('.chat-convo')), 'never the conversation');
  ro.cb([]);
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(page.dataset.widgets, 'column', 'the observer lays the column out');
  assert.deepEqual(ro.targets, [page, doc.querySelector('.chat-history')], 'a mode change observes nothing new');
  assert.equal(gets, 2, 'the chat\'s widgets and the runs it follows, read once');
  pageW = 1056;
  ro.cb([]);
  assert.equal(page.dataset.widgets, 'none', 'the page narrowed: no room, and this page has no chip slot to draw the chip in');
  assert.equal(gets, 2, 'a width change asks nothing');
  handle.destroy();
  assert.equal(ro.disconnected, true);
});

test('layout: the closed list keeps 200, newest last, and survives a storage that throws', async () => {
  const { readClosed, setClosed, WIDGETS_KEY, WIDGETS_CLOSED_MAX } = await import('../ui/public/chat/widgets-layout.mjs');
  assert.equal(WIDGETS_KEY, 'worca-cc.chat.widgets');
  assert.equal(WIDGETS_CLOSED_MAX, 200);
  const m = new Map();
  const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  assert.deepEqual(readClosed(storage), [], 'nothing stored');
  const id = (i) => `ask_${String(i).padStart(8, '0')}`;
  setClosed(storage, id(1), true);
  setClosed(storage, id(2), true);
  assert.deepEqual(JSON.parse(m.get(WIDGETS_KEY)), { v: 1, closed: [id(1), id(2)] }, 'the stored shape');
  setClosed(storage, id(1), true);
  assert.deepEqual(readClosed(storage), [id(2), id(1)], 'closed again: newest last, never twice');
  setClosed(storage, id(2), false);
  assert.deepEqual(readClosed(storage), [id(1)], 'opened: out of the list');
  setClosed(storage, id(9), false);
  assert.deepEqual(readClosed(storage), [id(1)], 'opening a chat never closed changes nothing');
  for (let i = 10; i < 10 + WIDGETS_CLOSED_MAX + 5; i++) setClosed(storage, id(i), true);
  const list = readClosed(storage);
  assert.equal(list.length, WIDGETS_CLOSED_MAX, 'at most 200');
  assert.equal(list.at(-1), id(10 + WIDGETS_CLOSED_MAX + 4), 'the newest last');
  assert.equal(list[0], id(15), 'the oldest dropped first');
  assert.equal(list.includes(id(1)), false);
  // Garbage reads as nothing.
  for (const bad of ['{', '"x"', '{"v":1,"closed":"ask_1"}', '{"v":1,"closed":[1,null,"ask_00000001"]}']) {
    m.set(WIDGETS_KEY, bad);
    assert.deepEqual(readClosed(storage), bad.includes('ask_00000001"]') ? ['ask_00000001'] : [], bad);
  }
  // Private mode: the storage throws; the list lives in memory for this page.
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} };
  assert.deepEqual(readClosed(throwing), []);
  assert.doesNotThrow(() => setClosed(throwing, id(3), true));
  assert.deepEqual(readClosed(throwing), [id(3)], 'kept in memory');
  setClosed(throwing, id(3), false);
  assert.deepEqual(readClosed(throwing), []);
  assert.deepEqual(readClosed(null), [], 'no storage at all');
  assert.doesNotThrow(() => setClosed(null, id(4), true));
  assert.deepEqual(readClosed(null), [id(4)]);
});
