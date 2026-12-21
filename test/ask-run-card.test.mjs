// test/ask-run-card.test.mjs — the run progress card module: snapshot, pill, route, active agents. (Its DOM card left in
// chat flow plan C18: a progress block draws the run's line, chat/run-line-row.mjs.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import { snapshotFromState, runPill, progressRoute, PROGRESS_CARD_TYPE, activeAgents, projectLabel } from '../ui/public/ask-run-card.mjs';

const agent = (id, key, over = {}) => ({
  id, kind: 'agent', key, x: 0, y: 0, label: key[0].toUpperCase() + key.slice(1), color: 'violet',
  ports: { inputs: [{ id: 'task', type: 'md', loop: false }], outputs: [{ id: 'out', type: 'md', when: 'always' }], await: true }, ...over,
});
const END = { id: 'n_end', kind: 'end', key: null, x: 0, y: 0, label: 'End', color: '', ports: { inputs: [{ id: 'result', type: 'any' }], outputs: [], await: false } };
const MANIFEST = { version: 2, template: { id: 'wf_t', name: 'T' }, graph: {
  nodes: [agent('n_plan', 'planner'), agent('n_impl', 'implementer', { color: 'green',
    ports: { inputs: [{ id: 'fix', type: 'md', loop: true }, { id: 'plan', type: 'md', loop: false }], outputs: [{ id: 'done', type: 'void', when: 'always' }], await: true } }), END],
  wires: [
    { id: 'w1', from: { node: 'n_plan', port: 'out' }, to: { node: 'n_impl', port: 'plan' }, loop: false },
    { id: 'w2', from: { node: 'n_impl', port: 'done' }, to: { node: 'n_end', port: 'result' }, loop: false },
    { id: 'w3', from: { node: 'n_plan', port: 'out' }, to: { node: 'n_impl', port: 'fix' }, loop: true, maxCycles: 3 },
  ] }, bookends: { preflight: true, done: true } };
const step = (over) => ({ key: over.executionId, stepIndex: null, cycle: over.ordinal ?? 1, status: 'done', activeMs: 1000, costUsd: 0.1, startedAt: '2026-08-26T10:00:00Z', ...over });
const STATE = (over = {}) => ({ id: 'abcd1234', title: 'Fix login', projectKey: 'proj-00000001', projectDir: '/repos/proj', status: 'running', stepper: MANIFEST,
  steps: [step({ executionId: 'x:n_plan:1', nodeId: 'n_plan', ordinal: 1 }), step({ executionId: 'x:n_impl:1', nodeId: 'n_impl', ordinal: 1, status: 'running', runningSince: null, trigger: { wireIds: ['w1'] } })],
  active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }], totalCostUsd: 0.42, totalActiveMs: 65_000, startedAt: '2026-09-07T10:00:00Z', ...over });
const IDENT = { cardId: 'card_00000001', pipelineId: 'abcd1234', runId: 'run-uuid-1', projectKey: 'proj-00000001', workspaceId: null, title: 'Fix login', label: 'proj' };

test('snapshotFromState: a REST row becomes a frozen snapshot with decor, progress and active nodes', () => {
  const s = snapshotFromState(STATE(), { now: 0 });
  assert.equal(s.source, 'rest');
  assert.equal(s.pipelineId, 'abcd1234');
  assert.equal(s.runId, null);
  assert.equal(s.projectKey, 'proj-00000001');
  assert.equal(s.terminal, false);
  assert.equal(s.elapsedMs, 65_000);
  // The card reads the run's elapsed clock when the saved state carries one, the summed time otherwise.
  assert.equal(snapshotFromState(STATE({ elapsedMs: 40_000 }), { now: 0 }).elapsedMs, 40_000);
  assert.equal(snapshotFromState(STATE({ elapsedMs: null }), { now: 0 }).elapsedMs, 65_000);
  assert.equal(snapshotFromState(STATE({ elapsedMs: null, totalActiveMs: undefined }), { now: 0 }).elapsedMs, 0);
  assert.equal(s.costUsd, 0.42);
  assert.deepEqual(s.progress, { done: 1, total: 2 });
  assert.deepEqual(s.active.map((a) => a.nodeId), ['n_impl']);
  assert.equal(s.decor.status.n_plan, 'done');
  assert.equal(s.decor.status.n_impl, 'active');
  assert.deepEqual(s.decor.liveWireIds, ['w1'], 'a still-running row marches the ants of its in-flight trigger (live derives from the status)');
  assert.equal(s.live, true);
  assert.deepEqual(snapshotFromState(STATE({ status: 'paused' }), { now: 0 }).decor.liveWireIds, [], 'a paused row is resolved: no ants');
  assert.equal(snapshotFromState(STATE({ status: 'done' })).terminal, true);
  assert.deepEqual(snapshotFromState(STATE({ labels: ['hotfix'] })).labels, ['hotfix'], 'run labels (slice 1) ride the snapshot');
  // Runs redesign slice 4 (D9): the raw run the one model reads; a REST state never carries the question.
  const up = snapshotFromState(STATE({ status: 'PAUSED' }), { now: 0 });
  assert.equal(up.run.status, up.status);
  assert.equal(up.run.status, 'paused');
  assert.equal(up.run.pendingQuestion, null);
  assert.equal(snapshotFromState(STATE({ target: 'workspace', workspaceId: 'wks-1', projects: [{ projectName: 'a' }, { projectName: 'b' }] })).workspaceId, 'wks-1');
  const v1 = snapshotFromState(STATE({ stepper: null }));
  assert.equal(v1.decor, null, 'a v1 row draws no graph');
  assert.deepEqual(v1.active, [], 'and names no active agent (decorFromState would still list state.active — guarded)');
  assert.equal(snapshotFromState(null), null);
});

test('runPill table and progressRoute (live → #running, rest → History, unknown → started link)', async () => {
  await checkRows([
    { name: 'runPill: the Running list table in branch order — paused reasons, the question, terminal states, the newest agent', run: async () => {
      const base = snapshotFromState(STATE(), { now: 0 });
      assert.deepEqual(runPill({ ...base, active: [] }), { family: 'peach', text: 'Running' });
      assert.deepEqual(runPill(base), { family: 'green', text: 'Implementer' }, 'one active agent: its label in its colour');
      assert.deepEqual(runPill({ ...base, active: [base.active[0], base.active[0]] }), { family: 'peach', text: '2 agents running' });
      assert.deepEqual(runPill({ ...base, status: 'pausing' }), { family: 'amber', text: 'Pausing…' });
      assert.deepEqual(runPill({ ...base, status: 'paused', resumePending: true }), { family: 'amber', text: 'Resuming…' }, 'a Resume in flight');
      assert.deepEqual(runPill({ ...base, status: 'paused', pauseReason: 'cost_total' }), { family: 'amber', text: 'Paused · total budget' });
      assert.deepEqual(runPill({ ...base, status: 'paused', pauseReason: null }), { family: 'amber', text: 'Paused' });
      assert.deepEqual(runPill({ ...base, status: 'interrupted' }), { family: 'amber', text: 'Interrupted' });
      assert.deepEqual(runPill({ ...base, pendingQuestion: { kind: 'questions', questions: [{}] } }), { family: 'amber', text: 'Waiting for your answer' });
      assert.deepEqual(runPill({ ...base, status: 'done', pendingQuestion: { kind: 'workflow' } }), { family: 'amber', text: 'Waiting · your decision' }, 'the question outranks a terminal status (hello can seed both)');
      assert.deepEqual(runPill({ ...base, status: 'starting' }), { family: 'peach', text: 'Starting' });
      assert.deepEqual(runPill({ ...base, status: 'done' }), { family: 'green', text: 'Done' });
      assert.deepEqual(runPill({ ...base, status: 'error' }), { family: 'red', text: 'Error' });
      assert.deepEqual(runPill({ ...base, status: 'stopped' }), { family: 'red', text: 'Stopped' });
      assert.deepEqual(runPill(null), { family: 'peach', text: 'Starting' });
    } },
    { name: 'progressRoute: live → #running/<runId>; rest → History by key; nothing known → the started link', run: async () => {
      const live = { ...snapshotFromState(STATE()), source: 'live', runId: 'run-uuid-9' };
      assert.equal(progressRoute(IDENT, live), '#running/run-uuid-9');
      assert.equal(progressRoute(IDENT, snapshotFromState(STATE({ status: 'done' }))), '#history/proj-00000001/abcd1234');
      assert.equal(progressRoute({ ...IDENT, projectKey: null, workspaceId: 'wks-1' }, snapshotFromState(STATE({ status: 'done' }))), '#history/workspaces/wks-1/abcd1234');
      assert.equal(progressRoute({ ...IDENT, pipelineId: null }, null), '#running/run-uuid-1');
      assert.equal(progressRoute({ ...IDENT, runId: null }, null), '#history/proj-00000001/abcd1234');
      assert.equal(progressRoute({ ...IDENT, runId: null, pipelineId: null }, null), '#running/');
    } },
  ]);
});

test('snapshotFromState carries what the run model reads: a folder run\'s work mode and changes, a workspace run\'s kind, PR status unknown; a progress block\'s type', () => {
  const CH = { state: 'pending', counts: { added: 9, modified: 4, deleted: 1 } };
  const EX = { results: null, artifacts: [], moreArtifacts: false, pr: null };
  const snap = snapshotFromState(STATE({ status: 'done', workMode: 'folder' }), { now: 0, extras: { ...EX, changes: CH } });
  assert.deepEqual([snap.workMode, snap.changes], ['folder', CH]);
  assert.equal('workMode' in snapshotFromState(STATE(), { now: 0 }), false, 'a git run keeps its key set');
  const rest = snapshotFromState(STATE({ status: 'done', target: 'workspace', workspaceId: 'wks-notes-0000abcd', workMode: 'folder', projects: [] }),
    { now: 0, extras: { ...EX, changes: CH } });
  assert.deepEqual([rest.kind, rest.workMode, rest.changes], ['workspace-run', 'folder', CH]);
  const unknown = snapshotFromState(STATE({ status: 'done', active: [] }), { now: 0, extras: { ...EX, prUnknown: true } });
  assert.deepEqual([unknown.prUnknown, unknown.run.prUnknown], [true, true], 'the REST read carries the flag into the snapshot and the model input');
  assert.equal(PROGRESS_CARD_TYPE, 'progress');
});

test('a Cursor run\'s snapshot has no cost (unknown), never $0.00', () => {
  const snap = snapshotFromState(STATE({ runEngine: 'cursor' }), { now: 0 });
  assert.equal(snap.costUsd, null);
  assert.equal(snapshotFromState(STATE({ runEngine: 'codex' }), { now: 0 }).costUsd, 0.42);
});

test('Chat P3: snapshotFromState carries the chat card extras (results, artifacts, PR, branch, auto); activeAgents names model + cycle; projectLabel is shared', () => {
  const extras = { results: { filesChanged: 2, additions: 9, deletions: 1, checks: 0, topFiles: [] },
    artifacts: [{ kind: 'prompt', relPath: 'prompt.md', bytes: 3, nodeId: null, cycle: null }], moreArtifacts: true,
    pr: { url: 'https://github.com/o/r/pull/1', number: 1, state: 'OPEN' } };
  const s = snapshotFromState(STATE({ status: 'done', branch: { feature: 'worca/fix-login', source: 'main' },
    stepper: { ...MANIFEST, auto: { status: 'decided', via: 'created' } } }), { now: 0, extras });
  assert.deepEqual(s.results, extras.results);
  assert.deepEqual(s.artifacts, extras.artifacts);
  assert.equal(s.moreArtifacts, true);
  assert.deepEqual(s.pr, extras.pr);
  assert.equal(s.branch, 'worca/fix-login');
  assert.deepEqual(s.auto, { status: 'decided', via: 'created' });
  const bare = snapshotFromState(STATE(), { now: 0 });
  assert.deepEqual([bare.results, bare.artifacts, bare.pr, bare.moreArtifacts, bare.branch, bare.auto], [null, null, null, false, '', null]);
  assert.equal(snapshotFromState(STATE(), { now: 0, extras: { pr: { url: '' } } }).pr, null, 'a PR without a url is no PR');
  assert.equal(snapshotFromState(STATE({ archivedAt: '2026-10-11T12:00:00.000Z' }), { now: 0 }).archived, true);
  assert.equal(bare.archived, false);

  const withModel = { ...MANIFEST, graph: { ...MANIFEST.graph, nodes: MANIFEST.graph.nodes.map((n) => (n.id === 'n_impl' ? { ...n, model: 'claude-opus-5-5', effort: 'high' } : n)) } };
  const st = STATE({ stepper: withModel,
    steps: [step({ executionId: 'x:n_plan:1', nodeId: 'n_plan', ordinal: 1 }), step({ executionId: 'x:n_impl:2', nodeId: 'n_impl', ordinal: 2, status: 'running' })],
    active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:2' }] });
  const snap = snapshotFromState(st, { now: 0 });
  assert.equal(snap.active[0].model, 'claude-opus-5-5');
  assert.equal(snap.active[0].effort, 'high');
  assert.equal(snap.active[0].modelLabel, 'claude-opus-5-5', 'REST has no catalog: the raw id');
  assert.equal(snap.active[0].cycle, 2);
  assert.equal(activeAgents(snap.decor, withModel, { modelLabel: (id) => (id === 'claude-opus-5-5' ? 'Opus 5.5' : null) })[0].modelLabel, 'Opus 5.5');
  assert.deepEqual(activeAgents(null, withModel), []);
  assert.equal(projectLabel(IDENT, snap), 'proj');
  assert.equal(projectLabel({ ...IDENT, label: '' }, snap), 'proj', 'the project folder name');
});

test('snapshotFromState: a REST state keeps the reviewer stop on snap.run', () => {
  const reviewStop = { reason: 'the plan said stop', nodeId: 'n_check' };
  assert.deepEqual(snapshotFromState(STATE({ status: 'stopped', reviewStop }), { now: 0 }).run.reviewStop, reviewStop);
  assert.equal(snapshotFromState(STATE(), { now: 0 }).run.reviewStop, null);
});
