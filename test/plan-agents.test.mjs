// test/plan-agents.test.mjs — the three planning agents (Split, Plan, Sweep): their sidecars and their prompts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadAgentRegistry } from '../src/core/agent-registry.mjs';
import { normalizeAgentMeta } from '../src/shared/graph/agent-meta.mjs';
import { agentVocabulary } from '../src/core/auto/classify.mjs';
import { checkRows } from './helpers/rows.mjs';

const AGENTS_DIR = fileURLToPath(new URL('../agents/', import.meta.url));
const KEYS = ['planSizer', 'planWriter', 'planSweep'];
const raw = (key) => JSON.parse(readFileSync(`${AGENTS_DIR}${key}.meta.json`, 'utf8'));
const prompt = (file) => readFileSync(`${AGENTS_DIR}${file}`, 'utf8');
const PROMPTS = { planSizer: 'worca-cc-plan-sizer.md', planWriter: 'worca-cc-plan-writer.md', planSweep: 'worca-cc-plan-sweep.md' };

test('the three planning sidecars', async () => {
  const reg = loadAgentRegistry(undefined, { userAgentsDir: null, includePlugins: false });
  await checkRows([
    { name: 'the three planning sidecars load as meta v2: keys, producers, domain planning, needsRepo, placeable, no sideEffect, progressStage plan, fanOut, the mock roles decomposer and generic-producer, orders 83 84 85', run: () => {
      for (const key of KEYS) {
        const r = raw(key);
        assert.equal(r.metaVersion, 2, key);
        assert.equal(r.key, key);
        assert.deepEqual(normalizeAgentMeta(r).errors, [], `${key} passes normalizeAgentMeta`);
        const m = reg[key];
        assert.ok(m, `${key} is in the registry`);
        assert.equal(m.runnerType, 'producer', key);
        assert.equal(m.domain, 'planning', key);
        assert.equal(m.needsRepo, true, key);
        assert.notEqual(m.placeable, false, `${key} is placeable`);
        assert.equal('sideEffect' in m, false, `${key} has no sideEffect`);
        assert.equal(m.progressStage, 'plan', key);
        assert.equal(m.fanOut, true, key);
        assert.equal(m.agentFile, PROMPTS[key], key);
      }
      assert.deepEqual(KEYS.map((k) => reg[k].mockRole), ['decomposer', 'generic-producer', 'generic-producer']);
      assert.deepEqual(KEYS.map((k) => reg[k].order), [83, 84, 85]);
      assert.deepEqual(KEYS.map((k) => reg[k].displayName), ['Split', 'Plan', 'Sweep']);
      assert.equal(KEYS.some((k) => 'promptHints' in raw(k)), false, 'no sidecar uses promptHints');
    } },
    { name: "planSizer: input task (md); output split, json, plan-split.json, extraFiles [{ kind: 'brief', glob: 'tasks/*.md' }]; asksQuestions true, questionsLocked false, questionsDefault true", run: () => {
      const m = reg.planSizer;
      assert.deepEqual(m.inputs.map((p) => [p.id, p.type]), [['task', 'md']]);
      assert.equal(m.outputs.length, 1);
      const [out] = m.outputs;
      assert.deepEqual([out.id, out.type, out.filename], ['split', 'json', 'plan-split.json']);
      assert.deepEqual(out.extraFiles, [{ kind: 'brief', glob: 'tasks/*.md' }]);
      assert.deepEqual([m.asksQuestions, m.questionsLocked, m.questionsDefault], [true, false, true]);
    } },
    { name: 'planWriter: inputs task (md) and brief (json, expands, required, with a directive); output plan, md, plan.md, store run; asksQuestions false', run: () => {
      const m = reg.planWriter;
      assert.deepEqual(m.inputs.map((p) => [p.id, p.type]), [['task', 'md'], ['brief', 'json']]);
      const brief = m.inputs[1];
      assert.equal(brief.expands, true);
      assert.notEqual(brief.required, false, 'the brief is required');
      assert.match(brief.directive, /^Write the plan for the brief below\. The brief is your scope/);
      assert.equal(m.outputs.length, 1);
      const [out] = m.outputs;
      assert.deepEqual([out.id, out.type, out.filename, out.store], ['plan', 'md', 'plan.md', 'run']);
      assert.equal(m.asksQuestions, false);
    } },
    { name: 'planSweep: inputs task (md), split (json), plans (md, not required); output index, json, plans.json; asks', run: () => {
      const m = reg.planSweep;
      assert.deepEqual(m.inputs.map((p) => [p.id, p.type, p.required !== false]), [['task', 'md', true], ['split', 'json', true], ['plans', 'md', false]]);
      assert.equal(m.outputs.length, 1);
      const [out] = m.outputs;
      assert.deepEqual([out.id, out.type, out.filename], ['index', 'json', 'plans.json']);
      assert.deepEqual([m.asksQuestions, m.questionsLocked, m.questionsDefault], [true, false, true]);
    } },
    { name: "none of the three is in Auto's coding vocabulary", run: () => {
      const coding = agentVocabulary(reg, { domain: 'coding', limit: Infinity }).map((a) => a.key);
      assert.ok(coding.includes('planner'), 'the vocabulary is not empty');
      for (const key of KEYS) assert.equal(coding.includes(key), false, key);
    } },
    { name: 'each description is at most 160 characters, and the three together say they write plans and no code', run: () => {
      for (const key of KEYS) assert.ok(reg[key].description.length <= 160, `${key}: ${reg[key].description.length}`);
      const all = KEYS.map((k) => reg[k].description).join(' ');
      assert.match(all, /plan/i);
      assert.match(reg.planSizer.description, /Writes no code\./);
      assert.match(reg.planSizer.description, /one plan for most tasks, two to five for a large one/);
      assert.match(reg.planWriter.description, /Writes no code\./);
      assert.match(reg.planSweep.description, /plans\.json/);
    } },
    { name: 'the three planning sidecars say writesProject: false, and the registry keeps it', run: () => {
      for (const key of KEYS) {
        assert.equal(raw(key).writesProject, false, `${key}'s sidecar`);
        assert.equal(normalizeAgentMeta(raw(key)).meta.writesProject, false, key);
        assert.equal(reg[key].writesProject, false, `${key} in the registry`);
      }
    } },
  ]);
});

test('the three planning prompts', async () => {
  const sizer = prompt(PROMPTS.planSizer);
  const writer = prompt(PROMPTS.planWriter);
  const sweep = prompt(PROMPTS.planSweep);
  const planner = prompt('worca-cc-planner.md');
  await checkRows([
    { name: "Split's prompt carries the sizing rule word for word", run: () => {
      assert.ok(sizer.includes('**The default is one plan, and plans are big.**'));
      for (const s of ['Most tasks are one plan. A large task is two to five.', 'Never more than twelve plans',
        '7. No plan holds one small piece of work that another plan could hold.']) {
        assert.ok(sizer.includes(s), s);
      }
      assert.equal(/Stop here/i.test(sizer), false, 'no "Stop here" option');
    } },
    { name: "Split never asks the person to confirm the split: it asks only what only the person can know", run: () => {
      for (const s of ['**Never ask the person to confirm the split.**', '**Ask only what only the person can know**', '`confidence`',
        'Never a second stop.', 'If you had nothing to ask, finish.']) {
        assert.ok(sizer.includes(s), s);
      }
      for (const s of ['**One plan: never ask.**', 'Write these <n> plans?', 'Yes, all <n>', 'Change the split', 'To change it, say what to merge, cut or add.', '`split-2`']) {
        assert.equal(sizer.includes(s), false, `the old question is gone: ${s}`);
      }
    } },
    { name: "Split's and Plan's prompts both carry 'Change nothing in the project'", run: () => {
      assert.ok(sizer.includes('Change nothing in the project.'));
      assert.ok(writer.includes('## Change nothing in the project'));
    } },
    { name: "Plan's prompt carries the outline, the three closing sections in order, and 'You never ask'", run: () => {
      const order = ['# <the brief\'s title>', 'Builds on: ', '## What it owns', '## Tasks', '## Leaves alone', '## Tests', '## Interfaces', '## Open questions', '## Deviations from the brief'];
      let at = -1;
      for (const h of order) {
        const i = writer.indexOf(h, at + 1);
        assert.ok(i > at, `${h} after the heading before it`);
        at = i;
      }
      assert.ok(writer.includes('The last three sections are always there, in that order, even when they say "None.".'));
      assert.ok(writer.includes('## You never ask'));
      assert.ok(writer.includes('6. The plan lists its tasks under `## Tasks`, and nothing in it is cut into a milestone or a pull request of its own.'));
    } },
    { name: "Sweep's prompt carries the five checks by name, 'The smallest edit', 'git status --porcelain', and the index keys", run: () => {
      for (const s of ['**Coverage.**', '**Shared interfaces.**', '**Overlap.**', '**Order.**', '**Contradictions.**', '## The smallest edit', '`git status --porcelain`']) {
        assert.ok(sweep.includes(s), s);
      }
      assert.ok(sweep.includes('3. **Overlap.** No file, task or change is claimed by two plans.'));
      for (const k of ['task', 'plans', 'id', 'order', 'title', 'file', 'dependsOn', 'status', 'attachments', 'sweep', 'changed', 'open']) {
        assert.ok(sweep.includes(`"${k}"`), `index key ${k}`);
      }
    } },
    { name: "no prompt names a workflow id, the word Shaper, or another agent's key", run: () => {
      const reg = loadAgentRegistry(undefined, { userAgentsDir: null, includePlugins: false });
      const keys = Object.keys(reg);
      const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      for (const [own, file] of Object.entries(PROMPTS)) {
        const text = prompt(file);
        assert.equal(/\bwf_[A-Za-z0-9_]+/.test(text), false, `${file} names a workflow id`);
        assert.equal(/\bshaper\b/i.test(text), false, `${file} names the Shaper`);
        for (const key of keys) {
          if (key === own) continue;
          // A camelCase key is matched as a whole word; a one-word key (planner, reviewer) is a common noun too, so
          // only a code span naming it counts.
          const word = /[A-Z]/.test(key) && new RegExp(`(?<![A-Za-z0-9_-])${esc(key)}(?![A-Za-z0-9_-])`).test(text);
          const span = text.includes('`' + key + '`');
          assert.equal(word || span, false, `${file} names the agent key ${key}`);
        }
      }
    } },
    { name: "each prompt ends with the planner's Graph tooling section, word for word", run: () => {
      const tail = planner.slice(planner.indexOf('## Graph tooling\n'));
      assert.ok(tail.startsWith('## Graph tooling\n') && tail.endsWith('directly.\n'));
      for (const text of [sizer, writer, sweep]) {
        assert.ok(text.endsWith('\n\n' + tail));
        assert.equal(text.indexOf('## Graph tooling'), text.length - tail.length, 'exactly once, at the end');
      }
    } },
  ]);
});
