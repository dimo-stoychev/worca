// test/review-coverage.test.mjs — the deterministic criteria list (src/shared/review/coverage.mjs); the criteria
// check and plan coverage left with the old Shaper (plan 08, 08-12a). Pure: no model, no IO.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criteriaList, criterionIds } from '../src/shared/review/coverage.mjs';

const REQS = [
  '# Requirements',
  '',
  '- **R-po-1** A person can export their own runs',
  '- [ ] R-sec-2 Only project members can export',
  '- **R-ops-1** The export rolls back with the flag',
  '',
  '```',
  '- **R-arch-9** fenced, not a criterion',
  '```',
  '- **R-po-1** a duplicate keeps the first text',
  '- **R-bad-0** a zero is not an id',
].join('\n');

test('criteriaList: both line forms, in source order; fenced ids and bad ids ignored; the first duplicate wins', () => {
  assert.deepEqual(criteriaList(REQS), [
    { id: 'R-po-1', text: 'A person can export their own runs' },
    { id: 'R-sec-2', text: 'Only project members can export' },
    { id: 'R-ops-1', text: 'The export rolls back with the flag' },
  ]);
  assert.deepEqual(criterionIds(REQS), ['R-po-1', 'R-sec-2', 'R-ops-1']);
  assert.deepEqual(criteriaList(''), []);
});

const PLAN = [
  '# Plan',
  '',
  '## 2. Decisions',
  '',
  '| D1 | export R-arch-1 boundary | x |',
  '',
  '### Checklist',
  '- [ ] R-qa-1 only in a checklist',
  '',
  '## 4. Implementation steps',
  '',
  '**Step 2: export.** Delivers: R-sec-2.',
  'Step 3 and Step 4 hold R-po-1.',
  '',
  '### Step 5: rollback',
  '- the flag goes off; R-po-2 rolls back',
  '- R-ops-10 holds a different id',
  '',
  '```',
  'R-ux-1 in a fence',
  '```',
  '',
  '## 8. Risks and edge cases',
  '- R-ops-2 a risk only',
  '',
  '## 11. Out of scope',
  '- R-ops-3 out of scope only',
  '',
  '## Open questions',
  '- R-ops-4 an open question only',
  '',
  '## Clarifications (Q&A)',
  '- R-ops-5 only in a clarification',
].join('\n');

// Small runs B3 (D11): every requirement carries one indented `Example:` line under its item.
const WITH_EXAMPLES = [
  '# Requirements',
  '',
  '- **R-po-1** A person can export their own runs',
  '  Example: Ana has 3 runs; Export gives 3 rows.',
  '- **R-sec-1** Only project members can export',
  '- **R-ops-1** The export rolls back with the flag',
  '  Example: turning the flag off hides the button.',
  '```',
  '- **R-arch-1** fenced',
  '  Example: fenced',
  '```',
].join('\n');

