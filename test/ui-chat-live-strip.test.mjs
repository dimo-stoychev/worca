// test/ui-chat-live-strip.test.mjs — the live strip (chat flow plan C19, D22): where the widget column has no room, one row
// per followed run that has not ended sits where the chip is (three at most, then "+N more"); a row says the run's title,
// its word and step, who works on what, its cells or its round, and its time; a press opens the sheet at that run's group.
// With no run at work the chip shows as before; with loose widgets beside working runs, the chip follows the strip.
// jsdom: the painter alone, then the widget column (chat/widgets-column.mjs) with a fake fetch, run store and panel ctx.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { paintLiveStrip, STRIP_MAX } from '../ui/public/chat/live-strip.mjs';
import { createChatWidgets } from '../ui/public/chat/widgets-column.mjs';
import { moment } from './helpers/run-line-fixtures.mjs';

const A = 'ask_0000000a';
const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 6) => { for (let i = 0; i < n; i++) await tick(); };
const doc0 = (widgets) => ({ rev: 1, widgets, folded: [], hidden: [], holds: {}, groupFold: {}, writers: {} });

/** A RunCard (src/shared/run-card.mjs) as the strip reads it. */
const card = (over = {}) => ({
  state: 'working', word: 'Building', sub: 'plan 2 of 4', clock: { ms: 200_000, since: null },
  line: { steps: [{ id: 'a', state: 'done', tasks: null },
    { id: 'b', state: 'running', tasks: { total: 4, done: 1, cells: ['done', 'now', 'todo', 'todo'] } }], cur: 1, chip: null },
  strip: null, wait: null, agents: [{ key: 'x1', name: 'Review', doing: 'Reading the diff', time: null, fam: 'blue', icon: '', idle: false }],
  agentCount: 1, more: '', file: null, result: null, ...over,
});

test('a row\'s text is `Building plan 2 of 4 · Review: Reading the diff`', () => {
  const { window } = new JSDOM('<!doctype html><div class="chat-live-strip" role="group" aria-label="Runs of this chat"></div>');
  const doc = window.document;
  const el = doc.querySelector('.chat-live-strip');
  paintLiveStrip(doc, el, [{ key: 'k1', title: 'Team invites', card: card() }], { now: NOW });
  const rows = [...el.querySelectorAll(':scope > button.row-btn.chat-live-row')];
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.type, 'button');
  assert.equal(row.getAttribute('aria-label'), 'Team invites, Building plan 2 of 4, open its card');
  assert.deepEqual([...row.children].map((n) => n.className.split(' ')[0]),
    ['chat-run-ava', 'chat-live-words', 'chat-cells', 'chat-live-time'], 'avatar · words · cells · time');
  assert.equal(row.querySelector('.chat-live-words > b').textContent, 'Team invites');
  assert.equal(row.querySelector('.chat-live-doing').textContent, 'Building plan 2 of 4 · Review: Reading the diff');
  assert.equal(row.querySelector('.chat-live-time').textContent, '3:20');
  assert.ok(row.querySelector('.chat-run-ava').classList.contains('h-blue'), 'the working agent\'s colour');
  assert.equal(row.querySelector('.chat-run-ava').getAttribute('aria-hidden'), 'true');
  assert.deepEqual([...row.querySelectorAll('.chat-cell')].map((c) => c.dataset.state), ['done', 'work', 'todo', 'todo'], 'the step\'s tasks');
  assert.equal(row.querySelector('.chat-cells').getAttribute('aria-label'), '1 of 4 tasks done');
  // No agent, no step: the word alone; a round of 2 or more is a round chip in the cells' place.
  paintLiveStrip(doc, el, [{ key: 'k1', title: 'Team invites',
    card: card({ sub: '', agents: [], line: { steps: [{ id: 'a', state: 'running', round: 2 }], cur: 0, chip: { n: 2, last: false } } }) }], { now: NOW });
  assert.equal(el.querySelector('.chat-live-row'), row, 'a repaint keeps the row');
  assert.equal(row.querySelector('.chat-live-doing').textContent, 'Building');
  assert.equal(row.getAttribute('aria-label'), 'Team invites, Building, open its card');
  assert.equal(row.querySelector('.chat-cells'), null);
  assert.equal(row.querySelector('.chat-live-round').textContent, 'round 2');
  // A row's cells are its working step's tasks, a sequence's run like any other; a step with none has no cells.
  paintLiveStrip(doc, el, [{ key: 's1', title: 'Roles and invites', card: card({ line: { cur: 1, chip: null,
    steps: [{ id: 'm1', state: 'done' }, { id: 'm2', state: 'running' }, { id: 'm3', state: 'asking' }, { id: 'm4', state: 'todo' }] } }) },
  { key: 'k2', title: 'Fix the login', card: card({ line: { cur: 0, chip: null,
    steps: [{ id: 'a', state: 'running', tasks: { total: 3, done: 1, cells: ['done', 'now', 'fail'] } }] } }) }], { now: NOW });
  const [plain, run] = el.querySelectorAll('.chat-live-row');
  assert.equal(plain.querySelector('.chat-cells'), null, 'no task, no cells: the stops of a line are never cells');
  assert.deepEqual([...run.querySelectorAll('.chat-cell')].map((c) => c.dataset.state), ['done', 'work', 'failed']);
  assert.equal(el.querySelectorAll('.chat-live-row').length, 2, 'a row that left is gone');
});

test('the strip keeps its row buttons across repaints, so the focus stays on the row', () => {
  const { window } = new JSDOM('<!doctype html><div class="chat-live-strip"></div>');
  const doc = window.document;
  const el = doc.querySelector('.chat-live-strip');
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, kind: 'run', title: `Run ${i}`, card: card() }));
  paintLiveStrip(doc, el, rows(2), { now: NOW });
  const second = el.querySelectorAll('.chat-live-row')[1];
  second.focus();
  paintLiveStrip(doc, el, rows(2).reverse(), { now: NOW + 1000 });
  assert.equal(doc.activeElement, second, 'the same button, moved');
  assert.equal(el.querySelectorAll('.chat-live-row')[0], second);
});

/** The panel's page with the strip, the chip and the head slots; the column mounted with a fake ctx. */
function rig({ widgets = [], follows = [], snaps = [], pageW = 1056, chatsW = 340, now = () => NOW } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div class="chat-page" data-chat-page data-widgets="none">'
    + '<aside class="chat-history"></aside><div class="chat-convo"><header class="chat-head"><span class="chat-head-live" hidden></span>'
    + '<span class="chat-widgets-head"></span></header>'
    + '<div class="ask-composer"><div class="chat-live-strip" role="group" aria-label="Runs of this chat" hidden></div>'
    + '<div class="chat-widgets-chip" role="group" aria-label="Widgets" hidden></div>'
    + '<div class="ask-composer-box"><textarea class="ask-input"></textarea></div></div></div>'
    + '<aside class="chat-widgets" id="chat-widgets"></aside><div class="chat-widgets-scrim" hidden></div>'
    + '</div></body></html>', { url: 'http://localhost:4317/' });
  const win = dom.window;
  const doc = win.document;
  Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
  const scrolled = [];
  win.HTMLElement.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this); };
  const page = doc.querySelector('.chat-page');
  const width = { page: pageW };
  Object.defineProperty(page, 'clientWidth', { get: () => width.page, configurable: true });
  const column = doc.querySelector('.chat-widgets');
  const fetch = async (url) => {
    const u = String(url);
    if (/\/widgets$/.test(u)) return json(200, doc0(widgets));
    if (/\/follows$/.test(u)) return json(200, { follows });
    return json(404, { error: 'not found' });
  };
  const byRun = new Map(snaps.map((s) => [s.runId, s]));
  const runStore = {
    get: (id) => byRun.get(id) || null,
    byPipeline: (pid) => [...byRun.values()].find((s) => s.pipelineId === pid) || null,
    subscribe: () => () => {},
  };
  const ctx = {
    doc, win, threadId: () => A, view: () => 'thread', host: () => 'page', chatsPushWidth: () => chatsW,
    watch: () => () => {}, announce: () => {}, attachment: () => null, revealCard: () => {}, closeChats: () => {},
  };
  const host = createChatWidgets({ fetch, storage: null, now, runStore,
    openFile() {}, openRun() {}, openGroup() {}, openAttachment() {}, notify() {} });
  const slots = { page, column, scrim: doc.querySelector('.chat-widgets-scrim'), chip: doc.querySelector('.chat-widgets-chip'),
    head: doc.querySelector('.chat-widgets-head'), strip: doc.querySelector('.chat-live-strip'), live: doc.querySelector('.chat-head-live') };
  const handle = host.mount(slots, ctx);
  const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  return { win, doc, page, column, handle, width, click, scrolled, ...slots,
    rows: () => [...slots.strip.querySelectorAll(':scope > .chat-live-row')],
    group: (key) => column.querySelector(`:scope > .chat-run-group[data-key="${key}"]`) };
}

const P = (i) => `0000000${i}`;
const follow = (i, over = {}) => ({ key: `run:${P(i)}`, kind: 'run', run: P(i), liveId: `r${i}`, sequence: null, title: `Run ${i}`,
  project: 'worca', origin: 'track', cardId: null, ended: false, at: '2026-12-05T11:00:00.000Z', ...over });
const held = (i, run) => ({ source: 'live', runId: `r${i}`, pipelineId: P(i), title: `Run ${i}`, projectKey: null, workspaceId: null,
  projectDir: '/w/app', status: run.status, pendingQuestion: run.pendingQuestion || null,
  terminal: ['done', 'stopped', 'error'].includes(run.status), branch: 'feat/x', run });
const NOTES = { id: 'notes', title: 'Notes', rows: [{ label: 'Remember the invites' }] };

test('one row per working run, three at most, then +N more', async () => {
  const follows = [1, 2, 3, 4, 5].map((i) => follow(i)).concat(follow(6, { ended: true }));
  const snaps = [held(1, moment(3)), held(2, moment(6)), held(3, moment(3)), held(4, moment(3)), held(5, moment(3)), held(6, moment(7))];
  const r = rig({ follows, snaps });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'chip', 'pageW 1056, chatsW 340: no room for the column');
  assert.equal(r.strip.hidden, false, 'a run that has not ended: the strip shows');
  assert.equal(STRIP_MAX, 3);
  const rows = r.rows();
  assert.equal(rows.length, 3, 'three at most');
  assert.deepEqual(rows.map((b) => b.querySelector('.chat-live-words > b').textContent), ['Run 1', 'Run 2', 'Run 3'], 'in the follows\' order');
  assert.equal(r.strip.querySelector(':scope > .chat-live-more').textContent, '+2 more', 'the ended run is not counted');
  assert.deepEqual([...rows[0].querySelectorAll('.chat-cell')].map((c) => c.dataset.state),
    ['done', 'done', 'work', 'todo', 'todo', 'todo', 'todo', 'todo'], 'the working step\'s tasks');
  assert.equal(rows[1].querySelector('.chat-live-round').textContent, 'round 2', 'a round of 2: the chip, no cells');
  assert.equal(rows[1].querySelector('.chat-cells'), null);
  assert.equal(r.chip.hidden, true, 'no loose widget: no chip row');
  // Room again: the column, no strip.
  r.width.page = 1216;
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'column');
  assert.equal(r.strip.hidden, true);
  r.handle.destroy();
  assert.equal(r.strip.hidden, true);
  assert.equal(r.strip.children.length, 0, 'destroy empties the strip');
});

test('the facts\' one-second tick moves a strip row\'s time while the column is folded to the strip', async () => {
  const ticks = [];
  const own = globalThis.setInterval;
  globalThis.setInterval = (fn, ms) => { if (ms === 1000) ticks.push(fn); return { unref() {}, ref() {}, hasRef: () => false }; };
  try {
    let at = NOW;
    const run = { ...moment(3), elapsedMs: 10_000, elapsedSince: NOW };
    const r = rig({ follows: [follow(1)], snaps: [held(1, run)], now: () => at });
    r.handle.relayout();
    await settle();
    assert.equal(r.page.dataset.widgets, 'chip', 'no room: the groups are off screen, only the strip shows the run');
    const time = () => r.rows()[0].querySelector('.chat-live-time').textContent;
    assert.equal(time(), '0:10');
    assert.ok(ticks.length >= 1, 'the run facts tick once a second');
    at += 5000;
    for (const t of ticks) t();
    await settle();
    assert.equal(time(), '0:15', 'the strip row is on screen, so the tick repaints its time');
    r.handle.destroy();
  } finally {
    globalThis.setInterval = own;
  }
});

test('a press opens the sheet at that group', async () => {
  const r = rig({ follows: [follow(1), follow(2)], snaps: [held(1, moment(3)), held(2, moment(3))] });
  r.handle.relayout();
  await settle();
  const second = r.rows()[1];
  second.focus();
  r.click(second);
  assert.equal(r.page.dataset.widgetsSheet, 'open', 'the sheet, as the chip opens it');
  const g = r.group(`run:${P(2)}`);
  // The group has no head of its own now: its fold is the run card's top row, the run's name.
  const fold = g.querySelector(':scope > .chat-run-card .chat-run-fold');
  assert.ok(fold, 'the run card of that group carries the fold');
  assert.equal(g.querySelector('.chat-run-group-fold, .chat-run-group-head'), null, 'no head, no fold button of the group');
  assert.equal(r.doc.activeElement, fold, 'the focus on that group, not the first');
  assert.equal(fold.getAttribute('aria-label'), 'Fold Run 2');
  assert.deepEqual(r.scrolled, [g], 'scrolled to that group');
  // Escape closes the sheet and the focus goes back to the row.
  r.column.dispatchEvent(new r.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(r.page.dataset.widgetsSheet, undefined);
  assert.equal(r.doc.activeElement, second);
  r.handle.destroy();
});

test('with no working run the chip shows as before; loose widgets beside working runs follow the strip in the chip', async () => {
  // Every follow ended: the chip alone, counting groups and widgets.
  const r = rig({ widgets: [NOTES], follows: [follow(6, { ended: true })], snaps: [held(6, moment(7))] });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'chip');
  assert.equal(r.strip.hidden, true, 'no run at work: no strip');
  assert.equal(r.chip.hidden, false);
  const open = r.chip.querySelector('.chat-widgets-chip-open');
  assert.equal(open.getAttribute('aria-label'), 'Show widgets: Run 6 and 1 more', 'the group first, then the widget');
  r.handle.destroy();
  // A run at work and a loose widget: the strip, then the chip with the loose widget alone.
  const r2 = rig({ widgets: [NOTES], follows: [follow(1)], snaps: [held(1, moment(3))] });
  r2.handle.relayout();
  await settle();
  assert.equal(r2.strip.hidden, false);
  assert.equal(r2.rows().length, 1);
  assert.equal(r2.chip.hidden, false, 'the chip row follows the runs');
  assert.equal(r2.chip.querySelector('.chat-widgets-chip-open').getAttribute('aria-label'), 'Show widgets: Notes');
  r2.handle.destroy();
  // A run at work and no loose widget: no chip row.
  const r3 = rig({ follows: [follow(1)], snaps: [held(1, moment(3))] });
  r3.handle.relayout();
  await settle();
  assert.equal(r3.strip.hidden, false);
  assert.equal(r3.chip.hidden, true);
  r3.handle.destroy();
});
