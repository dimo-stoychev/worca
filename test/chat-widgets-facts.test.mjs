// test/chat-widgets-facts.test.mjs — the one place that turns a run into widget facts (plan 02 C2, README S6).
// A neutral graph written here (O6, O7): no workflow of the product is a fixture. Every node carries
// `ports: { inputs, outputs, await }`, as the manifest does (`manifestPortsFn` reads `cell.ports.await` unguarded).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stepOrderOf, stepStatesOf, toStepState, runFactsOf, stepFactsOf, fileFactsOf, groupFactsOf, taskEntryOf, taskOfStepKey,
} from '../src/shared/chat-widgets/facts.mjs';
import { decorFromState } from '../ui/public/graph/run-decor.mjs';
import { checkRows } from './helpers/rows.mjs';

const OUT = { id: 'out', type: 'md', when: 'always' };
const node = (id, kind, label, inputs, outputs, extra = {}) => ({
  id, kind, key: kind === 'agent' ? `key_${id.slice(2)}` : null, x: 0, y: 0, label, color: '',
  ports: { inputs, outputs, await: kind === 'agent' }, ...extra,
});
const wire = (id, from, fromPort, to, toPort) => ({ id, from: { node: from, port: fromPort }, to: { node: to, port: toPort }, loop: false });

/** task → a → b (an `items` input that expands) → c → end. `extra` adds nodes' outputs and wires. */
function graph({ cOutputs = [OUT], aInputs = [{ id: 'in', type: 'md' }], wires = [], labels = {} } = {}) {
  return {
    version: 2, template: { id: 'wf_neutral', name: 'Neutral' },
    graph: {
      nodes: [
        node('n_task', 'task', 'Task', [], [{ id: 'task', type: 'md', when: 'always' }]),
        node('n_a', 'agent', labels.n_a ?? 'A', aInputs, [OUT]),
        node('n_b', 'agent', 'B', [{ id: 'items', type: 'md', expands: true }], [OUT]),
        node('n_c', 'agent', 'C', [{ id: 'in', type: 'md' }], cOutputs),
        node('n_end', 'end', 'End', [{ id: 'result', type: 'any' }], []),
      ],
      wires: [
        wire('w1', 'n_task', 'task', 'n_a', 'in'), wire('w2', 'n_a', 'out', 'n_b', 'items'),
        wire('w3', 'n_b', 'out', 'n_c', 'in'), wire('w4', 'n_c', 'out', 'n_end', 'result'), ...wires,
      ],
    },
  };
}
const NEUTRAL = graph();
const row = (nodeId, n, status, extra = {}) => ({ key: `x:${nodeId}:${n}`, executionId: `x:${nodeId}:${n}`, nodeId, status, ordinal: n, ...extra });
const slice = (nodeId, taskId, status) => ({ key: `x:${nodeId}:1:${taskId}`, executionId: `x:${nodeId}:1:${taskId}`, nodeId, kind: 'task',
  taskId, status, parentExecutionId: `x:${nodeId}:1`, title: taskId });
const active = (nodeId, n = 1) => ({ nodeId, executionId: `x:${nodeId}:${n}` });
const run = (over = {}) => ({ status: 'running', stepper: NEUTRAL, steps: [], active: [], progressFacts: { tasks: {}, reviews: {} },
  pendingQuestion: null, ...over });
const asObject = (map) => Object.fromEntries(map);

test('facts: stepOrderOf ranks the steps that do work', () => {
  assert.deepEqual(stepOrderOf(NEUTRAL), ['n_a', 'n_b', 'n_c']);
  // A loop wire from n_c back to n_a: a blocking output, as classifyLoops reads it.
  const loopA = graph({
    cOutputs: [OUT, { id: 'back', type: 'md', when: 'blocking' }],
    aInputs: [{ id: 'in', type: 'md' }, { id: 'fix', type: 'md', loop: true }],
    wires: [{ ...wire('w5', 'n_c', 'back', 'n_a', 'fix'), loop: true }],
  });
  assert.deepEqual(stepOrderOf(loopA), ['n_a', 'n_b', 'n_c']);
  // Δ6: task → n_b → n_a → n_c → end, a blocking loop n_c → n_b. Only the cut gives the run's order.
  const order = {
    version: 2, template: { id: 'wf_neutral2', name: 'Neutral 2' },
    graph: {
      nodes: [
        node('n_task', 'task', 'Task', [], [{ id: 'task', type: 'md', when: 'always' }]),
        node('n_a', 'agent', 'A', [{ id: 'in', type: 'md' }], [OUT]),
        node('n_b', 'agent', 'B', [{ id: 'in', type: 'md' }, { id: 'fix', type: 'md', loop: true }], [OUT]),
        node('n_c', 'agent', 'C', [{ id: 'in', type: 'md' }], [OUT, { id: 'back', type: 'md', when: 'blocking' }]),
        node('n_end', 'end', 'End', [{ id: 'result', type: 'any' }], []),
      ],
      wires: [
        wire('w1', 'n_task', 'task', 'n_b', 'in'), wire('w2', 'n_b', 'out', 'n_a', 'in'), wire('w3', 'n_a', 'out', 'n_c', 'in'),
        wire('w4', 'n_c', 'out', 'n_end', 'result'), { ...wire('w5', 'n_c', 'back', 'n_b', 'fix'), loop: true },
      ],
    },
  };
  assert.deepEqual(stepOrderOf(order), ['n_b', 'n_a', 'n_c']);
  // Ties by the workflow's own order: two steps on one rank keep their index.
  const tie = graph({ wires: [] });
  tie.graph.nodes.splice(1, 0, node('n_z', 'script', 'Z', [{ id: 'in', type: 'md' }], [OUT]));
  tie.graph.wires.push(wire('w9', 'n_task', 'task', 'n_z', 'in'));
  assert.deepEqual(stepOrderOf(tie), ['n_z', 'n_a', 'n_b', 'n_c']);
  assert.deepEqual(stepOrderOf({ version: 1, steps: [] }), []);
  assert.deepEqual(stepOrderOf(null), []);
});

test('facts: stepStatesOf agrees with decorFromState', async () => {
  const states = {
    'n_b in flight': run({ steps: [row('n_a', 1, 'done')], active: [active('n_b')] }),
    'a done run that never reached n_c': run({ status: 'done', steps: [row('n_a', 1, 'done'), row('n_b', 1, 'done')] }),
    'a paused last row': run({ status: 'paused', steps: [row('n_a', 1, 'done'), row('n_b', 1, 'paused')] }),
    'an error, then a newer execution of the same step in flight': run({
      steps: [row('n_a', 1, 'done'), row('n_b', 1, 'error'), row('n_b', 2, 'start')], active: [active('n_b', 2)],
    }),
    'an _execStep done row whose node is still listed active': run({ steps: [row('n_a', 1, 'done')], active: [active('n_a')] }),
    'a paused run, last row start, nothing active (Δ4)': run({ status: 'paused', steps: [row('n_a', 1, 'done'), row('n_b', 1, 'start')] }),
    'an error row after a done row': run({ status: 'error', steps: [row('n_a', 1, 'done'), row('n_b', 1, 'done'), row('n_b', 2, 'error')] }),
    'a stopped last row': run({ status: 'stopped', steps: [row('n_a', 1, 'stopped')] }),
    'bookends never count': run({ status: 'done', steps: [{ key: 'x:preflight:1', executionId: 'x:preflight:1', nodeId: 'n_c', status: 'done' },
      row('n_a', 1, 'done')] }),
    'a failed run, last row start, nothing active': run({ status: 'error', steps: [row('n_a', 1, 'done'), row('n_b', 1, 'start')] }),
    'a stopped run, last row start, nothing active': run({ status: 'stopped', steps: [row('n_a', 1, 'done'), row('n_b', 1, 'start')] }),
    'a done run, last row start, nothing active': run({ status: 'done', steps: [row('n_a', 1, 'done'), row('n_b', 1, 'start')] }),
    'an active entry whose own row is paused': run({ steps: [row('n_a', 1, 'done'), row('n_b', 1, 'paused')], active: [active('n_b')] }),
  };
  const want = {
    'n_b in flight': { n_a: 'done', n_b: 'working', n_c: 'waiting' },
    'a done run that never reached n_c': { n_a: 'done', n_b: 'done', n_c: 'skipped' },
    'a paused last row': { n_a: 'done', n_b: 'paused', n_c: 'waiting' },
    'an error, then a newer execution of the same step in flight': { n_a: 'done', n_b: 'working', n_c: 'waiting' },
    'an _execStep done row whose node is still listed active': { n_a: 'done', n_b: 'waiting', n_c: 'waiting' },
    'a paused run, last row start, nothing active (Δ4)': { n_a: 'done', n_b: 'stopped', n_c: 'waiting' },
    'an error row after a done row': { n_a: 'done', n_b: 'failed', n_c: 'waiting' },
    'a stopped last row': { n_a: 'stopped', n_b: 'waiting', n_c: 'waiting' },
    'bookends never count': { n_a: 'done', n_b: 'skipped', n_c: 'skipped' },
    'a failed run, last row start, nothing active': { n_a: 'done', n_b: 'stopped', n_c: 'waiting' },
    'a stopped run, last row start, nothing active': { n_a: 'done', n_b: 'stopped', n_c: 'waiting' },
    'a done run, last row start, nothing active': { n_a: 'done', n_b: 'stopped', n_c: 'skipped' },
    'an active entry whose own row is paused': { n_a: 'done', n_b: 'paused', n_c: 'waiting' },
  };
  await checkRows(Object.entries(states).map(([name, st]) => ({ name, run: () => {
    const decor = decorFromState(st).status;
    const ours = stepStatesOf(st);
    for (const id of stepOrderOf(st.stepper)) {
      assert.equal(ours.get(id), toStepState(decor[id]), `${id}: decor ${decor[id]}`);
    }
    assert.deepEqual(asObject(ours), want[name]);
  } })));
});

test('facts: a question marks its step', () => {
  const asked = stepStatesOf(run({ active: [active('n_a')], pendingQuestion: { nodeId: 'n_a' } }));
  assert.equal(asked.get('n_a'), 'needs-you');
  assert.equal(asked.get('n_b'), 'waiting');
  const two = run({ steps: [row('n_a', 1, 'done')], active: [active('n_b'), active('n_c')] });
  assert.deepEqual(asObject(stepStatesOf({ ...two, pendingQuestion: { questions: [] } })), { n_a: 'done', n_b: 'needs-you', n_c: 'needs-you' });
  assert.deepEqual(asObject(stepStatesOf({ ...two, pendingQuestion: { nodeId: 'n_c' } })), { n_a: 'done', n_b: 'working', n_c: 'needs-you' });
  assert.equal(stepStatesOf(run({ steps: [row('n_a', 1, 'done')], pendingQuestion: { nodeId: 'n_a' } })).get('n_a'), 'done',
    'only a working step is asked');
});

test('facts: runFactsOf', () => {
  const st = run({ stepper: graph({ labels: { n_a: 'Implement' } }), active: [active('n_a')] });
  assert.deepEqual(runFactsOf({ id: 'a1b2c3d4', title: 'Build it', run: st }), { id: 'a1b2c3d4', title: 'Build it', state: 'working', step: 'Implement' });
  const asks = runFactsOf({ id: 'a1b2c3d4', title: 'T', run: { ...st, pendingQuestion: { nodeId: 'n_a' } } });
  assert.equal(asks.state, 'needs-you');
  assert.equal(asks.step, null, 'the step names only a working run');
  assert.equal(runFactsOf({ id: 'x', title: 'T', run: run({ status: 'done', steps: [row('n_a', 1, 'done')] }) }).state, 'ready');
  assert.equal(runFactsOf({ id: 'x', title: 'T', run: run({ status: 'error', steps: [row('n_a', 1, 'error')] }) }).state, 'failed');
  assert.equal(runFactsOf({ id: 'x', title: 'T', run: run({ status: 'stopped', steps: [row('n_a', 1, 'stopped')] }) }).state, 'stopped');
  // The first active node that is a step: a flow card in `active` is passed over.
  const flow = runFactsOf({ id: 'x', title: 'T', run: run({ steps: [row('n_a', 1, 'done')], active: [active('n_task'), active('n_b')] }) });
  assert.equal(flow.step, 'B');
});

test('facts: a step that runs once per item', () => {
  const entries = [
    { id: 'p1t1', phaseOrdinal: 1, taskIndex: 1, title: 'Roles and permissions', nodeId: 'x:n_b:1:p1t1', status: 'pending' },
    { id: 'p1t2', phaseOrdinal: 1, taskIndex: 2, title: 'Invites', nodeId: 'x:n_b:1:p1t2', status: 'running' },
    { id: 'p2t1', phaseOrdinal: 2, taskIndex: 1, title: 'Billing data', nodeId: 'x:n_b:1:p2t1', status: 'pending' },
    { id: 'p2t2', phaseOrdinal: 2, taskIndex: 2, title: 'Billing page', nodeId: 'x:n_b:1:p2t2', status: 'pending' },
  ].map(taskEntryOf);
  // p1t1 has two ledger rows: its LAST row is the one that counts (Δ2).
  const st = run({
    steps: [row('n_a', 1, 'done'), slice('n_b', 'p1t1', 'start'), slice('n_b', 'p1t1', 'done'), slice('n_b', 'p1t2', 'start')],
    active: [active('n_b')], progressFacts: { tasks: { n_b: 4 }, reviews: {} },
  });
  const facts = stepFactsOf(st, { tasks: entries });
  assert.deepEqual(facts.map((s) => s.name), ['A', 'B', 'C']);
  assert.deepEqual(facts[1], {
    name: 'B', state: 'working', count: { done: 1, total: 4 },
    items: [{ title: 'Roles and permissions', state: 'done' }, { title: 'Invites', state: 'working' },
      { title: 'Billing data', state: 'waiting' }, { title: 'Billing page', state: 'waiting' }],
  });
  assert.deepEqual(facts[0], { name: 'A', state: 'done', count: null, items: null });
  assert.deepEqual(facts[2], { name: 'C', state: 'waiting', count: null, items: null });
  // Before the expansion: nothing names n_b.
  const before = stepFactsOf(run({ steps: [row('n_a', 1, 'done')], active: [active('n_b')] }), { tasks: [] });
  assert.deepEqual(before[1], { name: 'B', state: 'working', count: null, items: null });
  // Δ5: tasks null → items null, the count from the facts and the ledger.
  const noTasks = stepFactsOf(st);
  assert.deepEqual(noTasks[1], { name: 'B', state: 'working', count: { done: 1, total: 4 }, items: null });
  // `tasks` alone names it, and the larger total wins.
  const more = stepFactsOf({ ...st, progressFacts: { tasks: {}, reviews: {} } }, { tasks: entries });
  assert.deepEqual(more[1].count, { done: 1, total: 4 });
  const bigger = stepFactsOf({ ...st, progressFacts: { tasks: { n_b: 6 }, reviews: {} } }, { tasks: entries });
  assert.deepEqual(bigger[1].count, { done: 1, total: 6 });
  // An entry's own word when the ledger has no row for it; an error row reads failed.
  const failed = stepFactsOf({ ...st, steps: [...st.steps, slice('n_b', 'p2t1', 'error')] },
    { tasks: entries.map((e) => (e.id === 'p2t2' ? { ...e, status: 'done' } : e)) });
  assert.deepEqual(failed[1].items.map((i) => i.state), ['done', 'working', 'failed', 'done']);
  assert.deepEqual(failed[1].count, { done: 2, total: 4 });
  // A label-less step is named by its key, then its id.
  const unnamed = graph();
  unnamed.graph.nodes[1] = { ...unnamed.graph.nodes[1], label: '' };
  assert.equal(stepFactsOf(run({ stepper: unnamed }))[0].name, 'key_a');
  assert.deepEqual(stepFactsOf(run({ stepper: { version: 1 } })), []);
});

test('facts: a step with an expands input but no wire into it runs once', () => {
  const g = graph();
  g.graph.wires = g.graph.wires.filter((w) => w.id !== 'w2');
  const st = run({ stepper: g, progressFacts: { tasks: { n_b: 4 }, reviews: {} } });
  assert.deepEqual(stepFactsOf(st, { tasks: [] }).find((s) => s.name === 'B'), { name: 'B', state: 'waiting', count: null, items: null });
  // The same step with its wire counts from the facts.
  assert.deepEqual(stepFactsOf({ ...st, stepper: NEUTRAL }, { tasks: [] })[1].count, { done: 0, total: 4 });
});

test('facts: taskOfStepKey names the task a file\'s step key is of; a step\'s own key and junk name none (C10)', () => {
  assert.deepEqual(taskOfStepKey('x:n_plan:1:p1t1'), { node: 'n_plan', task: 'p1t1' });
  assert.deepEqual(taskOfStepKey('x:n_plan:3:p2t4'), { node: 'n_plan', task: 'p2t4' }, 'any cycle');
  assert.equal(taskOfStepKey('x:n_split:1'), null, 'a step\'s own key');
  for (const junk of [null, undefined, '', 'p1t1', 'x:n_plan', 'x:n_plan:one:p1t1', 'y:n_plan:1:p1t1', 42, {}]) {
    assert.equal(taskOfStepKey(junk), null, String(junk));
  }
});

test('facts: taskEntryOf takes the node out of the execution id', () => {
  assert.deepEqual(taskEntryOf({ id: 'p1t1', phaseOrdinal: 1, taskIndex: 1, title: 'Roles', nodeId: 'x:n_b:1:p1t1', status: 'running' }),
    { node: 'n_b', id: 'p1t1', title: 'Roles', phase: 1, status: 'running' });
  assert.equal(taskEntryOf({ id: 'p1t1', nodeId: 'n_b', status: 'pending' }).node, 'n_b');
  assert.equal(taskEntryOf({ id: 'p1t1', title: null, nodeId: 'n_b', status: 'pending' }).title, 'p1t1');
  assert.equal(taskEntryOf({ id: 'p1t1', nodeId: 'x:n_b:12:p3t4', status: 'pending' }).node, 'n_b');
});

test('facts: toStepState maps every run, step, decor and engine word', async () => {
  const want = {
    starting: 'working', working: 'working', running: 'working', active: 'working', 'needs-you': 'needs-you',
    ready: 'done', 'in-review': 'done', merged: 'done', done: 'done', failed: 'failed', error: 'failed',
    pending: 'waiting', waiting: 'waiting', paused: 'paused', stopped: 'stopped', skipped: 'skipped', canceled: 'canceled',
    start: null, bogus: null, '': null, toString: null,
  };
  await checkRows(Object.entries(want).map(([word, state]) => ({ name: word, run: () => assert.equal(toStepState(word), state) })));
  assert.equal(toStepState(undefined), null);
});

test('facts: fileFactsOf', () => {
  assert.deepEqual(fileFactsOf([{ relPath: 'p1t1-plan.md' }, { relPath: 'tasks/p1-t1-roles.md' }]),
    [{ path: 'p1t1-plan.md', name: 'p1t1-plan.md' }, { path: 'tasks/p1-t1-roles.md', name: 'p1-t1-roles.md' }]);
  assert.deepEqual(fileFactsOf([]), []);
});

test('facts: groupFactsOf prefers the live run', () => {
  const view = {
    id: 'seq_5b7c9d1e0f12', title: 'Build team accounts', state: 'working', done: 0, total: 3,
    pr: { open: 'draft' }, stop: null, canceledAt: null, endedAt: null,
    members: [
      { position: 1, title: 'Roles and permissions', state: 'waiting', run: 'a1b2c3d4', dependsOn: [], attempts: 1 },
      { position: 2, title: 'Invites', state: 'done', run: 'b2c3d4e5', dependsOn: [1], attempts: 1 },
      { position: 3, title: 'Billing', state: 'skipped', run: null, dependsOn: [2], attempts: 0 },
    ],
  };
  const live = groupFactsOf(view, { runState: (id) => (id === 'a1b2c3d4' ? 'working' : undefined) });
  assert.deepEqual(live, {
    id: 'seq_5b7c9d1e0f12', title: 'Build team accounts', state: 'working', done: 1, total: 3,
    members: [{ title: 'Roles and permissions', state: 'working', run: 'a1b2c3d4' }, { title: 'Invites', state: 'done', run: 'b2c3d4e5' },
      { title: 'Billing', state: 'skipped', run: null }],
  });
  const stale = groupFactsOf(view);
  assert.equal(stale.members[0].state, 'waiting');
  assert.equal(stale.members[2].state, 'skipped');
  assert.equal(groupFactsOf(view, { runState: () => 'ready' }).done, 2, 'a live finished run counts as done');
  assert.equal(groupFactsOf({ ...view, state: 'needs-you' }).state, 'needs-you', 'the sequence\'s state is taken as it is');
});

test('facts: a growing sequence counts its build runs only, and reads planning until its plans became runs (chat flow C15)', () => {
  const planner = { position: 1, title: 'Plan team accounts', state: 'done', run: 'a1b2c3d4', dependsOn: [], attempts: 1, plans: true };
  const before = { id: 'seq_5b7c9d1e0f12', title: 'Build team accounts', state: 'working', stop: null, canceledAt: null, endedAt: null,
    grow: { state: 'pending', workflowId: 'wf_build_plan' }, members: [{ ...planner, state: 'working' }] };
  assert.deepEqual(groupFactsOf(before), { id: 'seq_5b7c9d1e0f12', title: 'Build team accounts', state: 'working', done: 0, total: 0,
    planning: true, members: [{ title: 'Plan team accounts', state: 'working', run: 'a1b2c3d4', plans: true }] });
  assert.equal(groupFactsOf({ ...before, state: 'stopped', grow: { state: 'held', reason: 'open-plans' } }).planning, true,
    'a growth stop is still before its growth');
  const grown = { ...before, grow: { state: 'done', workflowId: 'wf_build_plan', plans: 2 }, members: [planner,
    { position: 2, title: 'Roles', state: 'done', run: 'b2c3d4e5', dependsOn: [], attempts: 1 },
    { position: 3, title: 'Invites', state: 'waiting', run: null, dependsOn: [2], attempts: 0 }] };
  const f = groupFactsOf(grown);
  assert.deepEqual([f.done, f.total, 'planning' in f], [1, 2, false], 'the planning run is done but not counted');
  assert.deepEqual(f.members.map((m) => [m.title, m.plans === true]), [['Plan team accounts', true], ['Roles', false], ['Invites', false]]);
  assert.equal('plans' in f.members[1], false, 'a build run carries no plans key');
});
