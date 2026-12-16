// test/run-question.test.mjs — a run's question as its own chat card (plan 06, C5): which links get one, the step's
// label, the heading in today's words, the line "You answered", and where an answer leaves the card. Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUN_QUESTION_TYPE, runQuestionsAsCards, runStepLabel, runQuestionHeading, youAnsweredText, questionOutcome,
  ANSWERED_ELSEWHERE, CLOSED_WORDS,
} from '../src/shared/run-question.mjs';

test('the type and the words', () => {
  assert.equal(RUN_QUESTION_TYPE, 'run-question');
  assert.equal(ANSWERED_ELSEWHERE, 'Answered elsewhere');
  assert.deepEqual(CLOSED_WORDS, {
    paused: 'Not answered: the run was paused.', stopped: 'Not answered: the run was stopped.',
    error: 'Not answered: the run failed.', restart: 'Not answered: Worca restarted while the run waited.',
    other: 'Not answered.',
  });
  assert.equal(Object.isFrozen(CLOSED_WORDS), true);
});

test('runQuestionsAsCards: every followed run asks on cards (chat flow D16): card, sequence, track and any other origin', () => {
  for (const origin of ['card', 'sequence', 'track', 'feature', 'fix', 'x', undefined, null]) assert.equal(runQuestionsAsCards({ origin }), true, String(origin));
  assert.equal(runQuestionsAsCards({ origin: 'card', card: { title: 'Plan', brief: 'x' } }), true);
  // 08-6: the old Shaper's card.shape / card.nudge arm is gone; such a card's run asks through cards like any other.
  assert.equal(runQuestionsAsCards({ origin: 'card', card: { shape: { lead: 'you' } } }), true);
  assert.equal(runQuestionsAsCards({ origin: 'card', card: { nudge: { size: 'large' } } }), true);
  assert.equal(runQuestionsAsCards({ origin: 'sequence', card: { shape: true } }), true);
  assert.equal(runQuestionsAsCards({}), true);
  assert.equal(runQuestionsAsCards(), true);
});

test('runStepLabel: the graph node\'s label, then a step cell\'s, then the agent, then nothing', () => {
  const graph = { graph: { nodes: [{ id: 'n_split', label: 'Split' }] }, steps: [{ kind: 'agents', nodes: [{ id: 'n_split', label: 'Cell split' }] }] };
  assert.equal(runStepLabel(graph, 'n_split'), 'Split');
  const cells = { graph: { nodes: [{ id: 'other', label: 'Other' }] }, steps: [{ kind: 'agents', nodes: [{ id: 's0_0', label: 'Plan' }] }] };
  assert.equal(runStepLabel(cells, 's0_0'), 'Plan');
  assert.equal(runStepLabel(cells, 'missing', 'planner'), 'planner');
  assert.equal(runStepLabel(null, 'n_split', 'planner'), 'planner');
  assert.equal(runStepLabel(null, 'n_split'), '');
  assert.equal(runStepLabel({ graph: { nodes: [{ id: 'n', label: '' }] } }, 'n', 'agent'), 'agent');
  assert.equal(runStepLabel(graph, null), '');
});

test('runQuestionHeading in today\'s words', () => {
  assert.equal(runQuestionHeading({ kind: 'clarify', questions: [{ id: 'q' }] }, 'Split'), 'A question from Split');
  assert.equal(runQuestionHeading({ kind: 'questions', questions: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }, 'Split'), '3 questions from Split');
  assert.equal(runQuestionHeading({ kind: 'form', title: 'Billing details' }, 'Split'), 'Billing details');
  assert.equal(runQuestionHeading({ kind: 'form' }, 'Split'), 'Split needs your input');
  assert.equal(runQuestionHeading({ kind: 'form' }, ''), 'Your input is needed');
  assert.equal(runQuestionHeading({ kind: 'workflow' }, 'Split'), 'Review the workflow');
  assert.equal(runQuestionHeading({ kind: 'clarify', questions: [{ id: 'q' }] }, ''), 'A question');
  assert.equal(runQuestionHeading({ kind: 'clarify', questions: [{ id: 'a' }, { id: 'b' }] }), '2 questions');
  assert.equal(runQuestionHeading({ kind: 'gate', issues: [{}, {}] }, 'Review'), '2 questions from Review');
  assert.equal(runQuestionHeading({ kind: 'gate', issues: [] }, 'Review'), 'A question from Review');
  assert.equal(runQuestionHeading({ kind: 'recovery' }, 'Build'), 'A question from Build');
  assert.equal(runQuestionHeading(null, 'Build'), 'A question from Build');
});

test('youAnsweredText: the page\'s two lines', () => {
  const one = { kind: 'clarify', questions: [{ id: 'q', question: 'Write these four plans?' }] };
  assert.equal(youAnsweredText(one, { answers: [{ id: 'q', question: 'Write these four plans?', choice: 'Yes, all four' }] }, 'Split'),
    'Write these four plans? Yes, all four');
  assert.equal(youAnsweredText({ kind: 'questions', questions: [{ id: 'i' }] },
    { answers: [{ id: 'i', question: 'How long is an invite good for?', choice: '1 day, only the sender can resend' }] }, 'Split'),
  'How long is an invite good for? 1 day, only the sender can resend');
  // An answer that names no question text takes the question's own.
  assert.equal(youAnsweredText(one, { answers: [{ id: 'q', choice: 'Yes' }] }, 'Split'), 'Write these four plans? Yes');
  const two = { kind: 'questions', questions: [{ id: 'a' }, { id: 'b' }] };
  assert.equal(youAnsweredText(two, { answers: [{ id: 'a', question: 'Which?', choice: 'A' }, { id: 'b', question: 'When?', choice: '' }, { id: 'c', question: 'Why?', choice: 'C' }] }, 'Split'),
    'Which? A · Why? C');
  assert.equal(youAnsweredText(one, { answers: [{ id: 'q', question: 'Write these four plans?', choice: '' }] }, 'Split'), 'A question from Split: sent without answers');
  assert.equal(youAnsweredText(one, {}, 'Split'), 'A question from Split: sent without answers');
  assert.equal(youAnsweredText({ kind: 'gate', issues: [] }, { decision: 'approve' }, 'Review'), 'A question from Review · Approved');
  const words = { reject: 'Rejected', decline: 'Declined', revise: 'Changes asked', retry: 'Retry', skip: 'Skipped', stop: 'Stopped', other: 'other' };
  for (const [decision, word] of Object.entries(words)) {
    assert.equal(youAnsweredText({ kind: 'recovery' }, { decision }, 'Build'), `A question from Build · ${word}`, decision);
  }
  assert.equal(youAnsweredText({ kind: 'form', title: 'Billing details' }, { values: {} }, 'Split'), 'Billing details · sent');
  assert.equal(youAnsweredText({ kind: 'form' }, { values: {} }, 'Split'), 'Split needs your input · sent');
  assert.equal(youAnsweredText({ kind: 'workflow' }, { approved: true }, 'Split'), 'Review the workflow · answered');
  // 600 characters clip to 400 ending "…"; a question clips to 200 and a choice to 120.
  const long = { kind: 'questions', questions: [] };
  const out = youAnsweredText(long, { answers: [1, 2, 3].map((i) => ({ id: `q${i}`, question: `${i}`.repeat(250), choice: 'c'.repeat(150) })) }, 'Split');
  assert.equal(out.length, 400);
  assert.equal(out.endsWith('…'), true);
  const first = youAnsweredText(long, { answers: [{ id: 'q', question: 'q'.repeat(250), choice: 'c'.repeat(150) }] }, 'Split');
  const [q, c] = first.split(' ');
  assert.equal(q.length, 200);
  assert.equal(q.endsWith('…'), true);
  assert.equal(c.length, 120);
  assert.equal(c.endsWith('…'), true);
});

test('questionOutcome: answered and mine is you; answered and not mine, night-mode and network-back are elsewhere; paused, stopped and error close with their reason; done closes as other', () => {
  assert.deepEqual(questionOutcome('answered', { mine: true }), { state: 'answered', by: 'you' });
  assert.deepEqual(questionOutcome('answered', { mine: false }), { state: 'answered', by: 'elsewhere' });
  assert.deepEqual(questionOutcome('night-mode', { mine: true }), { state: 'answered', by: 'elsewhere' });
  assert.deepEqual(questionOutcome('network-back', { mine: true }), { state: 'answered', by: 'elsewhere' });
  for (const reason of ['paused', 'stopped', 'error']) assert.deepEqual(questionOutcome(reason, { mine: true }), { state: 'closed', reason });
  assert.deepEqual(questionOutcome('done', { mine: true }), { state: 'closed', reason: 'other' });
  assert.deepEqual(questionOutcome('resolved', {}), { state: 'closed', reason: 'other' });
  assert.deepEqual(questionOutcome(undefined), { state: 'closed', reason: 'other' });
});
