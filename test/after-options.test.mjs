// test/after-options.test.mjs — the New schedule dialog's After a run list (src/core/after-options.mjs):
// a line of runs is offered by its last run with how far along the row is, timed and waiting options
// say when they start, and recently finished runs of the same target are offered too.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { createTicket } from '../src/core/scheduler.mjs';
import { projectKey } from '../src/core/store.mjs';
import { afterOptions, finishedRunsFor, FINISHED_KEEP_MS, FINISHED_MAX } from '../src/core/after-options.mjs';

useTempHome(after);

const DIR = '/tmp/worca-after-options-proj';
const OTHER = '/tmp/worca-after-options-other';
const NOW = Date.parse('2026-12-12T12:00:00.000Z');
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const SENTINEL = '9999-12-31T00:00:00.000Z';

beforeEach(() => {
  getDb().exec('DELETE FROM scheduled_runs; DELETE FROM schedules; DELETE FROM pipelines;');
});

// Literals in the shapes the route hands over.
const run = (pipelineId, status = 'running', title = pipelineId) => ({ pipelineId, runId: null, title, status });
const timed = (id, runAt, title = id) => ({ id, title, status: 'scheduled', runAt, after: null });
const waits = (id, afterTitle, title = id) => ({ id, title, status: 'scheduled', runAt: SENTINEL, after: { kind: 'ticket', id: 'x', policy: 'done', title: afterTitle, status: 'scheduled', pipelineId: null } });
const member = (o, i) => ({ ticketId: null, pipelineId: null, title: null, state: 'waiting', after: i === 0 ? null : i, ...o });
const line = (...ms) => {
  const members = ms.map(member);
  members[0].waitsFor = members[0].waitsFor ?? null;
  return { id: 'c', title: members[0].title, members };
};
const byId = (opts) => new Map(opts.map((o) => [o.id, o]));

test('the constants: seven days, three runs', () => {
  assert.equal(FINISHED_KEEP_MS, 7 * DAY);
  assert.equal(FINISHED_MAX, 3);
});

test('a line of 12 is offered by its last run only, with size 12, run 3 current and running', () => {
  // Runs 1-2 done, run 3 going, runs 4-12 waiting tickets.
  const runs = [run('p3', 'running', 'Run 3')];
  const tickets = [];
  const ms = [];
  for (let i = 1; i <= 12; i++) {
    if (i <= 2) ms.push({ pipelineId: `p${i}`, state: 'done', title: `Run ${i}` });
    else if (i === 3) ms.push({ pipelineId: 'p3', ticketId: 't3', state: 'current', title: 'Run 3' });
    else { ms.push({ ticketId: `t${i}`, state: 'waiting', title: `Run ${i}` }); tickets.push(waits(`t${i}`, `Run ${i - 1}`, `Run ${i}`)); }
  }
  const opts = afterOptions({ runs, tickets, finished: [], chains: [line(...ms)] });
  assert.equal(opts.length, 1, 'only the end of the row is offered');
  const [o] = opts;
  assert.equal(o.kind, 'ticket');
  assert.equal(o.id, 't12');
  assert.equal(o.title, 'Run 12');
  assert.deepEqual(o.row, { size: 12, current: 3, currentStatus: 'running' });
  assert.equal(o.finishedAt, null);
  assert.equal(o.branchGone, false);
  assert.deepEqual(Object.keys(o).sort(), ['branchGone', 'finishedAt', 'id', 'kind', 'row', 'startsAt', 'status', 'title', 'waitsFor']);
  // A current member that is not in `runs` (another host's fired ticket, not linked yet) reads running.
  const gone = afterOptions({ runs: [], tickets, finished: [], chains: [line(...ms)] });
  assert.deepEqual(gone.find((x) => x.id === 't12').row, { size: 12, current: 3, currentStatus: 'running' });
  // No current member: current and currentStatus are null.
  const idle = ms.map((m) => (m.state === 'current' ? { ...m, state: 'done' } : m));
  assert.deepEqual(afterOptions({ runs, tickets, finished: [], chains: [line(...idle)] }).find((x) => x.id === 't12').row, { size: 12, current: null, currentStatus: null });
});

test('a line whose head is timed gives startsAt; one whose head waits gives waitsFor', () => {
  const at = iso(NOW + 11 * HOUR);
  // Head in this target's ticket list.
  let opts = afterOptions({
    runs: [], tickets: [timed('h1', at, 'Head'), waits('e1', 'Head', 'End')], finished: [],
    chains: [line({ ticketId: 'h1', title: 'Head' }, { ticketId: 'e1', title: 'End' })],
  });
  assert.deepEqual(opts.map((o) => [o.id, o.startsAt, o.waitsFor, o.row && o.row.size]), [['e1', at, null, 2]]);
  // Head not in the list (another target's ticket): read from the store.
  const head = createTicket({ projectDir: OTHER, title: 'Elsewhere', runAtMs: NOW + 5 * HOUR, request: { prompt: 'x' }, now: NOW });
  opts = afterOptions({
    runs: [], tickets: [waits('e2', 'Elsewhere', 'End 2')], finished: [],
    chains: [line({ ticketId: head.id, title: 'Elsewhere' }, { ticketId: 'e2', title: 'End 2' })],
  });
  assert.deepEqual(opts.map((o) => [o.id, o.startsAt, o.waitsFor]), [['e2', iso(NOW + 5 * HOUR), null]]);
  // Head waits for a run outside the chain: waitsFor is that title, and its sentinel runAt is never read.
  opts = afterOptions({
    runs: [], tickets: [waits('h3', 'Nightly', 'Head 3'), waits('e3', 'Head 3', 'End 3')], finished: [],
    chains: [line({ ticketId: 'h3', title: 'Head 3', waitsFor: { title: 'Nightly' } }, { ticketId: 'e3', title: 'End 3' })],
  });
  assert.deepEqual(opts.map((o) => [o.id, o.startsAt, o.waitsFor]), [['e3', null, 'Nightly']]);
  // A head that waits but whose predecessor's title is gone: 'another run', never the sentinel.
  opts = afterOptions({
    runs: [], tickets: [waits('h4', null, 'Head 4'), waits('e4', 'Head 4', 'End 4')], finished: [],
    chains: [line({ ticketId: 'h4', title: 'Head 4' }, { ticketId: 'e4', title: 'End 4' })],
  });
  assert.deepEqual(opts.map((o) => [o.id, o.startsAt, o.waitsFor]), [['e4', null, 'another run']]);
  // A head that already started no longer "starts": no startsAt from its old slot (the stored ticket has one).
  const h5 = createTicket({ projectDir: DIR, title: 'Head 5', runAtMs: NOW - HOUR, request: { prompt: 'x' }, now: NOW - 2 * HOUR });
  opts = afterOptions({
    runs: [run('p5', 'running', 'Head 5')], tickets: [waits('e5', 'Head 5', 'End 5')], finished: [],
    chains: [line({ ticketId: h5.id, pipelineId: 'p5', title: 'Head 5', state: 'current' }, { ticketId: 'e5', title: 'End 5' })],
  });
  assert.deepEqual(opts.map((o) => [o.id, o.startsAt, o.waitsFor]), [['e5', null, null]]);
});

test('a forked chain\'s members are offered plain', () => {
  // Root R, then A and B both after R (after === 1 for both): a fork, not a line.
  const opts = afterOptions({
    runs: [run('pR', 'running', 'Root')],
    tickets: [waits('tA', 'Root', 'A'), waits('tB', 'Root', 'B')], finished: [],
    chains: [{ id: 'p:pR', title: 'Root', members: [
      member({ pipelineId: 'pR', state: 'current', title: 'Root', waitsFor: null }, 0),
      member({ ticketId: 'tA', title: 'A', after: 1 }, 1),
      member({ ticketId: 'tB', title: 'B', after: 1 }, 2),
    ] }],
  });
  assert.deepEqual(opts.map((o) => [o.id, o.row]), [['pR', null], ['tA', null], ['tB', null]]);
});

test('a line whose last member has no option keeps its members plain', () => {
  // The last member was missed (left out of the tickets): nothing to put the row on.
  const opts = afterOptions({
    runs: [run('p1', 'running', 'One')], tickets: [waits('t2', 'One', 'Two')], finished: [],
    chains: [line({ pipelineId: 'p1', state: 'current', title: 'One' }, { ticketId: 't2', title: 'Two' }, { ticketId: 't3', title: 'Three', state: 'failed' })],
  });
  assert.deepEqual(opts.map((o) => [o.id, o.row]), [['p1', null], ['t2', null]]);
});

test('a paused current run gives currentStatus paused; an interrupted one interrupted', () => {
  for (const status of ['paused', 'interrupted']) {
    const opts = afterOptions({
      runs: [run('p1', status, 'One')], tickets: [waits('t2', 'One', 'Two')], finished: [],
      chains: [line({ pipelineId: 'p1', state: 'current', title: 'One' }, { ticketId: 't2', title: 'Two' })],
    });
    assert.deepEqual(opts.map((o) => [o.id, o.row]), [['t2', { size: 2, current: 1, currentStatus: status }]]);
  }
});

test('a lone after-ticket gives waitsFor its predecessor\'s title', () => {
  const at = iso(NOW + HOUR);
  const opts = afterOptions({ runs: [], tickets: [waits('w', 'Deploy docs', 'Lone'), waits('u', null, 'Unknown'), timed('t', at, 'Timed')], finished: [], chains: [] });
  const m = byId(opts);
  assert.deepEqual([m.get('w').waitsFor, m.get('w').startsAt, m.get('w').row], ['Deploy docs', null, null]);
  assert.equal(m.get('u').waitsFor, 'another run');
  assert.deepEqual([m.get('t').startsAt, m.get('t').waitsFor], [at, null]);
  assert.deepEqual([m.get('t').kind, m.get('t').status, m.get('t').title], ['ticket', 'scheduled', 'Timed']);
});

test('finishedRunsFor keeps done, same-target, unarchived, non-test runs from the last 7 days, newest first, at most 3; reads finished_at, else updated_at', () => {
  const key = projectKey(DIR);
  const seed = (id, { status = 'done', k = key, finishedAt = null, updatedAt = iso(NOW - DAY), target = 'project', workspaceKey = null } = {}) => {
    seedPipelineRow({ id, title: `T ${id}`, status, projectKey: k, target, workspaceKey, startedAt: iso(NOW - 10 * DAY), updatedAt });
    if (finishedAt) getDb().prepare('UPDATE pipelines SET finished_at = ? WHERE id = ?').run(finishedAt, id);
  };
  seed('f1', { finishedAt: iso(NOW - 2 * HOUR), updatedAt: iso(NOW - 8 * DAY) });   // finished_at wins over an old updated_at
  seed('f2', { updatedAt: iso(NOW - 3 * HOUR) });                                    // no finished_at: updated_at
  seed('f3', { finishedAt: iso(NOW - 6 * DAY) });
  seed('f4', { finishedAt: iso(NOW - 6.5 * DAY) });                                  // 4th newest: cut by max
  seed('old', { finishedAt: iso(NOW - 9 * DAY), updatedAt: iso(NOW - HOUR) });        // finished 9 days ago
  seed('arch', { finishedAt: iso(NOW - HOUR) });
  getDb().prepare('UPDATE pipelines SET archived_at = ? WHERE id = ?').run(iso(NOW), 'arch');
  seed('try', { finishedAt: iso(NOW - HOUR) });
  getDb().prepare('UPDATE pipelines SET is_test = 1 WHERE id = ?').run('try');
  seed('stop', { status: 'stopped', finishedAt: iso(NOW - HOUR) });
  seed('err', { status: 'error', updatedAt: iso(NOW - HOUR) });
  seed('other', { k: projectKey(OTHER), finishedAt: iso(NOW - HOUR) });
  seed('wsrun', { target: 'workspace', workspaceKey: 'wks-1', finishedAt: iso(NOW - HOUR) });
  assert.deepEqual(finishedRunsFor({ projectDir: DIR, now: NOW }), [
    { pipelineId: 'f1', title: 'T f1', finishedAt: iso(NOW - 2 * HOUR) },
    { pipelineId: 'f2', title: 'T f2', finishedAt: iso(NOW - 3 * HOUR) },
    { pipelineId: 'f3', title: 'T f3', finishedAt: iso(NOW - 6 * DAY) },
  ]);
  assert.deepEqual(finishedRunsFor({ projectDir: DIR, now: NOW, max: 10 }).map((r) => r.pipelineId), ['f1', 'f2', 'f3', 'f4']);
  assert.deepEqual(finishedRunsFor({ projectDir: DIR, now: NOW, keepMs: 4 * HOUR }).map((r) => r.pipelineId), ['f1', 'f2']);
  // A workspace target reads workspace_key only.
  assert.deepEqual(finishedRunsFor({ workspaceId: 'wks-1', now: NOW }).map((r) => r.pipelineId), ['wsrun']);
});

test('no target gives no finished runs', () => {
  seedPipelineRow({ id: 'f1', title: 'x', status: 'done', projectKey: projectKey(DIR), startedAt: iso(NOW - HOUR), updatedAt: iso(NOW - HOUR) });
  assert.deepEqual(finishedRunsFor({ now: NOW }), []);
  assert.deepEqual(finishedRunsFor({ projectDir: null, workspaceId: null, now: NOW }), []);
});

test('a finished run that belongs to a live chain is left out', () => {
  const finished = [
    { pipelineId: 'fA', title: 'In a chain', finishedAt: iso(NOW - HOUR) },
    { pipelineId: 'fB', title: 'Alone', finishedAt: iso(NOW - 2 * HOUR) },
  ];
  const opts = afterOptions({
    runs: [], tickets: [waits('t2', 'In a chain', 'Next')], finished,
    chains: [line({ pipelineId: 'fA', state: 'done', title: 'In a chain' }, { ticketId: 't2', title: 'Next' })],
  });
  assert.deepEqual(opts.map((o) => o.id), ['t2', 'fB']);
  const f = opts.find((o) => o.id === 'fB');
  assert.deepEqual(f, { kind: 'pipeline', id: 'fB', title: 'Alone', status: 'done', startsAt: null, waitsFor: null, row: null, finishedAt: iso(NOW - 2 * HOUR), branchGone: false });
});

test('at most three finished runs are offered, counted after the chain members are left out', () => {
  const finished = ['fA', 'fB', 'fC', 'fD', 'fE', 'fF'].map((id, i) => ({ pipelineId: id, title: id, finishedAt: iso(NOW - (i + 1) * HOUR) }));
  const opts = afterOptions({
    runs: [], tickets: [waits('t2', 'fA', 'Next'), waits('t3', 'fB', 'Then')], finished,
    chains: [
      line({ pipelineId: 'fA', state: 'done', title: 'fA' }, { ticketId: 't2', title: 'Next' }),
      line({ pipelineId: 'fB', state: 'done', title: 'fB' }, { ticketId: 't3', title: 'Then' }),
    ],
  });
  assert.deepEqual(opts.filter((o) => o.finishedAt).map((o) => o.id), ['fC', 'fD', 'fE']);
});

test('a finished run the route already lists is offered once, as the route lists it', () => {
  const opts = afterOptions({
    runs: [run('fC', 'running', 'Still listed')], tickets: [], chains: [],
    finished: [{ pipelineId: 'fC', title: 'Still listed', finishedAt: iso(NOW - HOUR) }, { pipelineId: 'fD', title: 'Done', finishedAt: iso(NOW - 2 * HOUR) }],
  });
  assert.deepEqual(opts.map((o) => [o.id, o.finishedAt]), [['fC', null], ['fD', iso(NOW - 2 * HOUR)]]);
});

test('the order: going, paused, timed by time, waiting, finished', () => {
  const runs = [run('rPaused', 'paused', 'Paused run'), run('rGo', 'running', 'Going run'), run('rInt', 'interrupted', 'Interrupted run'), run('rStart', 'starting', 'Starting run'), run('rLine', 'running', 'Line head')];
  const tickets = [
    timed('tLate', iso(NOW + 9 * HOUR), 'Late'),
    timed('tEarly', iso(NOW + 2 * HOUR), 'Early'),
    waits('wZ', 'Zeta', 'Waits Z'),
    waits('wA', 'Alpha', 'Waits A'),
    { id: 'tFiring', title: 'Firing', status: 'firing', runAt: iso(NOW - HOUR), after: null },
    waits('lineEnd', 'Line head', 'Line end'),
    timed('pHead', iso(NOW + 5 * HOUR), 'Paused line head'),
  ];
  const finished = [
    { pipelineId: 'fOld', title: 'Older', finishedAt: iso(NOW - 5 * HOUR) },
    { pipelineId: 'fNew', title: 'Newer', finishedAt: iso(NOW - HOUR) },
  ];
  const chains = [
    // A row whose current run is going sorts with the going runs, in the route's order (after rStart).
    line({ pipelineId: 'rLine', state: 'current', title: 'Line head' }, { ticketId: 'lineEnd', title: 'Line end' }),
  ];
  const opts = afterOptions({ runs, tickets, finished, chains });
  assert.deepEqual(opts.map((o) => o.id), [
    'rGo', 'rStart', 'lineEnd',        // (a) going, route order
    'rPaused', 'rInt',                 // (b) paused and interrupted
    'tFiring', 'tEarly', 'pHead', 'tLate', // (c) by start time (a firing ticket's slot is past, so first)
    'wA', 'wZ',                        // (d) by the title it waits for
    'fNew', 'fOld',                    // (f) finished, newest first
  ]);
  // A row whose current run is paused sorts with the paused runs.
  const pausedRow = afterOptions({
    runs: [run('rGo', 'running', 'Going'), run('pp', 'paused', 'PP')], tickets: [waits('pe', 'PP', 'PE')], finished: [],
    chains: [line({ pipelineId: 'pp', state: 'current', title: 'PP' }, { ticketId: 'pe', title: 'PE' })],
  });
  assert.deepEqual(pausedRow.map((o) => o.id), ['rGo', 'pe']);
  // Anything else (e): a ticket with neither a time nor a predecessor sits between waiting and finished.
  const odd = afterOptions({
    runs: [], tickets: [{ id: 'odd', title: 'Odd', status: 'scheduled', runAt: null, after: null }, waits('w', 'W', 'W1')],
    finished: [{ pipelineId: 'f', title: 'F', finishedAt: iso(NOW - HOUR) }], chains: [],
  });
  assert.deepEqual(odd.map((o) => o.id), ['w', 'odd', 'f']);
});
