// test/review-role-review-cuts.test.mjs — plan 08 (08-1, C2): the three cuts in src/shared/review/role-review.mjs,
// which change no output. The stubs at the old paths left with the old Shaper (08-12a).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleSummaries, liveRoleRows, fixingFacts, REQUIREMENTS_ROLE_CHECKLIST } from '../src/shared/review/role-review.mjs';
import { planVersionOf } from '../src/shared/plan-version.mjs';

const open = (severity) => ({ id: `f-${severity}`, severity, status: 'open', title: 't' });
const role = (key, label, findings = []) => ({ key, label, findings, checklist: [] });

test('labels replaces criteria', () => {
  const roles = [role('correctness', 'Correctness'), role('requirements', 'Requirements', [open('major')])];
  const reviews = { rounds: [{ pass: 1, round: 1, roles }] };
  const stored = JSON.stringify(reviews);
  assert.deepEqual(roleSummaries(reviews, { labels: { requirements: 'Story criteria' } }).map((r) => [r.key, r.label, r.text]),
    [['correctness', 'Correctness', 'Correctness · no findings'], ['requirements', 'Story criteria', 'Story criteria · 1 open']]);
  assert.deepEqual(roleSummaries(reviews).map((r) => r.label), ['Correctness', 'Requirements']);
  assert.deepEqual(roleSummaries(reviews, { labels: {} }).map((r) => r.label), ['Correctness', 'Requirements']);
  assert.equal(JSON.stringify(reviews), stored, 'the stored labels are untouched');
  // Only the labels' own keys count: `constructor` is a valid role key.
  const ctor = { rounds: [{ pass: 1, round: 1, roles: [role('constructor', 'Builder')] }] };
  assert.equal(roleSummaries(ctor, { labels: {} })[0].label, 'Builder');
  assert.equal(roleSummaries(ctor, { labels: { constructor: 'Maker' } })[0].label, 'Maker');
  const landed = { status: 'running', progressFacts: { roleReview: { nodeId: 'n_checks', round: 1 } },
    roleReviews: { rounds: [{ pass: 1, round: 1, node: 'n_checks', target: 'diff', roles }] }, active: [], steps: [] };
  assert.deepEqual(liveRoleRows(landed, { stage: 'review', labels: { requirements: 'Story criteria' } }).rows.map((x) => x.label),
    ['Correctness', 'Story criteria']);
  assert.deepEqual(liveRoleRows(landed, { stage: 'review' }).rows.map((x) => x.label), ['Correctness', 'Requirements']);
});

test('the fix sentence is written in place', () => {
  const fixing = (roles) => ({ status: 'running', progressFacts: { roleReview: { nodeId: 'n_checks', round: 1 } },
    roleReviews: { rounds: [{ pass: 1, round: 1, node: 'n_checks', target: 'diff', roles }] },
    active: [{ nodeId: 'n_fix', executionId: 'n_fix:1' }], steps: [] });
  const cases = [
    [[role('security', 'Security', [open('major')]), role('ux', 'UX')], 'Fixing 1 finding from Security'],
    [[role('correctness', 'Correctness', [open('major')]), role('security', 'Security', [open('critical')])],
      'Fixing 2 findings from Correctness and Security'],
    [[role('correctness', 'Correctness', [open('major')]), role('security', 'Security', [open('critical')]),
      role('ux', 'UX', [open('major'), { ...open('minor'), id: 'f-x' }])], 'Fixing 3 findings from Correctness, Security and UX'],
  ];
  for (const [roles, sentence] of cases) {
    const run = fixing(roles);
    const fix = fixingFacts(run, { stage: 'review' });
    assert.equal(fix.count, Number(sentence.match(/Fixing (\d+)/)[1]));
    assert.deepEqual(liveRoleRows(run, { stage: 'review' }), { rows: [], refine: sentence });
    assert.equal(liveRoleRows(run, { stage: 'plan' }).refine, sentence, 'the plan stage writes the same sentence');
  }
});

test('the moved requirements provider has no roundPlan', () => {
  assert.equal(Object.hasOwn(REQUIREMENTS_ROLE_CHECKLIST, 'roundPlan'), false);
  assert.equal(typeof REQUIREMENTS_ROLE_CHECKLIST.brief, 'function');
});

// Moved from the old Shaper's shape-run-facts.test.mjs (plan 08, 08-12a): the plan version a plan path names.
test('planVersionOf: -vN.md gives N, anything else 1', () => {
  assert.equal(planVersionOf('plans/x-v2.md'), 2);
  assert.equal(planVersionOf('x-v12.md'), 12);
  assert.equal(planVersionOf('plans/x.md'), 1);
  assert.equal(planVersionOf(''), 1);
  assert.equal(planVersionOf(null), 1);
});
