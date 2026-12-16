// test/ui-chat-changes-card.test.mjs — the Changes card of a plain run (plan 08, C5): title, primary label, verb
// posted, the applied line and a refused start. The plain cases of ui-shape-changes-card moved here (08-3, Δ4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderChangesCard, buildChangesChatCard } from '../ui/public/chat/changes-card.mjs';
import { runChangesCard } from '../src/core/run-changes.mjs';

const RUN = { pipelineId: 'aaaa0002', title: 'Add a chart', label: 'Run 2', projectDir: '/p', finished: true,
  branch: { source: 'dev', feature: 'worca/charts-2' }, pr: { number: 41, url: 'https://x/pull/41', state: 'OPEN' }, rounds: 1 };
const ROWS = [
  ['round', RUN, 'Changes to Run 2 · same branch, same PR', 'Start round 2', 'Branch worca/charts-2 · PR #41'],
];

for (const [kind, run, title, start, where] of ROWS) {
  test(`${kind}: "${title}" with primary "${start}"; Start posts {verb:'start'}`, async () => {
    const d = new JSDOM('<!doctype html><body></body>').window.document; const posted = [];
    const card = runChangesCard({ text: 'make it blue', run });
    const el = renderChangesCard(d, { state: 'proposed', card }, { onStart: async () => posted.push('start'), onNotNow: async () => posted.push('not-now') });
    assert.equal(el.dataset.landing, kind);
    assert.equal(el.querySelector('.ask-mcard-title').textContent, title);
    assert.equal(el.querySelector('.btn-primary').textContent, start);
    assert.equal(el.querySelector('.ask-changescard-where')?.textContent ?? null, where);
    el.querySelector('.btn-primary').click(); await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(posted, ['start']);
  });
}

test('applied round names the PR to update; a 409 shows the error and unlocks', async () => {
  const d = new JSDOM('<!doctype html><body></body>').window.document;
  const card = runChangesCard({ text: 'make it blue', run: RUN });
  const done = renderChangesCard(d, { state: 'applied', card: { ...card, result: { round: 2, pr: 41 } } }, { onStart: async () => {}, onNotNow: async () => {} });
  assert.equal(done.querySelector('.ask-changescard-done').textContent, 'Round 2 started · push it to update PR #41');
  const el = renderChangesCard(d, { state: 'proposed', card }, { onStart: async () => { throw { body: { error: 'branch in use' } }; }, onNotNow: async () => {} });
  el.querySelector('.btn-primary').click(); await new Promise((r) => setTimeout(r, 0));
  assert.equal(el.querySelector('.ask-card-err').textContent, 'branch in use');
  assert.equal(el.querySelector('.btn-primary').disabled, false);
});

// ── Added in 08-3 (C5, Δ2): the chat builder takes the "first" line's wording as an option ─────────────────────────
const drain = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const plain = (card) => renderChangesCard(new JSDOM('<!doctype html><body></body>').window.document, { state: 'proposed', card },
  { onStart: async () => {}, onNotNow: async () => {} }).outerHTML;
const build = (card, opts) => {
  const d = new JSDOM('<!doctype html><body></body>').window.document;
  const posted = [];
  const { el } = buildChangesChatCard({ kind: 'card', id: 'card_ch1', state: 'proposed', card },
    { doc: d, fetch: () => { throw new Error('no fetch'); }, postCard: async (_b, body) => { posted.push(body); return {}; } }, opts);
  d.body.appendChild(el);
  return { el, posted };
};
const FIRST = { ...runChangesCard({ text: 'make it blue', run: RUN }), requirementsFirst: { count: 2, block: '## Agreed requirements' } };

test('buildChangesChatCard with no criteriaOn draws today\'s plain card', async () => {
  const card = runChangesCard({ text: 'make it blue', run: RUN });
  const { el, posted } = build(card);
  assert.equal(el.outerHTML, plain(card));
  el.querySelector('.btn-primary').click(); await drain();
  assert.deepEqual(posted, [{ verb: 'start' }]);
  const first = build(FIRST);
  assert.equal(first.el.querySelector('.ask-changescard-first').textContent, 'Requirements first: the 2 agreed requirements are updated before the plan.',
    'no criteriaOn: the line is drawn at once');
  assert.equal(first.el.outerHTML, plain(FIRST));
});

test('buildChangesChatCard with a criteriaOn inserts the line once, in its final words, at its place', async () => {
  for (const [on, words] of [[true, 'Criteria first: the 2 agreed criteria are updated before the plan.'],
    [false, 'Requirements first: the 2 agreed requirements are updated before the plan.']]) {
    const asked = [];
    const { el } = build(FIRST, { criteriaOn: async (card) => { asked.push(card.landing.kind); return on; } });
    assert.equal(el.querySelector('.ask-changescard-first'), null, 'no line before it resolves');
    await drain();
    const lines = [...el.querySelectorAll('.ask-changescard-first')];
    assert.deepEqual(lines.map((n) => n.textContent), [words]);
    assert.deepEqual([lines[0].previousElementSibling.className, lines[0].nextElementSibling.className], ['ask-changescard-quote', 'ask-changescard-where']);
    assert.deepEqual(asked, ['round']);
  }
});
