import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workflowParts } from '../src/core/workflow-parts.mjs';

test('workflowParts skips computer-use nodes (no registry key) without throwing', async () => {
  const graph = { nodes: [
    { id: 'a', kind: 'agent', key: 'coder' },
    { id: 'cu', kind: 'computer-use', key: 'whatever', config: { goal: 'x' } },
    { id: 'cu2', kind: 'computer-use' },
  ] };
  const parts = await workflowParts(graph, { registry: { coder: { origin: 'builtin' } }, scripts: {}, readText: async () => '', scriptSource: async () => '' });
  assert.deepEqual(parts.map((p) => `${p.kind}:${p.key}`), ['agent:coder']);
  assert.equal(graph.nodes[1].config.goal, 'x');
});
