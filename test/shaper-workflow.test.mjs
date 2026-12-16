// The shipped Shaper workflow (wf_plans) against the REAL agent sidecars: a sidecar that drifts from the graph's
// wires breaks this file, not a run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateGraph } from '../src/shared/graph/validate.mjs';
import { portsOf } from '../src/shared/graph/ports.mjs';
import { expandsOutputPort } from '../src/core/graph/executor.mjs';
import { realPortsFn } from './helpers/graph-ports.mjs';
import {
  GRAPH_SHAPER_WORKFLOW as G,
  SHAPER_WORKFLOW_ID,
  shaperGraphFingerprint,
  SHAPER_SHIPPED_FINGERPRINTS,
} from '../src/core/graph/shaper-workflow.mjs';

const node = (id) => G.nodes.find((n) => n.id === id);
const into = (nodeId, port) => G.wires.filter((w) => w.to.node === nodeId && w.to.port === port);
const from = (nodeId, port) => G.wires.filter((w) => w.from.node === nodeId && w.from.port === port)
  .map((w) => `${w.to.node}.${w.to.port}`).sort();

test('wf_plans validates against the real sidecars: 0 errors, 0 warnings', () => {
  const { ok, errors, warnings } = validateGraph(G, realPortsFn());
  assert.deepEqual(errors, [], JSON.stringify(errors, null, 1));
  assert.equal(ok, true);
  // Sweep has two always-sourced payload inputs (plans, split): without awaitAll that is V18's double-fire warning.
  assert.deepEqual(warnings, [], JSON.stringify(warnings, null, 1));
});

test('wf_plans: id wf_plans, name Shaper, domain coding, version 2, deep-frozen; nodes n_task, n_split, n_plan, n_sweep, n_end; seven wires; each agent key placed once', () => {
  assert.equal(G.id, SHAPER_WORKFLOW_ID);
  assert.equal(SHAPER_WORKFLOW_ID, 'wf_plans');
  assert.equal(G.name, 'Shaper');
  assert.equal(G.domain, 'coding');
  assert.equal(G.version, 2);
  assert.ok(Object.isFrozen(G) && Object.isFrozen(G.nodes) && Object.isFrozen(G.nodes[1].config)
    && Object.isFrozen(G.wires[0].from), 'deep-frozen');
  assert.deepEqual(G.nodes.map((n) => n.id), ['n_task', 'n_split', 'n_plan', 'n_sweep', 'n_end']);
  assert.equal(G.wires.length, 7);
  assert.deepEqual(G.nodes.filter((n) => n.kind === 'agent').map((n) => n.key).sort(),
    ['planSizer', 'planSweep', 'planWriter']);
  assert.equal(node('n_split').key, 'planSizer');
  assert.equal(node('n_plan').key, 'planWriter');
  assert.equal(node('n_sweep').key, 'planSweep');
  assert.equal(node('n_task').kind, 'task');
  assert.equal(node('n_end').kind, 'end');
  // seedShippedWorkflow stores only nodes and wires: nothing else rides at the top.
  assert.deepEqual(Object.keys(G).sort(), ['createdAt', 'domain', 'id', 'name', 'nodes', 'updatedAt', 'version', 'wires']);
  const portsFn = realPortsFn();
  for (const n of G.nodes.filter((x) => x.key)) {
    const p = portsOf(portsFn, n);
    assert.ok(p.known && p.ported, `${n.id} (${n.key}) resolves to a ported sidecar`);
  }
});

test("wf_plans: the task feeds Split, Plan and Sweep; Split's split feeds Plan's brief and Sweep's split; Plan's plan feeds Sweep's plans; Sweep's index feeds End", () => {
  assert.deepEqual(from('n_task', 'task'), ['n_plan.task', 'n_split.task', 'n_sweep.task']);
  assert.deepEqual(from('n_split', 'split'), ['n_plan.brief', 'n_sweep.split']);
  assert.deepEqual(from('n_plan', 'plan'), ['n_sweep.plans']);
  assert.deepEqual(from('n_sweep', 'index'), ['n_end.result']);
  assert.deepEqual(into('n_end', 'result').map((w) => w.from), [{ node: 'n_sweep', port: 'index' }]);
  // Every wire lands on a declared port, and every required input is wired exactly once.
  const portsFn = realPortsFn();
  const byId = new Map(G.nodes.map((n) => [n.id, n]));
  for (const w of G.wires) {
    assert.ok(portsOf(portsFn, byId.get(w.from.node)).outputs.find((p) => p.id === w.from.port), `${w.id} from`);
    assert.ok(portsOf(portsFn, byId.get(w.to.node)).inputs.find((p) => p.id === w.to.port), `${w.id} to`);
  }
  for (const n of G.nodes) {
    for (const inp of portsOf(portsFn, n).inputs) {
      if (inp.required === false || inp.loop) continue;
      assert.equal(into(n.id, inp.id).length, 1, `required input ${n.id}.${inp.id} is wired exactly once`);
    }
  }
});

test("expandsOutputPort(wf_plans, n_split) is 'split', and no other node feeds an expands input", () => {
  const portsFn = realPortsFn();
  assert.equal(expandsOutputPort(G, portsFn, 'n_split'), 'split');
  for (const n of G.nodes.filter((x) => x.id !== 'n_split')) {
    assert.equal(expandsOutputPort(G, portsFn, n.id), null, n.id);
  }
});

test('n_split and n_sweep ask questions; no node pins a model, effort or engine', () => {
  assert.equal(node('n_split').config.askQuestions, true);
  assert.equal(node('n_sweep').config.askQuestions, true);
  assert.notEqual(node('n_plan').config.askQuestions, true);
  assert.equal(node('n_sweep').config.awaitAll, true, 'Sweep waits for every wired input');
  for (const n of G.nodes) {
    for (const k of ['model', 'effort', 'engine']) {
      assert.equal(k in n, false, `${n.id}.${k}`);
      assert.equal(k in n.config, false, `${n.id}.config.${k}`);
    }
  }
});

test('wf_plans fingerprint: stable, and the current shape is not listed as a prior one', () => {
  assert.equal(shaperGraphFingerprint(G), 'n_end,n_plan,n_split,n_sweep,n_task|w1,w2,w3,w4,w5,w6,w7');
  // Geometry and config are not part of the shape.
  const moved = { nodes: G.nodes.map((n) => ({ ...n, x: n.x + 7, config: {} })), wires: G.wires };
  assert.equal(shaperGraphFingerprint(moved), shaperGraphFingerprint(G));
  assert.deepEqual([...SHAPER_SHIPPED_FINGERPRINTS], [], 'first ship: no prior shapes');
  assert.ok(Object.isFrozen(SHAPER_SHIPPED_FINGERPRINTS));
  assert.ok(!SHAPER_SHIPPED_FINGERPRINTS.includes(shaperGraphFingerprint(G)));
});
