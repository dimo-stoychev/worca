// test/night-decider-plan.test.mjs — Away mode's rule for plan asks. Since 08-11 no run is a Shaper run: the one rule is
// the classic one (a clean plan is approved; anything else waits for a person), whatever the env says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideAsk } from '../src/core/night/decider.mjs';
import { planRule } from '../src/core/night/strategies.mjs';
import { NIGHT_DEFAULTS, NIGHT_KINDS } from '../src/core/night/config.mjs';

const PASS = { ok: true, passed: 8, total: 8, items: [] };
const FAIL = { ok: false, passed: 3, total: 8, items: [] };
const plan = (fields = {}) => ({ kind: 'plan', id: 'plan-n_refine-1', plan: { file: 'plan.md', round: 1, check: PASS, ...fields } });

// Only a clean plan is answered.
const WAITS = [
  ['no plan on the ask', { kind: 'plan', id: 'x' }],
  ['a Requirements hold', { kind: 'plan', id: 'x', plan: { criteria: { ok: true, passed: 8, total: 8 }, decisions: [] } }],
  ['a Requirements hold whose check failed', { kind: 'plan', id: 'x', plan: { criteria: FAIL, decisions: [], revisable: true } }],
  ['a Requirements hold whose files could not be read', { kind: 'plan', id: 'x', plan: { error: 'unreadable' } }],
  ['a failed shape check', plan({ check: FAIL, revisable: true })],
  ['a shape check that errored (null)', plan({ check: null })],
  ['outline-change.md', plan({ outlineChange: 'Slice 1 did not add the tags table.' })],
  ['chat notes', plan({ notes: [{ kind: 'plan', text: 'use a log scale' }] })],
  ['uncovered requirements', plan({ coverage: { ok: false, passed: 7, total: 8, items: [] } })],
  ['attached requirements agreement', plan({ attached: { features: [{ seq: 1, id: 'f1', title: 'Feature' }] } })],
];

for (const [name, q] of WAITS) {
  test(`waits for a person: ${name}, shaped env or not`, async () => {
    assert.equal(planRule(q), null);
    assert.equal(planRule(q, { shaped: false }), null);
    assert.equal(planRule(q, { shaped: true }), null);
    assert.equal(await decideAsk(q, { config: NIGHT_DEFAULTS }), null);
    assert.equal(await decideAsk(q, { config: NIGHT_DEFAULTS, shaped: true }), null);
  });
}

test('a clean plan is approved by rule: no analysis, no flag', async () => {
  let analyzed = 0;
  const q = plan();
  const out = await decideAsk(q, { config: NIGHT_DEFAULTS, analyze: async () => { analyzed += 1; return {}; } });
  assert.equal(analyzed, 0);
  assert.deepEqual(out, {
    payload: { decision: 'approve' },
    record: { choice: 'approve', strategy: 'rule', confidence: null, flagged: false, rationale: "the plan's shape check passed",
      reversible: false, meta: { ask: 'plan' } },
  });
});

test('covered requirements and empty notes do not stop a clean plan', () => {
  const out = planRule(plan({ coverage: { ok: true, passed: 8, total: 8, items: [] }, notes: [] }));
  assert.deepEqual(out.payload, { decision: 'approve' });
  assert.equal(out.flagged, false);
});

test('open reviewer conflicts: still approved, flagged, and the reason counts them', () => {
  const two = planRule(plan({ openConflicts: 2 }));
  assert.deepEqual(two.payload, { decision: 'approve' });
  assert.equal(two.flagged, true);
  assert.equal(two.reason, "the plan's shape check passed; 2 reviewer conflicts left undecided");
  assert.match(planRule(plan({ openConflicts: 1 })).reason, /; 1 reviewer conflict left undecided$/);
});

test('plan is not in NIGHT_KINDS, so it has no "Always wait for me on…" tick', () => {
  assert.equal(NIGHT_KINDS.includes('plan'), false);
});
