import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sequenceStopHead } from '../src/shared/run-sequence-words.mjs';

test('sequenceStopHead: a reviewer stop says who and why; a person, a failure and a not-started stop read as before', () => {
  assert.equal(sequenceStopHead({ title: 'T', reason: 'stopped' }), '“T” was stopped');
  assert.equal(sequenceStopHead({ title: 'T', reason: 'stopped', reviewReason: '' }), '“T” was stopped');
  assert.equal(sequenceStopHead({ title: 'T', reason: 'stopped', reviewReason: 'why' }), '“T” was stopped by the reviewer: why');
  assert.equal(sequenceStopHead({ title: 'T', reason: 'stopped', reviewReason: 'why. ' }), '“T” was stopped by the reviewer: why');
  assert.equal(sequenceStopHead({ title: 'T', reason: 'stopped', reviewReason: 'q'.repeat(1200) }), `“T” was stopped by the reviewer: ${'q'.repeat(499)}…`);
  assert.equal(sequenceStopHead({ title: 'T', reason: 'failed', reviewReason: 'why' }), '“T” failed');
  assert.equal(sequenceStopHead({ title: 'T', reason: 'not-started' }), '“T” could not start');
});
