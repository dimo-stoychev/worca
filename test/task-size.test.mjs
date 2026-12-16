// The size of a task the chat counts (chat flow C13, D6): four counts, a pure rule that says small, medium or large,
// and the words the gates name it with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASK_SIZE_LIMITS, parseTaskSize, taskSize, taskSizeWords } from '../src/shared/task-size.mjs';

const SHAPE = 'size needs parts (1 to 20), areas (1 to 12), unknowns (none, some, many) and risk (low, high).';
const PERSON = 'size.person is "plan" or "run", and only when the person said so.';
const S = (parts, areas, unknowns, risk, extra = {}) => ({ parts, areas, unknowns, risk, ...extra });

test('taskSize: the first rule that matches decides', () => {
  const rows = [
    [S(1, 1, 'none', 'low'), 'small'],
    [S(1, 3, 'none', 'low'), 'medium'],
    [S(2, 2, 'none', 'low'), 'medium'],
    [S(2, 3, 'none', 'low'), 'large'],
    [S(3, 1, 'none', 'low'), 'large'],
    [S(1, 1, 'many', 'low'), 'large'],
    [S(1, 1, 'some', 'high'), 'large'],
    [S(1, 1, 'none', 'high'), 'medium'],
    [S(2, 1, 'none', 'high'), 'large'],
    [S(1, 2, 'none', 'low'), 'small'],
    [S(1, 1, 'some', 'low'), 'medium'],
    [S(20, 12, 'many', 'high'), 'large'],
  ];
  for (const [size, want] of rows) assert.equal(taskSize(size), want, JSON.stringify(size));
  // The person's own word is read by the gates, never by the rule.
  assert.equal(taskSize(S(1, 1, 'none', 'low', { person: 'plan' })), 'small');
});

test('parseTaskSize: a clean size, and both errors word for word', () => {
  assert.deepEqual(TASK_SIZE_LIMITS, { parts: 20, areas: 12 });
  assert.ok(Object.isFrozen(TASK_SIZE_LIMITS));
  assert.deepEqual(parseTaskSize(S(4, 5, 'some', 'high')), { ok: true, size: S(4, 5, 'some', 'high') });
  assert.deepEqual(parseTaskSize(S(1, 1, 'none', 'low', { person: 'run' })), { ok: true, size: S(1, 1, 'none', 'low', { person: 'run' }) });
  assert.deepEqual(parseTaskSize(S(1, 1, 'none', 'low', { person: null })), { ok: true, size: S(1, 1, 'none', 'low') }, 'a null person is no word');
  const bad = [
    null, 'large', [], 7, {},
    S(0, 1, 'none', 'low'), S(21, 1, 'none', 'low'), S(1.5, 1, 'none', 'low'), S('2', 1, 'none', 'low'),
    S(1, 0, 'none', 'low'), S(1, 13, 'none', 'low'), S(1, 1, 'few', 'low'), S(1, 1, 'none', 'medium'),
    { parts: 1, areas: 1, unknowns: 'none' }, S(1, 1, 'none', 'low', { colour: 'red' }),
  ];
  for (const raw of bad) assert.deepEqual(parseTaskSize(raw), { ok: false, error: SHAPE }, JSON.stringify(raw));
  for (const person of ['later', '', 1, true]) {
    assert.deepEqual(parseTaskSize(S(1, 1, 'none', 'low', { person })), { ok: false, error: PERSON }, JSON.stringify(person));
  }
});

test('taskSizeWords: the counts in plain words', () => {
  assert.equal(taskSizeWords(S(4, 5, 'some', 'high')), '4 parts, 5 areas, some open decisions, high risk');
  assert.equal(taskSizeWords(S(1, 1, 'none', 'low')), '1 part, 1 area, no open decisions, low risk');
  assert.equal(taskSizeWords(S(2, 3, 'many', 'low')), '2 parts, 3 areas, many open decisions, low risk');
});
