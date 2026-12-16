// test/models-harness-state.test.mjs — the short word for a harness that is not ready (ui/public/models/harness-state.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notReadyWord } from '../ui/public/models/harness-state.mjs';

test('notReadyWord: the cause words it short; a lock or broker row wins; anything else is Not ready', () => {
  assert.equal(notReadyWord({ cause: 'missing' }), 'Not installed');
  assert.equal(notReadyWord({ cause: 'cli' }), "Can't run");
  assert.equal(notReadyWord({ cause: 'signin' }), 'Not signed in');
  assert.equal(notReadyWord({ cause: 'signin', broker: true }), 'Locked');
  assert.equal(notReadyWord({ cause: 'signin' }, { locked: true }), 'Locked');
  assert.equal(notReadyWord(null, { locked: true }), 'Locked');
  for (const row of [null, undefined, {}, { cause: 'other' }, { cause: 'toString' }]) assert.equal(notReadyWord(row), 'Not ready', JSON.stringify(row));
});
