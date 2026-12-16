// Plan 03 C4-C6 (03-1b): a run given a plan builds it as written. The orchestrator reads the run's copy of the plan
// (readPlanCopy) on every _engineRun and renders the plan-of-record task document; a plan-only run's agents read
// PLAN_ONLY_REQUEST as their request; resume restores planRef from the row, so it renders the same bytes; a run whose
// copy is gone stops with a sentence naming it; Auto's first round gets givenPlan, a round after Revise does not, and
// the classifier's task text is the plan when the run has no request. Real orchestrator runs (mock agents), the rig of
// test/orchestrator-auto.test.mjs: _engineRun, _execCtx, readPlanCopy, resume and _autoRound all run.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { runAgentExecution } from '../src/core/graph/executor.mjs';
import { readPipelineForResume } from '../src/core/artifacts.mjs';
import { taskHeader, renderPromptArtifact } from '../src/core/phases.mjs';
import { normalizeShape } from '../src/shared/graph/assemble.mjs';
import { PLAN_ONLY_REQUEST, planCopyName } from '../src/shared/plan-input.mjs';

useTempHome(after);
// settings/catalog lookups resolve under HOME (same sandbox as test/orchestrator-auto.test.mjs).
let sandboxHome;
const prevEnv = {};
const dirs = [];
before(async () => {
  sandboxHome = await mkdtemp(join(tmpdir(), 'worca-run-plan-home-'));
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK']) prevEnv[k] = process.env[k];
  process.env.HOME = sandboxHome; process.env.USERPROFILE = sandboxHome; process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
});
after(async () => {
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK']) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  await rm(sandboxHome, { recursive: true, force: true });
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 10 });
});

const PLAN = '# Billing page\n\n1. Add the billing route.\n2. Show the invoices table.\n';
const SHA = createHash('sha256').update(PLAN).digest('hex');
const COPY = planCopyName(SHA);
const PLAN_REF = { from: 'text', name: 'plan.md', bytes: Buffer.byteLength(PLAN), sha256: SHA };

/** The plan's copy and one other file, staged as the doors stage them (C2 stageRunPlan), for the run's `extras`. */
async function stagedFiles() {
  const scratch = await mkdtemp(join(tmpdir(), 'worca-run-plan-stage-'));
  dirs.push(scratch);
  await writeFile(join(scratch, COPY), PLAN);
  await writeFile(join(scratch, 'spec.md'), 'the spec\n');
  return [join(scratch, COPY), join(scratch, 'spec.md')];
}

/** A producer runner that records what each agent saw: the task document its plan port binds and its header. */
function recording(seen) {
  return async (ctx) => {
    const bound = ctx.bindings?.plan?.path;
    seen.push({ key: ctx.node.key, header: taskHeader(ctx, 'step'), task: bound ? await readFile(bound, 'utf8') : null, taskPrompt: ctx.taskPrompt });
    return runAgentExecution(ctx);
  };
}

function answerAll(orch, onWorkflow = () => ({ decision: 'accept' })) {
  const seen = [];
  orch.on('question', (q) => {
    seen.push(q);
    setImmediate(() => {
      if (q.kind === 'workflow') orch.answer(q.id, onWorkflow(q));
      else if (q.kind === 'clarify' || q.kind === 'questions') orch.answer(q.id, { answers: [] });
      else orch.answer(q.id, { decision: 'continue' });
    });
  });
  return seen;
}

const planRun = async (over = {}) => {
  const projectDir = gitDir('run-plan');
  dirs.push(projectDir);
  return createOrchestrator({
    projectDir, workflowId: 'wf_pr_fix', prompt: '', title: 'Billing page', extras: await stagedFiles(), planRef: PLAN_REF,
    humanInLoop: false, guardrailsId: 'permissive', claude: { mock: true }, ...over,
  });
};

const DOC = (extrasDir) => renderPromptArtifact('', [{ name: 'spec.md', path: join(extrasDir, 'spec.md') }], { text: PLAN });

test('a run with a plan: the Task card emits the plan-of-record document; the implementer\'s header says Build the plan of record (your plan input) as written.', { timeout: 120000 }, async () => {
  const seen = [];
  const orch = await planRun({ runners: { producer: recording(seen) } });
  answerAll(orch);
  const res = await orch.run();
  assert.equal(res.status, 'done', res.error);
  const impl = seen.find((s) => s.key === 'implementer');
  assert.ok(impl, 'the implementer ran');
  const extrasDir = join(orch.pipeline.dir, 'extras');
  assert.equal(impl.task, DOC(extrasDir), 'the task document is the plan of record, the copy left out of its attached files');
  assert.match(impl.task, /^# Task \(the plan of record\)\n/);
  assert.doesNotMatch(impl.task, /## Request/, 'a plan-only run has no request block');
  assert.doesNotMatch(impl.task, new RegExp(COPY.replace(/\./g, '\\.')), 'the plan is not listed as an attached file too');
  assert.equal(impl.taskPrompt, PLAN_ONLY_REQUEST);
  assert.ok(impl.header.includes(`## Original request\n\n${PLAN_ONLY_REQUEST}\n`), impl.header);
  assert.ok(!impl.header.includes('(no prompt text)'));
  assert.deepEqual(orch.getState().planRef, PLAN_REF, 'the live state mirrors planRef');
  assert.deepEqual(readPipelineForResume(orch.getState().id).state.planRef, PLAN_REF);

  // With a request beside the plan, the request is the agents' request and the document's ## Request.
  const seen2 = [];
  const withReq = await planRun({ prompt: 'skip the migration', runners: { producer: recording(seen2) } });
  answerAll(withReq);
  assert.equal((await withReq.run()).status, 'done');
  const impl2 = seen2.find((s) => s.key === 'implementer');
  assert.equal(impl2.taskPrompt, 'skip the migration');
  assert.match(impl2.task, /\n## Request\n\nskip the migration\n\n## Plan\n\n# Billing page\n/);

  // A run with no plan renders the request-only document, as before.
  const seen3 = [];
  const plain = await planRun({ prompt: 'Fix the flaky test.', planRef: undefined, extras: [], runners: { producer: recording(seen3) } });
  answerAll(plain);
  assert.equal((await plain.run()).status, 'done');
  const impl3 = seen3.find((s) => s.key === 'implementer');
  assert.equal(impl3.task, renderPromptArtifact('Fix the flaky test.', []));
  assert.equal(impl3.taskPrompt, 'Fix the flaky test.');
});

/** A plan run paused as its first agent starts; the saved row to resume from. */
async function pausedPlanRun(over = {}) {
  const seen = [];
  const first = await planRun({ runners: { producer: recording(seen) }, ...over });
  answerAll(first);
  let paused = false;
  first.on('exec', (ev) => {
    if (!paused && ev.status === 'start' && ev.nodeId === 'n_impl') { paused = true; first.pause(); }
  });
  const r1 = await first.run();
  assert.equal(r1.status, 'paused', JSON.stringify(r1));
  return { first, saved: readPipelineForResume(first.getState().id) };
}

test('a resumed run with a plan renders the same task document bytes', { timeout: 120000 }, async () => {
  const { first, saved } = await pausedPlanRun();
  const before = first._taskArtifact.text;
  assert.match(before, /^# Task \(the plan of record\)\n/);
  const seen = [];
  const second = createOrchestrator({ projectDir: first.projectDir, claude: { mock: true }, resume: saved, runners: { producer: recording(seen) } });
  answerAll(second);
  const r2 = await second.resume();
  assert.equal(r2.status, 'done', r2.error);
  assert.deepEqual(second.pipeline.planRef, PLAN_REF, 'resume restores planRef from the row');
  assert.equal(second._taskArtifact.text, before, 'the same task document bytes');
  assert.deepEqual(second.getState().planRef, PLAN_REF, 'the resumed live state still names the plan');
  const impl = seen.find((s) => s.key === 'implementer');
  assert.ok(impl, 'the implementer ran after the resume');
  assert.equal(impl.taskPrompt, PLAN_ONLY_REQUEST);
  assert.ok(impl.header.includes(`## Original request\n\n${PLAN_ONLY_REQUEST}\n`));

  // A paused plan run stopped from the row keeps planRef on the pipeline it rebuilds.
  const { first: f2, saved: s2 } = await pausedPlanRun();
  const stopper = createOrchestrator({ projectDir: f2.projectDir, claude: { mock: true }, resume: s2 });
  await stopper.stopPaused('test');
  assert.deepEqual(stopper.pipeline.planRef, PLAN_REF);
});

test('a run whose copy was deleted stops with The copy of this run\'s plan is missing: extras/worca-plan-….md', { timeout: 120000 }, async () => {
  const { first, saved } = await pausedPlanRun();
  const copy = join(first.pipeline.dir, 'extras', COPY);
  assert.ok(existsSync(copy));
  await rm(copy);
  const second = createOrchestrator({ projectDir: first.projectDir, claude: { mock: true }, resume: saved });
  answerAll(second);
  const r2 = await second.resume();
  // A plain error in _engineRun: the failure policy holds the run with the sentence as its error detail; it never
  // builds without its plan.
  assert.notEqual(r2.status, 'done');
  assert.equal(r2.reason, 'error', JSON.stringify(r2));
  assert.equal(r2.detail, `The copy of this run's plan is missing: extras/${COPY}.`);
  assert.equal(second._taskArtifact, null, 'no task document was rendered');
});

const S = (agent) => ({ agent });
const IMPL_REVIEW = { name: 'Implement + review the plan', taskKind: 'plan-complete-detailed', reasoning: 'r', stages: [S('implementer'), S('reviewer')] };

test('Auto with a plan: classifyTask gets givenPlan true in round 1, false after Revise', { timeout: 120000 }, async () => {
  const calls = [];
  const classify = async (input) => {
    calls.push(input);
    return { shape: normalizeShape(IMPL_REVIEW), warnings: [], costUsd: 0, usage: { input_tokens: 0, output_tokens: 0 }, attempts: 0, model: input.model || null };
  };
  const orch = await planRun({ workflowId: 'wf_auto', humanInLoop: true, classify });
  let n = 0;
  answerAll(orch, () => (n++ < 1 ? { decision: 'revise', text: 'add tests' } : { decision: 'accept' }));
  const res = await orch.run();
  assert.equal(res.status, 'done', res.error);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].givenPlan, true, 'round 1: the run was given a plan');
  assert.equal(calls[1].givenPlan, false, 'after Revise the classifier decides');
  assert.deepEqual(calls[1].feedback, ['add tests']);
  assert.equal(calls[0].taskText, PLAN, 'a plan-only run classifies the plan text');
  assert.deepEqual(calls[0].extras.map((e) => e.name), ['spec.md'], 'the plan is not an extra too');

  // A run with no plan never says givenPlan.
  const calls2 = [];
  const plain = await planRun({ workflowId: 'wf_auto', prompt: 'Build the thing.', planRef: undefined, extras: [], classify: async (input) => {
    calls2.push(input);
    return { shape: normalizeShape(IMPL_REVIEW), warnings: [], costUsd: 0, attempts: 0, model: input.model || null };
  } });
  answerAll(plain);
  assert.equal((await plain.run()).status, 'done');
  assert.equal(calls2[0].givenPlan, false);
  assert.equal(calls2[0].taskText, 'Build the thing.');
});
