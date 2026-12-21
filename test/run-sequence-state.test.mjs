// test/run-sequence-state.test.mjs — plan 04 C3: a run sequence's member and sequence states, its stop, the skip
// closure and the runs waiting after a member. Pure: no database, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import { memberStateOf, sequenceSettled, sequenceStateOf, stopOf, skipClosure, waitingAfter } from '../src/core/run-sequence-state.mjs';

const ROW = (status, extra = {}) => ({ id: 'a0000001', status, resume_point: null, ...extra });
const TICKET = (status) => ({ id: 't-1', status });
const POINT = JSON.stringify({ version: 2 });

// The page's four plans (spec/shaper-rebuild.txt:105-112).
const FOUR = [
  { position: 1, title: 'Roles and permissions', dependsOn: [] },
  { position: 2, title: 'Invites', dependsOn: [1] },
  { position: 3, title: 'Billing data', dependsOn: [1] },
  { position: 4, title: 'Billing page', dependsOn: [3] },
];
const withStates = (...states) => FOUR.map((m, i) => ({ ...m, state: states[i], run: null, ticketId: `t${m.position}`, gate: null }));

test('member state: every row of the table of C3, one case each', async () => {
  const st = (facts) => memberStateOf({ skippedAt: null, canceledAt: null, ticket: null, row: null, live: () => null, isLive: () => false, gate: null, ...facts });
  await checkRows([
    { name: 'skippedAt set → skipped (whatever else is known)', run: () => assert.equal(st({ skippedAt: '2026-12-03T10:00:00Z', row: ROW('error') }), 'skipped') },
    { name: 'no row, sequence canceled → canceled', run: () => assert.equal(st({ canceledAt: '2026-12-03T10:00:00Z', ticket: TICKET('canceled') }), 'canceled') },
    { name: 'done and still live (committing its work) → working', run: () => assert.equal(st({ row: ROW('done'), isLive: (id) => id === 'a0000001' }), 'working') },
    { name: 'done → done', run: () => assert.equal(st({ row: ROW('done') }), 'done') },
    { name: 'error → failed', run: () => assert.equal(st({ row: ROW('error') }), 'failed') },
    { name: 'interrupted with no resume point → failed', run: () => assert.equal(st({ row: ROW('interrupted') }), 'failed') },
    { name: 'stopped → stopped', run: () => assert.equal(st({ row: ROW('stopped') }), 'stopped') },
    { name: 'paused → paused', run: () => assert.equal(st({ row: ROW('paused') }), 'paused') },
    { name: 'interrupted with a resume point → paused', run: () => assert.equal(st({ row: ROW('interrupted', { resume_point: POINT }) }), 'paused') },
    { name: 'created, starting, running, pausing → working', run: () => {
      for (const s of ['created', 'starting', 'running', 'pausing']) assert.equal(st({ row: ROW(s) }), 'working', s);
    } },
    { name: 'running and asking → needs-you', run: () => assert.equal(st({ row: ROW('running'), live: (id) => (id === 'a0000001' ? { asking: true } : null) }), 'needs-you') },
    { name: 'no row, ticket scheduled or firing → waiting', run: () => {
      assert.equal(st({ ticket: TICKET('scheduled') }), 'waiting');
      assert.equal(st({ ticket: TICKET('firing') }), 'waiting');
    } },
    { name: 'no row, ticket fired → working', run: () => assert.equal(st({ ticket: TICKET('fired') }), 'working') },
    { name: 'no row, ticket fired within firedLiveMs of its change, or its run live → working; past it → failed (M5)', run: () => {
      const T = Date.parse('2026-12-03T10:00:00Z');
      const fired = { ...TICKET('fired'), updatedAt: new Date(T).toISOString() };
      assert.equal(st({ ticket: fired, now: T + 2 * 60_000, firedLiveMs: 3 * 60_000 }), 'working');
      assert.equal(st({ ticket: fired, now: T + 10 * 60_000, firedLiveMs: 3 * 60_000 }), 'failed');
      assert.equal(st({ ticket: fired, now: T + 10 * 60_000, firedLiveMs: 3 * 60_000, isLive: (id) => id === 't-1' }), 'working', 'its run is still live');
      assert.equal(st({ ticket: fired, now: T + 3 * 60_000 }), 'failed', 'the default is the scheduler\'s three minutes');
    } },
    { name: 'no row, ticket failed, missed, skipped, or canceled while the sequence is not → failed', run: () => {
      for (const s of ['failed', 'missed', 'skipped', 'canceled']) assert.equal(st({ ticket: TICKET(s) }), 'failed', s);
    } },
    { name: 'no ticket and no row → failed', run: () => assert.equal(st({}), 'failed') },
  ]);
});

test('a done run still committing its work reads working, and the sequence is not done', () => {
  const live = new Set(['a0000004']);
  const states = FOUR.map((m) => memberStateOf({ row: ROW('done', { id: `a000000${m.position}` }), isLive: (id) => live.has(id) }));
  assert.deepEqual(states, ['done', 'done', 'done', 'working']);
  assert.equal(sequenceStateOf(withStates(...states), { canceledAt: null }), 'working');
  live.clear();
  const after = FOUR.map((m) => memberStateOf({ row: ROW('done', { id: `a000000${m.position}` }), isLive: (id) => live.has(id) }));
  assert.equal(sequenceStateOf(withStates(...after), { canceledAt: null }), 'done');
});

test('stop: the first open member failed → failed; stopped → stopped; a failed ticket → not-started; a waiting member behind an archived run → not-started; a paused one → no stop', async () => {
  await checkRows([
    { name: 'failed with a run → failed, keyed on its ticket', run: () => {
      const ms = withStates('done', 'failed', 'waiting', 'waiting');
      ms[1].run = 'a0000002';
      assert.deepEqual(stopOf(ms), { position: 2, title: 'Invites', reason: 'failed', ticketId: 't2' });
    } },
    { name: 'stopped → stopped', run: () => {
      const ms = withStates('stopped', 'waiting', 'waiting', 'waiting');
      ms[0].run = 'a0000001';
      assert.deepEqual(stopOf(ms), { position: 1, title: 'Roles and permissions', reason: 'stopped', ticketId: 't1' });
    } },
    { name: 'stopped by the reviewer → by and reviewReason; an empty reason → today\'s object', run: () => {
      const ms = withStates('stopped', 'waiting', 'waiting', 'waiting');
      ms[0].run = 'a0000001';
      ms[0].reviewReason = 'the plan said stop';
      assert.deepEqual(stopOf(ms), { position: 1, title: 'Roles and permissions', reason: 'stopped', ticketId: 't1', by: 'reviewer', reviewReason: 'the plan said stop' });
      ms[0].reviewReason = '';
      assert.deepEqual(stopOf(ms), { position: 1, title: 'Roles and permissions', reason: 'stopped', ticketId: 't1' });
    } },
    { name: 'stopped by the reviewer with a reason of only spaces and full stops → a plain stop; a reason with words keeps its stored text', run: () => {
      const ms = withStates('stopped', 'waiting', 'waiting', 'waiting');
      ms[0].run = 'a0000001';
      const plain = { position: 1, title: 'Roles and permissions', reason: 'stopped', ticketId: 't1' };
      for (const reviewReason of ['', ' . ']) {
        ms[0].reviewReason = reviewReason;
        assert.deepEqual(stopOf(ms), plain);
        assert.equal(sequenceStateOf(ms, { canceledAt: null }), 'stopped');
      }
      ms[0].reviewReason = '  the plan said stop. ';
      assert.deepEqual(stopOf(ms), { ...plain, by: 'reviewer', reviewReason: '  the plan said stop. ' });
    } },
    { name: 'failed with no run (its ticket failed) → not-started', run: () => {
      assert.equal(stopOf(withStates('done', 'failed', 'waiting', 'waiting')).reason, 'not-started');
    } },
    { name: 'waiting behind an archived run (gate gone or bad) → not-started', run: () => {
      const ms = withStates('done', 'waiting', 'waiting', 'waiting');
      ms[1].gate = 'gone';
      assert.deepEqual(stopOf(ms), { position: 2, title: 'Invites', reason: 'not-started', ticketId: 't2' });
      ms[1].gate = { state: 'bad' };
      assert.equal(stopOf(ms).reason, 'not-started');
      ms[1].gate = 'waiting';
      assert.equal(stopOf(ms), null);
    } },
    { name: 'skipped members are passed over', run: () => {
      const ms = withStates('done', 'skipped', 'failed', 'waiting');
      ms[2].run = 'a0000003';
      assert.equal(stopOf(ms).position, 3);
    } },
    { name: 'a paused, a working or a needs-you first open member is no stop; a later failure behind it is none either', run: () => {
      assert.equal(stopOf(withStates('done', 'paused', 'waiting', 'waiting')), null);
      assert.equal(stopOf(withStates('working', 'waiting', 'waiting', 'waiting')), null);
      assert.equal(stopOf(withStates('needs-you', 'failed', 'waiting', 'waiting')), null);
    } },
    { name: 'every member done or skipped → no stop', run: () => assert.equal(stopOf(withStates('done', 'skipped', 'done', 'done')), null) },
  ]);
});

test('sequence state: canceled, stopped, done (done and skipped), needs-you (a question or a paused member), working, waiting', async () => {
  const seq = (states, canceledAt = null) => {
    const ms = withStates(...states);
    for (const m of ms) if (m.state !== 'waiting') m.run = `a000000${m.position}`;
    return sequenceStateOf(ms, { canceledAt });
  };
  await checkRows([
    { name: 'canceled', run: () => assert.equal(seq(['done', 'working', 'canceled', 'canceled'], '2026-12-03T10:00:00Z'), 'canceled') },
    { name: 'stopped', run: () => assert.equal(seq(['done', 'failed', 'waiting', 'waiting']), 'stopped') },
    { name: 'done: every member done or skipped', run: () => assert.equal(seq(['done', 'skipped', 'done', 'skipped']), 'done') },
    { name: 'needs-you: a question', run: () => assert.equal(seq(['done', 'needs-you', 'waiting', 'waiting']), 'needs-you') },
    { name: 'needs-you: a paused member', run: () => assert.equal(seq(['done', 'paused', 'waiting', 'waiting']), 'needs-you') },
    { name: 'working', run: () => assert.equal(seq(['done', 'working', 'waiting', 'waiting']), 'working') },
    { name: 'waiting', run: () => assert.equal(seq(['waiting', 'waiting', 'waiting', 'waiting']), 'waiting') },
  ]);
});

test('skipClosure of the page\'s four: skipping 3 also skips 4; skipping 2 skips nothing else; skipping 1 skips 2, 3 and 4', () => {
  assert.deepEqual(skipClosure(FOUR, 3), [4]);
  assert.deepEqual(skipClosure(FOUR, 2), []);
  assert.deepEqual(skipClosure(FOUR, 1), [2, 3, 4]);
  assert.deepEqual(skipClosure(FOUR, 4), []);
  // The order the members come in does not matter.
  assert.deepEqual(skipClosure([...FOUR].reverse(), 1), [2, 3, 4]);
});

test('waitingAfter: 2 runs after Invites are waiting when Billing page builds on Billing data', () => {
  const ms = withStates('done', 'failed', 'waiting', 'waiting');
  assert.deepEqual(waitingAfter(ms, 2).map((m) => m.position), [3, 4]);
  assert.equal(waitingAfter(ms, 4).length, 0, 'the last run');
  const skipped = withStates('done', 'failed', 'skipped', 'canceled');
  assert.deepEqual(waitingAfter(skipped, 2), [], 'skipped and canceled members do not wait');
});

// Chat flow C15: a sequence that grows. Member 1 is its planning run; the build runs are added when it is done.
const PLANNING = (state, extra = {}) => [{ position: 1, title: 'Plan: Team accounts', state, run: state === 'waiting' ? null : 'a0000001',
  ticketId: 't1', gate: null, dependsOn: [], plans: true, ...extra }];
const GROW = (state, extra = {}) => ({ v: 1, workflowId: 'wf_build', shared: {}, state, ...extra });

test('a planning run that is done, growth pending: working, not done; no stop', () => {
  const ms = PLANNING('done');
  assert.equal(sequenceStateOf(ms, { canceledAt: null, grow: GROW('pending') }), 'working');
  assert.equal(stopOf(ms, { grow: GROW('pending') }), null);
  assert.equal(sequenceSettled(ms, GROW('pending')), false);
  // A plain sequence of one settled member reads done, as before.
  assert.equal(sequenceStateOf(ms, { canceledAt: null }), 'done');
  assert.equal(sequenceSettled(ms, null), true);
});

test('held: a stop at position 1 with the reason open-plans and member 1\'s ticket', () => {
  const grow = GROW('held', { reason: 'open-plans', plans: 4, open: [{ id: 'invites', title: 'Invites' }] });
  assert.deepEqual(stopOf(PLANNING('done'), { grow }), { position: 1, title: 'Plan: Team accounts', reason: 'open-plans', ticketId: 't1' });
  assert.equal(sequenceStateOf(PLANNING('done'), { canceledAt: null, grow }), 'stopped');
  assert.equal(sequenceSettled(PLANNING('done'), grow), false, 'answers are not refused as done');
});

test('failed: the reason no-plans (and too-many, refused), at member 1\'s ticket', async () => {
  await checkRows(['no-plans', 'too-many', 'refused'].map((reason) => ({ name: reason, run: () => {
    const grow = GROW('failed', { reason, text: 'x' });
    assert.deepEqual(stopOf(PLANNING('done'), { grow }), { position: 1, title: 'Plan: Team accounts', reason, ticketId: 't1' });
    assert.equal(sequenceStateOf(PLANNING('done'), { canceledAt: '2026-12-03T10:00:00Z', grow }), 'canceled', 'canceled wins');
    assert.equal(sequenceSettled(PLANNING('done'), grow), false);
  } })));
});

test('a growing sequence: a planning run that failed is an ordinary stop; one still working is none; grown and done is done', () => {
  assert.deepEqual(stopOf(PLANNING('failed'), { grow: GROW('pending') }), { position: 1, title: 'Plan: Team accounts', reason: 'failed', ticketId: 't1' });
  assert.equal(stopOf(PLANNING('working'), { grow: GROW('pending') }), null);
  assert.equal(sequenceStateOf(PLANNING('working'), { grow: GROW('pending') }), 'working');
  const grown = [...PLANNING('done'), { position: 2, title: 'Invites', state: 'done', run: 'a0000002', ticketId: 't2', gate: null, dependsOn: [] }];
  assert.equal(sequenceStateOf(grown, { grow: GROW('done', { plans: 1 }) }), 'done');
  assert.equal(sequenceSettled(grown, GROW('done', { plans: 1 })), true);
  // A build run's failure is the stop, as in a plain sequence.
  grown[1].state = 'failed';
  assert.deepEqual(stopOf(grown, { grow: GROW('done') }), { position: 2, title: 'Invites', reason: 'failed', ticketId: 't2' });
});
