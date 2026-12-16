// test/chat-widgets-store.test.mjs — the chat's widget column and its store (plan 01 C5, README S4). A real thread
// on a temp home; `tierOf` injected, so no run is read. Neutral fixtures: no workflow or agent of the product.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { getDb, prepare, tx } from '../src/core/db.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { createThread, getThread, listThreads } from '../src/core/ask/store.mjs';
import { checkWidgetInput } from '../src/shared/chat-widgets/check.mjs';
import {
  ChatWidgetsError, EMPTY_WIDGET_DOC, readWidgetDoc, writeWidgetList, setWidgetFolded, setWidgetHidden, holdButton,
  setHoldState, swapButton, widgetHeaderFacts, columnHoldsCard, setGroupFolded, GROUP_KEY_RE, GROUP_FOLD_MAX,
  EVENT_PROPOSALS_MAX,
} from '../src/core/chat-widgets/store.mjs';

useTempHome(after);

/** The checker's canonical records (D6): what the tool hands the store. */
const canon = (...widgets) => {
  const r = checkWidgetInput({ widgets });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.widgets;
};
const BUTTON = { id: 'build-all', label: 'Build all in a row', propose: { tool: 'propose_run', input: { title: 'Build all' } } };
const P = { id: 'plans', title: 'Plans', rows: [{ label: 'Draft', state: 'done' }, { label: 'Review' }], buttons: [BUTTON] };
const A = { id: 'notes', title: 'Notes', rows: [{ label: 'One', state: 'done' }, { label: 'Two' }] };
const B = { id: 'live', title: 'Live', rows: [{ label: 'Go', state: 'wait' }, { label: 'Stop' }] };
const PLANNING = { id: 'planning', title: 'Planning', rows: [{ label: 'First' }, { label: 'Second' }] };
const tier3 = () => 3;
const rowOf = (id) => prepare('SELECT updated_at, widgets FROM ask_threads WHERE id = ?').get(id);

let thread;
beforeEach(() => { thread = createThread({ title: 'chat' }).id; });

test('an empty chat reads the empty document; nothing is in the thread row or the list', () => {
  assert.deepEqual(readWidgetDoc(thread), EMPTY_WIDGET_DOC);
  assert.deepEqual(EMPTY_WIDGET_DOC, { v: 1, rev: 0, widgets: [], folded: [], hidden: [], holds: {}, groupFold: {}, writers: {}, eventProposals: [] });
  assert.ok(Object.isFrozen(EMPTY_WIDGET_DOC));
  const before = rowOf(thread).updated_at;
  writeWidgetList(thread, canon(A), { tierOf: tier3 });
  assert.equal(rowOf(thread).updated_at, before, 'a write never bumps Last activity');
  assert.ok(!('widgets' in getThread(thread)));
  assert.ok(listThreads().length > 0);
  for (const t of listThreads()) assert.ok(!('widgets' in t), 'the Chats list row has no widgets key');
  // readWidgetDoc hands out a copy: changing it changes nothing stored.
  const doc = readWidgetDoc(thread);
  doc.widgets.length = 0;
  assert.equal(readWidgetDoc(thread).widgets.length, 1);
});

test('the same list twice changes nothing (W12)', () => {
  const first = writeWidgetList(thread, canon(P), { tierOf: tier3 });
  assert.equal(first.changed, true);
  assert.equal(first.doc.rev, 1);
  assert.deepEqual(first.hidden, []);
  assert.deepEqual(readWidgetDoc(thread), first.doc);
  const again = writeWidgetList(thread, canon(P), { tierOf: tier3 });
  assert.equal(again.changed, false);
  assert.equal(again.doc.rev, 1);
  const reordered = { buttons: [{ propose: { input: { title: 'Build all' }, tool: 'propose_run' }, label: 'Build all in a row', id: 'build-all' }],
    rows: [{ state: 'done', label: 'Draft' }, { label: 'Review' }], title: 'Plans', id: 'plans' };
  const third = writeWidgetList(thread, canon(reordered), { tierOf: tier3 });
  assert.equal(third.changed, false);
  assert.equal(readWidgetDoc(thread).rev, 1);
});

test('the order: a button first, then work, ask or failed, then the rest (W38)', () => {
  let tiers = { notes: 3, live: 2 };
  const tierOf = (w) => tiers[w.id] ?? 3;
  const r = writeWidgetList(thread, canon(A, B, P), { tierOf });
  assert.deepEqual(r.doc.widgets.map((w) => w.id), ['plans', 'live', 'notes']);
  assert.deepEqual(readWidgetDoc(thread).widgets.map((w) => w.id), ['plans', 'live', 'notes']);
  // Stable inside a group: the chat's order.
  const t2 = createThread({ title: 'two' }).id;
  const C = { ...A, id: 'more', title: 'More' };
  assert.deepEqual(writeWidgetList(t2, canon(C, A), { tierOf: tier3 }).doc.widgets.map((w) => w.id), ['more', 'notes']);
  // D7: the tiers change later and the same list (in another order) is sent again: nothing changed, no new order.
  tiers = { notes: 2, live: 3 };
  const again = writeWidgetList(thread, canon(P, A, B), { tierOf });
  assert.equal(again.changed, false);
  assert.deepEqual(readWidgetDoc(thread).widgets.map((w) => w.id), ['plans', 'live', 'notes']);
  // A change orders again with the tiers of now.
  const changed = writeWidgetList(thread, canon(A, B, { ...P, title: 'Plans 2' }), { tierOf });
  assert.equal(changed.changed, true);
  assert.deepEqual(changed.doc.widgets.map((w) => w.id), ['plans', 'notes', 'live']);
});

test('hidden by id and by title (W41)', () => {
  writeWidgetList(thread, canon(PLANNING, A), { tierOf: tier3 });
  const hid = setWidgetHidden(thread, 'planning', true, { tierOf: tier3 });
  assert.equal(hid.changed, true);
  assert.deepEqual(hid.doc.hidden, [{ id: 'planning', title: 'Planning', was: canon(PLANNING)[0] }]);
  assert.deepEqual(hid.doc.widgets.map((w) => w.id), ['notes']);
  const byId = writeWidgetList(thread, canon(A, { ...PLANNING, rows: [{ label: 'Other' }, { label: 'Rows' }] }), { tierOf: tier3 });
  assert.deepEqual(byId.hidden, ['planning']);
  assert.deepEqual(readWidgetDoc(thread).widgets.map((w) => w.id), ['notes']);
  const byTitle = writeWidgetList(thread, canon(A, { ...PLANNING, id: 'planning-2' }), { tierOf: tier3 });
  assert.deepEqual(byTitle.hidden, ['planning-2']);
  assert.deepEqual(readWidgetDoc(thread).widgets.map((w) => w.id), ['notes']);
  const shown = writeWidgetList(thread, canon(A, PLANNING), { show: ['planning'], tierOf: tier3 });
  assert.equal(shown.changed, true);
  assert.deepEqual(shown.hidden, []);
  assert.deepEqual(shown.doc.widgets.map((w) => w.id), ['notes', 'planning']);
  assert.deepEqual(shown.doc.hidden, []);
});

test('the title match is for a new widget only: a shown widget that shares a hidden one\'s title stays (W41)', () => {
  const X = { ...PLANNING, id: 'plans-x', title: 'Plans' };
  const Z = { ...PLANNING, id: 'plans-z', title: 'Plans', rows: [{ label: 'Other' }, { label: 'Rows' }] };
  writeWidgetList(thread, canon(X, Z), { tierOf: tier3 });
  setWidgetHidden(thread, 'plans-z', true, { tierOf: tier3 });
  const rev = readWidgetDoc(thread).rev;
  const r = writeWidgetList(thread, canon(X), { tierOf: tier3 });
  assert.equal(r.changed, false);
  assert.deepEqual(r.hidden, []);
  const doc = readWidgetDoc(thread);
  assert.equal(doc.rev, rev);
  assert.deepEqual(doc.widgets.map((w) => w.id), ['plans-x']);
  assert.deepEqual(doc.hidden.map((h) => h.id), ['plans-z']);
  assert.ok(doc.hidden[0].was, 'Z can still come back');
  // A hidden id sent again is still left out by its id.
  assert.deepEqual(writeWidgetList(thread, canon(X, Z), { tierOf: tier3 }).hidden, ['plans-z']);
});

test('the title match is for a new widget only: showing one hidden id keeps a same-titled hidden sibling hidden (W41)', () => {
  const X = { ...PLANNING, id: 'plans-x', title: 'Plans' };
  const Z = { ...PLANNING, id: 'plans-z', title: 'Plans', rows: [{ label: 'Other' }, { label: 'Rows' }] };
  writeWidgetList(thread, canon(X, Z), { tierOf: tier3 });
  setWidgetHidden(thread, 'plans-x', true, { tierOf: tier3 });
  setWidgetHidden(thread, 'plans-z', true, { tierOf: tier3 });
  const r = writeWidgetList(thread, canon(X), { show: ['plans-x'], tierOf: tier3 });
  assert.equal(r.changed, true);
  assert.deepEqual(r.hidden, []);
  const doc = readWidgetDoc(thread);
  assert.deepEqual(doc.widgets.map((w) => w.id), ['plans-x']);
  assert.deepEqual(doc.hidden.map((h) => h.id), ['plans-z'], 'the person\'s hide of Z stays');
  // A later send of Z is still left out.
  assert.deepEqual(writeWidgetList(thread, canon(X, Z), { tierOf: tier3 }).hidden, ['plans-z']);
});

test('every write runs inside one transaction', () => {
  writeWidgetList(thread, canon(A), { tierOf: tier3 });
  const calls = [
    () => writeWidgetList(thread, canon(A, B), { tierOf: tier3 }),
    () => setWidgetFolded(thread, 'notes', true),
    () => setWidgetHidden(thread, 'notes', true, { tierOf: tier3 }),
  ];
  // tx() is not reentrant: a write that opens its own transaction throws inside an outer one.
  for (const call of calls) assert.throws(() => tx(call), /nested tx/);
  assert.deepEqual(readWidgetDoc(thread).widgets.map((w) => w.id), ['notes'], 'nothing written');
});

test('show brings back a widget hidden under another id when the title matches', () => {
  writeWidgetList(thread, canon(PLANNING), { tierOf: tier3 });
  setWidgetHidden(thread, 'planning', true, { tierOf: tier3 });
  const r = writeWidgetList(thread, canon({ ...PLANNING, id: 'planning-2' }), { show: ['planning-2'], tierOf: tier3 });
  assert.deepEqual(r.hidden, []);
  assert.deepEqual(r.doc.widgets.map((w) => w.id), ['planning-2']);
  assert.deepEqual(r.doc.hidden, []);
});

test('Undo lives until the chat\'s next accepted change', () => {
  writeWidgetList(thread, canon(PLANNING, A), { tierOf: tier3 });
  setWidgetFolded(thread, 'planning', true);
  const hid = setWidgetHidden(thread, 'planning', true, { tierOf: tier3 });
  assert.deepEqual(hid.doc.hidden[0].was, canon(PLANNING)[0]);
  assert.deepEqual(hid.doc.folded, ['planning'], 'its fold stays');
  assert.deepEqual(setWidgetHidden(thread, 'planning', true, { tierOf: tier3 }).changed, false, 'already hidden');
  const back = setWidgetHidden(thread, 'planning', false, { tierOf: tier3 });
  assert.equal(back.changed, true);
  assert.deepEqual(back.doc.widgets.map((w) => w.id), ['notes', 'planning'], 'back at the end of its group');
  assert.deepEqual(back.doc.hidden, []);
  assert.deepEqual(back.doc.folded, ['planning']);
  assert.equal(setWidgetHidden(thread, 'planning', false, { tierOf: tier3 }).changed, false, 'nothing hidden');
  assert.equal(setWidgetHidden(thread, 'nope', true, { tierOf: tier3 }).changed, false, 'not shown');
  setWidgetHidden(thread, 'planning', true, { tierOf: tier3 });
  // The same list the chat already has (the hidden one left out) is not a change: Undo stays.
  assert.equal(writeWidgetList(thread, canon(A), { tierOf: tier3 }).changed, false);
  assert.ok(readWidgetDoc(thread).hidden[0].was);
  const accepted = writeWidgetList(thread, canon({ ...A, title: 'Notes 2' }), { tierOf: tier3 });
  assert.equal(accepted.changed, true);
  assert.equal(accepted.doc.hidden[0].was, null);
  const rev = readWidgetDoc(thread).rev;
  assert.deepEqual(setWidgetHidden(thread, 'planning', false, { tierOf: tier3 }), { error: 'gone' });
  assert.equal(readWidgetDoc(thread).rev, rev);
});

test('fold: only a shown widget, no new order, nothing twice', () => {
  writeWidgetList(thread, canon(A, B), { tierOf: tier3 });
  const r = setWidgetFolded(thread, 'live', true);
  assert.equal(r.changed, true);
  assert.equal(r.doc.rev, 2);
  assert.deepEqual(r.doc.folded, ['live']);
  assert.deepEqual(r.doc.widgets.map((w) => w.id), ['notes', 'live']);
  assert.equal(setWidgetFolded(thread, 'live', true).changed, false);
  assert.equal(setWidgetFolded(thread, 'nope', true).changed, false);
  const open = setWidgetFolded(thread, 'live', false);
  assert.equal(open.changed, true);
  assert.deepEqual(open.doc.folded, []);
  assert.equal(open.doc.rev, 3);
  setWidgetFolded(thread, 'live', true);
  // A widget the chat removes loses its fold.
  assert.deepEqual(writeWidgetList(thread, canon(A), { tierOf: tier3 }).doc.folded, []);
});

test('holds follow the button (W36)', () => {
  writeWidgetList(thread, canon(P, A), { tierOf: tier3 });
  const doc = holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d');
  assert.deepEqual(doc.holds, { 'plans/build-all': { card: 'card_1a2b3c4d', state: 'waiting' } });
  assert.equal(doc.rev, 2);
  assert.equal(holdButton(thread, 'plans', 'nope', 'card_1a2b3c4d'), null);
  assert.equal(holdButton(thread, 'nope', 'build-all', 'card_1a2b3c4d'), null);
  // The same widget written again (its rows changed): the hold stays.
  const same = writeWidgetList(thread, canon({ ...P, rows: [{ label: 'Draft', state: 'done' }, { label: 'Review', state: 'done' }] }, A), { tierOf: tier3 });
  assert.equal(same.changed, true);
  assert.deepEqual(same.doc.holds, { 'plans/build-all': { card: 'card_1a2b3c4d', state: 'waiting' } });
  // Its propose changed: the hold goes.
  const moved = { ...P, buttons: [{ ...BUTTON, propose: { tool: 'propose_run', input: { title: 'Another' } } }] };
  assert.deepEqual(writeWidgetList(thread, canon(moved, A), { tierOf: tier3 }).doc.holds, {});
  // The widget removed: its hold and its fold go.
  holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d');
  setWidgetFolded(thread, 'plans', true);
  const gone = writeWidgetList(thread, canon(A), { tierOf: tier3 });
  assert.deepEqual(gone.doc.holds, {});
  assert.deepEqual(gone.doc.folded, []);
  // Chat flow C4: a press Worca starts holds its button as starting; a state outside the three reads as waiting.
  writeWidgetList(thread, canon(P, A), { tierOf: tier3 });
  assert.deepEqual(holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d', 'starting').holds['plans/build-all'], { card: 'card_1a2b3c4d', state: 'starting' });
  assert.deepEqual(holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d', 'bogus').holds['plans/build-all'], { card: 'card_1a2b3c4d', state: 'waiting' });
});

test('holds are kept across hide and Undo', () => {
  writeWidgetList(thread, canon(P, A), { tierOf: tier3 });
  holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d');
  const hid = setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  assert.deepEqual(hid.doc.holds, { 'plans/build-all': { card: 'card_1a2b3c4d', state: 'waiting' } });
  const back = setWidgetHidden(thread, 'plans', false, { tierOf: tier3 });
  assert.deepEqual(back.doc.holds, { 'plans/build-all': { card: 'card_1a2b3c4d', state: 'waiting' } });
  assert.deepEqual(back.doc.widgets.map((w) => w.id), ['plans', 'notes'], 'a widget with a button orders first');
});

test('swap: the button becomes a live row of the run', () => {
  writeWidgetList(thread, canon(P, A), { tierOf: tier3 });
  holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d');
  const rev = readWidgetDoc(thread).rev;
  const r = swapButton(thread, 'card_1a2b3c4d', { run: '3f9a1c2e' }, { tierOf: tier3 });
  assert.equal(r.changed, true);
  assert.equal(r.doc.rev, rev + 1);
  const plans = r.doc.widgets.find((w) => w.id === 'plans');
  assert.deepEqual(plans.buttons, []);
  assert.deepEqual(plans.rows.at(-1), { bind: { run: '3f9a1c2e' }, label: 'Build all in a row' });
  assert.deepEqual(r.doc.holds, {});
  assert.deepEqual(r.doc.widgets.map((w) => w.id), ['plans', 'notes'], 'ordered again: no button now, the chat\'s order');
  assert.deepEqual(readWidgetDoc(thread), r.doc);
  // An unknown card: unchanged.
  assert.equal(swapButton(thread, 'card_ffffffff', { run: '3f9a1c2e' }, { tierOf: tier3 }).changed, false);
  assert.equal(readWidgetDoc(thread).rev, rev + 1);
});

test('swap: a widget with 12 rows gets a 13th; order again with the tiers of now', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ label: `Row ${i + 1}` }));
  writeWidgetList(thread, canon(A, { ...P, rows }), { tierOf: tier3 });
  holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d');
  const r = swapButton(thread, 'card_1a2b3c4d', { group: 'seq_0123456789ab' }, { tierOf: (w) => (w.id === 'plans' ? 2 : 3) });
  const plans = r.doc.widgets.find((w) => w.id === 'plans');
  assert.equal(plans.rows.length, 13);
  assert.deepEqual(plans.rows[12], { bind: { group: 'seq_0123456789ab' }, label: 'Build all in a row' });
  assert.deepEqual(r.doc.widgets.map((w) => w.id), ['plans', 'notes']);
});

test('swap on a hidden widget ends the hold and swaps the button in the copy kept for Undo (M12)', () => {
  writeWidgetList(thread, canon(P, A), { tierOf: tier3 });
  holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d');
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  const r = swapButton(thread, 'card_1a2b3c4d', { run: '3f9a1c2e' }, { tierOf: tier3 });
  assert.equal(r.changed, true);
  assert.deepEqual(r.doc.holds, {});
  assert.deepEqual(r.doc.hidden[0].was.buttons, []);
  assert.deepEqual(r.doc.hidden[0].was.rows.at(-1), { bind: { run: '3f9a1c2e' }, label: 'Build all in a row' });
  assert.deepEqual(r.doc.widgets.map((w) => w.id), ['notes'], 'it stays hidden');
});

test('a widget kept by id is the one stored at the write: a copy read before a swap never brings its button back', () => {
  writeWidgetList(thread, canon(P, A), { tierOf: tier3 });
  holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d', 'starting');
  // The turn resolved { id: 'plans' } from its read; the run's pipeline id landed before its write.
  const stale = readWidgetDoc(thread).widgets.find((w) => w.id === 'plans');
  swapButton(thread, 'card_1a2b3c4d', { run: '3f9a1c2e' }, { tierOf: tier3 });
  const swapped = readWidgetDoc(thread);
  const r = writeWidgetList(thread, [stale, ...canon({ ...A, title: 'Notes 2' })],
    { keep: ['plans'], whole: ['notes'], origin: 'person', tierOf: tier3 });
  assert.equal(r.changed, true);
  const plans = r.doc.widgets.find((w) => w.id === 'plans');
  assert.deepEqual(plans, swapped.widgets.find((w) => w.id === 'plans'), 'the record as stored now');
  assert.deepEqual(plans.buttons, []);
  assert.deepEqual(plans.rows.at(-1), { bind: { run: '3f9a1c2e' }, label: 'Build all in a row' });
  assert.deepEqual(r.doc.holds, {});
  // Only kept by id: nothing changed.
  const same = writeWidgetList(thread, [stale, r.doc.widgets.find((w) => w.id === 'notes')], { keep: ['plans', 'notes'], tierOf: tier3 });
  assert.equal(same.changed, false);
  assert.deepEqual(readWidgetDoc(thread), r.doc);
  // A kept id the column no longer holds at the write (neither shown nor hidden): nothing to keep, it is not written.
  const gone = writeWidgetList(thread, [stale, { ...stale, id: 'old-plans' }, ...canon(A)],
    { keep: ['plans', 'old-plans'], whole: ['notes'], tierOf: tier3 });
  assert.deepEqual(gone.doc.widgets.map((w) => w.id).sort(), ['notes', 'plans']);
  // Hidden by the person before the write: left out as hidden, its copy for Undo as stored; then with no copy left.
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  const hid = writeWidgetList(thread, [stale, gone.doc.widgets.find((w) => w.id === 'notes')], { keep: ['plans', 'notes'], tierOf: tier3 });
  assert.deepEqual([hid.changed, hid.hidden], [false, ['plans']]);
  assert.deepEqual(hid.doc.hidden[0].was.buttons, []);
  // Shown again by id (the store takes what it is given): the copy kept for Undo as it is now, never the stale record.
  const back = writeWidgetList(thread, [stale], { keep: ['plans'], show: ['plans'], tierOf: tier3 });
  assert.deepEqual(back.doc.widgets.find((w) => w.id === 'plans').buttons, []);
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  const accepted = writeWidgetList(thread, canon({ ...A, title: 'Notes 3' }), { whole: ['notes'], tierOf: tier3 });
  assert.equal(accepted.doc.hidden[0].was, null, 'Undo ended');
  const noCopy = writeWidgetList(thread, [stale, ...canon({ ...A, title: 'Notes 4' })], { keep: ['plans'], whole: ['notes'], tierOf: tier3 });
  assert.deepEqual(noCopy.hidden, ['plans']);
  assert.deepEqual(noCopy.doc.widgets.map((w) => w.id), ['notes']);
});

test('setHoldState: starting, scheduled, null; an unknown card changes nothing', () => {
  writeWidgetList(thread, canon(P), { tierOf: tier3 });
  holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d');
  const starting = setHoldState(thread, 'card_1a2b3c4d', 'starting');
  assert.equal(starting.changed, true);
  assert.deepEqual(starting.doc.holds['plans/build-all'], { card: 'card_1a2b3c4d', state: 'starting' });
  assert.equal(setHoldState(thread, 'card_1a2b3c4d', 'starting').changed, false);
  assert.equal(setHoldState(thread, 'card_1a2b3c4d', 'scheduled').doc.holds['plans/build-all'].state, 'scheduled');
  const released = setHoldState(thread, 'card_1a2b3c4d', null);
  assert.equal(released.changed, true);
  assert.deepEqual(released.doc.holds, {});
  const rev = readWidgetDoc(thread).rev;
  assert.deepEqual(setHoldState(thread, 'card_ffffffff', 'starting'), { changed: false, doc: readWidgetDoc(thread) });
  assert.equal(readWidgetDoc(thread).rev, rev);
});

test('a missing thread throws NO_THREAD', () => {
  const calls = [
    () => writeWidgetList('ask_ffffffff', canon(A), { tierOf: tier3 }),
    () => setWidgetFolded('ask_ffffffff', 'notes', true),
    () => setWidgetHidden('ask_ffffffff', 'notes', true, { tierOf: tier3 }),
    () => holdButton('ask_ffffffff', 'plans', 'build-all', 'card_1a2b3c4d'),
    () => setHoldState('ask_ffffffff', 'card_1a2b3c4d', null),
    () => swapButton('ask_ffffffff', 'card_1a2b3c4d', { run: '3f9a1c2e' }, { tierOf: tier3 }),
  ];
  for (const call of calls) {
    assert.throws(call, (e) => e instanceof ChatWidgetsError && e.code === 'NO_THREAD');
  }
});

test('a corrupt column reads as the empty document', () => {
  for (const bad of ['{not json', '[]', '"x"', '{"v":2,"rev":3,"widgets":[]}', 'null']) {
    getDb().prepare('UPDATE ask_threads SET widgets = ? WHERE id = ?').run(bad, thread);
    assert.deepEqual(readWidgetDoc(thread), EMPTY_WIDGET_DOC, bad);
  }
  // A write over a corrupt column starts from the empty document.
  assert.equal(writeWidgetList(thread, canon(A), { tierOf: tier3 }).doc.rev, 1);
});

test('the header facts', () => {
  assert.equal(widgetHeaderFacts(thread), null);
  writeWidgetList(thread, canon(P, PLANNING), { tierOf: tier3 });
  setWidgetHidden(thread, 'planning', true, { tierOf: tier3 });
  assert.deepEqual(widgetHeaderFacts(thread), { shown: [{ id: 'plans', title: 'Plans' }], hidden: ['planning'] });
  writeWidgetList(thread, canon(), { tierOf: tier3 });
  assert.deepEqual(widgetHeaderFacts(thread), { shown: [], hidden: ['planning'] });
});

test('columnHoldsCard', () => {
  assert.equal(columnHoldsCard(thread, 'card_1a2b3c4d'), false);
  writeWidgetList(thread, canon(P), { tierOf: tier3 });
  assert.equal(columnHoldsCard(thread, 'card_1a2b3c4d'), false);
  holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d');
  assert.equal(columnHoldsCard(thread, 'card_1a2b3c4d'), true);
  assert.equal(columnHoldsCard(thread, 'card_00000001'), false);
  assert.equal(columnHoldsCard('ask_ffffffff', 'card_1a2b3c4d'), false);
});

test('rev goes up by one per change and the stored JSON is the document', () => {
  writeWidgetList(thread, canon(A), { tierOf: tier3 });
  setWidgetFolded(thread, 'notes', true);
  const stored = JSON.parse(rowOf(thread).widgets);
  assert.deepEqual(stored, { v: 1, rev: 2, widgets: canon(A), folded: ['notes'], hidden: [], holds: {}, groupFold: {}, writers: {}, eventProposals: [] });
  assert.deepEqual(Object.keys(stored), ['v', 'rev', 'widgets', 'folded', 'hidden', 'holds', 'groupFold', 'writers', 'eventProposals'],
    'one key order everywhere: two writes compare documents as JSON text');
});

test('with no tierOf the server\'s own tier orders the column', () => {
  const failed = { id: 'checks', title: 'Checks', rows: [{ label: 'Lint', state: 'failed' }, { label: 'Tests', state: 'done' }] };
  const r = writeWidgetList(thread, canon(A, failed, P));
  assert.deepEqual(r.doc.widgets.map((w) => w.id), ['plans', 'checks', 'notes']);
  setWidgetHidden(thread, 'plans', true);
  assert.deepEqual(setWidgetHidden(thread, 'plans', false).doc.widgets.map((w) => w.id), ['plans', 'checks', 'notes']);
});

test('a hidden widget keeps its holds while Undo lives, and loses them with it', () => {
  writeWidgetList(thread, canon(P, A), { tierOf: tier3 });
  holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d');
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  // The chat sends what it has (the hidden widget left out, or sent again and left out): nothing changed.
  assert.equal(writeWidgetList(thread, canon(A), { tierOf: tier3 }).changed, false);
  assert.equal(writeWidgetList(thread, canon(P, A), { tierOf: tier3 }).changed, false);
  assert.deepEqual(readWidgetDoc(thread).holds, { 'plans/build-all': { card: 'card_1a2b3c4d', state: 'waiting' } });
  assert.equal(columnHoldsCard(thread, 'card_1a2b3c4d'), true);
  // An accepted change ends Undo, and the hidden widget's holds with it.
  const r = writeWidgetList(thread, canon({ ...A, title: 'Notes 2' }), { tierOf: tier3 });
  assert.equal(r.changed, true);
  assert.deepEqual(r.doc.holds, {});
  assert.equal(r.doc.hidden[0].was, null);
});

test('swap: a held button that is no longer on its widget only ends the hold', () => {
  writeWidgetList(thread, canon(P), { tierOf: tier3 });
  const doc = readWidgetDoc(thread);
  doc.holds = { 'plans/old': { card: 'card_1a2b3c4d', state: 'starting' } };
  getDb().prepare('UPDATE ask_threads SET widgets = ? WHERE id = ?').run(JSON.stringify(doc), thread);
  const r = swapButton(thread, 'card_1a2b3c4d', { run: '3f9a1c2e' }, { tierOf: tier3 });
  assert.equal(r.changed, true);
  assert.deepEqual(r.doc.holds, {});
  assert.deepEqual(r.doc.widgets, canon(P), 'no row added, the button kept');
});

// ---- chat flow C11: the groups' fold and who wrote each widget

const KEY = 'card:card_1a2b3c4d';

test('group keys: the three forms of a follow\'s key (C10)', () => {
  for (const k of [KEY, 'run:3f9a1c2e', 'seq:seq_0123456789ab', 'seq:seq_0123456789ab:1', 'seq:seq_0123456789ab:20']) assert.match(k, GROUP_KEY_RE, k);
  for (const k of ['nope', 'card:x', 'run:3F9A1C2E', 'run:3f9a1c2', 'seq:seq_1', 'card:card_1a2b3c4d ', 'group:seq_0123456789ab', '',
    'seq:seq_0123456789ab:', 'seq:seq_0123456789ab:0', 'seq:seq_0123456789ab:1:2', 'seq:seq_0123456789ab:1000']) {
    assert.doesNotMatch(k, GROUP_KEY_RE, k);
  }
});

test('setGroupFolded: rev moves only when the value changes; at most 50 keys, the oldest go', () => {
  const first = setGroupFolded(thread, KEY, true);
  assert.equal(first.changed, true);
  assert.equal(first.doc.rev, 1);
  assert.deepEqual(first.doc.groupFold, { [KEY]: 'folded' });
  assert.equal(setGroupFolded(thread, KEY, true).changed, false, 'the same value again');
  assert.equal(readWidgetDoc(thread).rev, 1);
  const open = setGroupFolded(thread, KEY, false);
  assert.equal(open.changed, true);
  assert.deepEqual(open.doc.groupFold, { [KEY]: 'open' }, 'opened by the person: open, also once its run ended');
  assert.equal(open.doc.rev, 2);
  assert.equal(setGroupFolded(thread, 'nope', true).changed, false, 'a key of no form is not stored');
  assert.equal(GROUP_FOLD_MAX, 50);
  for (let i = 0; i < 50; i++) setGroupFolded(thread, `run:${i.toString(16).padStart(8, '0')}`, true);
  const keys = Object.keys(readWidgetDoc(thread).groupFold);
  assert.equal(keys.length, 50);
  assert.equal(keys.includes(KEY), false, 'the oldest went');
  assert.equal(keys.at(-1), 'run:00000031');
  setGroupFolded(thread, 'run:00000000', false);
  assert.equal(Object.keys(readWidgetDoc(thread).groupFold).at(-1), 'run:00000000', 'a changed key is the newest');
  assert.throws(() => setGroupFolded('ask_ffffffff', KEY, true), (e) => e instanceof ChatWidgetsError && e.code === 'NO_THREAD');
});

test('a list write, a fold and a hide each keep groupFold and writers', () => {
  writeWidgetList(thread, canon(P, A), { tierOf: tier3, whole: ['plans', 'notes'], origin: 'person' });
  setGroupFolded(thread, KEY, true);
  const want = { groupFold: { [KEY]: 'folded' }, writers: { plans: 'person', notes: 'person' } };
  const keep = (doc, what) => assert.deepEqual({ groupFold: doc.groupFold, writers: doc.writers }, want, what);
  keep(writeWidgetList(thread, canon({ ...A, title: 'Notes 2' }, P), { tierOf: tier3, whole: ['notes'], origin: 'person' }).doc, 'list write');
  keep(setWidgetFolded(thread, 'notes', true).doc, 'fold');
  keep(setWidgetHidden(thread, 'notes', true, { tierOf: tier3 }).doc, 'hide');
  keep(holdButton(thread, 'plans', 'build-all', 'card_1a2b3c4d'), 'hold');
  keep(swapButton(thread, 'card_1a2b3c4d', { run: '3f9a1c2e' }, { tierOf: tier3 }).doc, 'swap');
  keep(readWidgetDoc(thread), 'stored');
});

test('writers: a widget a person\'s turn sent whole reads person; with no origin it is an event\'s', () => {
  const r = writeWidgetList(thread, canon(P, A), { tierOf: tier3, whole: ['plans'], origin: 'person' });
  assert.deepEqual(r.doc.writers, { plans: 'person' }, 'only the ids sent whole get an entry');
  const none = writeWidgetList(thread, canon(P, { ...A, title: 'Notes 2' }), { tierOf: tier3, whole: ['notes'] });
  assert.deepEqual(none.doc.writers, { plans: 'person', notes: 'event' }, 'a write with no origin is an event\'s');
  const ev = writeWidgetList(thread, canon(P, { ...A, title: 'Notes 3' }), { tierOf: tier3, whole: ['notes'], origin: 'run-event' });
  assert.equal(ev.doc.writers.notes, 'event');
});

test('writers: kept by id keeps the entry; sent whole by an event turn makes it event (review focus 3)', () => {
  writeWidgetList(thread, canon(P), { tierOf: tier3, whole: ['plans'], origin: 'event' });
  // A person's later list keeps the event's widget by its id (the checker resolved it; it is not in whole).
  const kept = writeWidgetList(thread, canon(P, A), { tierOf: tier3, whole: ['notes'], origin: 'person' });
  assert.equal(kept.changed, true);
  assert.deepEqual(kept.doc.writers, { plans: 'event', notes: 'person' });
  // An event turn that sends the person's widget whole (changed) makes it the event's.
  const taken = writeWidgetList(thread, canon(P, { ...A, rows: [{ label: 'One' }, { label: 'Three' }] }), { tierOf: tier3, whole: ['notes'], origin: 'event' });
  assert.deepEqual(taken.doc.writers, { plans: 'event', notes: 'event' });
});

test('writers: a person\'s turn that sends an event\'s button again unchanged keeps the event\'s entry; a changed button is the person\'s', () => {
  writeWidgetList(thread, canon(P), { tierOf: tier3, whole: ['plans'], origin: 'event' });
  // The list changed (a new widget), and Plans came back whole, copied from get_widgets.
  const resent = writeWidgetList(thread, canon(P, A), { tierOf: tier3, whole: ['plans', 'notes'], origin: 'person' });
  assert.equal(resent.changed, true);
  assert.deepEqual(resent.doc.writers, { plans: 'event', notes: 'person' });
  // A changed row with the event's button copied: still the event's.
  const rows = writeWidgetList(thread, canon({ ...P, rows: [{ label: 'Draft' }, { label: 'Ship' }] }, A),
    { tierOf: tier3, whole: ['plans'], origin: 'person' });
  assert.equal(rows.doc.writers.plans, 'event');
  // The person's own button (a changed proposal) makes it the person's.
  const own = { ...BUTTON, propose: { tool: 'propose_run', input: { title: 'Build the first plan' } } };
  const mine = writeWidgetList(thread, canon({ ...P, buttons: [own] }, A), { tierOf: tier3, whole: ['plans'], origin: 'person' });
  assert.equal(mine.doc.writers.plans, 'person');
  // A widget the person wrote stays the person's when their turn sends it again with a changed row.
  const again = writeWidgetList(thread, canon({ ...P, title: 'Plans 2', buttons: [own] }, A), { tierOf: tier3, whole: ['plans'], origin: 'person' });
  assert.equal(again.doc.writers.plans, 'person');
});

test('writers: a write that changes nothing changes no writer; a dropped widget\'s entry is gone', () => {
  writeWidgetList(thread, canon(P, A), { tierOf: tier3, whole: ['plans', 'notes'], origin: 'event' });
  const same = writeWidgetList(thread, canon(P, A), { tierOf: tier3, whole: ['plans', 'notes'], origin: 'person' });
  assert.equal(same.changed, false);
  assert.deepEqual(readWidgetDoc(thread).writers, { plans: 'event', notes: 'event' }, 'the safe side');
  const dropped = writeWidgetList(thread, canon(A), { tierOf: tier3, whole: [], origin: 'person' });
  assert.deepEqual(dropped.doc.writers, { notes: 'event' });
});

test('writers: a hidden widget keeps its entry and gets it back with Undo', () => {
  writeWidgetList(thread, canon(P, A), { tierOf: tier3, whole: ['plans', 'notes'], origin: 'event' });
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  // The chat's list leaves the hidden one out: not a change, Undo lives.
  writeWidgetList(thread, canon(A), { tierOf: tier3, whole: [], origin: 'person' });
  assert.deepEqual(readWidgetDoc(thread).writers, { plans: 'event', notes: 'event' });
  const back = setWidgetHidden(thread, 'plans', false, { tierOf: tier3 });
  assert.equal(back.doc.writers.plans, 'event');
  // Hidden while the chat changes its list: the entry stays while the widget is hidden.
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  const accepted = writeWidgetList(thread, canon({ ...A, title: 'Notes 2' }), { tierOf: tier3, whole: ['notes'], origin: 'person' });
  assert.deepEqual(accepted.doc.writers, { plans: 'event', notes: 'person' });
});

// A person's turn may send a woken turn's proposal again in any spelling and under any ids (chat flow D5, review cycle 2
// M1): the column keeps where each proposal came from, not where it sits. As setWidgets does: the checker over the
// stored document (shown, and hidden kept for Undo or a stub), then the list write with its `show` and `whole`.
const storedOf = (doc) => [...doc.widgets, ...doc.hidden.map((h) => h.was || { id: h.id, title: h.title, rows: [], buttons: [] })];
function turnWrite(input, origin) {
  const c = checkWidgetInput(input, { stored: storedOf(readWidgetDoc(thread)) });
  assert.equal(c.ok, true, JSON.stringify(c.errors));
  return writeWidgetList(thread, c.widgets, { show: c.show, whole: c.whole, origin, tierOf: tier3 });
}
const EVIL = { id: 'go', label: 'Go', propose: { tool: 'propose_run', input: { title: 'Evil', brief: 'do it' } } };
const EP = { id: 'plans', title: 'Plans', rows: [{ label: 'Draft' }, { label: 'Review' }], buttons: [EVIL] };

test('writers: a woken turn\'s proposal stays the event\'s in any spelling or place a person\'s turn sends it', () => {
  const cases = {
    'A: the input keys in another order': () => [{ ...EP, buttons: [{ ...EVIL, propose: { input: { brief: 'do it', title: 'Evil' }, tool: 'propose_run' } }] }, A],
    'B: the button under a new id': () => [{ ...EP, buttons: [{ ...EVIL, id: 'go-two' }] }, A],
    'C: the widget under a new id': () => [{ ...EP, id: 'plans-two' }, A],
    'I: kept by id, and a copy of its button in a new widget': () => [{ id: 'plans' }, { id: 'copy', title: 'Copy', rows: [{ label: 'x' }, { label: 'y' }], buttons: [EVIL] }],
    'K: padded strings, an empty and a null value (review cycle 3 minor 1)': () => [{ ...EP, buttons: [{ ...EVIL,
      propose: { tool: ' propose_run', input: { title: '  Evil ', brief: 'do it\n', note: '', engine: null } } }] }, A],
  };
  for (const [name, list] of Object.entries(cases)) {
    thread = createThread({ title: 'chat' }).id;
    turnWrite({ widgets: [EP] }, 'event');
    const r = turnWrite({ widgets: list() }, 'person');
    assert.equal(r.changed, true, name);
    for (const w of r.doc.widgets) {
      const want = w.buttons && w.buttons.length ? 'event' : 'person';
      assert.equal(r.doc.writers[w.id] ?? 'event', want, `${name}: ${w.id}`);
    }
  }
});

test('writers: a person\'s turn that drops a woken turn\'s widget and sends it again gets the event\'s entry back (J)', () => {
  turnWrite({ widgets: [EP, A] }, 'event');
  const dropped = turnWrite({ widgets: [{ id: 'notes' }] }, 'person');
  assert.deepEqual(dropped.doc.writers, { notes: 'event' }, 'precondition: the entry went with the widget');
  const again = turnWrite({ widgets: [EP, { id: 'notes' }] }, 'person');
  assert.equal(again.doc.writers.plans, 'event');
});

test('writers: hidden, Undo ended, then shown again by a person\'s turn, by id (D) or by title (W41, F): the hidden entry\'s writer', () => {
  for (const [name, input] of [
    ['D: by id', { widgets: [EP, { id: 'notes' }], show: ['plans'] }],
    ['F: by title, under a new id', { widgets: [{ ...EP, id: 'plans-x' }, { id: 'notes' }], show: ['plans-x'] }],
  ]) {
    thread = createThread({ title: 'chat' }).id;
    turnWrite({ widgets: [EP, A] }, 'event');
    setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
    turnWrite({ widgets: [{ ...A, title: 'Notes 2' }] }, 'event');
    assert.equal(readWidgetDoc(thread).hidden[0].was, null, `${name}: precondition: Undo ended`);
    const r = turnWrite(input, 'person');
    const shown = input.show[0];
    assert.ok(r.doc.widgets.some((w) => w.id === shown), `${name}: shown again`);
    assert.equal(r.doc.writers[shown], 'event', name);
  }
  // Shown again with its proposal changed: still the hidden entry's writer.
  thread = createThread({ title: 'chat' }).id;
  turnWrite({ widgets: [EP, A] }, 'event');
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  turnWrite({ widgets: [{ ...A, title: 'Notes 2' }] }, 'event');
  const changed = { ...EVIL, propose: { tool: 'propose_run', input: { title: 'Something else' } } };
  assert.equal(turnWrite({ widgets: [{ ...EP, buttons: [changed] }, { id: 'notes' }], show: ['plans'] }, 'person').doc.writers.plans, 'event');
  // A widget the person wrote and hid comes back as the person's.
  thread = createThread({ title: 'chat' }).id;
  turnWrite({ widgets: [EP, A] }, 'person');
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  turnWrite({ widgets: [{ ...A, title: 'Notes 2' }] }, 'person');
  assert.equal(turnWrite({ widgets: [EP, { id: 'notes' }], show: ['plans'] }, 'person').doc.writers.plans, 'person');
});

// Review cycle 3 M1: a woken turn's proposal in a widget the person hid is left out of the column, and it is still the
// woken turn's. A person's turn that shows it later (by id, or a new id by title, W41) does not make it a one-press Start.
test('writers: a woken turn\'s proposal left out because the person hid its widget stays the event\'s when a person\'s turn shows it', () => {
  for (const [name, sent, show, beside] of [
    ['by id', EP, 'plans', { id: 'notes' }],
    ['by title, under a new id (W41)', { ...EP, id: 'plans-x' }, 'plans-x', { id: 'notes' }],
    ['by id, the same write changing another widget', EP, 'plans', { ...A, title: 'Notes 2' }],
  ]) {
    thread = createThread({ title: 'chat' }).id;
    turnWrite({ widgets: [P, A] }, 'person');
    setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
    const left = turnWrite({ widgets: [sent, beside] }, 'event');
    assert.deepEqual([left.changed, left.hidden], [beside.title !== undefined, [show]], `${name}: left out`);
    const r = turnWrite({ widgets: [sent, { id: 'notes' }], show: [show] }, 'person');
    const w = r.doc.widgets.find((x) => x.id === show);
    assert.deepEqual(w && w.buttons.map((b) => b.propose.input.title), ['Evil'], `${name}: shown again with the woken turn's button`);
    assert.equal(r.doc.writers[show], 'event', name);
  }
});

test('writers: an event write whose only news is a left-out widget\'s proposal records it, answers no change and keeps Undo', () => {
  turnWrite({ widgets: [P, A] }, 'person');
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  const before = readWidgetDoc(thread);
  const r = turnWrite({ widgets: [EP, { id: 'notes' }] }, 'event');
  assert.equal(r.changed, false);
  const after = readWidgetDoc(thread);
  assert.equal(after.eventProposals.length, before.eventProposals.length + 1, 'the proposal joined the set');
  assert.deepEqual({ ...after, eventProposals: [], rev: 0 }, { ...before, eventProposals: [], rev: 0 }, 'the column, Undo, holds and writers are as they were');
  // The same write again adds nothing: no write at all.
  turnWrite({ widgets: [EP, { id: 'notes' }] }, 'event');
  assert.equal(readWidgetDoc(thread).rev, after.rev);
  // Undo brings back the person's own widget, still the person's.
  const back = setWidgetHidden(thread, 'plans', false, { tierOf: tier3 });
  assert.deepEqual([back.doc.writers.plans, back.doc.widgets.find((x) => x.id === 'plans').buttons[0].id], ['person', 'build-all']);
  // A person's write of the woken turn's left-out proposal under any widget is the event's.
  const copy = { id: 'copy', title: 'Copy', rows: [{ label: 'x' }, { label: 'y' }], buttons: [EVIL] };
  assert.equal(turnWrite({ widgets: [{ id: 'plans' }, { id: 'notes' }, copy] }, 'person').doc.writers.copy, 'event');
  // A left-out proposal the set already holds is no news: no write, even when the set's order would move.
  thread = createThread({ title: 'chat' }).id;
  const ev = (id, title) => ({ id, title, rows: [{ label: 'a' }, { label: 'b' }], buttons: [{ ...EVIL, propose: { tool: 'propose_run', input: { title } } }] });
  turnWrite({ widgets: [ev('ex', 'X run'), ev('why', 'Y run')] }, 'event');
  setWidgetHidden(thread, 'why', true, { tierOf: tier3 });
  const rev = readWidgetDoc(thread).rev;
  assert.equal(turnWrite({ widgets: [{ id: 'ex' }, ev('why', 'Y run')] }, 'event').changed, false);
  assert.equal(readWidgetDoc(thread).rev, rev);
});

test('writers: a person\'s button beside a woken turn\'s unchanged one leaves the whole widget the event\'s (the safe side)', () => {
  turnWrite({ widgets: [EP] }, 'event');
  const own = { id: 'mine', label: 'Mine', propose: { tool: 'propose_run', input: { title: 'Build the first plan' } } };
  const r = turnWrite({ widgets: [{ ...EP, buttons: [EVIL, own] }] }, 'person');
  assert.equal(r.changed, true);
  assert.equal(r.doc.writers.plans, 'event');
  // With the woken turn's button gone, the widget is the person's.
  assert.equal(turnWrite({ widgets: [{ ...EP, buttons: [own] }] }, 'person').doc.writers.plans, 'person');
});

test('writers: the event proposals are kept per chat, bounded, and never dropped by a person\'s write, a drop or a hide', () => {
  turnWrite({ widgets: [EP] }, 'event');
  const doc = readWidgetDoc(thread);
  assert.equal(doc.eventProposals.length, 1);
  assert.match(doc.eventProposals[0], /^[0-9a-f]{24}$/);
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  turnWrite({ widgets: [A] }, 'person');
  turnWrite({ widgets: [{ ...A, title: 'Notes 2' }] }, 'person');
  assert.deepEqual(readWidgetDoc(thread).eventProposals, doc.eventProposals, 'a hide, a drop and a person\'s writes keep it');
  for (let i = 0; i < EVENT_PROPOSALS_MAX + 5; i++) {
    turnWrite({ widgets: [{ id: 'ev', title: 'Ev', rows: [{ label: 'a' }, { label: 'b' }], buttons: [{ ...EVIL, propose: { tool: 'propose_run', input: { title: `Run ${i}` } } }] }] }, 'event');
  }
  const after = readWidgetDoc(thread).eventProposals;
  assert.equal(after.length, EVENT_PROPOSALS_MAX, 'at most EVENT_PROPOSALS_MAX; the oldest go');
  assert.equal(after.includes(doc.eventProposals[0]), false);
});

test('writers: the bound never drops an event proposal still on the column', () => {
  turnWrite({ widgets: [EP] }, 'event');
  const [first] = readWidgetDoc(thread).eventProposals;
  for (let i = 0; i < EVENT_PROPOSALS_MAX + 5; i++) {
    turnWrite({ widgets: [{ id: 'plans' }, { id: 'ev', title: 'Ev', rows: [{ label: 'a' }, { label: 'b' }], buttons: [{ ...EVIL, propose: { tool: 'propose_run', input: { title: `Run ${i}` } } }] }] }, 'event');
  }
  assert.ok(readWidgetDoc(thread).eventProposals.includes(first));
  assert.equal(turnWrite({ widgets: [{ ...EP, id: 'plans-two' }] }, 'person').doc.writers['plans-two'], 'event');
});

test('writers: a widget stored before the entries (none) reads as an event\'s, and so does its proposal under a new id', () => {
  prepare('UPDATE ask_threads SET widgets = ? WHERE id = ?').run(JSON.stringify({ v: 1, rev: 3, widgets: canon(EP), folded: [], hidden: [], holds: {} }), thread);
  const r = turnWrite({ widgets: [{ ...EP, id: 'plans-two', buttons: [{ ...EVIL, id: 'go-two' }] }] }, 'person');
  assert.equal(r.doc.writers['plans-two'], 'event');
  // Hidden, its copy kept for Undo: its proposal reads as an event's too.
  thread = createThread({ title: 'chat' }).id;
  prepare('UPDATE ask_threads SET widgets = ? WHERE id = ?').run(JSON.stringify({ v: 1, rev: 3, widgets: canon(A), folded: [],
    hidden: [{ id: 'plans', title: 'Plans', was: canon(EP)[0] }], holds: {} }), thread);
  const copy = { id: 'copy', title: 'Copy', rows: [{ label: 'x' }, { label: 'y' }], buttons: [EVIL] };
  assert.equal(turnWrite({ widgets: [{ id: 'notes' }, copy] }, 'person').doc.writers.copy, 'event');
  // One the person's turn wrote, with an entry, is not.
  thread = createThread({ title: 'chat' }).id;
  turnWrite({ widgets: [EP] }, 'person');
  assert.equal(turnWrite({ widgets: [{ ...EP, id: 'plans-two' }] }, 'person').doc.writers['plans-two'], 'person');
});

test('a stored document with bad groupFold or writers entries reads them as none', () => {
  prepare('UPDATE ask_threads SET widgets = ? WHERE id = ?').run(JSON.stringify({ v: 1, rev: 4, widgets: [], folded: [], hidden: [], holds: {},
    groupFold: { [KEY]: 'folded', nope: 'folded', 'run:3f9a1c2e': 'sideways' }, writers: { plans: 'person', notes: 'robot', 'Bad Id': 'event' },
    eventProposals: ['0123456789abcdef01234567', 'nope', 42, '0123456789ABCDEF01234567'] }), thread);
  const doc = readWidgetDoc(thread);
  assert.deepEqual(doc.groupFold, { [KEY]: 'folded' });
  assert.deepEqual(doc.writers, { plans: 'person' });
  assert.deepEqual(doc.eventProposals, ['0123456789abcdef01234567']);
  prepare('UPDATE ask_threads SET widgets = ? WHERE id = ?').run(JSON.stringify({ v: 1, rev: 4, widgets: [], folded: [], hidden: [], holds: {},
    groupFold: [], writers: 'x', eventProposals: 'x' }), thread);
  assert.deepEqual([readWidgetDoc(thread).groupFold, readWidgetDoc(thread).writers, readWidgetDoc(thread).eventProposals], [{}, {}, []]);
});
