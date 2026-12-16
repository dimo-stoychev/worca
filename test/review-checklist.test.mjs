import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import {
  CHECKLIST_PR_MARKER,
  normalizeReviewChecklist,
  checklistTally,
  checklistTallyText,
  latestChecklist,
  checklistMarkdown,
} from '../src/shared/review/checklist.mjs';

// The old Shaper's merge, apply, score, findings and prompt-block helpers left in plan 08 (08-12a).

test('normalizeReviewChecklist', async () => {
  await checkRows([
    { name: 'non-array gives null', run: () => assert.equal(normalizeReviewChecklist('nope'), null) },
    { name: 'status case and spaces', run: () => assert.deepEqual(
      normalizeReviewChecklist([{ id: 'R-qa-1', status: 'MET' }, { id: 'R-qa-2', status: ' met ' }]).map((c) => c.status), ['met', 'met']) },
    { name: 'na aliases', run: () => assert.deepEqual(
      normalizeReviewChecklist(['n/a', 'N.A.', 'not applicable'].map((s) => ({ id: 'R-qa-1', status: s }))).map((c) => c.status), ['na', 'na', 'na']) },
    { name: 'unknown status is unmet', run: () => assert.equal(normalizeReviewChecklist([{ id: 'R-qa-1', status: 'partial' }])[0].status, 'unmet') },
    { name: 'bad ids dropped', run: () => assert.deepEqual(
      normalizeReviewChecklist([{ id: 'R-x', status: 'met' }, { id: 'qa-1', status: 'met' }, { id: 5, status: 'met' }, null, 'x']), []) },
    { name: 'evidence one line and capped', run: () => {
      const [a, b] = normalizeReviewChecklist([
        { id: 'R-qa-1', status: 'met', evidence: 'line1\n  line2' },
        { id: 'R-qa-2', status: 'met', evidence: 'x'.repeat(900) }]);
      assert.equal(a.evidence, 'line1 line2');
      assert.equal(b.evidence.length, 500);
    } },
  ]);
});

test('tally, tally text, latestChecklist', async () => {
  await checkRows([
    { name: 'tally counts', run: () => assert.deepEqual(
      checklistTally([{ status: 'met' }, { status: 'unmet' }, { status: 'na' }, { status: 'missing' }, { status: 'weird' }, null]),
      { met: 1, unmet: 1, na: 1, missing: 3, total: 6 }) },
    { name: 'text default', run: () => assert.equal(checklistTallyText({ met: 3, unmet: 1, na: 1, missing: 0 }), 'Checklist: 3 met · 1 unmet · 1 n/a') },
    { name: 'text prefix and missing suffix', run: () => assert.equal(
      checklistTallyText({ met: 1, unmet: 0, na: 0, missing: 2 }, { prefix: '' }), '1 met · 0 unmet · 0 n/a · 2 not reported') },
    { name: 'latest picks highest cycle with checklist', run: () => {
      const l = latestChecklist([
        { kind: 'impl', cycle: 1, checklist: [{ id: 'a' }] }, { kind: 'impl', cycle: 3, checklist: [] },
        { kind: 'impl', cycle: 2, checklist: [{ id: 'b' }] }, { kind: 'impl', cycle: 4 }]);
      assert.deepEqual(l, { kind: 'impl', cycle: 2, checklist: [{ id: 'b' }] });
    } },
    { name: 'latest null', run: () => { assert.equal(latestChecklist([]), null); assert.equal(latestChecklist(undefined), null); } },
  ]);
});

test('checklistMarkdown', async () => {
  await checkRows([
    { name: 'four row formats', run: () => {
      const md = checklistMarkdown([
        { id: 'R-qa-1', text: 'Rejects\nempty.', status: 'met', evidence: 'test x\npasses' },
        { id: 'R-ux-1', text: 'Screen', status: 'na', evidence: 'no UI' },
        { id: 'R-arch-1', text: 'Defs', status: 'unmet', evidence: 'in caller' },
        { id: 'R-qa-2', text: 'Listed', status: 'missing', evidence: '' }]);
      assert.equal(md, `${CHECKLIST_PR_MARKER}\n## Perspective checklist\n\n` +
        '- [x] **R-qa-1** Rejects empty. — test x passes\n' +
        '- [ ] ~~**R-ux-1** Screen~~ — Not applicable: no UI\n' +
        '- [ ] **R-arch-1** Defs — Not met: in caller\n' +
        '- [ ] **R-qa-2** Listed — Not reported by the review\n');
    } },
    { name: 'empty list', run: () => assert.equal(checklistMarkdown([]), '') },
  ]);
});


