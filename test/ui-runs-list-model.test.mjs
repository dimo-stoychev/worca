// test/ui-runs-list-model.test.mjs — the Runs list model (ui/public/runs-list.mjs, runs redesign §3.1): the state
// words ⌘K and the Activity menu still read, times, Needs you, the sections (Needs you · Running · Recent), Show and
// Group by, groups and their members, the one status line, cost, and the DOM the list is built from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { rowTime, whenLabel, liveRowState, histRowState, schedRowState, countNeedsYou, needsYouItems, buildRunsModel, isRowSelected, isMemberOpen, renderRunsList, paintRings, dateBucket, DATE_BUCKETS, DAY_BUCKETS, dayBucket, isFolded, setFolded, listLine, groupRow, groupCostUsd, costTitle, memberCostUsd, memberLine } from '../ui/public/runs-list.mjs';
import { RUN_STATES } from '../src/shared/run-model.mjs';
import { icon } from '../ui/public/icons.mjs';
import * as RL from '../ui/public/runs-list.mjs';
import { checkRows } from './helpers/rows.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { cssRules } from './helpers/css-rules.mjs';

const NOW = new Date(2026, 8, 30, 15, 0).getTime();           // Wed Sep 30 2026, 15:00 local
const at = (d, h, m) => new Date(2026, 8, d, h, m).toISOString();
const liveIt = (runId, extra = {}) => ({
  runId, pipelineId: '', title: runId, status: 'running', ask: null, pauseReason: '', unread: false,
  step: '', failedStep: '', startedAt: at(30, 12, 34), groupKey: 'emp-00000001', groupName: 'Employee project',
  by: '', pr: null, checks: null, files: null, ...extra,
});
const histIt = (id, extra = {}) => ({
  id, projectKey: 'worca-00000002', title: id, status: 'done', pauseReason: null,
  startedAt: at(30, 11, 17), mtime: 0, groupName: 'worca-cc', by: '', pr: 'MERGED', checks: null, files: null, ...extra,
});
const rowsOf = (m) => m.sections.flatMap((s) => s.rows);
const keysOf = (m) => rowsOf(m).map((r) => r.key);
const doc = new JSDOM('<!doctype html><body></body>').window.document;

// Model-shaped rows for listLine: `row` a single run, `groupRowOf` a group whose current member is run `index`.
const row = (state, prog = null, extra = {}) => ({ kind: 'live', model: { state, word: RUN_STATES[state].word, line: '', progress: prog, pr: null, ...extra } });
function groupRowOf(state, index, stage) {
  const members = Array.from({ length: Math.max(index, 3) }, () => ({ state: 'waiting', progress: null }));
  const current = { state, progress: stage ? { mode: 'stages', label: stage } : null };
  members[index - 1] = current;
  return { kind: 'chain', groupKind: 'chain', members: members.map((m, i) => ({ model: m, title: `Slice ${i + 1}`, position: i + 1 })),
    model: { state, word: RUN_STATES[state].word, current, members, planning: null, pr: null, line: '' } };
}

test('rowTime: the clock today, the weekday this week, the date beyond', () => {
  assert.equal(rowTime(at(30, 11, 17), NOW), '11:17');
  assert.equal(rowTime('09:18:05', NOW), '09:18', 'a live run’s bare start time is today');
  assert.equal(rowTime(at(29, 10, 0), NOW), 'Tue');
  assert.equal(rowTime(at(12, 10, 0), NOW), 'Sep 12');
  assert.equal(rowTime(new Date(2025, 11, 3).toISOString(), NOW), 'Dec 3, 2025');
  assert.equal(rowTime('', NOW), '');
  assert.equal(rowTime('not a date', NOW), '');
  assert.equal(rowTime(0, NOW), '', 'mtime 0 (no updated_at) is unknown, not Jan 1, 1970');
});

test('live row states: questions name their step, pause reasons, a named failure, the step while running', () => {
  assert.deepEqual(liveRowState({ status: 'running', ask: { kind: 'workflow', step: '' } }),
    { icon: 'ask', word: 'Workflow review', detail: '' });
  assert.equal(liveRowState({ status: 'running', ask: { kind: 'workflow', step: 'Plan' } }).word, 'Plan review',
    'the mockup’s "Plan review"');
  assert.equal(liveRowState({ status: 'running', ask: { kind: 'gate', step: '' } }).word, 'Approval needed');
  assert.equal(liveRowState({ status: 'running', ask: { kind: 'questions', step: 'Plan' } }).word, 'Plan question');
  assert.equal(liveRowState({ status: 'running', ask: { kind: '', step: '' } }).word, 'Question');
  // D33: a plan ask names the decision, not "Plan question".
  assert.equal(liveRowState({ status: 'running', ask: { kind: 'plan', step: 'Plan' } }).word, 'Approve the plan');
  assert.equal(liveRowState({ status: 'paused', pauseReason: 'cost_pipeline' }).word, 'Cost limit');
  assert.equal(liveRowState({ status: 'paused', pauseReason: 'usage_limit', limitEngine: 'codex' }).word, 'OpenAI Codex usage limit', 'a usage limit names its engine');
  assert.equal(histRowState({ status: 'paused', pauseReason: 'usage_limit', limitEngine: 'claude' }).word, 'Claude Code usage limit');
  assert.equal(liveRowState({ status: 'paused', pauseReason: 'usage_limit' }).word, 'Usage limit', 'a limit that was not the engine\'s (OpenRouter) names none');
  assert.equal(liveRowState({ status: 'paused', pauseReason: null }).word, 'Paused');
  assert.equal(liveRowState({ status: 'paused', pauseReason: 'usage_limit', limitEngine: 'claude', limitNote: 'resets 18:00' }).detail, 'resets 18:00', 'a usage-limit pause carries its reset note');
  assert.equal(histRowState({ status: 'paused', pauseReason: 'usage_limit', limitNote: 'resets 18:00' }).detail, 'resets 18:00');
  assert.equal(liveRowState({ status: 'paused', pauseReason: 'usage_limit', limitEngine: 'claude' }).detail, '', 'no note: no detail');
  assert.equal(histRowState({ status: 'paused', pauseReason: 'usage_limit' }).detail, '');
  assert.equal(liveRowState({ status: 'paused', ask: { kind: 'form' } }).icon, 'paused',
    'a pause outranks the question, as statusPill does');
  assert.deepEqual(liveRowState({ status: 'error', failedStep: 'Tester' }), { icon: 'fail', word: 'Tester failed', detail: '' });
  assert.deepEqual(liveRowState({ status: 'running', step: 'Implement' }), { icon: 'run', word: 'Running', detail: 'Implement' });
  assert.equal(liveRowState({ status: 'running', step: '' }).detail, '', 'no step yet: the word stands alone');
  assert.equal(liveRowState({ status: 'starting' }).icon, 'start');
  assert.equal(liveRowState({ status: 'interrupted' }).word, 'Interrupted');
});

test('a finished headline is the glance’s: the PR first, then the review', () => {
  assert.equal(histRowState({ status: 'done', pr: 'MERGED' }).word, 'Merged');
  assert.equal(histRowState({ status: 'done', pr: 'OPEN' }).word, 'In review');
  assert.equal(histRowState({ status: 'done', pr: 'NONE', checks: 0, files: 3 }).word, 'Ready to ship');
  assert.equal(histRowState({ status: 'done', pr: 'NONE', checks: 2, files: 3 }).word, 'Ready to review');
  assert.equal(histRowState({ status: 'done', pr: 'NONE', checks: 0, files: 0 }).word, 'Finished');
  assert.equal(histRowState({ status: 'done', pr: 'PENDING', checks: 0, files: 3 }).word, 'Finished');
  assert.equal(histRowState({ status: 'done', pr: 'UNAVAILABLE', checks: 0, files: 3 }).word, 'Finished');
  assert.equal(histRowState({ status: 'completed', pr: 'NONE', checks: 0, files: 1 }).word, 'Ready to ship');
  assert.equal(histRowState({ status: 'failed' }).icon, 'fail', 'status synonyms map like histStatusMeta');
  assert.equal(histRowState({ status: 'stopped' }).icon, 'stop');
  assert.equal(histRowState({ status: 'interrupted' }).word, 'Interrupted');
});

test('P5: a workspace row reads like its glance — the Folder words for an all-Folder run, the git words for a mixed one', () => {
  const applied = { state: 'applied', counts: { added: 2, modified: 0, deleted: 0 } };
  assert.equal(histRowState({ status: 'done', target: 'workspace', workMode: 'folder', changes: applied }).word, 'Applied');
  // A mixed row (no workMode) carries its Folder members' rollup `changes`, yet its glance is the git one.
  assert.equal(histRowState({ status: 'done', target: 'workspace', changes: applied, pr: 'NONE', checks: 0, files: 3 }).word, 'Ready to ship');
  assert.equal(histRowState({ status: 'done', target: 'workspace', changes: applied }).word, 'Finished');
  assert.equal(histRowState({ status: 'done', workMode: 'folder', changes: applied }).word, 'Applied', 'a Folder project row is unchanged');
});

test('scheduled rows: a clock, what they wait for, and the link to their row on the Schedules page', () => {
  assert.deepEqual(schedRowState({ status: 'scheduled' }), { icon: 'scheduled', word: 'Scheduled', detail: '' });
  assert.equal(schedRowState({ status: 'scheduled', after: { kind: 'run', id: 'p1' } }).word, 'Waiting');
  assert.equal(schedRowState({ status: 'scheduled', queued: true }).word, 'Queued');
  assert.equal(schedRowState({ status: 'scheduled', retryAt: '2026-09-30T16:00:00Z' }).word, 'Retrying');
  assert.equal(schedRowState({ status: 'missed' }).word, 'Missed');
  assert.equal(schedRowState({ status: 'firing' }).word, 'Starting');
  const once = buildRunsModel({ scheduled: [{ id: 't1', title: null, status: 'scheduled', runAt: at(30, 17, 0), groupKey: 'g', groupName: 'G' }], now: NOW });
  assert.equal(once.sections[0].id, 'waiting', 'D10: a one-off ticket waits');
  assert.equal(once.sections[0].rows[0].href, '#schedules/t:t1', 'a one-off opens its own row');
  assert.equal(once.sections[0].rows[0].title, 'Scheduled run', 'a ticket title can be null');
  const series = buildRunsModel({ scheduled: [{ id: 't2', scheduleId: 's1', status: 'scheduled', runAt: at(30, 17, 0), groupKey: 'g', groupName: 'G' }], now: NOW });
  assert.equal(series.sections[0].id, 'recent', 'D10: a series occurrence stays in Recent');
  assert.equal(series.sections[0].rows[0].href, '#schedules/s:s1', 'a series occurrence opens its series');
  // A firing ticket's id IS its run's id (app.js:23648): once the run is live, it shows once.
  const firing = buildRunsModel({
    live: [liveIt('t3')],
    scheduled: [{ id: 't3', status: 'firing', runAt: at(30, 14, 59), groupKey: 'emp-00000001', groupName: 'Employee project' }],
    now: NOW,
  });
  assert.deepEqual(keysOf(firing), ['live:t3'], 'a firing ticket whose run is listed live is not repeated');
});

test('countNeedsYou agrees with the Needs you group, dedupe included', () => {
  const live = [
    { pipelineId: 'p1', status: 'paused', ask: false, unread: false },
    { pipelineId: '', status: 'running', ask: true, unread: false },
    { pipelineId: 'p3', status: 'error', ask: false, unread: false },
  ];
  const history = [{ id: 'p1', status: 'paused' }, { id: 'p9', status: 'paused' }, { id: 'p8', status: 'error' }];
  assert.equal(countNeedsYou({ live, history }), 3, 'p1 once, the question, and p9 (paused after a restart)');
});

test('isRowSelected: by run id, by project key and id, or by pipeline id', () => {
  const live = { kind: 'live', runId: 'r1', pipelineId: 'p1', projectKey: '' };
  const hist = { kind: 'hist', runId: '', pipelineId: 'p1', projectKey: 'k-00000001' };
  assert.equal(isRowSelected(live, { runId: 'r1', pipelineId: '', histKey: '' }), true);
  assert.equal(isRowSelected(hist, { runId: '', pipelineId: '', histKey: 'k-00000001/p1' }), true);
  assert.equal(isRowSelected(hist, { runId: 'r1', pipelineId: 'p1', histKey: '' }), true,
    'the live run acknowledged into its history row stays highlighted');
  assert.equal(isRowSelected({ kind: 'sched', runId: '', pipelineId: '', projectKey: '' }, { runId: '', pipelineId: '', histKey: '' }), false);
});

test('dateBucket: local midnights, the finish time for History, now for live, Upcoming for scheduled', () => {
  const t = (d, h) => new Date(2026, 8, d, h, 0).getTime();
  const b = (ms) => dateBucket({ kind: 'hist', activityMs: ms }, NOW);
  assert.equal(b(t(30, 0)), 'today');
  assert.equal(b(t(29, 23)), 'yesterday');
  assert.equal(b(t(29, 0)), 'yesterday');
  assert.equal(b(t(28, 23)), 'week');
  assert.equal(b(t(23, 0)), 'week', 'Previous 7 days: yesterday plus the six before it');
  assert.equal(b(t(22, 23)), 'month');
  assert.equal(b(new Date(2026, 7, 31, 0, 0).getTime()), 'month', 'Previous 30 days: 8 to 30 days ago');
  assert.equal(b(new Date(2026, 7, 30, 23, 0).getTime()), 'older');
  assert.equal(b(NaN), 'older', 'an unknown time files under Older, not Today');
  assert.equal(dateBucket({ kind: 'live' }, NOW), 'today');
  assert.equal(dateBucket({ kind: 'sched' }, NOW), 'upcoming');
  assert.deepEqual(DATE_BUCKETS.map(([id]) => id), ['upcoming', 'today', 'yesterday', 'week', 'month', 'older']);
  assert.deepEqual(DATE_BUCKETS.slice(1), [...DAY_BUCKETS], 'Runs adds Upcoming to the day sections Chats uses');
  assert.equal(dayBucket(t(28, 23), NOW), 'week');
});

test('Group by Date: Older starts folded; the person\'s fold record flips it either way', () => {
  const history = [histIt('a', { mtime: NOW - 60000 }), histIt('b', { mtime: new Date(2026, 6, 1).getTime() })];
  const sec = (collapsed) => buildRunsModel({ history, groupBy: 'date', collapsed, now: NOW }).sections;
  assert.deepEqual(sec(new Set()).map((s) => [s.id, s.collapsed]), [['date:today', false], ['date:older', true]]);
  const c = new Set();
  setFolded(c, 'date:older', false);
  assert.ok(c.has('date:older') && !isFolded(c, 'date:older'), 'opening Older records the difference from its default');
  assert.equal(sec(c).find((s) => s.id === 'date:older').collapsed, false);
  setFolded(c, 'date:older', true);
  setFolded(c, 'date:today', true);
  assert.deepEqual([...c], ['date:today'], 'folding back to the default drops the record; Today folds like before');
});

test('dateBucket: a DST day is still one day', () => {
  const prev = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    const now = new Date(2026, 9, 26, 10, 0).getTime();                // the Monday after clocks go back
    const b = (d, h) => dateBucket({ kind: 'hist', activityMs: new Date(2026, 9, d, h, 0).getTime() }, now);
    assert.equal(b(25, 0), 'yesterday', 'the 25-hour Sunday is all Yesterday');
    assert.equal(b(24, 23), 'week');
  } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; }
});


test('§3.1 sections: Needs you, Running, Recent; each run once; Recent pages at 20', () => {
  const live = [liveIt('ask', { run: { status: 'running', pendingQuestion: { kind: 'plan' }, steps: [] }, ask: { kind: 'plan' } }),
    liveIt('work', { run: { status: 'running', steps: [{ nodeId: 'n1', status: 'running' }], active: ['n1'] } })];
  const history = Array.from({ length: 25 }, (_, i) => histIt(`h${i}`, { mtime: NOW - i * 60000, run: { status: 'done' } }));
  const m = buildRunsModel({ live, history, now: NOW });
  assert.deepEqual(m.sections.map((s) => [s.id, s.rows.length]), [['needs', 1], ['running', 1], ['recent', 20]]);
  assert.equal(m.sections[2].more, 5);
  const keys = m.sections.flatMap((s) => s.rows.map((r) => r.key));
  assert.equal(new Set(keys).size, keys.length, 'each run appears once');
});

test('listLine: say each thing once (§3.1)', async () => {
  await checkRows([
    { name: 'needs section, single', run: () => assert.equal(listLine(row('needs-you', { mode: 'stages', label: 'Plan' }), { section: 'needs' }), 'Plan') },
    { name: 'running section, group', run: () => assert.equal(listLine(groupRowOf('working', 2, 'Build'), { section: 'running' }), 'Run 2 of 3 · Slice 2') },
    { name: 'recent, failed', run: () => assert.equal(listLine(row('failed', { mode: 'stages', label: 'Review' }), { time: 'Fri' }), 'Failed at Review · Fri') },
    { name: 'recent, merged with PR', run: () => assert.equal(listLine(row('merged', null, { pr: { id: 'merged', word: 'Merged' } }), { time: 'Fri' }), 'Fri') },
    { name: 'recent, waiting group', run: () => assert.equal(listLine(groupRowOf('waiting', 2, ''), {}), 'Run 2 of 3') },
    { name: 'waiting group names its current member\'s wait (D11)', run: () => {
      const g = groupRowOf('waiting', 2, '');
      g.model.current.line = 'Waiting · starts after run 1';
      assert.equal(listLine(g, {}), 'Run 2 of 3 · starts after run 1');
    } },
    { name: 'mixed, group needs you', run: () => assert.equal(listLine(groupRowOf('needs-you', 3, 'Plan'), {}), 'Run 3 asks you · A question needs an answer') },
    { name: 'needs section, paused group keeps its word', run: () => assert.equal(listLine(groupRowOf('paused', 2, 'Build'), { section: 'needs' }), 'Paused at run 2') },
    { name: 'a usage-limit pause keeps its reset note', run: () => assert.equal(listLine({ ...row('paused'), detail: 'resets 18:00', model: { ...row('paused').model, line: 'Paused · usage limit' } }, { section: 'needs' }), 'Paused · usage limit · resets 18:00') },
    { name: 'a PR that needs you (D31) reads In review', run: () => {
      assert.equal(listLine(row('needs-you', null, { prNeeds: true }), { section: 'needs' }), 'In review');
      assert.equal(listLine(row('needs-you', null, { prNeeds: true }), { time: 'Fri' }), 'In review · Fri');
    } },
  ]);
});

// Slice 16 (D16), group row plan: the group line now leads with where the group is (the board words) and reads the same in
// every section; the old short forms ("Run 2 · Build") are gone for groups.
test('s16 (R-qa-4): a chain\'s group line equals the checkpoint 217b540b4 output in every section', () => {
  const working = { status: 'running', steps: [{ nodeId: 'n1', status: 'running' }], active: ['n1'] };
  const paused = { status: 'paused' };
  for (const [name, one, two, modelLine, line] of [
    ['the paused run is current', { status: 'done' }, paused, 'Run 2 of 2 · paused', 'Paused at run 2'],
    ['the paused run is not current', working, paused, 'Run 1 of 2 · working', 'Run 2 paused'],
    ['not current, on a cost limit', working, { status: 'paused', pauseReason: 'cost_pipeline' }, 'Run 1 of 2 · working', 'Run 2 paused · Cost limit'],
  ]) {
    const row = groupRow({ id: 'feat_plain', groupKind: 'chain', title: 'Two runs', members: [
      { position: 1, title: 'Slice 1', pipelineId: 'u1', kind: 'hist', run: one },
      { position: 2, title: 'Slice 2', pipelineId: 'u2', kind: 'hist', run: two }] }, { now: NOW });
    assert.equal(row.model.line, modelLine, name);
    for (const section of ['needs', 'running', '']) assert.equal(listLine(row, { section }), line, `${name}, section "${section}"`);
  }
});

const LIVE3 = [liveIt('ask', { run: { status: 'running', pendingQuestion: { kind: 'plan' }, steps: [] }, ask: { kind: 'plan' } }),
  liveIt('w1', { run: { status: 'running', steps: [{ nodeId: 'n1' }], active: ['n1'] } }),
  liveIt('w2', { run: { status: 'running', steps: [{ nodeId: 'n1' }], active: ['n1'] } })];
const HIST5 = Array.from({ length: 5 }, (_, i) => histIt(`d${i}`, { run: { status: 'done' } }));

test('Show / Group by: counts, Running excludes ended runs, project grouping keeps Needs you on top', () => {
  const m = buildRunsModel({ live: LIVE3, history: HIST5, show: 'running', now: NOW });   // LIVE3: ask + 2 working; HIST5: 5 done
  assert.deepEqual(m.counts, { all: 8, needs: 1, running: 3, waiting: 0, finished: 5, ready: 5, archived: null });
  assert.deepEqual(m.sections.map((s) => s.id), ['running']);
  const p = buildRunsModel({ live: LIVE3, history: HIST5, groupBy: 'project', now: NOW });
  assert.equal(p.sections[0].id, 'needs');
  assert.ok(p.sections.slice(1).every((s) => s.id.startsWith('project:')));
  assert.equal(p.sections.flatMap((s) => s.rows).filter((r) => r.key === 'live:ask').length, 1, 'Needs you is not repeated in its project (D5)');
  const folded = buildRunsModel({ history: HIST5, groupBy: 'project', collapsed: new Set(['project:worca-00000002']), now: NOW });
  assert.equal(folded.sections[0].collapsed, true);
  assert.equal(folded.sections[0].count, 5);
  const d = buildRunsModel({ live: LIVE3, history: HIST5, groupBy: 'date', now: NOW });
  assert.deepEqual(d.sections.map((s) => s.id), ['needs', 'date:today']);
  const empty = renderRunsList(doc, buildRunsModel({ live: LIVE3, show: 'finished', now: NOW }));
  assert.equal(empty.at(-1).textContent, 'No finished runs yet.');
});

test('a history row whose run is listed live is not shown twice; the started-by filter keeps that person\'s rows', () => {
  const m = buildRunsModel({ live: [liveIt('r1', { pipelineId: 'p1' })], history: [histIt('p1', { status: 'running' }), histIt('p2')], now: NOW });
  assert.deepEqual(keysOf(m).sort(), ['hist:worca-00000002/p2', 'live:r1']);
  const mine = buildRunsModel({ live: [liveIt('mine', { by: 'ana' }), liveIt('theirs', { by: 'bo' })],
    history: [histIt('h1', { by: 'ana' }), histIt('h2', { by: 'bo' })], person: 'ana', now: NOW });
  assert.deepEqual(keysOf(mine).sort(), ['hist:worca-00000002/h1', 'live:mine']);
});

test('the label filter keeps runs with ANY chosen label; a group stays when one member matches; a row shows 2 chips then +N', () => {
  const m = buildRunsModel({ live: [liveIt('r1', { labels: ['needs demo'] }), liveIt('r2')],
    history: [histIt('h1', { labels: ['hotfix', 'spike'] }), histIt('h2', { labels: ['spike'] })], labels: ['hotfix', 'needs demo'], now: NOW });
  assert.deepEqual(keysOf(m).sort(), ['hist:worca-00000002/h1', 'live:r1']);
  const g = { id: 'grp_l', groupKind: 'user', title: 'Labelled', members: [
    { position: 1, title: 'A', pipelineId: 'g1', kind: 'hist', run: { status: 'done' } },
    { position: 2, title: 'B', pipelineId: 'g2', kind: 'hist', run: { status: 'done' } }] };
  const gm = buildRunsModel({ history: [histIt('g1', { labels: ['hotfix'] }), histIt('g2'), histIt('x')], groups: [g], labels: ['hotfix'], now: NOW });
  assert.deepEqual(keysOf(gm), ['chain:grp_l']);
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, buildRunsModel({ history: [histIt('h4', { labels: ['hotfix', 'needs demo', 'spike', 'release'] }), histIt('h0')], now: NOW })));
  const row4 = host.querySelector('.runs-item[data-row-key="hist:worca-00000002/h4"] .runs-row-labels');
  assert.equal(row4.querySelectorAll('.label-chip').length, 2);
  assert.equal(row4.querySelector('.label-more').textContent, '+2');
  assert.equal(row4.querySelector('.label-more').title, 'spike, release');
  assert.equal(host.querySelector('.runs-item[data-row-key="hist:worca-00000002/h0"] .runs-row-labels'), null);
});

test('Show = Ready to ship: finished git runs with no open PR, not Folder, no-project, in-review, merged or archived', () => {
  const pr = (state) => ({ url: 'https://github.com/o/r/pull/7', number: 7, state });
  const history = [
    histIt('h-ready', { run: { status: 'done' } }),
    histIt('h-closed', { run: { status: 'done', pr: pr('CLOSED') } }),
    histIt('h-open', { run: { status: 'done', pr: pr('OPEN') } }),
    histIt('h-merged', { run: { status: 'done', pr: pr('MERGED') } }),
    histIt('h-folder', { run: { status: 'done', workMode: 'folder', changes: null } }),
    histIt('h-none', { run: { status: 'done', workMode: 'none' } }),
    histIt('h-arch', { archived: true, run: { status: 'done' } }),
  ];
  const m = buildRunsModel({ live: [liveIt('r')], history, show: 'ready', now: NOW });
  assert.deepEqual(keysOf(m).sort(), ['hist:worca-00000002/h-closed', 'hist:worca-00000002/h-ready']);
  assert.equal(m.counts.ready, 2);
  assert.deepEqual(m.sections.map((s) => s.title), ['Ready to ship']);
  assert.equal(buildRunsModel({ live: [liveIt('r')], history, now: NOW }).counts.ready, 2, 'counted under Show = All too');
  assert.equal(renderRunsList(doc, buildRunsModel({ live: [liveIt('r')], show: 'ready', now: NOW })).at(-1).textContent, 'Nothing is ready to ship.');
});

test('an archived run reads "Archived" with its time under Show = Archived', () => {
  assert.equal(histRowState({ status: 'done', pr: 'MERGED', archived: true }).word, 'Archived');
  const m = buildRunsModel({ history: [histIt('h-arch', { archived: true, run: { status: 'done' } }), histIt('h-live')], show: 'archived', now: NOW });
  assert.deepEqual(keysOf(m), ['hist:worca-00000002/h-arch']);
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, m));
  assert.equal(host.querySelector('.runs-row-sub').textContent, 'Archived · 11:17');
  assert.equal(renderRunsList(doc, buildRunsModel({ live: [liveIt('r')], show: 'archived', now: NOW })).at(-1).textContent, 'No archived runs.');
});

test('a chain member that needs you raises its group row into Needs you (needs before the fold)', () => {
  const live = [liveIt('m2', { pipelineId: 'p2', run: { status: 'running', pendingQuestion: { kind: 'gate' }, steps: [] }, ask: { kind: 'gate' } })];
  const groups = [{ id: 'p:p1', groupKind: 'chain', title: 'Chain', members: [
    { position: 1, title: 'One', pipelineId: 'p1', kind: 'hist', run: { status: 'done' } },
    { position: 2, title: 'Two', pipelineId: 'p2', runId: 'm2', kind: 'live', run: { status: 'running', pendingQuestion: { kind: 'gate' }, steps: [] } }] }];
  for (const show of ['all', 'needs']) {
    const m = buildRunsModel({ live, groups, show, now: NOW });
    assert.deepEqual(m.sections[0].rows.map((r) => r.key), ['chain:p:p1'], show);
  }
  assert.equal(countNeedsYou({ live: [{ pipelineId: 'p2', status: 'running', ask: true }] }), 1);
});

test('a sequence group row folds its runs and its waiting tickets, and a waiting member\'s href is #group/seq_…', () => {
  // Plan 04 C10: app.js runsGroupItem sends a waiting member's href as the sequence's own page and marks its ticket.
  const wait = (n) => ({ position: n, title: `Run ${n}`, pipelineId: null, ticketId: `t${n}`, kind: 'sched', href: '#group/seq_1',
    run: { ticket: { status: 'scheduled', runAt: null, after: { index: n - 1 }, held: false, sequence: true } } });
  const groups = [{ id: 'seq_1', groupKind: 'sequence', title: 'Invites', members: [
    { position: 1, title: 'Run 1', pipelineId: 'p1', runId: 'r1', kind: 'live', href: '#running/r1', run: { status: 'running' } }, wait(2), wait(3)] }];
  const scheduled = [2, 3].map((n) => ({ id: `t${n}`, title: `Run ${n}`, status: 'scheduled', after: { kind: 'run', id: `p${n - 1}` }, groupKey: 'g', groupName: 'G' }));
  const m = buildRunsModel({ live: [liveIt('r1', { pipelineId: 'p1' })], scheduled, groups, now: NOW });
  assert.deepEqual(keysOf(m), ['chain:seq_1'], 'one group row: the run and both waiting tickets fold into it');
  const g = rowsOf(m)[0];
  assert.deepEqual([g.groupKind, g.href, g.count], ['sequence', '#group/seq_1', '0/3']);
  assert.deepEqual(g.members.map((mb) => [mb.href, mb.model.state, mb.model.line, mb.model.actions]), [
    ['#running/r1', 'starting', 'Starting', ['stop']],
    ['#group/seq_1', 'waiting', 'Waiting · starts after run 1', []],
    ['#group/seq_1', 'waiting', 'Waiting · starts after run 2', []]]);
  // A finished sequence that will not open its own PR offers Create PR, as a chain does; one that will reads Opening.
  const done = (n) => ({ position: n, title: `Run ${n}`, pipelineId: `p${n}`, kind: 'hist', run: { status: 'done' } });
  const finished = { id: 'seq_2', groupKind: 'sequence', title: 'Done', members: [done(1), done(2)] };
  assert.deepEqual([groupRow(finished, { now: NOW }).model.state, groupRow(finished, { now: NOW }).model.actions], ['ready', ['ship']]);
  const opening = groupRow({ ...finished, opens: { mode: 'one', opensItself: true } }, { now: NOW }).model;
  assert.deepEqual([opening.state, opening.line, opening.actions], ['working', 'Opening its pull request', []]);
  // A skipped run is settled: [done, skipped, done] reads ready, "2 of 3 done".
  const skipped = { id: 'seq_3', groupKind: 'sequence', title: 'Skip', source: 'main',
    members: [done(1), { ...done(2), run: { status: 'failed' }, skipped: true, canPr: false }, done(3)] };
  const sk = groupRow(skipped, { now: NOW });
  assert.deepEqual([sk.model.state, sk.model.line, sk.source], ['ready', 'Ready to ship · 2 of 3 done', 'main']);
  assert.deepEqual(groupRow({ ...finished, groupKind: 'chain' }, { now: NOW }).model.actions, ['ship']);
});

test('a growing sequence\'s row reads Planning while its planning run works, then counts its build runs (chat flow C15)', () => {
  // app.js runsGroupItem passes the server group's `grow` and its planning member's `plans: true` on.
  const planner = (status) => ({ position: 1, title: 'Plan accounts', pipelineId: 'p1', kind: 'hist', plans: true, run: { status } });
  const wait = (n) => ({ position: n, title: `Build ${n}`, pipelineId: null, ticketId: `t${n}`, kind: 'sched', href: '#group/seq_g',
    run: { ticket: { status: 'scheduled', runAt: null, after: n > 2 ? { index: n - 2 } : null, held: false, sequence: true } } });
  const before = { id: 'seq_g', groupKind: 'sequence', title: 'Accounts', grow: { state: 'pending', workflowId: 'wf_build_plan' },
    members: [{ ...planner('running'), kind: 'live', runId: 'r1', href: '#running/r1' }] };
  const b = groupRow(before, { now: NOW });
  assert.deepEqual([b.count, b.model.count.done, b.model.count.total, b.model.line], ['Planning', 0, 0, 'Planning · starting']);
  assert.equal(listLine(b), 'Planning · Plan accounts');
  assert.deepEqual(b.grow, before.grow, 'the row keeps the grow');
  // The planning run finished; its plans are not runs yet: the row still works, at Planning.
  const growing = groupRow({ ...before, members: [planner('done')] }, { now: NOW });
  assert.deepEqual([growing.model.state, growing.count, growing.model.line], ['working', 'Planning', 'Planning']);
  // A planning run that was stopped reads like a growth stop.
  const halted = groupRow({ ...before, members: [planner('stopped')] }, { now: NOW });
  assert.deepEqual([halted.model.state, halted.model.line], ['stopped', 'Stopped at its planning run']);
  const grown = { ...before, grow: { state: 'done', workflowId: 'wf_build_plan', plans: 2 }, members: [planner('done'),
    { position: 2, title: 'Build 2', pipelineId: 'p2', kind: 'live', runId: 'r2', href: '#running/r2', run: { status: 'running' } }, wait(3)] };
  const g = groupRow(grown, { now: NOW });
  assert.deepEqual([g.count, g.model.line, listLine(g)], ['0/2', 'Run 1 of 2 · starting', 'Run 1 of 2 · Starting'],
    'the planning run is not one of the runs counted');
  const finished = { ...grown, members: [planner('done'), { ...grown.members[1], kind: 'hist', run: { status: 'done' } },
    { position: 3, title: 'Build 3', pipelineId: 'p3', kind: 'hist', run: { status: 'error' } }] };
  assert.deepEqual([groupRow(finished, { now: NOW }).model.line], ['Run 2 of 2 · failed']);
  // A growth stop: the planning run is done, nothing became a run. The row is stopped at its planning run.
  const stop = { position: 1, title: 'Plan accounts', reason: 'open-plans', waiting: 0, alsoSkips: [], ticketId: 't1' };
  const held = { ...before, stop, grow: { state: 'held', reason: 'open-plans', plans: 2, open: [{ id: 'b', title: 'B' }] }, members: [planner('done')] };
  const s = groupRow(held, { now: NOW });
  assert.deepEqual([s.model.state, s.count, s.model.line], ['stopped', 'Planning', 'Stopped at its planning run']);
  assert.equal(listLine(s, { time: '14:59' }), '“Plan accounts” has plans with open points · 14:59');
  // A build run that needs you through its PR is named by its build number; the expanded rows number build runs only.
  const failing = { url: 'https://github.com/acme/web/pull/821', number: 821, state: 'OPEN', checks: { state: 'failing', total: 12, failed: 3, pending: 0 } };
  const asks = { ...grown, members: [planner('done'), { ...grown.members[1], kind: 'hist', run: { status: 'done', pr: failing } },
    { position: 3, title: 'Build 3', pipelineId: 'p3', kind: 'live', runId: 'r3', href: '#running/r3', run: { status: 'running', steps: [{ nodeId: 'build', status: 'start' }] } }] };
  assert.equal(listLine(groupRow(asks, { now: NOW }), { section: 'needs' }), 'Run 1 needs you · Checks failing');
  const ended = { ...grown, members: grown.members.map((m, i) => ({ ...m, pipelineId: `p${i + 1}`, ticketId: null, kind: 'hist', run: { status: 'done' } })) };
  const model = buildRunsModel({ history: [histIt('p1'), histIt('p2'), histIt('p3')], groups: [ended], toggled: new Map([['chain:seq_g', true]]), now: NOW });
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, model));
  assert.deepEqual([...host.querySelectorAll('.runs-members .runs-row-title')].map((t) => t.textContent), ['Plan accounts', '1 · Build 2', '2 · Build 3'],
    'the planning run has no number');
  // A plain sequence reads as before.
  const plain = { ...grown, grow: null, members: grown.members.map(({ plans: _, ...m }) => m) };
  assert.deepEqual([groupRow(plain, { now: NOW }).count, groupRow(plain, { now: NOW }).model.line], ['1/3', 'Run 2 of 3 · starting']);
});

test('one ship flow (D8): a kept all-done chain without PRs adds 0 to Needs you', () => {
  const history = [histIt('k1', { pr: null, run: { status: 'done' } }), histIt('k2', { pr: null, run: { status: 'done' } })];
  const groups = [{ id: 'p:k1', groupKind: 'chain', title: 'Kept', members: [
    { position: 1, title: 'One', pipelineId: 'k1', kind: 'hist', run: { status: 'done' } },
    { position: 2, title: 'Two', pipelineId: 'k2', kind: 'hist', run: { status: 'done' } }] }];
  const m = buildRunsModel({ history, groups, now: NOW });
  assert.equal(m.counts.needs, 0);
  assert.equal(m.sections.some((sec) => sec.id === 'needs'), false);
  assert.equal(groupRow(groups[0], { now: NOW }).model.state, 'ready', 'it reads Ready to ship');
  assert.equal(countNeedsYou({ history: history.map((h) => ({ id: h.id, status: h.status, pr: null })) }), 0);
});

test('a finished run whose PR fails checks needs you (D31): Needs you, the badge count, Finished under Show', () => {
  const pr = { url: 'https://github.com/o/r/pull/781', number: 781, state: 'OPEN', checks: { state: 'failing', total: 12, failed: 3, pending: 0 } };
  const m = buildRunsModel({ history: [histIt('h1', { run: { status: 'done', pr } })], now: NOW });
  assert.deepEqual(m.sections.map((s) => s.id), ['needs']);
  assert.equal(m.counts.finished, 1);
  assert.equal(m.counts.running, 0);
  assert.equal(countNeedsYou({ history: [{ id: 'h1', status: 'done', pr }] }), 1);
  assert.equal(needsYouItems({ history: [{ id: 'h1', status: 'done', pr: { ...pr, fixing: true } }] }).history.length, 0, 'a live fix run: not counted');
});

test('run 3 (D3): every group row links its own page — #group/… for a chain or a user group', () => {
  const g = groupRow({ id: 'p:p0', groupKind: 'chain', title: 'C', members: [
    { position: 1, pipelineId: 'p0', runId: 'r1', kind: 'live', href: '#running/r1', run: { status: 'running' } }] }, { now: NOW });
  assert.equal(g.href, '#group/p%3Ap0', 'not the current member\'s #running/r1');
  const u = groupRow({ id: 'g_1', groupKind: 'user', title: 'U', members: [{ position: 1, pipelineId: 'u1', kind: 'hist', run: { status: 'done' } }] }, { now: NOW });
  assert.equal(u.href, '#group/g_1');
});

test('selection is two levels: the group row on its own page, member-open while a member runs', () => {
  const row = { kind: 'chain', groupId: 'feat_1', memberKeys: new Set(['p:p1', 'r:r2']) };
  assert.equal(isRowSelected(row, { groupId: 'feat_1' }), true);
  assert.equal(isRowSelected(row, { runId: 'r2', pipelineId: 'p2' }), false);
  assert.equal(isMemberOpen(row, { runId: 'r2', pipelineId: 'p2' }), true);
  assert.equal(isMemberOpen(row, { groupId: 'feat_1' }), false);
  assert.equal(isMemberOpen({ kind: 'hist', pipelineId: 'p1' }, { pipelineId: 'p1' }), false);
  assert.equal(isRowSelected({ kind: 'hist', pipelineId: 'p1', projectKey: 'k' }, { pipelineId: 'p1', groupId: 'feat_1' }), false,
    'while a group page is open no run row is selected');
});

test('dateBucket: an ended group files under its latest member\'s time, a working group under Today', () => {
  const tenDays = new Date(2026, 8, 20, 10, 0).getTime();
  const merged = { url: 'https://github.com/o/r/pull/1', number: 1, state: 'MERGED' };
  const old = { id: 'grp_m', groupKind: 'chain', title: 'Old chain', members: [1, 2].map((i) => (
    { position: i, title: `S${i}`, pipelineId: `m${i}`, kind: 'hist', run: { status: 'done', pr: merged } })) };
  const working = { id: 'p:w1', groupKind: 'chain', title: 'Busy', members: [
    { position: 1, pipelineId: 'w1', runId: 'rw', kind: 'live', run: { status: 'running', steps: [{ nodeId: 'n' }], active: ['n'] } },
    { position: 2, ticketId: 'tw', kind: 'sched', run: { ticket: { status: 'scheduled', runAt: null } } }] };
  const ready = { id: 'grp_r', groupKind: 'user', title: 'Shipped', members: [{ position: 1, title: 'R', pipelineId: 'r1', kind: 'hist', run: { status: 'done' } }] };
  const m = buildRunsModel({ live: [liveIt('rw', { pipelineId: 'w1' })],
    history: [histIt('m1', { mtime: tenDays }), histIt('m2', { mtime: tenDays - 3600000 }), histIt('r1', { mtime: NOW - 60000 })],
    groups: [old, working, ready], groupBy: 'date', now: NOW });
  const where = (key) => m.sections.find((s) => s.rows.some((r) => r.key === key)).id;
  assert.equal(where('chain:grp_m'), 'date:month');
  assert.equal(where('chain:p:w1'), 'date:today');
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, buildRunsModel({ history: [histIt('r1', { mtime: NOW - 60000 })], groups: [ready], now: NOW })));
  assert.equal(host.querySelector('.runs-item[data-row-key="chain:grp_r"] > a.runs-row > .runs-row-sub').textContent, `1 run done · Ready to ship · ${rowTime(NOW - 60000, NOW)}`);
});

test('an unknown run lists with the finished runs, not under Ready to ship, with the muted line', () => {
  const mtime = NOW - 60000;
  const unknown = histIt('u1', { mtime, pr: 'UNKNOWN', files: 2, checks: 0, run: { status: 'done', prUnknown: true } });
  const ready = histIt('r1', { mtime: mtime - 1000, pr: 'NONE', files: 2, checks: 0, run: { status: 'done' } });
  const model = (show, over = {}) => buildRunsModel({ history: [unknown, ready], show, now: NOW, ...over });
  assert.deepEqual(rowsOf(model('ready')).map((r) => r.pipelineId), ['r1'], 'the Show filter');
  assert.deepEqual([model('all').counts.ready, model('all').counts.finished], [1, 2], 'the counts');
  assert.deepEqual(rowsOf(model('finished')).map((r) => r.pipelineId).sort(), ['r1', 'u1']);
  assert.deepEqual(model('all').sections.map((s) => [s.id, s.rows.length]), [['recent', 2]], 'listed with the finished runs');
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, model('all')));
  const lines = [...host.querySelectorAll('.runs-row-sub')].map((n) => [n.textContent.split(' · ')[0], n.classList.contains('tone-muted')]);
  assert.deepEqual(lines, [['PR status unknown', true], ['Ready to ship', false]]);
  const dot = host.querySelector('.runs-item .status-dot');
  assert.deepEqual([dot.classList.contains('is-grey'), dot.classList.contains('has-ic'), dot.innerHTML.includes('stroke-dasharray')], [true, true, true],
    'the muted unknown icon');
  assert.doesNotMatch(host.querySelector('.runs-item').textContent, /Ready/);
  assert.equal(histRowState({ status: 'done', pr: 'UNKNOWN', files: 2, checks: 0 }).word, 'PR status unknown');

  // A finished group with one unread run is neither shown nor counted as Ready to ship.
  const group = { id: 'grp_u', groupKind: 'user', title: 'Shipped', members: [
    { position: 1, title: 'A', pipelineId: 'r1', kind: 'hist', run: { status: 'done' } },
    { position: 2, title: 'B', pipelineId: 'u1', kind: 'hist', run: { status: 'done', prUnknown: true } }] };
  assert.deepEqual([model('ready', { groups: [group] }).counts.ready, rowsOf(model('ready', { groups: [group] })).length], [0, 0]);
  const g = model('finished', { groups: [group] });
  const el = doc.createElement('div');
  el.append(...renderRunsList(doc, g));
  const sub = el.querySelector('.runs-item[data-row-key="chain:grp_u"] > a.runs-row > .runs-row-sub');
  assert.equal(sub.textContent, `2 runs done · PR status unknown · ${rowTime(mtime, NOW)}`);
  assert.equal(sub.classList.contains('tone-muted'), true);
  assert.equal(rowsOf(g)[0].model.word, 'Finished');
});

test('D29: an all-waiting chain in Waiting is open; the person\'s toggle wins; an all-merged chain starts closed', () => {
  const waiting = { id: 'p:x', groupKind: 'chain', title: 'Later', members: [1, 2, 3].map((i) => (
    { position: i, ticketId: `tx${i}`, kind: 'sched', run: { ticket: { status: 'scheduled', runAt: null } } })) };
  const scheduled = [1, 2, 3].map((i) => ({ id: `tx${i}`, status: 'scheduled', runAt: at(30, 21, 0), groupKey: 'g', groupName: 'G' }));
  const m = buildRunsModel({ scheduled, groups: [waiting], now: NOW });
  assert.equal(m.sections.find((s) => s.id === 'waiting').rows[0].open, true, 'D10: a group whose next member waits is in Waiting');
  assert.equal(buildRunsModel({ scheduled, groups: [waiting], toggled: new Map([['chain:p:x', false]]), now: NOW }).sections[0].rows[0].open, false);
  const merged = { url: 'https://github.com/o/r/pull/1', number: 1, state: 'MERGED' };
  const done = { id: 'p:y', groupKind: 'chain', title: 'Done', members: [1, 2].map((i) => (
    { position: i, pipelineId: `y${i}`, kind: 'hist', run: { status: 'done', pr: merged } })) };
  assert.equal(rowsOf(buildRunsModel({ history: [histIt('y1'), histIt('y2')], groups: [done], now: NOW }))[0].open, false);
});

const CHAIN_WITH_FAILED_MEMBER = { id: 'grp_x', groupKind: 'chain', title: 'Chain', members: [
  { position: 1, title: 'One', pipelineId: 'good', kind: 'hist', run: { status: 'done' } },
  { position: 2, title: 'Two', pipelineId: 'bad', kind: 'hist', run: { status: 'error' } },
  { position: 3, title: 'Three', ticketId: 't3', kind: 'sched', run: { ticket: { status: 'scheduled', runAt: null } } }] };

test('rows, members and symbols: Needs you / Failed draw the "?" / "!" symbol, never a ring or a plain dot; every row has the right column and tail', () => {
  const m = buildRunsModel({ live: [liveIt('ask', { run: { status: 'running', pendingQuestion: { kind: 'plan' }, steps: [] } })],
    history: [histIt('bad', { run: { status: 'error' } })], groups: [CHAIN_WITH_FAILED_MEMBER],
    toggled: new Map([[`chain:${CHAIN_WITH_FAILED_MEMBER.id}`, true]]), now: NOW });
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, m));
  const symbolStates = [...host.querySelectorAll('.runs-pick .status-dot')].filter((x) => ['needs-you', 'failed'].includes(x.dataset.state));
  assert.ok(symbolStates.length >= 3);
  for (const d of symbolStates) {
    const s = d.querySelector('svg.status-sym');
    assert.ok(s, `${d.dataset.state} has its symbol`);
    assert.equal(s.getAttribute('width'), '12');
    assert.equal(d.getAttribute('aria-label'), d.dataset.state === 'failed' ? 'Failed' : 'Needs you');
  }
  assert.ok(host.querySelector('.runs-members .runs-item[data-level="member"] .status-dot[data-state="failed"] svg.status-sym'));
  for (const item of host.querySelectorAll('.runs-item:not(.is-group)')) {
    assert.ok(item.querySelector(':scope > a.runs-row > .runs-row-right'), 'every row has the right column');
    assert.ok(item.querySelector(':scope > .runs-row-tail > .runs-more'), 'every row has the ⋯ tail');
  }
  const g = host.querySelector('.runs-item[data-row-key="chain:grp_x"]');
  assert.equal(g.querySelector(':scope > a.runs-row').getAttribute('href'), '#group/grp_x');
  assert.equal(g.querySelector(':scope > a.runs-row .runs-count'), null, 'the group row has no count: its line says where it is');
  assert.equal(g.querySelector(':scope > a.runs-row .runs-row-lead').textContent, 'Run 2 failed', 'the failed member leads the line');
  assert.deepEqual([...g.querySelectorAll('.runs-members .runs-row-title')].map((t) => t.textContent), ['1 · One', '2 · Two', '3 · Three']);
  assert.equal(g.querySelector(':scope > .runs-row-tail .runs-expand').getAttribute('aria-expanded'), 'true');
  assert.equal(g.querySelector(':scope > a.runs-row').dataset.memberKeys.split(' ').sort().join(' '), 'p:bad p:good t:t3',
    'the row carries its member keys so the selection repaint can rebuild them from the DOM');
  assert.equal(g.querySelector(':scope > a.runs-row').dataset.groupId, 'grp_x', 'and its group id (D4)');
});

test('a working group row with its runs shown says no more than its title; no row draws a bar, a line of runs or a stage block', () => {
  const chain = { id: 'p:c1', groupKind: 'chain', title: 'Chain', members: [
    { position: 1, pipelineId: 'p1', runId: 'r1', kind: 'live', run: { status: 'running', steps: [{ nodeId: 'n' }], active: ['n'] } },
    { position: 2, ticketId: 't2', kind: 'sched', run: { ticket: { status: 'scheduled', runAt: null } } }] };
  const m = buildRunsModel({ live: [liveIt('r1', { pipelineId: 'p1' }), liveIt('r9', { run: { status: 'running', steps: [{ nodeId: 'n' }], active: ['n'] } })],
    scheduled: [{ id: 't2', status: 'scheduled', after: 'p1', groupKey: 'emp-00000001', groupName: 'Employee project' }],
    groups: [chain], now: NOW });
  assert.deepEqual(keysOf(m), ['chain:p:c1', 'live:r9']);
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, m));
  const g = host.querySelector('.runs-item[data-row-key="chain:p:c1"]');
  assert.equal(g.querySelector(':scope > a.runs-row .runs-count'), null, 'no count on a group row');
  assert.equal(g.querySelector(':scope > a.runs-row > .runs-row-sub'), null, 'open and working: its runs say the rest');
  assert.equal(g.querySelector(':scope > .runs-pick > .status-ring').dataset.form, 'working');
  assert.equal(listLine(rowsOf(m)[0]), 'Run 1 of 2', 'folded, it would say where it is');
  for (const gone of ['.runs-row-runs', '.runs-row-prog', '.runs-stage', '.run-prog-track']) assert.equal(host.querySelector(gone), null, gone);
  assert.ok(host.querySelector('.runs-item[data-row-key="live:r9"] > .runs-pick > .status-ring.is-working'));
});

test('§2.4 cost: a row says its own cost, a group its total; live cost counts; the total never goes down', () => {
  assert.equal(costTitle({ kind: 'hist', cost: 1.234 }), 'Cost $1.23');
  assert.equal(costTitle({ kind: 'hist', cost: null }), 'Cost unknown');
  const memo = {};
  const g = { cost: { usd: 2, byPipeline: { p1: 1.5, p2: 0.5 } } };
  assert.equal(groupCostUsd(g, { p2: 0.9 }, memo), 2.4, 'a live member counts at its live cost');
  assert.equal(groupCostUsd(g, { p2: 0 }, memo), 2.4, 'a resumed run reading $0 does not pull it down');
  assert.equal(groupCostUsd(g, { p3: 0.3 }), 2.3, 'a live member not yet in byPipeline counts');
  assert.equal(groupCostUsd({ members: [{ cost: 1 }, { cost: 0.5 }] }), 1.5, 'a plain chain sums its members');
  assert.equal(costTitle({ kind: 'chain', costUsd: 2.4 }), 'Group total $2.40');
  assert.equal(costTitle({ kind: 'chat', cost: 0.4 }), '');
  assert.equal(costTitle({ kind: 'chat-group', costUsd: 0.4 }), '');
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, buildRunsModel({ history: [histIt('h1', { cost: 1.23 })], now: NOW })));
  assert.equal(host.querySelector('a.runs-row').title, 'Cost $1.23');
});

test('groupRow counts its members in the bar and the count; rows carry data-line', () => {
  const NOW = Date.parse('2026-10-18T12:00:00Z');
  const done = { status: 'done', endReached: true };
  const g = { id: 'grp_1', groupKind: 'chain', title: 'Run tags',
    members: [
      { position: 1, title: 'Store tags', pipelineId: 'p1', kind: 'hist', run: done, memo: {} },
      { position: 2, title: 'Run tags', pipelineId: 'p2', kind: 'hist', run: { ticket: { status: 'scheduled', runAt: null, after: { index: 1 } } }, memo: {} },
    ] };
  const row = groupRow(g, { now: NOW });
  assert.equal(row.count, '1/2');
  assert.equal(row.model.progress.total, 2, '2 members in the bar');
  assert.equal('planning' in row, false, 'a group row has no planning run');
  const doc = new JSDOM('<!doctype html><body></body>').window.document;
  const host = doc.createElement('div');
  // A group row is placed only through one of its listed members (buildRunsModel's groupOf), so list p1.
  const history = [{ id: 'p1', projectKey: 'acme', title: 'Store tags', status: 'done', run: done, mtime: NOW - 60000 }];
  host.append(...renderRunsList(doc, buildRunsModel({ live: [], history, scheduled: [], groups: [g], now: NOW })));
  const a = host.querySelector('.runs-row[data-row-key="chain:grp_1"]');
  assert.ok(a, 'the group row is listed');
  assert.equal(a.dataset.line, row.model.line);
});

test('D23: a History row whose Watch PR stopped for a person lists under Needs you; a live fix round does not', () => {
  const pr = { url: 'https://github.com/o/r/pull/781', number: 781, state: 'OPEN' };
  const FAIL = { state: 'failing', total: 12, failed: 3, pending: 0 };
  assert.equal(needsYouItems({ history: [{ id: 'h1', status: 'done', pr, watch: { status: 'needs-person', reason: 'cap', fixRuns: 3 } }] }).history.length, 1);
  assert.equal(needsYouItems({ history: [{ id: 'h1', status: 'done', pr: { ...pr, checks: FAIL }, watch: { status: 'fixing' } }] }).history.length, 0);
});
test('renderRunsList: loading, offline-empty and the retry note (§5a.2)', () => {
  const empty = buildRunsModel({ now: NOW });
  const text = (out) => out.map((e) => `${e.className}|${e.textContent}`);
  assert.deepEqual(text(renderRunsList(doc, empty, { loading: true })), ['runs-note runs-loading|Loading runs…']);
  assert.deepEqual(text(renderRunsList(doc, empty, { offline: true })), ["runs-note runs-offline|The runs show here once Worca's server is reachable again."]);
  assert.deepEqual(text(renderRunsList(doc, empty, {})), ['runs-note|No runs yet.']);
  const [, err] = renderRunsList(doc, empty, { note: 'Could not load finished runs: boom.', retry: true });
  assert.equal(err.querySelector('button[data-runs-retry]').textContent, 'Try again');
  const full = buildRunsModel({ history: [{ id: 'p1', projectKey: 'k', title: 'A', status: 'done', run: { status: 'done' } }], now: NOW });
  assert.equal(renderRunsList(doc, full, { loading: true, offline: true }).filter((e) => /runs-(loading|offline)/.test(e.className)).length, 0,
    'rows on screen: no loading or offline note (the banner says it)');
  const needs = buildRunsModel({ history: [{ id: 'p1', projectKey: 'k', title: 'A', status: 'done', run: { status: 'done' } }], show: 'needs', now: NOW });
  assert.deepEqual(text(renderRunsList(doc, needs, { loading: true, offline: true })), ['runs-note|Nothing needs you.'],
    'a Show-filtered empty view with rows elsewhere keeps its own note');
});

const GH = (n, more = {}) => ({ state: 'OPEN', url: `https://github.com/o/r/pull/${n}`, number: n, isDraft: false, mergeable: 'UNKNOWN', ...more });
const AZ = { state: 'CLOSED', url: 'https://dev.azure.com/acme/P/_git/api/pullrequest/5', number: 5, isDraft: false, mergeable: 'UNKNOWN' };

test('renderRunsList: #784’s PR states are the chip’s words — one PR indicator per row', () => {
  const cases = {
    draft: [GH(1, { isDraft: true }), 'is-draft', 'Draft'],
    open: [GH(2), 'is-ready', 'Ready'],
    conflict: [GH(3, { mergeable: 'CONFLICTING' }), 'is-conflicts', 'Conflicts'],
    draftConflict: [GH(4, { isDraft: true, mergeable: 'CONFLICTING' }), 'is-conflicts', 'Conflicts'],
    merged: [GH(5, { state: 'MERGED' }), 'is-merged', 'Merged'],
    closed: [GH(6, { state: 'CLOSED' }), 'is-closed', 'Closed'],
    abandoned: [AZ, 'is-closed', 'Abandoned'],
  };
  const history = [...Object.entries(cases).map(([id, [pr]]) => histIt(`h-${id}`, { run: { status: 'done', pr } })),
    histIt('h-none', { pr: 'NONE', run: { status: 'done', pr: null } })];
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, buildRunsModel({ history, now: NOW })));
  for (const [id, [, cls, word]] of Object.entries(cases)) {
    const row = host.querySelector(`a.runs-row[data-pipeline-id="h-${id}"]`);
    const chips = row.querySelectorAll('.runs-pr');
    assert.equal(chips.length, 1, `${id}: exactly one PR indicator`);
    assert.ok(chips[0].classList.contains(cls), `${id}: ${cls}`);
    assert.equal(chips[0].querySelector('.runs-pr-word').textContent, word);
  }
  assert.equal(host.querySelector('a.runs-row[data-pipeline-id="h-none"] .runs-pr'), null, 'no PR: no chip');
});

test('renderRunsList: a workspace run’s chip names its most urgent member PR and their count', () => {
  const ws = (memberPrs) => ({ status: 'done', pr: GH(1), memberPrs });
  const history = [histIt('ws3', { run: ws([GH(1), GH(2, { state: 'MERGED' }), GH(3, { mergeable: 'CONFLICTING' })]) }),
    histIt('ws1', { run: ws([GH(1)]) })];
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, buildRunsModel({ history, now: NOW })));
  const chip = (id) => host.querySelector(`a.runs-row[data-pipeline-id="${id}"] .runs-pr`);
  assert.equal(chip('ws3').querySelector('.runs-pr-word').textContent, 'Conflicts · 3 PRs');
  assert.ok(chip('ws3').classList.contains('is-conflicts'), 'the most urgent state colours the chip');
  assert.match(chip('ws3').title, /^3 pull requests · Conflicts with the base branch/);
  assert.equal(chip('ws1').querySelector('.runs-pr-word').textContent, 'Ready', 'one member PR: no count');
});

test('Needs you: a workspace run with a conflicting member PR is listed and counted once (D11)', () => {
  const conflicting = [GH(1), GH(2, { mergeable: 'CONFLICTING' })];
  const m = buildRunsModel({ history: [histIt('wsc', { run: { status: 'done', pr: GH(1), memberPrs: conflicting } })], now: NOW });
  const row = rowsOf(m).find((r) => r.pipelineId === 'wsc');
  assert.deepEqual([row.model.state, row.needs], ['needs-you', true], 'the row state and the section agree');
  // The badge reads raw History rows (state.historyAll): members[].pr, not memberPrs.
  const raw = { id: 'wsc', status: 'done', pr: GH(1), members: conflicting.map((pr, i) => ({ memberKey: `m${i}`, pr })) };
  assert.equal(countNeedsYou({ live: [], history: [raw] }), 1);
  assert.equal(countNeedsYou({ live: [], history: [{ ...raw, members: [{ memberKey: 'm0', pr: GH(1) }] }] }), 0, 'nothing wrong: not counted');
});

test('style.css: the chip colours #784’s states from tokens; the glyph rules are gone', () => {
  const css = readStyleCss();
  const colours = { 'is-draft': '--ink-2', 'is-ready': '--green-ink', 'is-merged': '--slate-ink', 'is-closed': '--red-ink' };
  for (const [cls, token] of Object.entries(colours)) assert.ok(css.includes(`.runs-pr.${cls}{color:var(${token});}`), cls);
  assert.match(css, /\.runs-pr\.is-conflicts,\.runs-pr\.is-failing\{color:var\(--red-ink\);\}/);
  for (const gone of ['.runs-pr-open{', '.runs-pr-cut{', '.runs-pr-count{', '.runs-pr{flex:none']) assert.equal(css.includes(gone), false, gone);
});

test('D5: a member\'s cost is the highest known of live, History and the group\'s byPipeline; null when none is known', () => {
  assert.equal(memberCostUsd(0, 135.95, 135.95), 135.95, 'a finished run still in the live map at 0');
  assert.equal(memberCostUsd(2.5, 1.2, undefined), 2.5, 'a live run ahead of the stored numbers');
  assert.equal(memberCostUsd(undefined, null, 141.19), 141.19);
  assert.equal(memberCostUsd(undefined, null, undefined), null);
});

test('D4: a pending PR draws no chip and the member line keeps "In review"', () => {
  const run = { status: 'done', pr: { url: 'https://github.com/acme/web/pull/821', number: 821, state: 'OPEN', pending: true } };
  const m = buildRunsModel({ history: [histIt('p1', { pr: null, run })], now: NOW });
  const r = rowsOf(m)[0];
  const frag = renderRunsList(doc, m);
  assert.equal(frag[0].querySelector('.runs-pr'), null);
  assert.match(listLine(r, { time: 'Fri' }), /^In review/);
});

test('D9: a group in Needs you through member 1\'s PR leads with the reason; the count matches', () => {
  const failing = { url: 'https://github.com/acme/web/pull/821', number: 821, state: 'OPEN', checks: { state: 'failing', total: 12, failed: 3, pending: 0 } };
  const grp = { id: 'feat_roll', groupKind: 'chain', title: 'Complete Design Language Rollout', members: [
    { position: 1, pipelineId: 'p1', kind: 'hist', run: { status: 'done', pr: failing } },
    { position: 2, pipelineId: 'p2', runId: 'r2', kind: 'live', run: { status: 'running', steps: [{ nodeId: 'build', status: 'start' }] } }] };
  const m = buildRunsModel({ live: [liveIt('r2', { pipelineId: 'p2' })], groups: [grp], now: NOW });
  const needs = m.sections.find((s) => s.id === 'needs');
  assert.equal(needs.count, 1);
  assert.equal(listLine(needs.rows[0], { section: 'needs' }), 'Run 1 needs you · Checks failing');
});

test('D10/D12: sections read Needs you, Running, Waiting, Recent; Waiting holds one-off tickets, newest first', () => {
  const tickets = [
    { id: 't-after', title: 'Nightly docs refresh', status: 'scheduled', runAt: '9999-12-31T00:00:00.000Z', createdAt: at(30, 10, 0),
      after: { kind: 'pipeline', id: 'p-roll3', title: 'Forms', group: 'Complete Design Language Rollout', index: 3 } },
    { id: 't-once', title: 'Release notes', status: 'scheduled', runAt: at(30, 14, 0), createdAt: at(30, 11, 0), after: null },
    { id: 't-series', scheduleId: 'sch_daily', title: 'Daily triage', status: 'scheduled', runAt: at(30, 16, 0), createdAt: at(30, 9, 0), after: null },
  ];
  const m = buildRunsModel({
    live: [liveIt('ask', { ask: { kind: 'plan' } }), liveIt('work')], scheduled: tickets,
    history: [histIt('old', { startedAt: at(29, 9, 0), mtime: Date.parse(at(30, 14, 59)) }), histIt('new', { startedAt: at(30, 8, 0) })], now: NOW });
  assert.deepEqual(m.sections.map((s) => s.id), ['needs', 'running', 'waiting', 'recent']);
  const waiting = m.sections.find((s) => s.id === 'waiting');
  assert.deepEqual(waiting.rows.map((r) => r.key), ['sched:t-once', 'sched:t-after'], 'created 11:00 before created 10:00');
  assert.equal(waiting.rows[1].model.line, 'Waiting · starts after Complete Design Language Rollout · run 3');
  assert.equal(waiting.rows[0].model.line, 'Waiting · starts 14:00');
  const recent = m.sections.find((s) => s.id === 'recent');
  assert.deepEqual(recent.rows.map((r) => r.key).filter((k) => k.startsWith('hist:')), ['hist:worca-00000002/new', 'hist:worca-00000002/old'],
    'by start time: the older run\'s fresh activity does not lift it');
  assert.ok(recent.rows.some((r) => r.key === 'sched:t-series'), 'a series occurrence stays in Recent (clarify)');
  assert.equal(m.counts.waiting, 2);
});

test('D10: Show = Waiting lists only waiting rows; Show = Running no longer counts them; empty Waiting has its note', () => {
  const t = { id: 't-once', title: 'Release notes', status: 'scheduled', runAt: at(30, 14, 0), createdAt: at(30, 11, 0), after: null };
  const w = buildRunsModel({ live: [liveIt('work')], scheduled: [t], show: 'waiting', now: NOW });
  assert.deepEqual(w.sections.map((s) => [s.id, s.title, s.count]), [['waiting', 'Waiting', 1]]);
  assert.equal(buildRunsModel({ live: [liveIt('work')], scheduled: [t], show: 'running', now: NOW }).shown, 1);
  const empty = buildRunsModel({ live: [liveIt('work')], show: 'waiting', now: NOW });
  assert.equal(renderRunsList(doc, empty).at(-1).textContent, 'Nothing is waiting.');
});

test('D12: Running sorts by start, newest first; Needs you ties on urgency break by dispatch time', () => {
  const m = buildRunsModel({ live: [liveIt('a', { startedAt: at(30, 8, 0) }), liveIt('b', { startedAt: at(30, 9, 0) }),
    liveIt('q1', { ask: { kind: 'plan' }, startedAt: at(30, 7, 0) }), liveIt('q2', { ask: { kind: 'plan' }, startedAt: at(30, 10, 0) })], now: NOW });
  assert.deepEqual(m.sections.find((s) => s.id === 'running').rows.map((r) => r.key.split(':').pop()), ['b', 'a']);
  assert.deepEqual(m.sections.find((s) => s.id === 'needs').rows.map((r) => r.key.split(':').pop()), ['q2', 'q1']);
});

test('D14: a group of in-base members reads merged like its members; a PR-driven Needs you group has no "?" glyph', () => {
  const g = buildRunsModel({ groups: [{ id: 'g-ib', groupKind: 'chain', title: 'Bundle', members: [
    { position: 1, pipelineId: 'i1', kind: 'hist', run: { status: 'done', inBase: { base: 'dev' } } },
    { position: 2, pipelineId: 'i2', kind: 'hist', run: { status: 'done', inBase: { base: 'dev' } } }] }],
  history: [histIt('i1'), histIt('i2')], now: NOW });
  assert.equal(rowsOf(g)[0].model.state, 'merged');
  const failing = { url: 'https://github.com/acme/web/pull/821', number: 821, state: 'OPEN', checks: { state: 'failing', total: 12, failed: 3, pending: 0 } };
  const n = buildRunsModel({ groups: [{ id: 'g-pr', groupKind: 'chain', title: 'Rollout', members: [
    { position: 1, pipelineId: 'p1', kind: 'hist', run: { status: 'done', pr: failing } }] }],
  history: [histIt('p1', { run: { status: 'done', pr: failing } })], now: NOW });
  assert.equal(rowsOf(n)[0].needs, true);
  assert.equal(rowsOf(n)[0].model.symbol || '', '', 'no "?" for a PR-driven Needs you');
});

test('D12: groups in Recent sort by their first member\'s start, newest first', () => {
  const mk = (id, startedAt) => ({ id, groupKind: 'chain', title: id, members: [
    { position: 1, pipelineId: `${id}-1`, kind: 'hist', startedAt, run: { status: 'done' } },
    { position: 2, pipelineId: `${id}-2`, kind: 'hist', startedAt: at(30, 14, 0), run: { status: 'done' } }] });
  const m = buildRunsModel({ groups: [mk('g-old', at(28, 9, 0)), mk('g-new', at(29, 9, 0))],
    history: ['g-old-1', 'g-old-2', 'g-new-1', 'g-new-2'].map((id) => histIt(id)), now: NOW });
  assert.deepEqual(m.sections.find((s) => s.id === 'recent').rows.map((r) => r.key), ['chain:g-new', 'chain:g-old']);
});

test('whenLabel: rowTime style with the clock after a non-today day (F-9)', () => {
  const now = new Date(2026, 8, 14, 18, 0).getTime();       // Mon 14 Sep 2026
  assert.equal(whenLabel(new Date(2026, 8, 14, 17, 45).getTime(), now), '17:45');
  assert.equal(whenLabel(new Date(2026, 8, 16, 2, 0).getTime(), now), 'Wed, 02:00');
  assert.equal(whenLabel(new Date(2026, 7, 12, 14, 5).getTime(), now), 'Aug 12, 14:05');
  assert.equal(whenLabel(new Date(2025, 11, 3, 14, 5).getTime(), now), 'Dec 3, 2025, 14:05');
  assert.equal(whenLabel(0, now), '');
  assert.equal(whenLabel('garbage', now), '');
  const inst = Date.UTC(2026, 8, 14, 3, 30);                // 12:30 in Tokyo
  assert.equal(whenLabel(inst, inst, 'Asia/Tokyo'), '12:30');
});

test('#948 s2 renderRunsList: a bare section has no head, emptyByShow / loadingText / offlineText notes, retry on the offline note, moreLabel', () => {
  const chatRowItem = { key: 'chat:a', id: 'a', kind: 'chat', title: 'Chat a', href: '#chat/a', labels: [], cost: 0.4, activityMs: NOW - 60000,
    model: { state: 'idle', word: 'Idle', line: 'worka-cc · Replying', dot: 'grey', pulse: false, symbol: null, icon: 'chat' } };
  const flat = { sections: [{ id: 'all', title: 'Chats', rows: [chatRowItem], count: 1, bare: true, more: true, moreLabel: 'Show more' }],
    view: { show: 'all' }, now: NOW, total: 1, shown: 1, spansProjects: false };
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, flat));
  assert.equal(host.querySelectorAll('.runs-sec-head').length, 0);
  assert.equal(host.querySelectorAll('.runs-item').length, 1);
  assert.equal(host.querySelector('a.runs-row').getAttribute('title'), null, 'a chat row has no cost hover');
  assert.equal(host.querySelector('.runs-row-sub').textContent, 'worka-cc · Replying', 'a chat row reads its model line');
  assert.equal(host.querySelector('.runs-older').textContent, 'Show more');
  const empty = (show, total = 0) => ({ sections: [], view: { show }, now: NOW, total, shown: 0, spansProjects: false });
  assert.equal(renderRunsList(doc, empty('archived'), { emptyByShow: { archived: 'No archived chats.' } }).at(-1).textContent, 'No archived chats.');
  const loading = renderRunsList(doc, empty('all'), { loading: true, loadingText: 'Loading chats…' });
  assert.equal(loading[0].className, 'runs-note runs-loading');
  assert.equal(loading[0].textContent, 'Loading chats…');
  const off = renderRunsList(doc, empty('all'), { offline: true, retry: true, offlineText: 'The chats show here once Worca\'s server is reachable again.' });
  assert.equal(off.length, 1);
  assert.ok(off[0].classList.contains('runs-offline'));
  assert.equal(off[0].querySelectorAll('[data-runs-retry]').length, 1);
  assert.equal(off[0].firstChild.textContent, 'The chats show here once Worca\'s server is reachable again.');
  const runsOff = renderRunsList(doc, empty('all'), { offline: true });
  assert.equal(runsOff[0].querySelectorAll('[data-runs-retry]').length, 0, 'Runs (retry only with a note) keeps its plain offline note');
});

test('#955 memberLine: a member drops only the Working / Starting word its dot says', () => {
  assert.equal(memberLine({ state: 'working' }, 'Working'), '');
  assert.equal(memberLine({ state: 'working' }, 'Running · Round 2 · Build'), 'Round 2 · Build');
  assert.equal(memberLine({ state: 'working' }, 'Implementation · Write tests'), 'Implementation · Write tests');
  assert.equal(memberLine({ state: 'starting' }, 'Starting'), '');
  assert.equal(memberLine({ state: 'starting' }, 'Copying the folder'), 'Copying the folder');
  assert.equal(memberLine({ state: 'starting' }, 'Round 2 · Starting'), 'Round 2 · Starting', 'only a leading word goes');
  for (const [state, line] of [['failed', 'Failed at Build'], ['paused', 'Plan · paused'], ['stopped', 'Stopped at Plan'],
    ['needs-you', 'Plan · needs you · answer 2 questions'], ['waiting', 'Waiting · starts after run 1']]) {
    assert.equal(memberLine({ state }, line), line, `${state} keeps its word`);
  }
});

test('#955 a member of a group is one line on the connector: no PR chip, no second line, no bar; its link and ⋯ stay', () => {
  const chain = { id: 'p:c955', groupKind: 'chain', title: 'Chain', members: [
    { position: 1, pipelineId: 'm1', kind: 'hist', adhoc: true, labels: ['hotfix'], run: { status: 'done', pr: GH(7, { state: 'MERGED' }) } },
    { position: 2, pipelineId: 'p2', runId: 'r2', kind: 'live', run: { status: 'running', steps: [{ nodeId: 'n' }], active: ['n'] } }] };
  const m = buildRunsModel({ live: [liveIt('r2', { pipelineId: 'p2' })], history: [histIt('m1', { run: { status: 'done', pr: GH(7, { state: 'MERGED' }) } })],
    groups: [chain], now: NOW });
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, m));
  const members = [...host.querySelectorAll('.runs-item[data-row-key="chain:p:c955"] .runs-members.runs-members-tree > .runs-item[data-level="member"]')];
  assert.equal(members.length, 2, 'an unfinished group is open (D29)');
  const [done, live] = members;
  for (const mb of members) {
    assert.equal(mb.querySelector('.runs-pr'), null, 'no PR chip on a run inside a group');
    assert.equal(mb.querySelector('.runs-row-sub'), null);
    assert.equal(mb.querySelector('.runs-row-labels'), null, 'no label chips on a member');
    assert.equal(mb.querySelector('.runs-row-prog'), null);
    assert.equal(mb.querySelector('.runs-stage'), null, 'not the four-section block');
    assert.ok(mb.querySelector(':scope > .runs-row-tail > .runs-more'), 'its own ⋯ stays');
  }
  assert.equal(done.querySelector(':scope > .runs-pick > .status-ring').dataset.form, 'merged', 'a merged run wears the merge glyph');
  assert.equal(done.querySelector('.runs-row-title').textContent, '(untitled)', 'an ad-hoc member has no number');
  assert.equal(live.querySelector(':scope > .runs-pick > .status-ring').className, 'status-ring is-working is-pulse', 'a working run keeps its pulse');
  assert.equal(live.querySelector('.runs-row-title').textContent, '2 · (untitled)');
  const liveModel = m.sections.flatMap((s) => s.rows).find((r) => r.key === 'chain:p:c955').members[1].model;
  assert.equal(live.querySelector(':scope > a.runs-row').dataset.line, liveModel.line, 'data-line keeps the canonical line (D11)');
});

test('#1012 a staged live member of a group draws no four-section block and no word: its ring says it works', () => {
  const run = { status: 'running', steps: [{ nodeId: 'n' }], active: ['n'], stepper: { auto: { status: 'deciding' } } };   // Plan · choosing the workflow
  const chain = { id: 'p:c1012', groupKind: 'chain', title: 'Chain', members: [
    { position: 1, pipelineId: 'p1', runId: 'r1', kind: 'live', run }] };
  const m = buildRunsModel({ live: [liveIt('r1', { pipelineId: 'p1', run })], groups: [chain], now: NOW });
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, m));
  const row = host.querySelector('.runs-members .runs-item[data-level="member"] > a.runs-row');
  assert.equal(row.querySelector(':scope > .runs-stage'), null, 'a staged block is no longer drawn in a group');
  assert.equal(row.querySelector(':scope > .runs-row-prog'), null, 'no 3px line beside it');
  assert.equal(row.querySelector('.runs-row-sub'), null, 'no word on the right');
  assert.ok(row.parentElement.querySelector(':scope > .runs-pick > .status-ring.is-working'));
  assert.equal(row.dataset.line, 'Plan · choosing the workflow', 'data-line keeps the canonical line (D11)');
});

test('#1012 a member dispatched but not started yet draws no progress at all', () => {
  const run = { status: 'running', stepper: { auto: { status: 'deciding' } } };   // no step yet: Starting, with stages
  const chain = { id: 'p:c1012s', groupKind: 'chain', title: 'Chain', members: [
    { position: 1, pipelineId: 'p1', runId: 'r1', kind: 'live', run }] };
  const m = buildRunsModel({ live: [liveIt('r1', { pipelineId: 'p1', run })], groups: [chain], now: NOW });
  assert.equal(m.sections.flatMap((s) => s.rows)[0].members[0].model.state, 'starting');
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, m));
  const row = host.querySelector('.runs-members .runs-item[data-level="member"] > a.runs-row');
  assert.equal(row.querySelector('.runs-stage'), null, 'no four-section block');
  assert.equal(row.querySelector(':scope > .runs-row-prog'), null, 'no 3px line');
});

test('#955 a chat inside a one-project topic group does not repeat the project; a "2 projects" group keeps it', () => {
  const chat = (id, line) => ({ key: `chat:${id}`, id, kind: 'chat', title: id, href: `#chat/${id}`, labels: [],
    model: { state: 'idle', word: 'Idle', line, dot: 'grey', pulse: false, symbol: null, icon: 'chat' } });
  const group = (where, members) => ({ key: `cgroup:${where}`, id: where, groupId: where, kind: 'chat-group', title: 'Topic', href: '#chat',
    memberNoun: 'chats', members, count: String(members.length), memberCount: members.length, open: true, groupName: where, labels: [],
    model: { state: 'idle', word: 'Idle', line: where, dot: 'grey', pulse: false, symbol: null, icon: 'chat' } });
  const flat = { sections: [{ id: 'all', title: 'Chats', rows: [
    group('worka-cc', [chat('a', 'worka-cc · Replying'), chat('b', 'worka-cc')]),
    group('2 projects', [chat('c', 'worka-cc')]),
  ], count: 2, bare: true }], view: { show: 'all' }, now: NOW, total: 2, shown: 2, spansProjects: false };
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, flat));
  const sub = (k) => host.querySelector(`.runs-item[data-row-key="chat:${k}"] .runs-row-sub`).textContent;
  assert.equal(sub('a'), 'Replying');
  assert.equal(sub('b'), '');
  assert.equal(sub('c'), 'worka-cc');
});

test('#1067 a row\'s ring moves in place: the state replay after a first paint from hello alone reaches the ring', () => {
  // The Runs list rebuilds a row only when its signature (app.js runsRowSig: the ring's form, not its fill) changes, so a
  // row first painted from hello (stepper, no steps: not begun) must be repainted in place once the replayed state began.
  const graph = { nodes: [{ id: 'n_clarify', kind: 'agent', progressStage: 'plan' }, { id: 'n_impl', kind: 'agent', progressStage: 'build' }] };
  const stepper = { version: 2, graph };
  const model = (run) => buildRunsModel({ live: [liveIt('r1', { pipelineId: 'p1', run })], now: NOW });
  const before = model({ status: 'running', stepper, steps: [] });
  const after = model({ status: 'running', stepper, steps: [{ executionId: 'x:n_clarify:1', nodeId: 'n_clarify', status: 'start' }],
    active: [{ nodeId: 'n_clarify', executionId: 'x:n_clarify:1' }] });
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, before));
  const ring = host.querySelector('.runs-item[data-row-key="live:r1"] > .runs-pick > .status-ring');
  assert.equal(ring.dataset.form, 'starting', 'not begun from hello alone');
  paintRings(host, after);
  assert.equal(host.querySelector('.runs-item[data-row-key="live:r1"] > .runs-pick > .status-ring'), ring, 'the same node');
  assert.equal(ring.dataset.form, 'working');
  assert.equal(ring.getAttribute('aria-label'), rowsOf(after)[0].ring.label);
  assert.ok(ring.querySelector('.ring-arc').getAttribute('stroke-dasharray'));
});

// ── PR fix rounds stack under their run (plans/pr-fix-rounds-stacking-plan.md, Tasks 1, 3, 4) ──
const PR947 = { url: 'https://github.com/worca-org/worca/pull/947', number: 947, state: 'OPEN', mergeable: 'CONFLICTING' };
const REVIEW = (n) => ({ url: `https://github.com/worca-org/worca/pull/${n}`, number: n, state: 'OPEN', mergeable: 'MERGEABLE' });
const marker = (n, extra = {}) => ({ pipelineId: 'ba22d7fd', round: n, request: 'merge dev in', by: 'watch', kinds: ['conflicts'],
  outcome: { kind: 'pushed', sha: `${n}e4f5a6` }, ...extra });
// Round n: done, its own PR chip on #947 (attachPr), finished on Sep (20 + n).
const roundIt = (n, extra = {}) => histIt(`rnd${n}`, { title: 'Merge dev into PR 947 and resolve conflicts', mtime: Date.parse(at(20 + n, 10, 0)),
  roundOf: marker(n), run: { status: 'done', pr: PR947, round: marker(n) }, ...extra });
const ROUNDS = [2, 3, 4, 5, 6, 7, 8].map((n) => roundIt(n));
const ORIGIN = histIt('ba22d7fd', { title: 'Route swallowed step failures', mtime: Date.parse(at(20, 9, 0)), run: { status: 'done', pr: PR947 } });
const FEATURE = { id: 'feat_flag', groupKind: 'chain', title: 'Flag runs that finish without being successful', members: [
  { position: 1, title: 'Catch a run that finished without success', pipelineId: 'm1', kind: 'hist', run: { status: 'done', pr: REVIEW(940) } },
  { position: 2, title: 'Show done, unsuccessful in the list', pipelineId: 'm2', kind: 'hist', run: { status: 'done', pr: REVIEW(941) } },
  { position: 3, title: 'Route swallowed step failures', pipelineId: 'ba22d7fd', kind: 'hist', run: { status: 'done', pr: PR947 } }] };
const HIST947 = [histIt('m1', { run: { status: 'done', pr: REVIEW(940) } }), histIt('m2', { run: { status: 'done', pr: REVIEW(941) } }), ORIGIN, ...ROUNDS];
// The badge reads raw History rows: { id, status, pr, roundOf, mtime }.
const rawOf = (h) => ({ id: h.id, status: h.status, pr: h.run.pr, mtime: h.mtime, ...(h.roundOf ? { roundOf: h.roundOf } : {}) });
const roundPids = new Set(ROUNDS.map((r) => r.id));
const everyRow = (m) => rowsOf(m).flatMap((r) => [r, ...(r.members || [])]);

test('rounds (Task 1): histRow / liveRow copy the marker; a malformed one is dropped', () => {
  assert.deepEqual(buildRunsModel({ history: [roundIt(8)], now: NOW }).sections[0].rows[0].roundOf, marker(8));
  const lv = liveIt('run9', { pipelineId: 'rnd9', roundOf: marker(9, { outcome: undefined }) });
  const { liveRow, histRow } = RL;
  assert.equal(liveRow(lv, NOW).roundOf.round, 9);
  assert.equal(histRow(roundIt(8), NOW).roundOf.pipelineId, 'ba22d7fd');
  assert.equal(histRow(histIt('x', { roundOf: { pipelineId: 'o', round: 1 } }), NOW).roundOf, null, 'round 1 is the run itself');
  assert.equal(histRow(histIt('x'), NOW).roundOf, null);
});

test('rounds (Task 3, D8): one open PR raises one Needs-you item — #947 counts 1, not 8', () => {
  assert.equal(countNeedsYou({ history: HIST947.map(rawOf) }), 1, 'the origin only; its 7 rounds never count through the PR');
  const a = { id: 'u1', status: 'done', pr: PR947, mtime: 1000 };
  const b = { id: 'u2', status: 'done', pr: { ...PR947, url: `${PR947.url}/` }, mtime: 2000 };
  assert.deepEqual(needsYouItems({ history: [a, b] }).history.map((p) => p.id), ['u2'], 'two unmarked runs on one open PR: the newest');
  assert.equal(countNeedsYou({ history: [a, { ...b, pr: { ...PR947, url: `${PR947.url}0`, number: 9470 } }] }), 2, 'two PRs: two');
  const paused = { id: 'rp', status: 'paused', roundOf: marker(9, { outcome: undefined }), pr: PR947 };
  assert.equal(countNeedsYou({ history: [...HIST947.map(rawOf), paused] }), 2, 'a paused round still needs you for its pause');
  const fixing = { runId: 'run9', pipelineId: 'rnd9', status: 'running', roundOf: marker(9, { outcome: undefined }) };
  assert.equal(countNeedsYou({ live: [fixing], history: HIST947.map(rawOf) }), 0, 'a live fix round: the origin is Working (D5)');
});

test('rounds (Task 4): #947 folds into the group — one Needs-you row, member 3 carries its 7 rounds', () => {
  const m = buildRunsModel({ history: HIST947, groups: [FEATURE], now: NOW });
  const needs = m.sections.find((s) => s.id === 'needs');
  assert.deepEqual(needs.rows.map((r) => r.key), ['chain:feat_flag']);
  assert.equal(m.counts.needs, needs.count);
  assert.equal(needs.count, countNeedsYou({ history: HIST947.map(rawOf) }), 'the section and the badge agree');
  const mb = needs.rows[0].members.find((x) => x.pipelineId === 'ba22d7fd');
  assert.equal(mb.rounds.length, 7);
  assert.deepEqual(mb.rounds.map((rd) => rd.n), [8, 7, 6, 5, 4, 3, 2], 'newest first');
  assert.match(mb.roundsLine, /^Round 8 · merge dev in · pushed 8e4f5a6/);
  assert.equal(needs.rows[0].count, '3/3', 'rounds are not members');
  assert.equal(everyRow(m).some((r) => roundPids.has(r.pipelineId)), false, 'no round lists anywhere else');
  assert.equal(listLine(needs.rows[0], { section: 'needs' }), 'Run 3 needs you · Conflicts · 7 rounds');
  // Selecting a round marks its member's group (isMemberOpen).
  assert.equal(isMemberOpen(needs.rows[0], { pipelineId: 'rnd5' }), true);
});

test('rounds (Task 4): a top-level origin and its rounds are one row; a round page selects it', () => {
  const m = buildRunsModel({ history: [ORIGIN, roundIt(2), roundIt(3)], now: NOW });
  const rows = rowsOf(m);
  assert.deepEqual(rows.map((r) => r.pipelineId), ['ba22d7fd']);
  assert.deepEqual(rows[0].rounds.map((rd) => rd.n), [3, 2]);
  assert.equal(rows[0].activityMs, Date.parse(at(23, 10, 0)), 'the stack moves up with its newest round');
  assert.equal(isRowSelected(rows[0], { pipelineId: 'rnd2' }), true);
  assert.equal(isRowSelected(rows[0], { pipelineId: 'other' }), false);
});

test('rounds (Task 4, D5): a live round runs the stack — Working, its line, Fixing, in Running not Needs you', () => {
  const run9 = { status: 'running', steps: [{ nodeId: 'n_impl', status: 'start' }], active: [{ nodeId: 'n_impl' }],
    branch: { roundOf: marker(9, { outcome: undefined }) } };
  const live = [liveIt('run9', { pipelineId: 'rnd9', roundOf: marker(9, { outcome: undefined }), run: run9 })];
  const top = buildRunsModel({ live, history: [ORIGIN, roundIt(8)], now: NOW });
  const head = rowsOf(top).find((r) => r.pipelineId === 'ba22d7fd');
  assert.equal(rowsOf(top).length, 1);
  assert.equal(head.model.state, 'working');
  assert.equal(head.roundsLine, 'Running · Round 9 · merge dev in');
  assert.equal(head.model.pr.word, 'Fixing');
  assert.equal(head.href, ORIGIN && `#history/worca-00000002/ba22d7fd`, 'the origin\'s href');
  assert.equal(head.title, 'Route swallowed step failures');
  assert.deepEqual(top.sections.map((s) => s.id), ['running']);
  const grp = buildRunsModel({ live, history: HIST947, groups: [FEATURE], now: NOW });
  assert.deepEqual(grp.sections.map((s) => [s.id, s.rows.map((r) => r.key)]), [['running', ['chain:feat_flag']]]);
  const g = grp.sections[0].rows[0];
  const mb = g.members.find((x) => x.pipelineId === 'ba22d7fd');
  assert.deepEqual([mb.model.state, mb.model.pr.word, mb.roundsLine], ['working', 'Fixing', 'Running · Round 9 · merge dev in']);
  assert.equal(g.count, '3/3', 'rounds are not members: the count holds while round 9 runs');
  assert.equal(listLine(g, { section: 'running' }), 'Run 3 of 3 · Round 9 · merge dev in');
  assert.equal(isMemberOpen(g, { runId: 'run9' }), true);
});

test('rounds (Task 4): a paused round raises its stack to Needs you', () => {
  const paused = roundIt(9, { status: 'paused', mtime: Date.parse(at(29, 10, 0)), roundOf: marker(9, { outcome: undefined }),
    run: { status: 'paused', pr: PR947, round: marker(9, { outcome: undefined }) } });
  const m = buildRunsModel({ history: [ORIGIN, roundIt(8), paused], now: NOW });
  const head = rowsOf(m)[0];
  assert.deepEqual([rowsOf(m).length, head.needs, head.model.state], [1, true, 'paused']);
  assert.equal(m.sections[0].id, 'needs');
});

test('rounds (Task 4, D3): an orphan stack — the newest round heads, titled with its round; nothing disappears', () => {
  const m = buildRunsModel({ history: [roundIt(7), roundIt(8)], now: NOW });
  const rows = rowsOf(m);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].pipelineId, 'rnd8');
  assert.equal(rows[0].title, 'Merge dev into PR 947 and resolve conflicts · Round 8');
  assert.equal(rows[0].href, '#history/worca-00000002/rnd8', 'its own page');
  assert.deepEqual(rows[0].rounds.map((rd) => rd.n), [7]);
  // The origin is a member of a group that is not listed: its title names the stack.
  const named = buildRunsModel({ history: [roundIt(8)], groups: [FEATURE], now: NOW });
  assert.equal(rowsOf(named)[0].title, 'Route swallowed step failures · Round 8');
});

test('rounds (Task 4, D4): an archived origin hides its rounds from the active list; Show = Archived folds them', () => {
  const active = buildRunsModel({ history: [roundIt(7), roundIt(8)], archivedIds: new Set(['ba22d7fd']), now: NOW });
  assert.equal(rowsOf(active).length, 0);
  const archived = buildRunsModel({ show: 'archived', archivedIds: new Set(['ba22d7fd']), now: NOW,
    history: [{ ...ORIGIN, archived: true }, roundIt(7, { archived: true }), roundIt(8, { archived: true })] });
  assert.deepEqual(rowsOf(archived).map((r) => [r.pipelineId, r.rounds.length]), [['ba22d7fd', 2]]);
});

test('rounds (D4 with D3 / D5): an archived run\'s round that is live or needs you still lists, as the badge counts it', () => {
  const ids = new Set(['ba22d7fd']);
  const pausedMk = marker(9, { outcome: undefined });
  const paused = roundIt(9, { status: 'paused', mtime: Date.parse(at(29, 10, 0)), roundOf: pausedMk, run: { status: 'paused', pr: PR947, round: pausedMk } });
  const m1 = buildRunsModel({ history: [roundIt(7), roundIt(8), paused], archivedIds: ids, now: NOW });
  assert.deepEqual(m1.sections.map((s) => [s.id, s.rows.map((r) => r.pipelineId)]), [['needs', ['rnd9']]], 'the paused round heads an orphan stack');
  assert.equal(rowsOf(m1)[0].title, 'Merge dev into PR 947 and resolve conflicts · Round 9');
  assert.equal(rowsOf(m1)[0].rounds, undefined, 'its archived run\'s finished rounds stay out');
  assert.equal(m1.counts.needs, countNeedsYou({ history: [rawOf(roundIt(7)), rawOf(roundIt(8)), { ...rawOf(paused), status: 'paused' }] }));
  const asking = liveIt('run9', { pipelineId: 'rnd9', roundOf: pausedMk, ask: { q: 'which?' },
    run: { status: 'running', pendingQuestion: 'which?', branch: { roundOf: pausedMk } } });
  const m2 = buildRunsModel({ live: [asking], history: [roundIt(8)], archivedIds: ids, now: NOW });
  assert.deepEqual(m2.sections.map((s) => [s.id, s.rows.map((r) => r.key)]), [['needs', ['live:run9']]]);
  assert.equal(m2.counts.needs, countNeedsYou({ live: [asking], history: [rawOf(roundIt(8))] }));
  const running = liveIt('run9', { pipelineId: 'rnd9', roundOf: pausedMk,
    run: { status: 'running', steps: [{ nodeId: 'n', status: 'start' }], active: [{ nodeId: 'n' }], branch: { roundOf: pausedMk } } });
  const m3 = buildRunsModel({ live: [running], history: [roundIt(8)], archivedIds: ids, now: NOW });
  assert.deepEqual(m3.sections.map((s) => [s.id, s.rows.map((r) => r.key)]), [['running', ['live:run9']]], 'a running round never vanishes');
  // An archived origin row that IS in the feed (its own row archived): the live round still lists, not under the hidden row.
  const m4 = buildRunsModel({ live: [running], history: [{ ...ORIGIN, archived: true }], now: NOW });
  assert.deepEqual(m4.sections.map((s) => [s.id, s.rows.map((r) => r.key)]), [['running', ['live:run9']]]);
});

test('rounds (Task 4): the person and label filters apply to the head only', () => {
  const hist = [{ ...ORIGIN, by: 'ann', labels: ['ux'] }, roundIt(7, { by: 'bob' }), roundIt(8, { by: 'bob' })];
  const ann = buildRunsModel({ history: hist, person: 'ann', now: NOW });
  assert.deepEqual(rowsOf(ann).map((r) => [r.pipelineId, r.rounds.length]), [['ba22d7fd', 2]], 'her run keeps its rounds');
  const lab = buildRunsModel({ history: hist, labels: ['ux'], now: NOW });
  assert.deepEqual(rowsOf(lab).map((r) => r.pipelineId), ['ba22d7fd']);
  const bob = buildRunsModel({ history: hist, person: 'bob', now: NOW });
  assert.deepEqual(rowsOf(bob).map((r) => [r.pipelineId, r.rounds.length]), [['rnd8', 1]], 'the origin filtered out: an orphan stack');
});

test('rounds (Task 3, D8): two unmarked runs on one open PR — the newest in Needs you, the other under Recent', () => {
  const a = histIt('u1', { mtime: Date.parse(at(28, 9, 0)), run: { status: 'done', pr: PR947 } });
  const b = histIt('u2', { mtime: Date.parse(at(29, 9, 0)), run: { status: 'done', pr: PR947 } });
  const m = buildRunsModel({ history: [a, b], now: NOW });
  assert.deepEqual(m.sections.map((s) => [s.id, s.rows.map((r) => r.pipelineId)]), [['needs', ['u2']], ['recent', ['u1']]]);
  assert.equal(m.counts.needs, 1);
  const older = m.sections[1].rows[0];
  assert.deepEqual([older.needs, older.model.state, older.model.prNeeds], [false, 'in-review', false], 'the deduped run reads In review');
  assert.doesNotMatch(listLine(older, { section: 'recent', time: 'Mon' }), /Needs you|Conflicts/);
  assert.equal(older.model.pr.word, 'Conflicts', 'its PR chip still says what is wrong');
  // A group variant: G's member B (older) loses to the newer top-level run A on the same PR.
  const G = { id: 'g', groupKind: 'chain', title: 'G', members: [
    { position: 1, title: 'one', pipelineId: 'g1', kind: 'hist', run: { status: 'done', pr: REVIEW(940) } },
    { position: 2, title: 'B', pipelineId: 'gB', kind: 'hist', startedAt: at(27, 9, 0), run: { status: 'done', pr: PR947 } }] };
  const A = histIt('uA', { startedAt: at(29, 9, 0), mtime: Date.parse(at(29, 9, 0)), run: { status: 'done', pr: PR947 } });
  const gm = buildRunsModel({ history: [A, histIt('g1', { run: G.members[0].run }), histIt('gB', { startedAt: at(27, 9, 0), run: G.members[1].run })],
    groups: [G], now: NOW });
  assert.deepEqual(gm.sections.map((s) => [s.id, s.rows.map((r) => r.key)]), [['needs', ['hist:worca-00000002/uA']], ['recent', ['chain:g']]]);
  const g = gm.sections[1].rows[0];
  assert.equal(g.needs, false);
  assert.doesNotMatch(listLine(g, { section: 'recent', time: 'Mon' }), /[Nn]eeds you/);
  assert.equal(g.members[1].model.state, 'in-review');
  const two = buildRunsModel({ history: [a, histIt('u3', { run: { status: 'done', pr: { ...PR947, url: `${PR947.url}0` } } })], now: NOW });
  assert.equal(two.counts.needs, 2);
});

// #1200: the row ⋯ menu opens each member PR of a workspace run.
const wsHist = (id, memberPrs) => histIt(id, { run: { status: 'done', memberPrs } });
const WSPR = (repo, n) => ({ number: n, url: `https://github.com/acme/${repo}/pull/${n}`, state: 'OPEN' });

test('rowMenuPrs: two member PRs → one entry each, with its repo and url', () => {
  const m = RL.buildRunsModel({ history: [wsHist('w2', [WSPR('repo-a', 12), WSPR('repo-b', 34)])], now: NOW });
  const r = rowsOf(m).find((x) => x.pipelineId === 'w2');
  assert.deepEqual(RL.rowMenuPrs(r), [
    { number: 12, url: 'https://github.com/acme/repo-a/pull/12', repo: 'repo-a' },
    { number: 34, url: 'https://github.com/acme/repo-b/pull/34', repo: 'repo-b' },
  ]);
});

test('rowMenuPrs: one PR or none → [] (the single View PR stays)', () => {
  const m = RL.buildRunsModel({ history: [wsHist('w1', [WSPR('repo-a', 12)]), wsHist('w0', [])], now: NOW });
  for (const id of ['w1', 'w0']) assert.deepEqual(RL.rowMenuPrs(rowsOf(m).find((x) => x.pipelineId === id)), []);
});

test('prRepoOf: the repo segment for GitHub, GitLab and Azure DevOps urls', () => {
  assert.equal(RL.prRepoOf('https://github.com/acme/repo-a/pull/1'), 'repo-a');
  assert.equal(RL.prRepoOf('https://gitlab.com/g/sub/repo-c/-/merge_requests/2'), 'repo-c');
  assert.equal(RL.prRepoOf('https://dev.azure.com/o/p/_git/repo-d/pullrequest/3'), 'repo-d');
  assert.equal(RL.prRepoOf('https://bitbucket.org/ws/repo-e/pull-requests/4'), 'repo-e');
  assert.equal(RL.prRepoOf('not a url'), '');
});

test('prRepoOf owner: "owner/repo", skipping Azure DevOps\' _git and Bitbucket Server\'s repos', () => {
  assert.equal(RL.prRepoOf('https://github.com/acme/repo-a/pull/1', { owner: true }), 'acme/repo-a');
  assert.equal(RL.prRepoOf('https://dev.azure.com/o/p/_git/repo-d/pullrequest/3', { owner: true }), 'p/repo-d');
  assert.equal(RL.prRepoOf('https://bb.example.com/projects/P/repos/repo-f/pull-requests/5', { owner: true }), 'P/repo-f');
});

test('rowMenuPrs: two repos with one name are told apart by their owner', () => {
  const pr = (owner, n) => ({ number: n, url: `https://github.com/${owner}/api/pull/${n}`, state: 'OPEN' });
  const m = RL.buildRunsModel({ history: [wsHist('w3', [pr('acme', 1), pr('beta', 2), WSPR('repo-b', 3)])], now: NOW });
  assert.deepEqual(RL.rowMenuPrs(rowsOf(m).find((x) => x.pipelineId === 'w3')).map((p) => p.repo), ['acme/api', 'beta/api', 'repo-b']);
});

test('rowMenuPrs: a group member row reads its raw run\'s member PRs', () => {
  const g = RL.groupRow({ id: 'g1', members: [{ run: { status: 'done', memberPrs: [WSPR('repo-a', 12), WSPR('repo-b', 34)] } }] });
  assert.deepEqual(RL.rowMenuPrs(g.members[0]).map((p) => p.repo), ['repo-a', 'repo-b']);
});

// ── A group row: its total as the hover title, its 3px line, its repaint signature ──
const twoRunGroup = (id, second = { status: 'done' }) => ({ id, groupKind: 'chain', title: 'Two runs', cost: { usd: 1.5, byPipeline: { [`${id}1`]: 1, [`${id}2`]: 0.5 } },
  members: [1, 2].map((i) => ({ position: i, title: `Run ${i}`, pipelineId: `${id}${i}`, kind: 'hist', run: i === 1 ? { status: 'done' } : second })) });

test('a group row says its total in the anchor\'s hover title and has no separate cost text', () => {
  const g = twoRunGroup('gc');
  const host = doc.createElement('div');
  host.append(...renderRunsList(doc, buildRunsModel({ history: ['gc1', 'gc2'].map((id) => histIt(id, { run: { status: 'done' } })), groups: [g], now: NOW })));
  const a = host.querySelector('.runs-item[data-row-key="chain:gc"] > a.runs-row');
  assert.match(a.getAttribute('title'), /^Group total \$1\.50/);
  assert.equal(host.querySelector('.runs-cost'), null);
  assert.equal('smallRuns' in groupRow(g, { now: NOW }), false);
});

// ── Feature page slice 6 (R-arch-2): one source for the group total and the Cost tab ─────────────────────────────
test('groupCostParts: max(stored, live) per pipeline, live-only ids included; its sum is groupCostUsd', () => {
  const g = { cost: { usd: 2, byPipeline: { p1: 1.5, p2: 0.5 }, checks: { p2: { round: 1, at: at(30, 11, 0), status: 'done' } } } };
  for (const [live, parts] of [
    [{ p2: 0.9 }, { p1: 1.5, p2: 0.9 }],
    [{ p2: 0 }, { p1: 1.5, p2: 0.5 }],
    [{ p3: 0.3 }, { p1: 1.5, p2: 0.5, p3: 0.3 }],
  ]) {
    assert.deepEqual(RL.groupCostParts(g, live), parts, JSON.stringify(live));
    assert.equal(Math.round(Object.values(parts).reduce((a, b) => a + b, 0) * 100) / 100, groupCostUsd(g, live));
  }
  assert.deepEqual(RL.groupCostParts(g), { p1: 1.5, p2: 0.5 }, 'no live costs');
  assert.equal(groupCostUsd({ members: [{ cost: 1 }, { cost: 0.5 }] }), 1.5, 'a plain chain still sums its members');
});

test('s14 css: the check row has no background of its own, in either theme', () => {
  // `.status-dot.is-check` (the group page rail's bare check, Task 3 of the group card plan) is a status dot, not this row.
  const rules = cssRules(readStyleCss()).filter((r) => (r.sel.includes('.is-check') || r.media.includes('.is-check')) && !r.sel.includes('.status-dot'));
  const said = (list) => list.map((r) => `${r.media} ${r.sel} {${r.body.trim()}}`);
  assert.deepEqual(said(rules.filter((r) => /(?:^|;)\s*background(?:-color|-image)?\s*:/.test(r.body))), [], 'no ground');
  assert.deepEqual(said(rules.filter((r) => /data-theme|prefers-color-scheme/.test(`${r.sel} ${r.media}`))), [], 'no theme rule');
  // G1: the shield sits in the members' own pick cell: no wider pick, no ink rule for a bare icon, no ground inset.
  assert.deepEqual(said(rules.filter((r) => /\.is-check[^,]*>\s*\.runs-pick/.test(r.sel))), [], 'the members\' pick cell');
  assert.deepEqual(said(rules.filter((r) => /\.is-check:last-child/.test(r.sel))), [], 'no inset for a ground');
});

test('runsRowSig: a change to cost, costUsd or needs alone repaints the row', () => {
  // A comment once swallowed the cost and needs fields, so a row kept its stale words. Evaluate app.js's signature itself.
  const app = readFileSync(new URL('../ui/public/app.js', import.meta.url), 'utf8');
  const head = 'const runsRowSig = (r) => [';
  const start = app.indexOf(head);
  assert.ok(start > 0, 'app.js keeps runsRowSig as one array expression');
  const src = `return ${app.slice(start + head.length - 1, app.indexOf('];\n', start) + 1)};`;
  const sig = new Function('roundsSig', `return (r) => { ${src} };`)(() => 0);
  const row = { key: 'live:r1', pipelineId: 'p1', href: '#r', title: 'T', kind: 'run', groupName: 'g', activityMs: 1, labels: [],
    model: { state: 'running', line: 'x' }, cost: 1, costUsd: 1, needs: false };
  const base = JSON.stringify(sig(row));
  for (const [k, v] of [['cost', 2], ['costUsd', 2], ['needs', true]]) {
    assert.notEqual(JSON.stringify(sig({ ...row, [k]: v })), base, k);
  }
});

test('a single done run keeps its sub line, and its link has no name of its own', () => {
  const top = doc.createElement('div');
  top.append(...renderRunsList(doc, buildRunsModel({ history: [histIt('solo', { run: { status: 'done' } })], now: NOW })));
  const row = top.querySelector('.runs-item > a.runs-row');
  assert.ok(row.querySelector(':scope > .runs-row-sub'), 'a single done run keeps its line');
  assert.equal(row.getAttribute('aria-label'), null);
});

test('a stopped sequence\'s row is in Needs you and reads Run 2 failed · 1 run waits', () => {
  // Plan 04 C10 / Δ1: a stopped run sequence (GET /api/run-groups' group, kind sequence) is ONE Needs you item, in the
  // list, the Runs badge and Activity, whatever the small-runs flag; its row's line is the stop's head.
  const stop = { position: 2, title: 'Invites', reason: 'failed', waiting: 1, alsoSkips: [], ticketId: 't2' };
  const server = { id: 'seq_0a1b2c3d', kind: 'sequence', title: 'Onboarding', projectKey: 'k', planning: null, state: 'stopped', stop,
    members: [{ position: 1, title: 'Roles', pipelineId: 'p1', ticketId: 't1', status: 'done' },
      { position: 2, title: 'Invites', pipelineId: 'p2', ticketId: 't2', status: 'error' },
      { position: 3, title: 'Billing', pipelineId: null, ticketId: 't3', status: null, after: 2 }] };
  const item = { id: server.id, groupKind: 'sequence', title: server.title, stop, members: [
    { position: 1, title: 'Roles', pipelineId: 'p1', kind: 'hist', run: { status: 'done' } },
    { position: 2, title: 'Invites', pipelineId: 'p2', kind: 'hist', run: { status: 'error' } }] };
  const row = groupRow(item, { now: NOW });
  assert.equal(row.stop, stop);
  assert.deepEqual([row.needs, row.needsIcon], [true, 'fail']);
  assert.equal(listLine(row, { time: '14:59' }), 'Run 2 failed · 1 run waits · 14:59');
  assert.equal(listLine(row, { section: 'needs', time: '14:59' }), 'Run 2 failed · 1 run waits · 14:59', 'in Needs you too');
  assert.equal(listLine(groupRow({ ...item, stop: { ...stop, reason: 'stopped' } }, { now: NOW })), 'Run 2 was stopped · 1 run waits');
  const m = buildRunsModel({ history: [histIt('p1', { status: 'done' }), histIt('p2', { status: 'error' })], groups: [item], now: NOW });
  assert.deepEqual(m.sections.find((s) => s.id === 'needs').rows.map((r) => r.key), ['chain:seq_0a1b2c3d']);
  assert.equal(m.counts.needs, 1);
  // The badge: one stop, one item; none without the stop; none when the stopped member is already counted (its own item).
  assert.equal(countNeedsYou({ groups: [server] }), 1);
  assert.equal(countNeedsYou({ groups: [{ ...server, stop: null }] }), 0);
  assert.equal(countNeedsYou({ live: [{ runId: 'r2', pipelineId: 'p2', status: 'error', unread: true }], groups: [server] }), 1,
    'the failed run is counted live: the stop adds nothing');
  assert.equal(countNeedsYou({ live: [{ runId: 'r1', pipelineId: 'p1', status: 'error', unread: true }], groups: [server] }), 2,
    'another member counted does not count for the stop');
  assert.deepEqual(RL.needsYouStops({ groups: [server, { ...server, id: 'seq_2', stop: null }] }).map((g) => g.id), ['seq_0a1b2c3d']);
});

// ── The group row: its ring, the chain mark and its line; its runs on one connector ─────────────────────────────────
const rowModelOf = (row, over = {}) => ({ sections: [{ id: 'recent', title: 'Recent', rows: [{ ...row, open: false, ...over }], count: 1 }],
  counts: {}, view: { show: 'all', groupBy: 'none' }, total: 1, shown: 1, spansProjects: false, now: NOW, orphans: 0 });
const paintRow = (row, over) => { const host = doc.createElement('div'); host.append(...renderRunsList(doc, rowModelOf(row, over))); return host.querySelector('.runs-item'); };

test('a folded group row draws its ring, the chain mark, lead and rest; no line of runs, no count, no PR chip', async () => {
  const { GROUP_ROW_STATES } = await import('./fixtures/group-row-states.mjs');
  const st = (k) => GROUP_ROW_STATES.find((s) => s.key === k);
  const later = paintRow(st('later-works').item);
  assert.equal(later.classList.contains('is-group'), true);
  assert.equal(later.querySelector(':scope > .runs-pick > .status-ring').dataset.form, 'working', 'its ring is its runs\' average');
  const a = later.querySelector(':scope > a.runs-row');
  assert.equal(a.querySelector('.runs-row-lead').textContent, 'Run 3 of 5');
  assert.equal(a.querySelector('.runs-row-sub').textContent, 'Run 3 of 5 · Heading and first lines');
  // The chain mark leads the title: a 13px link glyph, hidden from a screen reader (the line says "Run 3 of 5"), named on hover.
  const mark = a.querySelector(':scope > .runs-row-title > .runs-chain-mark');
  assert.equal(a.querySelector(':scope > .runs-row-title').firstChild, mark);
  assert.equal(mark.getAttribute('aria-hidden'), 'true');
  assert.equal(mark.title, 'Chained runs');
  assert.equal(mark.querySelector('svg').getAttribute('width'), '13');
  assert.equal(a.querySelector(':scope > .runs-row-title').textContent, st('later-works').item.title, 'the title text is unchanged');
  assert.equal(a.querySelector('.runs-count'), null);
  assert.equal(a.querySelector('.runs-pr'), null);
  assert.equal(later.querySelector(':scope > .runs-row-tail .runs-expand').getAttribute('aria-label'), 'Show its runs');
  // Opened, the same row says no more than its title: its runs show under it.
  assert.equal(paintRow(st('later-works').item, { open: true }).querySelector(':scope > a.runs-row > .runs-row-sub'), null);
  for (const s of GROUP_ROW_STATES) {
    const item = paintRow(s.item);
    for (const gone of ['.runs-row-runs', '.runs-row-prog', '.rl-runs']) assert.equal(item.querySelector(gone), null, `${s.key}: ${gone}`);
  }
  const ps = paintRow(st('in-review').item);
  assert.equal(ps.querySelector('.runs-row-sub .runs-row-lead').textContent, '5 runs done');
  assert.equal(ps.querySelector(':scope > .runs-pick > .status-ring').dataset.form, 'in-review');
});

test('a single row and a chat group row are unchanged', () => {
  const single = paintRow({ ...groupRowOf('working', 1, ''), kind: 'hist', key: 'hist:x', title: 'Solo', href: '#h', pipelineId: 'x', projectKey: 'k', model: { ...RUN_STATES.working, state: 'working', line: 'Working', pr: null, progress: null, word: 'Working', dot: 'peach' }, members: undefined, rounds: undefined });
  assert.equal(single.classList.contains('is-group'), false);
  assert.equal(single.querySelector('.runs-chain-mark'), null, 'a single run has no chain mark');
  assert.ok(single.querySelector(':scope > a.runs-row > .runs-row-right'));
});

test('an opened group lists its runs on one connector: rings, numbers and names', async () => {
  const { GROUP_ROW_STATES } = await import('./fixtures/group-row-states.mjs');
  const item = GROUP_ROW_STATES.find((s) => s.key === 'open').item;
  const open = paintRow(item, { open: true });
  const list = open.querySelector(':scope > .runs-members.runs-members-tree');
  const rows = [...list.querySelectorAll(':scope > .runs-item[data-level="member"]')];
  assert.equal(list.querySelector('.runs-chain-mark'), null, 'the runs inside carry no chain mark');
  assert.equal(list.querySelector('.runs-rail, .is-rail, .runs-rail-num, .runs-rail-word'), null, 'the rail is gone');
  const forms = rows.map((r) => r.querySelector(':scope > .runs-pick > .status-ring').dataset.form);
  assert.deepEqual(forms, item.members.map((mb) => mb.ring.form));
  assert.deepEqual(forms.slice(2), ['working', 'waiting', 'waiting']);
  assert.deepEqual(rows.map((r) => r.querySelector('.runs-row-title').textContent), ['1 · Rename anchors to moments', '2 · Left track, one per message',
    '3 · Heading and first lines', '4 · Keep moments after reload', '5 · Tests and docs']);
  assert.equal(open.querySelector(':scope > .runs-row-tail .runs-expand').getAttribute('aria-label'), 'Hide its runs');
  for (const r of rows) {
    assert.equal(r.querySelector(':scope > a.runs-row').getAttribute('href').length > 0, true);
    assert.equal(r.querySelector('.runs-row-sub'), null, 'one line: no word on the right');
    assert.ok(r.querySelector(':scope > .runs-row-tail > .runs-more'));
    assert.ok(r.querySelector(':scope > .runs-pick > input.runs-check'));
  }
});

test('a stopped run wears the stopped ring; a user group has no numbers', async () => {
  const { GROUP_ROW_STATES } = await import('./fixtures/group-row-states.mjs');
  const stopped = paintRow(GROUP_ROW_STATES.find((s) => s.key === 'stopped').item, { open: true });
  assert.equal(stopped.querySelectorAll('.runs-members .status-ring[data-form="stopped"]').length, 1);
  const user = paintRow(GROUP_ROW_STATES.find((s) => s.key === 'asks-user').item, { open: true });
  assert.deepEqual([...user.querySelectorAll('.runs-members .runs-row-title')].map((n) => /^\d+ · /.test(n.textContent)), [false, false, false]);
  assert.equal(user.querySelector(':scope > a.runs-row .runs-chain-mark').title, 'Group of runs', 'a group with no order is not called chained');
});

// ── a conflict-fix run is a round of the run it resolves (marker by: 'resolve') ──
const resolveMk = (n, extra = {}) => ({ pipelineId: 'ba22d7fd', round: n, request: 'Resolve conflicts with dev', by: 'resolve', ...extra });
test('resolve rounds: a finished and a live conflict-fix run fold under the origin; its line names the request; a plain run is unchanged', () => {
  const done = histIt('res2', { title: 'Resolve conflicts with dev: Route swallowed step failures', roundOf: resolveMk(2), run: { status: 'done', round: resolveMk(2) } });
  const origin = histIt('ba22d7fd', { title: 'Route swallowed step failures', run: { status: 'done' } });
  const m = buildRunsModel({ history: [origin, done], now: NOW });
  assert.deepEqual(rowsOf(m).map((r) => [r.pipelineId, (r.rounds || []).map((rd) => [rd.n, rd.pipelineId])]), [['ba22d7fd', [[2, 'res2']]]]);
  const lv = liveIt('run3', { pipelineId: 'res3', roundOf: resolveMk(3), run: { status: 'running', branch: { roundOf: resolveMk(3) } } });
  const m2 = buildRunsModel({ history: [origin, done], live: [lv], now: NOW });
  assert.deepEqual(rowsOf(m2).map((r) => [r.pipelineId, r.rounds.map((rd) => rd.n)]), [['ba22d7fd', [3, 2]]], 'the live fix run joins the stack, not a Running row');
  assert.equal(rowsOf(m2)[0].rounds[0].request, 'Resolve conflicts with dev');
  const plain = buildRunsModel({ history: [origin, histIt('other')], now: NOW });
  assert.deepEqual(rowsOf(plain).map((r) => [r.pipelineId, r.rounds]), [['ba22d7fd', undefined], ['other', undefined]]);
});
test('resolve rounds: an archived origin keeps a live fix run as an orphan stack and drops a finished one', () => {
  const ids = new Set(['ba22d7fd']);
  const done = histIt('res2', { roundOf: resolveMk(2), run: { status: 'done', round: resolveMk(2) } });
  assert.equal(rowsOf(buildRunsModel({ history: [done], archivedIds: ids, now: NOW })).length, 0);
  const lv = liveIt('run3', { pipelineId: 'res3', roundOf: resolveMk(3), run: { status: 'running', branch: { roundOf: resolveMk(3) } } });
  const m = buildRunsModel({ history: [done], live: [lv], archivedIds: ids, now: NOW });
  assert.deepEqual(rowsOf(m).map((r) => r.pipelineId), ['res3']);
});

test('resolve rounds: a working conflict-fix run names its request in the Running line, the group line and the list line', () => {
  const mk = resolveMk(3, { pipelineId: 'ba22d7fd' });
  const run = { status: 'running', steps: [{ nodeId: 'n_impl', status: 'start' }], active: [{ nodeId: 'n_impl' }], branch: { roundOf: mk } };
  const live = [liveIt('run9', { pipelineId: 'res3', roundOf: mk, run })];
  const top = buildRunsModel({ live, history: [ORIGIN], now: NOW });
  assert.equal(rowsOf(top).find((r) => r.pipelineId === 'ba22d7fd').roundsLine, 'Running · Round 3 · Resolve conflicts with dev');
  const grp = buildRunsModel({ live, history: HIST947, groups: [FEATURE], now: NOW });
  const g = grp.sections[0].rows[0];
  assert.equal(g.members.find((x) => x.pipelineId === 'ba22d7fd').roundsLine, 'Running · Round 3 · Resolve conflicts with dev');
  assert.equal(listLine(g, { section: 'running' }), 'Run 3 of 3 · Round 3 · Resolve conflicts with dev');
});
test('resolve rounds: a backfilled conflict fix (marker with a higher n than a newer round) folds under its origin; the stack lists by n', () => {
  const origin = histIt('ba22d7fd', { title: 'Route swallowed step failures', run: { status: 'done' } });
  const watch = histIt('w2', { startedAt: at(30, 13, 0), roundOf: { pipelineId: 'ba22d7fd', round: 2, request: 'merge dev in', by: 'watch', kinds: ['conflicts'] }, run: { status: 'done' } });
  const fix = histIt('res3', { startedAt: at(30, 9, 0), roundOf: resolveMk(3), run: { status: 'done', round: resolveMk(3) } });
  const m = buildRunsModel({ history: [origin, watch, fix], now: NOW });
  assert.deepEqual(rowsOf(m).map((r) => [r.pipelineId, (r.rounds || []).map((rd) => rd.n)]), [['ba22d7fd', [3, 2]]], 'one stack, no top-level row for either round');
});
test('resolve rounds: a hand-started conflict fix round folds like a Resolve-button round and is Working, not Needs you, while live', () => {
  const origin = histIt('ba22d7fd', { title: 'Route swallowed step failures', run: { status: 'done' } });
  const mk = resolveMk(2);
  const run = { status: 'running', steps: [{ nodeId: 'n_impl', status: 'start' }], active: [{ nodeId: 'n_impl' }], branch: { roundOf: mk } };
  const lv = liveIt('run2', { pipelineId: 'hand2', roundOf: mk, run });
  const m = buildRunsModel({ live: [lv], history: [origin], now: NOW });
  const rows = rowsOf(m);
  assert.deepEqual(rows.map((r) => [r.pipelineId, r.rounds.map((rd) => rd.n)]), [['ba22d7fd', [2]]]);
  assert.equal(rows[0].roundsLine, 'Running · Round 2 · Resolve conflicts with dev');
  assert.equal(m.sections.some((s) => s.id === 'needs' && s.rows.length > 0), false, 'not in Needs you');
});

test('tag filter: key, value, AND across keys, with labels; a group stays when a member passes', () => {
  const history = [histIt('h1', { tags: ['client:acme', 'team:web'], labels: ['hotfix'] }), histIt('h2', { tags: ['client:globex'] }), histIt('h3')];
  const keys = (o) => keysOf(buildRunsModel({ history, now: NOW, ...o })).sort();
  assert.deepEqual(keys({ tags: ['client'] }), ['hist:worca-00000002/h1', 'hist:worca-00000002/h2']);
  assert.deepEqual(keys({ tags: ['client:acme'] }), ['hist:worca-00000002/h1']);
  assert.deepEqual(keys({ tags: ['client:acme', 'client:globex'] }), ['hist:worca-00000002/h1', 'hist:worca-00000002/h2']);
  assert.deepEqual(keys({ tags: ['client', 'team:api'] }), []);
  assert.deepEqual(keys({ tags: ['client'], labels: ['hotfix'] }), ['hist:worca-00000002/h1']);
  const g = { id: 'grp_t', groupKind: 'user', title: 'Tagged', members: [
    { position: 1, title: 'A', pipelineId: 'h1', kind: 'hist', run: { status: 'done' } },
    { position: 2, title: 'B', pipelineId: 'h3', kind: 'hist', run: { status: 'done' } }] };
  assert.deepEqual(keysOf(buildRunsModel({ history, groups: [g], tags: ['team:web'], now: NOW })), ['chain:grp_t']);
});

test('no live member state draws a stage block or a line under its row: working, paused and needs-you', () => {
  const base = { steps: [{ nodeId: 'n' }], active: ['n'], stepper: { auto: { status: 'deciding' } } };
  for (const [name, run] of [['working', { ...base, status: 'running' }], ['paused', { ...base, status: 'paused' }],
    ['needs you', { ...base, status: 'running', pendingQuestion: { questions: [{ id: 'q1', question: 'Which?' }] } }]]) {
    const chain = { id: `p:cns-${name}`, groupKind: 'chain', title: 'Chain', members: [{ position: 1, pipelineId: 'p1', runId: 'r1', kind: 'live', run }] };
    const m = buildRunsModel({ live: [liveIt('r1', { pipelineId: 'p1', run })], groups: [chain], now: NOW });
    const host = doc.createElement('div');
    host.append(...renderRunsList(doc, m));
    assert.equal(host.querySelector('.runs-stage'), null, name);
    assert.equal(host.querySelector('.run-prog-marks'), null, name);
    assert.equal(host.querySelector('.runs-row-prog'), null, `${name}: no 3px line`);
    assert.ok(host.querySelector('.runs-members .runs-item[data-level="member"] > .runs-pick > :is(.status-ring, .status-dot)'), `${name}: its mark says the state`);
  }
});

test('a run the reviewer stopped: the line says so, live and saved; a person\'s stop and a failure keep their words', () => {
  const reviewed = { status: 'stopped', reviewStop: { reason: 'the plan said stop.' } };
  const m = buildRunsModel({
    live: [liveIt('rv', { status: 'stopped', run: reviewed }), liveIt('rp', { status: 'stopped', run: { status: 'stopped' } })],
    history: [histIt('hv', { status: 'stopped', run: reviewed }), histIt('hp', { status: 'stopped', run: { status: 'stopped' } }),
      histIt('hf', { status: 'error', run: { status: 'error', reviewStop: { reason: 'ignored' } } })],
    now: NOW });
  const by = (k) => rowsOf(m).find((r) => r.key.endsWith(k));
  for (const k of ['rv', 'hv']) {
    assert.equal(by(k).reviewStop, 'the plan said stop', k);
    assert.equal(listLine(by(k), { time: '3m' }), 'Stopped by the reviewer · 3m', k);
  }
  for (const k of ['rp', 'hp', 'hf']) assert.equal('reviewStop' in by(k), false, k);
  assert.equal(listLine(by('hp'), { time: '3m' }), 'Stopped · 3m');
  assert.equal(listLine({ ...by('hv'), stepAt: { label: 'Plan' } }, { time: '3m' }), 'Stopped by the reviewer at Plan · 3m');
  assert.equal(listLine({ ...by('hp'), stepAt: { label: 'Plan' } }, { time: '3m' }), 'Stopped at Plan · 3m');  assert.equal(listLine({ ...by('hv'), reviewStop: 'x'.repeat(1200), stepAt: { label: 'Plan' } }, { time: '3m' }), 'Stopped by the reviewer at Plan · 3m');
});
