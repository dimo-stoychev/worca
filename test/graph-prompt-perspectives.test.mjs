// test/graph-prompt-perspectives.test.mjs
// A node's own `config.promptHints` lands after the sidecar hints (spec D3). The Shaper's Perspectives and plan
// checklist blocks left the prompt in 08-10.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { useTempHome } from './helpers/temp-home.mjs';
import { buildAgentPrompt } from '../src/core/graph/executor.mjs';
import { REGISTRY, makeCtxFor } from './helpers/prompt-ctx.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);

const scratch = [];
const tmp = (p) => { const d = tmpDir(p); scratch.push(d); return d; };
after(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });
const ctxFor = makeCtxFor({ projectDir: tmp('worca-persp-proj-'), pipelineDir: tmp('worca-persp-pipe-') });

test('config.promptHints follows the sidecar hints on a planner node', () => {
  const base = ctxFor('planner');
  assert.ok(REGISTRY.planner.promptHints, 'the planner sidecar carries hints');
  const ctx = { ...base, node: { ...base.node, config: { promptHints: 'EXTRA HINT' } } };
  const prompt = buildAgentPrompt(ctx);
  const sidecar = buildAgentPrompt(base);
  const hints = REGISTRY.planner.promptHints.trim();
  assert.ok(prompt.includes(`${hints}\n\nEXTRA HINT\n\n`), 'sidecar hints, blank line, then the node hints');
  assert.equal(prompt.replace('EXTRA HINT\n\n', ''), sidecar, 'and nothing else differs');
});

test('config.promptHints on a node without sidecar hints lands right after the base instruction', () => {
  const base = ctxFor('clarify');
  assert.ok(!REGISTRY.clarify.promptHints, 'clarify has no sidecar hints');
  const prompt = buildAgentPrompt({ ...base, node: { ...base.node, config: { promptHints: 'EXTRA HINT' } } });
  const baseline = buildAgentPrompt(base);
  assert.ok(prompt.includes('\n\nEXTRA HINT\n\n'));
  assert.equal(prompt.replace('EXTRA HINT\n\n', ''), baseline);
});

test('blank or absent config.promptHints change nothing', () => {
  const base = ctxFor('planner');
  const expected = buildAgentPrompt(base);
  for (const promptHints of [undefined, '', '   \n']) {
    assert.equal(buildAgentPrompt({ ...base, node: { ...base.node, config: { promptHints } } }), expected);
  }
});
