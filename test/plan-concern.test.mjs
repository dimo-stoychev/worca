// test/plan-concern.test.mjs — the role reviewer's requirement-concerns block (src/shared/review/plan-concern.mjs). The
// implementer's plan concern and its feedback sections left with the old Shaper (plan 08, 08-12a).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planConcern from '../src/shared/review/plan-concern.mjs';

const { requirementConcernBlock } = planConcern;

test('requirementConcernBlock names the agreed ids and the requirement field; empty without ids', () => {
  assert.equal(requirementConcernBlock([]), '');
  const b = requirementConcernBlock(['R-po-1', 'R-sec-2']);
  assert.match(b, /^## Requirement concerns\n/);
  assert.match(b, /R-po-1, R-sec-2/);
  assert.match(b, /"requirement": "R-po-1"/);
});

test('C4 (D9): requirementConcernBlock(ids) is byte-equal without the option; {proposals:true} asks for "proposed"', () => {
  const plain = requirementConcernBlock(['R-po-1']);
  assert.equal(plain, requirementConcernBlock(['R-po-1'], {}));
  assert.equal(plain, '## Requirement concerns\n\nThese requirements are agreed with the person: R-po-1. Do not ask the plan to change, narrow or drop '
    + 'one of them. If you think an agreed requirement itself is wrong or cannot be met, raise that finding with a '
    + '`"requirement": "R-po-1"` field naming the id it concerns. Such a finding goes to the person as a question at '
    + 'the plan approval and does not send the plan back. Use the field only for the requirement itself, never for how '
    + 'the plan covers it.\n\n');
  assert.doesNotMatch(plain, /"proposed"/);
  const withP = requirementConcernBlock(['R-po-1'], { proposals: true });
  assert.ok(withP.startsWith(plain.trimEnd()));
  assert.match(withP, /"proposed"/);
  assert.match(withP, /300 characters/);
});

test('the file keeps only requirementConcernBlock (08-12a); the block keeps its words (D12)', () => {
  assert.deepEqual(Object.keys(planConcern), ['requirementConcernBlock']);
  assert.match(requirementConcernBlock(['R-po-1']), /^## Requirement concerns\n\nThese requirements are agreed/);
});
