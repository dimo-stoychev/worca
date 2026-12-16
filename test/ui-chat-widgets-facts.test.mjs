// test/ui-chat-widgets-facts.test.mjs — the browser's facts for a chat's bound widget rows (plan 02 C9, 02-2b): a run
// the tab holds comes from the live run store; one it does not hold is read once over REST; a finished run's steps
// come from the server; a run's files are read again a moment after its artifact frames. A fake run store and `fetch`,
// a neutral graph (O6, O7), mocked `setTimeout` for the debounce and the re-read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWidgetFacts } from '../ui/public/chat/widget-facts.mjs';

const P = '3f9a1c2e';
const Q = 'c3d4e5f6';
const OUT = { id: 'out', type: 'md', when: 'always' };
const node = (id, kind, label, inputs, outputs) => ({
  id, kind, key: kind === 'agent' ? `key_${id.slice(2)}` : null, x: 0, y: 0, label, color: '',
  ports: { inputs, outputs, await: kind === 'agent' },
});
const wire = (id, from, fromPort, to, toPort) => ({ id, from: { node: from, port: fromPort }, to: { node: to, port: toPort }, loop: false });
/** task → a → b → c → end. */
const NEUTRAL = {
  version: 2, template: { id: 'wf_neutral', name: 'Neutral' },
  graph: {
    nodes: [
      node('n_task', 'task', 'Task', [], [{ id: 'task', type: 'md', when: 'always' }]),
      node('n_a', 'agent', 'A', [{ id: 'in', type: 'md' }], [OUT]),
      node('n_b', 'agent', 'B', [{ id: 'in', type: 'md' }], [OUT]),
      node('n_c', 'agent', 'C', [{ id: 'in', type: 'md' }], [OUT]),
      node('n_end', 'end', 'End', [{ id: 'result', type: 'any' }], []),
    ],
    wires: [
      wire('w1', 'n_task', 'task', 'n_a', 'in'), wire('w2', 'n_a', 'out', 'n_b', 'in'),
      wire('w3', 'n_b', 'out', 'n_c', 'in'), wire('w4', 'n_c', 'out', 'n_end', 'result'),
    ],
  },
};
const row = (nodeId, status) => ({ key: `x:${nodeId}:1`, executionId: `x:${nodeId}:1`, nodeId, status, ordinal: 1 });
const DONE_ROWS = [row('n_a', 'done'), row('n_b', 'done'), row('n_c', 'done')];

/** A live snapshot as app.js askRunSnapshot gives it (only what the facts read). */
const held = (over = {}, run = {}) => {
  const status = over.status || 'running';
  return {
    source: 'live', runId: 'r1', pipelineId: P, title: 'Build it', projectKey: null, workspaceId: null, status,
    terminal: ['done', 'stopped', 'error'].includes(status), ...over,
    run: { status, stepper: NEUTRAL, steps: [row('n_a', 'start')], active: [{ nodeId: 'n_a', executionId: 'x:n_a:1' }], ...run },
  };
};
/** A REST detail state (artifacts.mjs rowToState, only what snapshotFromState and the facts read). */
const restState = (over = {}) => ({
  id: P, title: 'Saved run', status: 'running', projectKey: 'proj-0001', target: 'project', stepper: NEUTRAL,
  steps: [row('n_a', 'done'), row('n_b', 'start')], active: [{ nodeId: 'n_b', executionId: 'x:n_b:1' }], ...over,
});

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const flush = async (n = 10) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

function store(snaps = []) {
  const byRun = new Map(snaps.map((s) => [s.runId, s]));
  const subs = new Set();
  return {
    byRun, subs,
    get: (runId) => byRun.get(runId) || null,
    byPipeline: (pid) => [...byRun.values()].find((s) => s.pipelineId === pid) || null,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    poke(runId, type) { for (const fn of [...subs]) fn(runId, type); },
  };
}

/** `answers[url]` is a response or a function of the call count; any other URL answers 404. */
function rig({ snaps = [], answers = {} } = {}) {
  const runStore = store(snaps);
  const calls = [];
  const fetch = async (url) => {
    calls.push(String(url));
    const a = answers[String(url)];
    const n = calls.filter((c) => c === String(url)).length;
    const ans = typeof a === 'function' ? a(n) : a;
    return ans || json(404, { error: 'not found' });
  };
  let changes = 0;
  const facts = createWidgetFacts({ runStore, fetch, now: () => 1_000_000, onChange: () => { changes += 1; } });
  return { runStore, calls, facts, answers, changes: () => changes };
}
const runUrl = (id) => `/api/ask/runs/${id}`;
const filesUrl = (id) => `/api/runs/${id}/artifacts`;

test('facts: a held run comes from the store, with no request', async () => {
  const r = rig({ snaps: [held()] });
  r.facts.want([{ kind: 'run', id: P }, { kind: 'steps', id: P }]);
  assert.deepEqual(r.facts.facts('run', P), { id: P, title: 'Build it', state: 'working', step: 'A' });
  assert.deepEqual(r.facts.facts('steps', P).map((s) => [s.name, s.state]), [['A', 'working'], ['B', 'waiting'], ['C', 'waiting']]);
  await flush();
  assert.deepEqual(r.calls, []);
  // A move of the held run reads at once: the store is the truth.
  r.runStore.byRun.set('r1', held({ status: 'done' }, { steps: DONE_ROWS, active: [] }));
  assert.equal(r.facts.facts('run', P).state, 'ready');
  assert.deepEqual(r.calls, [], 'a run the tab holds is never asked');
  r.facts.destroy();
});

test('facts: a run the tab does not hold is read once; 404 is gone', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rig({ answers: { [runUrl(P)]: json(200, { state: restState(), live: null, extras: null }) } });
  r.facts.want([{ kind: 'run', id: P }, { kind: 'steps', id: P }, { kind: 'run', id: Q }]);
  assert.equal(r.facts.facts('run', P), undefined, 'not loaded yet');
  assert.equal(r.facts.facts('steps', P), undefined);
  await flush();
  assert.deepEqual(r.calls, [runUrl(P), runUrl(Q)], 'one request per run, run and steps share it');
  assert.ok(r.changes() >= 1, 'the answer tells the column');
  assert.deepEqual(r.facts.facts('run', P), { id: P, title: 'Saved run', state: 'working', step: 'B' });
  assert.deepEqual(r.facts.facts('steps', P).map((s) => s.state), ['done', 'working', 'waiting']);
  assert.equal(r.facts.facts('run', Q), null, '404: gone');
  r.facts.want([{ kind: 'run', id: P }, { kind: 'run', id: Q }]);
  r.facts.facts('run', P);
  r.facts.facts('run', Q);
  await flush();
  assert.equal(r.calls.length, 2, 'asked once, not on every paint');
  // A REST answer that is not terminal is read again every rehydrateMs while wanted.
  t.mock.timers.tick(29_999);
  await flush();
  assert.equal(r.calls.length, 2);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(r.calls.slice(2), [runUrl(P)], 'the running run is read again; the gone one is not');
  // Dropped from memory once unwanted: wanted again, it is read again.
  r.facts.want([]);
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(r.calls.length, 3, 'no re-read for a run no card binds');
  r.facts.want([{ kind: 'run', id: Q }]);
  assert.equal(r.facts.facts('run', Q), undefined, 'forgotten');
  await flush();
  assert.equal(r.calls.at(-1), runUrl(Q));
  r.facts.destroy();
});

test('facts: a finished run\'s steps come from the server', async () => {
  // After a reload the tab holds the hello stub: status done, no steps.
  const stub = held({ status: 'done' }, { steps: [], active: [] });
  const r = rig({
    snaps: [stub],
    answers: { [runUrl(P)]: (n) => json(200, { state: restState({ status: n === 1 ? 'done' : 'stopped', steps: DONE_ROWS, active: [] }) }) },
  });
  r.facts.want([{ kind: 'steps', id: P }, { kind: 'run', id: P }]);
  assert.equal(r.facts.facts('steps', P), undefined, 'not the stub\'s "skipped" steps while the server answers');
  assert.equal(r.facts.facts('run', P).state, 'ready', 'the run itself is the store\'s');
  await flush();
  assert.deepEqual(r.calls, [runUrl(P)]);
  assert.deepEqual(r.facts.facts('steps', P).map((s) => s.state), ['done', 'done', 'done']);
  r.facts.facts('steps', P);
  await flush();
  assert.equal(r.calls.length, 1, 'read once per terminal status');
  r.runStore.byRun.set('r1', held({ status: 'stopped' }, { steps: [], active: [] }));
  r.facts.facts('steps', P);
  await flush();
  assert.deepEqual(r.calls, [runUrl(P), runUrl(P)], 'a new terminal status reads again');
  // A live run's steps are the store's again.
  r.runStore.byRun.set('r1', held());
  assert.deepEqual(r.facts.facts('steps', P).map((s) => s.state), ['working', 'waiting', 'waiting']);
  await flush();
  assert.equal(r.calls.length, 2);
  r.facts.destroy();
});

test('facts: files are read again 400ms after an artifact frame, once for three frames', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let files = [{ relPath: 'plans/p1t1-plan.md' }];
  const r = rig({
    snaps: [held()],
    answers: { [filesUrl(P)]: () => json(200, { artifacts: files, nextOffset: null }) },
  });
  r.facts.want([{ kind: 'files', id: P }, { kind: 'files', id: Q }]);
  assert.equal(r.facts.facts('files', P), undefined);
  await flush();
  assert.deepEqual(r.calls, [filesUrl(P), filesUrl(Q)], 'one page each');
  assert.deepEqual(r.facts.facts('files', P), [{ path: 'plans/p1t1-plan.md', name: 'p1t1-plan.md' }]);
  assert.equal(r.facts.facts('files', Q), null, '404: gone');
  files = [...files, { relPath: 'plans/p1t2-plan.md' }];
  r.runStore.poke('r1', 'artifact');
  t.mock.timers.tick(200);
  r.runStore.poke('r1', 'artifact-gone');
  t.mock.timers.tick(200);
  r.runStore.poke('r1', 'done');
  t.mock.timers.tick(399);
  await flush();
  assert.equal(r.calls.length, 2, 'nothing until 400ms after the last frame');
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(r.calls.slice(2), [filesUrl(P)], 'read once for three frames');
  assert.deepEqual(r.facts.facts('files', P).map((f) => f.name), ['p1t1-plan.md', 'p1t2-plan.md']);
  // A state frame does not read the files again.
  r.runStore.poke('r1', 'state');
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(r.calls.length, 3);
  // A frame whose debounce ends while a read is out reads once more when that read answers.
  let release;
  const held4 = new Promise((res) => { release = res; });
  r.runStore.poke('r1', 'artifact');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.calls.length, 4);
  files = [...files, { relPath: 'plans/p1t3-plan.md' }];
  const first = r.calls.length;
  // Hold the next answer: the read is out when the next frame's debounce ends.
  const answers = r.answers;
  answers[filesUrl(P)] = () => held4.then(() => json(200, { artifacts: files, nextOffset: null }));
  r.runStore.poke('r1', 'artifact');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.calls.length, first + 1, 'the read is out');
  r.runStore.poke('r1', 'artifact');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.calls.length, first + 1, 'no second read while one is out');
  answers[filesUrl(P)] = () => json(200, { artifacts: files, nextOffset: null });
  release();
  await flush();
  assert.equal(r.calls.length, first + 2, 'read once more after the answer');
  r.facts.destroy();
});

test('facts: log frames change nothing; an unwanted run\'s frames change nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const other = { ...held(), runId: 'r2', pipelineId: Q };
  const r = rig({ snaps: [held(), other], answers: { [filesUrl(P)]: json(200, { artifacts: [] }) } });
  r.facts.want([{ kind: 'run', id: P }, { kind: 'files', id: P }]);
  await flush();
  const base = r.changes();
  const asked = r.calls.length;
  r.runStore.poke('r1', 'log');
  r.runStore.poke('r2', 'state');
  r.runStore.poke('r2', 'artifact');
  r.runStore.poke(null, 'hello');
  r.runStore.poke('r9', 'state');
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(r.changes(), base, 'no change');
  assert.equal(r.calls.length, asked, 'no request');
  // A frame of a wanted run tells the column once per microtask.
  r.runStore.poke('r1', 'state');
  r.runStore.poke('r1', 'state');
  r.runStore.poke('r1', 'question');
  await flush();
  assert.equal(r.changes(), base + 1);
  // Destroyed: no listener, no timer.
  r.facts.destroy();
  assert.equal(r.runStore.subs.size, 0);
  r.runStore.poke('r1', 'state');
  await flush();
  assert.equal(r.changes(), base + 1);
});

test('facts: refOf gives the project key once known', async () => {
  const r = rig({
    snaps: [{ ...held(), runId: 'r2', pipelineId: Q, workspaceId: null }],
    answers: { [runUrl(P)]: json(200, { state: restState({ status: 'done', steps: DONE_ROWS, active: [] }), live: null }) },
  });
  r.facts.want([{ kind: 'run', id: P }, { kind: 'run', id: Q }]);
  assert.equal(r.facts.refOf(P), null, 'nothing known yet');
  assert.deepEqual(r.facts.refOf(Q), { pipelineId: Q, runId: 'r2' }, 'the tab\'s run');
  await flush();
  assert.deepEqual(r.facts.refOf(P), { pipelineId: P, projectKey: 'proj-0001' });
  r.facts.destroy();
});

test('facts: a failed run read is asked again on its own and repaints (a 500, then a thrown fetch)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ok = json(200, { state: restState(), live: null });
  let thrown = 0;
  const r = rig({ answers: { [runUrl(P)]: (n) => (n === 1 ? json(500, { error: 'boom' }) : ok) } });
  r.answers[runUrl(Q)] = (n) => { if (n === 1) { thrown += 1; throw new Error('offline'); } return ok; };
  r.facts.want([{ kind: 'run', id: P }, { kind: 'steps', id: P }, { kind: 'run', id: Q }]);
  await flush();
  assert.equal(thrown, 1);
  assert.equal(r.facts.facts('run', P), undefined, 'the failure keeps "not loaded"');
  assert.equal(r.calls.length, 2);
  // A paint inside the rest asks nothing.
  r.facts.facts('steps', P);
  r.facts.facts('run', Q);
  await flush();
  assert.equal(r.calls.length, 2);
  const before = r.changes();
  t.mock.timers.tick(29_999);
  await flush();
  assert.equal(r.calls.length, 2);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(r.calls.slice(2).sort(), [runUrl(P), runUrl(Q)].sort(), 'read again with no outside paint');
  assert.ok(r.changes() > before, 'and the column hears of it');
  assert.equal(r.facts.facts('run', P).state, 'working');
  assert.equal(r.facts.facts('run', Q).state, 'working');
  r.facts.destroy();
});

test('facts: a failing files read, repainted on each change as the column does, is asked once until its retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  let f = null;
  const fetch = async (url) => { calls.push(String(url)); return json(500, { error: 'boom' }); };
  f = createWidgetFacts({ runStore: store(), fetch, now: () => 1_000_000, onChange: () => f.facts('files', P) });
  f.want([{ kind: 'files', id: P }]);
  await flush(200);
  const n = calls.length;
  // Destroy before asserting: a read loop would keep the file alive.
  f.destroy();
  assert.equal(n, 1, `one GET, not a loop (${n})`);
  assert.deepEqual(calls, [filesUrl(P)]);
});

test('facts: retries back off, and again() asks a failed read at once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let up = false;
  const r = rig({ answers: { [runUrl(P)]: () => (up ? json(200, { state: restState(), live: null }) : json(503, {})),
    [filesUrl(P)]: () => (up ? json(200, { artifacts: [{ relPath: 'a.md' }] }) : json(503, {})) } });
  r.facts.want([{ kind: 'run', id: P }, { kind: 'files', id: P }]);
  await flush();
  assert.equal(r.calls.length, 2);
  t.mock.timers.tick(30_000);
  await flush();
  assert.equal(r.calls.length, 4, 'first retry after rehydrateMs');
  t.mock.timers.tick(59_999);
  await flush();
  assert.equal(r.calls.length, 4, 'the second waits twice as long');
  t.mock.timers.tick(1);
  await flush();
  assert.equal(r.calls.length, 6);
  up = true;
  r.facts.again();
  await flush();
  assert.equal(r.calls.length, 8, 'again() reads both now');
  assert.equal(r.facts.facts('run', P).state, 'working');
  assert.deepEqual(r.facts.facts('files', P), [{ path: 'a.md', name: 'a.md' }]);
  t.mock.timers.tick(240_000);
  await flush();
  assert.ok(r.calls.slice(8).every((u) => u === runUrl(P)), 'no retry left: only the running run\'s re-read');
  r.facts.again();
  await flush();
  assert.ok(!r.calls.slice(8).includes(filesUrl(P)), 'again() reads only what failed');
  r.facts.destroy();
});

test('facts: a finished run whose server read fails never reads every step Skipped', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stub = held({ status: 'done' }, { steps: [], active: [] });
  let up = false;
  const r = rig({ snaps: [stub],
    answers: { [runUrl(P)]: () => (up ? json(200, { state: restState({ status: 'done', steps: DONE_ROWS, active: [] }) }) : json(500, {})) } });
  r.facts.want([{ kind: 'steps', id: P }]);
  await flush();
  assert.equal(r.calls.length, 1);
  assert.equal(r.facts.facts('steps', P), undefined, 'not the stub\'s steps');
  up = true;
  t.mock.timers.tick(30_000);
  await flush();
  assert.equal(r.calls.length, 2);
  assert.deepEqual(r.facts.facts('steps', P).map((s) => s.state), ['done', 'done', 'done']);
  r.facts.destroy();
});

test('facts: a run that just ended keeps the steps the tab saw while the server is read', async () => {
  let release;
  const gate = new Promise((res) => { release = res; });
  const r = rig({ snaps: [held()],
    answers: { [runUrl(P)]: () => gate.then(() => json(200, { state: restState({ status: 'done', steps: DONE_ROWS, active: [] }) })) } });
  r.facts.want([{ kind: 'steps', id: P }]);
  assert.deepEqual(r.facts.facts('steps', P).map((s) => s.state), ['working', 'waiting', 'waiting']);
  r.runStore.byRun.set('r1', held({ status: 'done' }, { steps: [row('n_a', 'done'), row('n_b', 'done')], active: [] }));
  assert.deepEqual(r.facts.facts('steps', P).map((s) => s.state), ['done', 'done', 'skipped'], 'the tab\'s steps, not one "…" row');
  await flush();
  assert.deepEqual(r.calls, [runUrl(P)]);
  release();
  await flush();
  assert.deepEqual(r.facts.facts('steps', P).map((s) => s.state), ['done', 'done', 'done'], 'then the server\'s');
  r.facts.destroy();
});

// ---- 02-4: the items of a step that runs once per item, and a run sequence ----

/** The neutral graph with `n_b` running once per item: its input expands and is wired from `n_a`. */
const EXPANDING = {
  ...NEUTRAL,
  graph: {
    ...NEUTRAL.graph,
    nodes: NEUTRAL.graph.nodes.map((n) => (n.id === 'n_b' ? { ...n, ports: { ...n.ports, inputs: [{ id: 'in', type: 'md', expands: true }] } } : n)),
  },
};
const tasksUrl = (id) => `/api/runs/${id}/tasks`;
const entry = (id, title, status) => ({ node: 'n_b', id, title, phase: 1, status });

test('facts: the tasks are read when a count appears and when its total changes', async () => {
  let tasks = [entry('p1t1', 'Roles and permissions', 'running'), entry('p1t2', 'Invites', 'pending'),
    entry('p1t3', 'Billing data', 'pending'), entry('p1t4', 'Billing page', 'pending')];
  const live = held({}, { stepper: EXPANDING, steps: [row('n_a', 'done'), row('n_b', 'start')], active: [{ nodeId: 'n_b', executionId: 'x:n_b:1' }] });
  const r = rig({ snaps: [live], answers: { [tasksUrl(P)]: () => json(200, { tasks }) } });
  r.facts.want([{ kind: 'steps', id: P }]);
  const stepB = () => r.facts.facts('steps', P)[1];
  assert.equal(stepB().count, null, 'no count yet: the step has not expanded');
  await flush();
  assert.deepEqual(r.calls, [], 'so no tasks are read');
  // The run splits n_b into 4: the count appears, and the tasks are read once.
  live.run = { ...live.run, progressFacts: { tasks: { n_b: 4 } } };
  assert.deepEqual(stepB(), { name: 'B', state: 'working', count: { done: 0, total: 4 }, items: null }, 'the count before the items');
  stepB();
  await flush();
  assert.deepEqual(r.calls, [tasksUrl(P)], 'read once');
  assert.ok(r.changes() >= 1, 'their answer repaints');
  assert.deepEqual(stepB().items, [
    { title: 'Roles and permissions', state: 'working' }, { title: 'Invites', state: 'waiting' },
    { title: 'Billing data', state: 'waiting' }, { title: 'Billing page', state: 'waiting' },
  ], 'every item, started or not');
  for (let i = 0; i < 3; i++) stepB();
  r.runStore.poke('r1', 'state');
  await flush();
  assert.equal(r.calls.length, 1, 'the same total is not read again');
  // The total changes: read again.
  tasks = [...tasks, entry('p1t5', 'Exports', 'pending')];
  live.run = { ...live.run, progressFacts: { tasks: { n_b: 5 } } };
  stepB();
  await flush();
  assert.deepEqual(r.calls, [tasksUrl(P), tasksUrl(P)]);
  assert.equal(stepB().items.length, 5);
  assert.deepEqual(stepB().count, { done: 0, total: 5 });
  r.facts.destroy();
});

test('facts: a total that changes while the tasks read is out is read again once that read answers', async () => {
  let release;
  const first = new Promise((res) => { release = res; });
  const four = [1, 2, 3, 4].map((i) => entry(`p1t${i}`, `Item ${i}`, 'pending'));
  const five = [...four, entry('p1t5', 'Item 5', 'pending')];
  const live = held({}, { stepper: EXPANDING, steps: [row('n_a', 'done'), row('n_b', 'start')], active: [{ nodeId: 'n_b', executionId: 'x:n_b:1' }],
    progressFacts: { tasks: { n_b: 4 } } });
  const r = rig({ snaps: [live], answers: { [tasksUrl(P)]: (n) => (n === 1 ? first : json(200, { tasks: five })) } });
  r.facts.want([{ kind: 'steps', id: P }]);
  const stepB = () => r.facts.facts('steps', P)[1];
  stepB();
  await flush();
  assert.deepEqual(r.calls, [tasksUrl(P)], 'the first read is out');
  live.run = { ...live.run, progressFacts: { tasks: { n_b: 5 } } };
  stepB();
  await flush();
  assert.equal(r.calls.length, 1, 'one read at a time');
  release(json(200, { tasks: four }));
  await flush();
  assert.deepEqual(r.calls, [tasksUrl(P), tasksUrl(P)], 'the answer was for 4: the new total is read');
  assert.equal(stepB().items.length, 5);
  r.facts.destroy();
});

test('facts: a 404 for the tasks reads as none; a step that never counts asks nothing', async () => {
  const live = held({}, { stepper: EXPANDING, steps: [row('n_a', 'done'), row('n_b', 'start')], active: [{ nodeId: 'n_b', executionId: 'x:n_b:1' }],
    progressFacts: { tasks: { n_b: 2 } } });
  const r = rig({ snaps: [live] });
  r.facts.want([{ kind: 'steps', id: P }]);
  r.facts.facts('steps', P);
  await flush();
  assert.deepEqual(r.calls, [tasksUrl(P)]);
  assert.deepEqual(r.facts.facts('steps', P)[1], { name: 'B', state: 'working', count: { done: 0, total: 2 }, items: [] }, 'tasks: []');
  r.facts.facts('steps', P);
  await flush();
  assert.equal(r.calls.length, 1, 'not asked again for the same total');
  r.facts.destroy();
});

const SEQ = 'seq_5b7c9d1e0f12';
const seqUrl = (id) => `/api/run-sequences/${id}`;
const member = (title, state, run = null) => ({ title, state, run });
const view = (members, extra = {}) => ({ id: SEQ, title: 'Build all in a row', state: 'working', members, pr: null, stop: null,
  canceledAt: null, endedAt: null, dependsOn: [], attempts: {}, ...extra });

test('facts: a sequence is read again after a run-groups poke; a member\'s live run wins', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let seq = view([member('Roles and permissions', 'working', P), member('Invites', 'waiting')]);
  const other = { ...held({ runId: 'r2', pipelineId: Q, status: 'done' }, { status: 'done' }) };
  const live = held();   // P, running: the member's live run
  const r = rig({ snaps: [live, other], answers: { [seqUrl(SEQ)]: () => json(200, seq) } });
  r.facts.want([{ kind: 'group', id: SEQ }]);
  assert.equal(r.facts.facts('group', SEQ), undefined, 'loading');
  await flush();
  assert.deepEqual(r.calls, [seqUrl(SEQ)]);
  assert.deepEqual(r.facts.facts('group', SEQ), {
    id: SEQ, title: 'Build all in a row', state: 'working', done: 0, total: 2,
    members: [{ title: 'Roles and permissions', state: 'working', run: P }, { title: 'Invites', state: 'waiting', run: null }],
  });
  // The member's live run wins over the stored state.
  seq = view([member('Roles and permissions', 'waiting', P), member('Invites', 'waiting')]);
  r.runStore.poke(null, 'run-groups');
  t.mock.timers.tick(399);
  await flush();
  assert.equal(r.calls.length, 1, 'nothing until 400ms after the poke');
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(r.calls, [seqUrl(SEQ), seqUrl(SEQ)], 'read again once');
  assert.equal(r.facts.facts('group', SEQ).members[0].state, 'working', 'the held run says working, the stored state waiting');
  live.status = 'done';
  live.terminal = true;
  live.run = { ...live.run, status: 'done', steps: DONE_ROWS, active: [] };
  assert.equal(r.facts.facts('group', SEQ).members[0].state, 'done', 'the run store is read on every paint');
  assert.equal(r.facts.facts('group', SEQ).done, 1);
  // A member run's done frame reads the sequence again (through the member → sequence index, Δ3).
  r.runStore.poke('r1', 'done');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.calls.length, 3, 'a member\'s done');
  r.runStore.poke('r1', 'error');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.calls.length, 4, 'a member\'s error');
  r.runStore.poke('r1', 'state');
  r.runStore.poke('r2', 'done');
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(r.calls.length, 4, 'another frame of a member, or a run that is no member: no read');
  // A member that joins (a new answer) is in the index from then on.
  seq = view([member('Roles and permissions', 'done', P), member('Invites', 'working', Q)]);
  r.runStore.poke(null, 'run-groups');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.calls.length, 5);
  r.runStore.poke('r2', 'done');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.calls.length, 6, 'the new member\'s done reads it again');
  // Not wanted any more: forgotten; a poke reads nothing.
  r.facts.want([]);
  r.runStore.poke(null, 'run-groups');
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(r.calls.length, 6);
  r.facts.destroy();
});

test('facts: a run-groups poke while a sequence read is out reads once more when it answers (M13)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let release;
  const gate = new Promise((res) => { release = res; });
  let seq = view([member('Roles and permissions', 'working', P), member('Invites', 'waiting')]);
  // Each read answers the sequence as it was when it was asked; the second is held.
  const r = rig({ answers: { [seqUrl(SEQ)]: (n) => { const v = seq; return n === 2 ? gate.then(() => json(200, v)) : json(200, v); } } });
  r.facts.want([{ kind: 'group', id: SEQ }]);
  await flush();
  assert.equal(r.calls.length, 1);
  r.runStore.poke(null, 'run-groups');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.calls.length, 2, 'the read is out');
  // The sequence moves on the server, and its poke lands while the read is still out.
  seq = view([member('Roles and permissions', 'done', P), member('Invites', 'working')]);
  r.runStore.poke(null, 'run-groups');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.calls.length, 2, 'no second read while one is out');
  release();
  await flush();
  assert.equal(r.calls.length, 3, 'read once more after the answer');
  assert.equal(r.facts.facts('group', SEQ).members[1].state, 'working', 'the later read shows the sequence as it is now');
  r.facts.destroy();
});

test('facts: a sequence that is gone reads null', async () => {
  const r = rig({ answers: { [seqUrl(SEQ)]: json(404, { error: `No run sequence ${SEQ}.` }) } });
  r.facts.want([{ kind: 'group', id: SEQ }]);
  await flush();
  assert.equal(r.facts.facts('group', SEQ), null);
  r.facts.destroy();
});
