// test/computer-use-session-state.test.mjs — the computer-use session state machine and the Needs you rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CU_SESSION_STATES, PHASE_TO_STATE, CU_TRANSITIONS, nextSessionState, cuNeedsPerson, CU_EVENTS } from '../src/shared/computer-use/control.mjs';
import { RUNTIME_PHASES } from '../src/shared/computer-use/protocol.mjs';
import { runModel } from '../src/shared/run-model.mjs';

const INPUT_TO = (to) => ({
  starting: { phase: 'starting' }, running: { phase: 'running' }, review: { reviewOpened: true },
  'taken-over': { takeover: true }, stopping: { stopSent: true }, ended: { ended: true, endStatus: 'done' },
}[to]);

test('every pair in CU_TRANSITIONS is accepted and every other pair is an error', () => {
  for (const from of CU_SESSION_STATES) {
    for (const to of CU_SESSION_STATES) {
      if (to === 'preflight' || to === from) continue;
      const r = nextSessionState(from, INPUT_TO(to));
      if (CU_TRANSITIONS[from].includes(to)) assert.deepEqual(r, { state: to, changed: true }, `${from} → ${to}`);
      else assert.equal(r.error, `cu: ${from} → ${to} is not allowed`);
    }
  }
});

test('reviewClosed returns a review to running; nothing leaves ended', () => {
  assert.deepEqual(nextSessionState('review', { reviewClosed: true }), { state: 'running', changed: true });
  assert.deepEqual(CU_TRANSITIONS.ended, []);
  for (const to of CU_SESSION_STATES) assert.ok(!CU_TRANSITIONS.ended.includes(to));
  assert.ok(nextSessionState('ended', { phase: 'running' }).error);
});

test('a repeated phase is not a change; bad input never throws', () => {
  assert.deepEqual(nextSessionState('running', { phase: 'running' }), { state: 'running', changed: false });
  assert.ok(nextSessionState('running', { phase: 'bogus' }).error);
  assert.ok(nextSessionState('running', null).error);
  assert.ok(nextSessionState('nope', { phase: 'running' }).error);
  assert.ok(nextSessionState('running', { ended: true, endStatus: 'bogus' }).error);
});

test('PHASE_TO_STATE covers every runtime phase and is frozen', () => {
  for (const p of RUNTIME_PHASES) assert.ok(CU_SESSION_STATES.includes(PHASE_TO_STATE[p]), p);
  assert.ok(Object.isFrozen(PHASE_TO_STATE) && Object.isFrozen(CU_TRANSITIONS));
  assert.ok(CU_EVENTS.includes('review-resolved'));
});

test('cuNeedsPerson names review and taken-over, else null', () => {
  assert.equal(cuNeedsPerson({ state: 'review' }), 'review');
  assert.equal(cuNeedsPerson({ state: 'taken-over' }), 'taken-over');
  assert.equal(cuNeedsPerson({ state: 'running' }), null);
  assert.equal(cuNeedsPerson({ state: 'ended' }), null);
  assert.equal(cuNeedsPerson(null), null);
});

test('stateOf: a run whose session waits on a person is needs-you', () => {
  const base = { status: 'running', steps: [], active: [], endReached: false, tokens: {}, progressFacts: { tasks: {}, reviews: {} }, pendingQuestion: null };
  const opts = { now: Date.parse('2026-10-18T12:00:00Z'), timeZone: 'UTC' };
  const review = { state: 'review', review: { reviewId: 'r1' } };
  assert.equal(runModel({ ...base, computerUse: review }, opts).state, 'needs-you');
  assert.equal(runModel({ ...base, computerUse: { state: 'taken-over' } }, opts).state, 'needs-you');
  assert.notEqual(runModel({ ...base, computerUse: { state: 'running' } }, opts).state, 'needs-you');
  assert.notEqual(runModel({ ...base, status: 'done', computerUse: review }, opts).state, 'needs-you');
});
