// test/pr-review-docs.test.mjs — the prReview flag's registry entry and its docs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { flagByKey } from '../src/shared/flags/registry.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('flag: prReview is registered once, experimental, default off, owned by the organisation handle', () => {
  const f = flagByKey('prReview');
  assert.equal(f.stage, 'experimental');
  assert.equal(f.default, false);
  assert.equal(f.owner, 'worca-org');
  assert.equal(f.docs, 'docs/feature-flags.md');
});

test('docs: the feature page exists and is in the docs index', () => {
  assert.ok(existsSync(new URL('../docs/pr-review.md', import.meta.url)));
  assert.ok(read('docs/README.md').includes('](pr-review.md)'));
});

test('docs: feature-flags.md has the prReview row linking the feature page', () => {
  const row = read('docs/feature-flags.md').split('\n').find((l) => l.startsWith('| `prReview` |'));
  assert.ok(row && row.includes('(pr-review.md)'));
});

test("docs: no person's name or home path in the feature page", () => {
  const page = read('docs/pr-review.md');
  assert.doesNotMatch(page, /\/Users\/|\/home\//);
  assert.doesNotMatch(page, /@[A-Za-z0-9-]+/);
});

test('docs: the read scope is documented: the set to run a review with, in the feature page, the plugin README, the guardrails page and the proof', () => {
  const page = read('docs/pr-review.md');
  assert.ok(page.includes('--guardrails confined'));
  assert.ok(page.includes('confineReads'));
  assert.ok(page.includes('guardrailsId'));
  assert.ok(read('plugins/pr-review/README.md').includes('--guardrails confined'));
  const guardrails = read('docs/guardrails.md');
  assert.ok(guardrails.includes('confineReads') && guardrails.includes('**Confined**'));
  assert.ok(read('docs/cli.md').includes('confined'));
  const proof = read('docs/pr-review-proof.md');
  assert.ok(proof.includes('tools/read-scope-probe.mjs') && proof.includes('Point 8.3'));
  assert.doesNotMatch(proof, /\/Users\/|\/home\//);
});

test('docs: the settings-free mode is documented with its flag and its limits', () => {
  const page = read('docs/pr-review.md');
  assert.ok(page.includes('--no-checkout-settings'));
  assert.ok(page.includes('noCheckoutSettings'));
  assert.ok(page.includes('pr-review-proof.md'));
  assert.ok(read('docs/cli.md').includes('--no-checkout-settings'));
  const row = read('docs/feature-flags.md').split('\n').find((l) => l.startsWith('| `prReview` |'));
  assert.ok(row && row.includes('checkout'));
});

test('docs: request changes and the verdict fields are documented with their flag', () => {
  const page = read('docs/pr-review.md');
  for (const s of ['request_changes', 'score', 'Waiting for author', 'prReview']) assert.ok(page.includes(s), s);
  const auto = read('docs/git-automations.md');
  assert.ok(!auto.includes('never requests changes'));
  assert.ok(auto.includes('request_changes') || auto.includes('requests changes only'));
  const row = read('docs/feature-flags.md').split('\n').find((l) => l.startsWith('| `prReview` |'));
  assert.ok(row && row.includes('request_changes'));
});

test('docs: worca pr post is documented with its flag, options and exit codes', () => {
  const cli = read('docs/cli.md');
  for (const s of ['worca pr post', '--verdict', '--dry-run', 'prReview']) assert.ok(cli.includes(s), s);
  const exitCodes = cli.slice(cli.indexOf('## Exit codes'));
  assert.ok(exitCodes.includes('worca pr post'));
  const page = read('docs/pr-review.md');
  assert.ok(page.includes('worca pr post') && page.includes('--dry-run'));
  const row = read('docs/feature-flags.md').split('\n').find((l) => l.startsWith('| `prReview` |'));
  assert.ok(row && row.includes('worca pr post'));
});

test('docs: the plugin, its gate and the criteria files are documented', () => {
  const page = read('docs/pr-review.md');
  for (const s of ['wfp_pr-review_default', 'prReviewGate', '.worca/pr-review', 'gate.json', 'areas.json', 'tripwires.json']) {
    assert.ok(page.includes(s), s);
  }
  assert.ok(read('docs/plugins.md').includes('pr-review'));
});

test('docs: answers to the review are documented', () => {
  const page = read('docs/pr-review.md');
  for (const s of ['wfp_pr-review_reply', 'replyWorkflowId', 'reply.md', 'closeThreads']) assert.ok(page.includes(s), s);
  const auto = read('docs/git-automations.md');
  for (const s of ['pull_request_review_comment', 'replyWorkflowId']) assert.ok(auto.includes(s), s);
  assert.ok(read('plugins/pr-review/README.md').includes('prReviewReply'));
});

test('docs: CI review is documented', () => {
  const page = read('docs/pr-review.md');
  for (const s of ['Reviewing in CI (GitHub Actions)', 'PR_REVIEW_IMAGE', 'PR_REVIEW_PLUGIN_REF', 'PR_REVIEW_ANTHROPIC_API_KEY', 'spend limit', 'neutral', 'pull_request_target']) assert.ok(page.includes(s), s);
  assert.ok(read('CONTRIBUTING.md').includes('| `pr-review.yml` |'));
  assert.ok(read('docs/git-automations.md').includes('pr-review.md#reviewing-in-ci-github-actions'));
  assert.doesNotMatch(read('plugins/pr-review/README.md'), /@[A-Za-z0-9-]+/);
});

test('docs: browser evidence is documented', () => {
  const page = read('docs/pr-review.md');
  for (const s of ['Browser evidence (CI)', 'evidence.json', 'PR_REVIEW_CHECKS_OUT', 'PR_REVIEW_BASE_URL', 'CHROME_BIN', 'pr-review-evidence', 'untrusted', 'PR_REVIEW_CRITERIA_DIR']) {
    assert.ok(page.includes(s), s);
  }
  const readme = read('plugins/pr-review/README.md');
  assert.ok(readme.includes('ci/evidence/') && readme.includes('#browser-evidence-ci'));
});

test('docs: the reviewers and the challenge are documented', () => {
  const page = read('docs/pr-review.md');
  for (const s of ['prReviewSecurity', 'prReviewCore', 'prReviewTests', 'prReviewDesign', 'prReviewChallenge',
    'promptHints', 'extraInputs', "never run the PR's code", 'dropped']) {
    assert.ok(page.includes(s), s);
  }
  assert.ok(read('plugins/pr-review/README.md').includes('prReviewChallenge'));
});

test('docs: assemble, the score and the template are documented', () => {
  const page = read('docs/pr-review.md');
  for (const s of ['prReviewAssemble', 'score.json', 'comment.md', 'requestChanges', 'minSeverity', '{{areas}}', 'Use as template', 'pr-issues-cycle', 'pr-review:issue']) {
    assert.ok(page.includes(s), s);
  }
  assert.doesNotMatch(page, /is not part of the plugin yet/);
  assert.ok(read('plugins/pr-review/README.md').includes('prReviewAssemble'));
});

test('docs: the measurement harness is documented', () => {
  const page = read('docs/pr-review.md');
  for (const s of ['Measuring before release', 'measure.mjs', '--dry-run', 'bar.json', 'judgements.json', 'real-prs.json', 'maxCostPerReviewUsd', '--from']) {
    assert.ok(page.includes(s), s);
  }
  const readme = read('plugins/pr-review/README.md');
  assert.ok(readme.includes('measure/') && readme.includes('#measuring-before-release'));
});
