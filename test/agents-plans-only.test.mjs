// test/agents-plans-only.test.mjs — the planning workflow writes plans only: few, big, each a list of tasks; and the run
// that builds a plan works from those tasks. No prompt an agent reads names a slice as a unit of work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { implementerBody, siblingsBlock } from '../src/core/phases.mjs';
import { checkRows } from './helpers/rows.mjs';

const AGENTS_DIR = fileURLToPath(new URL('../agents/', import.meta.url));
const read = (file) => readFileSync(`${AGENTS_DIR}${file}`, 'utf8');
const PLANNING = ['worca-cc-plan-sizer.md', 'worca-cc-plan-writer.md', 'worca-cc-plan-sweep.md'];
const BUILDING = ['worca-cc-decomposer.md', 'worca-cc-implementer.md', 'decomposer.meta.json', 'implementer.meta.json'];

test('plans only: few, big, made of tasks', async () => {
  await checkRows([
    { name: 'no planning prompt names a slice', run: () => {
      for (const file of PLANNING) assert.doesNotMatch(read(file), /slice/i, file);
    } },
    { name: 'the sizer says how many', run: () => {
      assert.ok(read('worca-cc-plan-sizer.md').includes('Most tasks are one plan. A large task is two to five.'));
    } },
    { name: "the writer's plan lists tasks", run: () => {
      const writer = read('worca-cc-plan-writer.md');
      assert.ok(writer.includes('\n## Tasks\n<The work of this plan as tasks. A plan holds several.'), 'the template heading and its first words');
      assert.equal(writer.includes('## What it changes'), false);
    } },
    { name: 'the decomposer and the implementer name tasks', run: () => {
      for (const file of BUILDING) assert.doesNotMatch(read(file), /slice/i, file);
      const sibs = [{ id: 'p1t2', title: 'Two', file: 'tasks/p1-t2.md' }];
      const neighbours = siblingsBlock(sibs);
      assert.match(neighbours, /SCOPED to your task/);
      assert.doesNotMatch(neighbours, /slice/i);
      const body = implementerBody({ mode: 'implement', planPath: '/plans/x.md', taskPath: '/run/tasks/p1-t1.md', siblings: sibs });
      assert.doesNotMatch(body, /slice/i);
      // The task text phases.mjs builds is the implementer sidecar's task directive, word for word.
      const directive = JSON.parse(read('implementer.meta.json')).inputs.find((p) => p.id === 'task').directive;
      assert.ok(body.startsWith(`${directive}\n\n`), 'phases.mjs and implementer.meta.json say the same');
    } },
    { name: "the decomposer starts from the plan's tasks", run: () => {
      const dec = read('worca-cc-decomposer.md');
      assert.ok(dec.includes('its tasks are your starting list'));
      assert.ok(dec.includes('\n## Draft the tasks\n'));
      assert.ok(dec.includes('<task-rules>') && dec.includes('</task-rules>'));
      assert.ok(dec.includes('Without a task list in the plan, prefer several small tasks over one thick one.'));
      // The paragraph about the plan's tasks comes before the drafting rules.
      assert.ok(dec.indexOf('its tasks are your starting list') < dec.indexOf('## Draft the tasks'));
      assert.ok(dec.indexOf('## Ports') < dec.indexOf('its tasks are your starting list'));
    } },
  ]);
});
