// "Takes a plan" (plan 03 C6, README S13): a workflow takes a plan when its Task step seeds the plan store
// (config.planStoreSeed), and Auto takes one by its stub's `auto: true`. Nothing reads a workflow's id or a step's name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workflowTakesPlan, acceptsPlan } from '../src/shared/graph/takes-plan.mjs';
import {
  AUTO_WORKFLOW_STUB, GRAPH_DEFAULT_WORKFLOW, GRAPH_LEAN_WORKFLOW, GRAPH_PR_FIX_WORKFLOW,
} from '../src/core/graph/builtin-workflows.mjs';

/** `template` with its Task step's config replaced by `config`. */
const withTaskConfig = (template, config) => ({
  ...template,
  nodes: template.nodes.map((n) => (n.kind === 'task' ? { ...n, config } : n)),
});

test('workflowTakesPlan: true only when the Task step has planStoreSeed true', () => {
  assert.equal(workflowTakesPlan(GRAPH_DEFAULT_WORKFLOW), false);
  assert.equal(workflowTakesPlan(GRAPH_LEAN_WORKFLOW), false);
  assert.equal(workflowTakesPlan(GRAPH_PR_FIX_WORKFLOW), false);
  assert.equal(workflowTakesPlan(withTaskConfig(GRAPH_PR_FIX_WORKFLOW, { planStoreSeed: true })), true);
  // Only `true` counts: a truthy string or 1 is not the flag.
  assert.equal(workflowTakesPlan(withTaskConfig(GRAPH_PR_FIX_WORKFLOW, { planStoreSeed: 'yes' })), false);
  assert.equal(workflowTakesPlan(withTaskConfig(GRAPH_PR_FIX_WORKFLOW, { planStoreSeed: 1 })), false);
  // The flag on another node kind is not the Task step's.
  const onAgent = {
    ...GRAPH_PR_FIX_WORKFLOW,
    nodes: GRAPH_PR_FIX_WORKFLOW.nodes.map((n) => (n.kind === 'agent' ? { ...n, config: { ...n.config, planStoreSeed: true } } : n)),
  };
  assert.equal(workflowTakesPlan(onAgent), false);
  // No graph, a broken graph, nothing at all: false, never a throw.
  for (const bad of [null, undefined, 'wf_x', {}, { nodes: null }, { nodes: [null, { kind: 'task' }] }]) {
    assert.equal(workflowTakesPlan(bad), false);
  }
});

test('acceptsPlan: Auto\'s stub by auto: true; the id alone is never enough', () => {
  assert.equal(acceptsPlan(AUTO_WORKFLOW_STUB), true);
  assert.equal(acceptsPlan({ id: 'wf_auto' }), false);
  assert.equal(acceptsPlan({ id: 'wf_auto', name: 'Auto' }), false);
  assert.equal(acceptsPlan({ auto: 'true' }), false);
  assert.equal(acceptsPlan(GRAPH_DEFAULT_WORKFLOW), false);
  assert.equal(acceptsPlan(withTaskConfig(GRAPH_LEAN_WORKFLOW, { planStoreSeed: true })), true);
  assert.equal(acceptsPlan(null), false);
  assert.equal(acceptsPlan(undefined), false);
});
