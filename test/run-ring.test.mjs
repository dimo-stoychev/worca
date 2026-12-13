// test/run-ring.test.mjs — the status ring of a list row, as a model (src/shared/run-ring.mjs): which form each run
// state draws, how far the ring is filled (the workflow's real steps), a group's ring (its runs' average) and the real
// step a row's line names. Cut from the real ledger of run 0d95162d (four steps) and from hand graphs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRing, groupRing, ringFill, ringValue, stepAt, RING_FORMS } from '../src/shared/run-ring.mjs';
import { runModel, groupModel, RUN_STATES } from '../src/shared/run-model.mjs';
import { pipeline, moment, at, chain, ledger } from './helpers/run-line-fixtures.mjs';

const ring = (run) => runRing(runModel(run), run);
const PR = { url: 'https://github.com/acme/app/pull/5', number: 5, state: 'OPEN' };

test('ringFill: finished steps plus the share of the running step, out of all steps', () => {
  // Refine Plan · Decompose · Implementation (8 tasks) · Review Implementation.
  assert.equal(ringFill(moment(1)), 0.5 / 4, 'the first step runs: half a step');
  assert.equal(ringFill(moment(2)), 1.5 / 4);
  assert.equal(ringFill(moment(3)), (2 + 2 / 8) / 4, 'task 3 of 8: two tasks finished');
  assert.equal(ringFill(moment(4)), 3.5 / 4, 'the first review');
  assert.equal(ringFill(moment(5)), 2.5 / 4, 'sent back: the review waits to run again, so it is not finished');
  assert.equal(ringFill(moment(6)), 3.5 / 4);
});

test('ringFill: a paused or stopped step counts as the running one did; no graph falls back to the run progress', () => {
  const paused = at(pipeline(), 'x:n_decomposer:1', { row: 'paused', status: 'paused', active: [] });
  assert.equal(ringFill(paused), 1.5 / 4);
  const stopped = at(pipeline(), 'x:n_decomposer:1', { row: 'stopped', status: 'stopped', active: [] });
  assert.equal(ringFill(stopped), 1.5 / 4);
  assert.equal(ringFill({ status: 'running' }), 0, 'nothing known: an empty ring');
  assert.equal(ringFill({ status: 'running' }, { progress: { fraction: 0.4 } }), 0.4, 'no steps: the run progress');
  assert.equal(ringFill(null), 0);
});

test('runRing: one form per state; Needs you, Failed and the unknown looks keep the status dot', () => {
  assert.deepEqual(RING_FORMS, ['starting', 'working', 'paused', 'stopped', 'waiting', 'finished', 'in-review', 'merged']);
  const working = ring(moment(3));
  assert.deepEqual(working, { form: 'working', fraction: (2 + 2 / 8) / 4, pulse: true, label: 'Working, 56% of its steps done' });
  assert.deepEqual(ring({ status: 'starting' }), { form: 'starting', fraction: 0, pulse: true, label: 'Starting' });
  const paused = ring(at(pipeline(), 'x:n_decomposer:1', { row: 'paused', status: 'paused', active: [] }));
  assert.deepEqual(paused, { form: 'paused', fraction: 1.5 / 4, pulse: false, label: 'Paused, 38% of its steps done' });
  const stopped = ring(at(pipeline(), 'x:n_implementer:1:p1t3', { row: 'stopped', status: 'stopped', active: [] }));
  assert.equal(stopped.form, 'stopped');
  assert.match(stopped.label, /^Stopped, \d+% of its steps done$/);
  assert.deepEqual(ring({ ticket: { status: 'scheduled', runAt: null, after: null } }), { form: 'waiting', fraction: 0, pulse: false, label: 'Waiting' });
  assert.deepEqual(ring(moment(7)), { form: 'finished', fraction: 1, pulse: false, label: 'Finished' });
  assert.deepEqual(ring({ ...moment(7), pr: PR }), { form: 'in-review', fraction: 1, pulse: false, label: 'In review' });
  assert.deepEqual(ring({ ...moment(7), pr: { ...PR, state: 'MERGED' } }), { form: 'merged', fraction: 1, pulse: false, label: 'Merged' });
  // The dot's own looks: a question, a failure, a PR that needs a person, a PR nobody read.
  assert.equal(ring({ ...moment(3), pendingQuestion: { kind: 'question', questions: [{}] } }), null);
  assert.equal(ring({ ...moment(3), status: 'error' }), null);
  assert.equal(ring({ ...moment(7), pr: { ...PR, mergeable: 'CONFLICTING' } }), null);
  assert.equal(ring({ ...moment(7), prUnknown: true }), null);
  assert.equal(runRing(null, null), null);
});

test('runRing: a finished run with nothing to ship says its own word', () => {
  const folder = { ...moment(7), workMode: 'folder', changes: { state: 'applied', counts: { added: 1, modified: 0, deleted: 0 } } };
  assert.equal(ring(folder).label, 'Applied');
  assert.equal(ring(folder).form, 'finished');
});

test('ringValue: what one run adds to its group: 1 once finished, its fill while it works, 0 before', () => {
  const v = (run) => ringValue(runModel(run), run);
  assert.equal(v(moment(7)), 1);
  assert.equal(v({ ...moment(7), pr: { ...PR, mergeable: 'CONFLICTING' } }), 1, 'a finished run a PR raises is still finished');
  assert.equal(v(moment(5)), 2.5 / 4);
  assert.equal(v({ ticket: { status: 'scheduled', runAt: null, after: null } }), 0);
  assert.equal(v({ status: 'starting' }), 0);
});

test('groupRing: the form of the group state, filled by the average of its runs', () => {
  const merged = { ...moment(7), pr: { ...PR, state: 'MERGED' } };
  const waiting = { ticket: { status: 'scheduled', runAt: null, after: { index: 2, group: '', title: '' } } };
  const members = [merged, moment(5), waiting];
  const g = groupModel({ kind: 'chain', members });
  const r = groupRing(g, members);
  assert.equal(g.state, 'working');
  assert.equal(r.form, 'working');
  assert.equal(r.fraction, (1 + 2.5 / 4 + 0) / 3);
  assert.equal(r.label, 'Working, 54% of its steps done');
  assert.equal(r.pulse, true);
  // A finished group draws the finished ring, a group that asks keeps the dot.
  assert.equal(groupRing(groupModel({ kind: 'chain', members: [moment(7), moment(7)] }), [moment(7), moment(7)]).form, 'finished');
  const asks = [moment(7), { ...moment(3), pendingQuestion: { kind: 'question', questions: [{}] } }];
  assert.equal(groupRing(groupModel({ kind: 'chain', members: asks }), asks), null);
  assert.equal(groupRing({ state: 'working', ...RUN_STATES.working }, []).fraction, 0, 'no runs: an empty ring');
});

test('stepAt: the real step a row names, and what it does there', () => {
  const s = (run) => stepAt(runModel(run), run);
  assert.deepEqual(s(moment(1)), { label: 'Refine Plan', detail: '' });
  assert.deepEqual(s(moment(3)), { label: 'Implementation', detail: 'task 3 of 8' });
  assert.deepEqual(s(moment(5)), { label: 'Implementation', detail: '2nd pass' });
  assert.deepEqual(s(at(pipeline(), 'x:n_decomposer:1', { row: 'paused', status: 'paused', active: [] })), { label: 'Decompose', detail: '' });
  assert.deepEqual(s(at(pipeline(), 'x:n_implementer:1:p1t3', { row: 'error', status: 'error', active: [] })), { label: 'Implementation', detail: '' });
  assert.equal(s(moment(7)), null, 'a finished run is at no step');
  assert.equal(s({ status: 'running' }), null, 'no graph: no step');
  // Two steps at once: the leftmost, and how many run.
  const two = { stepper: chain(3, ['A', 'B', 'C']), status: 'running', steps: ledger([{ node: 'n_s1', status: 'start' }, { node: 'n_s2', status: 'start' }]),
    active: [{ nodeId: 'n_s1', executionId: 'x:n_s1:1' }, { nodeId: 'n_s2', executionId: 'x:n_s2:1' }] };
  assert.deepEqual(s(two), { label: 'A', detail: '2 steps at once' });
});
