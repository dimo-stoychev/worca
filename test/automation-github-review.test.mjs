import test from 'node:test';
import assert from 'node:assert/strict';
import { githubReviewRequest } from '../src/core/automation-github.mjs';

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
