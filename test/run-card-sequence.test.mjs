// test/run-card-sequence.test.mjs — a run sequence as one line (the conversation's; beside the chat every run has its own
// card, so a sequence has none), and the plans a planning run writes (chat flow plan C9, D23). Views are plain objects in the SequenceView's shape (src/core/run-sequences.mjs), with and
// without C15's `grow` and `members[].plans`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { runLine } from '../src/shared/run-line.mjs';
import * as runCard from '../src/shared/run-card.mjs';
import { sequenceLineOf, planRowsOf } from '../src/shared/run-card.mjs';
import { growStopText } from '../src/shared/run-sequence-words.mjs';

const T0 = '2026-12-05T10:00:00.000Z';
const URL_PR = 'https://github.com/acme/app/pull/77';

// ---- views
const member = (position, title, state, over = {}) => ({ position, title, state, run: state === 'waiting' ? null : `e000000${position}`,
  dependsOn: [], attempts: 0, ...over });
const view = (members, over = {}) => ({
  id: 'seq_0123456789ab', title: 'Team accounts', state: 'working',
  done: members.filter((m) => m.state === 'done').length, total: members.length, members,
  pr: { open: 'draft', mode: 'one', url: null }, sourceBranch: 'main', projectKey: 'acme-0000', askThreadId: 'ath_000000000001',
  askCardId: null, stop: null, canceledAt: null, endedAt: null, createdAt: T0, ...over,
});
const TITLES = ['Roles and permissions', 'Invites', 'Billing data', 'Billing page'];
const plain = (states, over = {}) => view(states.map((s, i) => member(i + 1, TITLES[i], s)), over);
const PLAN = (state) => member(1, 'Plan: Team accounts', state, { plans: true });
const growing = (m1, builds = [], grow = { state: 'pending', workflowId: 'wf_build' }, over = {}) => view(
  [PLAN(m1), ...builds.map((s, i) => member(i + 2, TITLES[i], s))], { grow, ...over });

// ---- the planning run's own line: Read → Write the plans (fans out over plans) → Check
const port = (id, extra = {}) => ({ id, type: 'md', required: false, loop: false, expands: false, ...extra });
const node = (id, label, x, inputs = [port('in')]) => ({ id, kind: 'agent', key: id.slice(2), label, x, y: 0,
  ports: { inputs, outputs: [], await: false } });
const wire = (id, from, fromPort, to, toPort) => ({ id, from: { node: from, port: fromPort }, to: { node: to, port: toPort }, loop: false });
const PLANNER = { version: 2, graph: {
  nodes: [{ id: 'n_task', kind: 'task', label: 'Task', x: 0, y: 0 }, node('n_read', 'Read the task', 200),
    node('n_write', 'Write the plans', 400, [port('in'), port('plan', { type: 'json', expands: true })]),
    node('n_check', 'Check', 600), { id: 'n_end', kind: 'end', label: 'End', x: 800, y: 0 }],
  wires: [wire('w1', 'n_task', 'task', 'n_read', 'in'), wire('w2', 'n_read', 'plans', 'n_write', 'plan'),
    wire('w3', 'n_write', 'out', 'n_check', 'in'), wire('w4', 'n_check', 'pass', 'n_end', 'result')],
} };
const row = (nodeId, n, over = {}) => ({ executionId: `x:${nodeId}:${n}`, nodeId, kind: 'cycle', ordinal: n, cycle: n, status: 'done', ...over });
const slice = (t, status) => row('n_write', 1, { executionId: `x:n_write:1:p1t${t}`, kind: 'task', taskId: `t${t}`, title: TITLES[t - 1],
  phaseOrdinal: 1, taskIndex: t, taskTotal: 4, parentExecutionId: 'x:n_write:1', status });
/** The planning run writing plan 2 of 4 (plan 1 written). */
const planningLine = () => runLine({ run: { stepper: PLANNER, status: 'running',
  steps: [row('n_read', 1), slice(1, 'done'), slice(2, 'start')], active: [{ nodeId: 'n_write', executionId: 'x:n_write:1' }] } });
/** The planning run still reading: no step has task cells yet. */
const readingLine = () => runLine({ run: { stepper: PLANNER, status: 'running', steps: [row('n_read', 1, { status: 'start' })],
  active: [{ nodeId: 'n_read', executionId: 'x:n_read:1' }] } });
const doneLine = () => runLine({ run: { stepper: PLANNER, status: 'done',
  steps: [row('n_read', 1), ...[1, 2, 3, 4].map((t) => slice(t, 'done')), row('n_check', 1)] } });

const labels = (line) => line.steps.map((s) => s.label);
const states = (line) => line.steps.map((s) => s.state);

// ---- sequenceLineOf

test('a plain sequence, run 2 of 4 works', () => {
  const l = sequenceLineOf({ view: plain(['done', 'working', 'waiting', 'waiting']) });
  assert.deepEqual(labels(l), TITLES);
  assert.deepEqual(states(l), ['done', 'running', 'todo', 'todo']);
  assert.equal(l.cur, 1);
  assert.equal(l.tone, 'running');
  assert.equal(l.full, false);
  assert.deepEqual(l.headline, { title: 'Working', sub: 'run 2 of 4', href: '' });
  assert.deepEqual(l.foot, { prev: 'Roles and permissions', word: 'Next:', next: 'Billing data' });
  assert.equal(l.key, 'm1,m2,m3,m4');
  assert.deepEqual(l.also, []);
  assert.deepEqual(l.loops, []);
  assert.deepEqual(l.parked, []);
  assert.equal(l.arrow, null);
  assert.equal(l.chip, null);
  assert.deepEqual(l.at, { index: 1, of: 4, label: 'Invites' });
  assert.equal(l.say, 'Step 2 of 4: Invites, running');
  assert.equal(l.sayKey, 'm2|running');
  assert.deepEqual(l.steps[1], { id: 'm2', label: 'Invites', kind: 'run', fam: 'slate', icon: '', col: 1, state: 'running',
    round: 1, waits: false, tasks: null, text: 'Invites · running' });
  assert.equal(l.steps[2].text, 'Billing data · not started');
  // The same keys runLine answers.
  assert.deepEqual(Object.keys(l).sort(), Object.keys(planningLine()).sort());
});

test('the run counted is the one that works, past a run that still waits', () => {
  const l = sequenceLineOf({ view: plain(['done', 'waiting', 'working', 'waiting']) });
  assert.deepEqual(l.headline, { title: 'Working', sub: 'run 3 of 4', href: '' });
});

test("a member's state: each one, as a step's state", () => {
  const all = ['done', 'working', 'needs-you', 'paused', 'failed', 'stopped', 'waiting', 'skipped', 'canceled'];
  const v = view(all.map((s, i) => member(i + 1, `Run ${i + 1}`, s)), { state: 'needs-you' });
  assert.deepEqual(states(sequenceLineOf({ view: v })),
    ['done', 'running', 'asking', 'paused', 'failed', 'stopped', 'todo', 'skipped', 'skipped']);
});

test('plans first, before it grew: the first run\'s steps, then one stop per plan it lists', () => {
  const head = { line: planningLine() };
  const l = sequenceLineOf({ view: growing('working'), head });
  assert.equal(l.steps.length, 7);
  assert.deepEqual(labels(l).slice(0, 3), ['Read the task', 'Write the plans', 'Check']);
  assert.deepEqual(labels(l).slice(3), ['Plan 1', 'Plan 2', 'Plan 3', 'Plan 4']);
  assert.deepEqual(states(l).slice(3), ['todo', 'todo', 'todo', 'todo']);
  assert.deepEqual(l.headline, { title: 'Planning', sub: '1 of 4 plans', href: '' });
  // The first run's own cur and task cells pass through.
  assert.equal(l.cur, head.line.cur);
  assert.equal(l.cur, 1);
  assert.deepEqual(l.steps[1].tasks, head.line.steps[1].tasks);
  assert.deepEqual(l.steps[1].tasks.cells, ['done', 'now', 'todo', 'todo']);
  assert.equal(l.tone, 'running');
  assert.deepEqual(l.foot, { prev: 'Read the task', word: 'Next:', next: 'Check' });
  // With the tasks' titles, the stops say them.
  const titled = sequenceLineOf({ view: growing('working'), head: { ...head, tasks: TITLES.map((title) => ({ title, state: 'pending' })) } });
  assert.deepEqual(labels(titled).slice(3), TITLES);
});

test('plans first: at most 20 plan stops; the sub still counts every plan', () => {
  const line = planningLine();
  line.steps[1] = { ...line.steps[1], tasks: { total: 25, done: 1, cells: ['done', 'now', ...Array(23).fill('todo')] } };
  const l = sequenceLineOf({ view: growing('working'), head: { line } });
  assert.equal(l.steps.length, 3 + 20);
  assert.equal(l.steps.at(-1).label, 'Plan 20');
  assert.equal(l.headline.sub, '1 of 25 plans');
});

test("while the first run works, the bubble is its own line's: its cur, else its first step not done", () => {
  assert.equal(sequenceLineOf({ view: growing('working'), head: { line: { ...planningLine(), cur: 2 } } }).cur, 2, 'its own cur');
  assert.equal(sequenceLineOf({ view: growing('working'), head: { line: { ...planningLine(), cur: -1 } } }).cur, 1,
    'no cur of its own: its first step not done');
  assert.equal(sequenceLineOf({ view: growing('working'), head: { line: { ...planningLine(), cur: 5 } } }).cur, 1,
    'a cur past its own steps is not taken');
});

test("a growing sequence's planning run is the member marked plans", () => {
  const v = view([member(1, 'Roles and permissions', 'done'), member(2, 'Plan: Team accounts', 'working', { plans: true })],
    { grow: { state: 'pending', workflowId: 'wf_build' } });
  const l = sequenceLineOf({ view: v });
  assert.deepEqual(labels(l), ['Plan', 'Roles and permissions']);
  assert.deepEqual(states(l), ['running', 'done']);
});

test('plans first, before it lists any plan: one Build stop; no head: one Plan stop', () => {
  const l = sequenceLineOf({ view: growing('working'), head: { line: readingLine() } });
  assert.deepEqual(labels(l), ['Read the task', 'Write the plans', 'Check', 'Build']);
  assert.equal(l.headline.title, 'Planning');
  assert.equal(l.headline.sub, readingLine().headline.sub, 'no task cells: its own sub');
  const bare = sequenceLineOf({ view: growing('working') });
  assert.deepEqual(labels(bare), ['Plan', 'Build']);
  assert.deepEqual(states(bare), ['running', 'todo']);
  assert.equal(bare.cur, 0);
  assert.equal(bare.headline.title, 'Planning');
});

test('the first run\'s round chip, arrow and parked steps pass through only while it works', () => {
  const line = { ...planningLine(), chip: { n: 2, last: false }, parked: [{ j: 2, t: 1, wireId: 'w9' }],
    arrow: { j: 2, t: 1, wireId: 'w9', issues: 1, last: false } };
  const working = sequenceLineOf({ view: growing('working'), head: { line } });
  assert.deepEqual(working.chip, line.chip);
  assert.deepEqual(working.parked, line.parked);
  assert.deepEqual(working.arrow, line.arrow);
  const building = sequenceLineOf({ view: growing('done', ['working', 'waiting'], { state: 'done', workflowId: 'wf_build' }),
    head: { line: { ...doneLine(), chip: { n: 2, last: false } } } });
  assert.equal(building.chip, null);
  assert.deepEqual(building.parked, []);
  assert.equal(building.arrow, null);
});

test('plans first, building plan 2 of 4', () => {
  const v = growing('done', ['done', 'working', 'waiting', 'waiting'], { state: 'done', workflowId: 'wf_build' });
  const l = sequenceLineOf({ view: v, head: { line: doneLine() } });
  assert.equal(l.steps.length, 7);
  assert.deepEqual(labels(l).slice(3), TITLES);
  assert.deepEqual(states(l), ['done', 'done', 'done', 'done', 'running', 'todo', 'todo']);
  assert.equal(l.cur, 4);
  assert.deepEqual(l.headline, { title: 'Building', sub: 'plan 2 of 4', href: '' });
  assert.equal(l.key, 'n_read,n_write,n_check,m2,m3,m4,m5');
  // A step the planning run never reached is no stop to point at: the bubble is on the build run.
  const unreached = { ...doneLine(), steps: doneLine().steps.map((s, i) => (i === 2 ? { ...s, state: 'todo' } : s)) };
  assert.equal(sequenceLineOf({ view: v, head: { line: unreached } }).cur, 4);
  // Planned again: the first run works once more, with build runs already listed.
  const again = sequenceLineOf({ view: growing('working', ['skipped', 'skipped'], { state: 'pending', workflowId: 'wf_build' }),
    head: { line: planningLine() } });
  assert.deepEqual(again.headline, { title: 'Planning', sub: '1 of 4 plans', href: '' });
});

test('stopped: tone failed, and the stop says why', () => {
  const stop = (reason) => ({ position: 2, title: 'Invites', reason, waiting: 2, alsoSkips: [] });
  const l = sequenceLineOf({ view: plain(['done', 'failed', 'waiting', 'waiting'], { state: 'stopped', stop: stop('failed') }) });
  assert.equal(l.tone, 'failed');
  assert.equal(l.cur, 1);
  assert.deepEqual(l.headline, { title: 'Stopped', sub: '“Invites” failed', href: '' });
  assert.equal(l.steps[2].text, 'Billing data · not reached', 'a stopped sequence never gets to it');
  const sub =(reason, s) => sequenceLineOf({ view: plain(['done', s, 'waiting', 'waiting'], { state: 'stopped', stop: stop(reason) }) }).headline.sub;
  assert.equal(sub('stopped', 'stopped'), '“Invites” was stopped');
  const byReviewer = sequenceLineOf({ view: plain(['done', 'stopped', 'waiting', 'waiting'], { state: 'stopped', stop: { ...stop('stopped'), by: 'reviewer', reviewReason: 'the plan said stop.' } }) });
  assert.equal(byReviewer.headline.sub, '“Invites” was stopped by the reviewer: the plan said stop');
  assert.equal(sub('not-started', 'failed'), '“Invites” could not start');
});

test("a growth stop: C15's words", () => {
  const stopped = (grow) => sequenceLineOf({ view: growing('done', [], { workflowId: 'wf_build', ...grow }, {
    state: 'stopped', stop: { position: 1, title: 'Plan: Team accounts', reason: grow.reason, waiting: 0, alsoSkips: [] } }) });
  assert.equal(stopped({ state: 'held', reason: 'open-plans', plans: 4, open: [{ id: 'p2', title: 'Invites' }, { id: 'p3', title: 'Billing data' }] })
    .headline.sub, '“Plan: Team accounts” has 4 plans. 2 still have open points: Invites, Billing data. Build anyway, or plan again.');
  assert.equal(stopped({ state: 'failed', reason: 'no-plans', text: 'plans.json is missing' }).headline.sub,
    '“Plan: Team accounts” wrote no plans: plans.json is missing');
  assert.equal(stopped({ state: 'failed', reason: 'too-many', text: 'It wrote 25 plans; a run sequence builds at most 19 after its planning run.' })
    .headline.sub, '“Plan: Team accounts”: It wrote 25 plans; a run sequence builds at most 19 after its planning run.');
  assert.equal(stopped({ state: 'failed', reason: 'refused', text: 'Run 3: no such workflow' }).headline.sub,
    'The plans of “Plan: Team accounts” could not be queued: Run 3: no such workflow');
  assert.equal(stopped({ state: 'held', reason: 'open-plans', plans: 4, open: [] }).tone, 'failed');
});

test('a growth stop: the line says growStopText\'s one sentence, for every reason and odd counts too', () => {
  for (const grow of [
    { state: 'held', reason: 'open-plans', plans: 4, open: [{ id: 'p2', title: 'Invites' }] },
    { state: 'held', reason: 'open-plans', plans: 3.7, open: [{ id: 'p2', title: 7 }, ['x']] },
    { state: 'failed', reason: 'no-plans', text: 'plans.json is missing' },
    { state: 'failed', reason: 'too-many', text: 'It wrote 25 plans.' },
    { state: 'failed', reason: 'refused', text: 'Run 2: no such workflow' },
  ]) {
    const v = growing('done', [], { workflowId: 'wf_build', ...grow }, {
      state: 'stopped', stop: { position: 1, title: 'Plan: Team accounts', reason: grow.reason, waiting: 0, alsoSkips: [] } });
    const l = sequenceLineOf({ view: v });
    assert.equal(l.headline.sub, growStopText(v), JSON.stringify(grow));
  }
});

test('done with a pull request: tone review, full; without one: done', () => {
  const l = sequenceLineOf({ view: plain(['done', 'done', 'done', 'done'], { state: 'done', pr: { open: 'draft', mode: 'one', url: URL_PR } }) });
  assert.equal(l.tone, 'review');
  assert.equal(l.full, true);
  assert.equal(l.cur, -1);
  assert.deepEqual(l.headline, { title: 'Pull request open', sub: '4 of 4 built', href: '' });
  assert.deepEqual(l.foot, { prev: 'Billing page', word: '', next: '' });
  assert.equal(l.at, null);
  const done = sequenceLineOf({ view: plain(['done', 'done', 'done', 'done'], { state: 'done' }) });
  assert.equal(done.tone, 'done');
  assert.deepEqual(done.headline, { title: 'Done', sub: '4 of 4 built', href: '' });
  const grown = sequenceLineOf({ view: growing('done', ['done', 'done', 'skipped'], { state: 'done', workflowId: 'wf_build' }, { state: 'done' }) });
  assert.equal(grown.headline.sub, '2 of 3 built', 'build runs only');
});

test('a sequence that only waits points at its first waiting member', () => {
  const l = sequenceLineOf({ view: plain(['waiting', 'waiting', 'waiting', 'waiting'], { state: 'waiting' }) });
  assert.equal(l.cur, 0);
  assert.equal(l.tone, 'starting');
  assert.deepEqual(l.headline, { title: 'Waiting', sub: '', href: '' });
  const skippedFirst = sequenceLineOf({ view: plain(['skipped', 'waiting', 'waiting', 'waiting'], { state: 'waiting' }) });
  assert.equal(skippedFirst.cur, 1);
});

test('needs you: a question, or a pause; canceled reads stopped', () => {
  const asks = sequenceLineOf({ view: plain(['done', 'needs-you', 'waiting', 'waiting'], { state: 'needs-you' }) });
  assert.equal(asks.tone, 'asking');
  assert.deepEqual(asks.headline, { title: 'Needs you', sub: '1 question', href: '' });
  assert.equal(asks.cur, 1);
  const paused = sequenceLineOf({ view: plain(['done', 'paused', 'waiting', 'waiting'], { state: 'needs-you' }) });
  assert.deepEqual(paused.headline, { title: 'Needs you', sub: 'paused', href: '' });
  const canceled = sequenceLineOf({ view: plain(['done', 'canceled', 'canceled', 'canceled'], { state: 'canceled' }) });
  assert.equal(canceled.tone, 'stopped');
  assert.equal(canceled.headline.title, 'Stopped');
  assert.equal(canceled.cur, -1, 'nothing left to do');
});

test('the painter takes it', async () => {
  const { paintRunLine } = await import('../ui/public/run-line.mjs');
  const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
  try {
    const host = dom.window.document.body.appendChild(dom.window.document.createElement('div'));
    const l = sequenceLineOf({ view: growing('done', ['done', 'working', 'waiting', 'waiting'], { state: 'done', workflowId: 'wf_build' }),
      head: { line: doneLine() } });
    assert.doesNotThrow(() => paintRunLine(host, l, { width: 272, narrow: true }));
    assert.equal(host.hidden, false);
    assert.equal(host.querySelectorAll('.rl-dot').length, 7);
    assert.equal(host.querySelectorAll('.rl-pill').length, 7);
    // A member's stop has no icon: the painter draws the agent glyph in the slate colour.
    assert.ok(host.querySelectorAll('.rl-ava')[4].className.includes('h-slate'));
    assert.ok(host.querySelectorAll('.rl-ava')[4].innerHTML.includes('<svg'));
    // Planning, with the first run's task cells on its bubble.
    const planning = sequenceLineOf({ view: growing('working'), head: { line: planningLine() } });
    assert.doesNotThrow(() => paintRunLine(host, planning, { width: 272, narrow: true }));
    assert.equal(host.querySelectorAll('.rl-cells:not([hidden]) .rl-cell').length, 4);
    // A plain one, and a done one with nothing current.
    assert.doesNotThrow(() => paintRunLine(host, sequenceLineOf({ view: plain(['done', 'done', 'done', 'done'], { state: 'done' }) }),
      { width: 272, narrow: true }));
  } finally {
    dom.window.close();
  }
});

// ---- a sequence has no card

test('a sequence has no card of its own: each of its runs has one', () => {
  assert.equal(runCard.sequenceCardOf, undefined);
});

// ---- planRowsOf

test("planRowsOf: one row per plan the planning run's step lists, by the plan's own state", () => {
  const tasks = [{ title: 'Roles and permissions', state: 'done' }, { title: 'Invites', state: 'running' },
    { title: 'Billing data', state: 'pending' }, { title: 'Billing page', state: 'pending' }];
  const p = planRowsOf({ tasks });
  assert.equal(p.sub, '1 of 4 done');
  assert.deepEqual(p.rows, [
    { mark: 'done', text: 'Roles and permissions', end: 'Done' },
    { mark: 'work', text: 'Invites', end: 'Planning' },
    { mark: 'todo', text: 'Billing data', end: '' },
    { mark: 'todo', text: 'Billing page', end: '' },
  ]);
  // A task cell's word reads the same as the task's state.
  const words = (state) => planRowsOf({ tasks: [{ title: 'A', state }] }).rows[0];
  assert.deepEqual(['todo', 'now', 'start', 'failed', 'fail', 'error', 'odd'].map(words).map((r) => [r.mark, r.end]),
    [['todo', ''], ['work', 'Planning'], ['work', 'Planning'], ['failed', 'Failed'], ['failed', 'Failed'], ['failed', 'Failed'], ['todo', '']]);
});

test('planRowsOf: a written plan is done, whatever builds it later; no row ever says building', () => {
  const p = planRowsOf({ tasks: [{ title: 'Remove levels', state: 'done' }] });
  assert.deepEqual(p, { sub: '1 of 1 done', rows: [{ mark: 'done', text: 'Remove levels', end: 'Done' }] });
  // The run that builds a plan is no input: the rows read the plans only.
  assert.deepEqual(planRowsOf({ tasks: [{ title: 'Remove levels', state: 'done' }], view: { members: [{ position: 2, state: 'working' }] } }), p);
});

test('planRowsOf: null with no plan known', () => {
  assert.equal(planRowsOf({ tasks: [] }), null);
  assert.equal(planRowsOf({ tasks: null }), null);
  assert.equal(planRowsOf({ tasks: [7, 'x', null] }), null);
  assert.equal(planRowsOf(), null);
});
