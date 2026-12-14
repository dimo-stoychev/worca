// test/team-metrics-people.test.mjs — one person, one row (src/shared/team-metrics/people.mjs): a laptop run, a shared
// instance's run and an older record without a key count together in By person, Cost and the Timeline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinPeople, personOf, personLabelOf } from '../src/shared/team-metrics/people.mjs';
import { aggregate, toCsv } from '../src/shared/team-metrics/aggregate.mjs';
import { recordFacts, missingKeyTodos } from '../src/shared/team-metrics/cost-facts.mjs';
import { allocate } from '../src/shared/cost/allocation.mjs';
import { buildWorkItems, groupByPerson } from '../src/shared/team-metrics/timeline.mjs';
import { makeRecord } from './fixtures/team-metrics/records.mjs';

const K = 'aaaaaaaaaaaaaaaa';
const SHARED = `${K}@shared`;
const rec = (id, actor, extra = {}) => ({ ...makeRecord({ id, actor, usd: 2, project: 'acme/api' }), ...extra });
const ada = () => [
  rec('lap', 'Ada Acme', { actorKey: K }),
  rec('shr', SHARED, { actorKey: K, actorName: 'ada@acme.test' }),
  rec('old', 'ada  acme'),
];

test('a laptop run, a shared run and an older key-less record are one row, with one total, in all three views', () => {
  const rs = joinPeople([...ada(), rec('bob', 'Bob Acme', { actorKey: 'bbbbbbbbbbbbbbbb' })]);
  const row = aggregate(rs, { range: 'all' }).breakdowns.actor.find((r) => r.key === 'Ada Acme');
  assert.deepEqual([row.label, row.runs, row.usd], ['Ada Acme', 3, 6]);
  assert.equal(aggregate(rs, { range: 'all', filter: { actor: 'Ada Acme' } }).runs.length, 3, 'the row filters to all of them');
  const cost = allocate(recordFacts(rs, { range: 'all' }).runs, { by: 'person' }).rows;
  assert.deepEqual(cost.map((r) => [r.label, r.spentUsd]), [['Ada Acme', 6], ['Bob Acme', 2]]);
  assert.deepEqual(groupByPerson(buildWorkItems(rs)).map((g) => g.label), ['Ada Acme', 'Bob Acme']);
});

test('different people stay apart; an unknown key and no actor stay as they are; the input is not changed', () => {
  const rs = [rec('a', 'Ada Acme', { actorKey: K }), rec('b', 'Bob Acme', { actorKey: 'bbbbbbbbbbbbbbbb' }), rec('c', 'cccccccccccccccc@shared'), rec('d', null)];
  const out = joinPeople(rs);
  out.forEach((r, i) => assert.equal(r, rs[i]));
  assert.deepEqual(out.map(personOf), ['Ada Acme', 'Bob Acme', 'cccccccccccccccc@shared', null]);
  assert.deepEqual(out.map(personLabelOf), ['Ada Acme', 'Bob Acme', 'cccccccccccccccc@shared', null]);
});

test('an older address record joins the key this instance knows it by; a plain sign-in name does not join a git name', () => {
  const out = joinPeople([rec('s', SHARED, { actorName: 'ada@acme.test' }), rec('o', 'Ada@acme.test')]);
  assert.deepEqual(out.map(personOf), ['Ada@acme.test', 'Ada@acme.test']);
  const apart = joinPeople([rec('s', SHARED, { actorName: 'admin' }), rec('o', 'admin')]);
  assert.deepEqual(apart.map(personOf), [SHARED, 'admin']);
});

test('two git emails under one name are one person; a `person` on a record from the branch is dropped', () => {
  const two = joinPeople([rec('1', 'Ada Acme', { actorKey: K }), rec('2', 'ada acme', { actorKey: 'dddddddddddddddd' })]);
  assert.deepEqual(two.map(personOf), ['Ada Acme', 'Ada Acme']);
  const spoof = rec('x', 'Mallory', { person: 'Ada Acme' });
  assert.equal(personOf(joinPeople([spoof])[0]), 'Mallory');
  assert.equal(spoof.person, 'Ada Acme', 'input untouched');
});

test('missing cost tags and the CSV name the person; the CSV keeps the actor and adds `person` last', () => {
  const rs = joinPeople([rec('s', SHARED, { actorName: 'ada@acme.test' })]);
  const todo = missingKeyTodos(recordFacts(rs, { range: 'all' }).runs, [{ key: 'client', required: true }]);
  assert.deepEqual(todo.rows.map((r) => [r.person, r.label]), [[SHARED, 'ada@acme.test']]);
  const [head, line] = toCsv(aggregate(rs, { range: 'all' }).runs).trim().split('\r\n');
  assert.ok(head.endsWith(',person')); assert.ok(line.includes(SHARED)); assert.ok(line.endsWith(',ada@acme.test'));
});

test('a Timeline item driven by two people names both', () => {
  const src = { type: 'github', ref: '#1', url: 'https://example.test/1', title: 'T' };
  const it = buildWorkItems(joinPeople([rec('a', SHARED, { source: src, actorName: 'ada@acme.test' }), rec('b', 'bbbbbbbbbbbbbbbb@shared', { source: src, actorName: 'bob@acme.test' })]))[0];
  assert.deepEqual([...it.actorLabels].sort(), ['ada@acme.test', 'bob@acme.test']);
});
