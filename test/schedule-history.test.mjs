// test/schedule-history.test.mjs
// Past starts for the Schedules page (src/core/schedule-history.mjs): every ticket that reached its time, newest first,
// with its run's outcome and clock, the late note and whether its problems are resolved; each series' Last run.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { rowElapsedMs } from '../src/core/artifacts.mjs';
import {
  createTicket, cancelTicket, requestRunNow, markTicketFired, createSchedule, runScheduleNow, skipTicket,
  runDueTickets, updateTicket, getTicket, AFTER_RUN_AT,
} from '../src/core/scheduler.mjs';
import { resolveNotifications } from '../src/core/notifications.mjs';
import { listScheduleStarts, lastRunsOf, withLastRuns } from '../src/core/schedule-history.mjs';

useTempHome(after);

const T0 = Date.parse('2026-12-11T12:00:00Z');
const MIN = 60_000;
const HOUR = 3600_000;
const DIR = '/tmp/worca-sched-history-proj';
const REQ = { projectDir: DIR, prompt: 'Upgrade dependencies', workflowId: 'wf_default' };
const iso = (ms) => new Date(ms).toISOString();
const nightly = { freq: 'daily', time: '02:00', tz: 'UTC', anchor: '2026-12-01' };

beforeEach(() => {
  getDb().exec('DELETE FROM scheduled_runs; DELETE FROM schedules; DELETE FROM notifications; DELETE FROM pipelines;');
});

/** A one-off due at `at`, fired as run `pid` whose row has `status` (no row when status is null). */
function firedAt(at, { pid, status = 'done', startedAt = iso(at), title = null, ...row } = {}) {
  const t = createTicket({ projectDir: DIR, title, runAtMs: at, request: REQ, now: at - HOUR });
  if (status) seedPipelineRow({ id: pid, status, startedAt, updatedAt: startedAt, ...row });
  markTicketFired(t.id, { pipelineId: pid, now: at });
  return t;
}
const ids = (starts) => starts.map((s) => s.ticketId);
const byId = (starts) => new Map(starts.map((s) => [s.ticketId, s]));

test('starts come newest first; an after-run start sorts by its run\'s start', () => {
  const a = firedAt(T0 - 4 * HOUR, { pid: 'pa' });
  const b = firedAt(T0 - 3 * HOUR, { pid: 'pb' });
  const c = firedAt(T0 - 1 * HOUR, { pid: 'pc' });
  // A chained ticket that kept the sentinel time: its start is its run's started_at (2 h ago).
  const d = createTicket({ projectDir: DIR, after: { kind: 'pipeline', id: 'pa' }, request: REQ, now: T0 - 5 * HOUR });
  assert.equal(getTicket(d.id).runAt, AFTER_RUN_AT);
  seedPipelineRow({ id: 'pd', status: 'done', startedAt: iso(T0 - 2 * HOUR) });
  getDb().prepare("UPDATE scheduled_runs SET status = 'fired', pipeline_id = 'pd' WHERE id = ?").run(d.id);
  const starts = listScheduleStarts({ now: T0 });
  assert.deepEqual(ids(starts), [c.id, d.id, b.id, a.id]);
  const sd = byId(starts).get(d.id);
  assert.equal(sd.at, iso(T0 - 2 * HOUR));
  assert.equal(sd.startedAt, iso(T0 - 2 * HOUR));
  // Without a run row the sentinel ticket's start is its last write.
  getDb().prepare("UPDATE scheduled_runs SET pipeline_id = 'p-none', updated_at = ? WHERE id = ?").run(iso(T0 - 30 * MIN), d.id);
  assert.deepEqual(ids(listScheduleStarts({ now: T0 })), [d.id, c.id, b.id, a.id]);
  assert.equal(byId(listScheduleStarts({ now: T0 })).get(d.id).startedAt, null);
  // A start still ahead of `now` is not a past start.
  assert.deepEqual(ids(listScheduleStarts({ now: T0 - 2 * HOUR })), [b.id, a.id]);
  // Equal times keep the ticket id order; limit keeps the newest.
  const twin = firedAt(T0 - 1 * HOUR, { pid: 'pc2' });
  const tie = ids(listScheduleStarts({ now: T0 })).slice(1, 3);
  assert.deepEqual(tie, [c.id, twin.id].sort());
  assert.equal(listScheduleStarts({ now: T0, limit: 2 }).length, 2);
  assert.equal(listScheduleStarts({ now: T0, limit: 0 }).length, 1);
  assert.equal(listScheduleStarts({ now: T0, limit: 9999 }).length, 5);
  // offset skips the newest: the next page carries on where the one before ended.
  const five = ids(listScheduleStarts({ now: T0 }));
  assert.deepEqual(ids(listScheduleStarts({ now: T0, limit: 2, offset: 2 })), five.slice(2, 4));
  assert.deepEqual(ids(listScheduleStarts({ now: T0, limit: 2, offset: 4 })), five.slice(4));
  assert.deepEqual(ids(listScheduleStarts({ now: T0, offset: 9 })), []);
  assert.deepEqual(ids(listScheduleStarts({ now: T0, limit: 2, offset: -1 })), five.slice(0, 2));
  // The cap is 500.
  const ins = getDb().prepare(`INSERT INTO scheduled_runs (id, project_dir, run_at, request, status, created_at, updated_at)
    VALUES (?, ?, ?, '{}', 'skipped', ?, ?)`);
  for (let i = 0; i < 500; i++) ins.run(`cap-${String(i).padStart(3, '0')}`, DIR, iso(T0 - 10 * HOUR), iso(T0 - 11 * HOUR), iso(T0 - 10 * HOUR));
  assert.equal(listScheduleStarts({ now: T0, limit: 9999 }).length, 500);
  assert.equal(listScheduleStarts({ now: T0, limit: 9999, offset: 500 }).length, 5);
  assert.equal(listScheduleStarts({ now: T0 }).length, 200);
  // The row's shape.
  const sa = byId(listScheduleStarts({ now: T0 })).get(a.id);
  assert.deepEqual(Object.keys(sa).sort(), ['at', 'durationMs', 'extraRun', 'late', 'outcome', 'pipelineId', 'projectDir', 'projectKey',
    'resolved', 'scheduleId', 'startedAt', 'ticketId', 'title', 'workspaceId'].sort());
  assert.equal(sa.pipelineId, 'pa');
  assert.equal(sa.scheduleId, null);
  assert.equal(sa.projectDir, DIR);
  assert.equal(sa.extraRun, false);
  assert.equal(sa.late, null);
});

test('a one-off started early with Run now is a past start at once, dated when its run started; a late one keeps its slot', () => {
  const early = firedAt(T0 + 2 * HOUR, { pid: 'p-early', startedAt: iso(T0 - 30 * MIN) });
  const late = firedAt(T0 - 2 * HOUR, { pid: 'p-late', startedAt: iso(T0 - HOUR) });
  const starts = listScheduleStarts({ now: T0 });
  assert.deepEqual(ids(starts), [early.id, late.id]);
  assert.equal(byId(starts).get(early.id).at, iso(T0 - 30 * MIN));
  assert.equal(byId(starts).get(late.id).at, iso(T0 - 2 * HOUR));
  // Bounded by `from`/`to` at that start too.
  assert.deepEqual(ids(listScheduleStarts({ now: T0, fromMs: T0 - 40 * MIN, toMs: T0 })), [early.id]);
});

test('a fired resume ticket is dated at its slot, never at the paused run\'s first start', () => {
  // The resume's run is the paused run itself: it started 3 days before the resume fired.
  const r = firedAt(T0 - HOUR, { pid: 'p-paused', startedAt: iso(T0 - 72 * HOUR) });
  getDb().prepare('UPDATE scheduled_runs SET resume_pipeline_id = ? WHERE id = ?').run('p-paused', r.id);
  assert.equal(byId(listScheduleStarts({ now: T0 })).get(r.id).at, iso(T0 - HOUR));
  assert.deepEqual(ids(listScheduleStarts({ now: T0, fromMs: T0 - 2 * HOUR, toMs: T0 })), [r.id]);
  // On the sentinel time (it waited for another run) it starts at its last write, not at the run's first start.
  getDb().prepare('UPDATE scheduled_runs SET run_at = ?, updated_at = ? WHERE id = ?').run(AFTER_RUN_AT, iso(T0 - 2 * HOUR), r.id);
  assert.equal(byId(listScheduleStarts({ now: T0 })).get(r.id).at, iso(T0 - 2 * HOUR));
});

test('each fired start reads its run\'s outcome', () => {
  const cases = [
    ['done', 'finished'], ['error', 'error'], ['failed', 'error'], ['stopped', 'stopped'], ['paused', 'paused'],
    ['interrupted', 'paused'], ['running', 'running'], ['pausing', 'running'], ['created', 'running'], ['someday', 'running'],
    [null, 'gone'],
  ];
  const want = new Map();
  cases.forEach(([status, outcome], i) => {
    const t = firedAt(T0 - (i + 1) * MIN, { pid: `p-${i}`, status });
    want.set(t.id, outcome);
  });
  // Every other ticket reads its own status word.
  const canceled = createTicket({ projectDir: DIR, runAtMs: T0 - 2 * HOUR, request: REQ, now: T0 - 3 * HOUR });
  cancelTicket(canceled.id, { now: T0 - HOUR });
  want.set(canceled.id, 'canceled');
  const skipped = createTicket({ projectDir: DIR, runAtMs: T0 - 2 * HOUR, request: REQ, now: T0 - 3 * HOUR });
  skipTicket(getTicket(skipped.id), 'no longer applies', { now: T0 - HOUR });
  want.set(skipped.id, 'skipped');
  const failed = createTicket({ projectDir: DIR, runAtMs: T0 - 2 * HOUR, request: REQ, now: T0 - 3 * HOUR });
  getDb().prepare("UPDATE scheduled_runs SET status = 'failed' WHERE id = ?").run(failed.id);
  want.set(failed.id, 'failed');
  // A waiting ticket is not a past start.
  createTicket({ projectDir: DIR, runAtMs: T0 - 2 * HOUR, request: REQ, now: T0 - 3 * HOUR });
  const got = new Map(listScheduleStarts({ now: T0 }).map((s) => [s.ticketId, s.outcome]));
  assert.deepEqual(got, want);
});

test('durations are the run clock', () => {
  const done = firedAt(T0 - 3 * HOUR, { pid: 'p-done', status: 'done', elapsedMs: 5000 });
  const err = firedAt(T0 - 2 * HOUR, { pid: 'p-err', status: 'error', elapsedMs: 1000, elapsedSince: T0 - 2 * HOUR, heartbeatAt: iso(T0 - 2 * HOUR + 30_000) });
  const stopped = firedAt(T0 - 90 * MIN, { pid: 'p-stop', status: 'stopped', elapsedMs: 7000 });
  const running = firedAt(T0 - HOUR, { pid: 'p-run', status: 'running', elapsedMs: 4000 });
  const paused = firedAt(T0 - 30 * MIN, { pid: 'p-pause', status: 'paused', elapsedMs: 4000 });
  const row = (id) => getDb().prepare('SELECT * FROM pipelines WHERE id = ?').get(id);
  const s = byId(listScheduleStarts({ now: T0 }));
  assert.equal(s.get(done.id).durationMs, rowElapsedMs(row('p-done')));
  assert.equal(s.get(done.id).durationMs, 5000);
  assert.equal(s.get(err.id).durationMs, rowElapsedMs(row('p-err')));
  assert.equal(s.get(err.id).durationMs, 31_000);
  assert.equal(s.get(stopped.id).durationMs, 7000);
  assert.equal(s.get(running.id).durationMs, null);
  assert.equal(s.get(paused.id).durationMs, null);
});

test('a missed ticket is a past start; a one-off canceled before its time is not', async () => {
  const missed = createTicket({ projectDir: DIR, runAtMs: T0 - 2 * HOUR, request: REQ, ifMissed: 'skip', now: T0 - 3 * HOUR });
  await runDueTickets({ now: T0 - HOUR, start: async () => ({ ok: true }) });
  assert.equal(getTicket(missed.id).status, 'missed');
  // Canceled while its time was still ahead: never due.
  const future = createTicket({ projectDir: DIR, runAtMs: T0 + HOUR, request: REQ, now: T0 - HOUR });
  cancelTicket(future.id, { now: T0 - 30 * MIN });
  // Canceled while it waited on another run: never due either.
  const waiting = createTicket({ projectDir: DIR, after: { kind: 'pipeline', id: 'p-nope' }, request: REQ, now: T0 - HOUR });
  cancelTicket(waiting.id, { now: T0 - 20 * MIN });
  // Canceled after its time had come (never fired): a past start.
  const late = createTicket({ projectDir: DIR, runAtMs: T0 - 3 * HOUR, request: REQ, now: T0 - 4 * HOUR });
  cancelTicket(late.id, { now: T0 - 10 * MIN });
  const starts = listScheduleStarts({ now: T0 });
  assert.deepEqual(ids(starts), [missed.id, late.id]);
  // Its time passing later does not make the early cancel a past start.
  assert.deepEqual(ids(listScheduleStarts({ now: T0 + 2 * HOUR })), [missed.id, late.id]);
  const m = byId(starts).get(missed.id);
  assert.equal(m.outcome, 'missed');
  assert.equal(m.at, iso(T0 - 2 * HOUR));
  assert.equal(m.resolved, false);
  assert.equal(m.pipelineId, null);
  assert.equal(m.durationMs, null);
  resolveNotifications({ ticketId: missed.id, now: new Date(T0) });
  assert.equal(byId(listScheduleStarts({ now: T0 })).get(missed.id).resolved, true);
});

test('late: Run now after a miss is by a person, a finished predecessor is not', async () => {
  const missed = createTicket({ projectDir: DIR, runAtMs: T0 - 2 * HOUR, request: REQ, ifMissed: 'skip', now: T0 - 3 * HOUR });
  await runDueTickets({ now: T0 - HOUR, start: async () => ({ ok: true }) });
  assert.equal(getTicket(missed.id).status, 'missed');
  requestRunNow(missed.id, { now: T0 - 50 * MIN, by: 'alice' });
  seedPipelineRow({ id: 'p-now', status: 'running', startedAt: iso(T0 - 50 * MIN) });
  await runDueTickets({ now: T0 - 50 * MIN, start: async () => ({ ok: true, pipelineId: 'p-now' }) });
  assert.equal(getTicket(missed.id).status, 'fired');
  const a = byId(listScheduleStarts({ now: T0 })).get(missed.id);
  assert.deepEqual(a.late, { byPerson: true, by: 'alice' });
  assert.equal(a.outcome, 'running');
  assert.equal(a.resolved, true);

  // A chained ticket missed because its run before ended badly, then set to wait on a run that finished.
  seedPipelineRow({ id: 'p-bad', status: 'error', title: 'Bad', startedAt: iso(T0 - 3 * HOUR) });
  seedPipelineRow({ id: 'p-good', status: 'done', title: 'Good', startedAt: iso(T0 - 3 * HOUR) });
  const chained = createTicket({ projectDir: DIR, after: { kind: 'pipeline', id: 'p-bad' }, request: REQ, now: T0 - 3 * HOUR });
  await runDueTickets({ now: T0 - 40 * MIN, start: async () => ({ ok: true }) });
  assert.equal(getTicket(chained.id).status, 'missed');
  updateTicket(chained.id, { after: { kind: 'pipeline', id: 'p-good' } }, { now: T0 - 30 * MIN, by: 'bob' });
  seedPipelineRow({ id: 'p-chain', status: 'done', startedAt: iso(T0 - 20 * MIN) });
  await runDueTickets({ now: T0 - 20 * MIN, start: async () => ({ ok: true, pipelineId: 'p-chain' }) });
  assert.equal(getTicket(chained.id).status, 'fired');
  const b = byId(listScheduleStarts({ now: T0 })).get(chained.id);
  assert.deepEqual(b.late, { byPerson: false, by: 'bob' });
  assert.equal(b.outcome, 'finished');
  // A start on time has no late note.
  const onTime = firedAt(T0 - 10 * MIN, { pid: 'p-ontime' });
  assert.equal(byId(listScheduleStarts({ now: T0 })).get(onTime.id).late, null);
});

test('resolved follows the ticket\'s problem notices', async () => {
  const { addNotification } = await import('../src/core/notifications.mjs');
  const quiet = firedAt(T0 - 3 * HOUR, { pid: 'p-quiet', status: 'error' });
  const noisy = firedAt(T0 - 2 * HOUR, { pid: 'p-noisy', status: 'error' });
  addNotification({ kind: 'run_error', ticketId: noisy.id, title: 'x', message: 'ended with an error.', now: new Date(T0 - HOUR) });
  addNotification({ kind: 'failed', ticketId: noisy.id, title: 'x', message: 'could not start.', now: new Date(T0 - HOUR) });
  // An info row is never a problem.
  addNotification({ kind: 'late', severity: 'info', ticketId: quiet.id, title: 'x', message: 'started late.', now: new Date(T0 - HOUR) });
  const read = () => byId(listScheduleStarts({ now: T0 }));
  assert.equal(read().get(quiet.id).resolved, true);
  assert.equal(read().get(noisy.id).resolved, false);
  resolveNotifications({ ticketId: noisy.id, kinds: ['failed'], now: new Date(T0) });
  assert.equal(read().get(noisy.id).resolved, false);
  resolveNotifications({ ticketId: noisy.id, now: new Date(T0) });
  assert.equal(read().get(noisy.id).resolved, true);
  // A missed slot nobody was told about is not settled; an info row does not tell.
  const untold = createTicket({ projectDir: DIR, runAtMs: T0 - 4 * HOUR, request: REQ, now: T0 - 5 * HOUR });
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id = ?").run(untold.id);
  assert.equal(read().get(untold.id).resolved, false);
  addNotification({ kind: 'late', severity: 'info', ticketId: untold.id, title: 'x', message: 'started late.', now: new Date(T0 - HOUR) });
  assert.equal(read().get(untold.id).resolved, false);
});

test('from and to bound the time', () => {
  const a = firedAt(T0 - 3 * HOUR, { pid: 'pa' });
  const b = firedAt(T0 - 2 * HOUR, { pid: 'pb' });
  const c = firedAt(T0 - 1 * HOUR, { pid: 'pc' });
  assert.deepEqual(ids(listScheduleStarts({ now: T0, fromMs: T0 - 3 * HOUR, toMs: T0 - 2 * HOUR })), [b.id, a.id]);
  assert.deepEqual(ids(listScheduleStarts({ now: T0, fromMs: T0 - 2 * HOUR, toMs: T0 - HOUR })), [c.id, b.id]);
  assert.deepEqual(ids(listScheduleStarts({ now: T0, fromMs: T0 - 2 * HOUR + 1, toMs: T0 - HOUR - 1 })), []);
  assert.deepEqual(ids(listScheduleStarts({ now: T0, fromMs: T0 - 2 * HOUR })), [c.id, b.id]);
  assert.deepEqual(ids(listScheduleStarts({ now: T0, toMs: T0 - 2 * HOUR })), [b.id, a.id]);
});

test('lastRunsOf skips missed and skipped slots and reads one row per series', async () => {
  const s1 = createSchedule({ title: 'Nightly', projectDir: DIR, request: REQ, rule: nightly, now: T0 - 5 * 24 * HOUR }).schedule;
  const s2 = createSchedule({ title: 'Other', projectDir: DIR, request: REQ, rule: nightly, now: T0 - 5 * 24 * HOUR }).schedule;
  const s3 = createSchedule({ title: 'Never', projectDir: DIR, request: REQ, rule: nightly, now: T0 - 5 * 24 * HOUR }).schedule;
  const occ = (sid, at, status, pid = null) => {
    const t = createTicket({ scheduleId: sid, projectDir: DIR, runAtMs: at, request: REQ, now: at - HOUR });
    getDb().prepare('UPDATE scheduled_runs SET status = ?, pipeline_id = ? WHERE id = ?').run(status, pid, t.id);
    return t;
  };
  seedPipelineRow({ id: 'p1-old', status: 'done', startedAt: iso(T0 - 4 * 24 * HOUR), elapsedMs: 9000 });
  seedPipelineRow({ id: 'p1-new', status: 'error', startedAt: iso(T0 - 3 * 24 * HOUR), elapsedMs: 3000 });
  occ(s1.id, T0 - 4 * 24 * HOUR, 'fired', 'p1-old');
  occ(s1.id, T0 - 3 * 24 * HOUR, 'fired', 'p1-new');
  occ(s1.id, T0 - 2 * 24 * HOUR, 'missed');
  occ(s1.id, T0 - 1 * 24 * HOUR, 'skipped');
  occ(s1.id, T0 - 12 * HOUR, 'canceled');
  occ(s2.id, T0 - 2 * 24 * HOUR, 'failed');
  occ(s3.id, T0 - 2 * 24 * HOUR, 'missed');
  // An occurrence whose slot is still ahead of `now` and has not started is not a past start yet.
  occ(s1.id, T0 + 2 * HOUR, 'scheduled');
  const last = lastRunsOf([s1.id, s2.id, s3.id, 'sch_unknown'], { now: T0 });
  assert.ok(last instanceof Map);
  assert.deepEqual(last.get(s1.id), { at: iso(T0 - 3 * 24 * HOUR), outcome: 'error', durationMs: 3000, pipelineId: 'p1-new' });
  assert.deepEqual(last.get(s2.id), { at: iso(T0 - 2 * 24 * HOUR), outcome: 'failed', durationMs: null, pipelineId: null });
  assert.equal(last.has(s3.id), false);
  assert.equal(last.has('sch_unknown'), false);
  assert.equal(lastRunsOf([]).size, 0);
  // An occurrence started before its slot is the Last run at once, dated when its run started.
  seedPipelineRow({ id: 'p1-early', status: 'done', startedAt: iso(T0 - HOUR), elapsedMs: 1 });
  occ(s1.id, T0 + 3 * HOUR, 'fired', 'p1-early');
  assert.deepEqual(lastRunsOf([s1.id], { now: T0 }).get(s1.id), { at: iso(T0 - HOUR), outcome: 'finished', durationMs: 1, pipelineId: 'p1-early' });
  // An extra run (Run now on the series) is a start of that series too.
  const extra = runScheduleNow(s1.id, { now: Date.now() - HOUR });
  seedPipelineRow({ id: 'p1-extra', status: 'done', startedAt: iso(Date.now() - HOUR), elapsedMs: 100 });
  getDb().prepare("UPDATE scheduled_runs SET status = 'fired', pipeline_id = 'p1-extra' WHERE id = ?").run(extra.id);
  assert.equal(lastRunsOf([s1.id]).get(s1.id).pipelineId, 'p1-extra');
  assert.equal(listScheduleStarts({ scheduleId: s1.id }).find((s) => s.ticketId === extra.id).extraRun, true);
  assert.equal(listScheduleStarts({ scheduleId: s2.id }).length, 1);
  // withLastRuns puts it on every row, null when none.
  const rows = withLastRuns([{ id: s1.id, title: 'Nightly' }, { id: s3.id, title: 'Never' }]);
  assert.equal(rows[0].lastRun.pipelineId, 'p1-extra');
  assert.equal(rows[0].title, 'Nightly');
  assert.equal(rows[1].lastRun, null);
  assert.deepEqual(withLastRuns([]), []);
});
