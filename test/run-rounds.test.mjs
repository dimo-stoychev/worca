// test/shape-rounds.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
useTempHome(test.after);
const { roundsOf, roundOrigin, nextRound, setRoundOutcome } = await import('../src/core/run-rounds.mjs');

test('roundsOf lists each origin\'s rounds in order; roundOrigin is one hop', () => {
  seedPipelineRow({ id: 'aaaa0001', status: 'done', branch: { source: 'dev', feature: 'worca/c-1' } });
  seedPipelineRow({ id: 'aaaa0003', status: 'done', branch: { source: 'worca/c-1', sameAsSource: true,
    roundOf: { pipelineId: 'aaaa0001', round: 3, request: 'and bold' } } });
  seedPipelineRow({ id: 'aaaa0002', status: 'running', branch: { source: 'worca/c-1', sameAsSource: true,
    roundOf: { pipelineId: 'aaaa0001', round: 2, request: 'make it blue' } } });
  const m = roundsOf(['aaaa0001']);
  assert.deepEqual(m.get('aaaa0001').map((r) => [r.round, r.pipelineId, r.status]), [[2, 'aaaa0002', 'running'], [3, 'aaaa0003', 'done']]);
  assert.equal(roundOrigin('aaaa0002'), 'aaaa0001');
  assert.equal(roundOrigin('aaaa0001'), 'aaaa0001');
  assert.equal(roundsOf([]).size, 0);
});

test('the round index never blocks a write: a non-JSON branch still saves and is skipped', async () => {
  const { getDb } = await import('../src/core/db.mjs');
  seedPipelineRow({ id: 'aaaa0009', status: 'done' });
  getDb().prepare('UPDATE pipelines SET branch = ? WHERE id = ?').run('not json', 'aaaa0009');   // throws with an unguarded index
  assert.equal(roundOrigin('aaaa0009'), 'aaaa0009');
  assert.equal(roundsOf(['aaaa0009']).size, 0);
});

test('s5: nextRound is one past the highest round; 2 for a run with none', () => {
  seedPipelineRow({ id: 'bbbb0001', status: 'done', branch: { source: 'dev', feature: 'feat/b' } });
  assert.equal(nextRound('bbbb0001'), 2);
  seedPipelineRow({ id: 'bbbb0002', status: 'done', branch: { source: 'dev', featureBranch: 'feat/b',
    roundOf: { pipelineId: 'bbbb0001', round: 2, request: 'fix failing checks', by: 'watch', kinds: ['checks'] } } });
  assert.equal(nextRound('bbbb0001'), 3);
  assert.deepEqual(roundsOf(['bbbb0001']).get('bbbb0001')[0], { round: 2, pipelineId: 'bbbb0002', status: 'done',
    request: 'fix failing checks', by: 'watch', kinds: ['checks'] });
});

test('s5: setRoundOutcome writes a fix round\'s outcome once; a plain run or a non-JSON branch is left alone', async () => {
  assert.equal(setRoundOutcome('bbbb0002', { kind: 'pushed', sha: 'a1b2c3d9', stopped: null, fixRuns: 1 }), true);
  assert.equal(setRoundOutcome('bbbb0002', { kind: 'failed', reason: 'fix-failed' }), false, 'written once');
  assert.deepEqual(roundsOf(['bbbb0001']).get('bbbb0001')[0].outcome, { kind: 'pushed', sha: 'a1b2c3d' });
  assert.equal(setRoundOutcome('bbbb0001', { kind: 'pushed', sha: 'x' }), false, 'not a round');
  assert.equal(setRoundOutcome('aaaa0009', { kind: 'pushed', sha: 'x' }), false, 'branch is "not json"');
});

test('a conflict-fix run is a round of the run it resolves: roundsOf lists it with by: resolve; a plain run and a bad marker are not', () => {
  seedPipelineRow({ id: 'cccc0001', status: 'done', branch: { source: 'dev', feature: 'feat/c' } });
  seedPipelineRow({ id: 'cccc0002', status: 'running', branch: { source: 'dev', feature: 'feat/c', resolves: { runId: 'cccc0001', member: 'k' },
    roundOf: { pipelineId: 'cccc0001', round: 2, request: 'Resolve conflicts with dev', by: 'resolve' } } });
  seedPipelineRow({ id: 'cccc0003', status: 'done', branch: { source: 'dev', feature: 'feat/c', roundOf: { pipelineId: 'cccc0001', round: 3, request: 'fix', by: 'watch', kinds: ['checks'] } } });
  seedPipelineRow({ id: 'cccc0004', status: 'done', branch: { source: 'dev', feature: 'feat/plain' } });
  assert.deepEqual(roundsOf(['cccc0001']).get('cccc0001').map((r) => [r.round, r.pipelineId, r.by]), [[2, 'cccc0002', 'resolve'], [3, 'cccc0003', 'watch']]);
  assert.equal(roundsOf(['cccc0004']).size, 0, 'a plain run has no rounds');
  assert.equal(nextRound('cccc0001'), 4, 'never collides with the Watch PR round');
  assert.equal(roundOrigin('cccc0002'), 'cccc0001');
});

test('nextRound holds a number it handed out until the row exists: two starts in that window never share one; a failed start gives it back', async () => {
  const { nextRound: next, releaseRound, _resetRounds } = await import('../src/core/run-rounds.mjs');
  _resetRounds();
  seedPipelineRow({ id: 'dddd0001', status: 'done', branch: { source: 'dev', feature: 'feat/d' } });
  assert.equal(next('dddd0001'), 2);
  assert.equal(next('dddd0001'), 3, 'the first start has no row yet');
  releaseRound('dddd0001', 3);
  assert.equal(next('dddd0001'), 3, 'a released number is handed out again');
  assert.equal(next('dddd0001', Date.now() + 10 * 60 * 1000), 2, 'holds expire: with no stored round the count restarts');
  _resetRounds();
});
