// test/helpers/run-line-fixtures.mjs
// Graphs for the run page's one-line status bar and the step helpers under it (src/shared/graph/steps.mjs): every
// shipped workflow built the way a run builds it, and small hand graphs with a fix loop. Also runs to cut at a row
// (src/shared/run-line.mjs): the real ledger of run 0d95162d, hand ledgers, and the moments of the design sheets.
import { readFileSync } from 'node:fs';
import * as BUILTINS from '../../src/core/graph/builtin-workflows.mjs';
import { GRAPH_PRESENTATION_WORKFLOW } from '../../src/core/graph/presentation-workflow.mjs';
import { GRAPH_PROMO_VIDEO_WORKFLOW } from '../../src/core/graph/promo-video-workflow.mjs';
import { GRAPH_ARCHITECTURE_WORKFLOW } from '../../src/core/graph/architecture-workflow.mjs';
import { GRAPH_BUILD_PLAN_WORKFLOW } from '../../src/core/graph/build-plan-workflow.mjs';
import { GRAPH_SHAPER_WORKFLOW } from '../../src/core/graph/shaper-workflow.mjs';
import { SEED_TEMPLATES } from '../../src/core/graph/seed-templates.mjs';
import { buildGraphManifest } from '../../src/shared/graph/manifest.mjs';
import { loadAgentRegistry } from '../../src/core/agent-registry.mjs';
import { loadScriptRegistry } from '../../src/core/script-registry.mjs';

/**
 * Every shipped workflow template, one per id: the built-ins with a graph (the auto stub has none), the presentation,
 * promo video, architecture, Build the plan and Shaper (`wf_plans`) workflows, and the seed templates.
 * @returns {object[]}
 */
export function shippedGraphs() {
  const all = [
    ...Object.values(BUILTINS).filter((v) => v && typeof v === 'object' && typeof v.id === 'string' && Array.isArray(v.nodes)),
    GRAPH_PRESENTATION_WORKFLOW, GRAPH_PROMO_VIDEO_WORKFLOW, GRAPH_ARCHITECTURE_WORKFLOW,
    GRAPH_BUILD_PLAN_WORKFLOW, GRAPH_SHAPER_WORKFLOW,
    ...SEED_TEMPLATES,
  ];
  const byId = new Map();
  for (const tpl of all) if (!byId.has(tpl.id)) byId.set(tpl.id, tpl);
  return [...byId.values()];
}

let registries = null;
/** The shipped agents and scripts, no user folders and no plugins (built once). */
function shippedRegistries() {
  if (!registries) {
    const agents = loadAgentRegistry(undefined, { userAgentsDir: null, includePlugins: false });
    const scripts = loadScriptRegistry({ userScriptsDir: null, includePlugins: false, agentKeys: Object.keys(agents) });
    registries = { agents, scripts };
  }
  return registries;
}

/**
 * The manifest a run of the shipped workflow `id` carries. Built with the script registry: without it a script card
 * has no ports, and every loop wire leaving a script is lost.
 * @param {string} id
 * @returns {object}
 */
export function shipped(id) {
  const tpl = shippedGraphs().find((t) => t.id === id);
  if (!tpl) throw new Error(`no shipped workflow ${id}`);
  const { agents, scripts } = shippedRegistries();
  return buildGraphManifest(tpl, agents, { scripts });
}

const card = (id, kind, label, x, y) => ({ id, kind, label, x, y });
const wire = (id, from, to, loop = false) => ({
  id, from: { node: from, port: 'out' }, to: { node: to, port: loop ? 'fix' : 'in' }, loop,
});

/** Plan → Build → Review; Review → Fixer is the only loop wire and the only wire into Fixer; Fixer → Review is forward. */
export function fixer() {
  return { version: 2, graph: {
    nodes: [card('n_task', 'task', 'Task', 0, 0), card('n_plan', 'agent', 'Plan', 200, 0),
      card('n_build', 'agent', 'Build', 400, 0), card('n_review', 'agent', 'Review', 600, 0),
      card('n_fixer', 'agent', 'Fixer', 600, 200)],
    wires: [wire('w1', 'n_task', 'n_plan'), wire('w2', 'n_plan', 'n_build'), wire('w3', 'n_build', 'n_review'),
      wire('w4', 'n_review', 'n_fixer', true), wire('w5', 'n_fixer', 'n_review')],
  } };
}

/** Impl → Review; Review → Fix is the only loop wire and the only wire into Fix; Fix → Impl is forward. */
export function fixerFirst() {
  return { version: 2, graph: {
    nodes: [card('n_task', 'task', 'Task', 0, 0), card('n_impl', 'agent', 'Impl', 200, 0),
      card('n_review', 'agent', 'Review', 400, 0), card('n_fix', 'agent', 'Fix', 200, 200)],
    wires: [wire('w1', 'n_task', 'n_impl'), wire('w2', 'n_impl', 'n_review'), wire('w3', 'n_review', 'n_fix', true),
      wire('w4', 'n_fix', 'n_impl')],
  } };
}

/**
 * Run 0d95162d (the user workflow wf_refine-decompose-implement-review): its manifest and its 20 ledger rows, every
 * one done. Parsed on each call, so a test may change what it gets.
 * @returns {{stepper:object, steps:object[]}}
 */
export function pipeline() {
  return JSON.parse(readFileSync(new URL('../fixtures/run-line/pipeline.json', import.meta.url), 'utf8'));
}

const LEDGER_T0 = Date.parse('2026-11-20T10:00:00.000Z');

/**
 * Ledger rows from short specs: `{ node, status = 'done', wires = [], ...rest }` gives a `cycle` row of `node`, its
 * execution `x:<node>:<n>` counted per node, `ordinal` = `cycle` = n, started one minute after the row before, and a
 * trigger on `wires`. `rest` is applied last (a slice's fields, an own `executionId`, `trigger: undefined`).
 * @param {object[]} specs
 * @returns {object[]}
 */
export function ledger(specs) {
  const count = new Map();
  return specs.map(({ node, status = 'done', wires = [], ...rest }, i) => {
    const n = (count.get(node) || 0) + 1;
    count.set(node, n);
    return { executionId: `x:${node}:${n}`, nodeId: node, kind: 'cycle', ordinal: n, cycle: n, status,
      startedAt: new Date(LEDGER_T0 + i * 60000).toISOString(), trigger: { wireIds: [...wires], freshPorts: [] }, ...rest };
  });
}

/**
 * The run's state at one row of `fixture` (`{ stepper, steps }`): the rows up to and including it, that row's status
 * `over.row ?? 'start'`, and `active` the scheduler's entry for it (a slice's composite parent) unless `over.active`
 * names one. `wireDeliveries` counts, per loop wire of the manifest, the kept executions whose trigger holds it. The
 * other keys of `over` replace the state's own last.
 * @param {{stepper:object, steps:object[]}} fixture
 * @param {string} executionId
 * @param {object} [over]
 * @returns {object}
 */
export function at(fixture, executionId, over = {}) {
  const { row: rowStatus, active, ...rest } = over;
  const all = structuredClone(fixture.steps);
  const i = all.findIndex((r) => r.executionId === executionId);
  if (i < 0) throw new Error(`no row ${executionId} in the fixture`);
  const steps = all.slice(0, i + 1);
  const row = steps[i];
  row.status = rowStatus ?? 'start';
  const stepper = structuredClone(fixture.stepper);
  const wireDeliveries = {};
  for (const w of stepper.graph.wires) {
    if (!w.loop) continue;
    const execs = new Set(steps.filter((r) => r.trigger && r.trigger.wireIds.includes(w.id))
      .map((r) => r.parentExecutionId || r.executionId));
    wireDeliveries[w.id] = execs.size;
  }
  return {
    stepper, steps, status: 'running',
    active: active ?? [{ nodeId: row.nodeId, executionId: row.parentExecutionId || row.executionId }],
    tokens: {}, progressFacts: {}, wireDeliveries, gate: null, pendingQuestion: null, endReached: false,
    ...rest,
  };
}

/**
 * The Pipeline sheet's seven moments (design-spec §2.4.10) on run 0d95162d: refining, decomposing, building task 3
 * of 8, the first review, the fix it sent back, the second review, and the finished run.
 * @param {number} n 1..7
 * @returns {object}
 */
export function moment(n) {
  const p = pipeline();
  switch (n) {
    case 1: return at(p, 'x:n_refiner:1');
    case 2: return at(p, 'x:n_decomposer:1');
    case 3: return at(p, 'x:n_implementer:1:p1t3', { progressFacts: { tasks: { n_implementer: 8 } } });
    case 4: return at(p, 'x:n_reviewer:1');
    case 5: return at(p, 'x:n_implementer:2', {
      progressFacts: { tasks: { n_implementer: 8 }, reviews: { n_reviewer: { pass: 1, blocking: 2 } } } });
    case 6: return at(p, 'x:n_reviewer:2');
    case 7: return at(p, 'x:done:1', { row: 'done', status: 'done', active: [], endReached: true });
    default: throw new Error(`no moment ${n}`);
  }
}

/**
 * Task → n agents `n_s1`..`n_sn` → End on forward wires `w1`.., no loop.
 * @param {number} n
 * @param {string[]} [labels] the steps' labels, `Step i+1` for any missing
 * @returns {object} a v2 manifest
 */
export function chain(n, labels = []) {
  const ids = Array.from({ length: n }, (_, i) => `n_s${i + 1}`);
  const nodes = [card('n_task', 'task', 'Task', 0, 0),
    ...ids.map((id, i) => card(id, 'agent', labels[i] || `Step ${i + 1}`, 200 * (i + 1), 0)),
    card('n_end', 'end', 'End', 200 * (n + 1), 0)];
  const path = ['n_task', ...ids, 'n_end'];
  return { version: 2, graph: { nodes, wires: path.slice(1).map((to, i) => wire(`w${i + 1}`, path[i], to)) } };
}

const port = (id, extra = {}) => ({ id, type: 'md', required: false, loop: false, expands: false, ...extra });
const step = (id, label, progressStage, x, inputs = [port('in')]) => ({
  id, kind: 'agent', key: id.slice(2), label, x, y: 0, progressStage,
  ports: { inputs, outputs: [], await: false },
});
const link = (id, from, fromPort, to, toPort, extra = {}) => ({
  id, from: { node: from, port: fromPort }, to: { node: to, port: toPort }, loop: false, ...extra,
});

/**
 * The Nested sheet's graph (a loop inside a loop): Plan → Plan Review → Decompose → Implementation → Review
 * Implementation → Verifier → End, and both reviews send work back to Implementation through one OR card (`w8`,
 * `w9`; the OR → Implementation wire `w10` is a plain wire). Its ledger runs Verifier's send-back, then Review
 * Implementation's, then the Verifier again.
 * @returns {{stepper:object, steps:object[]}}
 */
export function nested() {
  const nodes = [
    card('n_task', 'task', 'Task', 0, 0),
    step('n_plan', 'Plan', 'plan', 200),
    step('n_planrev', 'Plan Review', 'plan', 400),
    step('n_decomp', 'Decompose', 'build', 600),
    step('n_impl', 'Implementation', 'build', 800,
      [port('in'), port('fix', { loop: true }), port('task', { type: 'json', expands: true })]),
    step('n_review', 'Review Implementation', 'review', 1000),
    step('n_verify', 'Verifier', 'review', 1200),
    card('n_or', 'or', 'OR', 1000, 200),
    card('n_end', 'end', 'End', 1400, 0),
  ];
  const wires = [
    link('w1', 'n_task', 'task', 'n_plan', 'in'),
    link('w2', 'n_plan', 'out', 'n_planrev', 'in'),
    link('w3', 'n_planrev', 'out', 'n_decomp', 'in'),
    link('w4', 'n_decomp', 'tasks', 'n_impl', 'task'),
    link('w5', 'n_impl', 'out', 'n_review', 'in'),
    link('w6', 'n_review', 'pass', 'n_verify', 'in'),
    link('w7', 'n_verify', 'pass', 'n_end', 'result'),
    link('w8', 'n_review', 'review', 'n_or', 'in1', { loop: true, maxCycles: 3 }),
    link('w9', 'n_verify', 'findings', 'n_or', 'in2', { loop: true, maxCycles: 3 }),
    link('w10', 'n_or', 'out', 'n_impl', 'fix'),
  ];
  const steps = ledger([
    { node: 'n_plan' }, { node: 'n_planrev' }, { node: 'n_decomp' }, { node: 'n_impl' }, { node: 'n_review' },
    { node: 'n_verify' }, { node: 'n_or', wires: ['w9'] }, { node: 'n_impl', wires: ['w10'] }, { node: 'n_review' },
    { node: 'n_or', wires: ['w8'] }, { node: 'n_impl', wires: ['w10'] }, { node: 'n_review' }, { node: 'n_verify' },
    { node: 'n_end' },
  ]);
  return { stepper: { version: 2, graph: { nodes, wires } }, steps };
}
