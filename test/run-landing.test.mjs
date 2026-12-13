// test/run-landing.test.mjs — where Ask for changes lands on a plain run (plan 08, C5). The plain cases of
// shape-landing moved here (08-3, Δ4); the feature's landings stay there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runLanding } from '../src/shared/run-landing.mjs';

const RUN = { pipelineId: 'aaaa0002', title: 'Add a chart', label: 'Run 2', projectDir: '/p', finished: true,
  branch: { source: 'dev', feature: 'worca/charts-2' }, pr: { number: 41, url: 'https://x/pull/41', state: 'OPEN' }, rounds: 1 };

test('run done, PR open → round 2 on the same branch and the same PR', () => {
  const l = runLanding(RUN);
  assert.equal(l.kind, 'round');
  assert.equal(l.title, 'Changes to Run 2 · same branch, same PR');
  assert.equal(l.start, 'Start round 2');
  assert.deepEqual(l.target, { roundOf: 'aaaa0002', round: 2, sourceBranch: 'worca/charts-2', pr: { number: 41, url: 'https://x/pull/41' } });
});

test('a round of a round counts on from the origin', () => {
  const l = runLanding({ ...RUN, rounds: 2 });
  assert.equal(l.start, 'Start round 3');
  assert.equal(l.target.round, 3);
});

test('a plain run still going → null (steer it with → run)', () => {
  assert.equal(runLanding({ ...RUN, finished: false }), null);
});

test('a plain run that is merged → a follow-up from its base, outside any group', () => {
  const l = runLanding({ ...RUN, pr: { ...RUN.pr, state: 'MERGED' } });
  assert.equal(l.kind, 'follow-up');
  assert.equal(l.title, 'Follow-up to Add a chart · from dev, own PR');
  assert.equal(l.start, 'Start follow-up');
  assert.deepEqual(l.target, { featureId: null, sourceBranch: 'dev', index: null });
});

test('a plain run whose branch was dropped as unchanged: a follow-up from its base', () => {
  const dropped = { ...RUN, pr: null, branch: { ...RUN.branch, branchKept: false, branchDeleted: { reason: 'unchanged', at: 'x' } } };
  const l = runLanding(dropped);
  assert.equal(l.kind, 'follow-up', 'no round on a branch that is gone');
  assert.equal(l.title, 'Follow-up to Add a chart · from dev, own PR');
  assert.deepEqual(l.target, { featureId: null, sourceBranch: 'dev', index: null });
  const same = { ...dropped, branch: { ...dropped.branch, sameAsSource: true } };
  assert.equal(runLanding(same).kind, 'round', 'a run on its source branch still rounds on the source');
});

test('no branch landed (a scan, a workspace run) → null', () => {
  assert.equal(runLanding({ ...RUN, branch: { source: 'dev', feature: null } }), null);
});
