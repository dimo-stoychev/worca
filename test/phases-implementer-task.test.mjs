import { test } from 'node:test';
import assert from 'node:assert/strict';
import { implementerBody, siblingsBlock } from '../src/core/phases.mjs';
import { checkRows } from './helpers/rows.mjs';

test('implementer body: task / plan / fix mode arms', async () => {
  await checkRows([
    { name: 'implementer body: TASK path is authoritative when present', run: () => {
      const body = implementerBody({ mode: 'implement', planPath: '/plans/x.md', taskPath: '/run/tasks/p1-t1.md' });
      assert.match(body, /\/run\/tasks\/p1-t1\.md/);
      assert.match(body, /authoritative|self-contained/i);
      assert.match(body, /\/plans\/x\.md/); // plan still referenced
    } },
    { name: 'implementer body: no TASK path -> plan is authoritative (today behavior)', run: () => {
      const body = implementerBody({ mode: 'implement', planPath: '/plans/x.md' });
      assert.doesNotMatch(body, /TASK \(authoritative/);
      assert.match(body, /\/plans\/x\.md/);
    } },
    { name: 'implementer body: fix mode references the review', run: () => {
      const body = implementerBody({ mode: 'fix', planPath: '/plans/x.md', reviewPath: '/rev/r.md' });
      assert.match(body, /\/rev\/r\.md/);
    } },
  ]);
});

test('implementer body: the shared-tree block (siblings + four rules) renders only for a task with siblings', async () => {
  await checkRows([
    { name: 'implementer body: siblings render the shared-tree block with each sibling task', run: () => {
      const body = implementerBody({
        mode: 'implement',
        planPath: '/plans/x.md',
        taskPath: '/run/tasks/p1-t1.md',
        siblings: [
          { id: 'p1t2', title: 'Wire settings API', file: 'tasks/p1-t2-wire-settings-api.md' },
          { id: 'p1t3', title: 'Add export button', file: 'tasks/p1-t3-add-export-button.md' },
        ],
      });
      assert.match(body, /Parallel siblings — shared working tree/);
      assert.match(body, /2 other implementer\(s\)/);
      assert.match(body, /p1t2 "Wire settings API" \(tasks\/p1-t2-wire-settings-api\.md\)/);
      assert.match(body, /p1t3 "Add export button" \(tasks\/p1-t3-add-export-button\.md\)/);
      // The four hard rules.
      assert.match(body, /Edit ONLY the files your TASK file lists/);
      assert.match(body, /SCOPED to your task/);
      assert.match(body, /Never edit or "fix" a sibling's file/);
      assert.match(body, /No tree-wide git operations/);
    } },
    { name: 'implementer body: solo task (no siblings) has no shared-tree block', run: () => {
      const solo = implementerBody({ mode: 'implement', planPath: '/plans/x.md', taskPath: '/run/tasks/p2-t1.md', siblings: [] });
      assert.doesNotMatch(solo, /Parallel siblings/);
      const omitted = implementerBody({ mode: 'implement', planPath: '/plans/x.md', taskPath: '/run/tasks/p2-t1.md' });
      assert.equal(solo, omitted); // empty list and absent list are identical
    } },
    { name: 'implementer body: legacy (no taskPath) and fix mode ignore siblings entirely', run: () => {
      const sibs = [{ id: 'p1t2', title: 'X', file: 'tasks/p1-t2-x.md' }];
      const legacy = implementerBody({ mode: 'implement', planPath: '/plans/x.md', siblings: sibs });
      assert.equal(legacy, implementerBody({ mode: 'implement', planPath: '/plans/x.md' }));
      const fix = implementerBody({ mode: 'fix', planPath: '/plans/x.md', reviewPath: '/rev/r.md', siblings: sibs });
      assert.equal(fix, implementerBody({ mode: 'fix', planPath: '/plans/x.md', reviewPath: '/rev/r.md' }));
    } },
  ]);
});

// The implementer wording as it shipped before the writer note (C12), with a decomposed run's unit named a task (C22):
// it must not move by a byte.
const TODAY_CODE_NOTE = "\n## Parallel siblings — shared working tree\n\n2 other implementer(s) are editing THIS SAME working tree right now, each on its own task:\n- p1t2 \"Two\" (tasks/p1-t2.md)\n- p1t3\n\nHard rules:\n1. Edit ONLY the files your TASK file lists. If you need another file to make your step work, DO NOT touch it — record a deviation and stop that step. When your task's goal reaches another file, do not touch it either: name it, with the reason, in your final note and in the `.reach.md` file beside your TASK file, then finish the rest of the step.\n2. Run tests SCOPED to your task (the TASK file's verify command or your own test files). Do NOT run the full suite — siblings' in-progress red tests make it nondeterministic. Full-suite verification happens after the phase.\n3. A failure in a file you do not own is a sibling's work in progress. Ignore it. Never edit or \"fix\" a sibling's file.\n4. No tree-wide git operations: no stash, no checkout --, no reset, no clean, no add, no commit.\n";

test('siblingsBlock: the implementer wording is byte for byte today\'s, by default and with code: true', () => {
  const sibs = [{ id: 'p1t2', title: 'Two', file: 'tasks/p1-t2.md' }, { id: 'p1t3' }];
  assert.equal(siblingsBlock(sibs), TODAY_CODE_NOTE);
  assert.equal(siblingsBlock(sibs, { code: true }), TODAY_CODE_NOTE);
  assert.equal(siblingsBlock(sibs, {}), TODAY_CODE_NOTE);
  assert.equal(siblingsBlock([], { code: false }), '', 'no siblings, no note, either wording');
  assert.equal(siblingsBlock(undefined, { code: false }), '');
});

test("siblingsBlock: a writer (code: false) gets '## Working side by side' and its three rules, and no '.reach.md', 'implementer' or 'TASK file'", () => {
  const note = siblingsBlock([{ id: 'p2t1', title: 'Invites', file: 'tasks/p2-t1-invites.md' }, { id: 'p2t2', title: 'Billing', file: 'tasks/p2-t2-billing.md' }], { code: false });
  assert.equal(note,
    '\n## Working side by side\n\n' +
    '2 other agent(s) are writing their own files right now, each from its own task file:\n' +
    '- p2t1 "Invites" (tasks/p2-t1-invites.md)\n- p2t2 "Billing" (tasks/p2-t2-billing.md)\n\n' +
    'Rules:\n' +
    "1. Write only the files your outputs name. Never create, edit or delete another agent's file.\n" +
    '2. You may read their task files to keep names and boundaries the same. Their outputs may not exist yet: do not wait for them.\n' +
    '3. Change nothing in the project: no edits, no new files, no git command that changes the working tree, the index or a branch.\n');
  for (const s of ['.reach.md', 'implementer', 'TASK file', 'Parallel siblings']) assert.equal(note.includes(s), false, s);
});
