// The shipped Build a plan workflow (wf_build_plan, plan 03 C8, README S15) against the REAL agent sidecars: a sidecar
// that drifts from the graph's wires breaks this file, not a run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateGraph } from '../src/shared/graph/validate.mjs';
import { classifyLoops } from '../src/shared/graph/loops.mjs';
import { portsOf } from '../src/shared/graph/ports.mjs';
import { workflowTakesPlan, acceptsPlan } from '../src/shared/graph/takes-plan.mjs';
import { realPortsFn } from './helpers/graph-ports.mjs';
import {
  GRAPH_BUILD_PLAN_WORKFLOW as G,
  BUILD_PLAN_WORKFLOW_ID,
  buildPlanGraphFingerprint,
  BUILD_PLAN_SHIPPED_FINGERPRINTS,
} from '../src/core/graph/build-plan-workflow.mjs';

const wire = (id) => G.wires.find((w) => w.id === id);
const into = (nodeId, port) => G.wires.filter((w) => w.to.node === nodeId && w.to.port === port);

const MODEL_RE = /claude-|\bsonnet\b|\bopus\b|\bhaiku\b|\bfable\b/i;

test('Build a plan validates against the real sidecars, has 5 nodes and 7 wires, the task feeds both plan inputs and the decompose step, the review loop is 3, and no model is pinned', () => {
  const portsFn = realPortsFn();
  const { ok, errors, warnings } = validateGraph(G, portsFn);
  assert.deepEqual(errors, [], JSON.stringify(errors, null, 1));
  assert.deepEqual(warnings, [], JSON.stringify(warnings, null, 1));
  assert.equal(ok, true);

  assert.equal(G.id, BUILD_PLAN_WORKFLOW_ID);
  assert.equal(BUILD_PLAN_WORKFLOW_ID, 'wf_build_plan');
  assert.equal(G.name, 'Build a plan');
  assert.equal(G.domain, 'coding');
  assert.equal(G.version, 2);
  assert.ok(Object.isFrozen(G) && Object.isFrozen(G.nodes[0].config), 'deep-frozen');

  assert.equal(G.nodes.length, 5);
  assert.equal(G.wires.length, 7);
  assert.deepEqual(G.nodes.map((n) => `${n.id}:${n.kind}:${n.key ?? ''}`),
    ['n_task:task:', 'n_decompose:agent:decomposer', 'n_impl:agent:implementer', 'n_review:agent:reviewer', 'n_end:end:']);
  // One column more than the first shape, every card on one row.
  assert.deepEqual(G.nodes.map((n) => [n.x, n.y]), [[40, 200], [320, 200], [600, 200], [880, 200], [1160, 200]]);
  for (const n of G.nodes.filter((x) => x.key)) {
    const p = portsOf(portsFn, n);
    assert.ok(p.known && p.ported, `${n.id} (${n.key}) resolves to a ported sidecar`);
  }

  // The task feeds both plan inputs, and the decompose step hands the implementer its tasks.
  assert.deepEqual(into('n_impl', 'plan').map((w) => w.from), [{ node: 'n_task', port: 'task' }]);
  assert.deepEqual(into('n_decompose', 'plan').map((w) => w.from), [{ node: 'n_task', port: 'task' }]);
  assert.deepEqual(into('n_impl', 'task').map((w) => w.from), [{ node: 'n_decompose', port: 'tasks' }]);
  assert.deepEqual(into('n_review', 'plan').map((w) => w.from), [{ node: 'n_task', port: 'task' }]);
  assert.deepEqual(into('n_review', 'done').map((w) => w.from), [{ node: 'n_impl', port: 'done' }]);
  assert.deepEqual(into('n_end', 'result').map((w) => w.from), [{ node: 'n_review', port: 'pass' }]);

  // Implement ⇄ Review, capped at 3.
  const { loopWireIds } = classifyLoops(G, portsFn);
  assert.deepEqual([...loopWireIds], ['w4']);
  assert.deepEqual(wire('w4').from, { node: 'n_review', port: 'review' });
  assert.deepEqual(wire('w4').to, { node: 'n_impl', port: 'fix' });
  assert.equal(wire('w4').config.maxCycles, 3);

  // No model, effort or sub-agent model pinned on any node.
  for (const n of G.nodes) {
    for (const k of ['model', 'effort', 'subagentModel']) assert.equal(k in (n.config || {}), false, `${n.id} pins no ${k}`);
    assert.doesNotMatch(JSON.stringify(n.config || {}), MODEL_RE, `${n.id} names no model`);
  }
});

test('it has a decompose step between the task and the implementer: the five shipped wires keep their ids, two are added', () => {
  const ends = (w) => `${w.id} ${w.from.node}.${w.from.port} → ${w.to.node}.${w.to.port}`;
  assert.deepEqual(G.wires.map(ends), [
    'w1 n_task.task → n_impl.plan',
    'w2 n_task.task → n_review.plan',
    'w3 n_impl.done → n_review.done',
    'w4 n_review.review → n_impl.fix',
    'w5 n_review.pass → n_end.result',
    'w6 n_task.task → n_decompose.plan',
    'w7 n_decompose.tasks → n_impl.task',
  ]);
  // A loop budget is stored by wire id (a project's config_workflow_wires, a run's overlay): the loop stays w4.
  assert.deepEqual([...classifyLoops(G, realPortsFn()).loopWireIds], ['w4']);
  for (const w of G.wires.filter((x) => x.id !== 'w4')) assert.equal(w.config, undefined, `${w.id} carries no config`);
});

test('Build a plan takes a plan', () => {
  assert.equal(workflowTakesPlan(G), true);
  assert.equal(acceptsPlan(G), true);
  assert.deepEqual(G.nodes.find((n) => n.kind === 'task').config, { planStoreSeed: true });
});

test('Build a plan fingerprint: the first shape is listed as a prior one, the current shape is not', () => {
  assert.equal(buildPlanGraphFingerprint(G), 'n_decompose,n_end,n_impl,n_review,n_task|w1,w2,w3,w4,w5,w6,w7');
  assert.deepEqual([...BUILD_PLAN_SHIPPED_FINGERPRINTS], ['n_end,n_impl,n_review,n_task|w1,w2,w3,w4,w5'], 'the outgoing shape, so an unedited seed is refreshed');
  assert.equal(BUILD_PLAN_SHIPPED_FINGERPRINTS.includes(buildPlanGraphFingerprint(G)), false);
  assert.ok(Object.isFrozen(BUILD_PLAN_SHIPPED_FINGERPRINTS));
});
