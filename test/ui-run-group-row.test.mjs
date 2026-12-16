// test/ui-run-group-row.test.mjs — runs redesign slice 4 (D18), run 3 (D6-D8): a run in a group has no kind chip and no
// group row; its bar's breadcrumb "Runs › Run tags › Run 3" names its place and links the group page. A run in no group
// offers "Add to group…" in its facts block's last row at Advanced and above.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, helloRun } from './helpers/run-page-boot.mjs';
import { bootDetail, openDetail, settle, ok, ROW, DETAIL } from './helpers/history-detail-boot.mjs';
import { bootChat, hello, KEY } from './helpers/chat-panel-boot.mjs';
import { applyLevel } from '../ui/public/ui-level.mjs';

const json = (b) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } }));
const GROUPS = { groups: [{ id: 'feat_1', kind: 'feature', title: 'Run tags', projectKey: null,
  planning: { pipelineId: 'p0', title: 'Planning', status: 'done' },
  members: [1, 2, 3].map((i) => ({ position: i, title: `Slice ${i}`, pipelineId: `p${i}`, ticketId: null, status: i < 3 ? 'done' : 'running', pr: null, ticket: null, adhoc: false, after: null })),
  cost: { usd: 0, byPipeline: {} } }] };
const handler = (groups) => (url) => (url.startsWith('/api/run-groups') ? json(groups) : null);
const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();

test('a member run\'s page has no Group row and no kind chip; its breadcrumb links the group page', async () => {
  const ctx = await bootApp({ fetchHandler: handler(GROUPS) });
  helloRun(ctx, { runId: 'r3', pipelineId: 'p3' });
  ctx.go('running/r3');
  await ctx.settle(4);
  const doc = ctx.window.document;
  const g = doc.querySelector('#run-detail .rd-sheet .rd-kv [data-fact="group"]');
  assert.equal(g.hidden, true, 'the breadcrumb says it: no Group row');
  assert.equal(g.querySelector('.rd-kv-v').children.length, 0);
  assert.equal(doc.querySelector('#run-detail .rd-group-link'), null);
  assert.equal(doc.querySelector('#run-detail .rd-group-pos'), null);
  assert.equal(doc.querySelector('#run-detail .rd-page-head .kind-chip'), null, 'no kind chip');
  assert.equal(doc.querySelector('#run-detail .rd-bar .rd-crumbs a.rd-crumb:not([data-crumb])').getAttribute('href'), '#group/feat_1');
  assert.deepEqual([...doc.querySelectorAll('#run-detail .rd-bar .rd-crumbs .rd-crumb')].map(text), ['Runs', 'Run tags', 'Run 3']);
  assert.equal(doc.querySelector('#run-detail .rd-page-meta'), null, 'the meta line is gone: the header state line names the project');
  ctx.dispatch({ type: 'state', runId: 'r3', status: 'running', steps: [], active: [] });   // a repaint
  await ctx.settle();
  assert.equal(doc.querySelector('#run-detail .rd-page-head .kind-chip'), null, 'still no chip after a repaint');
});

test('chat flow C15: a growing sequence\'s member pages: its planning run reads Planning, a build run "Run 1 of 2"', async () => {
  const m = (i, extra = {}) => ({ position: i, title: `Run ${i}`, pipelineId: `g${i}`, ticketId: `t${i}`, status: 'running', pr: null, ticket: null, adhoc: false, after: null, ...extra });
  const groups = { groups: [{ id: 'seq_0e0e0e0e', kind: 'sequence', title: 'Accounts', projectKey: null, planning: null, state: 'working', stop: null,
    grow: { state: 'done', workflowId: 'wf_build_plan', plans: 2 }, members: [m(1, { status: 'done', plans: true }), m(2), m(3, { pipelineId: null, status: null, after: 2 })],
    cost: { usd: 0, byPipeline: {} } }] };
  const ctx = await bootApp({ fetchHandler: handler(groups) });
  const doc = ctx.window.document;
  const crumbs = () => [...doc.querySelectorAll('#run-detail .rd-bar .rd-crumbs .rd-crumb')].map(text);
  helloRun(ctx, { runId: 'rg2', pipelineId: 'g2' });
  ctx.go('running/rg2');
  await ctx.settle(4);
  assert.deepEqual(crumbs(), ['Runs', 'Accounts', 'Run 1 of 2'], 'build runs number among themselves');
  helloRun(ctx, { runId: 'rg1', pipelineId: 'g1' });
  ctx.go('running/rg1');
  await ctx.settle(4);
  assert.deepEqual(crumbs(), ['Runs', 'Accounts', 'Planning']);
});

// Moved from the removed Chat run panel's test (C14), on the Runs page: a cold boot on a saved run's page never
// guesses the base branch; once the schedules answer, the route names it (showView's entry load repaints the line).
test('s2 (M2): a cold boot on a saved run\'s page: once the schedules answer, the route names its base branch', async () => {
  // /api/schedules answers only when the test says so: until then the chains are unknown (D2, "The base branch").
  let answer = null;
  const late = (url) => (url.split('?')[0].endsWith('/api/schedules')
    ? new Promise((r) => { answer = () => r({ ok: true, status: 200, json: async () => ({ schedules: [], tickets: [], chains: [], counts: {} }) }); })
    : null);
  const ctx = await bootChat({ rows: [ROW], arms: late, url: `http://localhost:4317/#history/${KEY}/${ROW.id}` });
  hello(ctx, []);
  await ctx.settle(8);
  const screen = ctx.window.document.querySelector('#hist-detail .hd');
  assert.ok(screen, 'the saved run page shows');
  const target = () => [...screen.querySelectorAll('.rd-route .rd-route-row')].at(-1).querySelector('.rd-route-place');
  assert.ok(answer, 'the page asked for the schedules');
  assert.equal(target().textContent, 'The base branch', 'pending: never a guessed branch');
  answer();
  await ctx.settle(8);
  assert.equal(target().textContent, ROW.sourceBranch, 'repainted once the chains are known');
});

test('a run in no group shows its Group cell, "None" and Add, at Advanced; Add opens the picker; Simple hides the row', async () => {
  const ctx = await bootApp({ fetchHandler: handler({ groups: [] }) });
  const doc = ctx.window.document;
  applyLevel('advanced', doc);
  helloRun(ctx, { runId: 'r9', pipelineId: 'p9' });
  ctx.go('running/r9');
  await ctx.settle(4);
  // Run page restyle run 08 (C9): the cell reads None, then Add (named "Add to group" for assistive tech).
  const v = doc.querySelector('#run-detail .rd-kv [data-fact="group"] > .rd-kv-v');
  assert.equal(v.querySelector(':scope > .rd-kv-none').textContent, 'None');
  const b = v.querySelector(':scope > .rd-group-add');
  assert.equal(b.previousElementSibling, v.querySelector('.rd-kv-none'), 'Add follows None');
  assert.equal(b.textContent, 'Add');
  assert.equal(b.getAttribute('aria-label'), 'Add to group');
  b.click();
  await ctx.settle();
  assert.ok(doc.querySelector('.group-picker'), 'the slice-3 picker opened');
  applyLevel('simple', doc);
  ctx.dispatch({ type: 'state', runId: 'r9', status: 'running', steps: [], active: [] });   // a repaint
  await ctx.settle();
  assert.equal(doc.querySelector('#run-detail .rd-kv [data-fact="group"]').hidden, true, 'below Advanced the row is hidden');
  assert.equal(doc.querySelector('#run-detail .rd-page-head .kind-chip'), null, 'a single run has no chip');
  assert.equal(doc.querySelector('#run-detail .rd-bar .rd-crumbs').hidden, true, 'a single run has no breadcrumb');
  applyLevel('expert', doc);
});

test('Add to group never offers a run sequence: a sequence takes no other runs (plan 04 Δ8, integration reach)', async () => {
  const member = (i, pid) => ({ position: i, title: `Run ${i}`, pipelineId: pid, ticketId: null, status: 'done', pr: null, ticket: null, adhoc: false, after: null });
  const groups = { groups: [
    { id: 'grp_1', kind: 'user', title: 'Release prep', projectKey: null, planning: null, members: [member(1, 'u1')], cost: { usd: 0, byPipeline: {} } },
    { id: 'seq_000000000001', kind: 'sequence', title: 'Team accounts', projectKey: null, planning: null, state: 'done', stop: null,
      members: [member(1, 's1'), member(2, 's2')], cost: { usd: 0, byPipeline: {} } }] };
  const ctx = await bootApp({ fetchHandler: handler(groups) });
  const doc = ctx.window.document;
  applyLevel('advanced', doc);
  helloRun(ctx, { runId: 'r8', pipelineId: 'p8' });
  ctx.go('running/r8');
  await ctx.settle(4);
  doc.querySelector('#run-detail .rd-kv [data-fact="group"] .rd-group-add').click();
  await ctx.settle();
  const picker = doc.querySelector('.group-picker');
  assert.ok(picker, 'the picker opened');
  assert.match(text(picker), /Release prep/, 'a user group is offered');
  assert.doesNotMatch(text(picker), /Team accounts/, 'the run sequence is not');
  applyLevel('expert', doc);
});

test('the finished page has no Group row and no kind chip: its breadcrumb links the group', async () => {
  const groups = { groups: [{ ...GROUPS.groups[0], planning: null,
    members: GROUPS.groups[0].members.map((m, i) => (i === 1 ? { ...m, pipelineId: ROW.id } : m)) }] };
  const ctx = await bootDetail({ arms: (url) => (url.startsWith('/api/run-groups') ? ok(groups) : null) });
  ctx.wsBox.ws.dispatch('message', { data: JSON.stringify({ type: 'hello', runs: [] }) });
  await settle(ctx.window, 4);
  await openDetail(ctx, '');
  await settle(ctx.window, 6);
  const row = ctx.window.document.querySelector('#hist-detail .hd-glance .rd-kv [data-fact="group"]');
  assert.equal(row.hidden, true, 'no Group row: the breadcrumb links the group');
  assert.equal(ctx.window.document.querySelector('#hist-detail .hd-glance .rd-page-head .kind-chip'), null, 'no kind chip');
  assert.deepEqual([...ctx.window.document.querySelectorAll('#hist-detail .hd-bar .rd-crumbs .rd-crumb')].map(text), ['Runs', 'Run tags', 'Run 2']);
});

const LONG = 'Implement the run page head so that a very long run title stays on one line and is cut with an ellipsis where the column ends';

test('a long title keeps its full text in the h1 and its title attribute (the cut is CSS only)', async () => {
  const ctx = await bootApp({ fetchHandler: handler({ groups: [] }) });
  helloRun(ctx, { runId: 'r7', pipelineId: 'p7', title: LONG });
  ctx.go('running/r7');
  await ctx.settle(4);
  const h = ctx.window.document.querySelector('#run-detail .rd-glance .rd-page-title');
  assert.equal(h.textContent, LONG);
  assert.equal(h.title, LONG);
  const d = await bootDetail({ rows: [{ ...ROW, title: LONG }], detail: { ...DETAIL, state: { ...DETAIL.state, title: LONG } },
    arms: (url) => (url.startsWith('/api/run-groups') ? ok({ groups: [] }) : null) });
  d.wsBox.ws.dispatch('message', { data: JSON.stringify({ type: 'hello', runs: [] }) });
  await settle(d.window, 4);
  await openDetail(d, '');
  await settle(d.window, 6);
  const hh = d.window.document.querySelector('#hist-detail .hd-glance .rd-page-title');
  assert.equal(hh.textContent, LONG);
  assert.equal(hh.title, LONG);
});

test('s2: a chain run built on Run 1\'s branch reads "Merged into dev" in its route, never Run 1\'s branch', async () => {
  const PR915 = { state: 'MERGED', url: 'https://github.com/o/r/pull/915', number: 915 };
  const run1 = { ...ROW, id: 'p1', title: 'Slice 1', branch: 'feat/run-1', sourceBranch: 'dev', pr: PR915 };
  const run2 = { ...ROW, branch: 'feat/run-2', sourceBranch: 'feat/run-1', pr: PR915 };   // one PR for the chain
  // 08-7b: a Shaper feature is no route group any more; a chain stacked on Run 1 lands in Run 1's base the same way.
  const groups = { groups: [{ ...GROUPS.groups[0], kind: 'chain', planning: null, members: [
    { ...GROUPS.groups[0].members[0], pipelineId: 'p1', status: 'done', pr: PR915 },
    { ...GROUPS.groups[0].members[1], pipelineId: ROW.id, status: 'done', pr: PR915 }] }] };
  const ctx = await bootDetail({ rows: [run1, run2], arms: (url) => (url.startsWith('/api/run-groups') ? ok(groups) : null) });
  ctx.window.localStorage.removeItem('worca-cc.run.showRoute');   // the fold's default, which the run pages ignore (C8)
  ctx.wsBox.ws.dispatch('message', { data: JSON.stringify({ type: 'hello', runs: [] }) });
  await settle(ctx.window, 4);
  await openDetail(ctx, '');
  await settle(ctx.window, 6);
  const route = ctx.window.document.querySelector('#hist-detail .hd-glance .rd-route');
  assert.equal(route.querySelector('.rd-route-fold, .rd-route-toggle'), null, 'every stop, no fold');
  const last = route.querySelector('ol .rd-route-row:last-child');
  assert.equal(text(last.querySelector('.rd-route-place')), 'dev');
  assert.equal(text(last.querySelector('.rd-route-second')), 'Merged here');
  assert.ok(last.classList.contains('is-merged'));
  assert.ok(!route.textContent.includes('feat/run-1'), 'Run 1\'s branch appears nowhere in the route');
  assert.ok(!ctx.window.document.querySelector('#hist-detail .hd-glance .rov-lead').textContent.includes('feat/run-1'), 'nor the Progress card');
});
