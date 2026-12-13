// test/ui-answer-path.test.mjs — Known bug 7: a cycle gate can be approved from the chat's run question card (chat flow
// plan C18: a run's question is its own card), the run page and the group page; each click sends exactly one answer POST. (The Shaper's plan gate left in plan 08, slice 08-6: a plan ask
// is now only the attached-requirements agreement, test/ui-ask-renderers.test.mjs.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, helloRun } from './helpers/run-page-boot.mjs';
import { buildRunQuestionCard } from '../ui/public/chat/run-question-card.mjs';
import { checkRows } from './helpers/rows.mjs';

const GATE_Q = { id: 'gate-n_review-2', kind: 'gate', nodeId: 'n_review', wireId: 'w1', deliveryNo: 2, issues: [{ severity: 'major', title: 'Missing test', detail: 'x' }] };
const GROUPS = { groups: [{ id: 'g_1', kind: 'user', title: 'Run tags', projectKey: null,
  members: [{ position: 1, title: 'Slice 1', pipelineId: 'p1', ticketId: null, status: 'running', pr: null, ticket: null, adhoc: false, after: null }], cost: { usd: 0, byPipeline: {} } }] };
const json = (b) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } }));

function recorder() {
  const posts = [];
  const fetchHandler = (url, opts = {}) => {
    if (url.startsWith('/api/run-groups')) return json(GROUPS);
    if (opts.method === 'POST' && (url === '/api/answer' || /^\/api\/runs\/[^/]+\/answer$/.test(url))) {
      posts.push({ url, body: JSON.parse(opts.body || '{}') });
      return json({ ok: true });
    }
    return null;
  };
  return { posts, fetchHandler };
}

async function host(kind, question) {
  const rec = recorder();
  const ctx = await bootApp({ fetchHandler: rec.fetchHandler });
  helloRun(ctx, { runId: 'r1', pipelineId: 'p1' });
  ctx.dispatch({ type: 'question', runId: 'r1', ...question });
  await ctx.settle();
  let root = null;
  if (kind === 'run page') { ctx.go('running/r1'); await ctx.settle(4); root = ctx.window.document.querySelector('#run-detail'); }
  if (kind === 'group page') { ctx.go('group/g_1'); await ctx.settle(6); root = ctx.window.document.querySelector('#group-detail .gpage'); }
  if (kind === 'chat card') {
    const doc = ctx.window.document;
    const block = { kind: 'card', id: 'card_0000000e', state: 'proposed', card: { type: 'run-question', run: 'p1', runId: 'r1', questionId: question.id,
      step: '', questionKind: question.kind, summary: 'Gate' } };
    const card = buildRunQuestionCard(block, { doc, win: ctx.window, runStore: ctx.window.__np.askRunStore, announce: () => {} },
      ctx.window.__np.chatRunControls);
    doc.body.appendChild(card.el);
    await ctx.settle();
    root = card.el;
  }
  return { ctx, root, posts: rec.posts };
}

test('Known bug 7: the cycle gate is approvable from every host', async () => {
  const rows = [];
  for (const kind of ['chat card', 'run page', 'group page']) {
    rows.push({ name: `${kind}: cycle gate`, run: async () => {
      const { ctx, root, posts } = await host(kind, GATE_Q);
      const b = root.querySelector('.qpanel .gate-another');
      assert.ok(b, 'Approve another is drawn');
      b.click();
      await ctx.settle();
      assert.equal(posts.length, 1, 'exactly one POST (no double delegate)');
      assert.equal(posts[0].url, '/api/answer');
      assert.deepEqual(posts[0].body, { runId: 'r1', id: GATE_Q.id, payload: { decision: 'another' } });
    } });
  }
  await checkRows(rows);
});
