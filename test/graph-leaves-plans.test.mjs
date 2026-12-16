// workflowLeavesPlans (chat flow C16): a workflow leaves plans when a node of it has an output file of the given name.
// The caller hands the name (the plan index's, src/core/plan-index.mjs) and the reader of a node's output files; the
// function is given no workflow id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workflowLeavesPlans } from '../src/shared/graph/leaves-plans.mjs';
import { portsOf } from '../src/shared/graph/ports.mjs';
import { registryPortsFn } from '../src/core/graph/registry-ports.mjs';
import { loadAgentRegistry } from '../src/core/agent-registry.mjs';
import { PLAN_INDEX_FILE } from '../src/core/plan-index.mjs';
import { GRAPH_SHAPER_WORKFLOW } from '../src/core/graph/shaper-workflow.mjs';
import { GRAPH_BUILD_PLAN_WORKFLOW } from '../src/core/graph/build-plan-workflow.mjs';
import { GRAPH_DEFAULT_WORKFLOW } from '../src/core/workflows.mjs';

const FILES = { n_a: ['notes.md'], n_b: ['plans.json', 'p1t1-plan.md'], n_c: [] };
const outputFilesOf = (node) => FILES[node.id] || [];

test('a workflow with a step that writes plans.json leaves plans', () => {
  const tpl = { nodes: [{ id: 'n_a', kind: 'agent' }, { id: 'n_b', kind: 'agent' }] };
  assert.equal(workflowLeavesPlans(tpl, { outputFilesOf, fileName: 'plans.json' }), true);
  assert.equal(workflowLeavesPlans(tpl, { outputFilesOf, fileName: 'p1t1-plan.md' }), true, 'any name the caller hands');
});

test('one without does not, and nothing malformed throws', () => {
  const tpl = { nodes: [{ id: 'n_a', kind: 'agent' }, { id: 'n_c', kind: 'agent' }, null, 'n_b'] };
  assert.equal(workflowLeavesPlans(tpl, { outputFilesOf, fileName: 'plans.json' }), false);
  for (const bad of [null, undefined, {}, { nodes: 'n_b' }, 7]) {
    assert.equal(workflowLeavesPlans(bad, { outputFilesOf, fileName: 'plans.json' }), false, JSON.stringify(bad));
  }
  const both = { nodes: [{ id: 'n_b' }] };
  assert.equal(workflowLeavesPlans(both, { outputFilesOf, fileName: '' }), false, 'no name, no match');
  assert.equal(workflowLeavesPlans(both, { fileName: 'plans.json' }), false, 'no reader, no match');
  assert.equal(workflowLeavesPlans(both, { outputFilesOf: () => { throw new Error('boom'); }, fileName: 'plans.json' }), false);
  assert.equal(workflowLeavesPlans(both, { outputFilesOf: () => 'plans.json', fileName: 'plans.json' }), false, 'a reader must answer a list');
  assert.equal(workflowLeavesPlans({ nodes: [{ id: 'n_x' }, { id: 'n_b' }] },
    { outputFilesOf: (n) => { if (n.id === 'n_x') throw new Error('boom'); return FILES[n.id]; }, fileName: 'plans.json' }), true,
  'one node that cannot be read does not hide another');
});

test('of the shipped workflows, the one that only writes plans reads true and the one that builds a plan reads false', () => {
  const pf = registryPortsFn(loadAgentRegistry(undefined, { userAgentsDir: null, includePlugins: false }));
  const filesOf = (node) => portsOf(pf, node).outputs.map((o) => o.filename).filter(Boolean);
  const leaves = (tpl) => workflowLeavesPlans(tpl, { outputFilesOf: filesOf, fileName: PLAN_INDEX_FILE });
  assert.equal(leaves(GRAPH_SHAPER_WORKFLOW), true);
  assert.equal(leaves(GRAPH_BUILD_PLAN_WORKFLOW), false);
  assert.equal(leaves(GRAPH_DEFAULT_WORKFLOW), false);
});
