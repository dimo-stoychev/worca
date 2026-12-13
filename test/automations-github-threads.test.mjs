import { test } from 'node:test';
import assert from 'node:assert/strict';
import { githubThreadOps, reviewCommentOf } from '../src/core/automation-github.mjs';

const raw = (o = {}) => ({
  id: 11, pull_request_url: 'https://api.github.com/repos/o/r/pulls/7', in_reply_to_id: undefined, path: 'a.js', line: null, original_line: 4,
  body: 'hi', user: { login: 'u', type: 'User' }, author_association: 'MEMBER', performed_via_github_app: null,
  pull_request_review_id: 99, created_at: 'c', updated_at: 'u', ...o,
});

function fake(answer) {
  const calls = [];
  const ghApi = async (req) => { calls.push(req); return answer(req); };
  return { ghApi, calls };
}

test('reviewComments reads pulls/comments since the cursor and maps threadId, number, reviewId and line', async () => {
  const { ghApi, calls } = fake(() => ({ ok: true, json: [raw(), raw({ id: 12, in_reply_to_id: 11, line: 5 })] }));
  const r = await githubThreadOps(ghApi).reviewComments({ repo: 'o/r', since: '2026-01-01T00:00:00Z' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, 'repos/o/r/pulls/comments?sort=updated&direction=asc&since=2026-01-01T00%3A00%3A00Z&per_page=100');
  assert.equal(r.ok, true);
  assert.deepEqual(r.items[0], {
    id: 11, number: 7, threadId: '11', inReplyTo: null, path: 'a.js', line: 4, body: 'hi', user: { login: 'u', type: 'User' },
    author_association: 'MEMBER', performed_via_github_app: null, reviewId: 99, created_at: 'c', updated_at: 'u',
  });
  assert.equal(r.items[1].threadId, '11');
  assert.equal(r.items[1].inReplyTo, 11);
  assert.equal(r.items[1].line, 5);
  assert.equal(reviewCommentOf(raw()).number, 7);
});

test('reviewComments reports a failed call as it came', async () => {
  const { ghApi } = fake(() => ({ ok: false, status: 500 }));
  assert.deepEqual(await githubThreadOps(ghApi).reviewComments({ repo: 'o/r', since: 's' }), { ok: false, status: 500 });
});

test('reviewThread keeps the root and its replies, oldest first; a 404 is reported', async () => {
  const { ghApi, calls } = fake((req) => {
    if (req.path === 'repos/o/r/pulls/comments/11') return { ok: true, json: raw() };
    return { ok: true, json: [raw({ id: 13, in_reply_to_id: 11 }), raw({ id: 14, in_reply_to_id: 50 }), raw({ id: 12, in_reply_to_id: 11 })] };
  });
  const r = await githubThreadOps(ghApi).reviewThread({ repo: 'o/r', number: 7, threadId: '11' });
  assert.equal(r.ok, true);
  assert.equal(calls[1].path.startsWith('repos/o/r/pulls/7/comments'), true);
  assert.deepEqual(r.thread.comments.map((c) => c.id), [11, 12, 13]);
  assert.equal(r.thread.id, '11');
  assert.equal(r.thread.number, 7);
  assert.equal(r.thread.path, 'a.js');
  assert.equal(r.thread.line, 4);

  const gone = fake(() => ({ ok: false, status: 404 }));
  assert.deepEqual(await githubThreadOps(gone.ghApi).reviewThread({ repo: 'o/r', number: 7, threadId: '11' }), { ok: false, status: 404 });
});

test('replyInThread posts to pulls/{n}/comments/{id}/replies with role write', async () => {
  const { ghApi, calls } = fake(() => ({ ok: true, json: { id: 77 } }));
  const r = await githubThreadOps(ghApi).replyInThread({ repo: 'o/r', number: 7, threadId: '11', body: 'done' });
  assert.equal(r.json.id, 77);
  assert.deepEqual(calls[0], { role: 'write', repo: 'o/r', method: 'POST', path: 'repos/o/r/pulls/7/comments/11/replies', body: { body: 'done' } });
});

test('setThreadState finds the thread by its first comment and resolves it; an already resolved one is ok; an unknown one errors', async () => {
  const nodes = [
    { id: 'T1', isResolved: false, comments: { nodes: [{ databaseId: 5 }] } },
    { id: 'T2', isResolved: false, comments: { nodes: [{ databaseId: 11 }] } },
    { id: 'T3', isResolved: true, comments: { nodes: [{ databaseId: 20 }] } },
  ];
  const { ghApi, calls } = fake((req) => (/resolveReviewThread/.test(req.body.query)
    ? { ok: true, json: { data: { resolveReviewThread: { thread: { id: 'T2' } } } } }
    : { ok: true, json: { data: { repository: { pullRequest: { reviewThreads: { nodes } } } } } }));
  const ops = githubThreadOps(ghApi);
  assert.deepEqual(await ops.setThreadState({ repo: 'o/r', number: 7, threadId: '11', state: 'fixed' }), { ok: true });
  assert.equal(calls[0].role, 'read');
  assert.equal(calls[0].path, 'graphql');
  assert.deepEqual(calls[0].body.variables, { owner: 'o', name: 'r', number: 7 });
  assert.equal(calls[1].role, 'write');
  assert.match(calls[1].body.query, /resolveReviewThread/);
  assert.deepEqual(calls[1].body.variables, { threadId: 'T2' });

  const before = calls.length;
  assert.deepEqual(await ops.setThreadState({ repo: 'o/r', number: 7, threadId: '20', state: 'withdrawn' }), { ok: true, already: true });
  assert.equal(calls.length, before + 1);
  assert.deepEqual(await ops.setThreadState({ repo: 'o/r', number: 7, threadId: '999', state: 'fixed' }), { ok: false, error: 'thread not found' });
});

test('setThreadState passes a failed GraphQL read or write on', async () => {
  const bad = fake(() => ({ ok: false, status: 502 }));
  assert.equal((await githubThreadOps(bad.ghApi).setThreadState({ repo: 'o/r', number: 7, threadId: '1', state: 'fixed' })).ok, false);
  const errs = fake(() => ({ ok: true, json: { errors: [{ message: 'x' }] } }));
  assert.equal((await githubThreadOps(errs.ghApi).setThreadState({ repo: 'o/r', number: 7, threadId: '1', state: 'fixed' })).ok, false);
});
