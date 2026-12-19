// test/protocol-review-stopped.test.mjs — normalizeReview and the optional `stopped` field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReview } from '../src/core/protocol.mjs';

test('keeps a valid stopped beside the issues', () => {
  const r = normalizeReview({ issues: [{ severity: 'critical', title: 't' }], summary: 's', stopped: { reason: ' stop here ' } });
  assert.deepEqual(r.stopped, { reason: 'stop here' });
  assert.equal(r.issues.length, 1);
});

test('drops a malformed stopped', () => {
  for (const bad of [true, {}, { reason: '' }, 'x', null, false]) {
    assert.equal('stopped' in normalizeReview({ issues: [], stopped: bad }), false);
  }
});

test('the key set without the field is unchanged', () => {
  assert.deepEqual(Object.keys(normalizeReview({ issues: [], summary: 'ok' })), ['issues', 'summary']);
});
