// test/shape-rounds.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
useTempHome(test.after);
const { roundsOf, roundOrigin, nextRound, setRoundOutcome, isConflictFixText, continuedRoundOf } = await import('../src/core/run-rounds.mjs');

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

test('isConflictFixText: merge/rebase/resolve plus conflict, case-insensitive; one word alone is not enough', () => {
  assert.equal(isConflictFixText('Merge the latest origin/dev into this branch and resolve the conflicts'), true);
  assert.equal(isConflictFixText('Resolve conflicts with dev: X'), true);
  assert.equal(isConflictFixText('REBASE onto dev, fix CONFLICTED files'), true);
  assert.equal(isConflictFixText('Fix the login conflict dialog'), false);
  assert.equal(isConflictFixText('Merge the PR'), false);
  assert.equal(isConflictFixText(null), false);
  assert.equal(isConflictFixText(undefined), false);
});

test('continuedRoundOf: a conflict fix on an earlier run\'s head is the next round of its origin', () => {
  seedPipelineRow({ id: 'd1d101', projectKey: 'pk-d', status: 'done', startedAt: '2026-01-01T00:00:00Z', branch: { source: 'dev', feature: 'feat/x' } });
  seedPipelineRow({ id: 'd1d102', projectKey: 'pk-d', status: 'done', startedAt: '2026-01-02T00:00:00Z', branch: { source: 'feat/x', sameAsSource: true,
    roundOf: { pipelineId: 'd1d101', round: 2, request: 'more' } } });
  const text = 'Merge dev and resolve conflicts';
  assert.deepEqual(continuedRoundOf({ projectKey: 'pk-d', head: 'feat/x', text }),
    { pipelineId: 'd1d101', round: 3, request: text, by: 'resolve' });
  assert.equal(continuedRoundOf({ projectKey: 'pk-d', head: 'feat/x', text }).round, 4, 'the first number is held');
});

test('continuedRoundOf: a sameAsSource origin\'s head is its source', () => {
  seedPipelineRow({ id: 'eeee0001', projectKey: 'pk-e', status: 'done', startedAt: '2026-01-01T00:00:00Z', branch: { source: 'feat/y', sameAsSource: true } });
  assert.deepEqual(continuedRoundOf({ projectKey: 'pk-e', head: 'feat/y', text: 'Rebase and resolve conflicts\nmore' }),
    { pipelineId: 'eeee0001', round: 2, request: 'Rebase and resolve conflicts', by: 'resolve' });
});

test('continuedRoundOf: null for another project, an archived or branchDeleted run, a workspace row, no conflict words, an empty head', () => {
  const text = 'Merge dev and resolve conflicts';
  seedPipelineRow({ id: 'ffff0001', projectKey: 'pk-f', status: 'done', startedAt: '2026-01-01T00:00:00Z', branch: { source: 'dev', feature: 'feat/f' } });
  seedPipelineRow({ id: 'ffff0002', projectKey: 'pk-f', status: 'done', startedAt: '2026-01-01T00:00:00Z', branch: { source: 'dev', feature: 'feat/arch' } });
  getDb().prepare("UPDATE pipelines SET archived_at = '2026-02-01T00:00:00Z' WHERE id = 'ffff0002'").run();
  seedPipelineRow({ id: 'ffff0003', projectKey: 'pk-f', status: 'done', startedAt: '2026-01-01T00:00:00Z', branch: { source: 'dev', feature: 'feat/del', branchDeleted: true } });
  seedPipelineRow({ id: 'ffff0005', projectKey: 'pk-f', status: 'done', startedAt: '2026-01-01T00:00:00Z', branch: { source: 'dev', feature: 'feat/test' } });
  getDb().prepare("UPDATE pipelines SET is_test = 1 WHERE id = 'ffff0005'").run();
  seedPipelineRow({ id: 'ffff0004', projectKey: 'pk-f', target: 'workspace', status: 'done', startedAt: '2026-01-01T00:00:00Z', branch: { source: 'dev', feature: 'feat/ws' } });
  assert.equal(continuedRoundOf({ projectKey: 'pk-f', head: 'feat/f', text }).pipelineId, 'ffff0001', 'sanity: the match works');
  assert.equal(continuedRoundOf({ projectKey: 'pk-other', head: 'feat/f', text }), null, 'another project');
  assert.equal(continuedRoundOf({ projectKey: 'pk-f', head: 'feat/arch', text }), null, 'archived');
  assert.equal(continuedRoundOf({ projectKey: 'pk-f', head: 'feat/del', text }), null, 'branchDeleted');
  assert.equal(continuedRoundOf({ projectKey: 'pk-f', head: 'feat/ws', text }), null, 'workspace row');
  assert.equal(continuedRoundOf({ projectKey: 'pk-f', head: 'feat/test', text }), null, 'test run');
  assert.equal(continuedRoundOf({ projectKey: 'pk-f', head: 'feat/f', text: 'Fix the conflict dialog' }), null, 'no merge words');
  assert.equal(continuedRoundOf({ projectKey: 'pk-f', head: '', text }), null, 'empty head');
  assert.equal(continuedRoundOf({ projectKey: null, head: 'feat/f', text }), null, 'no project');
  assert.equal(continuedRoundOf({ projectKey: 'pk-f', head: 'feat/f', baseBranch: 'feat/f', text }), null, 'the default branch is shared, not a run head');
});

test('continuedRoundOf: null on a head that another run used as its source (a shared base such as main)', () => {
  const text = 'Merge dev into main and resolve conflicts';
  seedPipelineRow({ id: 'abab0001', projectKey: 'pk-g', status: 'done', startedAt: '2026-01-01T00:00:00Z', branch: { source: 'main', sameAsSource: true } });
  assert.equal(continuedRoundOf({ projectKey: 'pk-g', head: 'main', baseBranch: 'dev', text }).pipelineId, 'abab0001', 'sanity: alone it matches');
  seedPipelineRow({ id: 'abab0002', projectKey: 'pk-g', status: 'done', startedAt: '2026-01-02T00:00:00Z', branch: { source: 'main', feature: 'feat/g' } });
  assert.equal(continuedRoundOf({ projectKey: 'pk-g', head: 'main', baseBranch: 'dev', text }), null, 'main is the base of feat/g');
});
