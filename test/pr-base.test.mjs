// test/pr-base.test.mjs — the base branch of a stack's last merged PR (src/core/pr-base.mjs, pipelines.pr_base):
// which runs are asked, one host read per PR, what a failed read does, and the stored base on every PR reader.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { persistPrBase, persistPrState, readPrState } from '../src/core/artifacts.mjs';
import { fillPrBases, prBaseWanted, PR_BASE_RETRY_MS, _testing } from '../src/core/pr-base.mjs';

useTempHome(after);
beforeEach(() => _testing.reset());

const URL = (n) => `https://github.com/o/r/pull/${n}`;
const baseOf = (id) => getDb().prepare('SELECT pr_base FROM pipelines WHERE id = ?').get(id).pr_base;
let n = 0;
function mergedRun(state = 'MERGED') {
  n += 1;
  const id = `pb${String(n).padStart(6, '0')}`;
  seedPipelineRow({ id, title: `Run ${n}`, status: 'done', branch: { source: 'feat/start', feature: `worca-cc/run-${n}` } });
  persistPrState(id, { url: URL(n), number: n, state });
  return { id, url: URL(n) };
}

test('prBaseWanted: a sequence\'s last build run and an unforked chain\'s last run, merged, base not read', () => {
  const pr = (k, more = {}) => ({ url: URL(k), number: k, state: 'MERGED', ...more });
  const seq = (members, more = {}) => ({ id: 'seq_1', kind: 'sequence', members, ...more });
  assert.deepEqual(prBaseWanted({ groups: [seq([{ pipelineId: 'a', pr: null }, { pipelineId: 'b', pr: pr(2) }])] }), ['b']);
  assert.deepEqual(prBaseWanted({ groups: [seq([{ pipelineId: 'a', pr: pr(1) }, { pipelineId: 'b', pr: null }])] }), [], 'the last run decides');
  assert.deepEqual(prBaseWanted({ groups: [seq([{ pipelineId: 'a', pr: null }, { pipelineId: 'b', pr: pr(2, { base: 'dev' }) }])] }), [], 'read already');
  assert.deepEqual(prBaseWanted({ groups: [seq([{ pipelineId: 'a', pr: null }, { pipelineId: 'b', pr: pr(2, { state: 'OPEN' }) }])] }), [], 'an open PR may still move');
  assert.deepEqual(prBaseWanted({ groups: [seq([{ pipelineId: 'p', plans: true, pr: null }, { pipelineId: 'b', pr: pr(2) }])] }), ['b'], 'a planning run is no run of the stack');
  assert.deepEqual(prBaseWanted({ groups: [{ id: 'grp_1', kind: 'user', members: [{ pipelineId: 'a', pr: null }, { pipelineId: 'b', pr: pr(2) }] }] }), [], 'a user group is no stack');
  const chain = (more = {}) => ({ id: 'p:a', members: [{ pipelineId: 'a', prUrl: null, prState: null }, { pipelineId: 'b', prUrl: URL(2), prState: 'MERGED' }], ...more });
  assert.deepEqual(prBaseWanted({ chains: [chain({ source: 'main' })] }), ['b']);
  assert.deepEqual(prBaseWanted({ chains: [chain()] }), [], 'a forked chain names no source');
  const known = chain({ source: 'main' });
  known.members[1].prBase = 'main';
  assert.deepEqual(prBaseWanted({ chains: [known] }), []);
  assert.deepEqual(prBaseWanted({ groups: [seq([{ pipelineId: 'b', pr: pr(2) }])], chains: [chain({ source: 'main' })] }), ['b'], 'each run once');
  assert.deepEqual(prBaseWanted(), []);
});

test('fillPrBases reads each PR once, stores its base, and every PR reader carries it', async () => {
  const run = mergedRun();
  const asked = [];
  const read = async (q) => { asked.push(q); return { ok: true, base: 'feat/start' }; };
  assert.equal(await fillPrBases([run.id, run.id], { read }), 1);
  assert.deepEqual(asked.map((q) => q.prUrl), [run.url], 'one read');
  assert.equal(baseOf(run.id), 'feat/start');
  assert.equal(readPrState(run.id).base, 'feat/start');
  assert.equal(await fillPrBases([run.id], { read }), 0, 'a known base is not asked again');
  assert.equal(asked.length, 1);
});

test('fillPrBases: a failed read writes nothing and waits before the next try; a host limit sets its own time', async () => {
  const run = mergedRun();
  let now = 1_000_000;
  let answer = { ok: false, reason: 'failed' };
  let reads = 0;
  const opts = { read: async () => { reads += 1; return answer; }, now: () => now };
  assert.equal(await fillPrBases([run.id], opts), 0);
  assert.equal(baseOf(run.id), null);
  assert.equal(await fillPrBases([run.id], opts), 0);
  assert.equal(reads, 1, 'not asked again inside the window');
  now += PR_BASE_RETRY_MS + 1;
  answer = { ok: false, reason: 'rate-limited', retryAt: now + 3 * PR_BASE_RETRY_MS };
  await fillPrBases([run.id], opts);
  assert.equal(reads, 2);
  now += PR_BASE_RETRY_MS + 1;
  await fillPrBases([run.id], opts);
  assert.equal(reads, 2, 'the limit window still holds');
  now += 3 * PR_BASE_RETRY_MS;
  answer = { ok: true, base: 'main' };
  assert.equal(await fillPrBases([run.id], opts), 1);
  assert.equal(baseOf(run.id), 'main');
});

test('fillPrBases: a run with no PR, an unknown run and a throwing read are passed over; a run being read is not read twice', async () => {
  seedPipelineRow({ id: 'pbnopr01', title: 'No PR', status: 'done' });
  let reads = 0;
  assert.equal(await fillPrBases(['pbnopr01', 'pb-missing'], { read: async () => { reads += 1; return { ok: true, base: 'x' }; } }), 0);
  assert.equal(reads, 0);
  const run = mergedRun();
  let release;
  const gate = new Promise((r) => { release = r; });
  const slow = fillPrBases([run.id], { read: async () => { reads += 1; await gate; return { ok: true, base: 'feat/start' }; } });
  await new Promise((r) => setImmediate(r));
  assert.equal(await fillPrBases([run.id], { read: async () => { reads += 1; return { ok: true, base: 'other' }; } }), 0, 'in flight: skipped');
  release();
  assert.equal(await slow, 1);
  assert.equal(reads, 1);
  const bad = mergedRun();
  assert.equal(await fillPrBases([bad.id], { read: async () => { throw new Error('boom'); } }), 0);
  assert.equal(baseOf(bad.id), null);
});

test('the base belongs to the recorded PR: the same PR keeps it, another PR starts without one', () => {
  const run = mergedRun('OPEN');
  assert.equal(persistPrBase(run.id, run.url, 'dev'), true);
  assert.equal(persistPrBase(run.id, run.url, 'dev'), false, 'nothing changed');
  assert.equal(persistPrBase(run.id, URL(9999), 'main'), false, 'not the recorded PR');
  persistPrState(run.id, { url: run.url, number: 1, state: 'MERGED' });
  assert.equal(readPrState(run.id).base, 'dev', 'a state change keeps the base');
  persistPrState(run.id, { url: URL(9999), number: 9999, state: 'OPEN' });
  assert.ok(!('base' in readPrState(run.id)), 'a new PR has no base yet');
  assert.equal(baseOf(run.id), null);
});
