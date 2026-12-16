// test/requirements-attach-attached-body.test.mjs — the run page's attached-requirements card
// (ui/public/requirements-attach/agreement-card.mjs; its Shaper twins in ui/public/shape/ left in plan 08, 08-12a): the
// card, its head words, and one Agree that sends `agreedSeqs` for the features still pending.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderAgreementBody as renderAttachedBody, renderAgreementAsk, AGREEMENT_TITLE, AGREEMENT_CHIP } from '../ui/public/requirements-attach/agreement-card.mjs';

const doc = new JSDOM('<!doctype html><body></body>').window.document;
const FEATURES = [
  { seq: 1, id: 'f-1', title: 'Export runs as CSV', criteriaCount: 3, markdown: '# a', agreed: true },
  { seq: 2, id: 'f-2', title: 'Share a run by link', criteriaCount: 2, markdown: '# b', agreed: false },
  { seq: 3, id: 'f-3', title: 'Dark theme', criteriaCount: 4, markdown: '# c', agreed: false },
];
const plan = (features = FEATURES) => ({ attached: { features } });

test('the attached ask\'s head reads the same words as before', () => {
  assert.equal(AGREEMENT_CHIP, 'Requirements');
  assert.equal(AGREEMENT_TITLE, 'Your turn: agree the requirements');
});

test('renderAttachedBody lists every feature and marks the agreed ones', () => {
  const body = renderAttachedBody(doc, plan(), { onAnswer: () => {} });
  const rows = [...body.querySelectorAll('.attached-feature')];
  assert.equal(rows.length, 3);
  assert.match(rows[0].textContent, /Export runs as CSV/);
  assert.match(rows[0].textContent, /Agreed/);
  assert.doesNotMatch(rows[1].textContent, /Agreed/);
  assert.doesNotMatch(rows[2].textContent, /Agreed/);
  assert.match(rows[2].textContent, /4 requirements/);
});

test('one Agree sends the pending seqs', () => {
  const sent = [];
  const body = renderAttachedBody(doc, plan(), { onAnswer: (p) => sent.push(p) });
  const agree = body.querySelectorAll('button.attached-agree');
  assert.equal(agree.length, 1);
  agree[0].click();
  assert.deepEqual(sent, [{ decision: 'approve', agreedSeqs: [2, 3] }]);
});

test('with everything agreed the action still answers, with no pending seqs to add', () => {
  const sent = [];
  const body = renderAttachedBody(doc, plan(FEATURES.map((f) => ({ ...f, agreed: true }))), { onAnswer: (p) => sent.push(p) });
  body.querySelector('button.attached-agree').click();
  assert.equal(sent[0].decision, 'approve');
  assert.deepEqual(sent[0].agreedSeqs, [1, 2, 3]);
});

test('a malformed attached payload renders an empty list without throwing', () => {
  const body = renderAttachedBody(doc, { attached: {} }, { onAnswer: () => {} });
  assert.equal(body.querySelectorAll('.attached-feature').length, 0);
});

test('renderAgreementAsk draws the attached card with the head and one Agree that posts through deps.submit', async () => {
  const panel = doc.createElement('div');
  doc.body.appendChild(panel);
  const calls = [];
  const deps = { doc, title: AGREEMENT_TITLE, chip: AGREEMENT_CHIP, submit: async (p) => { calls.push(p); return true; } };
  renderAgreementAsk(panel, { id: 'q1', kind: 'plan', plan: plan() }, deps);
  assert.ok(panel.querySelector('.ask-mcard-head'));
  assert.equal(panel.querySelectorAll('.attached-feature').length, 3);
  panel.querySelector('button.attached-agree').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, [{ decision: 'approve', agreedSeqs: [2, 3] }]);
});
