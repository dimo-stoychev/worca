// test/ui-question-panel.test.mjs — the clarify/gate/recovery panel on the run page
// (#running/<id>): its in-flight busy guards (no double POST) and the "N of M answered"
// counter in the clarify footer.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { runPageOn, runPanel, openRunPanel } from './helpers/run-page-boot.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';

const app = useSharedApp({ before, beforeEach, after });
const boot = runPageOn(app);

// ---------------------------------------------------------------------------
// Behaviour: the panel on the run page
// ---------------------------------------------------------------------------

const RUN_ID = 'run-qp-1';
const click = (ctx, el) => el.dispatchEvent(new ctx.window.Event('click', { bubbles: true }));
const answers = (ctx) => ctx.calls.filter((c) => c.url.includes('/api/answer'));

const CLARIFY = {
  id: 'clarify-1', kind: 'clarify',
  questions: [
    { id: 'q1', question: 'Where to store sessions?', options: ['Redis', 'Postgres', ''], allowFreeText: true },
  ],
};

test('setPanelBusy covers every control while an answer is in flight', async () => {
  const ctx = await boot();
  const panel = await openRunPanel(ctx, { runId: RUN_ID, question: CLARIFY });

  click(ctx, panel.querySelector('.btn-primary'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(answers(ctx).length, 1, 'the answer was posted');
  assert.equal(panel.querySelector('.btn-primary').disabled, true, 'the primary is disabled');
  assert.equal(panel.querySelector('.qopt').disabled, true, 'options are disabled');
  assert.equal(panel.querySelector('.qfree').disabled, true, 'free text is disabled');
});

// setPanelBusy only covers the panel mounted AT THE INSTANT it runs. postAnswer
// keeps r.pendingQuestion on a 200 (resume is confirmed by a later frame), so a
// run page opened mid-answer builds a fresh, fully enabled panel — whose Submit
// hits postAnswer's `if (r._answering) return;` and dies silently.
test('a panel built while an answer is in flight comes up busy, not dead', async () => {
  const ctx = await boot();
  const first = await openRunPanel(ctx, { runId: RUN_ID, question: CLARIFY });

  click(ctx, first.querySelector('.btn-primary'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(answers(ctx).length, 1, 'the first panel posted');

  // Leave the run page and come back — paintRdQuestions mints the panel afresh.
  // Leave through another view: side by side a bare #runs would reopen this run (rule 1).
  ctx.go('new');
  await ctx.settle();
  ctx.go(`running/${RUN_ID}`);
  await ctx.settle();

  const panel = runPanel(ctx);
  assert.ok(panel, 'the run page rendered a panel');
  assert.notEqual(panel, first, 'a freshly minted panel, not the one that posted');
  const go = panel.querySelector('.btn-primary');
  assert.equal(go.disabled, true, 'the freshly built primary is disabled, not offered');
  assert.equal(go.textContent, 'Resuming…', 'and reads the in-flight affordance');
  assert.equal(panel.querySelector('.qopt').disabled, true, 'its options are disabled too');

  // And clicking it changes nothing — no second POST, no silent dead button.
  click(ctx, go);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(answers(ctx).length, 1, 'still exactly one POST');
});

// setPanelBusy relabels only the answer button it marks (data-qpanel-submit): the recovery panel's Retry is
// btn-primary too, and keeps its text. (M5: the plain plan approval left with the old Shaper's step card.)
test('a busy recovery panel keeps its Retry label', async () => {
  const ctx = await boot();
  const panel = await openRunPanel(ctx, { runId: RUN_ID, question: { id: 'rec-1', kind: 'recovery', recovery: { cls: 'transient', message: 'boom' } } });
  click(ctx, panel.querySelector('.recovery-pause'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(answers(ctx).length, 1, 'the pause was posted');
  const retry = panel.querySelector('.recovery-retry');
  assert.equal(retry.disabled, true, 'busy');
  assert.equal(retry.textContent, 'Retry', 'Retry is not relabelled');
});

// A refused answer (409) shows the server's reason on the panel itself, as the step cards' "Not sent" line does.
const NOT_TAKEN = 'the answer was not taken: the question is no longer pending or the answer does not fit it';
const answerStub = (statuses) => {
  let n = 0;
  return (url) => {
    if (!url.includes('/api/answer')) return null;
    const status = statuses[Math.min(n, statuses.length - 1)];
    n += 1;
    return Promise.resolve(status === 200
      ? { ok: true, status: 200, json: async () => ({ ok: true }) }
      : { ok: false, status, json: async () => ({ error: NOT_TAKEN }) });
  };
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const notTaken = (panel) => [...panel.querySelectorAll('[data-answer-err]')];
const pickAndSubmit = async (ctx, panel) => {
  const opt = panel.querySelector('.qopt');
  if (opt.getAttribute('aria-pressed') !== 'true') click(ctx, opt);
  click(ctx, panel.querySelector('.btn-primary'));
  await tick(); await tick();
};

test("a 409 answer shows the server's reason on the panel and the panel is usable again", async () => {
  const ctx = await boot({ fetchHandler: answerStub([409]) });
  const panel = await openRunPanel(ctx, { runId: RUN_ID, question: CLARIFY });
  await pickAndSubmit(ctx, panel);
  const lines = notTaken(panel);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].hidden, false);
  assert.equal(lines[0].textContent, `Not sent: ${NOT_TAKEN}`);
  assert.equal(lines[0].getAttribute('role'), 'alert');
  assert.equal(panel.querySelector('.btn-primary').disabled, false);
  assert.notEqual(panel.querySelector('.btn-primary').textContent, 'Resuming…');
  assert.equal(panel.querySelector('.qopt').disabled, false);
  assert.equal(runPanel(ctx), panel, 'the panel was not rebuilt');
  assert.equal(panel.querySelector('.qopt').getAttribute('aria-pressed'), 'true', 'the picked option stays');
  await pickAndSubmit(ctx, panel);
  assert.equal(notTaken(panel).length, 1, 'one line per panel');
});

test('a 200 answer shows no not-taken line', async () => {
  const ctx = await boot({ fetchHandler: answerStub([200]) });
  const panel = await openRunPanel(ctx, { runId: RUN_ID, question: CLARIFY });
  await pickAndSubmit(ctx, panel);
  assert.equal(answers(ctx).length, 1);
  assert.equal(notTaken(panel).length, 0);
});

test('the not-taken line goes when the next answer is sent and when the question changes', async () => {
  const ctx = await boot({ fetchHandler: answerStub([409, 200, 409]) });
  const panel = await openRunPanel(ctx, { runId: RUN_ID, question: CLARIFY });
  await pickAndSubmit(ctx, panel);
  assert.equal(notTaken(panel).length, 1);
  await pickAndSubmit(ctx, panel);
  assert.equal(notTaken(panel).length, 0, 'a 200 leaves no line');
  const panel2 = await openRunPanel(ctx, { runId: 'run-qp-2', question: { ...CLARIFY, id: 'clarify-2' } });
  await pickAndSubmit(ctx, panel2);
  assert.equal(notTaken(panel2).length, 1);
  ctx.dispatch({ type: 'question', runId: 'run-qp-2', ...CLARIFY, id: 'clarify-3' });
  await ctx.settle();
  assert.equal(notTaken(runPanel(ctx)).length, 0, 'a new question rebuilds the panel without the line');
});
