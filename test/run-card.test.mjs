// test/run-card.test.mjs — a run's card beside the chat, as data (chat flow plan C8): one test per row of its tables.
// The card is built from the run page's own model and line (src/shared), so nothing here loads a file under ui/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runModel, PAUSE_WORD } from '../src/shared/run-model.mjs';
import { runLine } from '../src/shared/run-line.mjs';
import { runHeadlineMs } from '../src/shared/run-elapsed.mjs';
import {
  activityWords, askWordsOf, stopperOf, lineEndFor, runCardOf, workingAgentsOf, fileOf, PAUSE_TEXT,
} from '../src/shared/run-card.mjs';
import { stopperOf as followStopperOf } from '../src/core/ask/follow.mjs';

const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const URL_PR = 'https://github.com/acme/app/pull/1852';

// ---- a small workflow: Plan → Decompose → Implementation (fans out over tasks) → Review
const port = (id, extra = {}) => ({ id, type: 'md', required: false, loop: false, expands: false, ...extra });
const node = (id, label, x, inputs = [port('in')], extra = {}) => ({
  id, kind: 'agent', key: id.slice(2), label, x, y: 0, ports: { inputs, outputs: [], await: false }, ...extra,
});
const wire = (id, from, fromPort, to, toPort) => ({ id, from: { node: from, port: fromPort }, to: { node: to, port: toPort }, loop: false });
const STEPPER = { version: 2, graph: {
  nodes: [
    { id: 'n_task', kind: 'task', label: 'Task', x: 0, y: 0 },
    node('n_plan', 'Plan', 200, [port('in')], { color: 'violet' }),
    node('n_decomp', 'Decompose', 400),
    node('n_impl', 'Implementation', 600, [port('in'), port('task', { type: 'json', expands: true })]),
    node('n_review', 'Review', 800),
    { id: 'n_end', kind: 'end', label: 'End', x: 1000, y: 0 },
  ],
  wires: [wire('w1', 'n_task', 'task', 'n_plan', 'in'), wire('w2', 'n_plan', 'out', 'n_decomp', 'in'),
    wire('w3', 'n_decomp', 'tasks', 'n_impl', 'task'), wire('w4', 'n_impl', 'out', 'n_review', 'in'),
    wire('w5', 'n_review', 'pass', 'n_end', 'result')],
} };

const row = (nodeId, n, over = {}) => ({ executionId: `x:${nodeId}:${n}`, nodeId, kind: 'cycle', ordinal: n, cycle: n,
  status: 'done', activeMs: 30000, runningSince: null, ...over });
const task = (t, over = {}) => row('n_impl', 1, { executionId: `x:n_impl:1:p1t${t}`, kind: 'task', taskId: `t${t}`,
  title: `Task ${t}`, phaseOrdinal: 1, taskIndex: t, taskTotal: 5, parentExecutionId: 'x:n_impl:1', ...over });
const live = (ago, over = {}) => ({ status: 'start', activeMs: 2000, runningSince: NOW - ago, ...over });
const RUN = (over = {}) => ({ stepper: STEPPER, status: 'running', steps: [], active: [], pendingQuestion: null,
  elapsedMs: 60000, elapsedSince: NOW - 10000, ...over });
/** The card as the app builds it: the page's model, the page's line with lineEndFor's end. */
function card(run, opts = {}) {
  const model = runModel(run, { now: NOW });
  const line = runLine({ run, model, end: lineEndFor({ run, model }) });
  return runCardOf({ run, model, line, now: NOW, ...opts });
}
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const PLAN_LIVE = () => RUN({ steps: [row('n_plan', 1, live(5000))], active: [{ nodeId: 'n_plan', executionId: 'x:n_plan:1' }] });
const DONE = (over = {}) => RUN({ status: 'done', steps: [row('n_plan', 1), row('n_review', 1)], elapsedSince: null,
  branch: { source: 'main', feature: 'worca/seats' }, ...over });
const PR = (over = {}) => ({ url: URL_PR, number: 1852, state: 'OPEN', ...over });

/** run-model's clock rule (restated): "14:30" on the same day, "Sat 14:30" on another. */
function clockText(ms, now) {
  const day = (t) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
  const hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);
  return day(ms) === day(now) ? hm : `${new Intl.DateTimeFormat('en-GB', { weekday: 'short' }).format(ms)} ${hm}`;
}

// ---- activityWords: each row of its table

test('activityWords: Read, the edits, Grep and Glob, Task and Agent, the web, anything else', () => {
  assert.equal(activityWords('Read src/core/seats.mjs'), 'Reading src/core/seats.mjs');
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) {
    assert.equal(activityWords(`${tool} src/a.mjs`), 'Editing src/a.mjs', tool);
  }
  assert.equal(activityWords('Grep seat count'), 'Searching seat count');
  assert.equal(activityWords('Glob src/**/*.mjs'), 'Searching src/**/*.mjs');
  assert.equal(activityWords('Task Explore the sign-in code'), 'Starting a helper: Explore the sign-in code');
  assert.equal(activityWords('Agent Explore the sign-in code'), 'Starting a helper: Explore the sign-in code');
  assert.equal(activityWords('WebFetch https://example.com/docs'), 'Reading the web');
  assert.equal(activityWords('WebSearch seats pricing'), 'Reading the web');
  assert.equal(activityWords('TodoWrite 3 items'), 'TodoWrite 3 items', 'anything else: the text as it is');
  assert.equal(activityWords('Readme check'), 'Readme check', 'a first word is matched whole');
  assert.equal(activityWords(''), '');
  assert.equal(activityWords(null), '');
});

test('activityWords: Bash says its description when there is one, else the command', () => {
  assert.equal(activityWords('Bash npm test -- test/seats.test.mjs'), 'Running npm test -- test/seats.test.mjs');
  assert.equal(activityWords('Bash npm test', 'Run the invite tests'), 'Running the invite tests');
  assert.equal(activityWords('Bash npm ci', 'Install dependencies'), 'Running install dependencies');
  assert.equal(activityWords('Read a.mjs', 'ignored'), 'Reading a.mjs', 'only Bash reads the description');
});

test('activityWords: a 90-character command is cut to 60', () => {
  const words = activityWords(`Bash ${'x'.repeat(90)}`);
  assert.equal(words.length, 60);
  assert.ok(words.startsWith('Running xxx'));
  assert.ok(words.endsWith('…'));
  assert.equal(activityWords(`Read ${'a'.repeat(40)}`), `Reading ${'a'.repeat(40)}`, 'a short one is whole');
});

// ---- askWordsOf, stopperOf

test('askWordsOf: the heading names the step, the text is the first question, cut to 200', () => {
  const pq = { id: 'q1', kind: 'clarify', nodeId: 'n_plan', questions: [{ id: 'a', question: 'Count pending invites as seats?' }] };
  assert.deepEqual(askWordsOf(pq, STEPPER), { heading: 'A question from Plan', text: 'Count pending invites as seats?', count: 1 });
  const two = { ...pq, questions: [{ id: 'a', question: 'q'.repeat(300) }, { id: 'b', question: 'Second?' }] };
  const w = askWordsOf(two, STEPPER);
  assert.equal(w.heading, '2 questions from Plan');
  assert.equal(w.count, 2);
  assert.equal(w.text.length, 200);
  assert.deepEqual(askWordsOf({ id: 'f', kind: 'form', title: 'Pick a plan', nodeId: 'n_plan' }, STEPPER),
    { heading: 'Pick a plan', text: '', count: 1 }, 'a form has no question text');
  assert.equal(askWordsOf({ id: 'w', kind: 'workflow', nodeId: 'n_plan', questions: [{ question: 'x' }] }, STEPPER).text, '',
    'a workflow review has none');
  assert.equal(askWordsOf({ id: 'q', kind: 'clarify', agent: 'planner', questions: [{ question: 'Why?' }] }, null).heading,
    'A question from planner', 'no graph: the agent');
  assert.deepEqual(askWordsOf(null, STEPPER), { heading: '', text: '', count: 0 });
});

test('stopperOf lives in src/shared/run-card.mjs, and follow.mjs hands on the same function', () => {
  assert.equal(followStopperOf, stopperOf);
  assert.equal(stopperOf('worca'), 'worca');
  assert.equal(stopperOf('worca (network watch)'), 'worca');
  assert.equal(stopperOf('ada'), 'person');
  assert.equal(stopperOf(undefined), 'person');
});

// ---- agents

test('one agent works', () => {
  const run = PLAN_LIVE();
  const model = runModel(run, { now: NOW });
  const line = runLine({ run, model, end: lineEndFor({ run, model }) });
  const c = runCardOf({ run, model, line, now: NOW,
    activity: { 'x:n_plan:1': { text: 'Read src/core/seats.mjs', desc: '', at: NOW - 1000 } } });
  assert.deepEqual(c.agents.map((a) => pick(a, ['name', 'doing', 'idle'])),
    [{ name: 'Plan', doing: 'Reading src/core/seats.mjs', idle: false }]);
  assert.equal(c.wait, null);
  assert.equal(c.agentCount, 1);
  assert.equal(c.more, '');
  const a = c.agents[0];
  assert.equal(a.key, 'x:n_plan:1');
  assert.deepEqual(a.time, { ms: 2000, since: NOW - 5000 });
  assert.equal(a.fam, 'violet', "the step's colour, from the line");
  assert.equal(a.icon, '');
  assert.equal(c.state, 'working');
  assert.equal(c.word, line.headline.title);
  assert.equal(c.sub, line.headline.sub);
  assert.equal(c.line, line);
  assert.equal(c.result, null);
  assert.equal(c.strip, null);
  assert.equal(c.file, null);
  // No activity yet: Working.
  assert.equal(card(run).agents[0].doing, 'Working');
});

test('three task agents: two rows, newest first, the rest and the waiting tasks in `more`', () => {
  const run = RUN({
    steps: [row('n_plan', 1), row('n_decomp', 1), task(1, live(9000)), task(2, live(8000)), task(3, live(7000))],
    active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }],
  });
  const c = card(run, { activity: { 'x:n_impl:1:p1t3': { text: 'Edit src/a.mjs', desc: '', at: NOW } } });
  assert.deepEqual(c.agents.map((a) => pick(a, ['name', 'doing'])),
    [{ name: 'Task 3', doing: 'Editing src/a.mjs' }, { name: 'Task 2', doing: 'Working' }]);
  assert.equal(c.agentCount, 3);
  assert.equal(c.more, '+1 more agent · 2 tasks wait');
  // Two more agents, and one task waiting.
  const five = RUN({
    steps: [row('n_plan', 1), row('n_decomp', 1), ...[1, 2, 3, 4].map((t) => task(t, live(9000 - t)))],
    active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }],
  });
  assert.equal(card(five).more, '+2 more agents · 1 task waits');
});

test('a flow card, a bookend, a role review and a finished row are no agents', () => {
  const run = RUN({
    steps: [row('n_plan', 1), row('n_end', 1, live(1000)),
      { executionId: 'x:preflight:1', nodeId: 'preflight', kind: 'cycle', status: 'start', activeMs: 0, runningSince: NOW - 500 },
      row('n_review', 1, live(3000, { executionId: 'x:n_review:1:role-a', kind: 'task', taskId: 'role-security' })),
      row('n_review', 1, live(2000))],
    active: [{ nodeId: 'n_review', executionId: 'x:n_review:1' }],
  });
  const c = card(run);
  assert.deepEqual(c.agents.map((a) => a.name), ['Review']);
  assert.equal(c.agentCount, 1);
});

test('it asks: the wait row says what, and the asking row holds', () => {
  const pq = { id: 'q1', kind: 'clarify', nodeId: 'n_plan', executionId: 'x:n_plan:1',
    questions: [{ id: 'a', question: 'Count pending invites as seats?' }] };
  const c = card({ ...PLAN_LIVE(), pendingQuestion: pq });
  assert.equal(c.state, 'needs-you');
  assert.deepEqual(c.wait, { kind: 'ask', title: 'A question from Plan', text: 'Count pending invites as seats?',
    act: { id: 'answer', label: 'Answer' } });
  assert.deepEqual(pick(c.agents[0], ['name', 'doing', 'idle']), { name: 'Plan', doing: 'Holds until you answer', idle: true });
});

test('it asks: the asking row is found by its execution, else by its step, else every row holds', () => {
  const twoLive = () => RUN({ steps: [row('n_plan', 1, live(5000)), row('n_review', 1, live(3000))],
    active: [{ nodeId: 'n_plan', executionId: 'x:n_plan:1' }, { nodeId: 'n_review', executionId: 'x:n_review:1' }] });
  const held = (pq) => card({ ...twoLive(), pendingQuestion: pq }).agents.map((a) => [a.name, a.idle, a.time.since]);
  const q = { id: 'q1', kind: 'clarify', questions: [{ id: 'a', question: 'Which plan?' }] };
  assert.deepEqual(held({ ...q, nodeId: 'n_plan', executionId: 'x:n_plan:1' }),
    [['Review', false, NOW - 3000], ['Plan', true, null]], 'the asking row holds, and its clock stands still');
  assert.deepEqual(held({ ...q, nodeId: 'n_review' }), [['Review', true, null], ['Plan', false, NOW - 5000]],
    'no execution named: by its step');
  assert.deepEqual(held(q), [['Review', true, null], ['Plan', true, null]], 'no step named: every row holds');
});

test('a finished run with a question left on it: no ask row', () => {
  const pq = { id: 'q1', kind: 'clarify', nodeId: 'n_plan', questions: [{ id: 'a', question: 'Still there?' }] };
  const c = card(DONE({ pendingQuestion: pq }));
  assert.equal(c.wait, null);
  assert.notEqual(c.result, null, 'its result instead');
});

test('it waits for a slot', () => {
  const c = card(RUN({ status: 'starting', setupStage: 'Waiting for a free run slot (3 of 3 in use)' }));
  assert.deepEqual(c.wait, { kind: 'clock', title: 'Waiting for a free slot', text: '3 of 3 in use', act: null });
});

test('it waits for a sandbox', () => {
  const c = card(RUN({ status: 'starting', execEnvWaiting: true }));
  assert.deepEqual(c.wait, { kind: 'clock', title: 'Waiting for a sandbox', text: '', act: null });
});

test('starting, no agent yet: one row named Worca', () => {
  const c = card(RUN({ status: 'starting' }));
  assert.equal(c.state, 'starting');
  assert.deepEqual(c.agents, [{ key: 'worca', name: 'Worca', doing: 'Getting the run ready', time: null, fam: 'slate',
    icon: '', idle: false }]);
  assert.equal(c.agentCount, 0, 'Worca getting a run ready is no agent at work');
  assert.equal(card(RUN({ status: 'starting', setupStage: 'Setting up the worktree' })).agents[0].doing, 'Setting up the worktree');
});

test('starting with a step already at work: its row, and no Worca row', () => {
  const c = card(RUN({ status: 'starting', steps: [row('n_plan', 1, live(1000))] }));
  assert.equal(c.state, 'starting');
  assert.deepEqual(c.agents.map((a) => a.name), ['Plan']);
});

// ---- workingAgentsOf: who works now, for the run's line in the conversation

/** The agents as the conversation's line reads them: the page's model and line, as `card` builds them. */
function working(run, activity = {}) {
  const model = runModel(run, { now: NOW });
  const line = runLine({ run, model, end: lineEndFor({ run, model }) });
  return workingAgentsOf({ run, line, activity });
}
const IMPL_LIVE = (n) => RUN({
  steps: [row('n_plan', 1), row('n_decomp', 1), ...Array.from({ length: n }, (_, i) => task(i + 1, live(9000 - i)))],
  active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }],
});

test('workingAgentsOf: a step at work is its name and what it does, in the words its card row says', () => {
  const run = PLAN_LIVE();
  const activity = { 'x:n_plan:1': { text: 'Read src/core/seats.mjs', desc: '', at: NOW - 1000 } };
  assert.deepEqual(working(run, activity),
    [{ key: 'x:n_plan:1', name: 'Plan', item: '', doing: 'Reading src/core/seats.mjs', line: 'Read src/core/seats.mjs', idle: false, subs: [] }]);
  assert.equal(working(run, activity)[0].doing, card(run, { activity }).agents[0].doing, 'the card beside the chat says the same');
  assert.equal(working(run)[0].doing, 'Working', 'no activity yet');
  assert.equal(working(run)[0].line, '', 'and no tool line');
});

test('workingAgentsOf: an agent lists its helpers at work, each its kind, its task and its newest tool line', () => {
  const sub = (id, over = {}) => ({ id, label: `task of ${id}`, nodeId: 'n_plan', stepKey: 'x:n_plan:1', status: 'running', subagentType: 'Explore', ...over });
  const run = { ...PLAN_LIVE(), subAgents: [
    sub('toolu_1'), sub('toolu_2', { status: 'finished' }), sub('toolu_3', { subagentType: null, label: null }),
    sub('toolu_4', { stepKey: 'x:n_review:1' }), sub('toolu_5', { stepKey: null, executionId: 'x:n_plan:1', label: 'by its execution' }),
    sub('toolu_6', { stepKey: 'plan#1' }), null] };
  const activity = { 'x:n_plan:1': { text: 'Read a.mjs', desc: '', at: NOW, subs: {
    'task of toolu_1': { text: '  Grep  "seats"   src ', desc: '', at: NOW }, 'task of toolu_2': { text: 'Read gone.mjs', desc: '', at: NOW } } } };
  assert.deepEqual(working(run, activity)[0].subs, [
    { key: 'toolu_1', name: 'Explore', item: 'task of toolu_1', line: 'Grep "seats" src' },
    { key: 'toolu_3', name: 'Helper', item: '', line: '' },
    { key: 'toolu_5', name: 'Explore', item: 'by its execution', line: '' },
  ]);
  // A helper that spoke before its agent's first call: the agent has no line of its own yet.
  const early = working(run, { 'x:n_plan:1': { text: '', desc: '', at: null, subs: { 'task of toolu_1': { text: 'Read b.mjs', desc: '', at: NOW } } } })[0];
  assert.deepEqual([early.doing, early.line, early.subs[0].line], ['Working', '', 'Read b.mjs']);
  assert.equal(working({ ...PLAN_LIVE(), subAgents: 'none' })[0].subs.length, 0);
  assert.equal(working(run, { 'x:n_plan:1': { text: `Bash ${'x'.repeat(200)}`, desc: '', at: NOW } })[0].line.length, 120, 'a tool line is cut to 120 characters');
});

test('workingAgentsOf: a task agent is its step, then its task; every agent is listed, newest first', () => {
  const list = working(IMPL_LIVE(4), { 'x:n_impl:1:p1t4': { text: 'Edit src/a.mjs', desc: '', at: NOW } });
  assert.deepEqual(list.map((a) => [a.name, a.item, a.doing]), [
    ['Implementation', 'Task 4', 'Editing src/a.mjs'], ['Implementation', 'Task 3', 'Working'],
    ['Implementation', 'Task 2', 'Working'], ['Implementation', 'Task 1', 'Working']]);
  assert.deepEqual(list.map((a) => a.key), [4, 3, 2, 1].map((t) => `x:n_impl:1:p1t${t}`));
});

test('workingAgentsOf: the agent that asks waits for the answer; another agent keeps working', () => {
  const run = RUN({ steps: [row('n_plan', 1, live(5000)), row('n_review', 1, live(3000))],
    active: [{ nodeId: 'n_plan', executionId: 'x:n_plan:1' }, { nodeId: 'n_review', executionId: 'x:n_review:1' }],
    pendingQuestion: { id: 'q1', kind: 'clarify', nodeId: 'n_plan', executionId: 'x:n_plan:1', questions: [{ id: 'a', question: 'Which plan?' }] } });
  const activity = { 'x:n_plan:1': { text: 'Read a.mjs', desc: '', at: NOW }, 'x:n_review:1': { text: 'Read b.mjs', desc: '', at: NOW } };
  assert.deepEqual(working(run, activity).map((a) => [a.name, a.doing, a.idle]),
    [['Review', 'Reading b.mjs', false], ['Plan', 'Waits for your answer', true]]);
});

test('workingAgentsOf: nobody works: a run that starts, a paused run, a finished run', () => {
  assert.deepEqual(working(RUN({ status: 'starting' })), [], 'no Worca row: the line says Starting');
  assert.deepEqual(working(RUN({ status: 'paused', steps: [row('n_plan', 1, live(5000))], elapsedSince: null })), []);
  assert.deepEqual(working(DONE()), []);
  assert.deepEqual(workingAgentsOf(), []);
});

test('workingAgentsOf: a flow card, a bookend, a role review and a finished row are no agents', () => {
  const run = RUN({
    steps: [row('n_plan', 1), row('n_end', 1, live(1000)),
      { executionId: 'x:preflight:1', nodeId: 'preflight', kind: 'cycle', status: 'start', activeMs: 0, runningSince: NOW - 500 },
      row('n_review', 1, live(3000, { executionId: 'x:n_review:1:role-a', kind: 'task', taskId: 'role-security' })),
      row('n_review', 1, live(2000))],
    active: [{ nodeId: 'n_review', executionId: 'x:n_review:1' }],
  });
  assert.deepEqual(working(run).map((a) => a.name), ['Review']);
});

test("workingAgentsOf: with no line, the step's name is the graph's label", () => {
  assert.deepEqual(workingAgentsOf({ run: IMPL_LIVE(1) }).map((a) => [a.name, a.item]), [['Implementation', 'Task 1']]);
});

// ---- pauses

test('paused by a person', () => {
  const c = card(RUN({ status: 'paused', lastAction: { kind: 'pause', by: 'ada' }, elapsedSince: null }));
  assert.deepEqual(c.wait, { kind: 'pause', title: 'Paused by you', text: 'Nothing runs until you resume',
    act: { id: 'resume', label: 'Resume' } });
});

test('paused by Worca (lastAction.by is worca)', () => {
  const c = card(RUN({ status: 'paused', lastAction: { kind: 'pause', by: 'worca' } }));
  assert.equal(c.wait.title, 'Paused');
  assert.equal(c.wait.text, 'Nothing runs until you resume');
  assert.equal(card(RUN({ status: 'paused', lastAction: { kind: 'stop', by: 'ada' } })).wait.title, 'Paused',
    'an action that was no pause');
});

test('paused by a limit, with an older action of a person still recorded: Paused and the reset time', () => {
  const reset = NOW + 2 * 3600000;
  const c = card(RUN({ status: 'paused', pauseReason: 'usage_limit', limitResetAt: new Date(reset).toISOString(),
    lastAction: { kind: 'pause', by: 'ada' } }));
  assert.equal(c.wait.kind, 'pause');
  assert.equal(c.wait.title, 'Paused');
  assert.equal(c.wait.text, `It resets at ${clockText(reset, NOW)}`);
  assert.deepEqual(c.wait.act, { id: 'resume', label: 'Resume' });
  const past = NOW - 600000;
  assert.equal(card(RUN({ status: 'paused', pauseReason: 'usage_limit', limitResetAt: new Date(past).toISOString() })).wait.text,
    `It reset at ${clockText(past, NOW)}`);
});

test('an interrupted run reads as paused', () => {
  const c = card(RUN({ status: 'interrupted', steps: [row('n_plan', 1, { status: 'start' })] }));
  assert.equal(c.wait.kind, 'pause');
  assert.equal(c.wait.title, 'Paused');
});

// Chat widgets fixes C5: a parked run's action follows what its model offers.
test('a pausing run still works: title Pausing, no text, no action', () => {
  const c = card(RUN({ status: 'pausing', lastAction: { kind: 'pause', by: 'ada' }, steps: [row('n_plan', 1, live(5000))] }));
  assert.deepEqual(c.wait, { kind: 'pause', title: 'Pausing', text: '', act: null });
});

test('an interrupted run that can never resume: Open, and it cannot be resumed', () => {
  const c = card(RUN({ status: 'interrupted', resumable: false, steps: [row('n_plan', 1, { status: 'start' })] }));
  assert.equal(c.wait.kind, 'pause');
  assert.equal(c.wait.text, 'It cannot be resumed');
  assert.deepEqual(c.wait.act, { id: 'open', label: 'Open' });
  const can = card(RUN({ status: 'interrupted', steps: [row('n_plan', 1, { status: 'start' })] }));
  assert.equal(can.wait.text, 'Nothing runs until you resume', 'one that can resume: as today');
  assert.deepEqual(can.wait.act, { id: 'resume', label: 'Resume' });
});

// Chat widgets fixes C5: a parked run says why it paused when the run model names the cause.
test('paused for a cause the run model names: the cause as a sentence, one per PAUSE_WORD key', () => {
  assert.deepEqual(Object.keys(PAUSE_TEXT).sort(), Object.keys(PAUSE_WORD).sort(), 'one sentence per reason the model names');
  const want = {
    usage_limit: 'Usage limit reached', cost_pipeline: 'Cost limit reached', cost_total: 'Total budget reached',
    cost_pipeline_policy: 'Team cap reached', cost_total_policy: 'Team total reached', drain: 'Paused for a restart',
  };
  assert.deepEqual({ ...PAUSE_TEXT }, want);
  for (const [reason, text] of Object.entries(want)) {
    const c = card(RUN({ status: 'paused', pauseReason: reason, elapsedSince: null }));
    assert.equal(c.wait.title, 'Paused', reason);
    assert.equal(c.wait.text, text, reason);
    assert.deepEqual(c.wait.act, { id: 'resume', label: 'Resume' }, reason);
  }
});

test('a pause: the reset time wins over the cause; no cause, a cause the model does not name, or a model to confirm: as today', () => {
  const reset = NOW + 3600000;
  assert.equal(card(RUN({ status: 'paused', pauseReason: 'cost_pipeline', limitResetAt: new Date(reset).toISOString() })).wait.text,
    `It resets at ${clockText(reset, NOW)}`, 'a known reset time is said first');
  assert.equal(card(RUN({ status: 'paused', pauseReason: 'usage_limit', limitResetAt: 'not a time' })).wait.text,
    'Usage limit reached', 'a reset time that is no time: the cause');
  for (const reason of [undefined, null, '', 'model_confirm', 'error', 'recoverable', 'night_guardrail', 'constructor', 'toString']) {
    assert.equal(card(RUN({ status: 'paused', pauseReason: reason })).wait.text, 'Nothing runs until you resume', String(reason));
  }
  const cannot = card(RUN({ status: 'interrupted', resumable: false, pauseReason: 'cost_total', steps: [row('n_plan', 1, { status: 'start' })] }));
  assert.equal(cannot.wait.text, 'It cannot be resumed', 'a run that can never resume says so, whatever paused it');
});

// Chat widgets fixes C5: an ended run says how big its change is, from its results.
const RESULTS = { filesChanged: 14, additions: 1204, deletions: 318, checks: 2, topFiles: [] };
test('changes: an ended run whose results changed a file; null with none, without results, while it works', () => {
  assert.deepEqual(card(DONE(), { results: RESULTS }).changes, { files: 14, added: 1204, removed: 318 });
  assert.deepEqual(card(DONE(), { results: { filesChanged: 1, additions: 0, deletions: 0 } }).changes,
    { files: 1, added: 0, removed: 0 }, 'a file changed with no lines (a mode or a binary)');
  const failed = RUN({ status: 'error', error: 'boom', steps: [row('n_plan', 1, { status: 'error' })] });
  assert.deepEqual(card(failed, { results: RESULTS }).changes, { files: 14, added: 1204, removed: 318 }, 'a failed run too');
  const stopped = RUN({ status: 'stopped', steps: [row('n_plan', 1, { status: 'stopped' })] });
  assert.deepEqual(card(stopped, { results: RESULTS }).changes, { files: 14, added: 1204, removed: 318 }, 'a stopped run too');
  assert.equal(card(DONE(), { results: { filesChanged: 0, additions: 0, deletions: 0 } }).changes, null, 'zero files');
  assert.equal(card(DONE(), { results: { additions: 12, deletions: 3 } }).changes, null, 'no file count');
  assert.equal(card(DONE(), { results: { filesChanged: 'x', additions: 5 } }).changes, null, 'a count that is no number');
  assert.equal(card(DONE()).changes, null, 'without results');
  assert.equal(card(DONE(), { results: null }).changes, null);
  assert.equal(card(DONE(), { results: [3] }).changes, null);
  assert.equal(card(PLAN_LIVE(), { results: RESULTS }).changes, null, 'while it works');
  assert.equal(card(RUN({ status: 'paused', pauseReason: 'drain' }), { results: RESULTS }).changes, null, 'while it is parked');
  assert.equal(card(DONE(), { results: { filesChanged: 2.9, additions: -4, deletions: Infinity } }).changes.files, 2, 'whole counts');
  assert.deepEqual(card(DONE(), { results: { filesChanged: 2.9, additions: -4, deletions: Infinity } }).changes,
    { files: 2, added: 0, removed: 0 }, 'a count below zero or not finite reads 0');
});

// Chat widgets fixes C5: `short` is the folded card's word, the model's.
test("short: the model's word, a finished word when one applies", () => {
  const BRANCH_DROPPED = { source: 'main', feature: 'worca/seats', branchDeleted: { reason: 'unchanged', at: 'x' } };
  const rows = [
    ['Done', DONE({ branch: BRANCH_DROPPED })],
    ['Finished', DONE({ workMode: 'none' })],
    ['Applied', DONE({ workMode: 'folder', changes: { state: 'applied', counts: { added: 1 } } })],
    ['Finishing', DONE({ finishing: true })],
    ['Ready', DONE()],
  ];
  for (const [word, run] of rows) assert.equal(card(run).short, word, word);
  for (const run of [PLAN_LIVE(), RUN({ status: 'error', steps: [row('n_plan', 1, { status: 'error' })] }), DONE({ pr: PR() })]) {
    const model = runModel(run, { now: NOW });
    assert.equal(card(run).short, model.word, model.state);
    assert.ok(model.word);
  }
});

test("a parked run's clock stands still", () => {
  const c = card(RUN({ status: 'paused', elapsedMs: 90000, elapsedSince: null }));
  assert.deepEqual(c.clock, { ms: 90000, since: null });
  // An interrupted run's saved anchor is stale: the clock does not run on it.
  const i = card(RUN({ status: 'interrupted', elapsedMs: 90000, elapsedSince: NOW - 5000,
    steps: [row('n_plan', 1, { status: 'start', runningSince: NOW - 5000 })] }));
  assert.equal(i.clock.since, null);
  assert.deepEqual(i.agents.map((a) => a.time && a.time.since), [], 'nothing is in flight in a parked run');
});

test('a working run counts from its anchor; a finished one shows its headline time', () => {
  assert.deepEqual(card(PLAN_LIVE()).clock, { ms: 60000, since: NOW - 10000 });
  const done = DONE({ elapsedMs: 125000 });
  assert.deepEqual(card(done).clock, { ms: runHeadlineMs(done), since: null });
  assert.equal(card(DONE({ elapsedMs: undefined, totalActiveMs: 42000 })).clock.ms, 42000, 'an old run: its summed time');
});

// ---- failed

test('failed: the wait row is the error, with Open; no result', () => {
  const c = card(RUN({ status: 'error', steps: [row('n_plan', 1, { status: 'error' })],
    error: 'Engine crashed: exit 1\n    at spawn (child.js:1)' }));
  assert.equal(c.state, 'failed');
  assert.deepEqual(c.wait, { kind: 'failed', title: 'Engine crashed: exit 1', text: '', act: { id: 'open', label: 'Open' } });
  assert.equal(c.result, null);
  const long = card(RUN({ status: 'error', error: 'e'.repeat(150) }));
  assert.equal(long.wait.title.length, 80, 'cut to 80');
});

test('failed with no message kept', () => {
  const c = card(RUN({ status: 'error', steps: [row('n_plan', 1, { status: 'error' })] }));
  assert.equal(c.wait.title, 'It stopped with an error');
  assert.equal(c.result, null);
});

// ---- results

test('a pull request is open', () => {
  const c = card(DONE({ pr: PR() }));
  assert.equal(c.state, 'in-review');
  assert.deepEqual(c.result, { act: { id: 'view-pr', label: 'View PR', href: URL_PR } }, 'the action alone: a result has no words');
  assert.equal(c.wait, null);
  assert.deepEqual(c.agents, []);
  const failing = card(DONE({ pr: PR({ checks: { state: 'failing', total: 5, failed: 1, pending: 0 } }) }));
  assert.equal(failing.state, 'needs-you');
  assert.deepEqual(failing.result, { act: { id: 'view-pr', label: 'View PR', href: URL_PR } }, 'any other state of an open request');
});

test('the pull request has conflicts', () => {
  const c = card(DONE({ pr: PR({ mergeable: 'CONFLICTING' }) }));
  assert.equal(c.state, 'needs-you');
  assert.deepEqual(c.result, { act: { id: 'fix-conflicts', label: 'Fix conflicts' } });
});

test('merged: with its number, with none, and in its base with no request of its own', () => {
  // Already in its base through another branch: Open (there is no request to view).
  assert.deepEqual(card(DONE({ inBase: { base: 'main' } })).result, { act: { id: 'open', label: 'Open' } });
  assert.deepEqual(card(DONE({ pr: PR({ state: 'MERGED' }) })).result, { act: { id: 'view-pr', label: 'View PR', href: URL_PR } });
  const azure = 'https://dev.azure.com/acme/app/_git/app/pullrequest/7';
  assert.deepEqual(card(DONE({ pr: { url: azure, state: 'MERGED' } })).result, { act: { id: 'view-pr', label: 'View PR', href: azure } });
  // Only a web address is a link: anything else reads Open.
  assert.deepEqual(card(DONE({ pr: { url: 'javascript:alert(1)', state: 'MERGED' } })).result, { act: { id: 'open', label: 'Open' } });
});

test('ready and a PR can be made', () => {
  const c = card(DONE(), { canCreatePr: true });
  assert.equal(c.state, 'ready');
  assert.deepEqual(c.result, { act: { id: 'create-pr', label: 'Create PR' } });
  // What the run changed is not said beside the button: its results change nothing here.
  assert.deepEqual(card(DONE(), { canCreatePr: true, extras: { results: { additions: 822, deletions: 120, filesChanged: 14 } } }).result,
    { act: { id: 'create-pr', label: 'Create PR' } });
});

test('a closed pull request is ready to ship again', () => {
  const c = card(DONE({ pr: PR({ state: 'CLOSED' }) }), { canCreatePr: true });
  assert.equal(c.state, 'ready');
  assert.deepEqual(c.result.act, { id: 'create-pr', label: 'Create PR' });
});

test('ready, but no PR can be made here: the line, with Open', () => {
  const c = card(DONE(), { canCreatePr: false });
  assert.deepEqual(c.result, { act: { id: 'open', label: 'Open' } });
});

test('finished with nothing to ship: its own line with Open, never Create PR', () => {
  // A git run that changed nothing (a run that only writes plans): the model offers no action.
  const dropped = { source: 'main', feature: 'worca-cc/plan-0a1b2c3d', branchKept: false, branchDeleted: { reason: 'unchanged', at: 'x' } };
  const c = card(DONE({ branch: dropped }), { canCreatePr: true });
  assert.equal(c.state, 'ready');
  assert.equal(c.word, 'Done');
  assert.deepEqual(c.result, { act: { id: 'open', label: 'Open' } });
  // A Folder run lands through its Apply bar.
  assert.deepEqual(card(DONE({ workMode: 'folder' }), { canCreatePr: true }).result, { act: { id: 'open', label: 'Open' } });
});

test('stopped', () => {
  const c = card(RUN({ status: 'stopped', steps: [row('n_plan', 1, { status: 'stopped' })] }));
  assert.equal(c.state, 'stopped');
  assert.deepEqual(c.result, { act: { id: 'open', label: 'Open' } });
  assert.equal(c.wait, null);
});

test('stopped by the reviewer: a failed-kind wait row carries the reason; a plain stop has none', () => {
  const c = card(RUN({ status: 'stopped', steps: [row('n_plan', 1, { status: 'stopped' })],
    reviewStop: { reason: 'The base check failed, so nothing was changed.', nodeId: 'n_review' } }));
  assert.deepEqual(c.wait, { kind: 'failed', title: 'Stopped by the reviewer',
    text: 'The base check failed, so nothing was changed.', tip: 'The base check failed, so nothing was changed.', act: { id: 'open', label: 'Open' } });
  const long = 'w'.repeat(1200);
  const l = card(RUN({ status: 'stopped', steps: [row('n_plan', 1, { status: 'stopped' })], reviewStop: { reason: long, nodeId: 'n_review' } }));
  assert.equal(l.wait.text.length, 200);
  assert.ok(l.wait.text.endsWith('…'));
  assert.equal(l.wait.tip, long);
  assert.equal(card(RUN({ status: 'stopped', steps: [row('n_plan', 1, { status: 'stopped' })] })).wait, null);
});

test('a live run has no result', () => {
  assert.equal(card(PLAN_LIVE()).result, null);
});

// ---- checks

test('5 checks: 2 passed, 1 fails on the base branch too, 2 pending', () => {
  const c = card(DONE({ pr: PR({ checks: { state: 'pending', total: 5, failed: 0, pending: 2, inherited: 1 } }) }));
  assert.deepEqual(c.strip, ['done', 'done', 'failed', 'work', 'wait']);
  assert.deepEqual(c.wait, { kind: 'clock', title: 'Waiting for checks', text: '2 of 5 passed', act: null });
  assert.equal(c.result, null);
});

test('a skipped check is not counted', () => {
  const c = card(DONE({ pr: PR({ checks: { state: 'pending', total: 3, failed: 0, pending: 1, skipped: 2 } }) }));
  assert.deepEqual(c.strip, ['done', 'done', 'work']);
  assert.equal(c.wait.text, '2 of 3 passed');
});

test('more than 12 checks draw no strip', () => {
  const c = card(DONE({ pr: PR({ checks: { state: 'pending', total: 13, failed: 0, pending: 3 } }) }));
  assert.equal(c.strip, null);
  assert.equal(c.wait.text, '10 of 13 passed');
});

// ---- the file, the line

const FILE_KEYS = ['path', 'name', 'more'];
const fileOfCard = (c) => (c.file ? pick(c.file, FILE_KEYS) : c.file);

test('the newest file, and how many others', () => {
  const files = [{ relPath: 'docs/plan.md' }, { relPath: 'out/b.md' }, { relPath: 'reports/x/report.html' }];
  assert.deepEqual(fileOfCard(card(PLAN_LIVE(), { files })), { path: 'reports/x/report.html', name: 'report.html', more: 2 });
  assert.deepEqual(card(PLAN_LIVE(), { files }).file.list, files, 'the viewer walks the files the card counts, oldest first');
  assert.deepEqual(fileOfCard(card(PLAN_LIVE(), { files: [{ relPath: 'a.md' }] })), { path: 'a.md', name: 'a.md', more: 0 });
  assert.equal(card(PLAN_LIVE(), { files: [] }).file, null);
  // The column says the group already lists the run's files: the card shows none.
  assert.equal(card(PLAN_LIVE(), { files, fileTaken: true }).file, null);
});

test('what the run was started with is never its file: the prompt, a workspace\'s description, the plan and files handed to it', () => {
  const started = [{ relPath: 'prompt.md', kind: 'prompt' }, { relPath: 'workspace-description.md', kind: 'workspace-description' },
    { relPath: 'extras/plan-0a1b2c3d.md', kind: 'plan' }, { relPath: 'extras/notes.md', kind: 'extra' }];
  assert.equal(card(PLAN_LIVE(), { files: [{ relPath: 'prompt.md', kind: 'prompt' }] }).file, null, 'a run that has only its prompt');
  assert.equal(card(PLAN_LIVE(), { files: started }).file, null);
  // What the run writes shows, and only that is counted: a plan it wrote is kind `plan` too, under plans/.
  const wrote = [{ relPath: 'plans/team-invites.md', kind: 'plan' }, { relPath: 'reviews/review-1.md', kind: 'review' }];
  assert.deepEqual(fileOfCard(card(PLAN_LIVE(), { files: [...started, ...wrote] })), { path: 'reviews/review-1.md', name: 'review-1.md', more: 1 });
  assert.deepEqual(fileOfCard(card(PLAN_LIVE(), { files: [wrote[0], ...started] })), { path: 'plans/team-invites.md', name: 'team-invites.md', more: 0 },
    'a start file indexed later does not take the row');
  // A file named prompt.md that the run wrote is its own.
  assert.deepEqual(fileOfCard(card(PLAN_LIVE(), { files: [{ relPath: 'out/prompt.md', kind: 'output' }] })), { path: 'out/prompt.md', name: 'prompt.md', more: 0 });
});

// ---- the card's file (chat widgets fixes C8): what the run wrote, never Worca's own records, a document first

/** An artifact row as the files read keeps it (C7). */
const art = (relPath, kind, nodeId = null, stepKey = null, cycle = null) => ({ relPath, kind, nodeId, stepKey, cycle });
const shownFile = (files, opts) => { const f = fileOf(files, opts); return f ? pick(f, FILE_KEYS) : f; };

test('fileOf: the real planning run shows its plan, +3 (the split, the brief, plans.json once)', () => {
  const files = [
    art('prompt.md', 'prompt'),
    art('plan-split.json', 'split', 'n_split', 'x:n_split:1', 1),
    art('tasks/p1-t1-tracker-runs-mark-the-chat-as-outside.md', 'brief', 'n_split', 'x:n_split:1', 1),
    art('p1t1-plan.md', 'plan', 'n_plan', 'x:n_plan:1:p1t1', 1),
    art('plans.json', 'index', 'n_sweep', 'x:n_sweep:1', 1),
    art('plans.json', 'result', 'n_end', 'x:n_end:1', 1),
    art('results.json', 'results'),
  ];
  const f = fileOf(files);
  assert.deepEqual(pick(f, FILE_KEYS), { path: 'p1t1-plan.md', name: 'p1t1-plan.md', more: 3 });
  assert.deepEqual(f.list, [files[1], files[2], files[3], files[5]], 'what the card counts, oldest first, the newest row of a path');
  assert.deepEqual(fileOfCard(card(DONE(), { files })), { path: 'p1t1-plan.md', name: 'p1t1-plan.md', more: 3 }, 'runCardOf uses it');
});

test('fileOf: a build run shows its review, not its JSON, its diff or its results', () => {
  const files = [art('prompt.md', 'prompt'), art('reviews/review-1.md', 'review', 'n_review', 'x:n_review:1', 1),
    art('verdict.json', 'verdict', 'n_review', 'x:n_review:1', 1), art('tests.json', 'tests', 'n_test', 'x:n_test:1', 1),
    art('diff-patch.patch', 'diff-patch'), art('results.json', 'results')];
  assert.deepEqual(shownFile(files), { path: 'reviews/review-1.md', name: 'review-1.md', more: 2 });
});

test('fileOf: with no document the newest file; a picture never outranks a document', () => {
  const json = [art('a.json', 'out', 'n_a'), art('b.json', 'out', 'n_b'), art('results.json', 'results')];
  assert.deepEqual(shownFile(json), { path: 'b.json', name: 'b.json', more: 1 }, 'only JSON step files: the newest of them');
  const shots = [art('shots/s01.png', 'shot', 'n_audit'), art('shots/s02.png', 'shot', 'n_audit')];
  assert.deepEqual(shownFile([art('deck/notes.md', 'notes', 'n_deck'), ...shots]), { path: 'deck/notes.md', name: 'notes.md', more: 2 },
    'pictures and a Markdown: the Markdown');
  assert.deepEqual(shownFile(shots), { path: 'shots/s02.png', name: 's02.png', more: 1 }, 'pictures alone: the newest');
});

test('fileOf: Worca\'s own records alone show no file; a step\'s file of a record-looking kind is the run\'s', () => {
  const records = ['results', 'diff-patch', 'directions', 'retained-work-patch', 'changes', 'changes-patch', 'folder-skipped']
    .map((k, i) => art(`r${i}.md`, k));
  assert.equal(fileOf(records), null, 'every record kind, with no step');
  assert.equal(fileOf([art('prompt.md', 'prompt'), art('results.json', 'results'), art('diff-patch.patch', 'diff-patch')]), null);
  assert.deepEqual(shownFile([art('out/results.md', 'results', 'n_report', 'x:n_report:1', 1), art('results.json', 'results')]),
    { path: 'out/results.md', name: 'results.md', more: 0 }, 'it names a step: shown');
  assert.deepEqual(shownFile([art('changes.md', 'changes', 'n_x')]), { path: 'changes.md', name: 'changes.md', more: 0 });
});

test('fileOf: the same path twice counts once, and its newest row stays; taken: no file', () => {
  const files = [art('out/a.md', 'draft', 'n_a'), art('out/b.md', 'note', 'n_b'), art('out/a.md', 'final', 'n_c')];
  const f = fileOf(files);
  assert.deepEqual(pick(f, FILE_KEYS), { path: 'out/a.md', name: 'a.md', more: 1 });
  assert.deepEqual(f.list, [files[1], files[2]]);
  assert.equal(fileOf(files, { taken: true }), null);
  assert.equal(fileOf(null), null);
  assert.equal(fileOf([null, 3, {}, { relPath: '' }]), null);
  // An older caller's `path` reads as the row's path.
  assert.deepEqual(shownFile([{ path: 'x/y.md' }]), { path: 'x/y.md', name: 'y.md', more: 0 });
});

test('no line: the model word, no sub', () => {
  const run = PLAN_LIVE();
  const model = runModel(run, { now: NOW });
  const c = runCardOf({ run, model, line: null, now: NOW });
  assert.equal(c.word, model.word);
  assert.equal(c.sub, '');
  assert.equal(c.line, null);
});

// ---- lineEndFor

test('lineEndFor: null for a working run', () => {
  const run = PLAN_LIVE();
  assert.equal(lineEndFor({ run, model: runModel(run) }), null);
  const parked = RUN({ status: 'paused' });
  assert.equal(lineEndFor({ run: parked, model: runModel(parked) }), null);
});

test('lineEndFor: merged, conflicts, in-review, failed, stopped, done', () => {
  const end = (run) => lineEndFor({ run, model: runModel(run) });
  const merged = DONE({ pr: PR({ state: 'MERGED' }) });
  assert.deepEqual(end(merged), { key: 'merged', line: runModel(merged).line, base: 'main', prBase: 'main',
    pr: { ref: 'PR #1852', href: URL_PR }, pushed: '' });
  assert.equal(end(DONE({ pr: { url: 'javascript:alert(1)', state: 'MERGED' } })).pr, null, 'only a web address is a link');
  assert.equal(end(DONE({ pr: PR({ mergeable: 'CONFLICTING' }) })).key, 'conflicts');
  assert.equal(end(DONE({ pr: PR() })).key, 'in-review');
  assert.equal(end(DONE({ pr: PR({ checks: { state: 'pending', total: 2, failed: 0, pending: 1 } }) })).key, 'in-review');
  const failed = RUN({ status: 'error', steps: [row('n_plan', 1, { status: 'error' })] });
  assert.equal(end(failed).key, 'failed');
  assert.equal(end(failed).pr, null);
  assert.equal(end(RUN({ status: 'stopped' })).key, 'stopped');
  const done = end(DONE());
  assert.equal(done.key, 'done');
  assert.equal(done.line, 'Ready to ship');
  assert.equal(end(DONE({ pr: PR({ state: 'CLOSED' }) })).key, 'done');
  assert.equal(end(DONE({ branch: undefined, sourceBranch: 'dev' })).base, 'dev', 'a saved row names its source');
});

test("lineEndFor's end is what runLine reads: the merged line names the base and links the request", () => {
  const run = DONE({ pr: PR({ state: 'MERGED' }) });
  const c = card(run);
  assert.equal(c.word, 'Merged into main');
  assert.equal(c.sub, 'PR #1852');
  assert.equal(c.line.headline.href, URL_PR);
  assert.equal(card(DONE({ pr: PR() })).word, 'Pull request open');
});

test('prRef: the pull request\'s ref when the headline links it, else empty (the chat card leads its facts with it)', () => {
  const merged = card(DONE({ pr: PR({ state: 'MERGED' }) }));
  assert.equal(merged.prRef, 'PR #1852');
  assert.equal(merged.sub, 'PR #1852', 'the sub is unchanged');
  assert.equal(card(PLAN_LIVE()).prRef, '', 'a live card');
  assert.equal(card(DONE()).prRef, '', 'a finished card with no pull request');
  const open = card(DONE({ pr: PR() }));
  assert.equal(open.word, 'Pull request open');
  assert.notEqual(open.sub, '', 'its sub is the line\'s words');
  assert.equal(open.prRef, '', '"Pull request open": the sub is no ref');
  const conflicts = card(DONE({ pr: PR({ mergeable: 'CONFLICTING' }) }));
  assert.match(conflicts.word, /^Conflicts with /);
  assert.equal(conflicts.prRef, 'PR #1852', 'conflicts with a pull request: the ref');
  assert.equal(runCardOf({ run: PLAN_LIVE(), model: runModel(PLAN_LIVE(), { now: NOW }), line: null, now: NOW }).prRef, '', 'no line');
});
