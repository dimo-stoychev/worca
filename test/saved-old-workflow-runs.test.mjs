// test/saved-old-workflow-runs.test.mjs — a person's saved copy of the old Shaper workflow keeps running (08-10, S25).
// The fixture is wf_shape's graph saved under the id wf_mine_1: `approve` still sits on its plan step (n_refine), and
// its n_roles review is `source: 'picked'` with two of the default roles. The engine has no approval stop any more:
// the run reaches done with no ask of kind plan, and its role reviews run as on any plain run. A copy that places the
// Feature Verifier (an agent that declares placeable: false) is refused at its start. Mock mode, a git dir, no server.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { _testing } from '../src/core/graph/executor.mjs';
import { runClaude } from '../src/core/claude-runner.mjs';
import { writeGraphWorkflow, assertRunnableWorkflow } from '../src/core/workflows.mjs';
import { validateGraph } from '../src/shared/graph/validate.mjs';
import { registryPortsFn } from '../src/core/graph/registry-ports.mjs';
import { loadAgentRegistry } from '../src/core/agent-registry.mjs';
import { DEFAULT_PERSPECTIVES } from '../src/shared/review/perspectives.mjs';
import { readPipelineExtras } from '../src/core/artifacts.mjs';

useTempHome(after);

const COPY = JSON.parse(readFileSync(new URL('./fixtures/old-shaper/saved-copy.json', import.meta.url), 'utf8'));

let sandboxHome;
const prevEnv = {};
const ENV = ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK'];
before(async () => {
  sandboxHome = await mkdtemp(join(tmpdir(), 'worca-saved-old-wf-home-'));
  for (const k of ENV) prevEnv[k] = process.env[k];
  process.env.HOME = sandboxHome;
  process.env.USERPROFILE = sandboxHome;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
});
afterEach(() => { _testing.runClaude = null; });
after(async () => {
  for (const k of ENV) {
    if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k];
  }
  await rm(sandboxHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test('the fixture is the old workflow: approve on its plan step, a picked role review with two roles', () => {
  assert.equal(COPY.id, 'wf_mine_1');
  assert.deepEqual(COPY.nodes.find((n) => n.id === 'n_refine').config.approve, { kind: 'plan', port: 'plan' });
  const rr = COPY.nodes.find((n) => n.id === 'n_roles').config.roleReview;
  assert.equal(rr.source, 'picked');
  assert.deepEqual(rr.roles.map((r) => r.key), ['product', 'qa']);
});

test('it validates', () => {
  const { ok, errors } = validateGraph(COPY, registryPortsFn(loadAgentRegistry()));
  assert.equal(ok, true, JSON.stringify(errors));
});

test('it runs to done with no ask of kind plan, and its role reviews ran', async () => {
  const { id } = await writeGraphWorkflow({ ...COPY });
  assert.equal(id, 'wf_mine_1');
  const orch = createOrchestrator({ projectDir: gitDir('saved-old-wf'), workflowId: id, prompt: 'demo', claude: { mock: true } });
  const asked = [];
  orch.on('question', (q) => {
    asked.push(q.kind);
    // A plan ask would hold the run forever on a run nobody can answer any more: fail it instead.
    setImmediate(() => orch.answer(q.id, q.kind === 'plan' ? { decision: 'stop' } : q.kind === 'gate' ? { decision: 'continue' } : { answers: [] }));
  });
  const res = await orch.run();
  assert.equal(res.status, 'done', res.error);
  assert.ok(!asked.includes('plan'), `no plan ask (asked: ${asked.join(', ')})`);
  assert.equal(orch.state.shaping ?? null, null, 'no shaping state');
  const snap = orch._graphSnapshot;
  assert.ok(!Object.hasOwn(snap, 'approvals') && !Object.hasOwn(snap, 'approvalRounds'), 'the snapshot carries no approval state');

  const rounds = orch.state.roleReviews?.rounds || [];
  const plan = rounds.filter((r) => r.node === 'n_roles');
  assert.equal(plan.length, 1, 'one plan review round');
  const keys = plan[0].roles.map((r) => r.key);
  for (const k of ['product', 'qa']) assert.ok(keys.includes(k), `${k} reviewed`);
  // A picked review with no run pick runs the default perspectives (normalizePicked(null)).
  assert.deepEqual([...keys].sort(), [...DEFAULT_PERSPECTIVES].sort());
  assert.ok(snap.execs.some((e) => e.nodeId === 'n_impl' && e.status === 'done'), 'the implementer ran past the old approval');

  // Δ73: the mock reviewer always sends a `checklist`; a plain run stores its verdicts without one, and results.json has none.
  const rows = readPipelineExtras(orch.getState().id).reviews.filter((r) => r.kind === 'impl');
  assert.ok(rows.length > 0, 'the code review stored its verdicts');
  for (const r of rows) assert.equal(Object.hasOwn(r, 'checklist'), false);
  const results = JSON.parse(await readFile(join(orch.pipeline.dir, 'results.json'), 'utf8'));
  assert.equal(Object.hasOwn(results, 'checklist'), false);
});

test('Δ73: a plain run stores a reviewer\'s verdict without the `checklist` the reviewer sent', async () => {
  // Plain mock reviewers send no checklist (only role slices do): this one adds one to its verdict, as a real one may.
  _testing.runClaude = async (o) => {
    const out = await runClaude(o);
    const json = /^MOCK_ROLE: reviewer$/m.test(o.prompt) && /^MOCK_JSON: (.+)$/m.exec(o.prompt)?.[1];
    if (json) {
      const v = JSON.parse(await readFile(json, 'utf8'));
      await writeFile(json, JSON.stringify({ ...v, checklist: [{ id: 'R-qa-1', status: 'met', evidence: 'sent' }] }), 'utf8');
    }
    return out;
  };
  const orch = createOrchestrator({ projectDir: gitDir('saved-old-wf-plain'), prompt: 'demo', claude: { mock: true } });
  orch.on('question', (q) => setImmediate(() => orch.answer(q.id, q.kind === 'gate' ? { decision: 'continue' } : { answers: [] })));
  const res = await orch.run();
  assert.equal(res.status, 'done', res.error);
  const rows = readPipelineExtras(orch.getState().id).reviews.filter((r) => r.kind === 'impl');
  assert.ok(rows.length > 0, 'the code review stored its verdicts');
  for (const r of rows) assert.equal(Object.hasOwn(r, 'checklist'), false, `impl cycle ${r.cycle} carries no checklist`);
});

// 08-11: the engine carries none of the old Shaper's run parts. A start request that still names `shape` (an old
// ticket, a resumed point) is read as a plain run: no shape on the run, no picked roles, and a resume point with no
// Shaper field.
test('a run given an old shape option is a plain run: no runShape, no picked roles, no Shaper field on its resume point', () => {
  const shape = { perspectives: ['ux', 'qa'], slice: { feature: 'f1', index: 2, total: 3 }, verify: { featureId: 'f1', round: 1 }, replaces: 'f0' };
  const orch = createOrchestrator({ projectDir: gitDir('saved-old-wf-shape-opt'), prompt: 'demo', claude: { mock: true }, shape });
  assert.equal(orch.runShape, undefined);
  assert.equal(orch._runPickedRoles(), null);
  assert.equal(orch.state.shaping, undefined);
  orch.pipeline = { dir: '/nowhere', id: 'deadbeef' };
  const rp = orch._buildResumePoint(null);
  const OLD = ['shape', 'shaping', 'smallRunsMarked', 'stopAnswer', 'protoAnswer', 'planRevise', 'planConcernAnswer',
    'planAwayApproved', 'planConcernSeen', 'planConcernHeld', 'slicingDone', 'outlineRevise'];
  assert.deepEqual(OLD.filter((k) => Object.hasOwn(rp, k)), []);
  assert.equal(rp.planVersion, 0, 'the plan version stays');
  assert.ok(Object.hasOwn(rp, 'humanCursor'), 'the human cursor stays');
});

test('a copy that places featureVerifier is refused at its start, and the refusal names the agent', async () => {
  const bad = {
    ...COPY, id: 'wf_mine_2', name: 'My Shaper with a verifier',
    nodes: [...COPY.nodes, { id: 'n_verify', kind: 'agent', key: 'featureVerifier', x: 1500, y: 400, config: {} }],
  };
  const { id } = await writeGraphWorkflow(bad);
  await assert.rejects(assertRunnableWorkflow(id), (err) => {
    assert.equal(err.code, 'INVALID_GRAPH');
    assert.match(err.message, /featureVerifier/);
    return true;
  });
});
