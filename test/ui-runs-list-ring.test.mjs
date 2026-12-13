// test/ui-runs-list-ring.test.mjs — the list rows with the status ring (the Chats list and the Runs list): the ring in
// the dot's place, nothing drawn under a row, the real step in a run's line, a group row with its chain mark and its
// runs on one connector, and the rings repainted in place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildRunsModel, renderRunsList, paintRings, listLine, runItemRow } from '../ui/public/runs-list.mjs';
import { buildChatsModel } from '../ui/public/chats-list.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { pipeline, moment, at as cut } from './helpers/run-line-fixtures.mjs';

const NOW = new Date(2026, 8, 30, 15, 0).getTime();
const iso = (d, h, m) => new Date(2026, 8, d, h, m).toISOString();
const doc = new JSDOM('<!doctype html><body></body>').window.document;
const liveIt = (runId, run, extra = {}) => ({ runId, pipelineId: `p-${runId}`, title: runId, status: run.status, ask: run.pendingQuestion ? { kind: 'question' } : null,
  pauseReason: '', unread: false, step: '', failedStep: '', startedAt: iso(30, 12, 34), groupKey: 'shop', groupName: 'shop', by: '', pr: null, checks: null,
  files: null, run, ...extra });
const histIt = (id, run, extra = {}) => ({ id, projectKey: 'shop', title: id, status: run.status, pauseReason: null, startedAt: iso(29, 11, 17),
  mtime: Date.parse(iso(29, 12, 0)), groupName: 'shop', by: '', pr: null, checks: null, files: null, run, ...extra });
const PR = (n, more = {}) => ({ state: 'OPEN', url: `https://github.com/o/r/pull/${n}`, number: n, isDraft: false, mergeable: 'MERGEABLE', ...more });
const paused = () => cut(pipeline(), 'x:n_decomposer:1', { row: 'paused', status: 'paused', active: [] });
const stopped = () => cut(pipeline(), 'x:n_implementer:1:p1t3', { row: 'stopped', status: 'stopped', active: [] });
const failed = () => cut(pipeline(), 'x:n_implementer:1:p1t3', { row: 'error', status: 'error', active: [] });
const asking = () => ({ ...moment(3), pendingQuestion: { kind: 'question', nodeId: 'n_implementer', questions: [{}, {}] } });
const rowsOf = (m) => m.sections.flatMap((s) => s.rows);
const rowOf = (m, key) => rowsOf(m).find((r) => r.key === key);
const paint = (model, opts) => { const host = doc.createElement('div'); host.append(...renderRunsList(doc, model, opts)); return host; };
const itemOf = (host, key) => [...host.querySelectorAll('.runs-item')].find((x) => x.dataset.rowKey === key);
const subOf = (item) => { const s = item.querySelector(':scope > a.runs-row > .runs-row-sub'); return s ? s.textContent : null; };

test('a run row draws the ring in the dot\'s place and nothing under the row', () => {
  const model = buildRunsModel({ live: [liveIt('work', moment(3))], now: NOW });
  const r = rowOf(model, 'live:work');
  assert.deepEqual(r.ring, { form: 'working', fraction: (2 + 2 / 8) / 4, pulse: true, label: 'Working, 56% of its steps done' });
  assert.deepEqual(r.stepAt, { label: 'Implementation', detail: 'task 3 of 8' });
  const item = itemOf(paint(model), 'live:work');
  const ring = item.querySelector(':scope > .runs-pick > .status-ring');
  assert.ok(ring, 'the ring sits in the status column');
  assert.equal(ring.className, 'status-ring is-working is-pulse');
  assert.equal(ring.querySelector('.ring-arc').getAttribute('stroke-dasharray'), '18.71 37.70');
  assert.equal(item.querySelector('.runs-pick > .status-dot'), null, 'no dot beside it');
  assert.ok(item.querySelector('.runs-pick > .runs-check'), 'the checkbox of select mode stays');
  for (const gone of ['.runs-stage', '.run-prog', '.run-prog-marks', '.runs-row-prog', '.runs-row-runs']) {
    assert.equal(item.querySelector(gone), null, `${gone} is gone`);
  }
  assert.equal(subOf(item), 'Implementation · task 3 of 8', 'the line names the real step, in every section');
});

test('listLine names the real step for each state; the Needs you section does not repeat its head', () => {
  const live = [liveIt('start', { status: 'starting' }), liveIt('first', moment(1)), liveIt('back', moment(5)), liveIt('ask', asking()),
    liveIt('pause', { ...paused(), pauseReason: 'cost_pipeline' }), liveIt('stop', stopped()), liveIt('fail', failed(), { unread: false })];
  const flat = buildRunsModel({ live, groupBy: 'date', now: NOW });
  const line = (key, opts) => listLine(rowOf(flat, key), opts);
  assert.equal(line('live:start'), 'Starting');
  assert.equal(line('live:first'), 'Refine Plan');
  assert.equal(line('live:back'), 'Implementation · 2nd pass');
  assert.equal(line('live:ask'), 'Needs you · 2 questions');
  assert.equal(line('live:ask', { section: 'needs' }), '2 questions');
  assert.equal(line('live:pause'), 'Paused at Decompose · cost limit');
  assert.equal(line('live:stop', { time: 'Tue' }), 'Stopped at Implementation · Tue');
  assert.equal(line('live:fail', { time: 'Tue' }), 'Failed at Implementation · Tue');
  // A run with no graph keeps the model's own line.
  const bare = buildRunsModel({ live: [liveIt('bare', { status: 'running', steps: [{ nodeId: 'n1', executionId: 'x:n1:1', status: 'start' }] })], now: NOW });
  assert.equal(listLine(rowOf(bare, 'live:bare')), rowOf(bare, 'live:bare').model.line);
});

test('Needs you and Failed keep the status dot\'s "?" and "!"; a PR that needs a person keeps its plain dot and its chip', () => {
  const conflicts = histIt('conf', { status: 'done', pr: PR(7, { mergeable: 'CONFLICTING' }) });
  const model = buildRunsModel({ live: [liveIt('ask', asking()), liveIt('fail', failed(), { unread: true })], history: [conflicts], now: NOW });
  const host = paint(model);
  for (const [key, sym] of [['live:ask', 'question'], ['live:fail', 'alert']]) {
    const item = itemOf(host, key);
    assert.equal(rowOf(model, key).ring, null);
    assert.equal(item.querySelector('.runs-pick > .status-ring'), null);
    assert.equal(item.querySelector('.runs-pick > .status-dot.has-sym').dataset.symbol, sym);
  }
  const pr = itemOf(host, 'hist:shop/conf');
  assert.ok(pr.querySelector('.runs-pick > .status-dot.is-amber'));
  assert.ok(pr.querySelector('.runs-row-right > .runs-pr.is-conflicts > .ic'), 'the chip keeps its icon: no glyph leads this row');
});

test('In review and Merged lead the row with the pull request\'s glyph; the chip on the right is its word alone', () => {
  const history = [histIt('rev', { status: 'done', pr: PR(8, { checks: { state: 'pending', total: 3, failed: 0, pending: 2 } }) }),
    histIt('mer', { status: 'done', pr: PR(9, { state: 'MERGED' }) }), histIt('fin', { status: 'done' })];
  const model = buildRunsModel({ history, now: NOW });
  const host = paint(model);
  const rev = itemOf(host, 'hist:shop/rev');
  assert.equal(rev.querySelector('.runs-pick > .status-ring').dataset.form, 'in-review');
  const chip = rev.querySelector('.runs-row-right > .runs-pr');
  assert.equal(chip.className, 'runs-pr is-running is-word');
  assert.equal(chip.querySelector('.ic'), null);
  assert.equal(chip.textContent, 'Checks running');
  const mer = itemOf(host, 'hist:shop/mer');
  assert.equal(mer.querySelector('.runs-pick > .status-ring').dataset.form, 'merged');
  assert.equal(mer.querySelector('.runs-pr').className, 'runs-pr is-merged is-word');
  assert.equal(itemOf(host, 'hist:shop/fin').querySelector('.status-ring').dataset.form, 'finished');
});

const billing = () => ({ id: 'grp_bill', groupKind: 'chain', title: 'Billing page redesign', members: [
  { position: 1, title: 'Invoice table', pipelineId: 'b1', kind: 'hist', run: { ...moment(7), pr: PR(11, { state: 'MERGED' }) } },
  { position: 2, title: 'Payment methods', pipelineId: 'b2', runId: 'rb2', href: '#running/rb2', kind: 'live', run: moment(5) },
  { position: 3, title: 'Receipt emails', ticketId: 't3', kind: 'sched', run: { ticket: { status: 'scheduled', runAt: null, after: { index: 2, group: '', title: '' } } } }] });
const billingRows = () => ({ live: [liveIt('rb2', moment(5), { pipelineId: 'b2' })], history: [histIt('b1', { ...moment(7), pr: PR(11, { state: 'MERGED' }) })] });

test('a group row: its ring is its runs\' average, the chain mark leads its title, and it says nothing more while its runs show', () => {
  const model = buildRunsModel({ ...billingRows(), groups: [billing()], now: NOW });
  const g = rowOf(model, 'chain:grp_bill');
  assert.equal(g.ring.form, 'working');
  assert.equal(g.ring.fraction, (1 + 2.5 / 4 + 0) / 3);
  assert.deepEqual(g.members.map((mb) => mb.ring && mb.ring.form), ['merged', 'working', 'waiting']);
  const item = itemOf(paint(model), 'chain:grp_bill');
  assert.ok(item.classList.contains('is-group'));
  assert.equal(item.querySelector(':scope > .runs-pick > .status-ring').dataset.form, 'working');
  const title = item.querySelector(':scope > a.runs-row > .runs-row-title');
  assert.ok(title.firstElementChild.classList.contains('runs-chain-mark'), 'the chain mark is the first thing after the ring');
  assert.equal(title.firstElementChild.title, 'Chained runs');
  assert.equal(title.textContent, 'Billing page redesign');
  assert.equal(subOf(item), null, 'open and working: its runs say the rest');
  assert.equal(item.querySelector('.runs-row-runs'), null, 'no line of runs');
  assert.equal(item.querySelector('.runs-count'), null, 'no word on the right of its title');
});

test('a group\'s runs hang on one connector: ring, number and name, one line each', () => {
  const model = buildRunsModel({ ...billingRows(), groups: [billing()], now: NOW });
  const item = itemOf(paint(model), 'chain:grp_bill');
  const list = item.querySelector(':scope > .runs-members');
  assert.equal(list.className, 'runs-members runs-members-tree');
  assert.equal(list.querySelector('.runs-rail, .is-rail, .runs-rail-num, .runs-rail-word'), null, 'the rail is gone');
  const rows = [...list.querySelectorAll(':scope > .runs-item')];
  assert.deepEqual(rows.map((x) => x.querySelector('.runs-row-title').textContent), ['1 · Invoice table', '2 · Payment methods', '3 · Receipt emails']);
  assert.deepEqual(rows.map((x) => x.querySelector(':scope > .runs-pick > .status-ring').dataset.form), ['merged', 'working', 'waiting']);
  for (const x of rows) {
    assert.equal(x.dataset.level, 'member');
    assert.equal(x.querySelector('.runs-row-sub'), null, 'no second line and no word on the right');
    assert.equal(x.querySelector('.runs-pr'), null, 'the glyph on the left is the pull request');
    assert.ok(x.querySelector(':scope > .runs-row-tail > .runs-more'), 'its ⋯ stays');
    assert.ok(x.querySelector(':scope > .runs-pick > .runs-check'), 'its checkbox stays');
  }
  assert.equal(rows[1].querySelector('a.runs-row').getAttribute('href'), '#running/rb2');
});

test('a group row keeps its line when its runs are folded away, when it has ended and when it needs a person', () => {
  const folded = buildRunsModel({ ...billingRows(), groups: [billing()], toggled: new Map([['chain:grp_bill', false]]), now: NOW });
  assert.equal(subOf(itemOf(paint(folded), 'chain:grp_bill')), 'Run 2 of 3 · Payment methods');
  const done = { id: 'grp_done', groupKind: 'chain', title: 'Done', members: [1, 2].map((i) => ({ position: i, title: `Run ${i}`, pipelineId: `d${i}`, kind: 'hist', run: { status: 'done' } })) };
  const ended = buildRunsModel({ history: [histIt('d1', { status: 'done' }), histIt('d2', { status: 'done' })], groups: [done], toggled: new Map([['chain:grp_done', true]]), now: NOW });
  const endedItem = itemOf(paint(ended), 'chain:grp_done');
  assert.match(subOf(endedItem), /^2 runs done · Ready to ship/);
  assert.equal(endedItem.querySelector(':scope > .runs-pick > .status-ring').dataset.form, 'finished');
  const asks = billing();
  asks.members[1] = { ...asks.members[1], run: asking() };
  const needs = buildRunsModel({ live: [liveIt('rb2', asking(), { pipelineId: 'b2' })], history: billingRows().history, groups: [asks], now: NOW });
  const needsItem = itemOf(paint(needs), 'chain:grp_bill');
  assert.ok(subOf(needsItem), 'a group that needs a person says why');
  assert.ok(needsItem.querySelector(':scope > .runs-pick > .status-dot.has-sym'), 'and keeps the "?"');
});

test('a user group\'s mark says Group of runs and its runs carry no number', () => {
  const g = { ...billing(), id: 'grp_user', groupKind: 'user' };
  const item = itemOf(paint(buildRunsModel({ ...billingRows(), groups: [g], now: NOW })), 'chain:grp_user');
  assert.equal(item.querySelector('.runs-chain-mark').title, 'Group of runs');
  assert.deepEqual([...item.querySelectorAll('.runs-members .runs-row-title')].map((x) => x.textContent), ['Invoice table', 'Payment methods', 'Receipt emails']);
});

test('paintRings moves every ring in place, rows and members alike', () => {
  const before = buildRunsModel({ live: [liveIt('work', moment(1)), liveIt('rb2', moment(3), { pipelineId: 'b2' })], history: billingRows().history, groups: [billing()], now: NOW });
  const host = paint(before);
  const arcOf = (key) => itemOf(host, key).querySelector(':scope > .runs-pick > .status-ring .ring-arc');
  const arcs = { row: arcOf('live:work'), group: arcOf('chain:grp_bill'), member: arcOf('member:grp_bill/b2') };
  assert.equal(arcs.row.getAttribute('stroke-dasharray'), '2.21 37.70');
  const g = billing();
  g.members[1] = { ...g.members[1], run: moment(6) };
  const after = buildRunsModel({ live: [liveIt('work', moment(4)), liveIt('rb2', moment(6), { pipelineId: 'b2' })], history: billingRows().history, groups: [g], now: NOW });
  paintRings(host, after);
  assert.equal(arcOf('live:work'), arcs.row, 'the same nodes');
  assert.equal(arcs.row.getAttribute('stroke-dasharray'), '30.49 37.70');
  assert.equal(arcs.member.getAttribute('stroke-dasharray'), '30.49 37.70');
  assert.notEqual(arcs.group.getAttribute('stroke-dasharray'), '2.21 37.70');
  assert.match(itemOf(host, 'live:work').querySelector('.status-ring').getAttribute('aria-label'), /^Working, 88% of its steps done$/);
});

test('the Chats list: a chat keeps its own icon, its runs wear the ring, and a chat that follows its shown runs says no more', () => {
  const rows = { r1: runItemRow({ live: liveIt('r1', moment(3), { title: 'Remove levels' }) }, NOW),
    r2: runItemRow({ hist: histIt('h2', { status: 'done', pr: PR(12) }, { title: 'Search filters' }) }, NOW) };
  assert.equal(rows.r1.ring.form, 'working');
  const threads = [{ id: 'a', title: 'Remove levels and leaderboard', updatedAt: iso(30, 14, 0), trackingRuns: 1, startedRuns: 1, startedRunRefs: [{ runId: 'r1' }],
    scope: { projectKey: 'worca' }, totals: { costUsd: 2.6 } },
  { id: 'b', title: 'Search filters', updatedAt: iso(30, 13, 0), startedRuns: 1, startedRunRefs: [{ runId: 'r2' }], scope: { projectKey: 'shop' }, totals: { costUsd: 1.9 } }];
  const runRows = (refs) => refs.map((r) => rows[r.runId] || null);
  const build = (toggled = new Map()) => buildChatsModel({ threads, runRows, toggled, scopeName: (s) => s.projectKey, now: NOW });
  const host = paint(build());
  const a = itemOf(host, 'chat:a');
  assert.ok(a.querySelector(':scope > .runs-pick > .status-dot.has-ic'), 'the chat keeps its icon');
  assert.equal(a.querySelector(':scope > .runs-pick > .status-ring'), null);
  assert.equal(subOf(a), null, 'following a run that shows under it: the title alone');
  const list = a.querySelector(':scope > .runs-members');
  assert.equal(list.className, 'runs-members runs-members-tree runs-members-chat');
  const run = list.querySelector(':scope > .runs-item');
  assert.equal(run.querySelector(':scope > .runs-pick > .status-ring').dataset.form, 'working');
  assert.equal(run.querySelector('.runs-check'), null, 'a run under a chat is never selected there');
  assert.equal(run.querySelector('.runs-row-sub, .runs-stage, .runs-row-prog'), null);
  // A chat whose run has ended keeps its line; the run's glyph says In review, so no PR icon repeats it.
  const b = itemOf(host, 'chat:b');
  assert.ok(!subOf(b), 'grouped by project: no project name, and a chat row never shows cost or time');
  const done = b.querySelector('.runs-members > .runs-item');
  assert.equal(done.querySelector('.status-ring').dataset.form, 'in-review');
  assert.equal(done.querySelector('.runs-pr'), null);
  // Folded, the chat says it follows a run again.
  assert.match(subOf(itemOf(paint(build(new Map([['chat:a', false]]))), 'chat:a')), /Following a run/);
});

test('the stylesheet: one connector for nested runs, 14px marks there, 16px on a top row, and no bar rules left for rows', () => {
  const css = readStyleCss();
  assert.match(css, /\.runs-members-tree > \.runs-item::before\{[^}]*border-left:1px solid var\(--ink-3\);border-bottom:1px solid var\(--ink-3\)/);
  assert.match(css, /\.runs-members-tree > \.runs-item:not\(:last-child\)::after\{/);
  assert.match(css, /\.runs-members-tree \.status-ring\{width:14px;height:14px;\}/);
  assert.match(css, /\.runs-pick \.status-dot\.has-sym\{width:16px;height:16px;\}/);
  assert.match(css, /\.runs-list\.is-selecting \.runs-pick:has\(\.runs-check\) :is\(\.status-dot,\.status-ring\)\{display:none;\}/);
  for (const gone of ['.runs-row-prog', '.runs-stage', '.runs-rail', '.runs-row-runs', '.runs-members-chat > .runs-item::before']) {
    assert.equal(css.includes(gone), false, `${gone} has no rule`);
  }
});
