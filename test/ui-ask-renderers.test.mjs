// test/ui-ask-renderers.test.mjs — plan 08, slice 08-6: the question panel draws the gate, the recovery and the
// agreement from the neutral modules alone (ui/public/ask/, ui/public/requirements-attach/agreement-card.mjs), and
// postAnswer notes and forgets the named receipt through ui/public/ask/answer-receipt.mjs. The three step-card helpers'
// neutral homes (ui/public/ask/card-chrome.mjs plainAsk, plainFormDrawn, ownHead) are pinned here too.
// Harness: the REAL app.js under jsdom, one shared app for the file (test/helpers/shared-app-boot.mjs).
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { runPageOn, runPanel } from './helpers/run-page-boot.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';
import { namedAnswer } from '../ui/public/ask/answer-receipt.mjs';
import { plainAsk, plainFormDrawn, ownHead } from '../ui/public/ask/card-chrome.mjs';

const click = (ctx, el) => el.dispatchEvent(new ctx.window.Event('click', { bubbles: true }));
const res = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

const app = useSharedApp({ before, beforeEach, after }, {
  fetchHandler: (url) => (url.startsWith('/api/run-groups') ? res(200, { groups: [] }) : null),
});
const openRunPage = runPageOn(app);

const RUN_ID = 'run-asks';
const AGREEMENT_Q = { id: 'plan-attached-n_plan-1', kind: 'plan', nodeId: 'n_plan',
  plan: { port: 'plan', round: 1, nodeId: 'n_plan', attached: { features: [
    { seq: 1, title: 'Invites', criteriaCount: 3, agreed: true },
    { seq: 2, title: 'Billing', criteriaCount: 1, agreed: false }] } } };
const GATE_Q = { id: 'gate-n_review-1', kind: 'gate', nodeId: 'n_review',
  issues: [{ severity: 'major', title: 'Null check missing', detail: 'user can be null', location: 'src/a.mjs:10' }] };
const RECOVERY_Q = { id: 'recovery-n_build-1', kind: 'recovery', nodeId: 'n_build', recovery: { cls: 'auth', message: 'Not signed in' } };

function recorder(answer = () => res(200, { ok: true })) {
  const posts = [];
  const fetchHandler = (url, opts) => {
    if (url.startsWith('/api/run-groups')) return res(200, { groups: [] });
    if (url === `/api/runs/${RUN_ID}/answer` || url === '/api/answer') {
      const body = JSON.parse(opts.body);
      posts.push({ url, body, named: namedAnswer(RUN_ID, body.id) });           // what this tab had noted when the POST left
      return answer();
    }
    return null;
  };
  return { posts, fetchHandler };
}

async function openAsk(question, { answer } = {}) {
  const r = recorder(answer);
  const ctx = await openRunPage({ fetchHandler: r.fetchHandler });
  ctx.wsBox.ws.dispatch('open', {});
  ctx.dispatch({ type: 'hello', runs: [{ runId: RUN_ID, title: 'Asks demo', projectDir: '/tmp/p', status: 'running', kind: 'run',
    startedAt: '2026-01-01T00:00:00Z', pendingQuestion: question }] });
  ctx.go(`running/${RUN_ID}`);
  await ctx.settle();
  return { ctx, panel: runPanel(ctx), ...r };
}

// ---- the three renderers -------------------------------------------------------------------------------------------

test('the plan renderer draws the agreement for an attached ask', async () => {
  const { ctx, panel, posts } = await openAsk(AGREEMENT_Q);
  assert.equal(panel.querySelector('.ask-mcard-title').textContent, 'Your turn: agree the requirements');
  assert.equal(panel.querySelector('.ask-mcard-kind').textContent, 'Requirements');
  assert.deepEqual([...panel.querySelectorAll('.attached-feature')].map((r) => r.dataset.seq), ['1', '2']);
  assert.equal(ctx.window.document.querySelector('#run-detail .rd-ask-head').textContent, '', 'the card says its title once');
  click(ctx, panel.querySelector('.attached-agree'));
  await ctx.settle();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, `/api/runs/${RUN_ID}/answer`, 'the agreement answers through the plan route');
  assert.deepEqual(posts[0].body.agreedSeqs, [2]);
  assert.equal(posts[0].named && posts[0].named.text, 'Requirements agreed', 'noted before the POST');
});

test('a plan ask with no attached part draws no body', async () => {
  const { panel } = await openAsk({ id: 'plan-n_plan-1', kind: 'plan', nodeId: 'n_plan', plan: { port: 'plan', round: 1, nodeId: 'n_plan' } });
  assert.equal(panel.querySelector('.plan-body'), null, 'no plan body: the old Shaper plan card is gone');
  assert.equal(panel.querySelector('.outline-body'), null);
  assert.equal(panel.querySelector('.ask-mcard-head'), null);
});

test('the gate and recovery renderers draw the neutral cards', async () => {
  const gate = await openAsk(GATE_Q);
  assert.equal(gate.panel.querySelector('.ask-mcard-title').textContent, 'n_review needs a decision');
  assert.equal(gate.panel.querySelector('.ask-mcard-kind').textContent, 'Gate');
  assert.ok(gate.panel.querySelector('.gate-another'), 'Run another cycle');
  assert.equal(gate.panel.querySelector('.stopa-main'), null, 'no stop anatomy');
  const rec = await openAsk(RECOVERY_Q);
  assert.equal(rec.panel.querySelector('.ask-mcard-title').textContent, 'n_build failed');
  assert.equal(rec.panel.querySelector('.ask-mcard-kind').textContent, 'Recovery');
  assert.ok(rec.panel.querySelector('.recovery-retry'));
});

// Plan 08, 08-7b (Δ68): a card with its own head says its title once, on the run page and on the chat run card.
test('ownHead: the run page heading is empty and the chat card\'s paintQuestion says stepCard for the gate, the recovery and the agreement', async () => {
  for (const q of [GATE_Q, RECOVERY_Q, AGREEMENT_Q]) {
    const { ctx } = await openAsk(q);
    const doc = ctx.window.document;
    assert.equal(doc.querySelector('#run-detail .rd-ask-head').textContent, '', `${q.id}: the card says its title once`);
    const host = doc.createElement('div');
    host.innerHTML = '<div class="qpanel hidden"></div>';
    doc.body.appendChild(host);
    const painted = ctx.window.__np.chatRunControls.paintQuestion({ runId: RUN_ID }, host);
    assert.equal(painted && painted.stepCard, true, `${q.id}: the chat card hides its own heading`);
    host.remove();
  }
});

// ---- postAnswer's general forget (moved from ui-shape-app-wiring, re-seated on the gate card) ----------------------

test('a replay of the pending ask keeps the named note; a NEW ask reusing its id (a resume) drops it', async () => {
  const { ctx, panel, posts } = await openAsk(GATE_Q);
  click(ctx, panel.querySelector('.gate-another'));
  await ctx.settle();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].named && posts[0].named.text, 'Another cycle started', 'noted before the POST');
  assert.equal(namedAnswer(RUN_ID, GATE_Q.id).text, 'Another cycle started');
  ctx.dispatch({ type: 'question', runId: RUN_ID, ...GATE_Q });            // the subscribe replay of the same ask
  await ctx.settle();
  assert.equal(namedAnswer(RUN_ID, GATE_Q.id).text, 'Another cycle started');
  ctx.dispatch({ type: 'question-resolved', runId: RUN_ID, id: GATE_Q.id });
  ctx.dispatch({ type: 'question', runId: RUN_ID, ...GATE_Q });            // asked again after a resume
  await ctx.settle();
  assert.equal(namedAnswer(RUN_ID, GATE_Q.id), null);
});

test('a 409 with { error } says "Not sent: …" and forgets the named receipt', async () => {
  const { ctx, panel, posts } = await openAsk(GATE_Q, { answer: () => res(409, { error: 'this question is no longer pending' }) });
  click(ctx, panel.querySelector('.gate-continue'));
  await ctx.settle(5);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].named && posts[0].named.text, 'Accepted as is');
  assert.equal(panel.querySelector('.plan-err').hidden, false);
  assert.equal(panel.querySelector('.plan-err').textContent, 'Not sent: this question is no longer pending');
  assert.equal(namedAnswer(RUN_ID, GATE_Q.id), null);
});

// ---- the step-card helpers' neutral homes (Δ65) ----------------------------------------------------------------------

test('card-chrome: plainAsk is any run with a pending question; plainFormDrawn needs a shown panel', () => {
  const pq = { id: 'q1', kind: 'questions', questions: [] };
  assert.equal(plainAsk({ pendingQuestion: pq }), true);
  assert.equal(plainAsk({ pendingQuestion: { id: 'g', kind: 'gate' } }), true);
  assert.equal(plainAsk({ pendingQuestion: null }), false);
  assert.equal(plainAsk({}), false);
  assert.equal(plainAsk(null), false);
  const doc = new JSDOM('<!doctype html><div id="a"><div class="qpanel"></div></div><div id="b"><div class="qpanel hidden"></div></div>').window.document;
  const shown = doc.getElementById('a');
  const run = { pendingQuestion: pq };
  assert.equal(plainFormDrawn(shown, run), true);
  assert.equal(plainFormDrawn(doc.getElementById('b'), run), false, 'a hidden panel draws nothing');
  assert.equal(plainFormDrawn(shown, { pendingQuestion: null }), false, 'no question, no form');
  assert.equal(plainFormDrawn(null, run), false);
  shown.hidden = true;
  assert.equal(plainFormDrawn(shown, run), false, 'a hidden host draws nothing');
});

test('card-chrome: ownHead is the plan, gate and recovery asks, which carry their own head', () => {
  assert.equal(ownHead({ kind: 'plan', plan: { attached: { features: [] } } }), true);
  assert.equal(ownHead({ kind: 'gate', issues: [] }), true);
  assert.equal(ownHead({ issues: [] }), true, 'an older gate payload carries only issues');
  assert.equal(ownHead({ kind: 'recovery', recovery: {} }), true);
  for (const kind of ['questions', 'clarify', 'form', 'workflow', 'care', 'prototype']) assert.equal(ownHead({ kind }), false, kind);
  assert.equal(ownHead(null), false);
});
