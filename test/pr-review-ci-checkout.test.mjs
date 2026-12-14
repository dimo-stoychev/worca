// test/pr-review-ci-checkout.test.mjs — the Review job's checkout, walked for real: a throwaway repository in the
// state actions/checkout leaves for a pull request head (HEAD detached at the SHA, no local branch), the workflow's
// own "Put the PR head on a branch" step, then the review run in mock mode. The gate must see the pull request's diff.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { useTempHome } from './helpers/temp-home.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { makeRepo } from './fixtures/pr-review-measure/make-repo.mjs';
import { main as writeTask } from '../plugins/pr-review/ci/review-task.mjs';
import { pipelineDirOf, outcomeOfRun } from '../plugins/pr-review/ci/outcome.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const home = useTempHome(after, 'worca-cc-ci-checkout-');
const wf = YAML.parse(readFileSync(join(ROOT, '.github/workflows/pr-review.yml'), 'utf8'));
const branchStep = wf.jobs.review.steps.find((s) => s.name === 'Put the PR head on a branch');
const git = (cwd, ...args) => execFileSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8' }).trim();

// What actions/checkout does for `ref: <sha>` with `fetch-depth: 0`: init, add origin, fetch every branch as a
// remote-tracking ref, check the SHA out detached. No local branch and no origin/HEAD exist afterwards.
function ciCheckout(origin, sha) {
  const workspace = tmpDir('worca-cc-ci-checkout-ws-');
  const pr = join(workspace, 'pr');
  mkdirSync(pr);
  git(pr, 'init', '-q');
  git(pr, 'remote', 'add', 'origin', origin);
  git(pr, 'fetch', '-q', '--no-tags', 'origin', '+refs/heads/*:refs/remotes/origin/*');
  git(pr, 'checkout', '-q', '--force', sha);
  return { workspace, pr };
}

test('workflow: the Review job puts the PR head on a branch right after its checkout, by refs only', () => {
  const steps = wf.jobs.review.steps;
  const co = steps.findIndex((s) => /actions\/checkout/.test(s.uses || '') && s.with.path === 'pr');
  assert.equal(steps.indexOf(branchStep), co + 1);
  assert.equal(branchStep.env, undefined);
  assert.doesNotMatch(branchStep.run, /\$\{\{/);
  const cmds = branchStep.run.trim().split('\n').map((l) => l.trim());
  assert.equal(cmds.length, 3);
  for (const c of cmds.slice(1)) assert.match(c, /^git -C pr (update-ref|symbolic-ref) /, c);
  assert.equal(wf.jobs.evidence.steps.some((s) => /symbolic-ref/.test(String(s.run || ''))), false);
});

test('walk: from the state the CI checkout leaves, the gate sees the pull request\'s diff', { timeout: 300000 }, async () => {
  const { linkPlugin } = await import('../src/core/plugin-store.mjs');
  const { importPluginWorkflows } = await import('../src/core/plugin-workflows.mjs');
  await linkPlugin('pr-review', join(ROOT, 'plugins', 'pr-review'));
  await importPluginWorkflows('pr-review', join(ROOT, 'plugins', 'pr-review'));

  const { repo: origin, head } = makeRepo(tmpDir('worca-cc-ci-checkout-origin-'));
  git(origin, 'checkout', '-q', 'main');   // the default branch is what a clone of origin starts on
  const { workspace, pr } = ciCheckout(origin, head);
  assert.equal(git(pr, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD', 'detached, as in CI');
  assert.equal(git(pr, 'for-each-ref', 'refs/heads'), '');

  if (!process.env.PR_REVIEW_TEST_SKIP_BRANCH_STEP) {
    const step = spawnSync('sh', ['-e', '-c', branchStep.run], { cwd: workspace, encoding: 'utf8', env: { ...process.env, HEAD_SHA: head } });
    assert.equal(step.status, 0, step.stderr);
    assert.equal(git(pr, 'rev-parse', '--abbrev-ref', 'HEAD'), 'pr-review-head');
    assert.equal(git(pr, 'status', '--porcelain'), '', 'no file of the checkout changed');
  }
  assert.equal(git(pr, 'rev-parse', 'HEAD'), head);
  // A wrong SHA stops the step before any ref is written.
  assert.notEqual(spawnSync('sh', ['-e', '-c', branchStep.run], { cwd: workspace, env: { ...process.env, HEAD_SHA: '0'.repeat(40) } }).status, 0);

  const event = join(workspace, 'event.json');
  const task = join(workspace, 'task.md');
  writeFileSync(event, JSON.stringify({ pull_request: { number: 1, title: 'List a folder', body: '', draft: false, base: { ref: 'main' }, head: { sha: head } } }));
  assert.equal(await writeTask(['--worca-app', ROOT, '--event', event, '--out', task]), 0);

  // The unfavourable machine: git names a default branch (a system or image setting), so a run in a detached checkout
  // would start from that name and not from the head.
  const env = { ...process.env, HOME: home, WORCA_HOME: home, WORCA_MOCK: '1', WORCA_FLAGS: 'prReview', NO_COLOR: '1',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.defaultBranch', GIT_CONFIG_VALUE_0: 'main' };
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN']) delete env[k];
  const run = spawnSync(process.execPath, ['src/cli/worca-cc.mjs', '--project', pr, '--file', task, '--workflow', 'wfp_pr-review_default',
    '--no-human', '--yes', '--no-checkout-settings', '--guardrails', 'confined'], { cwd: ROOT, encoding: 'utf8', env });
  const dir = pipelineDirOf(run.stdout);
  assert.ok(dir, `${run.stdout}\n${run.stderr}`);
  const scan = JSON.parse(readFileSync(join(dir, 'pr-scan-cycle1.json'), 'utf8'));
  assert.deepEqual([scan.base, scan.head, scan.skip], ['origin/main', head, null], JSON.stringify(scan.skip));
  assert.equal(scan.files, 2);
  assert.match(readFileSync(join(dir, 'pr-diff-cycle1.md'), 'utf8'), /listFolder/);
  assert.equal(run.status, 0, run.stderr);
  // An empty-diff skip would have left no review: the Post job reports that as "none", never as a review.
  assert.equal(outcomeOfRun({ exitCode: 0, pipelineDir: dir, verdicts: [] }).outcome, 'none');
});
