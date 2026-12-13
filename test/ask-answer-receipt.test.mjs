// test/ask-answer-receipt.test.mjs — the receipt a question card leaves once answered (ui/public/ask/answer-receipt.mjs,
// moved out of ui/public/shape/step-receipt.mjs, plan 08 slice 08-2): the plain gate / recovery / agreement words and the
// one per-tab note store. Cases cut from test/ui-shape-step-receipt.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptText, noteAnswer, forgetAnswer, namedAnswer, AGREEMENT_RECEIPT } from '../ui/public/ask/answer-receipt.mjs';

const GATE = { id: 'g1', kind: 'gate', issues: [] };
const RECOVERY = { id: 'r1', kind: 'recovery', recovery: { cls: 'auth', options: [{ id: 'retry' }, { id: 'pause' }] } };
const ATTACHED = { id: 'plan-attached-agreement', kind: 'plan', plan: { attached: { features: [{ seq: 1, title: 'Export' }] }, revisable: false } };

const ROWS = [
  ['gate, another', GATE, { decision: 'another' }, {}, 'Another cycle started'],
  ['gate, continue', GATE, { decision: 'continue' }, {}, 'Accepted as is'],
  ['recovery, retry', RECOVERY, { decision: 'retry' }, {}, 'Retried'],
  ['recovery, pause', RECOVERY, { decision: 'pause' }, {}, 'Paused'],
  ['recovery, abort', RECOVERY, { decision: 'abort' }, {}, 'Aborted'],
  ['attached requirements, approve', ATTACHED, { decision: 'approve', agreedSeqs: [1] }, {}, 'Requirements agreed'],
  ['attached requirements, stop', ATTACHED, { decision: 'stop' }, {}, 'Stopped at the requirements'],
];

for (const [name, pq, payload, , want] of ROWS) {
  test(`receiptText: ${name} → ${want}`, () => {
    assert.equal(receiptText(pq, payload), want);
  });
}

test('receiptText: nothing for another kind, a plain plan, an attached ask\'s other decision or no question', () => {
  assert.equal(receiptText({ id: 'c1', kind: 'questions', questions: [] }, { answers: [] }), null);
  assert.equal(receiptText({ id: 'p1', kind: 'plan', plan: { round: 1 } }, { decision: 'approve' }), null);
  assert.equal(receiptText(ATTACHED, { decision: 'retry' }), null);
  assert.equal(receiptText(null, { decision: 'approve' }), null);
  assert.equal(AGREEMENT_RECEIPT, 'Requirements agreed');
});

test('noteAnswer uses words when given, receiptText when not, and one store serves both paths', () => {
  noteAnswer('run-w', GATE, { decision: 'another' });
  assert.deepEqual(namedAnswer('run-w', 'g1'), { text: 'Another cycle started', answers: [] });
  noteAnswer('run-w', GATE, { decision: 'another' }, { words: () => 'Run 3: another cycle' });
  assert.equal(namedAnswer('run-w', 'g1').text, 'Run 3: another cycle');
  noteAnswer('run-w', GATE, { decision: 'continue' }, { words: () => null });
  assert.equal(namedAnswer('run-w', 'g1').text, 'Accepted as is', 'words that name nothing fall back to the plain words');
  noteAnswer('run-w', RECOVERY, { decision: 'retry' });
  assert.equal(namedAnswer('run-w', 'r1').text, 'Retried');
  forgetAnswer('run-w', 'r1');
  assert.equal(namedAnswer('run-w', 'r1'), null);
  forgetAnswer('run-w', 'g1');
});

test('a note on run A\'s question never names run B\'s question with the same id (engine ids repeat across runs)', () => {
  noteAnswer('run-a', { ...GATE, id: 'gate-review-1' }, { decision: 'another' });
  assert.equal(namedAnswer('run-b', 'gate-review-1'), null);
  assert.equal(namedAnswer('run-a', 'gate-review-1').text, 'Another cycle started');
  forgetAnswer('run-b', 'gate-review-1');
  assert.equal(namedAnswer('run-a', 'gate-review-1').text, 'Another cycle started', 'forgetting run B leaves run A');
  forgetAnswer('run-a', 'gate-review-1');
});

test('the 201st note evicts the first', () => {
  for (let i = 0; i < 201; i++) noteAnswer('run-a', { ...GATE, id: `n${i}` }, { decision: 'continue' });
  assert.equal(namedAnswer('run-a', 'n0'), null);
  assert.equal(namedAnswer('run-a', 'n1').text, 'Accepted as is');
  assert.equal(namedAnswer('run-a', 'n200').text, 'Accepted as is');
  for (let i = 0; i < 201; i++) forgetAnswer('run-a', `n${i}`);
});
