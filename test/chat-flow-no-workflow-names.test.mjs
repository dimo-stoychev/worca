// test/chat-flow-no-workflow-names.test.mjs — a guard (chat flow O12): none of the files the chat flow plan adds under
// src/ and ui/ names a workflow by its id or its name. The chat reaches a workflow through the catalog's marks
// ("writes plans", "takes a plan"), never through `wf_plans`, `wf_build_plan` or the old Shaper's name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const ADDED = [
  'src/core/run-activity.mjs', 'src/shared/run-card.mjs', 'src/core/ask/follows.mjs',
  'ui/routes/chat/follows.mjs',
  'ui/public/chat/run-model-input.mjs', 'ui/public/chat/run-card-view.mjs', 'ui/public/chat/run-card-facts.mjs',
  'ui/public/chat/chat-run-cards.css', 'ui/public/chat/run-line-row.mjs', 'ui/public/chat/run-source.mjs',
  'ui/public/chat/live-strip.mjs', 'ui/public/chat/widget-pieces.mjs',
  'src/shared/chat-run-start.mjs', 'src/core/ask/auto-start.mjs', 'src/core/run-sequence-grow.mjs',
  'src/shared/graph/leaves-plans.mjs', 'src/shared/task-size.mjs',
];

const NAMES = /wf_plans|wf_build_plan|Shaper|shaper/;

test('the chat flow\'s new files name no workflow: no wf_plans, wf_build_plan, Shaper or shaper', () => {
  assert.equal(ADDED.length, 17);
  for (const rel of ADDED) {
    const file = join(ROOT, rel);
    assert.ok(existsSync(file), `${rel} exists`);
    const text = readFileSync(file, 'utf8');
    const hits = text.split('\n').map((line, i) => [i + 1, line]).filter(([, line]) => NAMES.test(line));
    assert.deepEqual(hits, [], `${rel} names a workflow`);
  }
});

test('the guard\'s pattern catches each name', () => {
  for (const word of ['wf_plans', 'wf_build_plan', 'Shaper', 'the shaper run']) assert.ok(NAMES.test(word), word);
  assert.ok(!NAMES.test('plans first, then build'));
});
