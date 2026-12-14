// test/cli-plan.test.mjs — `--plan PATH` and `--plan-run ID:PATH` in the CLI (plan 03 C12, slice 03-6): the flags'
// reading (planFromFlags), the bare run (the workflow check, the run's plan_ref, the staging folder removed) and a
// schedule (`--every` refused, `--at` staged once with planForTicket and fired from that copy). The spawned rows use
// the test/cli-args.test.mjs harness; `worca run --preset` is in test/cli-run-preset.test.mjs, `--wait` in
// test/cli-schedule.test.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { useTempHome } from './helpers/temp-home.mjs';
import { templateRepo } from './helpers/git-dir.mjs';
import { getDb } from '../src/core/db.mjs';
import { getTicket, listSchedules, listTickets, scheduleStageDir } from '../src/core/scheduler.mjs';
import { planAtStart } from '../src/core/run-plan-start.mjs';
import { PLAN_FLAGS_BOTH, planFromFlags } from '../src/cli/run-plan-flags.mjs';
import { RUN_PLAN_ERRORS as E, planCopyName } from '../src/shared/plan-input.mjs';

const CLI = resolve(fileURLToPath(import.meta.url), '..', '..', 'src', 'cli', 'worca-cc.mjs');

useTempHome(after, 'worca-cc-cliplan-home-');

const scratch = [];
after(() => Promise.all(scratch.map((d) => rm(d, { recursive: true, force: true }))));

const PLAN_TEXT = '# Billing page\n\nBuild the billing page as written.\n';
const sha = (s) => createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

function freshRepo() {
  const dir = templateRepo('cliplan-repo', { branch: 'main', user: true, files: { 'seed.txt': 'seed\n' } });
  scratch.push(dir);
  mkdirSync(join(dir, 'plans'), { recursive: true });
  writeFileSync(join(dir, 'plans', 'billing.md'), PLAN_TEXT);
  return dir;
}

function scratchDir(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  scratch.push(d);
  return d;
}

const runCli = (args, { cwd, env = {} } = {}) => spawnSync(process.execPath, [CLI, ...args], {
  env: { ...process.env, WORCA_MOCK: '1', ...env },
  encoding: 'utf8',
  ...(cwd ? { cwd } : {}),
});

const pipelineCount = () => getDb().prepare('SELECT COUNT(*) n FROM pipelines').get().n;

test('planFromFlags: --plan relative to the shell, kept inside the project; --plan-run splits at the first colon; both is refused', () => {
  const proj = scratchDir('worca-cc-cliplan-flags-');
  const sub = join(proj, 'docs');
  mkdirSync(sub);
  // Neither flag: no plan.
  assert.deepEqual(planFromFlags({}, { projectDir: proj, cwd: proj }), { plan: null });
  // Relative to the shell's folder, then to the project.
  assert.deepEqual(planFromFlags({ plan: 'plans/a.md' }, { projectDir: proj, cwd: sub }), { plan: { file: 'docs/plans/a.md' } });
  assert.deepEqual(planFromFlags({ plan: '../plans/a.md' }, { projectDir: proj, cwd: sub }), { plan: { file: 'plans/a.md' } });
  assert.deepEqual(planFromFlags({ plan: join(proj, 'plans', 'a.md') }, { projectDir: proj, cwd: tmpdir() }), { plan: { file: 'plans/a.md' } });
  // Outside the project, or the project itself: filePath.
  assert.deepEqual(planFromFlags({ plan: '../outside.md' }, { projectDir: proj, cwd: proj }), { error: E.filePath });
  assert.deepEqual(planFromFlags({ plan: '.' }, { projectDir: proj, cwd: proj }), { error: E.filePath });
  assert.deepEqual(planFromFlags({ plan: join(tmpdir(), 'x.md') }, { projectDir: proj, cwd: proj }), { error: E.filePath });
  // A project named through a link, the plan through its real path: the same project.
  const link = join(scratchDir('worca-cc-cliplan-link-'), 'proj');
  symlinkSync(proj, link);
  assert.deepEqual(planFromFlags({ plan: join(proj, 'plans', 'a.md') }, { projectDir: link, cwd: proj }), { plan: { file: 'plans/a.md' } });
  // --plan-run: the run id, then the path in that run (a colon in the path stays in the path).
  assert.deepEqual(planFromFlags({ planRun: 'ab12cd34:plans/a:b.md' }, { projectDir: proj, cwd: proj }),
    { plan: { artifact: { run: 'ab12cd34', path: 'plans/a:b.md' } } });
  for (const bad of ['ab12cd34', ':plans/a.md', 'ab12cd34:', 'not-a-run:plans/a.md', 'ab12cd34:../a.md']) {
    assert.deepEqual(planFromFlags({ planRun: bad }, { projectDir: proj, cwd: proj }), { error: E.artifactShape }, bad);
  }
  // Both: refused with one sentence.
  assert.deepEqual(planFromFlags({ plan: 'plans/a.md', planRun: 'ab12cd34:plan.md' }, { projectDir: proj, cwd: proj }), { error: PLAN_FLAGS_BOTH });
  assert.equal(PLAN_FLAGS_BOTH, 'Give --plan or --plan-run, not both.');
});

test('a bare run with --plan on Default fails with the workflowPlans text and starts nothing', () => {
  const repo = freshRepo();
  const before = pipelineCount();
  for (const args of [
    ['--project', repo, '--plan', 'plans/billing.md', '--yes'],
    ['--project', repo, '--plan', 'plans/billing.md', '--workflow', 'wf_default', '--prompt', 'and the tests', '--yes'],
    ['--project', repo, '--plan-run', 'ab12cd34:plans/billing.md', '--yes'],
  ]) {
    const r = runCli(args, { cwd: repo });
    assert.equal(r.status, 2, `${args.join(' ')}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /^worca: "[^"]+" writes its own plan, so it cannot take one\. Pick a workflow that takes a plan, or Auto\.$/m);
  }
  // Both flags, a path outside the project, a missing file: one line each, before anything starts.
  const both = runCli(['--project', repo, '--plan', 'plans/billing.md', '--plan-run', 'ab12cd34:x.md', '--workflow', 'auto', '--yes'], { cwd: repo });
  assert.equal(both.status, 2, both.stderr);
  assert.equal(both.stderr.trim(), `worca: ${PLAN_FLAGS_BOTH}`);
  const outside = runCli(['--project', repo, '--plan', '../elsewhere.md', '--workflow', 'auto', '--yes'], { cwd: repo });
  assert.equal(outside.status, 2, outside.stderr);
  assert.equal(outside.stderr.trim(), `worca: ${E.filePath}`);
  const missing = runCli(['--project', repo, '--plan', 'plans/nope.md', '--workflow', 'auto', '--yes'], { cwd: repo });
  assert.equal(missing.status, 2, missing.stderr);
  assert.equal(missing.stderr.trim(), `worca: ${E.fileNotThere('plans/nope.md')}`);
  assert.equal(pipelineCount(), before, 'no pipeline row for a refusal');
});

test('--plan with --workflow auto runs in mock mode; the run\'s plan_ref is from file', () => {
  const repo = freshRepo();
  const tmp = scratchDir('worca-cc-cliplan-tmp-');
  // The shell sits in the plans folder: the path is relative to it.
  const r = runCli(['--project', repo, '--plan', 'billing.md', '--workflow', 'auto', '--mock', '--yes'],
    { cwd: join(repo, 'plans'), env: { TMPDIR: tmp } });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const row = getDb().prepare('SELECT id, title, prompt, plan_ref, status FROM pipelines ORDER BY rowid DESC LIMIT 1').get();
  assert.deepEqual(JSON.parse(row.plan_ref), { from: 'file', path: 'plans/billing.md', name: 'billing.md', bytes: Buffer.byteLength(PLAN_TEXT), sha256: sha(PLAN_TEXT) });
  assert.equal(row.title, 'Billing page', 'with no request beside it the title is the plan\'s (D9)');
  assert.equal(row.prompt, '', 'the plan is not the request');
  assert.equal(row.status, 'done');
  assert.deepEqual(readdirSync(tmp).filter((n) => n.startsWith('worca-plan-')), [], 'the staging folder is removed after the run');
  // With a request beside it, the request is the prompt and the plan's title is still kept (D9: no generated title).
  const withPrompt = runCli(['--project', repo, '--plan', 'plans/billing.md', '--prompt', 'and add the tests', '--workflow', 'auto', '--mock', '--yes'],
    { cwd: repo, env: { TMPDIR: tmp } });
  assert.equal(withPrompt.status, 0, `${withPrompt.stdout}\n${withPrompt.stderr}`);
  const row2 = getDb().prepare('SELECT title, prompt, plan_ref FROM pipelines ORDER BY rowid DESC LIMIT 1').get();
  assert.deepEqual([row2.title, row2.prompt, JSON.parse(row2.plan_ref).sha256], ['Billing page', 'and add the tests', sha(PLAN_TEXT)]);
});

test('--plan with --every is refused; with --at it stages the plan with planForTicket and the ticket fires from the copy', async () => {
  const repo = freshRepo();
  const every = runCli(['--project', repo, '--plan', 'plans/billing.md', '--workflow', 'auto', '--every', 'weekdays 02:00'], { cwd: repo });
  assert.equal(every.status, 2, every.stderr);
  assert.equal(every.stderr.trim(), `worca: ${E.repeat}`);
  assert.equal(listSchedules({ includeEnded: true }).length, 0, 'no schedule written');

  const gone = runCli(['--project', repo, '--plan', 'plans/nope.md', '--workflow', 'auto', '--at', 'tomorrow 02:00', '--extras', 'seed.txt'], { cwd: repo });   // --extras: a stage folder exists when the plan is refused
  assert.equal(gone.status, 2, gone.stderr);
  assert.equal(gone.stderr.trim(), `worca: ${E.fileNotThere('plans/nope.md')}`);
  assert.equal(listTickets().length, 0, 'no ticket for a plan that cannot be read');
  const stageRoot = dirname(scheduleStageDir('x'));
  assert.deepEqual(existsSync(stageRoot) ? readdirSync(stageRoot) : [], [], 'and no stage folder left behind');

  const r = runCli(['--project', repo, '--plan', 'plans/billing.md', '--workflow', 'auto', '--at', 'tomorrow 02:00'], { cwd: repo });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const [listed] = listTickets();
  const t = getTicket(listed.id, { withRequest: true });
  const { request } = t;
  assert.deepEqual(request.plan, { file: 'plans/billing.md' });
  assert.equal(request.workflowId, 'wf_auto');
  const ref = { from: 'file', path: 'plans/billing.md', name: 'billing.md', bytes: Buffer.byteLength(PLAN_TEXT), sha256: sha(PLAN_TEXT) };
  assert.deepEqual(request.internal.planRef, ref);
  assert.equal(request.internal.planPath, join(scheduleStageDir(t.id), 'plan', planCopyName(sha(PLAN_TEXT))), 'the form a server-made ticket has');
  assert.equal(readFileSync(request.internal.planPath, 'utf8'), PLAN_TEXT);
  assert.deepEqual(request.internal.extrasPaths, []);
  assert.equal(t.title, 'Billing page');

  // The project's file changes after queuing: the fired ticket reads only its copy.
  writeFileSync(join(repo, 'plans', 'billing.md'), '# Something else\n');
  const fired = await planAtStart(request, { internal: { ticket: t }, stored: request.internal, runId: t.id,
    target: { noProject: false, projectDir: repo, projectKey: null, workspaceId: null }, workflow: { auto: true, name: 'Auto' } });
  assert.deepEqual(fired.plan.ref, ref);
  assert.equal(fired.plan.title, 'Billing page');
  assert.deepEqual(fired.plan.extras, [request.internal.planPath]);
});

// Moved from test/cli-shape-plan.test.mjs (plan 08, 08-5, G5): a CLI run cannot answer a `plan` ask, so it pauses (C9).
test('the CLI question handler pauses on a `plan` ask, ahead of the auto/no-readline early return', () => {
  const src = readFileSync(CLI, 'utf8');
  const start = src.indexOf("orch.on('question'");
  assert.ok(start > 0, 'question handler found');
  const handler = src.slice(start, src.indexOf('answering = true;', start));
  const arm = handler.indexOf("kind === 'plan'");
  const early = handler.indexOf('if (flags.auto || !rl) return;');
  assert.ok(arm > 0 && early > 0 && arm < early, 'plan arm precedes the early return');
  const armBody = handler.slice(arm, early);
  assert.match(armBody, /orch\.pause\(\)/);
  assert.doesNotMatch(armBody, /orch\.stop\(\)|orch\.answer\(/);
});
