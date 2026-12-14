import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleShortText, workflowStepNames, splitBranchTail } from '../src/shared/run-card-words.mjs';
import { IMPLEMENT_REVIEW, SCHEDULED_CARD } from './fixtures/run-proposal-card.mjs';

const TZ = 'Europe/Sofia';
const repeat = (rule) => ({ kind: 'repeat', rule: { interval: 1, tz: TZ, ...rule }, overlap: 'skip', maxFailures: 3 });

test('scheduleShortText: the short forms, the rule sentence, once and after', () => {
  assert.equal(scheduleShortText(SCHEDULED_CARD.schedule, TZ), 'Weekdays 02:00');
  assert.equal(scheduleShortText(repeat({ freq: 'weekly', weekdays: ['sa', 'su'], time: '09:00' }), TZ), 'Weekends 09:00');
  assert.equal(scheduleShortText(repeat({ freq: 'daily', time: '03:30' }), TZ), 'Daily 03:30');
  assert.equal(scheduleShortText(repeat({ freq: 'weekly', weekdays: ['mo'], time: '09:00' }), TZ), 'Mondays 09:00');
  assert.equal(scheduleShortText(repeat({ freq: 'weekly', weekdays: ['fr'], time: '17:15' }), TZ), 'Fridays 17:15');
  // Anything else is the rule's own sentence.
  assert.equal(scheduleShortText(repeat({ freq: 'daily', interval: 2, time: '03:30' }), TZ), 'Every 2 days at 03:30');
  assert.equal(scheduleShortText(repeat({ freq: 'weekly', weekdays: ['mo', 'we'], time: '09:00' }), TZ), 'Every Monday and Wednesday at 09:00');
  assert.equal(scheduleShortText(repeat({ freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th', 'fr'], times: ['09:00', '17:00'] }), TZ),
    'Every weekday at 09:00 and 17:00', 'two times a day is not the short form');
  assert.equal(scheduleShortText({ kind: 'once', runAt: '2026-12-04T02:00:00.000Z' }, TZ), 'Fri Dec 4, 04:00');
  assert.equal(scheduleShortText({ kind: 'after', after: { kind: 'run', id: 'p1', title: 'Bump dependencies and fix what breaks' } }, TZ),
    'After ‘Bump dependencies and f…’');
  assert.equal(scheduleShortText({ kind: 'after', after: { kind: 'run', id: 'p1', title: 'Bump' } }, TZ), 'After ‘Bump’');
});

test('splitBranchTail: the feature branch loses its middle', () => {
  assert.deepEqual(splitBranchTail('refactor/rename-invite-ids-to-share-ids-in-ios-api-web-and-the-database-with-fallback'),
    ['refactor/rename-invite-ids-to-share-ids-in-ios-api-web-and-the-database', '-with-fallback']);
  assert.deepEqual(splitBranchTail('fix/duplicate-invites'), ['fix/duplicate', '-invites']);
  assert.deepEqual(splitBranchTail('feat/web-shared-albums'), ['feat/web', '-shared-albums']);
  assert.deepEqual(splitBranchTail('feat/x'), ['feat/x', '']);
  assert.deepEqual(splitBranchTail('feature/abc'), ['feature/abc', ''], 'under 12 characters: no split');
  assert.deepEqual(splitBranchTail('abcdefghijklmnopqrstuvwxyz'), ['abcdefghijklmnop', 'qrstuvwxyz'], 'no separator: the last 10');
  assert.deepEqual(splitBranchTail('a-bcdefghijklmnopqrstuvwxyz'), ['a-bcdefghijklmnop', 'qrstuvwxyz'],
    'a separator more than 16 before the end is not used');
  assert.deepEqual(splitBranchTail('fix/abcdefghijklmnop-ab'), ['fix/abcdefghi', 'jklmnop-ab'],
    'a separator under 6 before the end is not used');
  assert.deepEqual(splitBranchTail('fix/abcdefghijk-lmnop'), ['fix/abcdefghijk', '-lmnop'], 'exactly 6 before the end is used');
  assert.deepEqual(splitBranchTail('fix/a-bcdefghijklmnop'), ['fix/a', '-bcdefghijklmnop'], 'exactly 16 before the end is used');
});

test('workflowStepNames: agent and script nodes in graph order, words of their keys', () => {
  assert.deepEqual(workflowStepNames(IMPLEMENT_REVIEW), ['Implementer', 'Reviewer']);
  const tpl = { nodes: [
    { id: 'n_end', kind: 'end' },
    { id: 'n_rev', kind: 'agent', key: 'codeReviewer' },
    { id: 'n_or', kind: 'or' },
    { id: 'n_lint', kind: 'script', key: 'run_lint' },
    { id: 'n_task', kind: 'task' },
    { id: 'n_impl', kind: 'agent', key: 'implementer' },
  ], wires: [
    { id: 'w1', from: { node: 'n_task', port: 'task' }, to: { node: 'n_impl', port: 'task' } },
    { id: 'w2', from: { node: 'n_impl', port: 'done' }, to: { node: 'n_lint', port: 'in' } },
    { id: 'w3', from: { node: 'n_lint', port: 'out' }, to: { node: 'n_or', port: 'in' } },
    { id: 'w4', from: { node: 'n_or', port: 'out' }, to: { node: 'n_rev', port: 'done' } },
    { id: 'w5', from: { node: 'n_rev', port: 'review' }, to: { node: 'n_impl', port: 'fix' }, config: { maxCycles: 3 } },
    { id: 'w6', from: { node: 'n_rev', port: 'pass' }, to: { node: 'n_end', port: 'result' } },
  ] };
  assert.deepEqual(workflowStepNames(tpl), ['Implementer', 'Run lint', 'Code reviewer'], 'along the wires, not the list');
  // The review loop never sets the order, whatever the ids are called (a cycle would be ranked in id order).
  const ids = { n_task: 'n_task', n_impl: 'n_z', n_rev: 'n_a', n_end: 'n_end' };
  const renamed = {
    nodes: [...IMPLEMENT_REVIEW.nodes].reverse().map((n) => ({ ...n, id: ids[n.id] })),
    wires: IMPLEMENT_REVIEW.wires.map((w) => ({ ...w, from: { ...w.from, node: ids[w.from.node] }, to: { ...w.to, node: ids[w.to.node] } })),
  };
  assert.deepEqual(workflowStepNames(renamed), ['Implementer', 'Reviewer']);
  assert.deepEqual(workflowStepNames({ nodes: [{ id: 'n_auto', kind: 'agent', key: 'auto' }] }), ['Auto']);
  assert.deepEqual(workflowStepNames(null), []);
  assert.deepEqual(workflowStepNames({ nodes: [{ id: 'x', kind: 'agent' }, null, 7] }), []);
});
