// The Shaper (wf_plans) run end to end on the mock, offline: Split writes the list and the briefs, Plan runs once per
// brief in waves, Sweep writes the index. The workflow is not seeded yet, so each test writes the row into its own
// temporary home.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, access, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { writeGraphWorkflow } from '../src/core/workflows.mjs';
import { runAgentExecution, _testing } from '../src/core/graph/executor.mjs';
import { runClaude } from '../src/core/claude-runner.mjs';
import { listRunArtifacts, listTasks } from '../src/core/artifacts.mjs';
import { readPlanIndex } from '../src/core/plan-index.mjs';
import { GRAPH_SHAPER_WORKFLOW, SHAPER_WORKFLOW_ID } from '../src/core/graph/shaper-workflow.mjs';

useTempHome(after);

// settings/agent lookups resolve under HOME, not WORCA_HOME (test/orchestrator-recovery-release.test.mjs).
let sandboxHome;
const prevEnv = {};
before(async () => {
  sandboxHome = await mkdtemp(join(tmpdir(), 'worca-shaper-home-'));
  for (const k of ['HOME', 'USERPROFILE']) prevEnv[k] = process.env[k];
  process.env.HOME = sandboxHome;
  process.env.USERPROFILE = sandboxHome;
  await writeGraphWorkflow(GRAPH_SHAPER_WORKFLOW);
});
after(async () => {
  for (const k of ['HOME', 'USERPROFILE']) {
    if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k];
  }
  await rm(sandboxHome, { recursive: true, force: true });
});

function outsOf(ctx) {
  const o = {};
  for (const p of ctx.ports.outputs || []) o[p.id] = { path: ctx.outputs?.[p.id]?.path ?? null, type: p.type };
  return o;
}

const shaper = (tag, opts = {}) => createOrchestrator({
  projectDir: gitDir(tag), workflowId: SHAPER_WORKFLOW_ID, prompt: 'Team accounts: roles, invites, billing.',
  claude: { mock: true }, auto: true, ...opts,
});

/** A `producer` runner that acts only for `nodeId` (Δ3); every other producer node runs as the mock does. */
const onlyFor = (nodeId, act) => async (ctx) => {
  if (ctx.node?.id !== nodeId) return runAgentExecution(ctx);
  return act(ctx);
};

async function writeJson(path, doc) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(doc, null, 2) + '\n', 'utf8');
}

test('the Shaper runs offline to its End on the mock', { timeout: 120000 }, async () => {
  const orch = shaper('shaper-end');
  const res = await orch.run();
  assert.equal(res.status, 'done', res.error);
  const st = orch.getState();
  assert.equal(st.endReached, true);
  assert.match(String(st.result?.path), /\/plans\.json$/);
  const dir = orch.pipeline.dir;
  for (const f of ['plan-split.json', 'tasks/p1-t1-task-one.md', 'tasks/p1-t2-task-two.md', 'tasks/p2-t1-task-three.md',
    'p1t1-plan.md', 'p1t2-plan.md', 'p2t1-plan.md', 'plans.json']) {
    await access(join(dir, f));
  }
  const rows = st.steps.filter((s) => s.kind === 'task').map((s) => [s.taskId, s.phaseOrdinal ?? null]).sort();
  assert.deepEqual(rows.map((r) => r[0]), ['p1t1', 'p1t2', 'p2t1']);
  const tasks = listTasks(orch.pipeline.id);
  assert.deepEqual(tasks.map((t) => [t.id, t.phaseOrdinal, t.status]),
    [['p1t1', 1, 'done'], ['p1t2', 1, 'done'], ['p2t1', 2, 'done']]);
  const at = (t, k) => Date.parse(t[k]);
  const p2 = tasks.find((t) => t.id === 'p2t1');
  for (const t of tasks.filter((x) => x.phaseOrdinal === 1)) {
    assert.ok(at(p2, 'startedAt') >= at(t, 'finishedAt'), `p2t1 started after ${t.id} ended`);
  }
});

test('its files are run files', { timeout: 120000 }, async () => {
  const orch = shaper('shaper-files');
  assert.equal((await orch.run()).status, 'done');
  const rows = await listRunArtifacts(orch.pipeline.id);
  const kindsOf = (rel) => rows.filter((r) => r.relPath === rel).map((r) => r.kind).sort();
  const plan = rows.find((r) => r.relPath === 'p1t1-plan.md');
  assert.ok(plan, JSON.stringify(rows.map((r) => r.relPath)));
  assert.equal(plan.kind, 'plan');
  assert.equal(plan.stepKey, 'x:n_plan:1:p1t1');
  assert.deepEqual(kindsOf('plans.json'), ['index', 'result']);
  assert.deepEqual(kindsOf('plan-split.json'), ['split']);
  for (const b of ['tasks/p1-t1-task-one.md', 'tasks/p1-t2-task-two.md', 'tasks/p2-t1-task-three.md']) {
    assert.deepEqual(kindsOf(b), ['brief'], b);
  }
});

test('planners never ask, Split and Sweep each ask once', { timeout: 120000 }, async () => {
  const orch = shaper('shaper-asks', { auto: false });
  const asked = [];
  orch.on('question', (q) => {
    asked.push(q);
    // `question` is emitted BEFORE pendingQuestion is installed: answer next tick, with an option (an empty answer
    // asks again).
    setImmediate(() => orch.answer(q.id, { answers: [{ id: 'q1', choice: 'Option A' }] }));
  });
  const res = await orch.run();
  assert.equal(res.status, 'done', res.error);
  assert.deepEqual(asked.map((q) => [q.kind, q.nodeId, q.id]), [
    ['questions', 'n_split', 'questions-x:n_split:1-r1'],
    ['questions', 'n_sweep', 'questions-x:n_sweep:1-r1'],
  ]);
  for (const q of asked) {
    assert.doesNotMatch(String(q.executionId), /:p\d+t\d+$/, `${q.id} is no slice's`);
    assert.doesNotMatch(String(q.executionId), /^x:n_plan:/, `${q.id} is no planner's`);
  }
  assert.deepEqual(listTasks(orch.pipeline.id).map((t) => [t.id, t.status]),
    [['p1t1', 'done'], ['p1t2', 'done'], ['p2t1', 'done']]);
});

test('Split\'s answer reaches every Plan slice and Sweep, and not Split\'s own first spawn', { timeout: 120000 }, async () => {
  const prompts = [];
  _testing.runClaude = (o) => { prompts.push(o.prompt); return runClaude(o); };
  try {
    const orch = shaper('shaper-shared', { auto: false });
    orch.on('question', (q) => {
      setImmediate(() => orch.answer(q.id, { answers: [{ id: 'q1', choice: 'Option A' }] }));
    });
    const res = await orch.run();
    assert.equal(res.status, 'done', res.error);
  } finally {
    _testing.runClaude = null;
  }
  const HEAD = '## Answered at other steps of this run';
  const shared = prompts.filter((p) => p.includes(HEAD));
  for (const p of shared) assert.match(p.slice(p.indexOf(HEAD)), /\*\*A:\*\* Option A/);
  // Split: its first spawn and its resume; then three Plan slices; then Sweep (asked once, so resumed once).
  assert.equal(prompts.length, 7);
  assert.equal(prompts[0].includes(HEAD), false);
  assert.equal(prompts[1].includes(HEAD), false);
  assert.equal(shared.length, 5);
});

test('a list of one runs one planner', { timeout: 120000 }, async () => {
  const orch = shaper('shaper-one', {
    runners: {
      producer: onlyFor('n_split', async (ctx) => {
        const out = ctx.outputs.split.path;
        const brief = 'tasks/p1-t1-team-accounts.md';
        await mkdir(join(dirname(out), 'tasks'), { recursive: true });
        await writeFile(join(dirname(out), brief), '# Team accounts\n\n## Scope\n\nAll of it.\n', 'utf8');
        await writeJson(out, { task: 'Team accounts', phases: [{ ordinal: 1, tasks: [
          { id: 'p1t1', title: 'Team accounts', file: brief, owns: [], dependsOn: [], leaves: [], attachments: [] },
        ] }] });
        return { outputs: outsOf(ctx), verdict: null, summary: 'one plan' };
      }),
    },
  });
  const res = await orch.run();
  assert.equal(res.status, 'done', res.error);
  assert.deepEqual(listTasks(orch.pipeline.id).map((t) => [t.id, t.phaseOrdinal, t.status]), [['p1t1', 1, 'done']]);
  const dir = orch.pipeline.dir;
  await access(join(dir, 'p1t1-plan.md'));
  await assert.rejects(access(join(dir, 'p1t2-plan.md')));
  const slices = orch.getState().steps.filter((s) => s.kind === 'task');
  assert.deepEqual(slices.map((s) => s.taskId), ['p1t1'], 'no phase 2');
});

test('the index Sweep writes is the one plan 03 reads', { timeout: 120000 }, async () => {
  const orch = shaper('shaper-index', {
    runners: {
      // Sweep writes plans.json itself, never through the mock (which would overwrite it).
      producer: onlyFor('n_sweep', async (ctx) => {
        const out = ctx.outputs.index.path;
        const split = JSON.parse(await readFile(join(dirname(out), 'plan-split.json'), 'utf8'));
        const plans = [];
        const earlier = [];
        for (const ph of split.phases) {
          const wave = [];
          for (const t of ph.tasks) {
            plans.push({ id: t.id, order: plans.length + 1, title: t.title, file: `${t.id}-plan.md`,
              dependsOn: [...earlier], status: 'ready', attachments: [] });
            wave.push(t.id);
          }
          earlier.push(...wave);
        }
        await writeJson(out, { task: 'Team accounts', plans, sweep: { changed: [], open: [] } });
        return { outputs: outsOf(ctx), verdict: null, summary: 'swept' };
      }),
    },
  });
  const res = await orch.run();
  assert.equal(res.status, 'done', res.error);
  const doc = JSON.parse(await readFile(join(orch.pipeline.dir, 'plans.json'), 'utf8'));
  assert.deepEqual(doc.plans.map((p) => p.order), [1, 2, 3]);
  const indexed = new Set((await listRunArtifacts(orch.pipeline.id)).map((r) => r.relPath));
  const orderOf = new Map(doc.plans.map((p) => [p.id, p.order]));
  for (const p of doc.plans) {
    assert.ok(indexed.has(p.file), `${p.file} is an indexed relPath`);
    for (const d of p.dependsOn) assert.ok(orderOf.get(d) < p.order, `${p.id} depends on earlier ${d}`);
  }
  assert.deepEqual(doc.plans.find((p) => p.id === 'p2t1').dependsOn, ['p1t1', 'p1t2']);
  const read = await readPlanIndex(orch.pipeline.id);
  assert.equal(read.ok, true, read.error);
  assert.deepEqual(read.plans.map((p) => [p.id, p.order, p.file]),
    [['p1t1', 1, 'p1t1-plan.md'], ['p1t2', 2, 'p1t2-plan.md'], ['p2t1', 3, 'p2t1-plan.md']]);
});

test('a refused list ends the run', { timeout: 120000 }, async () => {
  const orch = shaper('shaper-refused', {
    runners: {
      producer: onlyFor('n_split', async (ctx) => {
        const out = ctx.outputs.split.path;
        await mkdir(join(dirname(out), 'tasks'), { recursive: true });
        for (const f of ['tasks/p1-t1-one.md', 'tasks/p1-t1-two.md']) {
          await writeFile(join(dirname(out), f), '# Brief\n', 'utf8');
        }
        await writeJson(out, { task: 'Team accounts', phases: [{ ordinal: 1, tasks: [
          { id: 'p1t1', title: 'One', file: 'tasks/p1-t1-one.md' },
          { id: 'p1t1', title: 'Two', file: 'tasks/p1-t1-two.md' },
        ] }] });
        return { outputs: outsOf(ctx), verdict: null, summary: 'a bad list' };
      }),
    },
  });
  const res = await orch.run();
  assert.equal(res.status, 'error', JSON.stringify(res));
  assert.match(String(res.error), /cannot be fanned out/);
  assert.match(String(res.error), /duplicate task id "p1t1"/);
  assert.deepEqual(listTasks(orch.pipeline.id), []);
  assert.equal(orch.getState().steps.filter((s) => s.kind === 'task').length, 0);
});
