// The Task tab's plan section (ui/public/run-plan-view.mjs, plan 03 C11): the plan a run was given, where it came
// from, and the way to open the run's own copy.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { runPlanModel, renderRunPlan } from '../ui/public/run-plan-view.mjs';
import { openDetail, DETAIL, secOf, click, detailOn, historyFetch } from './helpers/history-detail-boot.mjs';
import { runPageOn, helloRun } from './helpers/run-page-boot.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';

// One boot of app.js for the file (test/helpers/shared-app-boot.mjs), reset before each test.
const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: historyFetch() });
const bootApp = runPageOn(app);
const bootDetail = detailOn(app).detail;

const SHA = 'ab12cd34' + '0'.repeat(56);
const REF = { name: 'p1t1-plan.md', bytes: 120, sha256: SHA };
const doc = () => new JSDOM('<!doctype html><body></body>').window.document;

test('the model and the section for a run, a project file, pasted text and a gone run', () => {
  const run = runPlanModel({ ...REF, from: 'run', run: '3f9a1c2e', path: 'p1t1-plan.md',
    source: { id: '3f9a1c2e', key: 'shop-1234abcd', title: 'Plan the billing page', exists: true } });
  assert.deepEqual(run, { name: 'p1t1-plan.md', where: 'run', text: 'Plan the billing page', href: '#history/shop-1234abcd/3f9a1c2e', copy: 'worca-plan-ab12cd34.md' });
  const gone = runPlanModel({ ...REF, from: 'run', run: '3f9a1c2e', path: 'p1t1-plan.md', source: { id: '3f9a1c2e', key: null, title: null, exists: false } });
  assert.deepEqual(gone, { name: 'p1t1-plan.md', where: 'run', text: 'a run that no longer exists', href: null, copy: 'worca-plan-ab12cd34.md' });
  const file = runPlanModel({ ...REF, from: 'file', path: 'plans/billing.md', name: 'billing.md' });
  assert.deepEqual(file, { name: 'billing.md', where: 'file', text: 'in the project', href: null, copy: 'worca-plan-ab12cd34.md' });
  const text = runPlanModel({ ...REF, from: 'text', name: 'plan.md' });
  assert.deepEqual(text, { name: 'plan.md', where: 'text', text: 'pasted', href: null, copy: 'worca-plan-ab12cd34.md' });

  const d = doc();
  const opened = [];
  const line = (m) => {
    const sec = renderRunPlan(d, m, { onOpen: (x) => opened.push(x) });
    assert.equal(sec.tagName, 'SECTION');
    assert.equal(sec.className, 'run-plan');
    assert.equal(sec.getAttribute('aria-label'), 'Plan');
    const h = sec.querySelector('.run-setup-h');
    assert.equal(h.textContent, 'Plan');
    assert.equal(sec.querySelector('.badge').textContent, m.name, 'the file\'s name in the 18px chip');
    return sec;
  };
  const runSec = line(run);
  assert.match(runSec.textContent, /from Plan the billing page/);
  const a = runSec.querySelector('a');
  assert.equal(a.getAttribute('href'), '#history/shop-1234abcd/3f9a1c2e');
  assert.equal(a.textContent, 'Plan the billing page');
  assert.match(line(gone).textContent, /from a run that no longer exists/);
  assert.equal(line(gone).querySelector('a'), null);
  assert.match(line(file).textContent, /in the project/);
  assert.doesNotMatch(line(file).textContent, /from/);
  assert.match(line(text).textContent, /pasted/);

  const btn = runSec.querySelector('button');
  assert.equal(btn.textContent, 'Open the plan');
  assert.equal(btn.className, 'btn btn-sm');
  assert.equal(btn.type, 'button');
  btn.click();
  assert.deepEqual(opened, [run], 'Open hands the model back; the caller opens extras/<copy>');
});

test('a run source without its title reads its id; no plan or a bad ref is no section', () => {
  const m = runPlanModel({ ...REF, from: 'run', run: '3f9a1c2e', path: 'x.md', source: { id: '3f9a1c2e', key: 'k', title: null, exists: true } });
  assert.equal(m.text, '3f9a1c2e');
  const noSource = runPlanModel({ ...REF, from: 'run', run: '3f9a1c2e', path: 'x.md' });
  assert.equal(noSource.text, 'a run that no longer exists', 'a live ref with no source read reads as gone, never as a broken link');
  assert.equal(runPlanModel(null), null);
  assert.equal(runPlanModel(undefined), null);
  assert.equal(runPlanModel({ from: 'text', name: 'plan.md' }), null, 'no sha256: no copy to open');
  assert.equal(renderRunPlan(doc(), null, {}), null);
  // Agent-free but stored text: a title is text, never markup.
  const sec = renderRunPlan(doc(), runPlanModel({ ...REF, from: 'run', run: '3f9a1c2e', path: 'x.md',
    source: { id: '3f9a1c2e', key: 'k', title: '<img src=x onerror=alert(1)>', exists: true } }), {});
  assert.equal(sec.querySelector('img'), null);
  assert.equal(sec.querySelector('a').textContent, '<img src=x onerror=alert(1)>');
});

// ---- the Task tab's two feeders (app.js): the saved row (buildHdTask) and the live run (buildRdTask) -------------

const PLAN_REF = { ...REF, from: 'run', run: '3f9a1c2e', path: 'p1t1-plan.md',
  source: { id: '3f9a1c2e', key: 'shop-1234abcd', title: 'Plan the billing page', exists: true } };

test('the saved run: the plan is first in the Task tab, a plan-only run says nothing about a missing prompt, Open reads the copy', async () => {
  const ctx = await bootDetail({ detail: { ...DETAIL, state: { ...DETAIL.state, prompt: '', planRef: PLAN_REF } } });
  await openDetail(ctx, 'details/task');
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  const tab = secOf(ctx.window.document, 'task').querySelector('.run-task-tab');
  assert.ok(tab, 'the Task tab is painted');
  const card = tab.firstElementChild;
  assert.equal(card.firstElementChild.className, 'run-plan', 'the plan comes first');
  assert.match(card.textContent, /p1t1-plan\.md from Plan the billing page/);
  assert.equal(card.querySelector('.run-plan a').getAttribute('href'), '#history/shop-1234abcd/3f9a1c2e');
  assert.doesNotMatch(tab.textContent, /no prompt recorded/);
  assert.equal(card.querySelector('.run-task-body'), null, 'no empty prompt body');
  const before = ctx.calls.length;
  click(ctx.window, card.querySelector('.run-plan button'));
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  assert.ok(ctx.calls.slice(before).some((c) => c.url.includes('extras/worca-plan-ab12cd34.md')), ctx.calls.slice(before).map((c) => c.url).join(', '));

  // A run with no plan keeps its words.
  const plain = await bootDetail({ detail: { ...DETAIL, state: { ...DETAIL.state, prompt: '' } } });
  await openDetail(plain, 'details/task');
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  const ptab = secOf(plain.window.document, 'task').querySelector('.run-task-tab');
  assert.match(ptab.textContent, /\(no prompt recorded\)/);
  assert.equal(ptab.querySelector('.run-plan'), null);
});

test('the live run: a state frame\'s planRef reaches the Task tab beside the request', async () => {
  const ctx = await bootApp();
  helloRun(ctx, { runId: 'r1', pipelineId: 'p1' });
  ctx.dispatch({ type: 'state', runId: 'r1', id: 'p1', status: 'running', steps: [], subAgents: [], prompt: 'Leave out the invoices.',
    planRef: { ...REF, from: 'file', path: 'plans/billing.md', name: 'billing.md' } });
  ctx.go('running/r1/details/task');
  await ctx.settle(8);
  const tab = ctx.window.document.querySelector('#run-detail .run-task-tab');
  assert.ok(tab, 'the Task tab is painted');
  const card = tab.firstElementChild;
  assert.equal(card.firstElementChild.className, 'run-plan');
  assert.match(card.textContent, /billing\.md in the project/);
  assert.match(card.querySelector('.run-task-body').textContent, /Leave out the invoices\./, 'the request still shows');
  const before = ctx.calls.length;
  click(ctx.window, card.querySelector('.run-plan button'));
  await ctx.settle(6);
  assert.ok(ctx.calls.slice(before).some((c) => c.url.includes('/api/runs/p1/') && c.url.includes('extras/worca-plan-ab12cd34.md')), ctx.calls.slice(before).map((c) => c.url).join(', '));
});

test('the live run seen through hello alone: a plan-only run reads its plan from the saved state', async () => {
  const ctx = await bootApp({ fetchHandler: (url) => (url.startsWith('/api/runs/p2?')
    ? Promise.resolve({ ok: true, status: 200, json: async () => ({ state: { prompt: '', planRef: { ...REF, from: 'text', name: 'plan.md' } } }) }) : null) });
  helloRun(ctx, { runId: 'r2', pipelineId: 'p2', status: 'paused' });
  ctx.go('running/r2/details/task');
  await ctx.settle(12);
  const tab = ctx.window.document.querySelector('#run-detail .run-task-tab');
  assert.ok(tab);
  assert.match(tab.textContent, /plan\.md pasted/);
  assert.doesNotMatch(tab.textContent, /no prompt recorded/);
});
