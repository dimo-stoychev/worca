// test/run-line.test.mjs — the run page's one-line status bar, as a model (src/shared/run-line.mjs): each step's
// state and round, the bubble's step, who sent work back to whom, the task cells, the headline, the footer and the
// sentence a screen reader hears. Cut from the real ledger of run 0d95162d and from hand graphs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineSteps, runLine } from '../src/shared/run-line.mjs';
import { stepOrder } from '../src/shared/graph/steps.mjs';
import { runModel } from '../src/shared/run-model.mjs';
import { shipped, shippedGraphs, pipeline, ledger, at, moment, chain, nested } from './helpers/run-line-fixtures.mjs';

const line = (run, extra = {}) => runLine({ run, ...extra });
const states = (l) => l.steps.map((s) => s.state);
const rounds = (l) => l.steps.map((s) => s.round);
const act = (...ids) => ids.map((executionId) => ({ nodeId: executionId.split(':')[1], executionId }));
const PR = { url: 'https://github.com/acme/app/pull/5', number: 5, state: 'OPEN' };
const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
};
/** Promo video: Promo: explore (1) and Promo: voices (2, a script) side by side, Promo: voice (4) behind voices. */
const promo = (specs, active) => ({ stepper: shipped('wf_promo_video'), status: 'running', steps: ledger(specs), active });

test('fixtures: the pipeline ledger and its cuts', () => {
  const p = pipeline();
  assert.equal(p.steps.length, 20);
  assert.notEqual(pipeline().steps, p.steps, 'parsed per call');
  assert.deepEqual(at(pipeline(), 'x:n_implementer:3').wireDeliveries, { w7: 1, w8: 2 });
  const slice = at(pipeline(), 'x:n_implementer:1:p1t2');
  assert.deepEqual(slice.active, [{ nodeId: 'n_implementer', executionId: 'x:n_implementer:1' }]);
  assert.equal(slice.steps.at(-1).status, 'start');
  assert.equal(slice.steps.length, 7);
  assert.equal(moment(7).status, 'done');
  assert.deepEqual(moment(7).active, []);
  assert.equal(moment(7).steps.length, 20);
  assert.throws(() => at(pipeline(), 'x:n_nope:1'), /no row/);
  const rows = ledger([{ node: 'n_a' }, { node: 'n_b', wires: ['w1'] }, { node: 'n_a', status: 'start' }]);
  assert.deepEqual(rows.map((r) => [r.executionId, r.ordinal, r.cycle, r.status]),
    [['x:n_a:1', 1, 1, 'done'], ['x:n_b:1', 1, 1, 'done'], ['x:n_a:2', 2, 2, 'start']]);
  assert.deepEqual(rows[1].trigger, { wireIds: ['w1'], freshPorts: [] });
  assert.equal(Date.parse(rows[1].startedAt) - Date.parse(rows[0].startedAt), 60000);
  assert.equal(ledger([{ node: 'n_a', trigger: undefined }])[0].trigger, undefined, 'rest applies last');
  assert.deepEqual(stepOrder(chain(3, ['A'])).map((s) => s.id), ['n_s1', 'n_s2', 'n_s3']);
  assert.deepEqual(lineSteps(chain(3, ['A'])).steps.map((s) => s.label), ['A', 'Step 2', 'Step 3']);
  assert.deepEqual(lineSteps(nested().stepper).steps.map((s) => s.label),
    ['Plan', 'Plan Review', 'Decompose', 'Implementation', 'Review Implementation', 'Verifier']);
});

test('lineSteps: label, kind, colour, icon and fans from the manifest alone', () => {
  const g = lineSteps(pipeline().stepper);
  assert.equal(g.key, 'n_refiner,n_decomposer,n_implementer,n_reviewer');
  assert.deepEqual(g.steps.map((s) => [s.id, s.label, s.kind, s.fam, s.col, s.fans]), [
    ['n_refiner', 'Refine Plan', 'agent', 'green', 0, false],
    ['n_decomposer', 'Decompose', 'agent', 'blue', 1, false],
    ['n_implementer', 'Implementation', 'agent', 'peach', 2, true],
    ['n_reviewer', 'Review Implementation', 'agent', 'blue', 3, false],
  ]);
  assert.match(g.steps[2].icon, /^<path /);
  assert.deepEqual(Object.keys(g.steps[0]), ['id', 'label', 'kind', 'fam', 'icon', 'col', 'fans']);
  assert.deepEqual(g.spans, [
    { wireId: 'w7', from: 'n_refiner', fromPort: 'revise', to: 'n_refiner', senders: [0], targets: [0], maxCycles: 2 },
    { wireId: 'w8', from: 'n_reviewer', fromPort: 'review', to: 'n_implementer', senders: [3], targets: [2], maxCycles: 3 },
  ]);

  // An expands input with no wire into it does not fan out (wf_default's Implementation).
  const def = lineSteps(shipped('wf_default'));
  assert.equal(def.steps.find((s) => s.id === 'n_impl').fans, false);

  const hand = chain(2);
  hand.graph.nodes[1].icon = '<script>alert(1)</script>';
  hand.graph.nodes[2].kind = 'script';
  hand.graph.nodes[2].label = '';
  hand.graph.nodes[2].key = 'deckPdf';
  hand.graph.wires.push({ id: 'w9', from: { node: 'n_s2', port: 'out' }, to: { node: 'n_s1', port: 'fix' }, loop: true });
  hand.graph.wires.push({ id: 'w10', from: { node: 'n_s2', port: 'out' }, to: { node: 'n_s1', port: 'fix' }, loop: true,
    maxCycles: null });
  hand.graph.wires.push({ id: 'w11', from: { node: 'n_s2', port: 'out' }, to: { node: 'n_s1', port: 'fix' }, loop: true,
    maxCycles: 0 });
  const h = lineSteps(hand);
  assert.equal(h.steps[0].icon, '', 'markup outside the icon allowlist is dropped');
  assert.equal(h.steps[0].fam, 'blue', 'an agent with no colour');
  assert.deepEqual([h.steps[1].kind, h.steps[1].fam, h.steps[1].label], ['script', 'amber', 'deckPdf']);
  assert.deepEqual(h.spans.map((s) => s.maxCycles), [3, 3, 3], 'no, null or a zero maxCycles reads as the default');

  // An expands input fed by a wire whose far end names no node does not fan out.
  const ghost = nested().stepper;
  ghost.graph.wires.find((w) => w.id === 'w4').from.node = 'n_ghost';
  assert.equal(lineSteps(ghost).steps.find((s) => s.id === 'n_impl').fans, false);
  assert.equal(lineSteps(nested().stepper).steps.find((s) => s.id === 'n_impl').fans, true);

  const empty = { key: '', steps: [], spans: [] };
  assert.deepEqual(lineSteps(null), empty);
  assert.deepEqual(lineSteps({}), empty);
  assert.deepEqual(lineSteps({ version: 1, steps: [{ key: 'plan' }] }), empty);
  assert.deepEqual(lineSteps('x'), empty);
});

test('the line has every field, and each step every field', () => {
  const l = line(moment(5));
  assert.deepEqual(Object.keys(l), ['key', 'tone', 'full', 'headline', 'steps', 'cur', 'also', 'at', 'parked', 'arrow',
    'chip', 'foot', 'say', 'sayKey', 'loops']);
  assert.deepEqual(Object.keys(l.steps[0]), ['id', 'label', 'kind', 'fam', 'icon', 'col', 'state', 'round', 'waits',
    'tasks', 'text']);
  assert.deepEqual(Object.keys(l.headline), ['title', 'sub', 'href']);
  assert.deepEqual(Object.keys(l.foot), ['prev', 'word', 'next']);
  assert.equal(l.key, 'n_refiner,n_decomposer,n_implementer,n_reviewer');
  assert.deepEqual(l.at, { index: 2, of: 4, label: 'Implementation' });
  assert.equal(line(moment(7)).at, null);
});

test('state by the latest run', () => {
  const two = (specs, over = {}) => line({ stepper: chain(2), status: 'running', active: [], steps: ledger(specs), ...over });
  // An error in an earlier run does not stick (run-decor's statusOf would keep it).
  assert.deepEqual(states(two([{ node: 'n_s1', status: 'error' }, { node: 'n_s1' }, { node: 'n_s2', status: 'start' }],
    { active: act('x:n_s2:1') })), ['done', 'running']);
  assert.deepEqual(states(two([{ node: 'n_s1' }, { node: 'n_s1', status: 'error' }], { status: 'error' })),
    ['failed', 'todo']);
  // A fanned-out run is one execution: an error in one slice fails the step, whatever the slices after it did.
  const slices = line(at(pipeline(), 'x:n_implementer:1:p1t3', { status: 'error', active: [] }));
  assert.equal(slices.steps[2].state, 'stopped', 'a start row in an ended run');
  const p = pipeline();
  p.steps.find((r) => r.executionId === 'x:n_implementer:1:p1t2').status = 'error';
  assert.equal(line(at(p, 'x:n_implementer:1:p1t3', { row: 'done', status: 'error', active: [] })).steps[2].state, 'failed');
  assert.equal(line(at(p, 'x:n_implementer:2', { row: 'done' })).steps[2].state, 'done', 'the next run is the latest');
  // Paused and stopped rows; a start row in a paused, an interrupted, an ended and a live run.
  assert.deepEqual(states(two([{ node: 'n_s1', status: 'paused' }, { node: 'n_s2', status: 'stopped' }],
    { status: 'stopped' })), ['paused', 'stopped']);
  assert.deepEqual(states(two([{ node: 'n_s1' }, { node: 'n_s2', status: 'start' }], { status: 'paused' })),
    ['done', 'paused']);
  assert.deepEqual(states(two([{ node: 'n_s1' }, { node: 'n_s2', status: 'start' }], { status: 'interrupted' })),
    ['done', 'paused']);
  assert.deepEqual(states(two([{ node: 'n_s1' }, { node: 'n_s2', status: 'start' }], { status: 'error' })),
    ['done', 'stopped']);
  assert.deepEqual(states(two([{ node: 'n_s1' }, { node: 'n_s2', status: 'start' }])), ['done', 'running']);
  // In flight while paused is not running: its rows decide (the composite parent stays listed in `active`).
  assert.equal(line(at(pipeline(), 'x:n_implementer:1:p1t2', { status: 'paused' })).steps[2].state, 'paused');
  assert.deepEqual(states(two([{ node: 'n_s1' }], { status: 'paused', active: act('x:n_s2:1') })), ['done', 'todo']);
  // A paused slice wins over a stopped one in the same run.
  const mixed = line(at(pipeline(), 'x:n_implementer:1:p1t2', { row: 'stopped', status: 'stopped', active: [] }));
  assert.equal(mixed.steps[2].state, 'stopped');
  const pausedSlice = pipeline();
  pausedSlice.steps.find((r) => r.executionId === 'x:n_implementer:1:p1t1').status = 'paused';
  assert.equal(line(at(pausedSlice, 'x:n_implementer:1:p1t2', { row: 'stopped', status: 'stopped', active: [] }))
    .steps[2].state, 'paused');
  assert.deepEqual(states(two([{ node: 'n_s1' }], { status: 'pausing', active: act('x:n_s2:1') })), ['done', 'running']);
  assert.deepEqual(states(two([{ node: 'n_s1' }], { status: 'starting', active: act('x:n_s2:1') })), ['done', 'running']);
  assert.deepEqual(states(two([{ node: 'n_s1' }, { node: 'n_s2', status: 'start' }], { status: 'pausing' })),
    ['done', 'paused']);
  assert.deepEqual(states(two([{ node: 'n_s1' }, { node: 'n_s2', status: 'start' }], { status: 'stopped' })),
    ['done', 'stopped']);
  // A finished row still listed in `active` is not in flight, whichever way it finished.
  for (const [row, state] of [['error', 'failed'], ['stopped', 'stopped'], ['paused', 'paused']]) {
    assert.equal(line(at(pipeline(), 'x:n_implementer:2', { row })).steps[2].state, state, row);
  }
  // No rows: skipped once the run is done, else todo.
  assert.deepEqual(states(two([{ node: 'n_s1' }], { status: 'done' })), ['done', 'skipped']);
  assert.deepEqual(states(two([{ node: 'n_s1' }], { status: 'stopped' })), ['done', 'todo']);
  // Rounds: the highest ordinal over the step's rows (slices carry their parent's), 0 when never started.
  assert.deepEqual(rounds(line(moment(7))), [2, 1, 3, 3]);
  assert.deepEqual(rounds(line(moment(1))), [1, 0, 0, 0]);
  const cycleOnly = pipeline();
  for (const r of cycleOnly.steps) delete r.ordinal;
  assert.deepEqual(rounds(line(at(cycleOnly, 'x:n_reviewer:3', { row: 'done' }))), [2, 1, 3, 3], 'cycle when no ordinal');
});

test('steps side by side', () => {
  const a = line(promo([{ node: 'n_setup' }, { node: 'n_explore', status: 'start' }, { node: 'n_voices', status: 'start' }],
    act('x:n_explore:1', 'x:n_voices:1')));
  assert.equal(a.cur, 1);
  assert.deepEqual(a.also, [2]);
  assert.deepEqual(states(a).slice(0, 3), ['done', 'running', 'running']);
  assert.deepEqual(a.headline, { title: 'Promo: explore', sub: '2 steps at once', href: '' });
  const b = line(promo([{ node: 'n_setup' }, { node: 'n_explore', status: 'start' }, { node: 'n_voices' },
    { node: 'n_voice', status: 'start' }], act('x:n_voice:1', 'x:n_explore:1')));
  assert.equal(b.cur, 1);
  assert.deepEqual(b.also, [4]);
  assert.equal(b.steps[2].state, 'done', 'voices finished right of the bubble');
  assert.equal(b.steps[4].state, 'running');
});

test('asking', () => {
  const clarify = { kind: 'clarify', nodeId: 'n_voices', questions: [{ id: 'q1' }] };
  const a = line({ ...promo([{ node: 'n_setup' }, { node: 'n_explore', status: 'start' }, { node: 'n_voices', status: 'start' }],
    act('x:n_explore:1', 'x:n_voices:1')), pendingQuestion: clarify });
  assert.equal(a.tone, 'asking');
  assert.equal(a.cur, 2, 'the asking step, not the leftmost running one');
  assert.deepEqual(states(a).slice(0, 3), ['done', 'running', 'asking']);
  assert.deepEqual(a.also, [1]);
  const gate = line(at(pipeline(), 'x:n_reviewer:1', { row: 'done', active: [],
    pendingQuestion: { kind: 'gate', nodeId: 'n_reviewer', wireId: 'w8' } }));
  assert.equal(gate.cur, 3);
  assert.equal(gate.steps[3].state, 'asking');
  // An ask naming an OR card: the first step reached walking in, depth-first in wire order (w8 before w9).
  const or = line(at(nested(), 'x:n_or:1', { row: 'done', active: [], pendingQuestion: { kind: 'gate', nodeId: 'n_or' } }));
  assert.equal(or.cur, 4);
  assert.equal(or.steps[4].state, 'asking');
  // Through a helper card: End is fed by the OR's step only through an AND card.
  const and = chain(2);
  and.graph.nodes.push({ id: 'n_and', kind: 'and', label: 'AND', x: 0, y: 0 });
  and.graph.wires.find((w) => w.to.node === 'n_end').to.node = 'n_and';
  and.graph.wires.push({ id: 'w9', from: { node: 'n_and', port: 'out' }, to: { node: 'n_end', port: 'in' } });
  const viaAnd = line({ stepper: and, status: 'running', steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' }]), active: [],
    pendingQuestion: { kind: 'clarify', nodeId: 'n_end' } });
  assert.equal(viaAnd.cur, 1);
  assert.equal(viaAnd.steps[1].state, 'asking');
  // A helper-card cycle (OR ↔ AND) is walked once, each card once, then on to the step behind it.
  const cyc = chain(2);
  cyc.graph.nodes.push({ id: 'n_or', kind: 'or', label: 'OR', x: 0, y: 200 },
    { id: 'n_and', kind: 'and', label: 'AND', x: 0, y: 300 });
  cyc.graph.wires.push({ id: 'w8', from: { node: 'n_and', port: 'out' }, to: { node: 'n_or', port: 'in1' } },
    { id: 'w9', from: { node: 'n_or', port: 'out' }, to: { node: 'n_and', port: 'in1' } },
    { id: 'w10', from: { node: 'n_s1', port: 'out' }, to: { node: 'n_and', port: 'in2' } });
  const viaCycle = line({ stepper: cyc, status: 'running', steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' }]), active: [],
    pendingQuestion: { kind: 'gate', nodeId: 'n_or' } });
  assert.deepEqual([viaCycle.cur, viaCycle.steps[0].state], [0, 'asking']);
  // The fix asks a question: the step that sent the work back still waits under the line.
  const fixAsks = line(at(pipeline(), 'x:n_implementer:2', { pendingQuestion: { kind: 'clarify', nodeId: 'n_implementer',
    questions: [{ id: 'q1' }] } }));
  assert.deepEqual([fixAsks.tone, fixAsks.cur, fixAsks.parked], ['asking', 2, [{ j: 3, t: 2, wireId: 'w8' }]]);
  // No node id (a workflow, recovery or care ask): no asking step.
  const wf = line({ ...moment(1), pendingQuestion: { kind: 'workflow' } });
  assert.equal(wf.tone, 'asking');
  assert.equal(wf.cur, 0);
  assert.equal(wf.steps[0].state, 'running');
  // A question left on an ended run asks nothing.
  const ended = line({ ...moment(7), pendingQuestion: { kind: 'clarify', nodeId: 'n_reviewer' } });
  assert.equal(ended.tone, 'done');
  assert.equal(ended.steps[3].state, 'done');
});

// Shaper slice 8 (G11): an answer held for another run's turn is no open question.
test('held: the asked step reads paused, and the held words are the headline and the sentence', () => {
  const HELD = 'Answered · continues after run 7';
  const run = { ...moment(4), pendingQuestion: { kind: 'gate', nodeId: 'n_reviewer' } };
  const asking = line(run);
  const held = line(run, { held: HELD });
  assert.deepEqual([asking.tone, asking.steps[3].state], ['asking', 'asking']);
  assert.deepEqual([held.tone, held.cur, held.steps[3].state], ['paused', asking.cur, 'paused']);
  assert.equal(held.steps[3].text, 'Review Implementation · paused');
  assert.deepEqual(held.headline, { title: HELD, sub: '', href: '' });
  assert.equal(held.say, `Step 4 of 4: Review Implementation, ${HELD}`);
  assert.notEqual(held.sayKey, asking.sayKey);
  assert.notEqual(held.sayKey, line(run, { held: 'Answered · continues after Auth setup' }).sayKey, 'the reader\'s wording moves the sentence');
  // Read only while the run asks; an empty word leaves the line as it was.
  assert.deepEqual(line(moment(3), { held: HELD }), line(moment(3)));
  assert.deepEqual(line(run, { held: '' }), asking);
});

test('paused, failed, stopped', () => {
  const paused = line(at(pipeline(), 'x:n_implementer:2', { row: 'paused', status: 'paused', active: [] }));
  assert.deepEqual([paused.tone, paused.cur, paused.steps[2].state], ['paused', 2, 'paused']);
  const both = line({ ...promo([{ node: 'n_setup' }, { node: 'n_explore', status: 'paused' },
    { node: 'n_voices', status: 'paused' }], []), status: 'paused' });
  assert.equal(both.cur, 1, 'the leftmost paused step');
  // The failed bubble sits on the step of the last error row, not the leftmost failed step.
  const failed = line({ ...promo([{ node: 'n_setup' }, { node: 'n_explore', status: 'error' },
    { node: 'n_voices', status: 'error' }], []), status: 'error' });
  assert.deepEqual([failed.tone, failed.cur], ['failed', 2]);
  // A step beside the failed one can finish after the error row (the scheduler lets it end): the bubble stays on the
  // failed step.
  const late = line({ ...promo([{ node: 'n_setup' }, { node: 'n_explore', status: 'error' }, { node: 'n_voices' }], []),
    status: 'error' });
  assert.deepEqual([late.tone, late.cur, late.headline.title], ['failed', 1, 'Failed at Promo: explore']);
  const noError = line(at(pipeline(), 'x:n_implementer:2', { status: 'error', active: [] }));
  assert.deepEqual([noError.tone, noError.cur], ['failed', 2], 'no error row: the newest row\'s step');
  const stopped = line({ stepper: chain(3), status: 'stopped', active: [], steps: ledger([{ node: 'n_s1' },
    { node: 'n_s2', status: 'paused' }, { node: 'n_s3', status: 'stopped' }]) });
  assert.deepEqual([stopped.tone, stopped.cur], ['stopped', 1], 'the leftmost stopped or paused step');
  // An ended run parks nothing: Review Implementation sent the work back, yet nothing waits under the line.
  const ended = line(at(pipeline(), 'x:n_implementer:2', { row: 'stopped', status: 'stopped', active: [] }));
  assert.deepEqual([ended.tone, ended.cur, ended.parked, ended.arrow], ['stopped', 2, [], null]);
  assert.equal(ended.steps[3].waits, false);
  // A `starting` tone with rows has no bubble.
  const starting = line(moment(3), { model: { state: 'starting', line: 'Starting' } });
  assert.deepEqual([starting.tone, starting.cur, starting.also, starting.full], ['starting', -1, [], false]);
  assert.equal(starting.steps[2].state, 'running');
  // Between two steps a live run keeps its bubble on the newest row's step.
  const between = line(at(pipeline(), 'x:n_decomposer:1', { row: 'done', active: [] }));
  assert.deepEqual([between.tone, between.cur, between.steps[1].state], ['running', 1, 'done']);
});

test('tone and finished', () => {
  const tone = (run, extra) => { const l = line(run, extra); return [l.tone, l.full, l.cur]; };
  const done = (over) => ({ ...moment(7), ...over });
  assert.deepEqual(tone({ stepper: chain(2), steps: [], status: 'running', active: [] }), ['starting', false, -1]);
  assert.deepEqual(tone({ stepper: chain(2), steps: [], ticket: { status: 'scheduled', runAt: '2026-10-18T21:00:00Z' } }),
    ['starting', false, -1]);
  assert.deepEqual(tone(moment(1)), ['running', false, 0]);
  assert.deepEqual(tone({ ...moment(1), pendingQuestion: { kind: 'clarify', nodeId: 'n_refiner' } }), ['asking', false, 0]);
  assert.deepEqual(tone({ ...moment(1), status: 'paused' }), ['paused', false, 0]);
  assert.deepEqual(tone({ ...moment(1), status: 'error' }), ['failed', false, 0]);
  assert.deepEqual(tone({ ...moment(1), status: 'stopped' }), ['stopped', false, 0]);
  assert.deepEqual(tone(done()), ['done', true, -1]);
  assert.deepEqual(tone(done({ pr: PR })), ['review', true, -1]);
  assert.deepEqual(tone(done({ pr: { ...PR, mergeable: 'CONFLICTING' } })), ['review', true, -1]);
  assert.deepEqual(tone(done({ pr: { ...PR, state: 'MERGED' } })), ['merged', true, -1]);
  const full = line(done({ pr: PR }));
  assert.deepEqual([full.also, full.parked, full.arrow, full.chip], [[], [], null, null]);
  assert.deepEqual(states(full), ['done', 'done', 'done', 'done']);
  // A junk model reads as runModel(run); a known one is used as given.
  for (const model of ['x', { state: 'nope' }, {}, null]) {
    assert.deepEqual(tone(moment(1), { model }), ['running', false, 0], JSON.stringify(model));
  }
  assert.deepEqual(tone(moment(1), { model: { state: 'merged' } }), ['merged', true, -1]);
  assert.deepEqual(tone(moment(1), { model: { state: 'needs-you', prNeeds: true } }), ['review', true, -1]);
  assert.deepEqual(tone(moment(1), { model: runModel(moment(1)) }), ['running', false, 0]);
  // A finished run with a step that never ran.
  const skipped = line({ stepper: chain(3), status: 'done', endReached: true, active: [],
    steps: ledger([{ node: 'n_s1' }, { node: 'n_s3' }]) });
  assert.deepEqual(states(skipped), ['done', 'skipped', 'done']);
});

test('no steps, one step, junk', () => {
  const bare = runLine();
  assert.deepEqual([bare.tone, bare.full, bare.steps, bare.cur, bare.also, bare.key, bare.at, bare.loops],
    ['stopped', false, [], -1, [], '', null, []]);
  assert.deepEqual([runLine(null).headline.title, runLine(null).say, runLine(null).foot], ['Stopped', 'Stopped',
    { prev: '', word: '', next: '' }]);
  for (const input of [null, {}, 'x', 7, { run: null }, { run: 'x' }]) {
    const l = runLine(input);
    assert.equal(l.tone, 'stopped', JSON.stringify(input));
    assert.deepEqual(l.steps, []);
  }
  const v1 = line({ stepper: { version: 1, steps: [{ key: 'plan' }] }, status: 'running',
    steps: [{ executionId: 'x:plan:1', nodeId: 'plan', status: 'start' }], active: [] });
  assert.deepEqual(v1.steps, []);
  assert.equal(v1.cur, -1);
  const deciding = line({ stepper: { version: 2, graph: { nodes: [], wires: [] }, auto: { status: 'deciding' } },
    status: 'running', steps: [], active: [] });
  assert.deepEqual([deciding.steps, deciding.cur, deciding.tone], [[], -1, 'starting']);
  const defrag = line({ stepper: shipped('wf_memory_defrag'), status: 'running', steps: ledger([{ node: 'n_defrag',
    status: 'start' }]), active: act('x:n_defrag:1') });
  assert.deepEqual([defrag.steps.length, defrag.cur, defrag.steps[0].state], [1, 0, 'running']);
  // Rows saved before triggers: rounds, no send-backs.
  const old = pipeline();
  for (const r of old.steps) delete r.trigger;
  const oldLine = line(at(old, 'x:n_implementer:3'));
  assert.deepEqual([oldLine.steps[2].round, oldLine.parked, oldLine.arrow], [3, [], null]);
  // A row with no nodeId or no executionId is not a row.
  const holes = moment(5);
  holes.steps.push({ executionId: 'x:n_reviewer:9', status: 'error' }, { nodeId: 'n_reviewer', status: 'error' }, null, 'x');
  assert.equal(line(holes).steps[3].state, 'done');
  // Junk in every field.
  for (const over of [{ steps: 'x' }, { steps: {} }, { active: 'x' }, { active: {} }, { active: [null, 'x', {}] },
    { progressFacts: 'x' }, { progressFacts: { tasks: 'x', reviews: 'x' } }, { tokens: 'x' }, { wireDeliveries: 'x' },
    { progressFacts: { tasks: { n_implementer: Infinity } } }, { progressFacts: { tasks: { n_implementer: 1e12 } } },
    { gate: 'x' }, { stepper: 'x' }, { stepper: { version: 2, graph: { nodes: [null, 'x', { id: 7 }], wires: 'x' } } },
    { pendingQuestion: 'x' }, { status: 7 }]) {
    assert.doesNotThrow(() => line({ ...moment(5), ...over }), JSON.stringify(over));
  }
  assert.equal(line(at(pipeline(), 'x:n_implementer:1:p1t2', { progressFacts: { tasks: { n_implementer: 1e12 } } }))
    .steps[2].tasks.cells.length, 10000, 'a junk task count draws a bounded line');
  // A count or a phase size that is not a whole number reads as its whole part.
  for (const count of [8.5, '8.5']) {
    assert.deepEqual(line(at(pipeline(), 'x:n_implementer:1:p1t2', { progressFacts: { tasks: { n_implementer: count } } }))
      .steps[2].tasks, { total: 8, done: 1, cells: ['done', 'now', 'todo', 'todo', 'todo', 'todo', 'todo', 'todo'] },
    JSON.stringify(count));
  }
  const half = pipeline();
  half.steps.find((r) => r.executionId === 'x:n_implementer:1:p1t2').taskTotal = 2.5;
  assert.deepEqual(line(at(half, 'x:n_implementer:1:p1t2')).steps[2].tasks, { total: 2, done: 1, cells: ['done', 'now'] });
  const later = pipeline();
  later.steps.find((r) => r.executionId === 'x:n_implementer:1:p2t1').taskTotal = 1.5;
  assert.deepEqual(line(at(later, 'x:n_implementer:1:p2t1')).steps[2].tasks,
    { total: 4, done: 3, cells: ['done', 'done', 'done', 'now'] });
  // A slice with no phase ordinal has no phase before it; two spellings of one ordinal are not before each other.
  const noOrd = pipeline();
  delete noOrd.steps.find((r) => r.executionId === 'x:n_implementer:1:p2t1').phaseOrdinal;
  assert.deepEqual(line(at(noOrd, 'x:n_implementer:1:p2t1')).steps[2].tasks.cells, ['now', 'done', 'done', 'todo']);
  const twoSpellings = pipeline();
  twoSpellings.steps.find((r) => r.executionId === 'x:n_implementer:1:p2t1').phaseOrdinal = '1.0';
  assert.deepEqual(line(at(twoSpellings, 'x:n_implementer:1:p2t1')).steps[2].tasks.cells, ['now', 'done', 'done', 'todo']);
  assert.doesNotThrow(() => runLine({ run: moment(7), end: 'x' }));
  assert.doesNotThrow(() => runLine({ run: moment(5), graph: 'x' }));
  assert.doesNotThrow(() => runLine({ run: moment(5), graph: { steps: 'x', spans: [] } }));
});

test('every shipped graph, never run and run once', () => {
  const graphs = shippedGraphs();
  assert.equal(graphs.length, 18);
  for (const tpl of graphs) {
    const stepper = shipped(tpl.id);
    const order = stepOrder(stepper);
    const fresh = line({ stepper, steps: [], status: 'running' });
    assert.equal(fresh.steps.length, order.length, tpl.id);
    assert.ok(fresh.steps.every((s) => s.state === 'todo'), tpl.id);
    assert.equal(fresh.cur, -1, tpl.id);
    const once = line({ stepper, steps: ledger(order.map((s) => ({ node: s.id }))), status: 'done', active: [],
      endReached: true });
    assert.equal(once.full, true, tpl.id);
    assert.ok(once.steps.every((s) => s.state === 'done'), tpl.id);
  }
});

test('the model does not change its input', () => {
  const input = deepFreeze({ run: moment(5), end: { key: 'merged', line: 'Merged', base: 'dev', prBase: 'dev',
    pr: { ref: 'acme/app#5', href: PR.url }, pushed: '' } });
  const a = runLine(input);
  const b = runLine(input);
  assert.deepEqual(a, b);
  assert.notEqual(a.steps, b.steps, 'fresh objects on every call');
  const graph = deepFreeze(lineSteps(moment(5).stepper));
  assert.deepEqual(runLine({ run: moment(5), graph }), a, 'a cached graph gives the same line');
});

test('the real ledger, moment by moment', () => {
  const r1 = line(at(pipeline(), 'x:n_refiner:1'));
  assert.deepEqual([r1.cur, r1.steps[0].round, r1.chip], [0, 1, null]);
  const r2 = line(at(pipeline(), 'x:n_refiner:2'));
  assert.equal(r2.steps[0].round, 2);
  assert.deepEqual(r2.chip, { n: 2, last: false }, 'a self-loop never says last');
  assert.deepEqual([r2.parked, r2.arrow], [[], null]);
  assert.deepEqual(r2.loops, [
    { wireId: 'w7', senders: [0], targets: [0], used: 1, spent: true },
    { wireId: 'w8', senders: [3], targets: [2], used: 0, spent: false },
  ]);
  const rev1 = line(at(pipeline(), 'x:n_reviewer:1'));
  assert.equal(rev1.cur, 3);
  assert.equal(rev1.steps[2].state, 'done');
  const fix = line(at(pipeline(), 'x:n_implementer:2'));
  assert.deepEqual([fix.cur, fix.steps[2].round], [2, 2]);
  assert.deepEqual(fix.parked, [{ j: 3, t: 2, wireId: 'w8' }]);
  assert.deepEqual(fix.arrow, { j: 3, t: 2, wireId: 'w8', issues: null, last: false });
  assert.deepEqual(fix.chip, { n: 2, last: false });
  assert.deepEqual([fix.steps[3].waits, fix.steps[2].waits], [true, false]);
  assert.equal(fix.steps[2].tasks, null, 'a fix run never fans out');
  const rev2 = line(at(pipeline(), 'x:n_reviewer:2'));
  assert.equal(rev2.cur, 3);
  assert.deepEqual(rev2.chip, { n: 2, last: false });
  assert.deepEqual([rev2.parked, rev2.arrow], [[], null]);
  const fix2 = line(at(pipeline(), 'x:n_implementer:3'));
  assert.deepEqual(fix2.chip, { n: 3, last: true });
  assert.equal(fix2.arrow.last, true);
  const done = line(moment(7));
  assert.deepEqual([done.full, done.cur], [true, -1]);
  assert.ok(done.steps.every((s) => s.state === 'done'));
  // Rows saved before triggers: the round alone, so the chip never says last.
  const old = pipeline();
  for (const r of old.steps) delete r.trigger;
  assert.deepEqual(line(at(old, 'x:n_implementer:3')).chip, { n: 3, last: false });
});

test('issues come from the newest pass only', () => {
  const facts = (review) => ({ progressFacts: { reviews: { n_reviewer: review } } });
  assert.equal(line(at(pipeline(), 'x:n_implementer:2', facts({ pass: 1, blocking: 2 }))).arrow.issues, 2);
  assert.equal(line(at(pipeline(), 'x:n_implementer:2', facts({ pass: 3, blocking: 2 }))).arrow.issues, null);
  assert.equal(line(at(pipeline(), 'x:n_implementer:3', facts({ pass: 1, blocking: 2 }))).arrow.issues, null,
    'a fact from the first pass does not count for the second');
  assert.equal(line(at(pipeline(), 'x:n_implementer:3', facts({ pass: 2, blocking: 0 }))).arrow.issues, 0);
});

test('the frame between a review and its fix', () => {
  for (const over of [{ row: 'done' }, { row: 'done', active: [] }]) {
    const l = line(at(pipeline(), 'x:n_reviewer:1', over));
    assert.equal(l.cur, 3, JSON.stringify(over));
    assert.equal(l.steps[3].state, 'done');
    assert.deepEqual([l.also, l.parked, l.arrow], [[], [], null]);
  }
  // The OR card's row is the delivery: the fix is listed in `active` before its own row exists.
  const l = line(at(nested(), 'x:n_or:1', { row: 'done', active: act('x:n_impl:2') }));
  assert.deepEqual([l.cur, l.steps[3].round, l.steps[3].state], [3, 2, 'running']);
  assert.deepEqual(l.parked, [{ j: 5, t: 3, wireId: 'w9' }]);
  assert.deepEqual([l.arrow.j, l.arrow.wireId], [5, 'w9']);
});

test('a direct loop wire, the target listed before its row', () => {
  const p = pipeline();
  const since = Date.parse(p.steps.find((r) => r.executionId === 'x:n_reviewer:1').startedAt);
  const frame = (over) => line(at(p, 'x:n_reviewer:1', { row: 'done', active: act('x:n_implementer:2'), ...over }));
  const fired = (ms) => ({ tokens: { 'n_reviewer.review': { seq: 4, type: 'md', path: 'r.md', firedAt: ms } } });
  const on = frame(fired(since + 30000));
  assert.deepEqual([on.cur, on.steps[2].round], [2, 2]);
  assert.deepEqual(on.parked, [{ j: 3, t: 2, wireId: 'w8' }]);
  assert.deepEqual(on.arrow, { j: 3, t: 2, wireId: 'w8', issues: null, last: false });
  // The fix has not begun: the fan-out before it draws no cells, the chip shows alone (C8), as on the next frame.
  assert.equal(on.steps[2].tasks, null);
  assert.equal(on.steps[2].text, 'Implementation · running, round 2');
  assert.equal(on.say, 'Step 3 of 4: Implementation, running, round 2. Sent back by Review Implementation. Waiting under '
    + 'the line: Review Implementation');
  assert.equal(frame(fired(since)).arrow.j, 3, 'fired at the start of the row counts');
  const older = frame(fired(since - 1));
  assert.deepEqual([older.cur, older.parked, older.arrow], [2, [], null]);
  assert.deepEqual(frame({ ...fired(since + 30000), gate: { wireId: 'w8', fromNode: 'n_reviewer' } }).parked, []);
  assert.deepEqual(frame({ ...fired(since + 30000), gate: { wireId: 'w7' } }).parked, [{ j: 3, t: 2, wireId: 'w8' }]);
  assert.deepEqual(frame({ tokens: { 'n_reviewer.review': { seq: 4 } } }).parked, [], 'a token with no firedAt');
  const noStart = pipeline();
  delete noStart.steps.find((r) => r.executionId === 'x:n_reviewer:1').startedAt;
  assert.deepEqual(line(at(noStart, 'x:n_reviewer:1', { row: 'done', active: act('x:n_implementer:2'),
    ...fired(since + 30000) })).parked, [], 'no startedAt: no delivery');
  // The fix's row exists: the row is the delivery, the token is not needed.
  assert.deepEqual(line(at(p, 'x:n_implementer:2')).parked, [{ j: 3, t: 2, wireId: 'w8' }]);
  // A slice carries its parent's id: a fanned-out parent with slices is not row-less, so no gap delivery.
  const fanned = { stepper: p.stepper, steps: ledger([{ node: 'n_refiner' }, { node: 'n_decomposer' }, { node: 'n_reviewer' },
    { node: 'n_implementer', executionId: 'x:n_implementer:1:p1t1', kind: 'task', parentExecutionId: 'x:n_implementer:1',
      taskId: 'p1t1', phaseOrdinal: 1, taskIndex: 1, taskTotal: 1 }]) };
  const late = Date.parse(fanned.steps[2].startedAt) + 30000;
  assert.deepEqual(line(at(fanned, 'x:n_implementer:1:p1t1', fired(late))).parked, []);
  const bare = { stepper: p.stepper, steps: fanned.steps.slice(0, 3) };
  assert.deepEqual(line(at(bare, 'x:n_reviewer:1', { row: 'done', active: act('x:n_implementer:1'), ...fired(late) })).parked,
    [{ j: 3, t: 2, wireId: 'w8' }], 'the same frame before the first slice row');
});

test('a loop inside a loop', () => {
  const n = (id, over = {}) => line(at(nested(), id, over));
  const m1 = n('x:n_impl:1');
  assert.deepEqual([m1.cur, m1.steps[3].round, m1.parked, m1.arrow, m1.chip, m1.steps[3].tasks], [3, 1, [], null, null, null]);
  const m2 = n('x:n_review:1');
  assert.deepEqual([m2.cur, m2.parked, m2.arrow, m2.chip], [4, [], null, null]);
  const m3 = n('x:n_verify:1');
  assert.deepEqual([m3.cur, m3.parked, m3.arrow, m3.chip], [5, [], null, null]);
  const m4 = n('x:n_impl:2', { progressFacts: { reviews: { n_verify: { pass: 1, blocking: 1 } } } });
  assert.deepEqual([m4.cur, m4.parked], [3, [{ j: 5, t: 3, wireId: 'w9' }]]);
  assert.deepEqual(m4.arrow, { j: 5, t: 3, wireId: 'w9', issues: 1, last: false });
  assert.deepEqual(m4.chip, { n: 2, last: false });
  const m5 = n('x:n_review:2');
  assert.deepEqual([m5.cur, m5.parked, m5.arrow], [4, [{ j: 5, t: 3, wireId: 'w9' }], null]);
  const m6 = n('x:n_impl:3', { progressFacts: { reviews: { n_review: { pass: 2, blocking: 1 },
    n_verify: { pass: 1, blocking: 1 } } } });
  assert.deepEqual(m6.parked, [{ j: 4, t: 3, wireId: 'w8' }, { j: 5, t: 3, wireId: 'w9' }]);
  assert.deepEqual(m6.arrow, { j: 4, t: 3, wireId: 'w8', issues: 1, last: false });
  assert.deepEqual(m6.chip, { n: 3, last: false });
  assert.deepEqual(m6.steps.map((s) => s.waits), [false, false, false, false, true, true]);
  const m7 = n('x:n_review:3');
  assert.deepEqual([m7.cur, m7.parked], [4, [{ j: 5, t: 3, wireId: 'w9' }]]);
  const m8 = n('x:n_verify:2');
  assert.deepEqual([m8.cur, m8.parked, m8.arrow, m8.chip], [5, [], null, { n: 2, last: false }]);
  const m9 = n('x:n_end:1', { row: 'done', status: 'done', active: [], endReached: true });
  assert.deepEqual([m9.full, m9.cur], [true, -1]);
});

test('two senders through one OR card in one pass', () => {
  const stepper = { version: 2, graph: {
    nodes: [{ id: 'n_task', kind: 'task', label: 'Task', x: 0, y: 0 },
      { id: 'n_impl', kind: 'agent', label: 'Implementation', x: 200, y: 0 },
      { id: 'n_ra', kind: 'agent', label: 'Review A', x: 400, y: 0 },
      { id: 'n_rb', kind: 'agent', label: 'Review B', x: 400, y: 100 },
      { id: 'n_or', kind: 'or', label: 'OR', x: 300, y: 200 }],
    wires: [{ id: 'w1', from: { node: 'n_task', port: 'task' }, to: { node: 'n_impl', port: 'in' } },
      { id: 'w2', from: { node: 'n_impl', port: 'done' }, to: { node: 'n_ra', port: 'in' } },
      { id: 'w3', from: { node: 'n_impl', port: 'done' }, to: { node: 'n_rb', port: 'in' } },
      { id: 'w4', from: { node: 'n_ra', port: 'review' }, to: { node: 'n_or', port: 'in1' }, loop: true, maxCycles: 3 },
      { id: 'w5', from: { node: 'n_rb', port: 'review' }, to: { node: 'n_or', port: 'in2' }, loop: true, maxCycles: 3 },
      { id: 'w6', from: { node: 'n_or', port: 'out' }, to: { node: 'n_impl', port: 'fix' } }],
  } };
  const steps = ledger([{ node: 'n_impl' }, { node: 'n_ra' }, { node: 'n_rb' }, { node: 'n_or', wires: ['w4', 'w5'] },
    { node: 'n_impl', wires: ['w6'] }]);
  const l = line(at({ stepper, steps }, 'x:n_impl:2', { progressFacts: { reviews: {
    n_ra: { pass: 1, blocking: 2 }, n_rb: { pass: 1, blocking: 1 } } } }));
  assert.deepEqual(l.parked, [{ j: 1, t: 0, wireId: 'w4' }, { j: 2, t: 0, wireId: 'w5' }]);
  assert.deepEqual(l.arrow, { j: 2, t: 0, wireId: 'w5', issues: 3, last: false });
  // Only the steps tied at that row count: a stale fact of the other sender is left out.
  const one = line(at({ stepper, steps }, 'x:n_impl:2', { progressFacts: { reviews: {
    n_ra: { pass: 2, blocking: 2 }, n_rb: { pass: 1, blocking: 1 } } } }));
  assert.equal(one.arrow.issues, 1);
});

test('a target right of its sender parks nothing', () => {
  const stepper = chain(3);
  stepper.graph.wires.push({ id: 'w9', from: { node: 'n_s1', port: 'out' }, to: { node: 'n_s3', port: 'fix' }, loop: true });
  const l = line(at({ stepper, steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' }, { node: 'n_s3' },
    { node: 'n_s3', wires: ['w9'] }]) }, 'x:n_s3:2'));
  assert.deepEqual([l.cur, l.parked, l.arrow, l.steps[0].waits], [2, [], null, false]);
  assert.deepEqual(l.chip, { n: 2, last: false });
});

test('after "another" the next round is the last again', () => {
  assert.equal(line(at(pipeline(), 'x:n_implementer:3', { wireDeliveries: { w7: 1, w8: 3 } })).chip.last, true);
  const p = pipeline();
  const i = p.steps.findIndex((r) => r.executionId === 'x:n_reviewer:3');
  p.steps.splice(i + 1, 0, { ...p.steps[i - 1], executionId: 'x:n_implementer:4', ordinal: 4, cycle: 4 });
  const l = line(at(p, 'x:n_implementer:4', { wireDeliveries: { w7: 1, w8: 0 } }));
  assert.deepEqual(l.chip, { n: 4, last: false });
  assert.deepEqual(l.loops.find((x) => x.wireId === 'w8'), { wireId: 'w8', senders: [3], targets: [2], used: 0,
    spent: false });
});

/** Presentation: Deck Review's send-back (w14 through the OR) fixed and reviewed again, every step through Deck
 *  Export run, then Deck Export's send-back (w19, allows 2) with Deck Builder's third round in flight. */
const presentation = () => ({ stepper: shipped('wf_presentation'), steps: ledger([
  { node: 'n_clarify', wires: ['w1'] }, { node: 'n_outputs', wires: ['w26'] }, { node: 'n_narr', wires: ['w2', 'w3'] },
  { node: 'n_system', wires: ['w4'] }, { node: 'n_build', wires: ['w5', 'w6', 'w37'] }, { node: 'n_audit', wires: ['w8'] },
  { node: 'n_review', wires: ['w7', 'w9', 'w21'] }, { node: 'n_or', wires: ['w14'] }, { node: 'n_build', wires: ['w15'] },
  { node: 'n_audit', wires: ['w8'] }, { node: 'n_review', wires: ['w9'] }, { node: 'n_pdf', wires: ['w27', 'w28'] },
  { node: 'n_audio', wires: ['w30', 'w31'] }, { node: 'n_bundle', wires: ['w22', 'w23'] },
  { node: 'n_export', wires: ['w17', 'w18', 'w24'] }, { node: 'n_or', wires: ['w19'] }, { node: 'n_build', wires: ['w15'] },
]) });

test('the arrow\'s own wire decides "· last"', () => {
  const l = line(at(presentation(), 'x:n_build:3'));
  assert.equal(l.cur, 4);
  assert.deepEqual(l.parked, [{ j: 10, t: 4, wireId: 'w19' }]);
  assert.deepEqual([l.arrow.j, l.arrow.wireId, l.arrow.last], [10, 'w19', true]);
  assert.deepEqual(l.chip, { n: 3, last: true });
  assert.equal(l.steps[6].waits, false, 'Deck Review passed after its own send-back');
  const loop = (w) => l.loops.find((x) => x.wireId === w);
  assert.deepEqual([loop('w14').used, loop('w14').spent], [1, false]);
  assert.deepEqual([loop('w19').used, loop('w19').spent], [1, true]);

  // The other order: Deck Export's send-back fixed first (w19 spent), then Deck Review's (w14, 1 of 3). The arrow is
  // Deck Review's, so round 3 is not the last, though a spent span also ends on Deck Builder.
  const swapped = { stepper: shipped('wf_presentation'), steps: ledger([
    { node: 'n_clarify', wires: ['w1'] }, { node: 'n_outputs', wires: ['w26'] }, { node: 'n_narr', wires: ['w2', 'w3'] },
    { node: 'n_system', wires: ['w4'] }, { node: 'n_build', wires: ['w5', 'w6', 'w37'] }, { node: 'n_audit', wires: ['w8'] },
    { node: 'n_review', wires: ['w7', 'w9', 'w21'] }, { node: 'n_pdf', wires: ['w27', 'w28'] },
    { node: 'n_audio', wires: ['w30', 'w31'] }, { node: 'n_bundle', wires: ['w22', 'w23'] },
    { node: 'n_export', wires: ['w17', 'w18', 'w24'] }, { node: 'n_or', wires: ['w19'] }, { node: 'n_build', wires: ['w15'] },
    { node: 'n_audit', wires: ['w8'] }, { node: 'n_review', wires: ['w9'] }, { node: 'n_or', wires: ['w14'] },
    { node: 'n_build', wires: ['w15'] },
  ]) };
  const s = line(at(swapped, 'x:n_build:3'));
  assert.equal(s.cur, 4);
  assert.deepEqual(s.parked, [{ j: 6, t: 4, wireId: 'w14' }, { j: 10, t: 4, wireId: 'w19' }]);
  assert.deepEqual([s.arrow.j, s.arrow.wireId, s.arrow.last], [6, 'w14', false]);
  assert.deepEqual(s.chip, { n: 3, last: false });
  assert.deepEqual([s.loops.find((x) => x.wireId === 'w19').spent, s.loops.find((x) => x.wireId === 'w14').spent],
    [true, false]);
});

test('the real ledger, moment by moment: tasks', () => {
  const cells = (...runs) => runs.flatMap(([cell, n]) => Array(n).fill(cell));
  const facts = { progressFacts: { tasks: { n_implementer: 8 } } };
  const p1t2 = line(at(pipeline(), 'x:n_implementer:1:p1t2', facts)).steps[2].tasks;
  assert.deepEqual(p1t2, { total: 8, done: 1, cells: cells(['done', 1], ['now', 1], ['todo', 6]) });
  const bare = line(at(pipeline(), 'x:n_implementer:1:p1t2')).steps[2].tasks;
  assert.deepEqual(bare, { total: 3, done: 1, cells: ['done', 'now', 'todo'] }, 'without the fact: the phases seen');
  assert.deepEqual(line(moment(3)).steps[2].tasks, { total: 8, done: 2,
    cells: cells(['done', 2], ['now', 1], ['todo', 5]) });
  // A later phase sits after the earlier phases' tasks; a failed slice is a fail cell.
  const p = pipeline();
  p.steps.find((r) => r.executionId === 'x:n_implementer:1:p2t1').status = 'error';
  assert.deepEqual(line(at(p, 'x:n_implementer:1:p4t1')).steps[2].tasks, { total: 6, done: 4,
    cells: ['done', 'done', 'done', 'fail', 'done', 'now'] });
  // Phases seen out of order still sit by their ordinals.
  const swapped = pipeline();
  const p2 = swapped.steps.findIndex((r) => r.executionId === 'x:n_implementer:1:p2t1');
  swapped.steps.splice(swapped.steps.findIndex((r) => r.executionId === 'x:n_implementer:1:p1t1'), 0,
    ...swapped.steps.splice(p2, 1));
  assert.deepEqual(line(at(swapped, 'x:n_implementer:1:p1t3')).steps[2].tasks,
    { total: 4, done: 3, cells: ['done', 'done', 'now', 'done'] });
  // A re-run slice counts once, by its last row.
  const again = pipeline();
  const i = again.steps.findIndex((r) => r.executionId === 'x:n_implementer:1:p1t2');
  again.steps.splice(i + 1, 0, { ...again.steps[i], status: 'error' });
  assert.deepEqual(line(at(again, 'x:n_implementer:1:p1t3', { row: 'done' })).steps[2].tasks,
    { total: 3, done: 2, cells: ['done', 'fail', 'done'] });
  // The decomposition's fact counts only for its own step, and a slice outside the cells is left out.
  const odd = pipeline();
  odd.steps.find((r) => r.executionId === 'x:n_implementer:1:p1t2').taskIndex = 9;
  assert.deepEqual(line(at(odd, 'x:n_implementer:1:p1t2', { progressFacts: { tasks: { n_reviewer: 8 } } })).steps[2].tasks,
    { total: 3, done: 1, cells: ['done', 'todo', 'todo'] });
  // Slices with no phase size: one cell per slice seen.
  const sizeless = pipeline();
  for (const r of sizeless.steps) delete r.taskTotal;
  assert.deepEqual(line(at(sizeless, 'x:n_implementer:1:p1t2')).steps[2].tasks, { total: 2, done: 1, cells: ['done', 'now'] });
  // Linear in phases: 40 000 one-task phases, each slice placed once (placing each by re-summing the phases before it
  // took about 3 s of CPU, the linear placement about 70 ms).
  const many = { stepper: pipeline().stepper, steps: ledger([{ node: 'n_refiner' }, { node: 'n_decomposer' },
    ...Array.from({ length: 40000 }, (_, k) => ({ node: 'n_implementer', executionId: `x:n_implementer:1:p${k + 1}t1`,
      kind: 'task', parentExecutionId: 'x:n_implementer:1', taskId: `p${k + 1}t1`, phaseOrdinal: k + 1, taskIndex: 1,
      taskTotal: 1 }))]) };
  const manyRun = at(many, 'x:n_implementer:1:p40000t1');
  const cpu = process.cpuUsage();
  const big = line(manyRun).steps[2].tasks;
  const spent = process.cpuUsage(cpu);
  assert.deepEqual([big.total, big.done, big.cells[9999]], [10000, 39999, 'done']);
  assert.ok((spent.user + spent.system) / 1000 < 700, `${(spent.user + spent.system) / 1000} ms of CPU`);
  // Every slice done; the fix rounds after it fan out no more; a step that does not fan out has none.
  assert.deepEqual(line(at(pipeline(), 'x:n_reviewer:1')).steps[2].tasks, { total: 8, done: 8, cells: cells(['done', 8]) });
  assert.equal(line(at(pipeline(), 'x:n_implementer:2')).steps[2].tasks, null);
  assert.equal(line(at(pipeline(), 'x:n_implementer:3')).steps[2].tasks, null);
  assert.ok(line(moment(3)).steps.every((s, j) => j === 2 || s.tasks === null));
  // Slices of a step that does not fan out (a role review) draw no cells.
  const plain = pipeline();
  plain.stepper.graph.wires = plain.stepper.graph.wires.filter((w) => w.id !== 'w3');
  assert.equal(line(at(plain, 'x:n_implementer:1:p1t2')).steps[2].tasks, null);
});

const words = (l) => (l.headline.sub ? `${l.headline.title} · ${l.headline.sub}` : l.headline.title);

test('headline: a live run', () => {
  const deciding = { stepper: { version: 2, graph: { nodes: [], wires: [] }, auto: { status: 'deciding' } },
    status: 'running', steps: [], active: [] };
  assert.equal(words(line(deciding)), 'Choosing the workflow');
  assert.equal(words(line(deciding, { model: { state: 'working', line: 'Working' } })), 'Choosing the workflow');
  assert.equal(words(line({ ...deciding, pendingQuestion: { kind: 'workflow' } })), 'Waiting for you · review the workflow',
    'the choice asks: asking wins');
  // Starting: the model's own line.
  assert.equal(words(line({ stepper: chain(2), steps: [], status: 'running' })), 'Starting');
  const waiting = line({ stepper: chain(2), steps: [] }, { model: { state: 'waiting', line: 'Waiting · starts 21:00' } });
  assert.deepEqual(waiting.headline, { title: 'Waiting', sub: 'starts 21:00', href: '' });
  assert.equal(words(line({ stepper: chain(2), steps: [] }, { model: { state: 'starting', line: 'Round 2 · Starting · now' } })),
    'Round 2 · Starting · now');
  assert.equal(words(line({ stepper: chain(2), steps: [] }, { model: { state: 'starting', line: '' } })), 'Starting');
  assert.equal(words(line({ stepper: chain(2), steps: [], status: 'running' }, { model: { state: 'working' } })), 'Starting');
  // Fixing.
  assert.equal(words(line(moment(5))), 'Fixing · 2 issues from Review Implementation');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:2'))), 'Fixing · sent back by Review Implementation');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:2', { progressFacts: { reviews: { n_reviewer: { pass: 1,
    blocking: 0 } } } }))), 'Fixing · sent back by Review Implementation');
  assert.equal(words(line(at(nested(), 'x:n_impl:2', { progressFacts: { reviews: { n_verify: { pass: 1, blocking: 1 } } } }))),
    'Fixing · 1 issue from Verifier');
  // Tasks: from two tasks up, the task after the finished ones.
  assert.equal(words(line(moment(3))), 'Building · task 3 of 8');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:1:p1t1'))), 'Building · task 1 of 3');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:1:p6t1', { row: 'done',
    progressFacts: { tasks: { n_implementer: 8 } } }))), 'Building · task 8 of 8');
  const one = { stepper: pipeline().stepper, steps: ledger([{ node: 'n_refiner' }, { node: 'n_decomposer' },
    { node: 'n_implementer', executionId: 'x:n_implementer:1:p1t1', kind: 'task', parentExecutionId: 'x:n_implementer:1',
      taskId: 'p1t1', phaseOrdinal: 1, taskIndex: 1, taskTotal: 1 }]) };
  assert.equal(words(line(at(one, 'x:n_implementer:1:p1t1'))), 'Building · Implementation', 'one task names no task');
  // Side by side, a round, the stage, no stage.
  assert.equal(words(line(promo([{ node: 'n_setup' }, { node: 'n_explore', status: 'start' },
    { node: 'n_voices', status: 'start' }], act('x:n_explore:1', 'x:n_voices:1')))), 'Promo: explore · 2 steps at once');
  assert.equal(words(line(moment(6))), 'Reviewing · round 2');
  assert.equal(words(line(at(pipeline(), 'x:n_refiner:2'))), 'Planning · round 2');
  assert.equal(words(line(moment(1))), 'Planning · Refine Plan');
  assert.equal(words(line(moment(2))), 'Building · Decompose');
  assert.equal(words(line(moment(4))), 'Reviewing · Review Implementation');
  assert.equal(words(line(at(presentation(), 'x:n_build:1'))), 'Deck Builder · step 5 of 11');
  // Asking.
  const ask = (pq) => words(line({ ...moment(4), pendingQuestion: pq }));
  assert.equal(ask({ kind: 'clarify', nodeId: 'n_reviewer', questions: [{ id: 'a' }, { id: 'b' }] }),
    'Waiting for your answer · 2 questions');
  assert.equal(ask({ kind: 'clarify', nodeId: 'n_reviewer', questions: [{ id: 'a' }] }), 'Waiting for your answer · 1 question');
  assert.equal(ask({ kind: 'gate', nodeId: 'n_reviewer', wireId: 'w8' }), 'Waiting for you · a decision');
  assert.equal(ask({ kind: 'clarify', nodeId: 'n_reviewer', questions: [] }), 'Waiting for you · answer a question');
  // Paused, failed, stopped.
  const facts = { progressFacts: { tasks: { n_implementer: 8 } } };
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:1:p1t1', { row: 'paused', status: 'paused', active: [], ...facts }))),
    'Paused at Implementation · task 1 of 8');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:1:p1t1', { status: 'pausing' }))),
    'Pausing at Implementation · task 1 of 3');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:2', { row: 'paused', status: 'paused', active: [],
    resumePending: true }))), 'Resuming at Implementation');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:2', { status: 'interrupted', active: [] }))),
    'Interrupted at Implementation');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:1:p6t1', { row: 'done', status: 'paused', ...facts }))),
    'Paused at Implementation', 'no task words once every task is done');
  assert.equal(words(line({ stepper: pipeline().stepper, steps: [], status: 'paused', active: [] })), 'Paused');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:2', { row: 'error', status: 'error', active: [] }))),
    'Failed at Implementation');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:1:p1t2', { row: 'error', status: 'error', active: [], ...facts }))),
    'Failed at Implementation · task 2 of 8');
  assert.equal(words(line(at(pipeline(), 'x:n_implementer:2', { row: 'stopped', status: 'stopped', active: [] }))),
    'Stopped at Implementation');
  assert.equal(words(line({ stepper: pipeline().stepper, steps: [], status: 'error', active: [] })), 'Failed');
  assert.equal(words(line({ stepper: pipeline().stepper, steps: [], status: 'stopped', active: [] })), 'Stopped');
});

test('headline: a finished run', () => {
  const pr = { ref: 'acme/app#5', href: PR.url };
  const end = (key, more = {}) => ({ key, line: '', base: 'dev', prBase: 'dev', pr, pushed: '', ...more });
  const fin = (over, e) => line({ ...moment(7), ...over }, { end: e });
  const merged = fin({ pr: { ...PR, state: 'MERGED' } }, end('merged', { line: 'Merged' }));
  assert.deepEqual(merged.headline, { title: 'Merged into dev', sub: 'acme/app#5', href: PR.url });
  assert.deepEqual(fin({ pr: { ...PR, state: 'MERGED' } }, end('merged', { line: 'Merged', pr: null })).headline,
    { title: 'Merged into dev', sub: '', href: '' });
  assert.equal(words(fin({ pr: { ...PR, state: 'MERGED' } }, end('merged', { line: 'Merged', base: '', pr: null }))), 'Merged');
  const open = fin({ pr: PR }, end('in-review', { line: 'In review · waiting for a review' }));
  assert.deepEqual(open.headline, { title: 'Pull request open', sub: 'waiting for a review', href: '' });
  assert.equal(words(fin({ pr: PR }, end('in-review', { line: 'In review' }))), 'Pull request open');
  const failing = fin({ pr: { ...PR, checks: { state: 'failing', total: 3, failed: 1 } } },
    end('in-review', { line: 'Checks failing · PR #5' }));
  assert.deepEqual([failing.tone, failing.headline], ['review', { title: 'Checks failing', sub: 'acme/app#5', href: PR.url }]);
  const conflicting = { pr: { ...PR, mergeable: 'CONFLICTING' } };
  assert.deepEqual(fin(conflicting, end('conflicts', { line: 'Needs you · conflicts with dev', base: 'main' })).headline,
    { title: 'Conflicts with dev', sub: 'acme/app#5', href: PR.url });
  // Fallbacks only: a run with conflicts always has its pull request.
  assert.equal(words(fin(conflicting, end('conflicts', { line: 'Needs you · conflicts with dev', pr: null }))), 'Conflicts with dev');
  assert.equal(words(fin(conflicting, end('conflicts', { prBase: '', pr: null }))), 'Conflicts with the base branch');
  const watch = fin({ pr: PR, watch: { status: 'needs-person', reason: 'cap', fixRuns: 2 } },
    end('watch-stopped', { line: 'Needs you' }));
  assert.deepEqual(watch.headline, { title: 'Watch stopped', sub: '2 fix runs, checks still failing', href: '' });
  assert.deepEqual(fin({}, end('push', { line: 'Ready to ship', pushed: 'Pushed to origin' })).headline,
    { title: 'Pushed to origin', sub: '', href: '' });
  assert.equal(words(fin({}, end('push', { line: 'Ready to ship' }))), 'Ready to ship · all 4 steps passed');
  assert.deepEqual(fin({}, end('not-merged-back', { line: 'Needs you · not merged back into main' })).headline,
    { title: 'Not merged back into main', sub: '', href: '' });
  assert.equal(words(fin({}, end('ready', { line: 'Ready to ship · not in dev yet' }))), 'Ready to ship · not in dev yet');
  assert.equal(words(fin({}, end('ready', { line: 'Mock run · no model was called' }))), 'Mock run · no model was called');
  assert.equal(words(fin({ pr: PR }, end('workspace', { line: 'In review · 1 of 2 merged' }))), 'In review · 1 of 2 merged');
  assert.equal(words(fin({ pr: PR }, end('watch-stopped', { line: 'Needs you · Watch stopped' }))), 'Watch stopped',
    'a fallback only (a stopped watch is always there): no reason in the model line');
  assert.equal(fin({}, end('not-merged-back', { line: 'Needs you' })).headline.title, 'Needs you', 'a lone "Needs you"');
  // No end: Finished, with the count words.
  assert.equal(words(line(moment(7))), 'Finished · all 4 steps passed');
  assert.equal(words(line(moment(7), { end: 'x' })), 'Finished · all 4 steps passed');
  assert.equal(words(fin({ pr: PR }, null)), 'Finished', 'only a done tone counts the steps');
  const skipped = { stepper: pipeline().stepper, status: 'done', endReached: true, active: [],
    steps: ledger([{ node: 'n_refiner' }, { node: 'n_implementer' }, { node: 'n_reviewer' }]) };
  assert.equal(words(line(skipped)), 'Finished · 3 of 4 steps ran');
  const defrag = { stepper: shipped('wf_memory_defrag'), status: 'done', endReached: true, active: [],
    steps: ledger([{ node: 'n_defrag' }]) };
  assert.equal(words(line(defrag)), 'Finished · 1 step passed');
  assert.equal(words(line({ stepper: chain(0), status: 'done', steps: [], active: [] })), 'Finished', 'no step to count');
});

test('footer, text and sentence', () => {
  const m5 = line(moment(5));
  assert.deepEqual(m5.foot, { prev: 'Decompose', word: 'Next:', next: 'Review Implementation' });
  assert.deepEqual(line(moment(1)).foot, { prev: '', word: 'Next:', next: 'Decompose' });
  assert.deepEqual(line(moment(4)).foot, { prev: 'Implementation', word: '', next: '' });
  assert.deepEqual(line(moment(7)).foot, { prev: 'Review Implementation', word: '', next: '' });
  assert.deepEqual(line({ stepper: pipeline().stepper, steps: [], status: 'running' }).foot,
    { prev: '', word: 'Next:', next: 'Refine Plan' });
  assert.deepEqual(line(at(presentation(), 'x:n_build:2')).foot, { prev: 'Visual System', word: 'Next:', next: 'Deck Audit' },
    'the next step whatever its state');
  const failed = line(at(pipeline(), 'x:n_implementer:1:p1t2', { row: 'error', status: 'error', active: [] }));
  assert.deepEqual(failed.foot, { prev: 'Decompose', word: 'Not reached:', next: 'Review Implementation' });
  assert.equal(failed.steps[3].text, 'Review Implementation · not reached');
  assert.deepEqual(line(at(pipeline(), 'x:n_implementer:3', { row: 'stopped', status: 'stopped', active: [] })).foot,
    { prev: 'Decompose', word: '', next: 'Review Implementation' }, 'a next step that already ran');
  assert.deepEqual(line({ stepper: pipeline().stepper, steps: [], status: 'stopped', active: [] }).foot,
    { prev: '', word: 'Not reached:', next: 'Refine Plan' });

  // Each step's text.
  assert.deepEqual(m5.steps.map((s) => s.text), ['Refine Plan · done', 'Decompose · done',
    'Implementation · running, round 2',
    'Review Implementation · sent it back to Implementation, runs again after the fix']);
  assert.equal(line(moment(3)).steps[2].text, 'Implementation · running, task 3 of 8');
  assert.equal(line(moment(3)).steps[3].text, 'Review Implementation · not started');
  assert.equal(line(at(pipeline(), 'x:n_implementer:3')).steps[2].text,
    'Implementation · running, round 3, last allowed round');
  const side = line(promo([{ node: 'n_setup' }, { node: 'n_explore', status: 'start' }, { node: 'n_voices', status: 'start' }],
    act('x:n_explore:1', 'x:n_voices:1')));
  assert.equal(side.steps[2].text, 'Promo: voices · running');
  const asking = line({ ...moment(4), pendingQuestion: { kind: 'gate', nodeId: 'n_reviewer' } });
  assert.equal(asking.steps[3].text, 'Review Implementation · asking');
  assert.equal(failed.steps[2].text, 'Implementation · failed');
  assert.equal(line(at(pipeline(), 'x:n_implementer:2', { row: 'paused', status: 'paused', active: [] })).steps[2].text,
    'Implementation · paused');
  assert.equal(line(at(pipeline(), 'x:n_implementer:2', { row: 'stopped', status: 'stopped', active: [] })).steps[2].text,
    'Implementation · stopped');
  const skipped = line({ stepper: chain(3), status: 'done', endReached: true, active: [],
    steps: ledger([{ node: 'n_s1' }, { node: 'n_s3' }]) });
  assert.equal(skipped.steps[1].text, 'Step 2 · not run');
  // A running step beside the bubble never says last.
  const beside = at(pipeline(), 'x:n_implementer:3', { active: act('x:n_implementer:3', 'x:n_decomposer:2') });
  const besideLine = line(beside);
  assert.deepEqual([besideLine.cur, besideLine.also], [1, [2]]);
  assert.equal(besideLine.steps[2].text, 'Implementation · running, round 3');

  // The sentence.
  assert.equal(m5.say, 'Step 3 of 4: Implementation, running, round 2. Sent back by Review Implementation. Waiting '
    + 'under the line: Review Implementation');
  assert.equal(line(moment(3)).say, 'Step 3 of 4: Implementation, running, task 3 of 8');
  assert.equal(line(at(pipeline(), 'x:n_implementer:3')).say, 'Step 3 of 4: Implementation, running, round 3, last allowed '
    + 'round. Sent back by Review Implementation. Waiting under the line: Review Implementation');
  assert.equal(asking.say, 'Step 4 of 4: Review Implementation, waiting for you');
  assert.equal(side.say, 'Step 2 of 11: Promo: explore, running. Also running: Promo: voices');
  assert.equal(line(at(nested(), 'x:n_impl:3')).say, 'Step 4 of 6: Implementation, running, round 3. Sent back by Review '
    + 'Implementation. Waiting under the line: Review Implementation, Verifier');
  assert.equal(failed.say, 'Step 3 of 4: Implementation, failed, task 2 of 3');
  assert.equal(line(at(pipeline(), 'x:n_implementer:2', { row: 'paused', status: 'paused', active: [] })).say,
    'Step 3 of 4: Implementation, paused, round 2. Sent back by Review Implementation. Waiting under the line: Review '
    + 'Implementation');
  assert.equal(line(at(pipeline(), 'x:n_implementer:2', { row: 'stopped', status: 'stopped', active: [] })).say,
    'Step 3 of 4: Implementation, stopped, round 2');
  assert.equal(line(moment(7)).say, 'Finished. All 4 steps passed');
  assert.equal(line({ ...moment(7), pr: { ...PR, state: 'MERGED' } }, { end: { key: 'merged', line: 'Merged', base: 'dev',
    prBase: 'dev', pr: { ref: 'acme/app#5', href: PR.url }, pushed: '' } }).say, 'Merged into dev. All 4 steps passed');
  assert.equal(line({ stepper: chain(0), status: 'done', steps: [], active: [] }).say, 'Finished');
  assert.equal(line({ stepper: chain(2), steps: [], status: 'running' }).say, 'Starting');
  assert.equal(line({ stepper: pipeline().stepper, steps: [], status: 'paused', active: [] }).say, 'Paused');

  // The key the painter compares before it speaks.
  assert.equal(m5.sayKey, 'n_implementer|running|2|n_reviewer|0');
  assert.notEqual(line(moment(6)).sayKey, m5.sayKey);
  assert.equal(line(moment(5)).sayKey, m5.sayKey);
  assert.equal(line(moment(6)).sayKey, 'n_reviewer|running|2||0');
  assert.equal(line(moment(7)).sayKey, '|done|0||1');
});

test('guards no happy path pins', () => {
  // The two-sender graph: Implementation, Review A and Review B side by side, both looping through one OR card.
  const twoReviews = () => ({ version: 2, graph: {
    nodes: [{ id: 'n_task', kind: 'task', label: 'Task', x: 0, y: 0 },
      { id: 'n_impl', kind: 'agent', label: 'Implementation', x: 200, y: 0 },
      { id: 'n_ra', kind: 'agent', label: 'Review A', x: 400, y: 0 },
      { id: 'n_rb', kind: 'agent', label: 'Review B', x: 400, y: 100 },
      { id: 'n_or', kind: 'or', label: 'OR', x: 300, y: 200 }],
    wires: [{ id: 'w1', from: { node: 'n_task', port: 'task' }, to: { node: 'n_impl', port: 'in' } },
      { id: 'w2', from: { node: 'n_impl', port: 'done' }, to: { node: 'n_ra', port: 'in' } },
      { id: 'w3', from: { node: 'n_impl', port: 'done' }, to: { node: 'n_rb', port: 'in' } },
      { id: 'w4', from: { node: 'n_ra', port: 'review' }, to: { node: 'n_or', port: 'in1' }, loop: true, maxCycles: 3 },
      { id: 'w5', from: { node: 'n_rb', port: 'review' }, to: { node: 'n_or', port: 'in2' }, loop: true, maxCycles: 3 },
      { id: 'w6', from: { node: 'n_or', port: 'out' }, to: { node: 'n_impl', port: 'fix' } }],
  } });
  // The gap is for a target that is a step: an OR card listed before its row delivers nothing yet.
  const orFirst = { stepper: twoReviews(), steps: ledger([{ node: 'n_impl' }, { node: 'n_ra' }, { node: 'n_rb', status: 'start' }]) };
  const raStart = Date.parse(orFirst.steps[1].startedAt);
  const orLine = line(at(orFirst, 'x:n_rb:1', { active: act('x:n_rb:1', 'x:n_or:1'),
    tokens: { 'n_ra.review': { seq: 2, firedAt: raStart + 30000 } } }));
  assert.deepEqual([orLine.cur, orLine.parked], [2, []]);
  // A step in flight never waits, even listed before its row: both reviews start in one pass after the fix.
  const onePass = { stepper: twoReviews(), steps: ledger([{ node: 'n_impl' }, { node: 'n_ra' }, { node: 'n_rb' },
    { node: 'n_or', wires: ['w4', 'w5'] }, { node: 'n_impl', wires: ['w6'] }]) };
  const pass = line(at(onePass, 'x:n_impl:2', { row: 'done', active: act('x:n_ra:2', 'x:n_rb:2') }));
  assert.deepEqual([pass.cur, pass.also, pass.parked, pass.arrow], [1, [2], [], null]);
  // The bubble's step never waits, even when it is not in flight (a question names it).
  const asks = line(at(nested(), 'x:n_or:1', { row: 'done', active: [],
    pendingQuestion: { kind: 'gate', nodeId: 'n_verify', issues: [] } }));
  assert.deepEqual([asks.cur, asks.parked, asks.steps[5].waits], [5, [], false]);
  // A send-back into a step left of the bubble draws no arrow: the arrow ends on the bubble's step.
  const left = line(at(nested(), 'x:n_impl:2', { active: act('x:n_impl:2', 'x:n_planrev:2') }));
  assert.deepEqual([left.cur, left.parked, left.arrow], [1, [{ j: 5, t: 3, wireId: 'w9' }], null]);
  assert.equal(left.headline.title, 'Planning');
  // The fix finished and the review has not started: the sender still waits, the arrow is gone.
  const fixed = line(at(pipeline(), 'x:n_implementer:2', { row: 'done', active: [] }));
  assert.deepEqual([fixed.cur, fixed.parked, fixed.arrow], [2, [{ j: 3, t: 2, wireId: 'w8' }], null]);
  assert.equal(words(fixed), 'Building · round 2');
  // One OR feeding the sender itself and a step left of it: a sender among the targets parks nothing.
  const selfToo = chain(2);
  selfToo.graph.nodes.push({ id: 'n_or', kind: 'or', label: 'OR', x: 0, y: 200 });
  selfToo.graph.wires.push({ id: 'w8', from: { node: 'n_s2', port: 'review' }, to: { node: 'n_or', port: 'in1' }, loop: true },
    { id: 'w9', from: { node: 'n_or', port: 'out' }, to: { node: 'n_s1', port: 'fix' } },
    { id: 'w10', from: { node: 'n_or', port: 'out' }, to: { node: 'n_s2', port: 'fix' } });
  assert.deepEqual(lineSteps(selfToo).spans.map((sp) => sp.targets), [[0, 1]]);
  const self = line(at({ stepper: selfToo, steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' }, { node: 'n_or', wires: ['w8'] },
    { node: 'n_s1', wires: ['w9'] }]) }, 'x:n_s1:2'));
  assert.deepEqual([self.cur, self.parked], [0, []]);
  // One OR feeding two steps left of the sender: the entry names the leftmost target.
  const both = chain(3);
  both.graph.nodes.push({ id: 'n_or', kind: 'or', label: 'OR', x: 0, y: 200 });
  both.graph.wires.push({ id: 'w8', from: { node: 'n_s3', port: 'review' }, to: { node: 'n_or', port: 'in1' }, loop: true },
    { id: 'w9', from: { node: 'n_or', port: 'out' }, to: { node: 'n_s2', port: 'fix' } },
    { id: 'w10', from: { node: 'n_or', port: 'out' }, to: { node: 'n_s1', port: 'fix' } });
  const leftmost = line(at({ stepper: both, steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' }, { node: 'n_s3' },
    { node: 'n_or', wires: ['w8'] }, { node: 'n_s1', wires: ['w10'] }]) }, 'x:n_s1:2'));
  assert.deepEqual(leftmost.parked, [{ j: 2, t: 0, wireId: 'w8' }]);
  // Two loop wires of one sender delivered by one OR row: the first in wire order names the entry.
  const twoWires = chain(2);
  twoWires.graph.nodes.push({ id: 'n_or', kind: 'or', label: 'OR', x: 0, y: 200 });
  twoWires.graph.wires.push({ id: 'w8', from: { node: 'n_s2', port: 'review' }, to: { node: 'n_or', port: 'in1' }, loop: true },
    { id: 'w9', from: { node: 'n_s2', port: 'findings' }, to: { node: 'n_or', port: 'in2' }, loop: true },
    { id: 'w10', from: { node: 'n_or', port: 'out' }, to: { node: 'n_s1', port: 'fix' } });
  const tie = line(at({ stepper: twoWires, steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' },
    { node: 'n_or', wires: ['w8', 'w9'] }, { node: 'n_s1', wires: ['w10'] }]) }, 'x:n_s1:2'));
  assert.deepEqual(tie.parked, [{ j: 1, t: 0, wireId: 'w8' }]);
  // "· last" belongs to the bubble's step alone; a step running beside it says only its own round.
  const beside = line(at(presentation(), 'x:n_build:3', { active: act('x:n_build:3', 'x:n_pdf:2') }));
  assert.deepEqual([beside.cur, beside.also, beside.chip], [4, [7], { n: 3, last: true }]);
  assert.equal(beside.steps[4].text, 'Deck Builder · running, round 3, last allowed round');
  assert.equal(beside.steps[7].text, 'Deck PDF · running, round 2');
  // A link only with a pull request reference to show.
  assert.deepEqual(line({ ...moment(7), pr: { ...PR, state: 'MERGED' } }, { end: { key: 'merged', line: 'Merged',
    base: 'dev', prBase: 'dev', pr: { ref: '', href: PR.url }, pushed: '' } }).headline,
  { title: 'Merged into dev', sub: '', href: '' });
  // The count words leave out steps never reached (a page's own model on a run that stopped short).
  assert.equal(words(line({ stepper: chain(3), status: 'stopped', active: [], steps: ledger([{ node: 'n_s1' }]) },
    { model: { state: 'ready', line: 'Ready to ship' } })), 'Finished · 1 of 3 steps ran');
});
