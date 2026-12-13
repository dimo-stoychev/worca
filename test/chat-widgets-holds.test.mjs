// test/chat-widgets-holds.test.mjs — the press rows and the two hold hooks (plan 01 C10, README S11, S12). A real thread
// on a temp home; the hooks act on the card block they are handed. Neutral fixtures.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { createThread, appendMessage, listMessages, updateCardBlock } from '../src/core/ask/store.mjs';
import { checkWidgetInput } from '../src/shared/chat-widgets/check.mjs';
import { readWidgetDoc, writeWidgetList, holdButton, setWidgetHidden, proposalHash } from '../src/core/chat-widgets/store.mjs';
import { postPressRows, openCardsOfButton, spentCardOfButton, widgetCardFlipped, widgetRunKnown } from '../src/core/chat-widgets/holds.mjs';

useTempHome(after);

const canon = (...widgets) => {
  const r = checkWidgetInput({ widgets });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.widgets;
};
const BUTTON = { id: 'build-all', label: 'Build all in a row', propose: { tool: 'propose_run', input: { title: 'Build all' } } };
const P = { id: 'plans', title: 'Plans', rows: [{ label: 'Draft', state: 'done' }, { label: 'Review' }], buttons: [BUTTON] };
const CARD = 'card_1a2b3c4d';
const FROM = { widget: 'plans', button: 'build-all' };
const tier3 = () => 3;
const block = (state, extra = {}) => ({ kind: 'card', id: CARD, state, card: { brief: 'x' }, from: FROM, ...extra });
const holdOf = (t) => readWidgetDoc(t).holds['plans/build-all'];

let thread;
beforeEach(() => {
  thread = createThread({ title: 'chat' }).id;
  writeWidgetList(thread, canon(P), { tierOf: tier3 });
});

test('the table of C10', () => {
  holdButton(thread, 'plans', 'build-all', CARD);
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'waiting' });
  let out = widgetCardFlipped(thread, block('started'));
  assert.equal(out.changed, true);
  assert.equal(out.rev, readWidgetDoc(thread).rev);
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'starting' });
  assert.deepEqual(widgetCardFlipped(thread, block('started')), { changed: false, rev: readWidgetDoc(thread).rev }, 'the same state twice: no write');
  widgetCardFlipped(thread, block('scheduled'));
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'scheduled' });
  widgetCardFlipped(thread, block('dismissed'));
  assert.equal(holdOf(thread), undefined, 'dismissed: ready again');
  out = widgetCardFlipped(thread, block('proposed'));
  assert.equal(out.changed, true, 'proposed again with no hold: the button holds for this card');
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'waiting' });
  widgetCardFlipped(thread, block('started'));
  widgetCardFlipped(thread, block('proposed'));
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'waiting' }, 'proposed with a hold: back to waiting');
  widgetCardFlipped(thread, block('superseded'));
  assert.equal(holdOf(thread), undefined, 'superseded: ready');
  holdButton(thread, 'plans', 'build-all', CARD);
  widgetCardFlipped(thread, block('started'));
  widgetCardFlipped(thread, block('failed'));
  assert.equal(holdOf(thread), undefined, 'failed while starting: ready');
  // A proposed card of this button while another card holds it: the other hold stays.
  holdButton(thread, 'plans', 'build-all', 'card_99999999');
  assert.deepEqual(widgetCardFlipped(thread, block('proposed')), { changed: false, rev: readWidgetDoc(thread).rev });
  assert.deepEqual(holdOf(thread), { card: 'card_99999999', state: 'waiting' });
  // started with a sequence: the button is gone, a live row of the sequence after the last row.
  holdButton(thread, 'plans', 'build-all', CARD);
  out = widgetCardFlipped(thread, block('started', { sequenceId: 'seq_0123456789ab' }));
  assert.equal(out.changed, true);
  const doc = readWidgetDoc(thread);
  assert.equal(out.rev, doc.rev);
  assert.deepEqual(doc.holds, {});
  assert.deepEqual(doc.widgets[0].buttons, []);
  assert.deepEqual(doc.widgets[0].rows.at(-1), { bind: { group: 'seq_0123456789ab' }, label: 'Build all in a row' });
  assert.equal(doc.widgets[0].rows.length, 3);
});

test('chat flow C4: a proposed card Worca is starting holds its button as starting, never as waiting for an answer', () => {
  // No hold yet (the button was rewritten): the button holds for the card, starting.
  let out = widgetCardFlipped(thread, block('proposed', { starting: true }));
  assert.equal(out.changed, true);
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'starting' });
  // The start was refused (held, `starting` cleared): the card waits for the person, and so does the button.
  out = widgetCardFlipped(thread, block('proposed', { starting: null, held: { code: 'refused', why: 'x' } }));
  assert.equal(out.changed, true);
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'waiting' });
  // Undo of a card Worca starts again: its own hold goes back to starting.
  widgetCardFlipped(thread, block('proposed', { starting: true }));
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'starting' });
});

test('a block with no from: nothing read, nothing written', () => {
  holdButton(thread, 'plans', 'build-all', CARD);
  const before = readWidgetDoc(thread);
  for (const b of [{ kind: 'card', id: CARD, state: 'started' }, null, undefined, { ...block('started'), from: 'plans' },
    { ...block('started'), from: { widget: 'plans' } }]) {
    assert.deepEqual(widgetCardFlipped(thread, b), { changed: false, rev: null });
  }
  assert.deepEqual(readWidgetDoc(thread), before);
  assert.deepEqual(widgetCardFlipped('ask_00000000', block('started')), { changed: false, rev: null }, 'no such chat: nothing');
});

test("the run's id swaps the button for a live row", () => {
  holdButton(thread, 'plans', 'build-all', CARD);
  widgetCardFlipped(thread, block('started'));
  const out = widgetRunKnown(thread, CARD, '3f9a1c2e');
  const doc = readWidgetDoc(thread);
  assert.deepEqual(out, { changed: true, rev: doc.rev });
  assert.deepEqual(doc.holds, {});
  assert.deepEqual(doc.widgets[0].buttons, []);
  assert.deepEqual(doc.widgets[0].rows.at(-1), { bind: { run: '3f9a1c2e' }, label: 'Build all in a row' });
  // An unknown card: unchanged, and the column is never read (rev null).
  assert.deepEqual(widgetRunKnown(thread, 'card_00000000', '3f9a1c2e'), { changed: false, rev: null });
  assert.deepEqual(widgetRunKnown(thread, null, '3f9a1c2e'), { changed: false, rev: null });
  assert.equal(readWidgetDoc(thread).rev, doc.rev);
});

test('a hidden widget: the run swaps the button in the copy kept for Undo (M12)', () => {
  holdButton(thread, 'plans', 'build-all', CARD);
  setWidgetHidden(thread, 'plans', true, { tierOf: tier3 });
  widgetCardFlipped(thread, block('started'));
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'starting' }, 'the hold of a hidden widget still follows its card');
  const out = widgetRunKnown(thread, CARD, '3f9a1c2e');
  let doc = readWidgetDoc(thread);
  assert.deepEqual(out, { changed: true, rev: doc.rev });
  assert.deepEqual(doc.holds, {});
  assert.deepEqual(doc.widgets, [], 'still hidden');
  assert.deepEqual(doc.hidden[0].was.buttons, []);
  // Undo: the run row is back, no ready button for a card that already started.
  setWidgetHidden(thread, 'plans', false, { tierOf: tier3 });
  doc = readWidgetDoc(thread);
  assert.deepEqual(doc.widgets[0].buttons, []);
  assert.deepEqual(doc.widgets[0].rows.at(-1), { bind: { run: '3f9a1c2e' }, label: 'Build all in a row' });
  // A sequence start on a hidden widget takes the same path.
  writeWidgetList(thread, canon({ ...P, id: 'notes', title: 'Notes' }), { tierOf: tier3 });
  holdButton(thread, 'notes', 'build-all', 'card_77777777');
  setWidgetHidden(thread, 'notes', true, { tierOf: tier3 });
  widgetCardFlipped(thread, { ...block('started', { sequenceId: 'seq_0123456789ab' }), id: 'card_77777777', from: { widget: 'notes', button: 'build-all' } });
  doc = readWidgetDoc(thread);
  const kept = doc.hidden.find((h) => h.id === 'notes').was;
  assert.deepEqual(kept.buttons, []);
  assert.deepEqual(kept.rows.at(-1), { bind: { group: 'seq_0123456789ab' }, label: 'Build all in a row' });
});

test('a gone widget or button: nothing happens', () => {
  holdButton(thread, 'plans', 'build-all', CARD);
  // The button is gone: its hold went with it; the card moving changes nothing.
  writeWidgetList(thread, canon({ ...P, buttons: [] }), { tierOf: tier3 });
  const rev = readWidgetDoc(thread).rev;
  for (const state of ['started', 'scheduled', 'dismissed', 'proposed']) {
    assert.equal(widgetCardFlipped(thread, block(state)).changed, false, state);
  }
  assert.equal(widgetCardFlipped(thread, block('started', { sequenceId: 'seq_0123456789ab' })).changed, false);
  assert.deepEqual(widgetRunKnown(thread, CARD, '3f9a1c2e'), { changed: false, rev: null });
  // The widget is gone.
  writeWidgetList(thread, [], { tierOf: tier3 });
  assert.equal(widgetCardFlipped(thread, block('proposed')).changed, false);
  const doc = readWidgetDoc(thread);
  assert.deepEqual([doc.widgets, doc.holds], [[], {}]);
  assert.equal(doc.rev, rev + 1);
});

test('the hooks record with the flag off', () => {
  const prev = process.env.WORCA_FLAGS;
  delete process.env.WORCA_FLAGS;
  try {
    holdButton(thread, 'plans', 'build-all', CARD);
    assert.equal(widgetCardFlipped(thread, block('started')).changed, true);
    assert.deepEqual(holdOf(thread), { card: CARD, state: 'starting' });
  } finally {
    if (prev === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = prev;
  }
});

test('postPressRows posts You pressed and the card; openCardsOfButton reads them back by their from', () => {
  const card = { target: 'project', projectKey: 'demo-00000001', brief: 'Build it' };
  const out = postPressRows({ threadId: thread, label: 'Build all in a row', card, cardId: CARD, widgetId: 'plans', buttonId: 'build-all' });
  const msgs = listMessages(thread);
  assert.deepEqual(msgs.map((m) => m.id), [out.user.id, out.assistant.id]);
  assert.equal(out.user.role, 'user');
  assert.equal(out.user.text, 'The person pressed the widget button "Build all in a row". Its proposal card follows.');
  assert.deepEqual(out.user.blocks, [{ kind: 'notice', synthetic: true, lead: 'You pressed', text: 'Build all in a row' }]);
  assert.equal(out.assistant.role, 'assistant');
  assert.equal(out.assistant.text, '');
  assert.equal(out.assistant.status, 'done');
  assert.deepEqual(out.assistant.blocks, [{ kind: 'card', id: CARD, state: 'proposed', card, from: FROM }]);
  // Another button's card, and a card with no from, are not this button's.
  // In one message with this button's card, so the SQL filter selects it and only the exact match tells them apart.
  appendMessage(thread, { role: 'assistant', text: '', status: 'done', blocks: [
    { kind: 'card', id: 'card_22222222', state: 'proposed', card, from: { widget: 'plans', button: 'other' } },
    { kind: 'card', id: 'card_33333333', state: 'proposed', card },
    { kind: 'card', id: 'card_55555555', state: 'started', card, from: FROM },
    { kind: 'card', id: 'card_66666666', state: 'proposed', card, from: { widget: 'notes', button: 'build-all' } },
  ] });
  postPressRows({ threadId: thread, label: 'Build all in a row', card, cardId: 'card_44444444', widgetId: 'plans', buttonId: 'build-all' });
  updateCardBlock(thread, CARD, { state: 'dismissed' });
  assert.deepEqual(openCardsOfButton(thread, 'plans', 'build-all'),
    [{ id: CARD, state: 'dismissed', starting: false }, { id: 'card_55555555', state: 'started', starting: false }, { id: 'card_44444444', state: 'proposed', starting: false }]);
  assert.deepEqual(openCardsOfButton(thread, 'plans', 'nope'), []);
  assert.deepEqual(openCardsOfButton(createThread().id, 'plans', 'build-all'), []);
});

test('chat flow C5: postPressRows builds the card with the verdict\'s key; openCardsOfButton answers starting, so a starting card is not superseded', () => {
  const card = { target: 'project', projectKey: 'demo-00000001', brief: 'Build it' };
  const now = postPressRows({ threadId: thread, label: 'Build all in a row', card, cardId: CARD, widgetId: 'plans', buttonId: 'build-all', starting: true });
  assert.deepEqual(now.assistant.blocks, [{ kind: 'card', id: CARD, state: 'proposed', card, from: FROM, starting: true }]);
  const held = { code: 'outside', why: 'This chat read a web page or another outside source, so it asks first.' };
  const asks = postPressRows({ threadId: thread, label: 'Build all in a row', card, cardId: 'card_44444444', widgetId: 'plans', buttonId: 'build-all', held });
  assert.deepEqual(asks.assistant.blocks, [{ kind: 'card', id: 'card_44444444', state: 'proposed', card, from: FROM, held }]);
  const plain = postPressRows({ threadId: thread, label: 'Build all in a row', card, cardId: 'card_77777777', widgetId: 'plans', buttonId: 'build-all', starting: false, held: null });
  assert.deepEqual(plain.assistant.blocks, [{ kind: 'card', id: 'card_77777777', state: 'proposed', card, from: FROM }], 'no verdict, no key');
  assert.deepEqual(openCardsOfButton(thread, 'plans', 'build-all'), [
    { id: CARD, state: 'proposed', starting: true },
    { id: 'card_44444444', state: 'proposed', starting: false },
    { id: 'card_77777777', state: 'proposed', starting: false },
  ]);
  // A cleared starting stays in the block as null: it reads as not starting.
  updateCardBlock(thread, CARD, { starting: null });
  assert.equal(openCardsOfButton(thread, 'plans', 'build-all')[0].starting, false);
});

test('D20: postPressRows stamps the button\'s proposal; spentCardOfButton names the newest card of the button that started, is scheduled or is being started for that proposal', () => {
  const card = { target: 'project', projectKey: 'demo-00000001', brief: 'Build it' };
  const propose = BUTTON.propose;
  const out = postPressRows({ threadId: thread, label: 'Build all in a row', card, cardId: CARD, widgetId: 'plans', buttonId: 'build-all', propose });
  assert.deepEqual(out.assistant.blocks, [{ kind: 'card', id: CARD, state: 'proposed', card, from: FROM, fromProposal: proposalHash(propose) }]);
  assert.match(proposalHash(propose), /^[0-9a-f]{24}$/);
  assert.equal(spentCardOfButton(thread, 'plans', 'build-all', propose), null, 'a proposed card waits: a new press may replace it');
  updateCardBlock(thread, CARD, { starting: true });
  assert.equal(spentCardOfButton(thread, 'plans', 'build-all', propose), CARD, 'Worca is starting it');
  updateCardBlock(thread, CARD, { starting: null, state: 'started' });
  assert.equal(spentCardOfButton(thread, 'plans', 'build-all', propose), CARD, 'started');
  // The same proposal spelled another way (keys in another order, a blank key, spaces): the same card.
  assert.equal(spentCardOfButton(thread, 'plans', 'build-all', { input: { brief: '', title: ' Build all ' }, tool: 'propose_run' }), CARD);
  // Another proposal on the same button is a new offer; another button, another chat: nothing.
  assert.equal(spentCardOfButton(thread, 'plans', 'build-all', { tool: 'propose_run', input: { title: 'Build all again' } }), null);
  assert.equal(spentCardOfButton(thread, 'plans', 'nope', propose), null);
  assert.equal(spentCardOfButton(thread, 'notes', 'build-all', propose), null);
  assert.equal(spentCardOfButton(createThread().id, 'plans', 'build-all', propose), null);
  updateCardBlock(thread, CARD, { state: 'scheduled' });
  assert.equal(spentCardOfButton(thread, 'plans', 'build-all', propose), CARD, 'scheduled');
  for (const state of ['dismissed', 'superseded', 'failed', 'proposed']) {
    updateCardBlock(thread, CARD, { state });
    assert.equal(spentCardOfButton(thread, 'plans', 'build-all', propose), null, state);
  }
  // A card posted before the stamp counts as this proposal: the press opens it rather than risk a second run.
  appendMessage(thread, { role: 'assistant', text: '', status: 'done', blocks: [
    { kind: 'card', id: 'card_55555555', state: 'started', card, from: FROM },
    { kind: 'card', id: 'card_66666666', state: 'started', card, from: { widget: 'plans', button: 'other' } },
  ] });
  assert.equal(spentCardOfButton(thread, 'plans', 'build-all', { tool: 'propose_run', input: { title: 'Anything' } }), 'card_55555555');
  // The newest such card is named.
  postPressRows({ threadId: thread, label: 'Build all in a row', card, cardId: 'card_44444444', widgetId: 'plans', buttonId: 'build-all', propose, starting: true });
  assert.equal(spentCardOfButton(thread, 'plans', 'build-all', propose), 'card_44444444');
});

test('Undo holds the button again only while its proposal is still the card\'s (review m1)', () => {
  const stamped = block('proposed', { fromProposal: proposalHash(BUTTON.propose) });
  // Declined, then the turn wrote a new proposal on the same button: Undo leaves the new offer ready.
  writeWidgetList(thread, canon({ ...P, buttons: [{ ...BUTTON, propose: { tool: 'propose_run', input: { title: 'Build all, v2' } } }] }), { tierOf: tier3 });
  assert.deepEqual(widgetCardFlipped(thread, stamped), { changed: false, rev: readWidgetDoc(thread).rev });
  assert.equal(holdOf(thread), undefined);
  assert.equal(holdButton(thread, 'plans', 'build-all', CARD, 'waiting', { proposal: proposalHash(BUTTON.propose) }), null);
  // The same proposal spelled another way: the button holds for the card.
  writeWidgetList(thread, canon({ ...P, buttons: [{ ...BUTTON, propose: { input: { title: 'Build all ' }, tool: 'propose_run' } }] }), { tierOf: tier3 });
  assert.equal(widgetCardFlipped(thread, stamped).changed, true);
  assert.deepEqual(holdOf(thread), { card: CARD, state: 'waiting' });
});
