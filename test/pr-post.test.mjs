// test/pr-post.test.mjs — the verdict file, the PR address and the review host of `worca pr post`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { writeReview } from '../src/core/artifacts.mjs';
import { buildReview } from '../src/core/automations.mjs';
import { MAX_VERDICT_BYTES, parseVerdictText, parsePrTarget, reviewHostFor, runVerdicts } from '../src/core/pr-post.mjs';

useTempHome(after);
const dirs = [];
after(async () => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

const issue = { severity: 'major', title: 'T', detail: 'D', location: 'a.js:1' };

test('parseVerdictText: a valid verdict keeps issues, summary, verdict and score', () => {
  const r = parseVerdictText(JSON.stringify({ issues: [issue], summary: 'S', verdict: 'request_changes', score: 40 }));
  assert.equal(r.ok, true);
  assert.equal(r.reviews.length, 1);
  assert.equal(r.reviews[0].cycle, 1);
  assert.deepEqual(r.reviews[0].issues, [issue]);
  assert.equal(r.reviews[0].summary, 'S');
  assert.equal(r.reviews[0].verdict, 'request_changes');
  assert.equal(r.reviews[0].score, 40);
});

test('parseVerdictText: refuses what is not a verdict', () => {
  const err = (text) => { const r = parseVerdictText(text); assert.equal(r.ok, false); return r.error; };
  assert.equal(err(JSON.stringify({ summary: 'x'.repeat(MAX_VERDICT_BYTES + 1) })), 'the verdict file is larger than 1 MiB');
  assert.equal(err('['), 'the verdict file is not valid JSON');
  assert.equal(err('[]'), 'the verdict must be a JSON object');
  assert.equal(err('null'), 'the verdict must be a JSON object');
  assert.equal(err('5'), 'the verdict must be a JSON object');
  assert.equal(err('{"issues":{}}'), '"issues" must be a list');
  assert.equal(err(JSON.stringify({ issues: Array.from({ length: 201 }, () => issue) })), 'the verdict lists more than 200 issues');
  assert.equal(err('{"issues":[1]}'), 'issue 1 is not an object');
  assert.equal(err(JSON.stringify({ issues: [issue, issue, 'x'] })), 'issue 3 is not an object');
  assert.equal(err(JSON.stringify({ issues: [issue, issue, { title: 5 }] })), 'issue 3: "title" must be text');
  assert.equal(err('{"summary":[]}'), '"summary" must be text');
  assert.equal(err(JSON.stringify({ issues: [issue, issue, { detail: 'x'.repeat(8001) }] })), 'issue 3: "detail" is longer than 8000 characters');
  assert.equal(err(JSON.stringify({ summary: 'x'.repeat(20001) })), '"summary" is longer than 20000 characters');
});

test('parseVerdictText: an empty object is valid and reads "No findings."', () => {
  const r = parseVerdictText('{}');
  assert.equal(r.ok, true);
  assert.match(buildReview(r.reviews).body, /No findings\./);
});

test('parseVerdictText: control characters are removed, newlines kept', () => {
  const r = parseVerdictText(JSON.stringify({ summary: 'a\u0007b\nc\td' }));
  assert.equal(r.reviews[0].summary, 'ab\nc\td');
});

test('parseVerdictText: an approval word is not a verdict', () => {
  const r = parseVerdictText(JSON.stringify({ issues: [issue], verdict: 'approve' }));
  assert.equal('verdict' in r.reviews[0], false);
  assert.equal(buildReview(r.reviews, { verdictFields: true }).event, 'COMMENT');
});

test('parsePrTarget: GitHub and Azure DevOps pull request URLs', () => {
  const g = parsePrTarget('https://github.com/o/r/pull/7');
  assert.equal(g.ok, true);
  assert.equal(g.repo, 'o/r');
  assert.equal(g.number, 7);
  assert.equal(g.url, 'https://github.com/o/r/pull/7');
  const a = parsePrTarget('https://dev.azure.com/org/proj/_git/repo/pullrequest/12');
  assert.equal(a.ok, true);
  assert.equal(a.repo, 'dev.azure.com/org/proj/repo');
  assert.equal(a.number, 12);
  assert.equal(a.url, 'https://dev.azure.com/org/proj/_git/repo/pullrequest/12');
  for (const bad of ['https://github.com/o/r/issues/7', 'o/r#7', '']) {
    assert.deepEqual(parsePrTarget(bad), { ok: false, error: '--pr must be a GitHub or Azure DevOps pull request URL' });
  }
});

test('reviewHostFor: GitHub gets githubReviewOps, Azure DevOps the Azure host', async () => {
  const calls = [];
  const ghApi = async (req) => { calls.push(req); return { ok: true, json: {} }; };
  const gh = reviewHostFor('o/r', { ghApi });
  await gh.review({ repo: 'o/r', number: 7, commitId: 'abc', review: { event: 'COMMENT', body: 'b', comments: [] } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, 'repos/o/r/pulls/7/reviews');
  const azureHost = { marker: 1 };
  assert.equal(reviewHostFor('dev.azure.com/org/proj/repo', { ghApi, azureHost }), azureHost);
  assert.equal(typeof reviewHostFor('dev.azure.com/org/proj/repo', { ghApi }).review, 'function');
});

test('runVerdicts: only the implementation review verdicts of the run', async () => {
  const d = tmpDir('worca-cc-prpost-'); dirs.push(d);
  const { id } = await seedPipeline(d);
  await writeReview(id, 'impl', 1, { issues: [issue], summary: 'impl' });
  await writeReview(id, 'plan', 1, { issues: [], summary: 'plan' });
  const out = runVerdicts(id);
  assert.equal(out.length, 1);
  assert.equal(out[0].summary, 'impl');
});
