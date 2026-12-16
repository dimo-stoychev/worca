// test/chat-closed-card.test.mjs — plan 08, slice 08-6 (Review focus 4): an old chat's Ship, Route and requirement-change
// cards, and a feature's Changes card, read as ONE closed line: what the card was, then "This card is from an earlier
// version of Worca." Nothing to press, no link, no fetch. A plain run's Changes card keeps its buttons.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildClosedCard, registerChatActionCards } from '../ui/public/chat/action-cards.mjs';
import { chatCardBuilder, _resetChatExtensions } from '../ui/public/chat/extensions.mjs';
import { oldShaperCard, closedProposal, featureChanges } from '../src/shared/old-shaper-card.mjs';

afterEach(() => _resetChatExtensions());

const TAIL = 'This card is from an earlier version of Worca.';

function ctxOf() {
  const doc = new JSDOM('<!doctype html><body></body>').window.document;
  const calls = [];
  const ctx = {
    doc,
    postCard: async (...a) => { calls.push(['postCard', ...a]); return {}; },
    fetch: async (...a) => { calls.push(['fetch', ...a]); return { ok: true, json: async () => ({}) }; },
  };
  return { ctx, calls };
}

const block = (type, card, state = 'proposed') => ({ kind: 'card', id: 'card_0000c105', state, card: { type, ...card } });

test('a ship card with featureTitle "Invites" draws "Invites · This card is from an earlier version of Worca."', () => {
  const { ctx } = ctxOf();
  const { el } = buildClosedCard(block('ship', { featureTitle: 'Invites', featureId: 3 }), ctx);
  assert.equal(el.className, 'ask-notice');
  assert.equal(el.dataset.closedCard, 'ship');
  assert.equal(el.textContent, `Invites · ${TAIL}`);
});

test('the summary is the title, else the feature title, else the text, trimmed', () => {
  const { ctx } = ctxOf();
  assert.equal(buildClosedCard(block('route', { title: ' Route it ', featureTitle: 'F', text: 'T' }), ctx).el.textContent, `Route it · ${TAIL}`);
  assert.equal(buildClosedCard(block('route', { featureTitle: 'F', text: 'T' }), ctx).el.textContent, `F · ${TAIL}`);
  assert.equal(buildClosedCard(block('req-change', { text: '  Add SSO  ' }), ctx).el.textContent, `Add SSO · ${TAIL}`);
});

test('a text of 120 characters is cut at 80 with "…"', () => {
  const { ctx } = ctxOf();
  const text = 'a'.repeat(120);
  const { el } = buildClosedCard(block('req-change', { text }), ctx);
  const summary = el.textContent.slice(0, -` · ${TAIL}`.length);
  assert.equal(summary.length, 80);
  assert.equal(summary, `${'a'.repeat(79)}…`);
  const whole = 'b'.repeat(80);
  assert.equal(buildClosedCard(block('req-change', { text: whole }), ctx).el.textContent, `${whole} · ${TAIL}`, '80 is kept whole');
});

test('a card with no text draws the sentence alone', () => {
  const { ctx } = ctxOf();
  assert.equal(buildClosedCard(block('ship', {}), ctx).el.textContent, TAIL);
  assert.equal(buildClosedCard(block('route', { title: '   ' }), ctx).el.textContent, TAIL);
  assert.equal(buildClosedCard({ kind: 'card', id: 'card_0000c106', state: 'proposed' }, ctx).el.textContent, TAIL, 'no card at all');
});

test('registered: ship, route and req-change draw the closed line', () => {
  registerChatActionCards();
  for (const type of ['ship', 'route', 'req-change']) {
    const { ctx, calls } = ctxOf();
    const { el } = chatCardBuilder(type)(block(type, { title: 'Old' }), ctx);
    assert.equal(el.dataset.closedCard, type, type);
    assert.equal(el.textContent, `Old · ${TAIL}`, type);
    assert.deepEqual(calls, [], `${type}: no fetch, no post`);
  }
});

test('a changes card with a featureId draws the line; one of a plain run draws its button', () => {
  registerChatActionCards();
  const build = chatCardBuilder('changes');
  const plainLanding = { kind: 'round', title: 'Changes to Fix login', start: 'Start round 2', target: { sourceBranch: 'fix/login' } };
  const { ctx } = ctxOf();
  const feature = build(block('changes', { featureId: 7, featureTitle: 'Invites', text: 'make it blue', landing: plainLanding }), ctx).el;
  assert.equal(feature.dataset.closedCard, 'changes');
  assert.equal(feature.textContent, `Invites · ${TAIL}`);
  for (const kind of ['next-plan', 'extra-run']) {
    const el = build(block('changes', { text: 'make it blue', landing: { kind, title: 'Changes to Run 2', start: 'Add' } }), ctx).el;
    assert.equal(el.dataset.closedCard, 'changes', kind);
    assert.equal(el.textContent, `make it blue · ${TAIL}`, kind);
  }
  const plain = build(block('changes', { text: 'make it blue', landing: plainLanding }), ctx).el;
  assert.equal(plain.dataset.closedCard, undefined);
  assert.equal(plain.dataset.changesCard, 'proposed');
  assert.ok([...plain.querySelectorAll('button')].some((b) => b.textContent === 'Start round 2'), 'a plain run keeps its Start');
});

test('one answer for "an old Shaper card": a typeless proposal with shape or nudge, or a Changes card that lands in a feature', () => {
  const b = (card) => ({ kind: 'card', id: 'card_0000c107', state: 'proposed', card });
  for (const card of [{ shape: {} }, { nudge: {} }, { shape: { perspectives: [] }, title: 'x' }]) {
    assert.equal(closedProposal(card), true, JSON.stringify(card));
    assert.equal(oldShaperCard(b(card)), true, JSON.stringify(card));
  }
  for (const card of [{ type: 'changes', featureId: 0 }, { type: 'changes', landing: { kind: 'next-plan' } }, { type: 'changes', landing: { kind: 'extra-run' } }]) {
    assert.equal(featureChanges(card), true, JSON.stringify(card));
    assert.equal(oldShaperCard(b(card)), true, JSON.stringify(card));
  }
  for (const card of [{}, { title: 'Plain', shape: null, nudge: null }, { type: 'metrics', shape: {} }, { type: 'changes', landing: { kind: 'round' } },
    { type: 'changes', landing: { kind: 'follow-up' } }, { type: 'changes' }]) {
    assert.equal(oldShaperCard(b(card)), false, JSON.stringify(card));
  }
  assert.equal(oldShaperCard(null), false);
  assert.equal(oldShaperCard({ kind: 'card', id: 'x' }), false);
});

test('no closed line holds a button or a link', () => {
  registerChatActionCards();
  const { ctx } = ctxOf();
  const els = [
    ...['ship', 'route', 'req-change'].map((t) => chatCardBuilder(t)(block(t, { title: 'Old', featureId: 2 }), ctx).el),
    chatCardBuilder('changes')(block('changes', { featureId: 2, text: 'x', landing: { kind: 'round', title: 't', start: 's', target: {} } }), ctx).el,
  ];
  for (const el of els) {
    assert.equal(el.querySelector('button, a, [tabindex]'), null, el.dataset.closedCard);
    assert.equal(el.children.length, 0, 'text only');
  }
});
