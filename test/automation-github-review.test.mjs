import test from 'node:test';
import assert from 'node:assert/strict';
import { githubReviewOps, githubReviewRequest } from '../src/core/automation-github.mjs';

test('githubReviewRequest: COMMENT stays a comment, exactly today\'s body', () => {
  const review = { event: 'COMMENT', body: 'b', comments: [] };
  assert.deepEqual(githubReviewRequest({ commitId: 'abc', review }), { commit_id: 'abc', event: 'COMMENT', body: 'b', comments: [] });
  assert.equal('commit_id' in githubReviewRequest({ review }), false);
});

test('githubReviewRequest: REQUEST_CHANGES is sent as is', () => {
  const out = githubReviewRequest({ commitId: 'abc', review: { event: 'REQUEST_CHANGES', body: 'b', comments: [], score: 40 } });
  assert.equal(out.event, 'REQUEST_CHANGES');
  assert.equal('score' in out, false);
});

test('githubReviewRequest: never an approval', () => {
  for (const event of ['APPROVE', 'approve', undefined, 'DISMISS']) {
    assert.equal(githubReviewRequest({ review: { event, body: 'b', comments: [] } }).event, 'COMMENT');
  }
});

test('githubReviewOps.review posts one review with the write role', async () => {
  const calls = [];
  const ops = githubReviewOps(async (a) => { calls.push(a); return { ok: true }; });
  const review = { event: 'REQUEST_CHANGES', body: 'b', comments: [] };
  await ops.review({ repo: 'o/r', number: '7', commitId: 'abc', review });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].role, 'write');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].path, 'repos/o/r/pulls/7/reviews');
  assert.deepEqual(calls[0].body, githubReviewRequest({ commitId: 'abc', review }));
});

test('githubReviewOps.prFiles lists file names, and hands a failure back as is', async () => {
  const ok = githubReviewOps(async () => ({ ok: true, json: [{ filename: 'a.js' }] }));
  assert.deepEqual(await ok.prFiles({ repo: 'o/r', number: 7 }), { ok: true, files: ['a.js'] });
  const bad = { ok: false, status: 404 };
  assert.equal(await githubReviewOps(async () => bad).prFiles({ repo: 'o/r', number: 7 }), bad);
});
