// test/artifacts-exec-ledger.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeState, createPipeline, readPipeline, readPipelineForResume } from '../src/core/artifacts.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);

test('the execution ledger round-trips through pipeline_steps + pipelines.outcome', async () => {
  const dir = tmpDir('worca-cc-ledger-');
  const p = await createPipeline(dir, { promptText: 'x', sourceType: 'prompt' });
  const live = {
    id: p.id, projectDir: dir, status: 'done', phase: 'implement', cycle: 2,
    engine: 2, endReached: true, result: { type: 'md', path: '/tmp/plan.md' },
    warnings: ['w1'], wireDeliveries: { w9: 2 },
    tokens: { 'n_impl.done': { seq: 7, type: 'void', path: null, firedAt: 't' } },
    progressFacts: { tasks: { n_impl: 8 }, reviews: { n_review: { pass: 2, blocking: 1 } } },
    steps: [{
      key: 'x:n_impl:2', executionId: 'x:n_impl:2', nodeId: 'n_impl', kind: 'cycle',
      ordinal: 2, cycle: 2, agentKey: 'implementer', phase: 'implementer', stepIndex: null,
      status: 'done', startedAt: 'a', updatedAt: 'b', endedAt: 'c', activeMs: 10,
      runningSince: null, costUsd: 0.5, trigger: { wireIds: ['w9'], freshPorts: ['fix'] },
      result: null,
    }, {
      key: 'x:n_impl:2:p1t1', executionId: 'x:n_impl:2:p1t1', nodeId: 'n_impl', kind: 'task',
      ordinal: 2, cycle: 2, agentKey: 'implementer', phase: 'implementer', stepIndex: null,
      status: 'done', activeMs: 3, runningSince: null, costUsd: 0.1,
      trigger: { wireIds: [], freshPorts: [] },
      taskId: 't1', parentExecutionId: 'x:n_impl:2', title: 'Add schema', phaseOrdinal: 1, taskIndex: 1, taskTotal: 2,
    }],
    subAgents: [],
  };
  await writeState(p.dir, live);

  // The History reader (rowToState) and the resume reader (stepRowToStep) must agree.
  const { state } = await readPipeline(dir, p.id);
  const row = state.steps.find((r) => r.key === 'x:n_impl:2');
  assert.equal(row.executionId, 'x:n_impl:2');
  assert.equal(row.kind, 'cycle');
  assert.equal(row.ordinal, 2);
  assert.equal(row.agentKey, 'implementer');
  assert.equal(row.endedAt, 'c');
  assert.deepEqual(row.trigger, { wireIds: ['w9'], freshPorts: ['fix'] });
  assert.equal(row.stepIndex, undefined, 'v2 rows carry no stepIndex');
  const slice = state.steps.find((r) => r.key === 'x:n_impl:2:p1t1');
  assert.equal(slice.kind, 'task');
  assert.equal(slice.taskId, 't1');
  assert.equal(slice.parentExecutionId, 'x:n_impl:2');
  assert.equal(slice.title, 'Add schema');
  assert.equal(slice.phaseOrdinal, 1);
  assert.equal(slice.taskIndex, 1);
  assert.equal(slice.taskTotal, 2);
  assert.equal(state.engine, 2);
  assert.equal(state.endReached, true);
  assert.deepEqual(state.result, { type: 'md', path: '/tmp/plan.md' });
  assert.deepEqual(state.warnings, ['w1']);
  assert.deepEqual(state.wireDeliveries, { w9: 2 });
  assert.deepEqual(state.tokens, { 'n_impl.done': { seq: 7, type: 'void', path: null, firedAt: 't' } });
  assert.deepEqual(state.progressFacts, live.progressFacts);
  assert.deepEqual(state.active, []);
  assert.equal(state.gate, null);
  const saved = readPipelineForResume(p.id);
  assert.equal(saved.steps.find((r) => r.key === 'x:n_impl:2').executionId, 'x:n_impl:2');
});

test('a v1 pipeline row is untouched: no outcome, no exec fields', async () => {
  const dir = tmpDir('worca-cc-ledger-v1-');
  const p = await createPipeline(dir, { promptText: 'x', sourceType: 'prompt' });
  await writeState(p.dir, { id: p.id, projectDir: dir, status: 'done', phase: 'done', cycle: 0,
    steps: [{ key: '0:s0_0', nodeId: 's0_0', phase: 'planner', stepIndex: 0, cycle: 1, status: 'done', activeMs: 1, runningSince: null }], subAgents: [] });
  const { state } = await readPipeline(dir, p.id);
  assert.equal(state.engine, undefined);
  assert.equal(state.endReached, undefined);
  assert.equal(state.steps[0].executionId, undefined);
  assert.equal(state.steps[0].kind, undefined);
  assert.equal(state.steps[0].stepIndex, 0);
});

// Run page restyle plan 2 (C13): the model a step's session ran, on a saved run's Agents tab. A step with no other meta
// stores it too (the hasMeta gate), and both readers read it back.
test('a step\'s modelUsed round-trips through exec_meta, alone too', async () => {
  const dir = tmpDir('worca-cc-ledger-model-');
  const p = await createPipeline(dir, { promptText: 'x', sourceType: 'prompt' });
  const base = { nodeId: 'n_impl', kind: 'cycle', ordinal: 1, cycle: 1, agentKey: 'implementer', phase: 'implementer', status: 'done',
    activeMs: 1, runningSince: null, trigger: { wireIds: [], freshPorts: [] } };
  await writeState(p.dir, { id: p.id, projectDir: dir, status: 'done', phase: 'implement', cycle: 1, engine: 2, subAgents: [], steps: [
    { ...base, key: 'x:n_impl:1', executionId: 'x:n_impl:1', modelUsed: 'claude-opus-5-5' },
    { ...base, key: 'x:n_impl:2', executionId: 'x:n_impl:2', ordinal: 2, cycle: 2 },
    { ...base, key: 'x:n_impl:1:p1t1', executionId: 'x:n_impl:1:p1t1', kind: 'task', taskId: 't1', title: 'T', modelUsed: 'claude-sonnet-5-5' }] });
  const { state } = await readPipeline(dir, p.id);
  const step = (rows, key) => rows.find((r) => r.key === key);
  assert.equal(step(state.steps, 'x:n_impl:1').modelUsed, 'claude-opus-5-5');
  assert.equal(step(state.steps, 'x:n_impl:1:p1t1').modelUsed, 'claude-sonnet-5-5');
  assert.equal('modelUsed' in step(state.steps, 'x:n_impl:2'), false, 'a step that ran no model reads no key');
  const saved = readPipelineForResume(p.id);
  assert.equal(step(saved.steps, 'x:n_impl:1').modelUsed, 'claude-opus-5-5');
  assert.equal('modelUsed' in step(saved.steps, 'x:n_impl:2'), false);
});

// Run page restyle plan 2 (C13): the sandbox's files to review stay on a saved run, in the outcome, only when there are some.
test('execEnvReview round-trips through the outcome; a row without it reads no key', async () => {
  const dir = tmpDir('worca-cc-ledger-review-');
  const p = await createPipeline(dir, { promptText: 'x', sourceType: 'prompt' });
  const review = [{ path: 'package.json', why: 'npm scripts' }, { path: '.vscode/tasks.json', why: 'VS Code tasks' }];
  await writeState(p.dir, { id: p.id, projectDir: dir, status: 'done', phase: 'implement', cycle: 1, engine: 2, execEnvReview: review,
    steps: [], subAgents: [] });
  assert.deepEqual(JSON.parse(readPipelineForResume(p.id).row.outcome).execEnvReview, review);
  assert.deepEqual((await readPipeline(dir, p.id)).state.execEnvReview, review);
  assert.deepEqual(readPipelineForResume(p.id).state.execEnvReview, review);
  const dirB = tmpDir('worca-cc-ledger-review-none-');
  const b = await createPipeline(dirB, { promptText: 'x', sourceType: 'prompt' });
  await writeState(b.dir, { id: b.id, projectDir: dirB, status: 'done', phase: 'implement', cycle: 1, engine: 2, execEnvReview: [],
    steps: [], subAgents: [] });
  assert.equal('execEnvReview' in JSON.parse(readPipelineForResume(b.id).row.outcome), false, 'an empty list writes nothing');
  assert.equal('execEnvReview' in (await readPipeline(dirB, b.id)).state, false);
});

test('an outcome without progressFacts gives a state without the key', async () => {
  // Row A: the engine's initial empty facts write nothing, so the row reads back as a row written before them.
  const dirA = tmpDir('worca-cc-ledger-pf-empty-');
  const a = await createPipeline(dirA, { promptText: 'x', sourceType: 'prompt' });
  await writeState(a.dir, { id: a.id, projectDir: dirA, status: 'done', phase: 'implement', cycle: 1, engine: 2,
    progressFacts: { tasks: {}, reviews: {} }, steps: [], subAgents: [] });
  assert.equal('progressFacts' in JSON.parse(readPipelineForResume(a.id).row.outcome), false);
  assert.equal('progressFacts' in (await readPipeline(dirA, a.id)).state, false);
  // Row B: a role review alone is a fact worth keeping.
  const dirB = tmpDir('worca-cc-ledger-pf-role-');
  const b = await createPipeline(dirB, { promptText: 'x', sourceType: 'prompt' });
  const facts = { tasks: {}, reviews: {}, roleReview: { nodeId: 'n_rr', round: 1 } };
  await writeState(b.dir, { id: b.id, projectDir: dirB, status: 'done', phase: 'implement', cycle: 1, engine: 2,
    progressFacts: facts, steps: [], subAgents: [] });
  assert.deepEqual(JSON.parse(readPipelineForResume(b.id).row.outcome).progressFacts, facts);
  assert.deepEqual((await readPipeline(dirB, b.id)).state.progressFacts, facts);
  // Row C: a decomposition's size alone counts, even 0 tasks.
  const dirC = tmpDir('worca-cc-ledger-pf-tasks-');
  const c = await createPipeline(dirC, { promptText: 'x', sourceType: 'prompt' });
  const tasksOnly = { tasks: { n_impl: 0 }, reviews: {} };
  await writeState(c.dir, { id: c.id, projectDir: dirC, status: 'done', phase: 'implement', cycle: 1, engine: 2,
    progressFacts: tasksOnly, steps: [], subAgents: [] });
  assert.deepEqual((await readPipeline(dirC, c.id)).state.progressFacts, tasksOnly);
  // Row D: review passes alone count, as on a Default run, which has no decomposition.
  const dirD = tmpDir('worca-cc-ledger-pf-reviews-');
  const d = await createPipeline(dirD, { promptText: 'x', sourceType: 'prompt' });
  const reviewsOnly = { tasks: {}, reviews: { n_review: { pass: 1, blocking: 2 } } };
  await writeState(d.dir, { id: d.id, projectDir: dirD, status: 'done', phase: 'implement', cycle: 1, engine: 2,
    progressFacts: reviewsOnly, steps: [], subAgents: [] });
  assert.deepEqual(JSON.parse(readPipelineForResume(d.id).row.outcome).progressFacts, reviewsOnly);
  assert.deepEqual((await readPipeline(dirD, d.id)).state.progressFacts, reviewsOnly);
});

test('humanHours/humanSignals round-trip on steps, and pipelines.human_hours on the run', async () => {
  const dir = tmpDir('worca-cc-ledger-human-');
  const p = await createPipeline(dir, { promptText: 'x', sourceType: 'prompt' });
  await writeState(p.dir, {
    id: p.id, projectDir: dir, status: 'done', phase: 'implementer', cycle: 1, engine: 2, humanHours: 45.3,
    steps: [
      { key: 'x:n_impl:1', executionId: 'x:n_impl:1', nodeId: 'n_impl', kind: 'cycle', ordinal: 1, cycle: 1,
        agentKey: 'implementer', phase: 'implementer', status: 'done', activeMs: 1, runningSince: null, costUsd: 1,
        humanHours: 43.05, humanSignals: { code: 43.05, write: 0, revise: 0, json: 0, read: 0, method: 'heuristic' } },
      { key: 'x:n_end:1', executionId: 'x:n_end:1', nodeId: 'n_end', kind: 'cycle', ordinal: 1, cycle: 1,
        agentKey: null, phase: 'end', status: 'done', activeMs: 0, runningSince: null, costUsd: 0 },
    ],
    subAgents: [],
  });
  const { getDb } = await import('../src/core/db.mjs');
  assert.equal(getDb().prepare('SELECT human_hours FROM pipelines WHERE id = ?').get(p.id).human_hours, 45.3);
  const rows = getDb().prepare('SELECT key, human_hours, human_signals FROM pipeline_steps WHERE pipeline_id = ? ORDER BY rowid').all(p.id);
  assert.equal(rows[0].human_hours, 43.05);
  assert.deepEqual(JSON.parse(rows[0].human_signals), { code: 43.05, write: 0, revise: 0, json: 0, read: 0, method: 'heuristic' });
  assert.equal(rows[1].human_hours, null);
  assert.equal(rows[1].human_signals, null);
  const { state } = await readPipeline(dir, p.id);
  assert.equal(state.humanHours, 45.3);
  const impl = state.steps.find((s) => s.key === 'x:n_impl:1');
  assert.equal(impl.humanHours, 43.05);
  assert.deepEqual(impl.humanSignals, { code: 43.05, write: 0, revise: 0, json: 0, read: 0, method: 'heuristic' });
  const end = state.steps.find((s) => s.key === 'x:n_end:1');
  assert.equal('humanHours' in end, false);
  assert.equal(readPipelineForResume(p.id).steps.find((s) => s.key === 'x:n_impl:1').humanHours, 43.05);
});
