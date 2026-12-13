// test/pr-review-ci-workflow.test.mjs — contract of .github/workflows/pr-review.yml: the trigger, who may
// run it, which job holds which secret and token, and the pins its guard enforces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import YAML from 'yaml';

const wf = YAML.parse(readFileSync('.github/workflows/pr-review.yml', 'utf8'));
const review = wf.jobs.review;
const post = wf.jobs.post;
const run = (s) => String(s.run || '');
const stepNamed = (job, re) => job.steps.find((s) => re.test(s.name || ''));
const reviewStep = () => stepNamed(review, /^Review\b/);
const guardOf = (job) => job.steps.find((s) => /PR_REVIEW_IMAGE/.test(run(s)) && /sha256/.test(run(s)));

test('workflow: starts on pull_request_target (opened, ready_for_review, labeled) only', () => {
  assert.deepEqual(Object.keys(wf.on), ['pull_request_target']);
  for (const k of ['pull_request', 'push', 'synchronize', 'merge_group']) assert.ok(!(k in wf.on), k);
  assert.deepEqual(wf.on.pull_request_target.types, ['opened', 'ready_for_review', 'labeled']);
});

test('workflow: inert without the image variable, skips drafts and other labels', () => {
  for (const job of [review, post]) {
    assert.match(job.if, /vars\.PR_REVIEW_IMAGE != ''/);
    assert.match(job.if, /pull_request\.draft == false/);
    assert.match(job.if, /github\.event\.action != 'labeled' \|\| github\.event\.label\.name == \(vars\.PR_REVIEW_LABEL \|\| 'worca-review'\)/);
  }
});

test('workflow: a newer trigger cancels the older review; other events never do', () => {
  assert.equal(wf.concurrency['cancel-in-progress'], true);
  assert.match(wf.concurrency.group, /github\.event\.pull_request\.number/);
  assert.match(wf.concurrency.group, /&& 'review' \|\| github\.run_id/);
});

test('workflow: top-level permissions are empty; Review reads, Post writes pull requests and checks only', () => {
  assert.deepEqual(wf.permissions, {});
  assert.deepEqual(review.permissions, { contents: 'read' });
  assert.deepEqual(post.permissions, { contents: 'read', 'pull-requests': 'write', checks: 'write' });
});

test('workflow: Review is same-repository only', () => {
  assert.match(review.if, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
});

test('workflow: the model key reaches only the Review job\'s review step, and the write token only Post', () => {
  const all = [...review.steps, ...post.steps].map((s) => ({ s, text: JSON.stringify(s) }));
  const withKey = all.filter((x) => x.text.includes('secrets.PR_REVIEW_ANTHROPIC_API_KEY'));
  assert.equal(withKey.length, 1);
  assert.equal(withKey[0].s, reviewStep());
  for (const s of review.steps) assert.doesNotMatch(JSON.stringify(s), /github\.token|GITHUB_TOKEN/);
  assert.doesNotMatch(JSON.stringify(review.env || {}), /github\.token|secrets\./);
  for (const s of post.steps) assert.doesNotMatch(JSON.stringify(s), /secrets\./);
});

test('workflow: Post never checks out the PR', () => {
  for (const s of post.steps.filter((x) => /actions\/checkout/.test(x.uses || ''))) {
    assert.doesNotMatch(s.with.ref || '', /head\.sha|head\.ref/);
    assert.match(s.with.ref, /vars\.PR_REVIEW_PLUGIN_REF/);
  }
});

test('workflow: the PR checkout keeps no credentials and fetches the base', () => {
  const co = review.steps.find((s) => /actions\/checkout/.test(s.uses || '') && s.with.path === 'pr');
  assert.equal(co.with['persist-credentials'], false);
  assert.equal(co.with['fetch-depth'], 0);
  assert.match(co.with.ref, /github\.event\.pull_request\.head\.sha/);
});

test('workflow: pins are guarded: image by digest, plugin by full SHA', () => {
  const digest = 'a'.repeat(64);
  for (const job of [review, post]) {
    const text = run(guardOf(job));
    const pick = (label) => {
      const m = text.match(new RegExp(`${label}[^\\n]*?'(\\^[^']+\\$)'`)) || text.match(new RegExp(`'(\\^[^']*${label === 'IMAGE' ? 'ghcr' : '0-9a-f\\]\\{40'}[^']*\\$)'`));
      return m && new RegExp(m[1]);
    };
    const image = pick('IMAGE');
    const ref = pick('REF');
    assert.ok(image.test(`ghcr.io/worca-org/worca@sha256:${digest}`));
    assert.ok(!image.test('ghcr.io/worca-org/worca:1.23.0'));
    assert.ok(ref.test('a'.repeat(40)));
    assert.ok(!ref.test('dev'));
    assert.ok(!ref.test('abc1234'));
    assert.ok(!ref.test(''));
  }
  assert.equal(post.env.PR_REVIEW_PLUGIN_REF, '${{ vars.PR_REVIEW_PLUGIN_REF }}');
});

test('workflow: the review is headless, settings-free, flagged and behind the egress proxy', () => {
  const s = reviewStep();
  assert.match(run(s), /--no-human --yes --no-checkout-settings/);
  assert.match(run(s), /--workflow "\$PR_REVIEW_WORKFLOW"/);
  assert.equal(s.env.WORCA_FLAGS, 'prReview');
  assert.equal(s.env.WORCA_EGRESS_MODE, 'allow');
  assert.ok(s.env.WORCA_EGRESS_ALLOW);
  assert.match(run(stepNamed(review, /^Install/)), /config set pipeline-cost-limit/);
});

test('workflow: no expression is expanded inside a run script', () => {
  for (const job of [review, post]) {
    for (const s of job.steps) assert.doesNotMatch(run(s), /\$\{\{/, s.name);
  }
});

test('workflow: the evidence hook exists', () => {
  assert.match(run(reviewStep()), /pr-review-evidence:\/work\/evidence:ro/);
});

test('workflow: a broken Post publishes a neutral check', () => {
  const s = post.steps.find((x) => x.if === 'failure()');
  assert.match(run(s), /conclusion=neutral/);
  assert.match(run(s), /name='PR review'/);
});

