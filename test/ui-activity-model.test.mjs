// test/ui-activity-model.test.mjs — the top bar's Activity model (ui/public/activity-model.mjs): Needs you is the Runs
// badge's own rule (runs-list.mjs countNeedsYou) as dense rows, Recent lists what ran or finished lately, and the
// button's one badge is the amber Needs you count, else a neutral count of new activity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countNeedsYou } from '../ui/public/runs-list.mjs';
import { fmtUsd } from '../ui/public/graph/run-decor.mjs';
import {
  activityModel, activityCounts, badgeState, recentItems, relTime, schedTime, schedDayGroup, RECENT_MAX, SEEN_KEY, SECTION_EMPTY,
} from '../ui/public/activity-model.mjs';

const NOW = Date.UTC(2026, 9, 8, 14, 15);            // Thu Oct 8 2026, 14:15 UTC
const utc = (d, h, m) => new Date(Date.UTC(2026, 9, d, h, m)).toISOString();
const loc = (d, h, m) => new Date(2026, 9, d, h, m).toISOString();   // run start times: the Runs list's local clock
const liveIt = (runId, extra = {}) => ({
  runId, pipelineId: '', title: runId, status: 'running', ask: null, pauseReason: '', unread: false,
  step: '', failedStep: '', startedAt: loc(8, 12, 34), groupKey: 'emp', groupName: 'Employee project',
  by: '', pr: null, checks: null, files: null, ...extra,
});
const histIt = (id, extra = {}) => ({
  id, projectKey: 'worca-2', title: id, status: 'done', pauseReason: null,
  startedAt: loc(8, 11, 17), mtime: 0, groupName: 'worca-cc', by: '', pr: null, checks: null, files: null, ...extra,
});
// Every edge of the Needs you rule: a question, a question while pausing / interrupted (not you),
// a pause, a failure unread and read, a lingering finished run, and a paused History row that is
// the same run as a live one (counted once) or a run this tab does not know (counted). `active` is
// what liveRuns() holds: the live ones, and a workspace scan the Runs list does not show.
const LIVE = {
  ask1: liveIt('ask1', { ask: { kind: 'workflow', step: 'Plan' }, groupName: 'Rollouts' }),
  pausing1: liveIt('pausing1', { status: 'pausing', ask: { kind: 'questions', step: '' } }),
  intr1: liveIt('intr1', { status: 'interrupted', ask: { kind: 'questions', step: '' } }),
  paused1: liveIt('paused1', { pipelineId: 'p1', status: 'paused', groupName: 'worca-cc', startedAt: loc(8, 9, 0) }),
  fail1: liveIt('fail1', { status: 'error', failedStep: 'Tester', unread: true }),
  fail2: liveIt('fail2', { status: 'error', unread: false }),
  run1: liveIt('run1', { step: 'Implement' }),
  start1: liveIt('start1', { status: 'starting' }),
  done1: liveIt('done1', { status: 'done', unread: true }),
};
const RUNS = {
  live: Object.values(LIVE),
  history: [histIt('p1', { status: 'paused' }), histIt('p9', { status: 'paused', startedAt: loc(7, 8, 0) }), histIt('p8', { status: 'error' })],
  active: [LIVE.ask1, LIVE.pausing1, LIVE.run1, LIVE.start1, liveIt('scan1', { title: 'Scan workspace', groupName: 'Platform' })],
};


test('Needs you holds exactly what the Runs badge counts, in the Runs list order, as dense rows', () => {
  const m = activityModel({ ...RUNS, now: NOW });
  assert.equal(m.counts.needs, countNeedsYou(RUNS));
  assert.deepEqual(m.needs.map((r) => r.key), ['live:ask1', 'live:paused1', 'hist:worca-2/p9', 'live:fail1']);
  assert.deepEqual(m.needs.map((r) => r.href), ['#running/ask1', '#running/paused1', '#history/worca-2/p9', '#running/fail1']);
  assert.deepEqual(m.needs.map((r) => r.project), ['Rollouts', 'worca-cc', 'worca-cc', 'Employee project']);
  assert.deepEqual(m.needs.map((r) => r.pill.text), ['Plan review', 'Paused', 'Paused', 'Tester failed']);
  assert.ok(m.needs.every((r) => r.pill.tone === 'need' && r.kind === 'run'));
  assert.equal(m.needs.length, m.counts.needs);
});

test('unknown cost: no money in the meta; a known cost uses fmtUsd', () => {
  const live = [liveIt('a', { ask: { kind: 'workflow', step: 'Plan' }, cost: null }), liveIt('b', { ask: { kind: 'workflow', step: 'Plan' }, cost: 1.5 }),
    liveIt('c', { ask: { kind: 'workflow', step: 'Plan' }, cost: 0.004 })];
  const m = activityModel({ live, now: NOW });
  const by = Object.fromEntries(m.needs.map((r) => [r.key, r]));
  assert.ok(!/\$/.test(by['live:a'].meta), by['live:a'].meta);
  assert.ok(by['live:b'].meta.endsWith(` · ${fmtUsd(1.5)}`), by['live:b'].meta);
  assert.ok(by['live:c'].meta.endsWith('<$0.01'));
  assert.ok(by['live:a'].meta.length > 0, 'the time stays');
});

const D = (id, status, waiting = 0) => ({ designId: id, title: `T ${id}`, status, waiting });
test('design rows: Needs you while a question waits or it is paused; a live build is only Recent; the Runs badge never counts them', () => {
  const designs = [D('d1', 'building'), D('d4', 'building', 2), D('d5', 'building', 1), D('d6', 'paused'), D('d3', 'done')];
  const m = activityModel({ now: NOW, designs });
  assert.deepEqual(m.needs.map((r) => [r.kind, r.key, r.href, r.pill.text]), [
    ['design', 'design:d4', '#design/d4', '2 questions'], ['design', 'design:d5', '#design/d5', '1 question'], ['design', 'design:d6', '#design/d6', 'Paused']]);
  assert.deepEqual(m.recent.map((r) => [r.key, r.icon, r.text, r.time]), [['design:d1', 'design', 'T d1 building', '']]);
  const base = activityCounts(RUNS);
  assert.deepEqual(activityCounts({ ...RUNS, designs }).needs, base.needs + 3);
  assert.equal(countNeedsYou({ ...RUNS, designs }), countNeedsYou(RUNS));
});

const finished = (id, status, minAgo, extra = {}) => histIt(id, { status, mtime: new Date(NOW - minAgo * 60000).toISOString(), ...extra });
test('recent: newest first; verbs by status; archived and still-running History rows are out; needs keys are excluded', () => {
  const history = [finished('h1', 'done', 30), finished('h2', 'failed', 5), finished('h3', 'stopped', 90), finished('h4', 'done', 1, { archived: true }),
    finished('h5', 'running', 2), finished('h6', 'paused', 3)];
  const active = [liveIt('r1', { startedAt: new Date(NOW - 10 * 60000).toISOString() })];
  const items = recentItems({ active, history, now: NOW, needsKeys: new Set(['hist:worca-2/h2']) });
  assert.deepEqual(items.map((x) => [x.key, x.icon, x.text]), [
    ['live:r1', 'run', 'r1 started'], ['hist:worca-2/h1', 'check', 'h1 finished'], ['hist:worca-2/h3', 'stop', 'h3 stopped']]);
  assert.ok(items.every((x, i) => i === 0 || items[i - 1].ms >= x.ms));
  const all = recentItems({ history, now: NOW });
  assert.equal(all.find((x) => x.key === 'hist:worca-2/h2').icon, 'alert');
  assert.equal(all.find((x) => x.key === 'hist:worca-2/h2').text, 'h2 failed');
});

test('recent: at most RECENT_MAX shown, fresh counts all newer than seenAt; a run under Needs you is not repeated', () => {
  const history = Array.from({ length: 7 }, (_, i) => finished(`h${i}`, 'done', i + 1));
  assert.equal(RECENT_MAX, 4);
  const m = activityModel({ history, now: NOW, seenAt: NOW - 5.5 * 60000 });
  assert.equal(m.recent.length, 4);
  assert.equal(m.counts.fresh, 5, 'h0..h4 are newer than the marker');
  assert.deepEqual(m.recent.map((r) => r.time), ['1m', '2m', '3m', '4m']);
  assert.equal(activityModel({ history, now: NOW, seenAt: null }).counts.fresh, 0, 'no marker: nothing counts as new');
  assert.equal(activityModel({ history, now: NOW, seenAt: NOW }).counts.fresh, 0);
  const needy = activityModel({ ...RUNS, now: NOW });
  const keys = new Set(needy.needs.map((r) => r.key));
  assert.ok(needy.recent.every((r) => !keys.has(r.key)));
});

test('relTime edges', () => {
  const t = (s) => relTime(NOW - s * 1000, NOW);
  assert.equal(t(59), 'now');
  assert.equal(t(60), '1m');
  assert.equal(t(59 * 60), '59m');
  assert.equal(t(60 * 60), '1h');
  assert.equal(t(23 * 3600), '23h');
  assert.equal(t(47 * 3600), 'yesterday');
  assert.equal(t(49 * 3600), '2d');
  assert.equal(relTime(NaN, NOW), '');
  assert.equal(relTime(NOW + 5000, NOW), 'now');
});

test('badge: the amber needs count, else the neutral fresh count, hidden at 0, 99+ capped', () => {
  assert.deepEqual(badgeState({ needs: 2, fresh: 5 }), { tone: 'need', n: 2, text: '2', title: '2 need you' });
  assert.equal(badgeState({ needs: 1 }).title, '1 needs you');
  assert.deepEqual(badgeState({ needs: 0, fresh: 3 }), { tone: '', n: 3, text: '3', title: '3 new' });
  assert.deepEqual(badgeState({}), { tone: '', n: 0, text: '0', title: '' });
  assert.equal(badgeState({ needs: 120 }).text, '99+');
  assert.equal(badgeState({ fresh: 100 }).text, '99+');
  assert.equal(badgeState({ fresh: 99 }).text, '99');
});

test('constants', () => {
  assert.equal(SEEN_KEY, 'worca-cc.activity.seenAt');
  assert.deepEqual(SECTION_EMPTY, { needs: 'Nothing needs you', recent: 'Nothing yet' });
});

test('schedTime / schedDayGroup stay exported for their own callers', () => {
  assert.equal(schedTime(Date.UTC(2026, 9, 9, 2, 0), NOW, 'UTC'), 'Fri 02:00');
  assert.equal(schedDayGroup(Date.UTC(2026, 9, 9, 2, 0), NOW, 'UTC'), 'tomorrow');
  assert.equal(schedDayGroup(Date.UTC(2026, 9, 7, 2, 0), NOW, 'UTC'), 'today');
});

test('Needs you lists a stopped run sequence once: a row that opens its group page, the stop\'s head under it; the count agrees', () => {
  // Plan 04 Δ1: whatever the small-runs flag (app.js passes the sequences always).
  const stop = { position: 1, title: 'Invites', reason: 'failed', waiting: 2, alsoSkips: [], ticketId: 't1' };
  const seq = { id: 'seq_0a1b2c3d', kind: 'sequence', title: 'Onboarding', projectKey: 'worca-2', planning: null, state: 'stopped', stop,
    members: [{ position: 1, title: 'Invites', pipelineId: 'p8', ticketId: 't1', status: 'error' }] };
  const src = { ...RUNS, groups: [seq, { ...seq, id: 'seq_2', stop: null }] };
  const m = activityModel({ ...src, now: NOW, tz: 'UTC' });
  const rows = m.needs.filter((r) => r.key.startsWith('group:'));
  assert.deepEqual(rows, [{ kind: 'group', key: 'group:seq_0a1b2c3d', href: '#group/seq_0a1b2c3d', title: 'Onboarding',
    project: 'worca-2', pill: { text: 'Stopped', tone: 'need' }, meta: '“Invites” failed' }]);
  assert.equal(m.counts.needs, countNeedsYou(RUNS) + 1);
  assert.equal(m.counts.needs, countNeedsYou(src), 'the same number as the sidebar Runs badge');
  assert.deepEqual(activityCounts(src), { needs: countNeedsYou(src), running: 4 });
  // The stopped member already counted on its own (a live failure): the sequence adds nothing.
  const counted = { ...src, live: [...RUNS.live, liveIt('fail9', { pipelineId: 'p8', status: 'error', unread: true })] };
  assert.equal(activityModel({ ...counted, now: NOW, tz: 'UTC' }).needs.filter((r) => r.kind === 'group').length, 0);
  assert.equal(activityCounts(counted).needs, countNeedsYou(counted));
});

test('Needs you: a reviewer stop of a run sequence says who and why, next to a person\'s stop', () => {
  const row = (reviewReason) => {
    const stop = { position: 1, title: 'Invites', reason: 'stopped', waiting: 2, alsoSkips: [], ticketId: 't1', ...(reviewReason ? { by: 'reviewer', reviewReason } : {}) };
    const seq = { id: 'seq_0a1b2c3d', kind: 'sequence', title: 'Onboarding', projectKey: 'worca-2', planning: null, state: 'stopped', stop,
      members: [{ position: 1, title: 'Invites', pipelineId: 'p8', ticketId: 't1', status: 'stopped' }] };
    return activityModel({ ...RUNS, groups: [seq], now: NOW, tz: 'UTC' }).needs.find((r) => r.key.startsWith('group:')).meta;
  };
  assert.equal(row(''), '“Invites” was stopped');
  assert.equal(row('the plan said stop'), '“Invites” was stopped by the reviewer: the plan said stop');
});

test('a growing sequence\'s growth stop (chat flow C15) says its one sentence under the row, never "… failed"', () => {
  const stop = { position: 1, title: 'Plan accounts', reason: 'no-plans', waiting: 0, alsoSkips: [], ticketId: 't1' };
  const seq = { id: 'seq_0b1c2d3e', kind: 'sequence', title: 'Accounts', projectKey: 'worca-2', planning: null, state: 'stopped', stop,
    grow: { state: 'failed', reason: 'no-plans', text: 'its plan index is missing.' },
    members: [{ position: 1, title: 'Plan accounts', pipelineId: 'pg1', ticketId: 't1', status: 'done', plans: true }] };
  const row = activityModel({ ...RUNS, groups: [seq], now: NOW, tz: 'UTC' }).needs.find((r) => r.key === 'group:seq_0b1c2d3e');
  assert.equal(row.meta, '“Plan accounts” wrote no plans: its plan index is missing.');
});
