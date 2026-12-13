// The diff coverage provider (`checklist: 'coverage'`): the Requirements role checks the bound R-ids, every other role
// keeps the generic diff brief. Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COVERAGE_ROLE, REQUIREMENTS_COVERAGE_CHECKLIST as P, uncoveredTitle,
} from '../src/shared/review/requirements-coverage.mjs';
import { genericRoleBrief } from '../src/shared/graph/role-review-step.mjs';
import { criterionIds } from '../src/shared/review/coverage.mjs';

const REQ = '# Requirements\n\n- **R-po-1** People see the chart\n- **R-ux-1** It reads well\n- **R-ops-1** It rolls back\n';

test('items: the Requirements role checks the bound ids, every other role none', () => {
  const text = '- **R-po-1** a\n- **R-ops-1** b\n';
  assert.deepEqual(P.items('requirements', 'plan', text), ['R-po-1', 'R-ops-1']);
  assert.deepEqual(P.items('correctness', 'plan', text), []);
  assert.deepEqual(P.roles().map((r) => r.key), ['correctness', 'security', 'fit', 'requirements']);
  assert.deepEqual(COVERAGE_ROLE, { key: 'requirements', label: 'Requirements' });
  assert.deepEqual(P.normalizePicked(['security']), ['correctness', 'security', 'fit', 'requirements']);
});

test('brief: the coverage contract for Requirements only; another role gets the generic diff brief', () => {
  const b = P.brief('requirements', 'plan', {});
  assert.match(b, /R-x-n · not covered by the diff/);
  assert.match(b, /`major`/);
  assert.ok(b.startsWith(genericRoleBrief(COVERAGE_ROLE, 'diff')));
  assert.equal(P.brief('fit', 'plan', {}), genericRoleBrief({ key: 'fit', label: 'Project fit' }, 'diff'));
  assert.equal(P.brief('other', 'plan', {}), genericRoleBrief({ key: 'other', label: 'other' }, 'diff'));
  assert.equal(P.wantsHouseBrief('fit'), false);
  assert.equal(uncoveredTitle('R-ops-1'), 'R-ops-1 · not covered by the diff');
});

test('feedsPlanChecklist: false for the Requirements role only', () => {
  assert.equal(P.feedsPlanChecklist('requirements'), false);
  assert.equal(P.feedsPlanChecklist('correctness'), true);
});
