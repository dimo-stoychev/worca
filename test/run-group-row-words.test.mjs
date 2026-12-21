// test/run-group-row-words.test.mjs — the group row's words (group row plan, Task 1 and Task 4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupRowLine, groupPrNumber } from '../src/shared/run-group-row-words.mjs';
import { groupRow } from '../ui/public/runs-list.mjs';
import { GROUP_ROW_STATES, ROW_TIME, rowAt, NOW } from './fixtures/group-row-states.mjs';
import { GROUP_CARD_STATES } from './fixtures/group-card-states.mjs';

const opts = { time: ROW_TIME, at: rowAt };

for (const s of GROUP_ROW_STATES) {
  test(`board ${s.board} ${s.key} (${s.kind}): the line`, () => {
    const got = groupRowLine(s.item, opts);
    assert.deepEqual({ lead: got.lead, rest: got.rest }, { lead: s.expect.lead, rest: s.expect.rest });
  });
}

test('every fixture goes through groupRow and keeps its keys once', () => {
  const keys = GROUP_ROW_STATES.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const s of GROUP_ROW_STATES) {
    assert.ok(s.item.kind === 'chain' && s.item.model, s.key);
    assert.doesNotThrow(() => groupRow({ id: 'g', groupKind: s.kind, title: 't', members: s.item.members.map((m) => ({ ...m })) }, { now: NOW }));
  }
});

const state = (k) => GROUP_CARD_STATES.find((s) => s.key === k).row;
const clone = (row, over) => ({ ...row, ...over });

test('a stopped sequence of one run and "1 run waits"', () => {
  const one = state('stopped');
  const g = groupRowLine(clone(one, { stop: { ...one.stop, waiting: 1 } }), opts);
  assert.deepEqual(g.rest, ['1 run waits', ROW_TIME]);
});

test('archived, planning, growth stop, not-started', () => {
  assert.deepEqual(groupRowLine(clone(state('later-works'), { archived: true }), opts), { lead: 'Archived', rest: [ROW_TIME] });
  const ns = state('stopped');
  assert.equal(groupRowLine(clone(ns, { stop: { ...ns.stop, reason: 'not-started' } }), opts).lead, 'Run 3 could not start');
  const grow = groupRowLine(clone(ns, { stop: { position: 0, title: 'Plans', reason: 'no-plans', waiting: 0 }, grow: { plans: 0 } }), opts);
  assert.equal(grow.rest.at(-1), ROW_TIME);
});

test('paused for another reason, unknown PR, several PRs', () => {
  const p = state('paused');
  const members = p.members.map((m) => (m.model === p.model.current ? { ...m, run: { ...m.run, pauseReason: 'cost_total' } } : m));
  assert.deepEqual(groupRowLine(clone(p, { members }), opts), { lead: 'Paused at run 3', rest: ['total budget'] });
  const r = state('ready');
  assert.deepEqual(groupRowLine(clone(r, { model: { ...r.model, prUnknown: true } }), opts).rest, ['PR status unknown', ROW_TIME]);
  const rv = state('in-review');
  const prs = [11, 12, 13].map((n, i) => ({ ...rv.members[i % rv.members.length], model: { ...rv.members[i % rv.members.length].model, pr: { id: 'ready', number: n, url: `https://x/pull/${n}` } } }));
  const three = groupRowLine(clone(rv, { model: { ...rv.model, pr: null }, members: prs }), opts);
  assert.deepEqual(three.rest, ['3 PRs in review']);
  // one merged and one open PR: only the open one counts as "in review"
  const mixed = groupRowLine(clone(rv, { model: { ...rv.model, pr: null }, members: prs.slice(0, 2).map((m, i) => ({ ...m, model: { ...m.model, pr: { ...m.model.pr, id: i ? 'merged' : 'ready' } } })) }), opts);
  assert.deepEqual(mixed.rest, ['PR #11 in review']);
  // a PR already in its base is no group PR
  const inBase = clone(rv, { model: { ...rv.model, pr: { id: 'ready', number: 5, url: 'https://x/pull/5', inBase: true } } });
  assert.equal(groupPrNumber(clone(inBase, { members: inBase.members.map((m) => ({ ...m, model: { ...m.model, pr: { id: 'ready', number: 5, url: 'https://x/pull/5', inBase: true } } })) })), 5);
});

test('a group that needs you through another member says Run k needs you', () => {
  const w = state('later-works');
  const members = w.members.map((m, i) => (i === 0 ? { ...m, needs: true, model: { ...m.model, state: 'paused' }, run: { ...m.run, pauseReason: 'cost_total' } } : m));
  const got = groupRowLine(clone(w, { members, needs: true }), opts);
  assert.equal(got.lead, 'Run 1 paused');
  assert.deepEqual(got.rest, ['Total budget']);
});

test('a member whose merge back was refused says Not merged back, never Watch stopped (#1720)', () => {
  const w = state('later-works');
  const line = (model) => groupRowLine(clone(w, { needs: true,
    members: w.members.map((m, i) => (i === 0 ? { ...m, needs: true, model: { ...m.model, prNeeds: true, ...model } } : m)) }), opts);
  const refused = line({ notMergedBack: { reason: 'conflict' } });
  assert.equal(refused.lead, 'Run 1 needs you');
  assert.deepEqual(refused.rest, ['Not merged back']);
  assert.deepEqual(line({}).rest, ['Watch stopped']);
});

test('groupPrNumber: group PR, one member PR, two', () => {
  assert.equal(groupPrNumber(state('in-review')), 1812);
  const w = state('later-works');
  const pr = (n) => ({ id: 'ready', number: n, url: `https://x/pull/${n}` });
  const one = w.members.map((m, i) => (i === 0 ? { ...m, model: { ...m.model, pr: pr(7) } } : m));
  assert.equal(groupPrNumber(clone(w, { members: one })), 7);
  const two = one.map((m, i) => (i === 1 ? { ...m, model: { ...m.model, pr: pr(8) } } : m));
  assert.equal(groupPrNumber(clone(w, { members: two })), null);
  assert.equal(groupPrNumber(w), null);
});

test('a planning run that needs you, is paused or failed says so, not "Planning"', () => {
  const w = state('later-works');
  const plan = (model, run = {}) => clone(w, { stop: null, members: [{ ...w.members[0], plans: true, model: { ...w.members[0].model, ...model }, run }], model: { ...w.model, current: null, state: 'working' } });
  const g = (row) => groupRowLine(row, opts);
  const need = g(plan({ state: 'needs-you' }));
  const paused = g(plan({ state: 'paused' }, { pauseReason: 'cost_total' }));
  const failed = g(plan({ state: 'failed' }));
  assert.equal(need.lead, 'The planning run needs you');
  assert.deepEqual(paused, { lead: 'The planning run paused', rest: ['Total budget'] });
  assert.deepEqual(failed, { lead: 'The planning run failed', rest: [ROW_TIME] });
});

test('unshown states: the last run, the same-position stop, runs done with skips, waiting', () => {
  const lf = state('last-failed');
  assert.deepEqual(groupRowLine(lf, opts), { lead: 'Run 5 failed', rest: [ROW_TIME] }, 'no "the last run" word');
  const lw = state('later-works');
  const at3 = groupRowLine(clone(lw, { stop: { position: 3, title: 'x', reason: 'failed', waiting: 2 } }), opts);
  assert.deepEqual(at3, { lead: 'Run 3 failed', rest: ['2 runs wait', ROW_TIME] });
  const rd = state('ready');
  const skip = (k) => rd.members.map((m, i) => (i === 4 ? { ...m, [k]: true } : m));
  assert.equal(groupRowLine(clone(rd, { members: skip('skipped') }), opts).lead, '4 of 5 runs done');
  assert.equal(groupRowLine(clone(rd, { members: skip('canceled') }), opts).lead, '4 of 5 runs done');
  const wt = groupRowLine(clone(lw, { stop: null, model: { ...lw.model, state: 'waiting' } }), opts);
  assert.equal(wt.lead, 'Run 3 of 5');
  assert.deepEqual(wt.rest, ['Heading and first lines']);
});

test('groupPrNumber and the PR counts skip closed and in-base PRs, and open ones outrank merged', () => {
  const w = state('later-works');
  const pr = (n, over = {}) => ({ id: 'ready', number: n, url: `https://x/pull/${n}`, ...over });
  const withPrs = (a, b, model = w.model) => clone(w, { model, members: w.members.map((m, i) => (i === 0 ? { ...m, model: { ...m.model, pr: a } } : i === 1 ? { ...m, model: { ...m.model, pr: b } } : m)) });
  assert.equal(groupPrNumber(withPrs(pr(7, { id: 'closed' }), pr(8))), 8, 'closed');
  assert.equal(groupPrNumber(withPrs(pr(7, { inBase: true }), pr(8))), 8, 'in base');
  assert.equal(groupPrNumber(withPrs(pr(7, { id: 'merged' }), pr(8))), 8, 'merged beside open, group not merged');
  const rv = state('in-review');
  const base = (a, b) => clone(rv, { model: { ...rv.model, pr: null }, members: rv.members.map((m, i) => ({ ...m, model: { ...m.model, pr: i === 0 ? a : i === 1 ? b : null } })) });
  assert.deepEqual(groupRowLine(base(pr(7, { inBase: true }), pr(8)), opts).rest, ['PR #8 in review']);
  assert.deepEqual(groupRowLine(base(pr(7, { id: 'closed' }), pr(8)), opts).rest, ['PR #8 in review']);
});

test('a sequence that will still open its own PR reads Opening on its row, with no current run', () => {
  const done = (n) => ({ position: n, title: `Run ${n}`, pipelineId: `p${n}`, kind: 'hist', run: { status: 'done' } });
  const item = groupRow({ id: 'seq_1', groupKind: 'sequence', title: 'T', opens: { mode: 'one', opensItself: true }, members: [done(1), done(2)] }, { now: NOW });
  assert.deepEqual(groupRowLine(item, opts).lead, 'Opening its pull request');
});
